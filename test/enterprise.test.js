const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {createApp}=require('../src/app'),bcrypt=require('bcryptjs'),{DatabaseSync}=require('node:sqlite');
let base,srv,E={};
const call=async(p,m='GET',b,tok)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(e){}return{s:r.status,j}};
const PW='Zx-secret-4471',PW2='Brand-new-9920';
const imei=n=>String(360000000000000+n);
const dev=(n,br,o={})=>({brand:'Samsung',model:'A15',storage:'4/128',imei:imei(n),cost:40000,price:50000,wprice:46000,cond:'New',wm:6,wt:'Shop',paid:'cash',branch:br,...o});
// login as a fresh employee: owner creates (must change pw), employee sets own password, returns token
async function mkEmp(by,o){const r=await call('/employees','POST',{password:PW,...o},by);assert.equal(r.s,200,JSON.stringify(r.j));const l=await call('/login','POST',{username:o.username,password:PW});assert.equal(l.s,200);assert.equal(l.j.must_change,true);
 const blocked=await call('/state','GET',null,l.j.token);assert.equal(blocked.s,403);assert.equal(blocked.j.code,'must_change');
 const c=await call('/me/credentials','POST',{current:PW,password:PW2},l.j.token);assert.equal(c.s,200);return{id:r.j.id,tok:c.j.token,username:o.username}}
test.before(async()=>{const a=createApp({dbFile:':memory:'});srv=a.app.listen(0);base='http://localhost:'+srv.address().port;E.db=a.db;
 assert.equal((await call('/setup','POST',{business:'Group',admin:{name:'Admin',username:'sysadmin',password:'Adm-pass-7731'},owner:{name:'Owner',username:'theboss',password:'Own-pass-8842'}})).s,200);
 E.owner=(await call('/login','POST',{username:'theboss',password:'Own-pass-8842'})).j.token;E.admin=(await call('/login','POST',{username:'sysadmin',password:'Adm-pass-7731',portal:'admin'})).j.token;
 const mk=async(name)=>(await call('/branches','POST',{name,address:name+' road',phone:'0300'},E.admin)).j.id;
 E.b1=await mk('Branch 1');E.b2=await mk('Branch 2');E.b3=await mk('Branch 3');
 for(const [k,b] of [['1',E.b1],['2',E.b2],['3',E.b3]]){
  E['m'+k]=await mkEmp(E.admin,{name:'Manager '+k,username:'mgr'+k+'x',role:'manager',branch:b});
  E['c'+k]=await mkEmp(E.owner,{name:'Cashier '+k,username:'cash'+k+'x',role:'cashier',branch:b});
  E['i'+k]=await mkEmp(E.owner,{name:'Inventory '+k,username:'inv'+k+'x',role:'inventory',branch:b});
  E['p'+k]=await mkEmp(E.owner,{name:'Purchaser '+k,username:'pur'+k+'x',role:'purchase',branch:b});
 }});
test.after(()=>srv.close());

test('Branch purchases update the correct inventory; branch managers see only their branch',async()=>{
 assert.equal((await call('/devices','POST',dev(1,E.b1),E['p1'].tok)).s,200);
 assert.equal((await call('/devices','POST',dev(2,E.b2),E['p2'].tok)).s,200);
 assert.equal((await call('/devices','POST',dev(3,E.b3),E['p3'].tok)).s,200);
 for(const k of ['1','2','3']){const s=(await call('/state','GET',null,E['m'+k].tok)).j;assert.equal(s.devices.length,1);assert.equal(s.devices[0].imei,imei(+k));assert.equal(s.branches.length,1);assert.equal(s.users.length,0)}
 const owner=(await call('/state','GET',null,E.owner)).j;assert.equal(owner.devices.length,3);
 const sm=(await call('/summary','GET',null,E.owner)).j;assert.equal(sm.devicesInStock,3);assert.equal(sm.stockValue,120000);
});

test('Branch 1 cannot reach Branch 2 or 3 records (and the reverse), even with tampered branch ids',async()=>{
 const [m1,m2,m3,c1]=[E.m1.tok,E.m2.tok,E.m3.tok,E.c1.tok];
 assert.equal((await call('/devices','POST',dev(10,E.b2),m1)).s,403);                        // add stock to another branch
 assert.equal((await call('/devices','POST',dev(11,E.b3),m2)).s,403);
 assert.equal((await call('/summary?branch='+E.b2,'GET',null,m1)).s,403);                  // other branch summary
 assert.equal((await call('/summary?branch='+E.b3,'GET',null,m2)).s,403);
 const own=(await call('/summary?branch=all','GET',null,c1)).j;assert.equal(own.devicesInStock,1);assert.equal(own.stockValue,undefined);   // 'all' is silently limited to the caller's own branch
 const d2=(await call('/state','GET',null,E.owner)).j.devices.find(d=>d.imei===imei(2));
 const sale=await call('/sales','POST',{items:[{id:d2.id,price:50000}],pay:'cash'},m1);assert.equal(sale.s,403);   // sell another branch's device
 assert.equal((await call('/returns','POST',{device:d2.id},m1)).s,403);
 const tr=await call('/transfers','POST',{imei:imei(2),to:E.b1},m1);assert.equal(tr.s,400);assert.match(tr.j.error,/IMEI not found/);  // no existence leak
 const tr2=await call('/transfers','POST',{imei:imei(1),to:E.b2},m1);assert.equal(tr2.s,403);                                   // manager cannot push stock into another branch
 // employees of other branches are invisible and untouchable
 await call('/employees/'+E.m1.id,'PUT',{perms:[...(await call('/roles','GET',null,E.owner)).j.templates.manager.perms,'employees']},E.admin); // super admin grants employee mgmt
 const list=(await call('/employees','GET',null,m1)).j;assert.ok(list.length&&list.every(e=>e.branch===E.b1));
 assert.equal((await call('/employees/'+E.c2.id,'PUT',{name:'x'},m1)).s,404);
 assert.equal((await call('/employees/'+E.c2.id+'/password','POST',{password:'Tmp-pass-5521'},m1)).s,404);
 assert.equal((await call('/employees/'+E.c2.id+'/history','GET',null,m1)).s,404);
 assert.equal((await call('/employees/'+E.c2.id+'/active','POST',{active:0},m1)).s,404);
 assert.equal((await call('/employees','POST',{name:'Sneak',username:'sneak1x',password:PW,role:'cashier',branch:E.b2},m1)).s,400);       // create in another branch
 assert.equal((await call('/employees/'+E.c1.id,'PUT',{branch:E.b2},m1)).s,400);                                                       // move own staff to another branch
 // payments: customers of another branch are invisible and amounts do not leak
 const d1=(await call('/state','GET',null,m1)).j.devices[0];
 assert.equal((await call('/sales','POST',{items:[{id:d1.id,price:50000}],pay:'credit',cust:'Ali Traders'},m1)).s,200);
 const pr=await call('/payments','POST',{cust:'Ali Traders',amt:100},m2);assert.equal(pr.s,400);assert.doesNotMatch(pr.j.error,/50,000|50000/);
 assert.equal((await call('/state','GET',null,m2)).j.sales.length,0);assert.equal((await call('/state','GET',null,m3)).j.sales.length,0);
});

test('Branch users cannot reach Super Admin / owner routes; unauthenticated requests are rejected',async()=>{
 for(const [m,p,b] of [['GET','/audit'],['PUT','/brand',{name:'Hack'}],['POST','/system/users',{}],['GET','/branches/summary'],['GET','/backup'],['PUT','/settings',{cfg:{name:'x'}}],['POST','/branches',{name:'X'}],['PUT','/branches/'+E.b2,{name:'Taken'}],['DELETE','/system/branches/'+E.b2],['POST','/users',{}]])
  for(const t of [E.m1.tok,E.c1.tok,E.i1.tok,E.p1.tok])assert.equal((await call(p,m,b,t)).s,403,m+' '+p);
 for(const [m,p] of [['GET','/state'],['GET','/employees'],['GET','/attendance'],['GET','/summary'],['GET','/roles'],['GET','/transfers'],['GET','/branches/summary']])assert.equal((await call(p,m,null)).s,401,p);
 assert.equal((await call('/state','GET',null,'garbage')).s,401);
 const s=(await call('/state','GET',null,E.m1.tok)).j;assert.equal(s.sys,null);assert.ok(!JSON.stringify(s).includes('sysadmin'));assert.equal(s.cfg.maxd,undefined);
 // owner cannot touch the hidden administrator account or use admin-only routes
 assert.equal((await call('/audit','GET',null,E.owner)).s,403);assert.equal((await call('/brand','PUT',{name:'x'},E.owner)).s,403);
});

test('Granular permissions are enforced on the backend',async()=>{
 const csh=E.c1.tok,inv=E.i1.tok,pur=E.p1.tok;
 assert.equal((await call('/devices','POST',dev(20,E.b1),csh)).s,403);            // cashier cannot purchase
 assert.equal((await call('/expenses','POST',{desc:'x',amt:10},csh)).s,403);
 assert.equal((await call('/transfers','POST',{imei:imei(1),to:E.b1},csh)).s,403);
 const cs=(await call('/state','GET',null,csh)).j;assert.ok(cs.devices.length&&cs.devices.every(d=>d.cost===undefined),'cashier must not see purchase cost');assert.deepEqual(cs.journal,[]);
 const ms=(await call('/summary','GET',null,csh)).j;assert.equal(ms.stockValue,undefined);assert.equal(ms.profit,undefined);
 assert.equal((await call('/sales','POST',{items:[{id:cs.devices[0].id,price:1}],pay:'cash'},inv)).s,403);   // inventory staff cannot sell
 const is=(await call('/state','GET',null,inv)).j;assert.ok(is.devices[0].cost>0);                            // but sees cost
 const ps=(await call('/state','GET',null,pur)).j;assert.deepEqual(ps.sales,[]);assert.deepEqual(ps.journal,[]);
 // custom role with exactly one permission
 const only=await mkEmp(E.owner,{name:'Only sell',username:'onlysellx',role:'custom',branch:E.b3,perms:['sell','inventory']});
 assert.equal((await call('/devices','POST',dev(21,E.b3),only.tok)).s,403);assert.equal((await call('/payments','POST',{cust:'a',amt:1},only.tok)).s,403);
 assert.equal((await call('/attendance/check-in','POST',{},only.tok)).s,403);
 assert.equal((await call('/employees','GET',null,only.tok)).s,403);assert.equal((await call('/roles','GET',null,only.tok)).s,403);
 assert.equal((await call('/employees','POST',{perms:['bogus'],name:'b',username:'bogusx1',role:'custom',branch:E.b3,password:PW},E.owner)).s,400);
 // discounts need the discount permission; below-cost needs PIN or approve_discount
 const d=(await call('/state','GET',null,E.owner)).j.devices.find(x=>x.imei===imei(3));
 const nd=await mkEmp(E.owner,{name:'NoDisc',username:'nodiscx',role:'custom',branch:E.b3,perms:['sell','inventory']});
 assert.equal((await call('/sales','POST',{items:[{id:d.id,price:45000}],pay:'cash'},nd.tok)).s,403);
 assert.equal((await call('/sales','POST',{items:[{id:d.id,price:30000}],pay:'cash'},E.c3.tok)).s,403);       // cashier has discount but below cost needs owner PIN
 const ap=await mkEmp(E.owner,{name:'Approver',username:'approverx',role:'custom',branch:E.b3,perms:['sell','inventory','discount','approve_discount']});
 assert.equal((await call('/sales','POST',{items:[{id:d.id,price:42000}],pay:'cash'},ap.tok)).s,200);
});

test('Branch manager manages only own-branch employees and cannot escalate privileges',async()=>{
 const m1=E.m1.tok;
 const me=(await call('/employees','GET',null,m1)).j;assert.ok(!me.some(e=>e.id===E.m1.id),'manager does not list self');
 assert.equal((await call('/employees/'+E.m1.id,'PUT',{perms:['employees','sell']},m1)).s,404);                  // cannot edit self
 assert.equal((await call('/employees','POST',{name:'M',username:'newmgrxx',role:'manager',branch:E.b1,password:PW},m1)).s,403);   // cannot create managers
 assert.equal((await call('/employees','POST',{name:'O',username:'newownxx',role:'owner',branch:E.b1,password:PW},m1)).s,403);
 assert.equal((await call('/employees','POST',{name:'A',username:'newsuper1',role:'superadmin',branch:E.b1,password:PW},m1)).s,403);
 assert.equal((await call('/employees/'+E.m1.id,'PUT',{role:'owner'},E.admin)).s,200);                            // (admin may; restore below)
 await call('/employees/'+E.m1.id,'PUT',{role:'manager'},E.admin);
 const nc=await call('/employees','POST',{name:'New Cashier',username:'newcashx',role:'cashier',branch:E.b1,password:PW},m1);assert.equal(nc.s,200);
 assert.equal((await call('/employees','POST',{name:'Esc',username:'escalatx',role:'cashier',branch:E.b1,password:PW,perms:['sell','financials','employees']},m1)).s,403); // cannot grant 'employees'
 const lim=await call('/employees','POST',{name:'Lim',username:'limitedx',role:'custom',branch:E.b1,password:PW,perms:['sell','approve_discount']},m1);assert.equal(lim.s,403);                     // manager lacks approve_discount
 assert.equal((await call('/employees/'+nc.j.id,'PUT',{perms:['sell','view_costs','dashboard']},m1)).s,200);
 assert.equal((await call('/employees/'+nc.j.id,'PUT',{role:'manager'},m1)).s,403);
 assert.equal((await call('/employees/'+E.m1.id+'/password','POST',{password:PW2+'a'},E.c1.tok)).s,403);    // cashier cannot reset anyone
 // owner account is untouchable by managers
 const ow=(await call('/state','GET',null,E.admin)).j.sys.accounts.find(a=>a.role==='owner');assert.equal((await call('/employees/'+ow.id+'/password','POST',{password:'Hack-pass-1234'},m1)).s,404);
});

test('Suspended users cannot log in; sessions can be revoked; inactive branch blocks its users',async()=>{
 const u=await mkEmp(E.owner,{name:'Temp',username:'tempusrx',role:'cashier',branch:E.b2});
 assert.equal((await call('/state','GET',null,u.tok)).s,200);
 assert.equal((await call('/employees/'+u.id+'/revoke','POST',{},E.owner)).s,200);assert.equal((await call('/state','GET',null,u.tok)).s,401);
 assert.equal((await call('/login','POST',{username:'tempusrx',password:PW2})).s,200);
 assert.equal((await call('/employees/'+u.id+'/active','POST',{active:0},E.owner)).s,200);
 assert.equal((await call('/login','POST',{username:'tempusrx',password:PW2})).s,401);
 assert.equal((await call('/employees/'+u.id+'/active','POST',{active:1},E.owner)).s,200);
 const t=(await call('/login','POST',{username:'tempusrx',password:PW2})).j.token;assert.equal((await call('/state','GET',null,t)).s,200);
 const nb=(await call('/branches','POST',{name:'Closing'},E.admin)).j.id,w=await mkEmp(E.owner,{name:'W',username:'closingwx',role:'cashier',branch:nb});
 assert.equal((await call('/branches/'+nb,'PUT',{active:0},E.admin)).s,200);
 assert.equal((await call('/state','GET',null,w.tok)).s,401);assert.equal((await call('/login','POST',{username:'closingwx',password:PW2})).s,401);
 assert.equal((await call('/devices','POST',dev(40,nb),E.owner)).s,400);                                  // cannot add stock to an inactive branch
 assert.equal((await call('/branches/'+nb,'PUT',{active:1},E.admin)).s,200);assert.equal((await call('/login','POST',{username:'closingwx',password:PW2})).s,200);
 const out=await call('/me/logout-all','POST',{},t);assert.equal(out.s,200);assert.equal((await call('/state','GET',null,t)).s,401);
});

test('Password resets are secure: policy enforced, forced change, old password and sessions die',async()=>{
 const u=await mkEmp(E.owner,{name:'Reset Me',username:'resetmex',role:'cashier',branch:E.b3});
 assert.equal((await call('/employees/'+u.id+'/password','POST',{password:'short'},E.owner)).s,400);
 assert.equal((await call('/employees/'+u.id+'/password','POST',{password:'password123'},E.owner)).s,400);
 assert.equal((await call('/employees/'+u.id+'/password','POST',{password:'resetmex-1234'},E.owner)).s,400);   // contains username
 assert.equal((await call('/employees/'+u.id+'/password','POST',{password:'Fresh-start-3319'},E.owner)).s,200);
 assert.equal((await call('/state','GET',null,u.tok)).s,401);                                                  // old session dead
 assert.equal((await call('/login','POST',{username:'resetmex',password:PW2})).s,401);                         // old password dead
 const l=await call('/login','POST',{username:'resetmex',password:'Fresh-start-3319'});assert.equal(l.s,200);assert.equal(l.j.must_change,true);
 assert.equal((await call('/state','GET',null,l.j.token)).s,403);
 assert.equal((await call('/me/credentials','POST',{current:'Fresh-start-3319',password:'Fresh-start-3319'},l.j.token)).s,400);   // must differ
 assert.equal((await call('/me/credentials','POST',{current:'Fresh-start-3319',username:'resetmex'},l.j.token)).s,400);          // must set new password
 const ok=await call('/me/credentials','POST',{current:'Fresh-start-3319',password:'My-own-pass-5520'},l.j.token);assert.equal(ok.s,200);assert.equal((await call('/state','GET',null,ok.j.token)).s,200);
 // a manager with employee permission may reset only own-branch employees
 const r=await call('/employees/'+E.c1.id+'/password','POST',{password:'Mgr-reset-7712'},E.m1.tok);assert.equal(r.s,200);
 assert.equal((await call('/login','POST',{username:'cash1x',password:'Mgr-reset-7712'})).j.must_change,true);
 E.c1=await (async()=>{const l=await call('/login','POST',{username:'cash1x',password:'Mgr-reset-7712'});const c=await call('/me/credentials','POST',{current:'Mgr-reset-7712',password:PW2},l.j.token);return{id:E.c1.id,tok:c.j.token}})();
});

test('Attendance is branch-specific, audited, and corrections need permission and a reason',async()=>{
 assert.equal((await call('/attendance/check-in','POST',{},E.c1.tok)).s,200);
 assert.equal((await call('/attendance/check-in','POST',{},E.c1.tok)).s,409);
 assert.equal((await call('/attendance/check-out','POST',{},E.c1.tok)).s,200);assert.equal((await call('/attendance/check-out','POST',{},E.c1.tok)).s,409);
 assert.equal((await call('/attendance/check-in','POST',{},E.c2.tok)).s,200);
 const own=(await call('/attendance','GET',null,E.c1.tok)).j;assert.equal(own.length,1);assert.equal(own[0].branch,E.b1);                       // cashier sees only own
 const m1=(await call('/attendance','GET',null,E.m1.tok)).j;assert.ok(m1.length>=1&&m1.every(r=>r.branch===E.b1));assert.ok(m1.some(r=>r.user===E.c1.id));
 const m2=(await call('/attendance','GET',null,E.m2.tok)).j;assert.ok(m2.every(r=>r.branch===E.b2));assert.ok(!m2.some(r=>r.user===E.c1.id));
 const all=(await call('/attendance','GET',null,E.owner)).j;assert.ok(all.some(r=>r.branch===E.b1)&&all.some(r=>r.branch===E.b2));
 const rec=own[0];
 assert.equal((await call('/attendance/'+rec.id,'PUT',{out:Date.now(),note:'forgot'},E.c1.tok)).s,403);          // cashier cannot correct
 assert.equal((await call('/attendance/'+rec.id,'PUT',{out:Date.now(),note:'forgot'},E.m2.tok)).s,404);          // other branch manager cannot see it
 assert.equal((await call('/attendance/'+rec.id,'PUT',{out:Date.now(),note:''},E.m1.tok)).s,400);                // reason required
 assert.equal((await call('/attendance/'+rec.id,'PUT',{out:Date.now(),note:'Left late, device was offline'},E.m1.tok)).s,200);
 const au=(await call('/audit','GET',null,E.admin)).j;assert.ok(au.some(a=>a.action==='attendance_edit'));
 assert.equal((await call('/attendance','POST',{user:E.c2.id,day:'2026-01-05',in:Date.now()-5e6,note:'manual entry'},E.m1.tok)).s,404);   // manager 1 cannot mark branch 2 staff
 assert.equal((await call('/attendance','POST',{user:E.c1.id,day:'2026-01-05',in:Date.now()-5e6,note:'manual entry'},E.m1.tok)).s,200);
 const bs=(await call('/summary?branch='+E.b1,'GET',null,E.m1.tok)).j;assert.equal(bs.presentToday,1);
});

test('Stock transfers keep quantities and books accurate; only owners move stock between branches',async()=>{
 const before=(await call('/summary?branch=all','GET',null,E.owner)).j,sb1=(await call('/summary?branch='+E.b1,'GET',null,E.owner)).j,sb2=(await call('/summary?branch='+E.b2,'GET',null,E.owner)).j;
 assert.equal((await call('/devices','POST',dev(50,E.b1),E.p1.tok)).s,200);
 const mid=(await call('/summary?branch='+E.b1,'GET',null,E.owner)).j;assert.equal(mid.devicesInStock,sb1.devicesInStock+1);
 assert.equal((await call('/transfers','POST',{imei:imei(50),to:E.b2},E.owner)).s,200);
 const a1=(await call('/summary?branch='+E.b1,'GET',null,E.owner)).j,a2=(await call('/summary?branch='+E.b2,'GET',null,E.owner)).j,all=(await call('/summary?branch=all','GET',null,E.owner)).j;
 assert.equal(a1.devicesInStock,sb1.devicesInStock);assert.equal(a2.devicesInStock,sb2.devicesInStock+1);assert.equal(all.devicesInStock,before.devicesInStock+1);
 assert.equal(a2.stockValue-sb2.stockValue,40000);assert.equal(a1.stockValue,sb1.stockValue);
 assert.equal((await call('/transfers','POST',{imei:imei(50),to:E.b2},E.owner)).s,400);                           // already there
 const s2=(await call('/state','GET',null,E.m2.tok)).j;assert.ok(s2.devices.some(d=>d.imei===imei(50)));assert.ok(!(await call('/state','GET',null,E.m1.tok)).j.devices.some(d=>d.imei===imei(50)));
 let D=0,C=0;E.db.prepare('SELECT dr,cr FROM journal_lines').all().forEach(l=>{D+=l.dr;C+=l.cr});assert.equal(D,C);
 const log=(await call('/transfers','GET',null,E.owner)).j;assert.ok(log.some(t=>t.imei===imei(50)&&t.from===E.b1&&t.to===E.b2));
 assert.equal((await call('/transfers','GET',null,E.m3.tok)).j.length,0);                                          // other branches cannot see it
 assert.equal((await call('/transfers','POST',{imei:imei(50),to:E.b1},E.m2.tok)).s,403);                           // manager cannot send stock out of own branch
});

test('Super Admin / owner see every branch; branch summaries and permissions of totals are correct',async()=>{
 const r=(await call('/branches/summary','GET',null,E.owner)).j;assert.ok(r.branches.length>=4);
 const t=r.branches.reduce((a,b)=>a+b.devicesInStock,0);assert.equal(t,r.total.devicesInStock);
 const b1=r.branches.find(b=>b.id===E.b1);assert.ok(b1.managers.some(m=>m.id===E.m1.id));assert.equal(b1.address,'Branch 1 road');
 const adm=(await call('/branches/summary','GET',null,E.admin)).j;assert.equal(adm.branches.length,r.branches.length);
 const ed=await call('/branches/'+E.b1,'PUT',{name:'Branch One',address:'New address',phone:'0311',note:'Invoice note'},E.admin);assert.equal(ed.s,200);
 assert.equal((await call('/state','GET',null,E.m1.tok)).j.branches[0].address,'New address');
 assert.equal((await call('/branches/'+E.b1,'PUT',{name:''},E.admin)).s,400);
 const ms=(await call('/summary','GET',null,E.m1.tok)).j;assert.ok(ms.expenses!==undefined&&ms.profit!==undefined);assert.ok(ms.salesTotal>=50000);                 // manager sees own branch profit
 assert.ok(E.db.prepare("SELECT COUNT(*) n FROM audit WHERE action='employee_create'").get().n>=12);
 const h=(await call('/employees/'+E.m1.id+'/history','GET',null,E.admin)).j;assert.ok(h.some(x=>x.action==='login'));                                 // login history
 const own=(await call('/employees/'+E.m1.id+'/history','GET',null,E.m1.tok)).j;assert.ok(own.length>0);
});

test('Branding: extended settings validate, persist across restart, and branch users cannot change them',async()=>{
 const file=path.join(os.tmpdir(),'mobipos-brand-'+Date.now()+'.db');
 const a=createApp({dbFile:file}),s=a.app.listen(0),b='http://localhost:'+s.address().port,c=async(p,m,body,t)=>{const r=await fetch(b+'/api'+p,{method:m||'GET',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:body?JSON.stringify(body):undefined});return{s:r.status,j:await r.json().catch(()=>({}))}};
 await c('/setup','POST',{business:'B',admin:{name:'A',username:'rootadm1',password:'Adm-pass-3317'},owner:{name:'O',username:'bossuser',password:'Own-pass-4428'}});
 const at=(await c('/login','POST',{username:'rootadm1',password:'Adm-pass-3317',portal:'admin'})).j.token;
 const good={name:'Zed POS',headline:'Welcome',bullets:['a'],logo:'Z',logoImg:'',c1:'#1d4ed8',c2:'#0b1f3a',c3:'#f59e0b',ch:'#ffffff',cb:'#f8fafc',font:'serif',contrast:'high',biz:'Zed Traders',fav:'Z',currency:'Rs',datefmt:'ymd',invnote:'No refunds after 7 days',theme:'light',lang:'ur',radius:'round',texts:[]};
 assert.equal((await c('/brand','PUT',good,at)).s,200);
 for(const bad of [{...good,font:'comic'},{...good,c3:'red'},{...good,datefmt:'xx'},{...good,currency:'<script>'},{...good,contrast:'x'},{...good,fav:'javascript:alert(1)'}])assert.equal((await c('/brand','PUT',bad,at)).s,400);
 const ot=(await c('/login','POST',{username:'bossuser',password:'Own-pass-4428'})).j.token;assert.equal((await c('/brand','PUT',good,ot)).s,403);
 s.close();a.db.close();
 const a2=createApp({dbFile:file}),s2=a2.app.listen(0);const r=await fetch('http://localhost:'+s2.address().port+'/api/brand').then(x=>x.json());
 assert.equal(r.name,'Zed POS');assert.equal(r.font,'serif');assert.equal(r.c3,'#f59e0b');assert.equal(r.currency,'Rs');assert.equal(r.datefmt,'ymd');assert.equal(r.invnote,'No refunds after 7 days');assert.equal(r.lang,'ur');
 s2.close();a2.db.close();fs.rmSync(file,{force:true});fs.rmSync(file+'.secret',{force:true});
});

test('Migration: an existing database from before this upgrade keeps all its records and still works',async()=>{
 const file=path.join(os.tmpdir(),'mobipos-old-'+Date.now()+'.db'),old=new DatabaseSync(file);
 old.exec(fs.readFileSync(path.join(__dirname,'old-schema.sql'),'utf8'));
 old.prepare("INSERT INTO branches(id,name) VALUES('b0','Main branch')").run();
 old.prepare("INSERT INTO users(id,name,username,pass_hash,role,branch_id) VALUES('u1','Boss','oldboss',?,'owner','b0')").run(bcrypt.hashSync('Old-pass-2210',10));
 old.prepare("INSERT INTO users(id,name,username,pass_hash,role,branch_id) VALUES('u2','Cash','oldcash',?,'cashier','b0')").run(bcrypt.hashSync('Old-pass-3321',10));
 old.prepare("INSERT INTO devices(id,brand,model,storage,imei,cost,price,wprice,branch_id,bought_at) VALUES('d1','Apple','iPhone','4/128','350000000000099',100000,120000,0,'b0',1)").run();
 old.close();
 const a=createApp({dbFile:file}),s=a.app.listen(0),b='http://localhost:'+s.address().port,c=async(p,m,body,t)=>{const r=await fetch(b+'/api'+p,{method:m||'GET',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:body?JSON.stringify(body):undefined});return{s:r.status,j:await r.json().catch(()=>({}))}};
 assert.equal((await c('/status')).j.configured,true);
 const o=(await c('/login','POST',{username:'oldboss',password:'Old-pass-2210'}));assert.equal(o.s,200);assert.equal(o.j.must_change,false);
 const st=(await c('/state','GET',null,o.j.token)).j;assert.equal(st.devices.length,1);assert.equal(st.devices[0].cost,100000);assert.equal(st.branches[0].active,true);
 const k=(await c('/login','POST',{username:'oldcash',password:'Old-pass-3321'})).j.token;const ks=(await c('/state','GET',null,k)).j;assert.equal(ks.devices[0].cost,undefined);   // old cashier now has no cost access
 assert.equal((await c('/sales','POST',{items:[{id:'d1',price:120000}],pay:'cash'},k)).s,200);
 assert.equal((await c('/attendance/check-in','POST',{},k)).s,200);
 s.close();a.db.close();fs.rmSync(file,{force:true});fs.rmSync(file+'.secret',{force:true});
});
