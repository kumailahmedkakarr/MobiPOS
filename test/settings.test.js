const test=require('node:test'),assert=require('node:assert/strict');
const {createApp}=require('../src/app');
let base,srv,T={};
const call=async(p,m='GET',b,tok)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(e){}return{s:r.status,j}};
const login=async(u,p,portal)=>(await call('/login','POST',{username:u,password:p,portal})).j.token;
test.before(async()=>{const a=createApp({dbFile:':memory:'});srv=a.app.listen(0);base='http://localhost:'+srv.address().port;
 await call('/setup','POST',{business:'Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 T.owner=await login('owner','Ownr-pass-91');T.admin=await login('sysadmin','adminpass1','admin');T.A=(await call('/state','GET',null,T.owner)).j.branches[0].id;T.B=(await call('/branches','POST',{name:'Branch B'},T.admin)).j.id;
 const mk=async(u,role,br,perms)=>{const r=await call('/employees','POST',{name:u,username:u,password:'Strong-pw-'+u.length+'77x',role,branch:br,...(perms?{perms}:{})},T.admin);assert.equal(r.s,200,JSON.stringify(r.j));const l=await call('/login','POST',{username:u,password:'Strong-pw-'+u.length+'77x'});const c=await call('/me/credentials','POST',{current:'Strong-pw-'+u.length+'77x',password:'Fresh-start-'+u.length+'93q'},l.j.token);assert.equal(c.s,200,JSON.stringify(c.j));return c.j.token};
 T.cash=await mk('cashier1','cashier',T.A);T.mgr=await mk('manager1','manager',T.A);T.mgrP=await mk('managerp','manager',T.A,['dashboard','inventory','sell','branch_settings']);T.cashB=await mk('cashierb1','cashier',T.B)});
test.after(()=>srv.close());

test('access map follows the role and is the same one the server enforces',async()=>{
 const ids=async t=>(await call('/settings/access','GET',null,t)).j.sections.map(s=>s.id);
 const sa=await ids(T.admin),ow=await ids(T.owner),ca=await ids(T.cash),mg=await ids(T.mgr),mp=await ids(T.mgrP);
 for(const k of['branding','language','hardware','general','invoice','branches','users','notifications','backup','security'])assert.ok(sa.includes(k),'superadmin '+k);
 assert.ok(!ow.includes('branding')&&!ow.includes('hardware')&&ow.includes('general')&&ow.includes('notifications'));
 assert.deepEqual(ca.sort(),['account','device','offline']);assert.deepEqual(mg.sort(),['account','device','offline']);
 assert.deepEqual(mp.sort(),['account','branch_prefs','device','offline']);
});
test('administrative settings cannot be changed by branch users, by direct API call',async()=>{
 for(const t of[T.cash,T.mgr,T.mgrP]){
  assert.equal((await call('/settings','PUT',{cfg:{name:'Hacked'}},t)).s,403);
  assert.equal((await call('/scan-settings','PUT',{tax:5},t)).s,403);
  assert.equal((await call('/brand','PUT',{name:'Hacked'},t)).s,403);
  assert.equal((await call('/prefs','PUT',{lowStock:9},t)).s,403);
  assert.equal((await call('/branches','POST',{name:'X'},t)).s,403);
  assert.equal((await call('/audit','GET',null,t)).s,403);
 }
 assert.equal((await call('/brand','PUT',{name:'Owner brand'},T.owner)).s,403,'owner cannot change branding');
 assert.equal((await call('/scan-settings','PUT',{tax:5},T.owner)).s,403,'owner cannot change hardware');
 assert.equal((await call('/prefs','GET')).s,401);
});
test('general settings: validated, saved, audited',async()=>{
 const r=await call('/settings','PUT',{cfg:{name:'Al Noor Mobiles',addr:'Quetta',phone:'0300',email:'shop@example.com',ntn:'1234567-8',invtitle:'Sales Invoice',custcopy:true}},T.owner);assert.equal(r.s,200,JSON.stringify(r.j));
 const c=(await call('/state','GET',null,T.owner)).j.cfg;assert.equal(c.name,'Al Noor Mobiles');assert.equal(c.email,'shop@example.com');assert.equal(c.invtitle,'Sales Invoice');assert.equal(c.custcopy,true);
 assert.equal((await call('/settings','PUT',{cfg:{email:'not-an-email'}},T.owner)).s,400);
 assert.equal((await call('/settings','PUT',{cfg:{name:'  '}},T.owner)).s,400);
 assert.equal((await call('/settings','PUT',{cfg:{custcopy:'yes'}},T.owner)).s,400);
 const au=(await call('/audit','GET',null,T.admin)).j;assert.ok(JSON.stringify(au).includes('settings'));
});
test('notification preferences: validation and audit',async()=>{
 assert.equal((await call('/prefs','PUT',{lowStock:5,warrantyDays:14,dueDays:7},T.owner)).s,200);
 assert.equal((await call('/prefs','PUT',{lowStock:-1},T.owner)).s,400);assert.equal((await call('/prefs','PUT',{lowStock:1.5},T.owner)).s,400);
 assert.equal((await call('/prefs','PUT',{warrantyDays:0},T.owner)).s,400);assert.equal((await call('/prefs','PUT',{lowStockOn:'yes'},T.owner)).s,400);
 const p=(await call('/prefs','GET',null,T.cash)).j;assert.equal(p.business.lowStock,5);assert.equal(p.business.warrantyDays,14);assert.equal(p.canEditBusiness,false);assert.equal(p.canEditBranch,false);
 assert.ok(JSON.stringify((await call('/audit','GET',null,T.admin)).j).includes('prefs_update'));
});
test('branch alert overrides: only the permitted manager, only their own branch',async()=>{
 assert.equal((await call('/prefs/branch/'+T.A,'PUT',{lowStock:9},T.mgr)).s,403,'manager without the permission');
 assert.equal((await call('/prefs/branch/'+T.A,'PUT',{lowStock:9},T.cash)).s,403);
 assert.equal((await call('/prefs/branch/'+T.A,'PUT',{lowStock:9},T.mgrP)).s,200,'manager with the permission');
 assert.equal((await call('/prefs/branch/'+T.B,'PUT',{lowStock:9},T.mgrP)).s,403,'another branch is refused');
 assert.equal((await call('/prefs/branch/'+T.A,'PUT',{lowStock:99999},T.mgrP)).s,400);
 assert.equal((await call('/prefs/branch/nope','PUT',{lowStock:1},T.owner)).s,404);
 const list=(await call('/prefs/branches','GET',null,T.mgrP)).j;assert.deepEqual(list.map(b=>b.id),[T.A],'only its own branch is listed');
 assert.equal((await call('/prefs/branches','GET',null,T.cash)).s,403);
 assert.equal((await call('/prefs','GET',null,T.mgrP)).j.effective.lowStock,9,'override applies to that branch');
 assert.equal((await call('/prefs','GET',null,T.cashB)).j.effective.lowStock,5,'other branch keeps the business default');
 assert.equal((await call('/prefs/branch/'+T.A,'PUT',{lowStock:null},T.owner)).s,200);
});
test('a branch user cannot grant themselves the permission',async()=>{
 const me=(await call('/state','GET',null,T.mgr)).j;assert.ok(me);
 const emps=(await call('/employees','GET',null,T.mgr));assert.equal(emps.s,403,'a manager without the employees permission has no employee management');
 const mgrId=(await call('/employees','GET',null,T.admin)).j.find(e=>e.username==='manager1').id;
 assert.equal((await call('/employees/'+mgrId,'PUT',{perms:['branch_settings','employees']},T.mgr)).s,403);
 assert.equal((await call('/employees/'+mgrId,'PUT',{perms:['branch_settings','employees']},T.mgrP)).s,403);
 assert.equal((await call('/employees/'+mgrId,'GET',null,T.mgr)).s>=400,true);
});
test('hardware settings: new fields validated, unknown-barcode handling affects the register option',async()=>{
 assert.equal((await call('/scan-settings','PUT',{unknown:'bogus'},T.admin)).s,400);
 assert.equal((await call('/scan-settings','PUT',{unknown:'message',autoPrint:true},T.admin)).s,200);
 const s=(await call('/scan-settings','GET',null,T.cash)).j;assert.equal(s.unknown,'message');assert.equal(s.autoPrint,true);
 const r=await call('/scan/9999999999994?branch='+T.A,'GET',null,T.owner);assert.equal(r.s,404);assert.equal(r.j.canRegister,false,'register option hidden when configured');
 await call('/scan-settings','PUT',{unknown:'offer'},T.admin);
 assert.equal((await call('/scan/9999999999994?branch='+T.A,'GET',null,T.owner)).j.canRegister,true);
});
test('low-stock level in the branch summary follows the saved preference',async()=>{
 await call('/devices','POST',{brand:'Itel',model:'P40',imei:'350000000000009',cost:9000,price:11000,wprice:10000,cond:'New',wm:6,wt:'Shop',branch:T.A},T.owner);
 const sold=await call('/devices','POST',{brand:'Itel',model:'P40',imei:'350000000000017',cost:9000,price:11000,wprice:10000,cond:'New',wm:6,wt:'Shop',branch:T.A},T.owner);assert.equal(sold.s,200,JSON.stringify(sold.j));
 const sale=await call('/sales','POST',{items:[{id:(await call('/state','GET',null,T.owner)).j.devices.find(d=>d.imei==='350000000000017').id,price:11000}],cust:'x',pay:'cash',key:'k1'},T.owner);
 await call('/prefs','PUT',{lowStock:0,lowStockOn:true},T.owner);
 const a=(await call('/summary?branch='+T.A,'GET',null,T.owner)).j;
 await call('/prefs','PUT',{lowStock:5},T.owner);const b=(await call('/summary?branch='+T.A,'GET',null,T.owner)).j;
 assert.ok(b.lowStock.length>=a.lowStock.length);
 await call('/prefs','PUT',{lowStockOn:false},T.owner);assert.equal((await call('/summary?branch='+T.A,'GET',null,T.owner)).j.lowStock.length,0,'alert switched off');
});
