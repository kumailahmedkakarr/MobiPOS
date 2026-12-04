const test=require('node:test'),assert=require('node:assert/strict'),zlib=require('zlib');
const {PDFDocument}=require('pdf-lib'),{createApp}=require('../src/app');
let base,srv,T={},app;
const call=async(p,m='GET',b,tok)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(e){}return{s:r.status,j}};
const pdf=async(p,tok)=>{const r=await fetch(base+'/api'+p,{headers:tok?{Authorization:'Bearer '+tok}:{}});const buf=Buffer.from(await r.arrayBuffer());return{s:r.status,h:r.headers,buf}};
const login=async(u,p,portal)=>(await call('/login','POST',{username:u,password:p,portal})).j.token;
let n=2000;const im=()=>String(350000000000000+(++n));
const png=()=>{const crc=(b)=>{let c,t=[];for(let i=0;i<256;i++){c=i;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;t[i]=c>>>0}let x=0xFFFFFFFF;for(const v of b)x=t[(x^v)&255]^(x>>>8);return(x^0xFFFFFFFF)>>>0};
 const chunk=(ty,d)=>{const l=Buffer.alloc(4);l.writeUInt32BE(d.length);const td=Buffer.concat([Buffer.from(ty),d]);const c=Buffer.alloc(4);c.writeUInt32BE(crc(td));return Buffer.concat([l,td,c])};
 const w=40,h=16,raw=Buffer.alloc((w*3+1)*h);for(let y=0;y<h;y++){raw[y*(w*3+1)]=0;for(let x=0;x<w*3;x++)raw[y*(w*3+1)+1+x]=x%9<4?0:255}
 const ih=Buffer.alloc(13);ih.writeUInt32BE(w,0);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=2;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))])};
test.before(async()=>{app=createApp({dbFile:':memory:'});srv=app.app.listen(0);base='http://localhost:'+srv.address().port;
 await call('/setup','POST',{business:'Receipt Test Mobiles',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 T.owner=await login('owner','Ownr-pass-91');T.admin=await login('sysadmin','adminpass1','admin');T.A=(await call('/state','GET',null,T.owner)).j.branches[0].id;
 const r=await call('/employees','POST',{name:'cash',username:'cashier1',password:'Strong-pw-9977x',role:'cashier',branch:T.A},T.admin);assert.equal(r.s,200);
 const l=await call('/login','POST',{username:'cashier1',password:'Strong-pw-9977x'});T.cash=(await call('/me/credentials','POST',{current:'Strong-pw-9977x',password:'Fresh-pass-7731-qz'},l.j.token)).j.token});
test.after(()=>srv.close());
const mk=async(o={})=>(await call('/devices','POST',{brand:'Apple',model:'iPhone 15 Pro Max',variant:'Titanium',ram:'8GB',storage:'256GB',color:'Natural Titanium',imei:im(),imei2:im(),serial:'F2LXK'+n,cost:300000,price:400000,wprice:380000,cond:'New',wm:12,wt:'Manufacturer',supplier:'S',paid:'cash',...o},T.owner)).j.id;
const sellOne=async(extra={})=>{const id=await mk();const r=await call('/sales','POST',{items:[{id,price:395000}],lines:[],pay:'cash',pays:{cash:300000,ep:50000},refs:{ep:'EP12345'},cust:'Muhammad Ali Khan',branch:T.A,key:'k'+Date.now()+Math.random(),...extra},T.owner);assert.equal(r.s,200,JSON.stringify(r.j));return r.j};
const size=async buf=>{const d=await PDFDocument.load(buf);const p=d.getPage(0).getSize();return{pages:d.getPageCount(),w:p.width,h:p.height}};
const MM=72/25.4;
test('58 mm and 80 mm receipts are real PDFs with the roll width as page width and a height that follows the content',async()=>{
 const s=await sellOne(),a=await pdf('/sales/'+s.id+'/receipt.pdf?w=58',T.owner),b=await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.owner);
 for(const x of[a,b]){assert.equal(x.s,200);assert.equal(x.h.get('content-type'),'application/pdf');assert.equal(x.buf.slice(0,5).toString(),'%PDF-')}
 const sa=await size(a.buf),sb=await size(b.buf);assert.equal(sa.pages,1);assert.equal(sb.pages,1);
 assert.ok(Math.abs(sa.w-58*MM)<0.05,'58mm width '+sa.w);assert.ok(Math.abs(sb.w-80*MM)<0.05,'80mm width '+sb.w);
 assert.ok(sa.h>150&&sa.h<600&&sb.h>150&&sb.h<600,'heights are content-sized, not A4 ('+sa.h+', '+sb.h+')');assert.ok(sa.h>sb.h,'the narrower roll needs more lines');
 assert.equal(a.h.get('x-receipt-width-mm'),'58');
 /* height follows content: five devices + a product are taller than one device */
 const ids=[];for(let i=0;i<5;i++)ids.push(await mk());await call('/products','POST',{name:'Tempered glass protector for large phones',price:500,cost:200,qty:10},T.owner);
 const prod=(await call('/products','GET',null,T.owner)).j.find(p=>/Tempered/.test(p.name));
 const big=await call('/sales','POST',{items:ids.map(id=>({id,price:395000})),lines:[{pid:prod.id,qty:2,price:500}],pay:'cash',pays:{cash:1976000},cust:'Big Buyer',branch:T.A,key:'big'+Date.now()},T.owner);assert.equal(big.s,200,JSON.stringify(big.j));
 const sbig=await size((await pdf('/sales/'+big.j.id+'/receipt.pdf?w=80',T.owner)).buf);assert.ok(sbig.h>sb.h*1.4,'taller for a bigger sale ('+sbig.h+' vs '+sb.h+')');assert.equal(sbig.pages,1);
});
test('content: invoice, customer, device details, IMEI, serial, payments, due and warranty are on the receipt',async()=>{
 const s=await sellOne({pays:{cash:100000},pay:'credit'}),r=await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.owner);
 const raw=await PDFDocument.load(r.buf);const txt=Buffer.from(await raw.save({useObjectStreams:false})).toString('latin1');
 const all=zlibText(txt);for(const w of[s.no,'Muhammad Ali Khan','iPhone 15 Pro Max','Titanium','8GB / 256GB / Natural Titanium','IMEI:','S/N: F2LXK','BALANCE DUE','WARRANTY','12 months','TOTAL (PKR)','Receipt Test Mobiles','Thank you'])assert.ok(all.includes(w),'missing on receipt: '+w);
});
function zlibText(s){let out=s;const re=/stream\r?\n([\s\S]*?)\r?\nendstream/g;let m;while((m=re.exec(s))){try{out+=zlib.inflateSync(Buffer.from(m[1],'latin1')).toString('latin1')}catch(e){}}
 /* pdf-lib writes text as hex or literal strings in the content stream; normalise both */
 return out.replace(/<([0-9A-Fa-f]+)>\s*Tj/g,(_,h)=>'('+Buffer.from(h,'hex').toString('latin1')+') Tj').replace(/\\\(/g,'(').replace(/\\\)/g,')').replace(/\)\s*Tj\s*\n?\s*\(/g,'')}
test('reprint is marked as a duplicate, counted and audited; downloads are attachments',async()=>{
 const s=await sellOne(),first=await pdf('/sales/'+s.id+'/receipt.pdf?w=58&copy=1',T.owner),second=await pdf('/sales/'+s.id+'/receipt.pdf?w=58&copy=1',T.owner);
 const t1=zlibText(Buffer.from(await (await PDFDocument.load(first.buf)).save({useObjectStreams:false})).toString('latin1')),t2=zlibText(Buffer.from(await (await PDFDocument.load(second.buf)).save({useObjectStreams:false})).toString('latin1'));
 assert.ok(t1.includes('DUPLICATE RECEIPT')&&t1.includes('Copy #1'));assert.ok(t2.includes('Copy #2'));
 const orig=zlibText(Buffer.from(await (await PDFDocument.load((await pdf('/sales/'+s.id+'/receipt.pdf?w=58',T.owner)).buf)).save({useObjectStreams:false})).toString('latin1'));assert.ok(!orig.includes('DUPLICATE'),'first print is not a duplicate');
 const au=(await call('/audit?limit=300','GET',null,T.admin)).j,rows=Array.isArray(au)?au:au.rows;assert.equal(rows.filter(x=>x.action==='receipt_reprint').length,2);
 assert.match((await pdf('/sales/'+s.id+'/receipt.pdf?w=80&download=1',T.owner)).h.get('content-disposition'),/^attachment; filename="INV-\d+-80mm\.pdf"$/);
});
test('settings drive the receipt: default width, text size, margins, logo; invalid values refused',async()=>{
 const s=await sellOne();
 assert.equal((await call('/scan-settings','PUT',{rcpt:{fsize:'huge'}},T.admin)).s,400);assert.equal((await call('/scan-settings','PUT',{rcpt:{margin:'wide'}},T.admin)).s,400);assert.equal((await call('/scan-settings','PUT',{receipt:'57'},T.admin)).s,400);
 assert.equal((await call('/scan-settings','PUT',{receipt:'58'},T.cash)).s,403);
 assert.equal((await call('/scan-settings','PUT',{receipt:'58'},T.admin)).s,200);const def=await size((await pdf('/sales/'+s.id+'/receipt.pdf',T.owner)).buf);assert.ok(Math.abs(def.w-58*MM)<0.05,'default width follows the setting');
 const small=await size((await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.owner)).buf);
 await call('/scan-settings','PUT',{rcpt:{fsize:'large'}},T.admin);const large=await size((await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.owner)).buf);assert.ok(large.h>small.h,'larger text makes a taller receipt');
 await call('/scan-settings','PUT',{rcpt:{fsize:'normal',barcode:false}},T.admin);const nob=await size((await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.owner)).buf);assert.ok(nob.h<small.h,'removing the barcode shortens it');
 await call('/scan-settings','PUT',{rcpt:{barcode:true}},T.admin);
 const b0=(await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.owner)).buf.length;
 const lg='data:image/png;base64,'+png().toString('base64');assert.equal((await call('/brand','PUT',{...(await call('/brand')).j,logoImg:lg},T.admin)).s,200);
 const withLogo=await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.owner);assert.equal(withLogo.s,200);assert.ok((await size(withLogo.buf)).h>small.h,'logo adds height');assert.ok(withLogo.buf.length>b0,'logo is embedded');
 await call('/scan-settings','PUT',{rcpt:{logo:false}},T.admin);assert.ok((await size((await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.owner)).buf)).h<=small.h+0.01,'logo can be switched off');
 await call('/scan-settings','PUT',{rcpt:{logo:true},receipt:'80'},T.admin);
});
test('access: login required, cashier of the shop may print, unknown sale and bad width refused, sample is labelled',async()=>{
 const s=await sellOne();assert.equal((await pdf('/sales/'+s.id+'/receipt.pdf?w=80')).s,401);assert.equal((await pdf('/sales/'+s.id+'/receipt.pdf?w=80',T.cash)).s,200);
 assert.equal((await pdf('/sales/nope/receipt.pdf',T.owner)).s,404);assert.equal((await pdf('/sales/'+s.id+'/receipt.pdf?w=99',T.owner)).s,400);
 const sm=await pdf('/receipt/sample.pdf?w=58',T.owner);assert.equal(sm.s,200);assert.ok(zlibText(Buffer.from(await (await PDFDocument.load(sm.buf)).save({useObjectStreams:false})).toString('latin1')).includes('SAMPLE - NOT A SALE'));
 assert.equal((await pdf('/receipt/sample.pdf?w=58')).s,401);
});
test('unsupported characters never crash the generator',async()=>{
 const s=await sellOne({cust:'علی احمد Ñandú ₨ 😀'});const r=await pdf('/sales/'+s.id+'/receipt.pdf?w=58',T.owner);assert.equal(r.s,200);assert.equal((await size(r.buf)).pages,1);
});
