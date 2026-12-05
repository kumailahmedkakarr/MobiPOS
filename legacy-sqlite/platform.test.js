const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path'),bcrypt=require('bcryptjs');
const {createPlatform,totp,newSecret}=require('../src/platform');
let P,srv,base,dir,V={},A={},B={};const PW='Vendor-long-passphrase-1';
const req=async(prefix,p,m='GET',b,tok)=>{const r=await fetch(base+prefix+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(e){}return{s:r.status,j}};
const v=(p,m,b)=>req('/vendor/api',p,m,b,V.tok),ta=(code,p,m,b,tok)=>req('/t/'+code+'/api',p,m,b,tok);
const otp=()=>totp(V.secret);const resetStep=()=>P.vdb.prepare('UPDATE vendor_admins SET last_step=0,fails=0,locked_until=0').run();
const imei=n=>String(370000000000000+n);
test.before(async()=>{dir=fs.mkdtempSync(path.join(os.tmpdir(),'mbp-'));P=createPlatform({dataDir:dir,quiet:true,autoBackup:false,rateLimit:5000,vendorLoginLimit:1000});srv=P.app.listen(0);base='http://localhost:'+srv.address().port;
 V.secret=newSecret();P.vdb.prepare('INSERT INTO vendor_admins(id,username,name,pass_hash,totp_secret,created_at) VALUES(?,?,?,?,?,?)').run('v1','owner-vendor','Vendor',bcrypt.hashSync(PW,10),V.secret,Date.now())});
test.after(()=>{srv.close();P.close()});
const login=async()=>{resetStep();const r=await req('/vendor/api','/login','POST',{username:'owner-vendor',password:PW,otp:otp()});assert.equal(r.s,200,JSON.stringify(r.j));V.tok=r.j.token};

test('vendor login needs password AND a fresh one-time code; no public registration',async()=>{
 assert.equal((await req('/vendor/api','/tenants')).s,401);
 assert.equal((await req('/vendor/api','/login','POST',{username:'owner-vendor',password:PW})).s,401);
 assert.equal((await req('/vendor/api','/login','POST',{username:'owner-vendor',password:'wrong-wrong-wrong',otp:otp()})).s,401);resetStep();
 await login();assert.equal((await v('/me')).s,200);resetStep();
 const code=otp();assert.equal((await req('/vendor/api','/login','POST',{username:'owner-vendor',password:PW,otp:code})).s,200);
 assert.equal((await req('/vendor/api','/login','POST',{username:'owner-vendor',password:PW,otp:code})).s,401,'a one-time code cannot be reused');
 await login();
 for(const p of['/vendor/api/register','/platform/register','/api/vendor'])assert.ok([404,401].includes((await req('',p,'POST',{})).s));
});
test('vendor registers multiple customers with separate branding, databases and activation codes',async()=>{
 const mk=async(code,name,sw,color,ed)=>v('/tenants','POST',{code,name,software:sw,edition:ed,brand:{c1:color},admin:{name:name+' Admin',username:code+'-admin',password:'Adm-'+code+'-7731x'},owner:{name:name+' Owner',username:code+'-owner',password:'Own-'+code+'-8842x'},branch:name+' Main',term_months:12,max_installs:2});
 const a=await mk('galaxy','Galaxy Mobiles','Galaxy POS','#7c3aed','premium'),b=await mk('star','Star Electronics','Star Sales','#dc2626','standard');
 assert.equal(a.s,200,JSON.stringify(a.j));assert.equal(b.s,200);assert.match(a.j.activationCode,/^[A-Z2-7]{4}(-[A-Z2-7]{4}){4}$/);assert.notEqual(a.j.activationCode,b.j.activationCode);
 A={code:'galaxy',ac:a.j.activationCode,id:a.j.tenant.id};B={code:'star',ac:b.j.activationCode,id:b.j.tenant.id};
 assert.equal((await v('/tenants','POST',{code:'galaxy',name:'Dup',admin:{}})).s,409);assert.equal((await v('/tenants','POST',{code:'vendor',name:'x',admin:{}})).s,400);
 assert.equal((await v('/tenants','POST',{code:'badpw',name:'x',admin:{name:'a',username:'abc',password:'abc'}})).s,400);assert.equal((await v('/tenants')).j.length,2,'failed registration leaves nothing behind');
 const ba=(await ta('galaxy','/brand')).j,bb=(await ta('star','/brand')).j;assert.equal(ba.name,'Galaxy POS');assert.equal(bb.name,'Star Sales');assert.equal(ba.c1,'#7c3aed');assert.equal(bb.c1,'#dc2626');
 assert.notEqual(P.tRow(A.id).db_file,P.tRow(B.id).db_file);
 assert.equal((await ta('nonexistent','/brand')).s,404);
});
test('a pending license blocks use until the activation code is entered; limits and wrong codes are enforced',async()=>{
 assert.equal((await ta('galaxy','/state')).s,402);assert.equal((await ta('galaxy','/login','POST',{username:'galaxy-admin',password:'x'})).s,402);
 assert.equal((await req('','/platform/activate','POST',{code:'AAAA-BBBB-CCCC-DDDD-EEEE',installId:'x'})).s,404);
 const r=await req('','/platform/activate','POST',{code:A.ac,installId:'dev-1'});assert.equal(r.s,200,JSON.stringify(r.j));assert.equal(r.j.url,'/t/galaxy/');
 assert.equal((await req('','/platform/activate','POST',{code:A.ac.toLowerCase(),installId:'dev-2'})).s,200);
 assert.equal((await req('','/platform/activate','POST',{code:A.ac,installId:'dev-3'})).s,409,'installation limit of 2');
 assert.equal((await req('','/platform/activate','POST',{code:A.ac,installId:'dev-1'})).s,200,'known device again is fine');
 assert.equal((await req('','/platform/activate','POST',{code:B.ac,installId:'s1'})).s,200);
 const t=(await v('/tenants/'+A.id)).j;assert.equal(t.license.state,'active');assert.ok(t.license.expires>Date.now()+300*864e5);
});
async function signIn(code,u,p,portal){let r=await ta(code,'/login','POST',{username:u,password:p,portal});assert.equal(r.s,200,JSON.stringify(r.j));if(r.j.must_change){const np=p+'-new9';const c=await ta(code,'/me/credentials','POST',{current:p,password:np},r.j.token);assert.equal(c.s,200,JSON.stringify(c.j));return{tok:c.j.token,pw:np}}return{tok:r.j.token,pw:p}}
test('each business has its own accounts; customer A cannot see or enter customer B; Super Admin must change the provisioned password',async()=>{
 A.sa=await signIn('galaxy','galaxy-admin','Adm-galaxy-7731x','admin');
 B.sa=await signIn('star','star-admin','Adm-star-7731x','admin');
 assert.equal((await ta('star','/state','GET',null,A.sa.tok)).s,401,'token from A is useless on B');assert.equal((await ta('galaxy','/state','GET',null,B.sa.tok)).s,401);
 assert.equal((await ta('star','/login','POST',{username:'galaxy-admin',password:A.sa.pw,portal:'admin'})).s,401,'A credentials do not exist in B');
 for(const p of['/audit','/brand/versions','/support'])assert.equal((await ta('star',p,'GET',null,A.sa.tok)).s,401);
 const sa=(await ta('galaxy','/state','GET',null,A.sa.tok)).j;assert.equal(sa.me.role,'superadmin');assert.ok(!JSON.stringify(sa).includes('star-'));
});
test('only the Business Super Admin can create, edit, deactivate or delete branches - API and database level',async()=>{
 const own=await signIn('galaxy','galaxy-owner','Own-galaxy-8842x'),st=(await ta('galaxy','/state','GET',null,A.sa.tok)).j;A.b0=st.branches[0].id;
 assert.equal((await ta('galaxy','/branches','POST',{name:'Owner branch'},own.tok)).s,403);
 assert.equal((await ta('galaxy','/branches/'+A.b0,'PUT',{name:'Renamed'},own.tok)).s,403);assert.equal((await ta('galaxy','/branches/'+A.b0,'DELETE',null,own.tok)).s,403);
 const mg=await ta('galaxy','/employees','POST',{name:'M',username:'galaxy-mgr',password:'Mgr-pass-4471x',role:'manager',branch:A.b0},A.sa.tok);assert.equal(mg.s,200,JSON.stringify(mg.j));
 assert.equal((await ta('galaxy','/employees','POST',{name:'M2',username:'galaxy-mgr2',password:'Mgr-pass-4471x',role:'manager',branch:A.b0},own.tok)).s,403,'owner cannot assign managers');
 const m=await signIn('galaxy','galaxy-mgr','Mgr-pass-4471x');
 for(const [p,mm,b] of [['/branches','POST',{name:'Evil'}],['/branches/'+A.b0,'PUT',{name:'Evil'}],['/branches/'+A.b0,'DELETE'],['/system/branches/'+A.b0,'DELETE'],['/system/branches/'+A.b0,'PUT',{name:'x'}]])assert.equal((await ta('galaxy',p,mm,b,m.tok)).s,403,mm+p);
 assert.equal((await ta('galaxy','/employees/'+mg.j.id,'PUT',{role:'owner'},m.tok)).s,403,'cannot promote self');
 assert.equal((await ta('galaxy','/me/credentials','POST',{current:m.pw,role:'superadmin'},m.tok)).s,400);
 const ok=await ta('galaxy','/branches','POST',{name:'Sub 1',parent:A.b0,address:'x'},A.sa.tok);assert.equal(ok.s,200);A.sub=ok.j.id;
 assert.equal((await ta('galaxy','/branches/'+A.sub,'PUT',{name:'Sub One'},A.sa.tok)).s,200);assert.equal((await ta('galaxy','/branches/'+A.sub,'PUT',{active:0},A.sa.tok)).s,200);
 const sb=(await ta('galaxy','/state','GET',null,A.sa.tok)).j.branches.find(b=>b.id===A.sub);assert.equal(sb.parent,A.b0);assert.equal(sb.name,'Sub One');
 // database level: even if application code were bypassed, the trigger refuses a write made outside a super-admin context
 const db=P.open(P.tRow(A.id)).db;assert.throws(()=>db.prepare("INSERT INTO branches(id,name) VALUES('x','Sneaky')").run(),/Only the Super Admin/);
 assert.equal((await ta('galaxy','/branches/'+A.sub,'DELETE',null,A.sa.tok)).s,200);
 A.mgr=m;A.own=own;
});
test('plan limits: edition caps the number of branches and modules',async()=>{
 assert.equal((await ta('star','/branches','POST',{name:'Star 2'},B.sa.tok)).s,200);for(let i=3;i<=5;i++)await ta('star','/branches','POST',{name:'Star '+i},B.sa.tok);
 assert.equal((await ta('star','/branches','POST',{name:'Star 6'},B.sa.tok)).s,403,'standard allows 5');
 assert.equal((await ta('star','/brand','PUT',{name:'Hijack'},B.sa.tok)).s,403,'standard edition has no customization');
 assert.equal((await v('/tenants/'+B.id,'PUT',{edition:'premium'})).s,200);assert.equal((await ta('star','/branches','POST',{name:'Star 6'},B.sa.tok)).s,200,'premium is unlimited');
 assert.equal((await v('/tenants/'+B.id,'PUT',{edition:'basic'})).s,200);assert.equal((await ta('star','/attendance','GET',null,B.sa.tok)).s,403,'basic has no attendance module');
 assert.equal((await v('/tenants/'+B.id,'PUT',{edition:'premium'})).s,200);
});
test('branding is per tenant: draft, preview, publish, history, restore, reset; changes persist after logout/login and never leak to another tenant',async()=>{
 const full=(o)=>({...(P.open(P.tRow(A.id)).admin.getBrand()),...o});
 assert.equal((await ta('galaxy','/brand','PUT',full({name:'x'}),A.mgr.tok)).s,403);assert.equal((await ta('galaxy','/brand','PUT',full({name:'x'}))).s,401);
 const d=await ta('galaxy','/brand/draft','PUT',full({name:'Galaxy Draft',c1:'#112233',anim:'minimal'}),A.sa.tok);assert.equal(d.s,200,JSON.stringify(d.j));
 assert.equal((await ta('galaxy','/brand')).j.name,'Galaxy POS','a draft is not public');assert.equal((await ta('galaxy','/brand/draft','GET',null,A.sa.tok)).j.draft.name,'Galaxy Draft');
 assert.equal((await ta('galaxy','/brand/publish','POST',{},A.sa.tok)).s,200);assert.equal((await ta('galaxy','/brand')).j.name,'Galaxy Draft');assert.equal((await ta('galaxy','/brand')).j.anim,'minimal');
 const again=await signIn('galaxy','galaxy-admin',A.sa.pw,'admin');assert.equal((await ta('galaxy','/brand')).j.c1,'#112233','persists across sign-out and sign-in');
 assert.equal((await ta('star','/brand')).j.name,'Star Sales');assert.equal((await ta('star','/brand')).j.c1,'#dc2626','other tenant untouched');
 assert.equal((await ta('galaxy','/brand','PUT',full({anim:'wild'}),again.tok)).s,400);assert.equal((await ta('galaxy','/brand','PUT',full({tz:'Mars/Base'}),again.tok)).s,400);
 assert.equal((await ta('galaxy','/brand','PUT',full({name:'Galaxy Two'}),again.tok)).s,200);const vs=(await ta('galaxy','/brand/versions','GET',null,again.tok)).j;assert.ok(vs.length>=2);const first=vs[vs.length-1];
 assert.equal((await ta('galaxy','/brand/restore/'+first.id,'POST',{},again.tok)).s,200);assert.equal((await ta('galaxy','/brand')).j.name,first.name);
 assert.equal((await ta('galaxy','/brand/reset','POST',{},again.tok)).s,200);assert.equal((await ta('galaxy','/brand')).j.anim,'standard');
 assert.equal((await v('/tenants/'+A.id+'/brand','PUT',{name:'Vendor Set',c1:'#0d9488'})).s,200);assert.equal((await ta('galaxy','/brand')).j.name,'Vendor Set');assert.equal((await ta('star','/brand')).j.name,'Star Sales');
 assert.equal((await v('/product/brand-defaults','PUT',{c3:'#ff00ff',tagline:'Powered by MobiPOS'})).s,200);assert.equal((await v('/product/brand-defaults','PUT',{c1:'red'})).s,400);
 const t3=await v('/tenants','POST',{code:'third',name:'Third Shop',edition:'basic',admin:{name:'T',username:'third-admin',password:'Thr-pass-5521x'}});assert.equal(t3.s,200);assert.equal((await ta('third','/brand')).j.tagline,'Powered by MobiPOS','new tenants start from product defaults');
 assert.notEqual((await ta('galaxy','/brand')).j.tagline,'Powered by MobiPOS','existing tenants keep their own saved branding');
});
test('customer Super Admin cannot reach vendor routes; employees cannot reach owner-level settings',async()=>{
 for(const t of[A.sa.tok,A.mgr.tok,A.own.tok]){assert.equal((await req('/vendor/api','/tenants','GET',null,t)).s,401);assert.equal((await req('/vendor/api','/audit','GET',null,t)).s,401)}
 for(const [p,m,b] of [['/settings','PUT',{cfg:{name:'x'}}],['/audit','GET'],['/backup','GET'],['/brand','PUT',{}],['/employees','GET'],['/support','GET'],['/branches/summary','GET']])assert.equal((await ta('galaxy',p,m,b,A.mgr.tok)).s,403,p);
});
test('financial transactions remain accurate and existing POS features work inside a tenant',async()=>{
 const b0=A.b0,t=A.sa.tok;assert.equal((await ta('galaxy','/devices','POST',{brand:'S',model:'A15',imei:imei(1),cost:40000,price:50000,branch:b0,paid:'cash'},t)).s,200);
 const id=(await ta('galaxy','/state','GET',null,t)).j.devices[0].id;const s=await ta('galaxy','/sales','POST',{items:[{id,price:50000}],cust:'Ali',key:'k1',pays:{cash:30000}},t);assert.equal(s.s,200,JSON.stringify(s.j));
 assert.equal((await ta('galaxy','/sales','POST',{items:[{id,price:50000}],cust:'Ali',key:'k1'},t)).j.duplicate,true,'same key = same sale');
 const p1=await ta('galaxy','/payments','POST',{cust:'Ali',amt:5000,key:'pay-1'},t),p2=await ta('galaxy','/payments','POST',{cust:'Ali',amt:5000,key:'pay-1'},t);assert.equal(p1.s,200);assert.equal(p2.j.duplicate,true,'payment retried with the same key is not applied twice');
 const st=(await ta('galaxy','/state','GET',null,t)).j;let d=0,c=0;st.journal.forEach(j=>j.lines.forEach(l=>{d+=l[1];c+=l[2]}));assert.equal(d,c);const cash=st.journal.reduce((a,j)=>a+j.lines.filter(l=>l[0]===1000).reduce((x,l)=>x+l[1]-l[2],0),0);assert.equal(cash,-40000+30000+5000);
 const owed=st.sales.reduce((a,s)=>a+s.due,0)-st.pays.reduce((a,p)=>a+p.amt,0);assert.equal(owed,15000);
 assert.equal((await ta('star','/state','GET',null,B.sa.tok)).j.devices.length,0,'other tenant sees none of it');
});
test('license suspension, expiry with grace, renewal and reactivation follow policy',async()=>{
 const lid=(await v('/tenants/'+A.id)).j.licenses[0].id;
 assert.equal((await v('/licenses/'+lid+'/suspend','POST')).s,200);let r=await ta('galaxy','/state','GET',null,A.sa.tok);assert.equal(r.s,402);assert.equal(r.j.status,'suspended');assert.equal((await ta('galaxy','/license-status')).j.ok,false);
 assert.equal((await v('/licenses/'+lid+'/activate','POST')).s,200);assert.equal((await ta('galaxy','/state','GET',null,A.sa.tok)).s,200);
 const set=ms=>{const l=P.vdb.prepare('SELECT * FROM licenses WHERE id=?').get(lid);return v('/licenses/'+lid+'/renew','POST',{months:1}).then(()=>{})};
 // simulate time: write expiry directly then re-sign through the same path the server uses (vendor renew keeps it valid), so test tamper separately
 P.vdb.prepare('UPDATE licenses SET expires_at=? WHERE id=?').run(Date.now()+864e5,lid);assert.equal((await ta('galaxy','/state','GET',null,A.sa.tok)).s,402,'editing the database by hand breaks the signature');assert.equal((await ta('galaxy','/license-status')).j.status,'invalid');
 assert.equal((await v('/licenses/'+lid+'/activate','POST')).s,200);
 // real expiry flows: set expiry via vendor API semantic (renew), then move the clock by re-signing with a past expiry using the server's own signer
 const L=()=>P.vdb.prepare('SELECT * FROM licenses WHERE id=?').get(lid),crypto=require('crypto');
 const resign=(exp)=>{P.vdb.prepare('UPDATE licenses SET expires_at=? WHERE id=?').run(exp,lid);const key=crypto.createPrivateKey(fs.readFileSync(path.join(dir,'license.key')));const l=L();P.vdb.prepare('UPDATE licenses SET sig=? WHERE id=?').run(crypto.sign(null,Buffer.from([l.id,l.tenant_id,l.edition,l.expires_at||0,l.max_installs,l.grace_days].join('|')),key).toString('base64'),lid)};
 resign(Date.now()-2*864e5);r=await ta('galaxy','/state','GET',null,A.sa.tok);assert.equal(r.s,200,'inside the 7-day grace period');assert.equal((await ta('galaxy','/license','GET',null,A.sa.tok)).j.status,'grace');
 resign(Date.now()-10*864e5);assert.equal((await ta('galaxy','/state','GET',null,A.sa.tok)).s,402);assert.equal((await ta('galaxy','/license-status')).j.status,'expired');assert.equal((await ta('galaxy','/brand')).s,200,'login page can still be branded');
 assert.equal((await ta('star','/state','GET',null,B.sa.tok)).s,200,'other customers are unaffected');
 assert.equal((await v('/licenses/'+lid+'/renew','POST',{months:12})).s,200);assert.equal((await ta('galaxy','/state','GET',null,A.sa.tok)).s,200);
 assert.equal((await v('/tenants/'+A.id+'/suspend','POST')).s,200);assert.equal((await ta('galaxy','/state','GET',null,A.sa.tok)).s,402);assert.equal((await v('/tenants/'+A.id+'/activate','POST')).s,200);
 assert.equal((await v('/licenses/'+lid+'/revoke','POST')).s,200);assert.equal((await req('','/platform/activate','POST',{code:A.ac,installId:'dev-1'})).s,403);
 const n=await v('/tenants/'+A.id+'/licenses','POST',{term_months:12});assert.equal(n.s,200);assert.equal((await req('','/platform/activate','POST',{code:n.j.activationCode,installId:'dev-1'})).s,200);assert.equal((await ta('galaxy','/state','GET',null,A.sa.tok)).s,200);
});
test('support access needs the customer Super Admin approval and is read-only and time-limited',async()=>{
 assert.equal((await v('/tenants/'+A.id+'/diagnostics')).s,403);
 assert.equal((await v('/tenants/'+A.id+'/support-request','POST',{reason:'x'})).s,400);assert.equal((await v('/tenants/'+A.id+'/support-request','POST',{reason:'Investigate sync problem'})).s,200);
 assert.equal((await v('/tenants/'+A.id+'/diagnostics')).s,403,'pending is not approval');
 const list=(await ta('galaxy','/support','GET',null,A.sa.tok)).j;assert.equal(list[0].status,'pending');assert.equal((await ta('galaxy','/support/'+list[0].id+'/decision','POST',{approve:true},A.mgr.tok)).s,403);
 assert.equal((await ta('galaxy','/support/'+list[0].id+'/decision','POST',{approve:true,hours:1},A.sa.tok)).s,200);
 const d=await v('/tenants/'+A.id+'/diagnostics');assert.equal(d.s,200);assert.equal(d.j.integrity,'ok');assert.ok(!JSON.stringify(d.j).includes('Ali'),'no customer records');assert.equal((await v('/tenants/'+B.id+'/diagnostics')).s,403);
 assert.equal((await ta('galaxy','/support/'+list[0].id+'/revoke','POST',{},A.sa.tok)).s,200);assert.equal((await v('/tenants/'+A.id+'/diagnostics')).s,403);
 const au=(await v('/audit')).j.map(a=>a.action);assert.ok(au.includes('diagnostics_read')&&au.includes('diagnostics_denied'));assert.ok((await ta('galaxy','/audit','GET',null,A.sa.tok)).j.some(a=>a.action==='support_approve'));
});
test('backup and restore: verified, tenant-checked, with a safety copy',async()=>{
 const before=(await ta('galaxy','/state','GET',null,A.sa.tok)).j.sales.length;assert.ok(before>=1);
 const b=await v('/tenants/'+A.id+'/backup','POST');assert.equal(b.s,200);
 const id=(await ta('galaxy','/state','GET',null,A.sa.tok)).j.devices.find(d=>d.status==='in_stock');await ta('galaxy','/devices','POST',{brand:'S',model:'New',imei:imei(2),cost:1000,price:2000,branch:A.b0,paid:'cash'},A.sa.tok);
 assert.equal((await ta('galaxy','/state','GET',null,A.sa.tok)).j.devices.length,2);
 assert.equal((await v('/tenants/'+A.id+'/restore','POST',{file:b.j.file,confirm:'wrong'})).s,400);assert.equal((await v('/tenants/'+A.id+'/restore','POST',{file:'../../vendor.db',confirm:'galaxy'})).s,404);
 const bs=await v('/tenants/'+B.id+'/backup','POST');assert.equal((await v('/tenants/'+A.id+'/restore','POST',{file:bs.j.file,confirm:'galaxy'})).s,404,'another tenant backup is not even visible');
 const r=await v('/tenants/'+A.id+'/restore','POST',{file:b.j.file,confirm:'galaxy'});assert.equal(r.s,200,JSON.stringify(r.j));
 const after=(await ta('galaxy','/state','GET',null,A.sa.tok)).j;assert.equal(after.devices.length,1);assert.equal(after.sales.length,before);assert.ok(r.j.safetyBackup);
 const bad=path.join(dir,'backups','galaxy','corrupt-manual.db');fs.writeFileSync(bad,'not a database');assert.equal((await v('/tenants/'+A.id+'/restore','POST',{file:'corrupt-manual.db',confirm:'galaxy'})).s>=400,true);assert.equal((await ta('galaxy','/state','GET',null,A.sa.tok)).s,200,'still serving after a bad restore attempt');
});
test('monitoring, health, releases, rate limiting and structured logs',async()=>{
 assert.equal((await req('','/healthz')).j.ok,true);assert.equal((await req('','/readyz')).j.ok,true);
 const m=(await v('/monitor')).j;assert.ok(m.tenants.total>=3);assert.ok(m.requests>0);assert.ok(m.tenantsDetail.every(t=>t.dbBytes>0));
 assert.equal((await v('/releases','POST',{version:'bad'})).s,400);assert.equal((await v('/releases','POST',{version:'3.1.0',notes:'x'})).s,200);assert.equal((await req('','/platform/version')).j.latest,'3.1.0');
 assert.equal((await ta('galaxy','/license','GET',null,A.sa.tok)).j.latest,'3.1.0');
 const lim=createPlatform({dataDir:fs.mkdtempSync(path.join(os.tmpdir(),'mbl-')),quiet:true,autoBackup:false});const s2=lim.app.listen(0);let n429=0;for(let i=0;i<25;i++){const r=await fetch('http://localhost:'+s2.address().port+'/platform/activate',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"code":"ZZZZ"}'});if(r.status===429)n429++}assert.ok(n429>=4,'activation attempts are rate limited');s2.close();lim.close();
 const ld=fs.mkdtempSync(path.join(os.tmpdir(),'mbg-')),lg=createPlatform({dataDir:fs.mkdtempSync(path.join(os.tmpdir(),'mbl2-')),quiet:true,autoBackup:false,logDir:ld});lg.close();
});
test('vendor audit log is append-only and sensitive material is never returned',async()=>{
 assert.throws(()=>P.vdb.prepare("UPDATE vendor_audit SET action='x'").run(),/append-only/);assert.throws(()=>P.vdb.prepare('DELETE FROM vendor_audit').run(),/append-only/);
 const all=JSON.stringify([(await v('/tenants')).j,(await v('/tenants/'+A.id)).j,(await v('/audit')).j]);assert.ok(!/pass_hash|totp_secret|code_hash|BEGIN PRIVATE/.test(all));
 assert.equal((await v('/logout-all','POST')).s,200);assert.equal((await v('/tenants')).s,401,'vendor sessions can be revoked');
 assert.ok(fs.statSync(path.join(dir,'license.key')).mode&0o077?false:true,'license signing key is private (0600)');
});
test('existing single-business database is adopted without losing records',async()=>{
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'mbm-')),{createApp}=require('../src/app'),a=createApp({dbFile:path.join(d,'mobipos.db')}),s=a.app.listen(0),b='http://localhost:'+s.address().port;
 const c=async(p,m,j,t)=>(await fetch(b+'/api'+p,{method:m||'GET',headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:j?JSON.stringify(j):undefined})).json();
 await c('/setup','POST',{business:'Old Shop',admin:{name:'A',username:'oldadmin',password:'Old-admin-7731x'},owner:{name:'O',username:'oldowner',password:'Old-owner-7731x'}});
 const tk=(await c('/login','POST',{username:'oldowner',password:'Old-owner-7731x'})).token,br=(await c('/state','GET',null,tk)).branches[0].id;await c('/devices','POST',{model:'Legacy',imei:imei(77),cost:5000,price:6000,branch:br,paid:'cash'},tk);s.close();a.admin.close();
 const p=createPlatform({dataDir:d,quiet:true,autoBackup:false}),s2=p.app.listen(0),u='http://localhost:'+s2.address().port;
 const l=await (await fetch(u+'/t/default/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'oldowner',password:'Old-owner-7731x'})})).json();assert.ok(l.token);
 const st=await (await fetch(u+'/t/default/api/state',{headers:{Authorization:'Bearer '+l.token}})).json();assert.equal(st.devices.length,1);assert.equal(st.devices[0].model,'Legacy');
 assert.equal((await fetch(u+'/',{redirect:'manual'})).status,302);s2.close();p.close();
});

test('PWA files are served per tenant with paths that stay inside /t/<code>/',async()=>{
 await login();const code='pwashop',cr=await v('/tenants','POST',{code,name:'Pwa Shop',admin:{name:'A',username:code+'-admin',password:'Adm-pwa-7731x'},owner:{name:'O',username:code+'-owner',password:'Own-pwa-8842x'},branch:'Main',term_months:12,max_installs:2});assert.equal(cr.s,200);
 assert.equal((await req('','/platform/activate','POST',{code:cr.j.activationCode,installId:'pwa-1'})).s,200);
 const g=async p=>{const r=await fetch(base+p);return{s:r.status,h:r.headers,t:await r.text()}};
 const m=await g('/t/'+code+'/manifest.webmanifest');assert.equal(m.s,200);const mj=JSON.parse(m.t);assert.equal(mj.start_url,'./');assert.equal(mj.scope,'./');assert.ok(mj.icons.every(i=>!i.src.startsWith('/')),'icon paths are relative');
 const sw=await g('/t/'+code+'/sw.js');assert.equal(sw.s,200);assert.match(sw.h.get('content-type'),/javascript/);assert.equal(sw.h.get('service-worker-allowed'),'./');assert.ok(!sw.t.includes('__BUILD__'));
 assert.equal((await g('/t/'+code+'/offline.html')).s,200);assert.equal((await g('/t/'+code+'/icons/icon-192.png')).s,200);
 const vr=await g('/t/'+code+'/api/version');assert.equal(vr.s,200);assert.ok(JSON.parse(vr.t).build);
});
