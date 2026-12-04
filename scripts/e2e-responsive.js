/* Responsive audit in real Chromium: every tab and Settings section at 7 widths.
   Measures horizontal page overflow, elements cut off by the viewport, and touch-target size on phones.
   Run: node scripts/e2e-responsive.js [--shots]   (temporary in-memory server) */
const {chromium}=require('playwright'),{createApp}=require('../src/app'),fs=require('fs');
const W=[320,375,430,768,1024,1366,1920],SHOTS=process.argv.includes('--shots'),sl=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const {app}=createApp({dbFile:':memory:'}),srv=app.listen(0),base='http://localhost:'+srv.address().port;
 const api=async(p,m='GET',b,t)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:b?JSON.stringify(b):undefined});return{s:r.status,j:await r.json().catch(()=>({}))}};
 await api('/setup','POST',{business:'Responsive Test Mobile Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 const T=(await api('/login','POST',{username:'owner',password:'Ownr-pass-91'})).j.token;
 for(let n=1;n<=8;n++)await api('/devices','POST',{brand:'Samsung',model:'Galaxy A'+n+' Ultra Long Model Name',storage:'8/256',imei:String(350000000000000+n),cost:50000,price:70000,wprice:65000,cond:'New',wm:6,wt:'Shop',supplier:'Very Long Supplier Name Traders',paid:'cash'},T);
 await api('/products','POST',{name:'Tempered glass protector for very long model names',price:500,cost:200,qty:20,brand:'Generic'},T);
 const st=(await api('/state','GET',null,T)).j;
 await api('/sales','POST',{items:[{id:st.devices[0].id,price:70000}],lines:[],branch:st.branches[0].id,pay:'credit',cust:'Customer With A Very Long Name Pvt Ltd',pays:{cash:1000}},T);
 const br=await chromium.launch(),res=[];
 const audit=()=>{const vw=innerWidth,out=[];const ov=document.documentElement.scrollWidth-vw;
  const scrollParent=e=>{for(let p=e.parentElement;p&&p!==document.body;p=p.parentElement){const o=getComputedStyle(p).overflowX;if(o==='auto'||o==='scroll'||o==='hidden')return true}return false};
  const vis=e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'};
  document.querySelectorAll('body *').forEach(e=>{if(!vis(e))return;if(e.closest('nav')&&getComputedStyle(document.querySelector('nav')).transform!=='none'&&innerWidth<=900)return;if(e.closest('#cam,#auth:not([style*="block"])'))return;const r=e.getBoundingClientRect();if(r.right>vw+1&&!scrollParent(e)&&getComputedStyle(e).position!=='fixed')out.push(e.tagName.toLowerCase()+(e.className&&typeof e.className==='string'?'.'+e.className.trim().split(/\s+/)[0]:'')+':'+Math.round(r.right))});
  let small=0;const sm=[];if(vw<=768)document.querySelectorAll('button,a[href],select,input:not([type=hidden]):not([type=checkbox]):not([type=radio]),[role=button],[onclick]').forEach(e=>{if(!vis(e)||e.closest('nav')&&innerWidth<=900&&getComputedStyle(document.querySelector('nav')).transform!=='none')return;const r=e.getBoundingClientRect();if(r.height<32&&!e.closest('.tw table')||r.width<32&&r.height<32){small++;if(sm.length<3)sm.push((e.textContent||e.className||e.tagName).trim().slice(0,18)+' '+Math.round(r.width)+'x'+Math.round(r.height))}});
  const o2=[];if(ov>1)document.querySelectorAll('body *').forEach(e=>{const r=e.getBoundingClientRect();if(r.width&&r.right>vw+1&&!(e.parentElement&&e.parentElement.closest('.tw'))&&vis(e))o2.push(e.tagName.toLowerCase()+'.'+String(e.className).split(' ')[0]+':'+Math.round(r.right)+'<'+e.parentElement.tagName.toLowerCase()+'.'+String(e.parentElement.className).split(' ')[0])});return{ov,off:[...new Set(out)].slice(0,4),small,sm,o2:o2.slice(0,5)}};
 for(const [role,usr,pw,portal] of[['owner','owner','Ownr-pass-91',''],['superadmin','sysadmin','adminpass1','admin']]){const ctx=await br.newContext({viewport:{width:1280,height:800}}),pg=await ctx.newPage();const errs=[];pg.on('pageerror',e=>errs.push(e.message));
  await pg.goto(base+'/');await pg.waitForSelector('#a2');if(portal)await pg.evaluate(`showLogin("${portal}")`);await pg.fill('#a2',usr);await pg.fill('#a3',pw);await pg.evaluate('doAuth(true)');await pg.waitForFunction(`ME&&ME.role==="${role}"`);await pg.evaluate('go("settings")');await pg.waitForFunction('X.sacc&&X.prefs',null,{timeout:8000});
  const tabs=await pg.evaluate('Object.keys(N).filter(k=>okTab(k))'),secs=await pg.evaluate('SECS.filter(s=>sxVis(s)).map(s=>s.id)');
  const views=[...tabs.filter(t=>t!=='settings').map(t=>[role+' tab:'+t,`SET.sec="";go("${t}")`]),...secs.map(s=>[role+' set:'+s,`go("settings");SET.sec="${s}";render()`]),[role+' pos+cart',`go("pos");cart=[];add("${st.devices[1].id}");add("${st.devices[2].id}");render()`],[role+' invoice',`invoice(S.sales[0])`],[role+' modal-preview',`go("pos");prevInv()`]];
  for(const w of W){await pg.setViewportSize({width:w,height:w<700?740:900});
   for(const [name,code] of views){await pg.evaluate(`$("#modal").classList.remove("on");cart=[]`);await pg.evaluate(code);await sl(w<=430?260:180);
    const r=await pg.evaluate(`(${audit.toString()})()`);res.push({w,view:name,...r});
    if(process.env.DBG&&r.ov>1){console.log('DBG',w,name,await pg.evaluate(()=>{const base=document.documentElement.scrollWidth,hit=[];document.querySelectorAll('body *').forEach(e=>{const d=e.style.display;e.style.display='none';if(document.documentElement.scrollWidth<base)hit.push(e.tagName.toLowerCase()+'.'+String(e.className).split(' ')[0]+'#'+e.id);e.style.display=d});return base+' '+hit.slice(0,6).join(' ; ')}))}
    if(SHOTS&&['owner tab:pos','owner tab:dash','owner set:offline','owner pos+cart'].includes(name)&&[375,768,1366].includes(w)){fs.mkdirSync('/tmp/shots',{recursive:true});await pg.screenshot({path:`/tmp/shots/${name.replace(/[:+]/g,'_')}-${w}.png`})}}}
  if(errs.length)console.log('PAGE ERRORS',errs.slice(0,3))}
 await br.close();srv.close();
 const bad=res.filter(r=>r.ov>1||r.off.length),smallBad=res.filter(r=>r.small>0);
 console.log('views checked:',res.length,'| overflow problems:',bad.length,'| views with undersized touch targets (<32px) at <=768px:',smallBad.length);
 bad.slice(0,40).forEach(r=>console.log('  OVERFLOW',r.w,r.view,'page+'+r.ov,r.off.join(', '),'|',(r.o2||[]).join(' ; ')));
 const by={};smallBad.forEach(r=>{(by[r.view]=by[r.view]||[]).push(r.w+':'+r.small+' ['+r.sm.join('; ')+']')});Object.entries(by).slice(0,25).forEach(([k,v])=>console.log('  SMALL',k,v[0]));
 fs.writeFileSync('/tmp/resp.json',JSON.stringify(res));process.exit(bad.length?1:0)})().catch(e=>{console.error(e);process.exit(1)});
