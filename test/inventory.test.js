const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {DatabaseSync}=require('node:sqlite'),bcrypt=require('bcryptjs'),{createApp}=require('../src/app');
let base,srv,T={},app;
const call=async(p,m='GET',b,tok)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(e){}return{s:r.status,j}};
const login=async(u,p,portal)=>(await call('/login','POST',{username:u,password:p,portal})).j.token;
let n=1000;const im=()=>String(350000000000000+(++n));
const dev=(o={})=>({brand:'Samsung',model:'Galaxy A15',variant:'5G',ram:'6GB',storage:'128GB',color:'Black',imei:im(),serial:'SN'+n+'X',cost:40000,price:50000,wprice:46000,cond:'New',wm:6,wt:'Shop',supplier:'Star Traders',paid:'cash',...o});
const trial=()=>{const r=app.db.prepare('SELECT SUM(dr) d,SUM(cr) c FROM journal_lines').get();return r};
const bal=acct=>{const r=app.db.prepare('SELECT COALESCE(SUM(dr),0)-COALESCE(SUM(cr),0) b FROM journal_lines WHERE account=?').get(acct);return r.b};
test.before(async()=>{app=createApp({dbFile:':memory:'});srv=app.app.listen(0);base='http://localhost:'+srv.address().port;
 await call('/setup','POST',{business:'Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 T.owner=await login('owner','Ownr-pass-91');T.admin=await login('sysadmin','adminpass1','admin');T.A=(await call('/state','GET',null,T.owner)).j.branches[0].id;
 const mk=async(u,role,perms)=>{const r=await call('/employees','POST',{name:u,username:u,password:'Strong-pw-'+u.length+'77x',role,branch:T.A,...(perms?{perms}:{})},T.admin);assert.equal(r.s,200,JSON.stringify(r.j));const l=await call('/login','POST',{username:u,password:'Strong-pw-'+u.length+'77x'});const c=await call('/me/credentials','POST',{current:'Strong-pw-'+u.length+'77x',password:'Fresh-pass-7731-qz'},l.j.token);return c.j.token||l.j.token};
 T.cash=await mk('cashier1','cashier');T.mgr=await mk('manager1','manager');T.inv=await mk('invstaff','inventory');T.cashP=await mk('cashierp','custom',['dashboard','inventory','sell','purchase','view_costs'])});
test.after(()=>srv.close());

test('several units of the same model are separate records, counted per model',async()=>{
 const ids=[];for(let i=0;i<4;i++){const r=await call('/devices','POST',dev({model:'Galaxy S24',variant:'Ultra',color:['Black','Grey','Violet','Cream'][i]}),T.owner);assert.equal(r.s,200,JSON.stringify(r.j));ids.push(r.j.id)}
 assert.equal(new Set(ids).size,4);
 const s=(await call('/inventory/summary?q=Galaxy S24','GET',null,T.owner)).j,g=s.groups.find(x=>x.model==='Galaxy S24');assert.equal(g.total,4);assert.equal(g.available,4);assert.equal(g.sold,0);assert.equal(g.value,160000);assert.equal(s.totals.physical,4);
 const d=(await call('/inventory/'+ids[0],'GET',null,T.owner)).j.device;assert.equal(d.variant,'Ultra');assert.equal(d.ram,'6GB');assert.equal(d.color,'Black');assert.ok(d.serial);assert.equal(d.incomplete,false);
});
test('duplicate IMEI 1, IMEI 2 and serial are refused (API and database)',async()=>{
 const a=dev({imei2:im()});assert.equal((await call('/devices','POST',a,T.owner)).s,200);
 assert.equal((await call('/devices','POST',dev({imei:a.imei}),T.owner)).s,409,'same IMEI 1');
 assert.equal((await call('/devices','POST',dev({imei:a.imei2}),T.owner)).s,409,'IMEI 1 equal to an existing IMEI 2');
 assert.equal((await call('/devices','POST',dev({imei2:a.imei}),T.owner)).s,409,'IMEI 2 equal to an existing IMEI 1');
 assert.equal((await call('/devices','POST',dev({serial:a.serial.toLowerCase()}),T.owner)).s,409,'serial, any case');
 assert.throws(()=>app.db.prepare("INSERT INTO devices(id,model,imei,cost,price,branch_id,bought_at,serial) VALUES('x1','M',?,1,1,?,1,?)").run(im(),T.A,a.serial),/UNIQUE/,'database itself refuses a duplicate serial');
 assert.throws(()=>app.db.prepare("INSERT INTO devices(id,model,imei,cost,price,branch_id,bought_at) VALUES('x2','M',?,1,1,?,1)").run(a.imei,T.A),/UNIQUE/,'database itself refuses a duplicate IMEI');
 assert.equal((await call('/devices','POST',dev({serial:'ab'}),T.owner)).s,400,'serial too short');
});
test('incomplete record: saved, flagged with exactly what is missing, not sellable, completed later, books balanced',async()=>{
 const before=bal(1100),r=await call('/devices','POST',{model:'Redmi Note 13',imei:im(),incomplete:true},T.owner);assert.equal(r.s,200,JSON.stringify(r.j));
 assert.equal(r.j.incomplete,true);assert.deepEqual(r.j.missing.sort(),['brand','cost','price','storage','supplier']);assert.equal(bal(1100),before,'nothing booked while there is no purchase price');
 assert.equal((await call('/devices','POST',{model:'X',imei:im()},T.owner)).s,400,'normal entry still requires prices');
 const list=(await call('/inventory?view=incomplete','GET',null,T.owner)).j;assert.ok(list.items.some(x=>x.id===r.j.id&&x.missing.includes('cost')));
 const state=(await call('/state','GET',null,T.owner)).j;
 assert.equal((await call('/sales','POST',{items:[{id:r.j.id,price:1000}],pay:'cash'},T.owner)).s,409,'incomplete record cannot be sold');
 assert.equal((await call('/inventory/'+r.j.id+'/complete','POST',{},T.owner)).s,409,'cannot be marked complete while fields are missing');
 const e=await call('/inventory/'+r.j.id,'PUT',{brand:'Xiaomi',storage:'128GB',supplier:'Star',cost:30000,price:36000},T.owner);assert.equal(e.s,200,JSON.stringify(e.j));assert.equal(e.j.incomplete,false);
 assert.equal(bal(1100),before+30000,'purchase booked once the price is known');
 assert.equal((await call('/inventory/'+r.j.id+'/complete','POST',{},T.owner)).s,200);assert.equal(bal(1100),before+30000,'completing twice never books twice');
 assert.equal((await call('/inventory?view=incomplete','GET',null,T.owner)).j.items.some(x=>x.id===r.j.id),false);
 const e2=await call('/inventory/'+r.j.id,'PUT',{cost:33000},T.owner);assert.equal(e2.s,200);assert.equal(bal(1100),before+33000,'later price change books only the difference');
 assert.equal((await call('/sales','POST',{items:[{id:r.j.id,price:36000}],pay:'cash'},T.owner)).s,200);
 const t=trial();assert.equal(t.d,t.c,'journal balances');
});
test('required fields are configurable and existing records are re-checked',async()=>{
 const a=await call('/devices','POST',dev({color:''}),T.owner);assert.equal(a.s,200);assert.equal(a.j.incomplete,false);
 assert.equal((await call('/inventory/settings','PUT',{required:['brand','model','storage','imei','cost','price','supplier','color']},T.mgr)).s,403);
 const s=await call('/inventory/settings','PUT',{required:['brand','model','storage','imei','cost','price','supplier','color']},T.owner);assert.equal(s.s,200);
 assert.ok((await call('/inventory/'+a.j.id,'GET',null,T.owner)).j.device.missing.includes('color'));
 assert.equal((await call('/inventory/settings','PUT',{required:['nonsense']},T.owner)).s,400);
 await call('/inventory/settings','PUT',{required:['brand','model','storage','imei','cost','price','supplier']},T.owner);
 assert.equal((await call('/inventory/'+a.j.id,'GET',null,T.owner)).j.device.incomplete,false);
});
test('missing-stock workflow: written off, hidden from selling, restored with a reason, all audited',async()=>{
 const r=(await call('/devices','POST',dev(),T.owner)).j,inv=bal(1100),loss=bal(6000);
 assert.equal((await call('/inventory/'+r.id+'/missing','POST',{reason:'lost'},T.cashP)).s,403,'cashier cannot');
 assert.equal((await call('/inventory/'+r.id+'/missing','POST',{},T.mgr)).s,400,'a reason is required');
 assert.equal((await call('/inventory/'+r.id+'/missing','POST',{reason:'Not found in stock count'},T.mgr)).s,200);
 assert.equal(bal(1100),inv-40000);assert.equal(bal(6000),loss+40000);
 assert.equal((await call('/state','GET',null,T.owner)).j.devices.some(d=>d.id===r.id),false,'missing devices leave POS stock');
 assert.equal((await call('/sales','POST',{items:[{id:r.id,price:50000}],pay:'cash'},T.owner)).s,409);
 assert.equal((await call('/inventory?view=missing','GET',null,T.owner)).j.items.filter(x=>x.id===r.id).length,1);
 assert.equal((await call('/inventory?view=available&q='+r.imei,'GET',null,T.owner)).j.total,0);
 assert.equal((await call('/inventory/'+r.id+'/found','POST',{reason:'Found in the safe'},T.mgr)).s,200);assert.equal(bal(1100),inv);assert.equal(bal(6000),loss);
 const d=(await call('/inventory/'+r.id,'GET',null,T.owner)).j;assert.ok(d.history.some(h=>/missing/i.test(h.ev)&&h.by==='manager1'));assert.ok(d.history.some(h=>/Found/.test(h.ev)));
 const au=(await call('/audit?limit=300','GET',null,T.admin)).j,rows=Array.isArray(au)?au:au.rows;assert.ok(rows.some(x=>x.action==='inventory_missing')&&rows.some(x=>x.action==='inventory_found'));
});
test('soft delete keeps the record and the books; restore brings it back; sold or financially linked devices are protected',async()=>{
 const r=(await call('/devices','POST',dev(),T.owner)).j,inv=bal(1100);r.imei=(await call('/inventory/'+r.id,'GET',null,T.owner)).j.device.imei;
 assert.equal((await call('/inventory/'+r.id,'DELETE',{reason:'Entered by mistake'},T.cashP)).s,403);
 assert.equal((await call('/inventory/'+r.id,'DELETE',{},T.mgr)).s,400,'reason required');
 assert.equal((await call('/inventory/'+r.id,'DELETE',{reason:'Entered by mistake'},T.mgr)).s,200);
 assert.equal(bal(1100),inv-40000,'purchase reversed');assert.ok(app.db.prepare('SELECT 1 FROM devices WHERE id=?').get(r.id),'row still exists');
 assert.equal((await call('/state','GET',null,T.owner)).j.devices.some(d=>d.id===r.id),false);
 assert.equal((await call('/inventory?view=all&q='+r.imei,'GET',null,T.owner)).j.total,0);assert.equal((await call('/inventory?view=deleted&q='+r.imei,'GET',null,T.owner)).j.total,1);
 const dupe=await call('/devices','POST',dev({imei:(await call('/inventory/'+r.id,'GET',null,T.owner)).j.device.imei}),T.owner);assert.equal(dupe.s,409);assert.match(dupe.j.error,/restore/i);
 assert.equal((await call('/inventory/'+r.id,'PUT',{notes:'x'},T.owner)).s,409,'deleted record cannot be edited');
 assert.equal((await call('/inventory/'+r.id+'/restore','POST',{},T.mgr)).s,200);assert.equal(bal(1100),inv,'purchase booked again');
 assert.equal((await call('/inventory?view=available&q='+(await call('/inventory/'+r.id,'GET',null,T.owner)).j.device.imei,'GET',null,T.owner)).j.total,1);
 const h=(await call('/inventory/'+r.id,'GET',null,T.owner)).j.history.map(x=>x.ev);assert.ok(h.some(x=>/Deleted/.test(x))&&h.some(x=>/Restored/.test(x)));
 /* sold device */
 const s=(await call('/devices','POST',dev(),T.owner)).j;assert.equal((await call('/sales','POST',{items:[{id:s.id,price:50000}],pay:'cash'},T.owner)).s,200);
 for(const t of[T.owner,T.mgr,T.admin])assert.equal((await call('/inventory/'+s.id,'DELETE',{reason:'trying to hide a sale'},t)).s,400,'sold device cannot be deleted');
 assert.equal((await call('/inventory/'+s.id+'/missing','POST',{reason:'nope nope'},T.owner)).s,409);
 assert.equal((await call('/system/devices/'+s.id,'DELETE',null,T.admin)).s,400);
 assert.equal((await call('/inventory/'+s.id,'PUT',{price:1,cost:1},T.owner)).s,409,'prices of a sold device are frozen');
 assert.equal((await call('/inventory/'+s.id,'PUT',{notes:'customer asked for a spare box'},T.owner)).s,200);
 /* returned device keeps its history and can be deleted only after the sale is reversed... but it still has sale history */
 assert.equal((await call('/returns','POST',{device:s.id,reason:'Customer changed mind',inspect:true},T.owner)).s,200);
 assert.equal((await call('/inventory/'+s.id,'DELETE',{reason:'cleanup attempt'},T.owner)).s,400,'a device with sale history is never deleted');
 const t=trial();assert.equal(t.d,t.c);
});
test('controlled returns: reason recorded, hold until inspected, counts and filters follow',async()=>{
 const r=(await call('/devices','POST',dev(),T.owner)).j,sale=await call('/sales','POST',{items:[{id:r.id,price:50000}],pay:'cash'},T.owner);assert.equal(sale.s,200);
 const sold=(await call('/inventory/summary?q=Galaxy A15','GET',null,T.owner)).j.totals;
 assert.equal((await call('/returns','POST',{device:r.id,reason:'Screen flicker',inspect:true},T.owner)).s,200);
 assert.equal((await call('/sales','POST',{items:[{id:r.id,price:50000}],pay:'cash'},T.owner)).s,409,'on hold');
 assert.equal((await call('/inventory?view=returned','GET',null,T.owner)).j.items.some(x=>x.id===r.id&&x.hold&&x.retCount===1),true);
 assert.equal((await call('/inventory/'+r.id+'/release','POST',{reason:'Tested, screen fine'},T.cash)).s,403);
 assert.equal((await call('/inventory/'+r.id+'/release','POST',{reason:'Tested, screen fine'},T.owner)).s,200);
 assert.equal((await call('/sales','POST',{items:[{id:r.id,price:50000}],pay:'cash'},T.owner)).s,200,'sellable again after inspection');
 assert.equal((await call('/inventory/'+r.id,'GET',null,T.owner)).j.device.retCount,1);
});
test('bulk entry: all-or-nothing by default, per-row errors, partial on request',async()=>{
 const common={brand:'Tecno',model:'Spark 20',variant:'',ram:'8GB',storage:'256GB',cost:25000,price:30000,supplier:'Bulk Co',paid:'payable'};
 const ok=[{imei:im(),serial:'BK'+n+'A',color:'Blue'},{imei:im(),serial:'BK'+n+'B',color:'Green'},{imei:im(),serial:'BK'+n+'C',color:'Blue'}];
 const before=bal(2000);const r=await call('/inventory/bulk','POST',{common,units:ok},T.inv);assert.equal(r.s,200,JSON.stringify(r.j));assert.equal(r.j.saved,3);assert.equal(bal(2000),before-75000,'paid on credit: payable booked');
 const bad=[{imei:im()},{imei:ok[0].imei},{imei:'123'},{imei:im(),serial:ok[1].serial},{imei:im()}];const before2=app.db.prepare('SELECT COUNT(*) n FROM devices').get().n;
 const f=await call('/inventory/bulk','POST',{common,units:bad},T.inv);assert.equal(f.s,400);assert.equal(f.j.rows.length,3);assert.deepEqual(f.j.rows.map(x=>x.row),[2,3,4]);assert.equal(app.db.prepare('SELECT COUNT(*) n FROM devices').get().n,before2,'nothing half saved');
 const p=await call('/inventory/bulk','POST',{common,units:bad,partial:true},T.inv);assert.equal(p.s,200);assert.equal(p.j.saved,2);assert.equal(p.j.rejected.length,3);
 const dup=[{imei:im()},{imei:n+0?String(350000000000000+n):''}];dup[1].imei=dup[0].imei;assert.equal((await call('/inventory/bulk','POST',{common,units:dup},T.inv)).s,400,'duplicate inside the same list');
 assert.equal((await call('/inventory/bulk','POST',{common,units:[]},T.inv)).s,400);assert.equal((await call('/inventory/bulk','POST',{common,units:ok},T.cash)).s,403,'cashier cannot bulk add');
 const inc=await call('/inventory/bulk','POST',{common:{model:'Mystery'},units:[{imei:im()},{imei:im()}],allowIncomplete:true},T.inv);assert.equal(inc.s,200);assert.equal(inc.j.incomplete,2);
});
test('thousands of records: server-side paging, search, filters and totals stay correct and fast',async()=>{
 const before=app.db.prepare("SELECT COUNT(*) n FROM devices WHERE sstate!='deleted'").get().n;let made=0;
 for(let b=0;b<6;b++){const units=Array.from({length:500},(_,i)=>({imei:im(),serial:'BIG'+n+'Z',color:['Black','White','Blue'][i%3]}));
  const r=await call('/inventory/bulk','POST',{common:{brand:'Infinix',model:'Hot 40',variant:'Pro',ram:'8GB',storage:'256GB',cost:22000,price:27000,supplier:'Mass Supplier'},units},T.owner);assert.equal(r.s,200,JSON.stringify(r.j).slice(0,300));made+=r.j.saved}
 assert.equal(made,3000);
 let t0=Date.now();const p1=(await call('/inventory?view=all&size=50&page=1','GET',null,T.owner)).j;const ms1=Date.now()-t0;
 assert.equal(p1.items.length,50);assert.equal(p1.total,before+3000);assert.equal(p1.pages,Math.ceil((before+3000)/50));
 const last=(await call('/inventory?view=all&size=50&page='+p1.pages,'GET',null,T.owner)).j;assert.ok(last.items.length>=1&&last.items.length<=50);
 const seen=new Set();for(const pg of[1,2,3]){(await call('/inventory?view=all&size=100&page='+pg+'&sort=imei','GET',null,T.owner)).j.items.forEach(x=>seen.add(x.id))}assert.equal(seen.size,300,'pages do not overlap');
 t0=Date.now();const s1=(await call('/inventory?q=Hot 40&size=25','GET',null,T.owner)).j;const ms2=Date.now()-t0;assert.equal(s1.total,3000);
 const one=(await call('/inventory?q='+p1.items[0].imei,'GET',null,T.owner)).j;assert.equal(one.total,1);
 const bySerial=(await call('/inventory?q='+p1.items[0].serial,'GET',null,T.owner)).j;assert.ok(bySerial.total>=1);
 t0=Date.now();const sm=(await call('/inventory/summary?size=20','GET',null,T.owner)).j;const ms3=Date.now()-t0;
 const hot=sm.groups.find(g=>g.model==='Hot 40');assert.equal(hot.total,3000);assert.equal(hot.available,3000);assert.equal(hot.value,3000*22000);
 assert.equal(sm.totals.physical,app.db.prepare("SELECT COUNT(*) n FROM devices WHERE status='in_stock' AND sstate='ok'").get().n,'physical count equals the database');
 assert.equal((await call('/inventory?size=100000','GET',null,T.owner)).j.items.length,200,'page size is capped');
 console.log('   3000-record timings ms: page',ms1,'search',ms2,'summary',ms3);assert.ok(ms1<1500&&ms2<1500&&ms3<1500);
 const st=await fetch(base+'/api/state',{headers:{Authorization:'Bearer '+T.owner}});const len=(await st.text()).length;console.log('   /state payload with',p1.total,'devices:',Math.round(len/1024),'KB');
});
test('permissions: cost hidden without view_costs, branch scope enforced, cashier cannot edit',async()=>{
 const own=(await call('/inventory?size=5','GET',null,T.owner)).j.items[0];assert.ok(own.cost>0);
 const c=(await call('/inventory?size=5','GET',null,T.cash)).j;assert.equal(c.items[0].cost,undefined);
 assert.equal((await call('/inventory/'+own.id,'PUT',{notes:'x'},T.cash)).s,403);assert.equal((await call('/inventory')).s,401);
 const sm=(await call('/inventory/summary?size=5','GET',null,T.cash)).j;assert.equal(sm.totals.value,undefined);
 const B=(await call('/branches','POST',{name:'Branch B'},T.admin)).j.id;const x=await call('/devices','POST',dev({branch:B}),T.owner);assert.equal(x.s,200);
 assert.equal((await call('/inventory/'+x.j.id,'GET',null,T.mgr)).s,403,'manager of branch A cannot read branch B device');
 assert.equal((await call('/inventory?q='+(await call('/inventory/'+x.j.id,'GET',null,T.owner)).j.device.imei,'GET',null,T.mgr)).j.total,0);
});
test('migration of an old database: records, sales and history survive; incomplete entry works afterwards',async()=>{
 const file=path.join(os.tmpdir(),'mobipos-inv-'+Date.now()+'.db'),old=new DatabaseSync(file);old.exec(fs.readFileSync(path.join(__dirname,'old-schema.sql'),'utf8'));
 old.prepare("INSERT INTO branches(id,name) VALUES('b0','Main')").run();old.prepare("INSERT INTO users(id,name,username,pass_hash,role,branch_id) VALUES('u1','Boss','oldboss',?,'owner','b0')").run(bcrypt.hashSync('Old-pass-2210',10));
 old.prepare("INSERT INTO devices(id,brand,model,storage,imei,cost,price,wprice,branch_id,bought_at,status) VALUES('d1','Apple','iPhone','4/128','350000000000099',100000,120000,0,'b0',1,'sold')").run();
 old.prepare("INSERT INTO sales(id,no,at,cust,pay,total,paid,due,disc,ptype,branch_id,pays,user_id) VALUES('s1','INV-00001',5,'Ali','cash',120000,120000,0,0,'retail','b0','{}','u1')").run();
 old.prepare("INSERT INTO sale_items(sale_id,device_id,price,list) VALUES('s1','d1',120000,120000)").run();old.prepare("INSERT INTO device_hist(device_id,at,ev) VALUES('d1',1,'Purchased')").run();old.close();
 const a=createApp({dbFile:file}),s=a.app.listen(0),b='http://localhost:'+s.address().port,c=async(p,m,body,t)=>{const r=await fetch(b+'/api'+p,{method:m||'GET',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:body?JSON.stringify(body):undefined});return{s:r.status,j:await r.json().catch(()=>({}))}};
 const sql=a.db.prepare("SELECT sql FROM sqlite_master WHERE name='devices'").get().sql;assert.ok(/CHECK\(cost>=0\)/.test(sql));assert.equal(a.db.prepare('PRAGMA foreign_key_check').all().length,0);
 assert.equal(a.db.prepare('SELECT COUNT(*) n FROM sale_items').get().n,1);assert.equal(a.db.prepare('SELECT COUNT(*) n FROM device_hist').get().n,1);
 const tk=(await c('/login','POST',{username:'oldboss',password:'Old-pass-2210'})).j.token;const d=(await c('/inventory/d1','GET',null,tk)).j;assert.equal(d.device.cost,100000);assert.equal(d.device.status,'sold');assert.equal(d.device.incomplete,false,'old records stay complete under the default rules');assert.equal(d.lastSale.no,'INV-00001');
 assert.equal((await c('/devices','POST',{model:'New one',imei:'350000000000123',incomplete:true},tk)).s,200);
 s.close();a.db.close();fs.rmSync(file,{force:true});fs.rmSync(file+'.secret',{force:true});
});
