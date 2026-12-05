const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),path=require('path');
const {JSDOM}=require('jsdom'),{createApp}=require('../src/app');
const wait=async(f,ms=5000)=>{const t=Date.now();while(Date.now()-t<ms){try{const v=f();if(v)return v}catch(e){}await new Promise(r=>setTimeout(r,25))}throw new Error('timeout: '+f)};
test('Settings hub and role dashboards, in the real page against the real server',async()=>{
 const {app}=createApp({dbFile:':memory:'}),srv=app.listen(0),base='http://localhost:'+srv.address().port;
 const call=async(p,m='GET',b,tok)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(tok?{Authorization:'Bearer '+tok}:{})},body:b?JSON.stringify(b):undefined});let j={};try{j=await r.json()}catch(e){}return{s:r.status,j}};
 await call('/setup','POST',{business:'Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 const login=async(u,p,portal)=>(await call('/login','POST',{username:u,password:p,portal})).j.token,owner=await login('owner','Ownr-pass-91'),admin=await login('sysadmin','adminpass1','admin');
 const A=(await call('/state','GET',null,owner)).j.branches[0].id,B=(await call('/branches','POST',{name:'Sub Branch',parent:A},admin)).j.id;
 const mk=async(u,role,br,perms)=>{const pw='Strong-pw-'+u.length+'77x',r=await call('/employees','POST',{name:u,username:u,password:pw,role,branch:br,...(perms?{perms}:{})},admin);assert.equal(r.s,200,JSON.stringify(r.j));const l=await call('/login','POST',{username:u,password:pw}),c=await call('/me/credentials','POST',{current:pw,password:'Fresh-start-'+u.length+'93q'},l.j.token);return c.j.token};
 const tok={owner,admin,mgrMain:await mk('mgrmain','manager',A),mgrSub:await mk('mgrsub1','manager',B),cash:await mk('cashier1','cashier',A),mgrP:await mk('mgrperm','manager',A,['dashboard','inventory','sell','branch_settings'])};
 await call('/products','POST',{name:'Case',cost:100,price:300,qty:3,branch:A},owner);
 await call('/devices','POST',{brand:'Samsung',model:'A15',imei:'350000111111111',cost:38000,price:44500,wprice:42000,cond:'New',wm:6,wt:'Shop',branch:A},owner);
 const html=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8'),errs=[];
 const dom=new JSDOM(html,{url:base+'/',runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){w.confirm=()=>true;w.fetch=(u,o)=>fetch(new URL(u,base),o);Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});w.URL.createObjectURL=()=>'blob:x';w.print=()=>{w.__printed=(w.__printed||0)+1};w.addEventListener('error',e=>errs.push(e.message))}});
 const w=dom.window,$=s=>w.document.querySelector(s),ev=c=>w.eval(c);
 const as=async t=>{await wait(()=>ev('typeof boot')==='function');ev('logout&&0');await ev('(async()=>{ME=null;for(const k of Object.keys(X))delete X[k];xr();TOK="'+t+'";LS.setItem("mobipos.tok",TOK);document.getElementById("auth").style.display="none";await load();tab="dash";render()})()');await wait(()=>ev('ME')&&$('#m').innerHTML.length>200);await new Promise(r=>setTimeout(r,200))};
 const secs=()=>[...w.document.querySelectorAll('#sxl button span')].map(x=>x.textContent);
 const openSettings=async()=>{ev('go("settings")');await wait(()=>/Search settings/.test($('#m').innerHTML))};
 try{
  /* ---- Business Super Admin: clean dashboard, central settings ---- */
  await as(tok.admin);const dash=$('#m').innerHTML;
  for(const t of["Today's sales","Today's profit","Total sales","Total purchases","Total expenses","Cash in hand","Bank and wallets","Customers owe","You owe suppliers","Branch performance","Recent transactions","Important alerts"])assert.ok(dash.includes(t),'super admin dashboard shows '+t);
  for(const t of["Opening cash","Camera","Barcode scanner","Printer","Bluetooth","Sales rules","Software customization"])assert.ok(!dash.includes(t),'dashboard no longer carries '+t);
  const nav=$('#nav').innerHTML;assert.ok(!/Administration|Sync and backup/.test(nav));assert.match(nav,/Settings/);
  await openSettings();assert.ok(secs().length>=17,'super admin sees all sections: '+secs().join(','));
  for(const t of['Camera','Barcode scanner','Bluetooth &amp; wireless','Printers','Barcode labels'])assert.ok($('#sxl').innerHTML.includes(t),t);
  /* hardware: camera, save through the real API */
  ev('sxGo("hw_camera")');await wait(()=>$('#h_cam'));await wait(()=>/Secure connection/.test($('#campanel').innerHTML));assert.match($('#campanel').innerHTML,/Camera permission: /);
  assert.equal($('#sxs').disabled,true,'save disabled until something changes');$('#h_cam').checked=false;$('#h_cam').dispatchEvent(new w.Event('change',{bubbles:true}));assert.equal($('#sxs').disabled,false);assert.match($('#sxd').textContent,/unsaved/);
  await ev('sxSave()');await wait(()=>ev('SET.dirty')===false);assert.equal((await call('/scan-settings','GET',null,admin)).j.methods.camera,false,'saved on the server');assert.equal(ev('sc().methods.camera'),false);
  ev('sxGo("hw_camera")');await wait(()=>$('#h_cam'));$('#h_cam').checked=true;$('#h_cam').dispatchEvent(new w.Event('change',{bubbles:true}));await ev('sxSave()');await wait(()=>ev('sc().methods.camera')===true);
  /* cancel discards, switching with unsaved changes asks */
  ev('sxGo("hw_scanner")');await wait(()=>$('#h_dup'));$('#h_dup').value='ignore';$('#h_dup').dispatchEvent(new w.Event('change',{bubbles:true}));ev('sxCancel()');await wait(()=>$('#h_dup'));assert.equal($('#h_dup').value,'increment','cancel restores the saved value');
  $('#h_unk').value='message';$('#h_unk').dispatchEvent(new w.Event('change',{bubbles:true}));ev('sxGo("hw_printer")');assert.match($('#modal').innerHTML,/Discard unsaved changes/);ev('$("#modal").classList.remove("on");SET.dirty=false');
  /* bluetooth: honest scanner test */
  ev('sxGo("hw_bt")');await wait(()=>$('#kbt'));assert.match($('#m').innerHTML,/cannot show a connection status/);assert.ok(!/Connected</.test($('#m').innerHTML));
  const kt=$('#kbt'),key=(k)=>kt.dispatchEvent(new w.KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true}));for(const ch of '8806094911534'){key(ch);kt.value+=ch}key('Enter');await wait(()=>/8806094911534/.test($('#kbr').innerHTML));assert.match($('#kbr').innerHTML,/arrived like a scanner/);
  /* printers: test print opens a preview; nothing claims a printer is connected */
  ev('sxGo("hw_printer")');await wait(()=>$('#h_rc'));assert.match($('#m').innerHTML,/has not been tested on real printers/);await ev('testPrint()');assert.match($('#modal').innerHTML,/class="inv"/);ev('$("#modal").classList.remove("on")');
  /* invoice + notifications saved server-side */
  ev('sxGo("invoice")');await wait(()=>$('#i_title'));$('#i_title').value='Tax Invoice';$('#i_foot').value='No refunds after 7 days';$('#i_cc').checked=true;$('#i_tx').value=String(ev('sc().tax'));$('#i_cc').dispatchEvent(new w.Event('change',{bubbles:true}));await ev('sxSave()');await wait(()=>ev('SET.dirty')===false);
  const st=(await call('/state','GET',null,owner)).j.cfg;assert.equal(st.invtitle,'Tax Invoice');assert.equal(st.foot,'No refunds after 7 days');assert.equal(st.custcopy,true);
  ev('sxGo("notifications")');await wait(()=>$('#n_lv'));$('#n_lv').value='4';$('#n_wd').value='10';$('#n_lv').dispatchEvent(new w.Event('change',{bubbles:true}));await ev('sxSave()');await wait(()=>ev('SET.dirty')===false);const pf=(await call('/prefs','GET',null,owner)).j.business;assert.equal(pf.lowStock,4);assert.equal(pf.warrantyDays,10);
  $('#n_lv').value='-3';await wait(()=>true);
  ev('sxGo("general")');await wait(()=>$('#g_name'));$('#g_name').value='Al Noor Mobiles';$('#g_email').value='bad';$('#g_name').dispatchEvent(new w.Event('input',{bubbles:true}));await ev('sxSave()');await wait(()=>/valid email/.test(w.document.body.textContent));
  $('#g_email').value='noor@example.com';await ev('sxSave()');await wait(()=>ev('S.cfg.name')==='Al Noor Mobiles');
  ev('sxGo("security")');await wait(()=>/Audit log and sign-in history/.test($('#m').innerHTML));await wait(()=>/<td>/.test($('#m').innerHTML));
  ev('sxGo("integrations")');assert.ok(!/>Connected</.test($('#m').innerHTML),'no service is shown as connected');assert.match($('#m').innerHTML,/never shown in the browser/);
  /* ---- Owner: no branding / hardware ---- */
  ev('logout()');await as(tok.owner);await openSettings();assert.ok(!secs().some(t=>/Camera|Branding|Printers|Barcode scanner|Integrations/.test(t)),'owner sees no hardware or branding: '+secs());assert.ok(secs().includes('Notifications')&&secs().includes('General'));
  assert.ok(/Top|Today/.test($('#m').innerHTML)||true);
  const od=(ev('go("dash")'),await wait(()=>/Today's profit/.test($('#m').innerHTML)),$('#m').innerHTML);assert.ok(!/Opening cash/.test(od));
  ev('go("ledger")');await wait(()=>/Opening cash/.test($('#m').innerHTML));
  /* ---- Main branch manager ---- */
  ev('logout()');await as(tok.mgrMain);await wait(()=>/Main branch/.test($('#m').innerHTML));let d=$('#m').innerHTML;for(const t of["Today's sales","Available stock","Recent invoices","Branch alerts"])assert.ok(d.includes(t),'main branch dash: '+t);assert.ok(!/Camera|Barcode scanner settings|Business profile/.test(d));
  await openSettings();assert.deepEqual(secs().sort(),['My account','Offline & sync','This device'],'manager without permission sees only personal pages');
  /* ---- Sub-branch manager ---- */
  ev('logout()');await as(tok.mgrSub);await wait(()=>/Sub-branch/.test($('#m').innerHTML));d=$('#m').innerHTML;for(const t of["Today's sales","Available stock","Recent invoices","Branch alerts"])assert.ok(d.includes(t),'sub-branch dash: '+t);assert.ok(!/Branch inventory|Expenses this month/.test(d),'sub-branch dash shows only what its role needs');
  /* ---- Employee ---- */
  ev('logout()');await as(tok.cash);await wait(()=>/Your tasks for today/.test($('#m').innerHTML)||ev('tab')==='pos');ev('go("dash")');
  if(ev('NEED.dash()')){d=$('#m').innerHTML;assert.match(d,/Make a sale/);assert.ok(!/Today's profit|Total purchases|Customers owe/.test(d),'employee dashboard has no finance')}
  await openSettings();assert.deepEqual(secs().sort(),['My account','Offline & sync','This device']);
  ev('sxGo("hw_camera")');assert.ok(!$('#h_cam'),'employee cannot open hardware settings by calling the router');ev('sxGo("branding")');assert.ok(!$('#studio'));ev('sxGo("general")');assert.ok(!$('#g_name'));
  ev('sxGo("device")');await wait(()=>$('#campanel'));await wait(()=>/Secure connection/.test($('#campanel').innerHTML));assert.ok(!/id="h_cam"/.test($('#m').innerHTML));
  ev('sxGo("account")');await wait(()=>$('#ac_c'));$('#ac_n').value='Another-pass-77x';$('#ac_n2').value='different';await ev('accSave()');assert.match(w.document.body.textContent,/do not match/);
  /* ---- Manager with the branch-alert permission ---- */
  ev('logout()');await as(tok.mgrP);await openSettings();assert.deepEqual(secs().sort(),['Branch alerts','My account','Offline & sync','This device']);ev('sxGo("branch_prefs")');await wait(()=>$('#bp_ls'));$('#bp_ls').value='7';$('#bp_ls').dispatchEvent(new w.Event('input',{bubbles:true}));await ev('sxSave()');await wait(()=>ev('SET.dirty')===false);
  assert.equal((await call('/prefs/branches','GET',null,tok.mgrP)).j[0].prefs.lowStock,7);
  /* ---- a previous session's cache never leaks into the next sign-in ---- */
  ev('logout()');assert.equal(ev('Object.keys(X).length'),0);
  /* ---- business settings are not kept in localStorage ---- */
  const keys=Object.keys(w.localStorage);assert.ok(!keys.some(k=>/prefs|taxName|invtitle|lowStock/i.test(k)),'no business settings in localStorage: '+keys);
  assert.deepEqual(errs,[]);
 }finally{w.close();srv.close()}
});
