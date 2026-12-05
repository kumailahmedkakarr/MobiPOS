const test=require('node:test'),assert=require('node:assert/strict');
const {createApp}=require('../src/app'),{ean13check,luhn,candidates}=require('../src/barcode');
let base,srv,T={};
const call=async(p,m='GET',b,tok)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(e){}return{s:r.status,j}};
const bal=async()=>{const s=(await call('/state','GET',null,T.owner)).j;let d=0,c=0;s.journal.forEach(j=>j.lines.forEach(l=>{d+=l[1];c+=l[2]}));return{s,d,c}};
const login=async(u,p,portal)=>(await call('/login','POST',{username:u,password:p,portal})).j.token;
test.before(async()=>{const a=createApp({dbFile:':memory:'});srv=a.app.listen(0);base='http://localhost:'+srv.address().port;
 await call('/setup','POST',{business:'Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 T.owner=await login('owner','Ownr-pass-91');T.admin=await login('sysadmin','adminpass1','admin');T.A=(await call('/state','GET',null,T.owner)).j.branches[0].id;T.B=(await call('/branches','POST',{name:'Branch B'},T.admin)).j.id;
 await call('/users','POST',{name:'Cash',username:'cashier',password:'Csh-pw-4471',role:'cashier',branch:T.A},T.owner);await call('/users','POST',{name:'CashB',username:'cashierb',password:'Csh-pw-4471',role:'cashier',branch:T.B},T.owner);
 T.cash=await login('cashier','Csh-pw-4471');T.cashB=await login('cashierb','Csh-pw-4471')});
test.after(()=>srv.close());

test('check digits and barcode spellings',()=>{
 assert.equal(ean13check('400638133393'),1);assert.ok(luhn('490154203237518'));assert.ok(!luhn('490154203237519'));
 const c=candidates('012345678905');assert.ok(c.includes('0012345678905'));assert.ok(candidates('(01)00012345678905').includes('012345678905'));assert.ok(candidates(']C101'+'00012345678905').includes('00012345678905'));
});
test('internal SKU and barcodes are generated, valid and never duplicated',async()=>{
 const seen=new Set(),skus=new Set();
 for(let i=0;i<40;i++){const r=await call('/products','POST',{name:'Case '+i,cost:100,price:300},T.owner);assert.equal(r.s,200,JSON.stringify(r.j));assert.ok(r.j.internal);assert.match(r.j.barcode,/^200\d{10}$/);assert.equal(ean13check(r.j.barcode),+r.j.barcode[12]);assert.ok(!seen.has(r.j.barcode));assert.ok(!skus.has(r.j.sku));seen.add(r.j.barcode);skus.add(r.j.sku)}
 assert.equal((await call('/products','POST',{name:'x',cost:1,price:5},T.cash)).s,403,'cashier cannot register products');
});
test('manufacturer barcodes: duplicates refused across products and device IMEIs',async()=>{
 const a=await call('/products','POST',{name:'Charger 25W',brand:'Samsung',barcode:'8806094911534',cost:900,price:1500,wprice:1300,wm:6,qty:10,branch:T.A},T.owner);assert.equal(a.s,200,JSON.stringify(a.j));T.chg=a.j;
 assert.equal((await call('/products','POST',{name:'Dup',barcode:'8806094911534',cost:1,price:5},T.owner)).s,409);
 await call('/devices','POST',{brand:'Samsung',model:'A15',storage:'4/128',imei:'350000000000001',imei2:'350000000000002',cost:40000,price:50000,wprice:46000,cond:'New',wm:6,wt:'Shop',branch:T.A},T.owner);
 assert.equal((await call('/products','POST',{name:'Dup2',barcode:'350000000000002',cost:1,price:5},T.owner)).s,409,'an IMEI cannot be reused as a product barcode');
 assert.equal((await call('/products','POST',{name:'bad',barcode:'ab',cost:1,price:5},T.owner)).s,400);
 assert.equal((await call('/products','POST',{name:'bad',barcode:'has space',cost:1,price:5},T.owner)).s,400);
});
test('scan lookup: product, device (IMEI 1 and 2), not found, misread, spellings, scope',async()=>{
 const p=(await call('/scan/8806094911534?branch='+T.A,'GET',null,T.cash)).j;assert.equal(p.type,'product');assert.equal(p.product.name,'Charger 25W');assert.equal(p.qty,10);assert.equal(p.cost,undefined,'cashier does not see cost');assert.equal(p.product.cost,undefined);
 assert.equal((await call('/scan/8806094911534','GET',null,T.owner)).j.product.cost,900,'owner sees cost');
 const d1=(await call('/scan/350000000000001','GET',null,T.cash)).j,d2=(await call('/scan/350000000000002','GET',null,T.cash)).j;assert.equal(d1.type,'device');assert.equal(d2.device.id,d1.device.id);assert.ok(d1.available);assert.equal(d1.device.storage,'4/128');
 const nf=await call('/scan/9999999999994','GET',null,T.owner);assert.equal(nf.s,404);assert.ok(nf.j.notFound);assert.ok(nf.j.canRegister);assert.equal((await call('/scan/9999999999994','GET',null,T.cash)).j.canRegister,false);
 const mis=await call('/scan/8806094911535','GET',null,T.owner);assert.equal(mis.s,404);assert.match(mis.j.error,/check digit/);
 assert.equal((await call('/scan/x','GET',null,T.owner)).s,400);
 assert.equal((await call('/scan/350000000000001','GET',null,T.cashB)).s,403,'branch B cannot see branch A device');
 const pb=(await call('/scan/8806094911534','GET',null,T.cashB)).j;assert.equal(pb.qty,0);assert.equal(pb.inStock,false);
 assert.equal((await call('/scan/8806094911534')).s,401);
});
test('sale with scanned lines: stock, tax, multi-payment, journal all agree',async()=>{
 assert.equal((await call('/scan-settings','PUT',{tax:10,taxName:'GST'},T.owner)).s,403,'only the Super Admin changes settings');assert.equal((await call('/scan-settings','PUT',{tax:10,taxName:'GST'},T.admin)).s,200);
 const r=await call('/sales','POST',{lines:[{pid:T.chg.id,qty:3,price:1500}],items:[{id:(await call('/state','GET',null,T.owner)).j.devices[0].id,price:50000}],pays:{cash:20000,bank:30000,ep:2000},refs:{bank:'TRX-77',ep:'EP-9'},cust:'Ali',key:'k1'},T.cash);
 assert.equal(r.s,200,JSON.stringify(r.j));const sub=3*1500+50000;assert.equal(r.j.tax,Math.round(sub*.1));assert.equal(r.j.total,sub+r.j.tax);
 const {s,d,c}=await bal();assert.equal(d,c,'journal balances');const sale=s.sales.find(x=>x.id===r.j.id);assert.equal(sale.paid,52000);assert.equal(sale.due,sale.total-52000);assert.equal(sale.refs.bank,'TRX-77');assert.equal(sale.payMode,'manual');assert.equal(sale.lines[0].qty,3);
 assert.equal((await call('/scan/8806094911534','GET',null,T.cash)).j.qty,7,'branch stock reduced');assert.equal((await call('/scan/350000000000001','GET',null,T.cash)).j.available,false,'IMEI is now sold');
 const tp=s.journal.flatMap(j=>j.lines).filter(l=>l[0]===2100).reduce((a,l)=>a+l[2]-l[1],0);assert.equal(tp,r.j.tax,'tax payable booked');
 const again=await call('/sales','POST',{lines:[{pid:T.chg.id,qty:3,price:1500}],items:[],key:'k1'},T.cash);assert.ok(again.j.duplicate);assert.equal((await call('/scan/8806094911534','GET',null,T.cash)).j.qty,7,'idempotent: no second deduction');
});
test('out of stock, sold IMEI, other branch and oversell are refused; nothing half-saved',async()=>{
 const before=(await call('/scan/8806094911534','GET',null,T.cash)).j.qty;
 const o=await call('/sales','POST',{lines:[{pid:T.chg.id,qty:8,price:1500}],pays:{cash:1},cust:'x'},T.cash);assert.equal(o.s,409);assert.match(o.j.error,/Only 7/);
 assert.equal((await call('/sales','POST',{lines:[{pid:T.chg.id,qty:1,price:1500}]},T.cashB)).s,409,'branch B has none');
 const dv=(await call('/state','GET',null,T.owner)).j.devices[0];assert.equal((await call('/sales','POST',{items:[{id:dv.id,price:1}]},T.cash)).s,400);
 assert.equal((await call('/sales','POST',{lines:[{pid:T.chg.id,qty:1,price:1500},{pid:T.chg.id,qty:1,price:1500}]},T.cash)).s,400,'duplicate line');
 assert.equal((await call('/scan/8806094911534','GET',null,T.cash)).j.qty,before);const {d,c}=await bal();assert.equal(d,c);
 const x=await call('/sales','POST',{lines:[{pid:T.chg.id,qty:1,price:100}],pays:{cash:100}},T.cash);assert.equal(x.s,403,'below cost / big discount needs approval');
});
test('stock receive, adjust and returns restock and reverse tax',async()=>{
 assert.equal((await call('/products/'+T.chg.id+'/stock','POST',{branch:T.B,qty:5,cost:1000},T.cashB)).s,403);
 assert.equal((await call('/products/'+T.chg.id+'/stock','POST',{branch:T.B,qty:5,cost:1000},T.owner)).s,200);assert.equal((await call('/scan/8806094911534','GET',null,T.cashB)).j.qty,5);
 assert.equal((await call('/products/'+T.chg.id+'/adjust','POST',{branch:T.B,delta:-9,reason:'count'},T.owner)).s,409,'cannot go below zero');
 assert.equal((await call('/products/'+T.chg.id+'/adjust','POST',{branch:T.B,delta:-1},T.owner)).s,400,'reason needed');
 assert.equal((await call('/products/'+T.chg.id+'/adjust','POST',{branch:T.B,delta:-1,reason:'damaged'},T.owner)).s,200);
 const st=(await bal()).s,sale=st.sales[st.sales.length-1],line=sale.lines[0];const before=sale.total;
 assert.equal((await call('/returns/line','POST',{line:line.id,qty:2},T.owner)).s,200);assert.equal((await call('/returns/line','POST',{line:line.id,qty:2},T.owner)).s,409,'cannot return more than sold');
 const s2=await bal();assert.equal(s2.d,s2.c);const sale2=s2.s.sales.find(x=>x.id===sale.id);assert.equal(sale2.total,before-Math.round(1500*2*1.1));assert.equal((await call('/scan/8806094911534','GET',null,T.cash)).j.qty,9,'returned units restocked');
 assert.equal((await call('/returns','POST',{device:(await call('/scan/350000000000001','GET',null,T.owner)).j.device.id},T.owner)).s,200);const s3=await bal();assert.equal(s3.d,s3.c);
});
test('database refuses negative stock even if the API were bypassed',async()=>{
 const a=createApp({dbFile:':memory:'});await a.ready;await a.db.txn(()=>a.db.run("INSERT INTO branches(id,name) VALUES('b','B')"),'system')();await a.db.run("INSERT INTO products(id,sku,barcode,name,price) VALUES('p','S','1234567','n',5)");await assert.rejects(()=>a.db.run("INSERT INTO stock(product_id,branch_id,qty) VALUES('p','b',-1)"));
});
test('settings: validated and Super Admin only',async()=>{
 assert.equal((await call('/scan-settings','PUT',{formats:['nonsense']},T.admin)).s,400);assert.equal((await call('/scan-settings','PUT',{dupMs:5},T.admin)).s,400);assert.equal((await call('/scan-settings','PUT',{tax:200},T.admin)).s,400);
 const r=await call('/scan-settings','PUT',{formats:['ean_13','code_128'],dup:'ignore',dupMs:900,receipt:'58',label:'40x25',sound:false,printer:{mode:'escpos-serial'}},T.admin);assert.equal(r.s,200);
 const g=(await call('/scan-settings','GET',null,T.cash)).j;assert.deepEqual(g.formats,['ean_13','code_128']);assert.equal(g.dup,'ignore');assert.equal(g.printer.mode,'escpos-serial');assert.equal((await call('/state','GET',null,T.cash)).j.cfg.w,'58');
 assert.equal((await call('/scan-settings','PUT',{sound:true},T.cash)).s,403);
});
