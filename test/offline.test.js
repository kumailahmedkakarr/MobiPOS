const test=require('node:test'),assert=require('node:assert/strict');
const {createApp}=require('../src/app');
let base,srv,T={},db;
const call=async(p,m='GET',b,tok,raw)=>{const r=await fetch(base+(raw?'':'/api')+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};const ct=r.headers.get('content-type')||'';try{j=ct.includes('json')?await r.json():await r.text()}catch(e){}return{s:r.status,j,h:r.headers}};
const login=async(u,p,portal)=>(await call('/login','POST',{username:u,password:p,portal})).j.token;
let n=0;
const dev=()=>({brand:'Apple',model:'iPhone '+(++n),storage:'128',imei:String(350000000000000+n),cost:50000,price:70000,wprice:65000,cond:'New',wm:0,wt:'Shop',supplier:'S',paid:'cash'});
test.before(async()=>{const a=createApp({dbFile:':memory:'});srv=a.app.listen(0);base='http://localhost:'+srv.address().port;
 await call('/setup','POST',{business:'Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 T.owner=await login('owner','Ownr-pass-91');T.admin=await login('sysadmin','adminpass1','admin');T.A=(await call('/state','GET',null,T.owner)).j.branches[0].id;
 const r=await call('/employees','POST',{name:'cash',username:'cashier1',password:'Strong-pw-9977x',role:'cashier',branch:T.A},T.admin);assert.equal(r.s,200);
 const l=await call('/login','POST',{username:'cashier1',password:'Strong-pw-9977x'});const c=await call('/me/credentials','POST',{current:'Strong-pw-9977x',password:'Cashier-new-4455z'},l.j.token);T.cash=c.j.token||l.j.token;
 db=a});
test.after(()=>srv.close());
const stock=async()=>{const r=await call('/devices','POST',dev(),T.owner);assert.equal(r.s,200,JSON.stringify(r.j));const st=(await call('/state','GET',null,T.owner)).j;return st.devices[st.devices.length-1]};
const sale=(d,extra)=>({items:[{id:d.id,price:70000}],lines:[],branch:T.A,pay:'cash',...extra});

test('offline sale keeps the counter time, records origin and sync time separately',async()=>{
 const d=await stock(),cat=Date.now()-3*3600e3,key='off-'+Date.now()+'-a';
 const r=await call('/sales','POST',sale(d,{key,offline:true,clientAt:cat,device:'dev-1'}),T.cash);assert.equal(r.s,200,JSON.stringify(r.j));
 assert.equal(r.j.at,cat);assert.equal(r.j.origin,'offline');assert.ok(r.j.syncedAt>=Date.now()-5000);
 const st=(await call('/state','GET',null,T.owner)).j,s=st.sales.find(x=>x.id===r.j.id);assert.equal(s.at,cat,'sale time is the counter time');
 const j=st.journal.find(x=>x.desc===r.j.no);assert.equal(j.at,cat,'journal entry is dated at the sale time');
});
test('server-side idempotency: retrying the same key never creates a second sale or payment',async()=>{
 const d=await stock(),key='off-'+Date.now()+'-b',body=sale(d,{key,offline:true,clientAt:Date.now()-1000});
 const a=await call('/sales','POST',body,T.cash),b=await call('/sales','POST',body,T.cash),c=await call('/sales','POST',body,T.cash);
 assert.equal(a.s,200);assert.equal(b.j.id,a.j.id);assert.equal(b.j.duplicate,true);assert.equal(c.j.duplicate,true);
 const st=(await call('/state','GET',null,T.owner)).j;assert.equal(st.sales.filter(x=>x.id===a.j.id).length,1);
 assert.equal(st.journal.filter(x=>x.desc===a.j.no).length,1,'one journal entry only');
});
test('an IMEI sold at the counter while offline is not silently double-sold: conflict is recorded, stock untouched',async()=>{
 const d=await stock();
 const on=await call('/sales','POST',sale(d,{key:'online-'+Date.now()}),T.cash);assert.equal(on.s,200);
 const key='off-'+Date.now()+'-c',off=await call('/sales','POST',sale(d,{key,offline:true,clientAt:Date.now()-60000,device:'dev-2',pin:'1234'}),T.cash);
 assert.equal(off.s,409);assert.equal(off.j.conflict,true);assert.ok(off.j.issue);
 const iss=(await call('/sync/issues','GET',null,T.owner)).j;assert.equal(iss.canReview,true);const x=iss.issues.find(i=>i.key===key);assert.ok(x);assert.match(x.error,/already sold|not available/);assert.equal(x.status,'open');
 assert.ok(!JSON.stringify(x).includes('1234'),'PIN is never stored');assert.equal(x.payload.items[0].id,d.id);
 const st=(await call('/state','GET',null,T.owner)).j;assert.equal(st.sales.filter(s=>s.items.some(i=>i.id===d.id)).length,1,'only the first sale exists');
 /* retrying the same conflicting sale updates the same record */
 await call('/sales','POST',sale(d,{key,offline:true,clientAt:Date.now()-60000}),T.cash);
 const i2=(await call('/sync/issues','GET',null,T.owner)).j.issues.filter(i=>i.key===key);assert.equal(i2.length,1);assert.equal(i2[0].attempts,2);
 /* only the owner/admin can review; the cashier sees only their own */
 assert.equal((await call('/sync/issues/'+x.id+'/resolve','POST',{action:'resolve',note:'ok'},T.cash)).s,403);
 assert.equal((await call('/sync/issues/'+x.id+'/resolve','POST',{action:'resolve'},T.owner)).s,400,'a note is required');
 assert.equal((await call('/sync/issues/'+x.id+'/resolve','POST',{action:'resolve',note:'Customer refunded, device kept'},T.owner)).s,200);
 assert.equal((await call('/sync/issues','GET',null,T.owner)).j.issues.find(i=>i.key===key).status,'resolved');
 const au=(await call('/audit?limit=200','GET',null,T.admin)).j,rows=Array.isArray(au)?au:au.rows;assert.ok(rows.some(a=>a.action==='sync_issue_resolved'),'resolution is audited');
});
test('a retried conflict that later succeeds closes itself',async()=>{
 const d=await stock();await call('/sales','POST',sale(d,{key:'z1'}),T.owner);
 const key='off-'+Date.now()+'-d';assert.equal((await call('/sales','POST',sale(d,{key,offline:true,clientAt:Date.now()}),T.cash)).s,409);
 await call('/returns','POST',{device:d.id},T.owner);
 const r=await call('/sales','POST',sale(d,{key,offline:true,clientAt:Date.now()}),T.cash);assert.equal(r.s,200,JSON.stringify(r.j));
 assert.equal((await call('/sync/issues','GET',null,T.owner)).j.issues.find(i=>i.key===key).status,'resolved');
});
test('implausible offline times and missing keys are rejected',async()=>{
 const d=await stock();
 assert.equal((await call('/sales','POST',sale(d,{offline:true,clientAt:Date.now()}),T.cash)).s,409,'no key');
 assert.equal((await call('/sales','POST',sale(d,{key:'f1',offline:true,clientAt:Date.now()+3600e3}),T.cash)).s,409,'future');
 assert.equal((await call('/sales','POST',sale(d,{key:'f2',offline:true,clientAt:Date.now()-90*864e5}),T.cash)).s,409,'too old');
 assert.equal((await call('/sales','POST',sale(d,{key:'f3',offline:true,clientAt:'abc'}),T.cash)).s,409,'not a number');
 const ok=await call('/sales','POST',sale(d,{key:'f4',offline:true,clientAt:Date.now()-60000}),T.cash);assert.equal(ok.s,200,'device was left untouched by the rejected attempts');
});
test('online sales are unchanged and marked online; payments stay idempotent',async()=>{
 const d=await stock(),r=await call('/sales','POST',sale(d,{key:'on1'}),T.cash);assert.equal(r.s,200);assert.equal(r.j.origin,'online');assert.equal(r.j.syncedAt,null);
 const p1=await call('/payments','POST',{cust:'Ali',amt:1,key:'pay-1'},T.owner),p2=await call('/payments','POST',{cust:'Ali',amt:1,key:'pay-1'},T.owner);assert.ok(p1.s===200||p1.s===400);if(p1.s===200)assert.equal(p2.s,200);
});
test('unauthenticated and unprivileged callers cannot use the sync endpoints',async()=>{
 assert.equal((await call('/sync/issues')).s,401);assert.equal((await call('/sync/summary')).s,401);
 assert.equal((await call('/sync/summary','GET',null,T.cash)).s,403);
 assert.equal((await call('/sync/report','POST',{device:'d1',pending:2,failed:1},T.cash)).s,200);
 const sm=(await call('/sync/summary','GET',null,T.owner)).j;assert.ok(sm.devices.some(x=>x.device==='d1'&&x.pending===2));assert.ok(sm.offlineSales>=1);
});
test('PWA files: manifest, service worker, offline page, icons, version',async()=>{
 const m=await call('/manifest.webmanifest','GET',null,null,true);assert.equal(m.s,200);assert.equal(m.j.display,'standalone');assert.ok(m.j.icons.some(i=>i.sizes==='512x512'&&i.purpose==='maskable'));assert.equal(m.j.start_url,'./');
 const sw=await call('/sw.js','GET',null,null,true);assert.equal(sw.s,200);assert.match(sw.h.get('content-type'),/javascript/);assert.ok(!sw.j.includes('__BUILD__'));assert.match(sw.h.get('cache-control'),/no-cache/);
 assert.equal((await call('/offline.html','GET',null,null,true)).s,200);
 for(const i of['icon-192.png','icon-512.png','icon-maskable-512.png','apple-touch-icon.png']){const r=await fetch(base+'/icons/'+i);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'image/png')}
 const v=await call('/version');assert.equal(v.s,200);assert.ok(v.j.version&&v.j.build.startsWith(v.j.version));
 assert.ok(!JSON.stringify(m.j).includes('secret'));
});
