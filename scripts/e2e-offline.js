/* Real-browser offline test (needs Chromium + playwright; not part of `npm test`).
   Run:  node scripts/e2e-offline.js     (starts its own temporary server with an in-memory database) */
const {chromium}=require('playwright'),{createApp}=require('../src/app'),assert=require('node:assert/strict');
const sl=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const {app}=createApp({dbFile:':memory:'}),srv=app.listen(0),base='http://localhost:'+srv.address().port;
 const api=async(p,m='GET',b,t)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:b?JSON.stringify(b):undefined});return{s:r.status,j:await r.json().catch(()=>({}))}};
 await api('/setup','POST',{business:'E2E Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 const owner=(await api('/login','POST',{username:'owner',password:'Ownr-pass-91'})).j.token;
 const mkdev=async n=>(await api('/devices','POST',{brand:'Apple',model:'iPhone '+n,storage:'128',imei:String(350000000000000+n),cost:50000,price:70000,wprice:65000,cond:'New',wm:0,wt:'Shop',supplier:'S',paid:'cash'},owner)).s;
 for(const n of[1,2,3])assert.equal(await mkdev(n),200);
 const st=(await api('/state','GET',null,owner)).j,D=Object.fromEntries(st.devices.map(d=>[d.model,d.id]));
 const br=await chromium.launch(),ctx=await br.newContext({viewport:{width:1280,height:800},serviceWorkers:'allow'}),pg=await ctx.newPage();
 const errs=[];pg.on('pageerror',e=>errs.push(e.message));
 const R=[];const ok=(n,c,x)=>{R.push([n,!!c]);console.log((c?'PASS':'FAIL')+'  '+n+(x?'  '+x:''));if(!c)process.exitCode=1};
 await pg.goto(base+'/');await pg.waitForSelector('#a2');await pg.fill('#a2','owner');await pg.fill('#a3','Ownr-pass-91');await pg.evaluate('doAuth(true)');
 await pg.waitForFunction('ME&&ME.role==="owner"');
 /* service worker + shell cache */
 await pg.evaluate('navigator.serviceWorker.ready');await pg.reload();await pg.waitForFunction('navigator.serviceWorker.controller',null,{timeout:10000});
 ok('service worker active and controlling the page',await pg.evaluate('!!navigator.serviceWorker.controller'));
 ok('manifest linked',await pg.evaluate('!!document.querySelector("link[rel=manifest]")'));
 await pg.waitForFunction('ME&&ME.role==="owner"');await pg.evaluate('need("prods","/products")');await sl(800);
 ok('shop data cached in IndexedDB',await pg.evaluate(`(async()=>{const k=await IDB.keys();return k.includes("c:/state")&&k.includes("c:/products")})()`));
 const cached=await pg.evaluate(`(async()=>JSON.stringify(await IDB.get("c:/state")).includes("password")||JSON.stringify(await IDB.get("c:/state")).includes("pass_hash"))()`);
 ok('no password material in the cached snapshot',!cached);
 ok('token is not stored in IndexedDB',!(await pg.evaluate(`(async()=>{let s="";for(const k of await IDB.keys())s+=JSON.stringify(await IDB.get(k));return s.includes(TOK)})()`)));
 /* go offline, reload: shell + data must come from cache */
 await ctx.setOffline(true);await pg.reload();await pg.waitForFunction('ME&&ME.role==="owner"',null,{timeout:10000});
 ok('app opens offline and restores the signed-in session from the device cache',await pg.evaluate('!!ME'));
 await pg.waitForSelector('#sb7.on');ok('offline banner is shown with stale-data warning',/Offline/.test(await pg.textContent('#sb7'))&&/out of date/.test(await pg.textContent('#sb7')));
 /* offline sale */
 const t0=Date.now();
 await pg.evaluate(`tab="pos";render()`);await pg.evaluate(`add("${D['iPhone 1']}")`);
 await pg.evaluate('checkout()');await sl(800);
 const q1=await pg.evaluate('JSON.stringify(QQ.map(e=>({k:e.key,s:e.status,c:e.clientAt})))');const Q=JSON.parse(q1);
 ok('sale queued as pending with a client-generated unique id',Q.length===1&&Q[0].s==='pending'&&Q[0].k.length>20);
 ok('receipt shows an OFFLINE reference, not a cloud invoice number',/OFFLINE-/.test(await pg.textContent('#modal')));
 ok('device already sold locally cannot be added to a second offline cart',await pg.evaluate(`(async()=>{await load();cart=[];add("${D['iPhone 1']}");return cart.length===0})()`));
 ok('server has no sale yet (not reported as synced)',(await api('/state','GET',null,owner)).j.sales.length===0);
 ok('admin-only changes are refused offline',await pg.evaluate(`api("/settings","PUT",{cfg:{name:"X"}}).then(()=>false,e=>/offline/i.test(e.message))`));
 /* second offline sale that will conflict: the server sells iPhone 2 meanwhile */
 await pg.evaluate(`cart=[];add("${D['iPhone 2']}")`);await pg.evaluate('checkout()');await sl(600);
 ok('two sales queued',(await pg.evaluate('live().length'))===2);
 const s2=await api('/sales','POST',{items:[{id:D['iPhone 2'],price:70000}],lines:[],branch:st.branches[0].id,pay:'cash',key:'server-side-sale'},owner);ok('(meanwhile) server sold iPhone 2',s2.s===200);
 await ctx.setOffline(false);
 await pg.waitForFunction('live().length===0',null,{timeout:20000});
 const after=(await api('/state','GET',null,owner)).j;
 const off=after.sales.filter(s=>s.items.some(i=>i.id===D['iPhone 1']));
 ok('offline sale reached the server exactly once after reconnect',off.length===1);
 ok('original sale time preserved (before reconnect)',off[0]&&off[0].at>=t0-1000&&off[0].at<t0+8000,'at='+(off[0]&&off[0].at-t0)+'ms from start');
 ok('conflicting sale was NOT applied; only the server-side sale owns iPhone 2',after.sales.filter(s=>s.items.some(i=>i.id===D['iPhone 2'])).length===1);
 const fq=JSON.parse(await pg.evaluate('JSON.stringify(failed().map(e=>({e:e.err,i:e.issue})))'));
 ok('conflict is shown as needing attention with a server issue id',fq.length===1&&fq[0].i&&/sold|available/.test(fq[0].e),JSON.stringify(fq));
 const iss=(await api('/sync/issues','GET',null,owner)).j.issues;ok('administrator sees the conflict in the review list',iss.some(i=>i.status==='open'&&/sold|available/.test(i.error)));
 ok('banner reports sales needing attention',/need/.test(await pg.textContent('#sb7')));
 /* idempotent re-send: replay the first key directly */
 const k1=Q[0].k;const rp=await api('/sales','POST',{items:[{id:D['iPhone 1'],price:70000}],lines:[],branch:st.branches[0].id,pay:'cash',key:k1,offline:true,clientAt:Date.now()},owner);
 ok('replaying a synced key is recognised as a duplicate',rp.j.duplicate===true);
 /* sync center renders */
 await pg.evaluate('go("settings");SET.sec="offline";render()');await pg.waitForFunction('document.body.innerText.includes("Sync conflicts for review")');
 ok('Sync center shows status, queue and administrator conflict review',/Last successful sync/.test(await pg.textContent('#m'))&&/Sync conflicts for review/.test(await pg.textContent('#m')));
 /* sign-out: shop cache removed, unsynced work kept */
 await pg.evaluate(`cart=[];add("${D['iPhone 3']}")`);await ctx.setOffline(true);await pg.evaluate('checkout()');await sl(500);
 await pg.evaluate('logout(1)');await sl(500);
 const keys=await pg.evaluate('IDB.keys()');ok('sign-out removes cached shop data',!keys.some(k=>String(k).startsWith('c:')),JSON.stringify(keys));
 ok('sign-out keeps the unsynced sale on the device',(await pg.evaluate('QQ.filter(e=>e.status==="pending").length'))===1);
 await ctx.setOffline(false);
 /* sign back in: pending sale syncs under the same user */
 await pg.waitForSelector('#a2');await pg.fill('#a2','owner');await pg.fill('#a3','Ownr-pass-91');await pg.evaluate('doAuth(true)');await pg.waitForFunction('live().length===0',null,{timeout:20000});
 ok('after sign-in the kept sale syncs',(await api('/state','GET',null,owner)).j.sales.some(s=>s.items.some(i=>i.id===D['iPhone 3'])));
 ok('no uncaught page errors',errs.length===0,errs.join(' | '));
 await br.close();srv.close();
 const f=R.filter(r=>!r[1]).length;console.log('\n'+(R.length-f)+'/'+R.length+' passed');process.exit(f?1:0);
})().catch(e=>{console.error(e);process.exit(1)});
