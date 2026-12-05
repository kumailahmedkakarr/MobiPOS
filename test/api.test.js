const test=require('node:test'),assert=require('node:assert/strict');
const {createApp}=require('../src/app');
let base,srv,db,T={};
const call=async(p,m='GET',b,tok)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(e){}return{s:r.status,j}};
const imei=n=>String(350000000000000+n);
const dev=(n,o={})=>({brand:'Samsung',model:'A15',storage:'4/128',imei:imei(n),cost:40000,price:50000,wprice:46000,cond:'New',wm:6,wt:'Shop',paid:'cash',...o});
const sums=async tok=>{const s=(await call('/state','GET',null,tok)).j;let d=0,c=0;s.journal.forEach(j=>j.lines.forEach(l=>{d+=l[1];c+=l[2]}));return{s,d,c}};
test.before(async()=>{const a=createApp({dbFile:':memory:'});db=a.db;srv=a.app.listen(0);base='http://localhost:'+srv.address().port});
test.after(()=>srv.close());

test('setup, login, weak password, lockout',async()=>{
 assert.equal((await call('/status')).j.configured,false);
 assert.equal((await call('/setup','POST',{business:'Shop',admin:{name:'A',username:'a',password:'short'},owner:{name:'O',username:'o',password:'Ownr-pass-91'}})).s,400);
 const r=await call('/setup','POST',{business:'Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});assert.equal(r.s,200);
 T.owner=(await call('/login','POST',{username:'owner',password:'Ownr-pass-91'})).j.token;T.admin=(await call('/login','POST',{username:'sysadmin',password:'adminpass1',portal:'admin'})).j.token;assert.ok(T.owner&&T.admin);
 assert.equal((await call('/setup','POST',{business:'x'})).s,409);
 assert.equal((await call('/status')).j.configured,true);
 assert.equal((await call('/login','POST',{username:'owner',password:'nope'})).s,401);
 assert.equal((await call('/login','POST',{username:'owner',password:'Ownr-pass-91'})).s,200);
 assert.equal((await call('/state')).s,401);
 for(let i=0;i<5;i++)await call('/login','POST',{username:'ghost',password:'x'});
 assert.equal((await call('/login','POST',{username:'ghost',password:'x'})).s,429);
});
test('owner creates branches and staff; roles enforced on server',async()=>{
 const st=(await call('/state','GET',null,T.owner)).j;T.A=st.branches[0].id;
 T.B=(await call('/branches','POST',{name:'Branch B'},T.admin)).j.id;
 T.sub=(await call('/branches','POST',{name:'Sub B',parent:T.B},T.admin)).j.id;
 assert.equal((await call('/users','POST',{name:'Cash',username:'cashier',password:'Csh-pw-4471',role:'cashier',branch:T.A},T.owner)).s,200);
 assert.equal((await call('/users','POST',{name:'CashB',username:'cashierb',password:'Csh-pw-4471',role:'cashier',branch:T.B},T.owner)).s,200);
 assert.equal((await call('/users','POST',{name:'Mgr',username:'mgr',password:'managerpw1',role:'manager',branch:T.A},T.admin)).s,200);
 assert.equal((await call('/users','POST',{name:'X',username:'cashier',password:'Csh-pw-4471',role:'cashier',branch:T.A},T.owner)).s,409);
 T.cash=(await call('/login','POST',{username:'cashier',password:'Csh-pw-4471'})).j.token;
 T.cashB=(await call('/login','POST',{username:'cashierb',password:'Csh-pw-4471'})).j.token;
 T.mgr=(await call('/login','POST',{username:'mgr',password:'managerpw1'})).j.token;
 assert.equal((await call('/devices','POST',dev(1),T.cash)).s,403);
 assert.equal((await call('/branches','POST',{name:'Hack'},T.mgr)).s,403);
 assert.equal((await call('/users','POST',{name:'a',username:'a1',password:'12345678',role:'owner',branch:T.A},T.owner)).s,400);
 assert.equal((await call('/backup','GET',null,T.cash)).s,403);
});
test('IMEI validation and uniqueness (incl. IMEI 2)',async()=>{
 assert.equal((await call('/devices','POST',dev(1),T.mgr)).s,200);
 assert.equal((await call('/devices','POST',dev(1),T.mgr)).s,409);
 assert.equal((await call('/devices','POST',dev(2,{imei2:imei(1)}),T.mgr)).s,409);
 assert.equal((await call('/devices','POST',dev(3,{imei:'123'}),T.mgr)).s,400);
 assert.equal((await call('/devices','POST',dev(4,{cost:-5}),T.mgr)).s,400);
 assert.equal((await call('/devices','POST',dev(5,{imei2:imei(6)}),T.mgr)).s,200);
 assert.equal((await call('/devices','POST',dev(6),T.mgr)).s,409);
});
test('sale is atomic, balanced, cannot be sold twice, idempotent',async()=>{
 const st=(await call('/state','GET',null,T.cash)).j,d=st.devices.find(x=>x.imei===imei(1));
 const body={items:[{id:d.id,price:50000}],pay:'cash',key:'k-1'};
 const a=await call('/sales','POST',body,T.cash);assert.equal(a.s,200);
 const again=await call('/sales','POST',body,T.cash);assert.equal(again.j.duplicate,true);assert.equal(again.j.id,a.j.id);
 const x=await sums(T.owner);assert.equal(x.s.sales.length,1);assert.equal(x.d,x.c);
 const bal=a=>x.s.journal.reduce((t,j)=>t+j.lines.filter(l=>l[0]===a).reduce((u,l)=>u+l[1]-l[2],0),0);
 assert.equal(bal(1000),-80000+50000);assert.equal(bal(4000),-50000);assert.equal(bal(5000),40000);
 assert.equal((await call('/sales','POST',{items:[{id:d.id,price:50000}],pay:'cash',key:'k-2'},T.cash)).s,400);
 const dd=x.s.devices.find(v=>v.id===d.id);assert.equal(dd.status,'sold');assert.ok(dd.war&&dd.war.m===6);
});
test('parallel sales of one device: exactly one wins',async()=>{
 await call('/devices','POST',dev(10),T.mgr);const d=(await call('/state','GET',null,T.mgr)).j.devices.find(x=>x.imei===imei(10));
 const r=await Promise.all([1,2,3,4].map(i=>call('/sales','POST',{items:[{id:d.id,price:50000}],pay:'cash',key:'p'+i},T.cash)));
 assert.equal(r.filter(x=>x.s===200).length,1);assert.equal((await sums(T.owner)).d,(await sums(T.owner)).c);
});
test('below-cost and big discount need owner approval',async()=>{
 await call('/devices','POST',dev(20),T.mgr);const d=(await call('/state','GET',null,T.mgr)).j.devices.find(x=>x.imei===imei(20));
 const low={items:[{id:d.id,price:30000}],pay:'cash'};
 assert.equal((await call('/sales','POST',low,T.cash)).s,403);
 assert.equal((await call('/settings','PUT',{pin:'9999',cfg:{maxd:5}},T.owner)).s,200);
 assert.equal((await call('/sales','POST',{...low,pin:'1111'},T.cash)).s,403);
 assert.equal((await call('/sales','POST',{...low,pin:'9999'},T.cash)).s,200);
});
test('partial payment, balance due, receipt and return',async()=>{
 await call('/devices','POST',dev(30),T.mgr);const d=(await call('/state','GET',null,T.mgr)).j.devices.find(x=>x.imei===imei(30));
 assert.equal((await call('/sales','POST',{items:[{id:d.id,price:50000}],pays:{cash:20000}},T.cash)).s,400);
 const s=await call('/sales','POST',{items:[{id:d.id,price:50000}],pays:{cash:10000,ep:10000},cust:'Ali',pay:'credit'},T.cash);assert.equal(s.s,200);
 let x=await sums(T.mgr);const sale=x.s.sales.find(v=>v.id===s.j.id);assert.equal(sale.due,30000);assert.equal(x.d,x.c);
 assert.equal((await call('/payments','POST',{cust:'Ali',amt:99999},T.cash)).s,400);
 assert.equal((await call('/payments','POST',{cust:'Ali',amt:30000},T.cash)).s,200);
 assert.equal((await call('/returns','POST',{device:d.id},T.mgr)).s,200);
 x=await sums(T.mgr);assert.equal(x.d,x.c);assert.equal(x.s.devices.find(v=>v.id===d.id).status,'in_stock');
 assert.equal((await call('/returns','POST',{device:d.id},T.mgr)).s,400);
});
test('branch isolation: other branch cannot see or sell stock',async()=>{
 const sb=(await call('/state','GET',null,T.cashB)).j;assert.equal(sb.devices.length,0);assert.equal(sb.sales.length,0);assert.equal(sb.journal.length,0);assert.equal(sb.users.length,0);
 const d=(await call('/state','GET',null,T.owner)).j.devices.find(x=>x.status==='in_stock');
 assert.equal((await call('/sales','POST',{items:[{id:d.id,price:50000}],pay:'cash'},T.cashB)).s,403);
 assert.equal((await call('/transfers','POST',{imei:d.imei,to:T.B},T.mgr)).s,403);
 assert.equal((await call('/transfers','POST',{imei:d.imei,to:T.B},T.owner)).s,200);
 assert.equal((await call('/state','GET',null,T.cashB)).j.devices.length,1);
});
test('journal and audit are append-only; backup is a JSON export without password hashes',async()=>{
 await assert.rejects(async()=>(await db.run('UPDATE journal SET note=?','x')),/append-only/);
 await assert.rejects(async()=>(await db.run('DELETE FROM journal_lines')),/append-only/);
 await assert.rejects(async()=>(await db.run('DELETE FROM audit')),/append-only/);
 const r=await fetch(base+'/api/backup',{headers:{Authorization:'Bearer '+T.owner}});assert.equal(r.status,200);
 const bk=JSON.parse(Buffer.from(await r.arrayBuffer()).toString());assert.ok(bk.tables&&bk.tables.sales,'tables exported');assert.ok(!JSON.stringify(bk).includes('pass_hash'),'no password hashes');
 assert.ok((await call('/audit','GET',null,T.admin)).j.length>5);
});

test('administrator account is separate, has its own portal and is invisible to staff',async()=>{
 const bad=async b=>(await call('/login','POST',b)).s;
 assert.equal(await bad({username:'sysadmin',password:'adminpass1'}),401);
 assert.equal(await bad({username:'owner',password:'Ownr-pass-91',portal:'admin'}),401);
 assert.equal((await call('/login','POST',{username:'sysadmin',password:'adminpass1'})).j.error,(await call('/login','POST',{username:'nobody',password:'x'})).j.error);
 const o=(await call('/state','GET',null,T.owner)).j,a=(await call('/state','GET',null,T.admin)).j;
 assert.ok(!o.users.some(u=>u.role==='superadmin'));assert.equal(o.sys,null);assert.equal(a.me.role,'superadmin');assert.ok(a.sys.accounts.some(u=>u.role==='superadmin'));assert.ok(a.sys.audit.length>0);
 for(const [m,p,b] of [['POST','/system/users',{}],['GET','/audit'],['POST','/system/users/x/password',{password:'longenough1'}]])assert.equal((await call(p,m,b,T.owner)).s,403);
 assert.equal((await call('/audit','GET',null,T.cash)).s,403);
 const mk=await call('/system/users','POST',{name:'Owner2',username:'owner2',password:'Ow2-pw-5512',role:'owner',branch:T.A},T.admin);assert.equal(mk.s,200);
 assert.equal((await call('/users/'+mk.j.id,'DELETE',null,T.owner)).s,403);
 const cu=a.sys.accounts.find(u=>u.username==='cashier');
 assert.equal((await call('/system/users/'+cu.id+'/active','POST',{active:0},T.admin)).s,200);assert.equal(await bad({username:'cashier',password:'Csh-pw-4471'}),401);
 assert.equal((await call('/system/users/'+cu.id+'/active','POST',{active:1},T.admin)).s,200);
 assert.equal((await call('/system/users/'+cu.id+'/password','POST',{password:'brandnewpw1'},T.admin)).s,200);assert.equal(await bad({username:'cashier',password:'brandnewpw1'}),200);
 const me=a.sys.accounts.find(u=>u.role==='superadmin');assert.equal((await call('/system/users/'+me.id+'/active','POST',{active:0},T.admin)).s,400);
});

test('administrator can customise name, colours, language and texts; others cannot',async()=>{
 const d=(await call('/brand')).j;assert.equal(d.name,'MobiPOS');
 const good={...d,name:'ZedPOS',headline:'Welcome to Zed',c1:'#2563eb',c2:'#111827',theme:'dark',lang:'ur',radius:'round',bullets:['One','Two'],texts:[{from:'Dashboard',to:'Home'}]};
 assert.equal((await call('/brand','PUT',good,T.owner)).s,403);assert.equal((await call('/brand','PUT',good,T.mgr)).s,403);assert.equal((await call('/brand','PUT',good)).s,401);
 assert.equal((await call('/brand','PUT',{...good,c1:'blue'},T.admin)).s,400);assert.equal((await call('/brand','PUT',{...good,name:''},T.admin)).s,400);
 assert.equal((await call('/brand','PUT',{...good,logoImg:'data:text/html;base64,AAAA'},T.admin)).s,400);assert.equal((await call('/brand','PUT',{...good,lang:'fr'},T.admin)).s,400);
 assert.equal((await call('/brand','PUT',{...good,texts:[{from:'',to:'x'}]},T.admin)).s,400);
 assert.equal((await call('/brand','PUT',good,T.admin)).s,200);
 const g=(await call('/brand')).j;assert.equal(g.name,'ZedPOS');assert.equal(g.lang,'ur');assert.equal(g.texts[0].to,'Home');assert.equal(g.c1,'#2563eb');
});

test('administrator edits and deletes; branch staff can only sell and add items',async()=>{
 const A=T.admin,mkTok=async(u,pw)=>(await call('/login','POST',{username:u,password:pw})).j.token;
 const stf=await call('/users','POST',{name:'Staff',username:'staff1',password:'staffpass1',role:'staff',branch:T.B},T.owner);assert.equal(stf.s,200);T.staff=await mkTok('staff1','staffpass1');
 assert.equal((await call('/devices','POST',dev(900),T.staff)).s,200);
 for(const [p,b] of [['/expenses',{desc:'x',amt:5}],['/returns',{device:'x'}],['/transfers',{imei:'1',to:T.A}],['/opening',{amount:5}],['/branches',{name:'z'}]])assert.equal((await call(p,'POST',b,T.staff)).s,403);
 const st=(await call('/state','GET',null,T.staff)).j;assert.ok(st.devices.every(d=>d.br===T.B||d.br===T.sub));assert.equal(st.users.length,0);assert.equal(st.sys,null);
 const d=st.devices.find(x=>x.imei===imei(900));
 const sale=await call('/sales','POST',{items:[{id:d.id,price:50000}],pay:'cash'},T.staff);assert.equal(sale.s,200);
 for(const [p,m] of [['/system/users/x','PUT'],['/system/users/x','DELETE'],['/system/branches/x','PUT'],['/system/branches/x','DELETE'],['/system/devices/x','PUT'],['/system/devices/x','DELETE']])for(const tk of [T.staff,T.owner])assert.equal((await call(p,m,{},tk)).s,403);
 const all=(await call('/state','GET',null,A)).j,u=all.sys.accounts.find(x=>x.username==='staff1');
 assert.equal((await call('/system/users/'+u.id,'PUT',{name:'Staff One',role:'cashier',branch:T.A},A)).s,200);
 assert.equal((await call('/system/users/'+u.id,'PUT',{role:'superadmin'},A)).s,400);assert.equal((await call('/system/users/'+u.id,'PUT',{username:'owner'},A)).s,409);
 assert.equal((await call('/system/users/'+u.id,'DELETE',null,A)).s,200);assert.equal((await call('/login','POST',{username:'staff1',password:'staffpass1'})).s,401);
 const me=all.sys.accounts.find(x=>x.role==='superadmin');assert.equal((await call('/system/users/'+me.id,'DELETE',null,A)).s,400);
 const nb=(await call('/branches','POST',{name:'Temp'},T.admin)).j.id;
 assert.equal((await call('/system/branches/'+nb,'PUT',{name:'Temp 2',parent:T.A},A)).s,200);assert.equal((await call('/system/branches/'+T.B,'PUT',{parent:T.sub},A)).s,400);
 assert.equal((await call('/system/branches/'+T.B,'DELETE',null,A)).s,400);assert.equal((await call('/system/branches/'+nb,'DELETE',null,A)).s,200);
 await call('/devices','POST',dev(901),T.mgr);const nd=(await call('/state','GET',null,A)).j.devices.find(x=>x.imei===imei(901));
 assert.equal((await call('/system/devices/'+nd.id,'PUT',{price:55000,wprice:48000,model:'A15 Pro'},A)).s,200);assert.equal((await call('/system/devices/'+nd.id,'PUT',{imei:imei(1)},A)).s,409);
 const after=(await call('/state','GET',null,A)).j;assert.equal(after.devices.find(x=>x.id===nd.id).price,55000);
 assert.equal((await call('/system/devices/'+nd.id,'DELETE',null,A)).s,200);assert.equal((await call('/system/devices/'+d.id,'DELETE',null,A)).s,400);
 const f=(await call('/state','GET',null,A)).j;let dr=0,cr=0;f.journal.forEach(j=>j.lines.forEach(l=>{dr+=l[1];cr+=l[2]}));assert.equal(dr,cr);assert.ok(!f.devices.some(x=>x.id===nd.id));
});

test('password policy, self credential change, token revoked after change',async()=>{
 const pw=async(password,un='zzz')=>(await call('/system/users','POST',{name:'Z',username:un,password,role:'owner',branch:T.A},T.admin)).s;
 assert.equal(await pw('abcdefgh'),400);assert.equal(await pw('12345678'),400);assert.equal(await pw('password1'),400);assert.equal(await pw('zzz1234567'),400);
 assert.equal(await pw('Str0ngPass9'),200);
 const lg=async(u,p)=>(await call('/login','POST',{username:u,password:p}));
 const old=(await lg('zzz','Str0ngPass9')).j.token;
 assert.equal((await call('/me/credentials','POST',{current:'wrong',password:'N3wPassword7'},old)).s,401);
 assert.equal((await call('/me/credentials','POST',{current:'Str0ngPass9',password:'short'},old)).s,400);
 const r=await call('/me/credentials','POST',{current:'Str0ngPass9',username:'zz2',password:'N3wPassword7'},old);assert.equal(r.s,200);
 assert.equal((await call('/state','GET',null,old)).s,401);
 assert.equal((await call('/state','GET',null,r.j.token)).s,200);
 assert.equal((await lg('zz2','N3wPassword7')).s,200);assert.equal((await lg('zzz','Str0ngPass9')).s,401);
});
