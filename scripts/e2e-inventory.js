/* Real-Chromium test of the inventory, Incomplete Stock, bulk entry and receipt UI at phone and laptop widths.
   Run: node scripts/e2e-inventory.js [--shots]   (temporary in-memory server) */
const {chromium}=require('playwright'),{createApp}=require('../src/app'),fs=require('fs');
const SHOTS=process.argv.includes('--shots'),sl=ms=>new Promise(r=>setTimeout(r,ms));let fails=0;
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)fails++};
(async()=>{
 const {app}=createApp({dbFile:':memory:'}),srv=app.listen(0),base='http://localhost:'+srv.address().port;
 const api=async(p,m='GET',b,t)=>{const r=await fetch(base+'/api'+p,{method:m,headers:{'Content-Type':'application/json',...(t?{Authorization:'Bearer '+t}:{})},body:b?JSON.stringify(b):undefined});return{s:r.status,j:await r.json().catch(()=>({}))}};
 await api('/setup','POST',{business:'Inventory UI Test Shop',admin:{name:'Admin',username:'sysadmin',password:'adminpass1'},owner:{name:'Owner',username:'owner',password:'Ownr-pass-91'}});
 const T=(await api('/login','POST',{username:'owner',password:'Ownr-pass-91'})).j.token,A=(await api('/state','GET',null,T)).j.branches[0].id;
 const units=[];for(let i=1;i<=120;i++)units.push({imei:String(356000000000000+i*7),serial:'SN'+String(100000+i)});
 const bk=await api('/inventory/bulk','POST',{common:{brand:'Samsung',model:'Galaxy A15',variant:'4G',ram:'4GB',storage:'128GB',color:'Blue',cost:40000,price:52000,supplier:'Sup',branch:A,wm:6,wt:'Shop'},units,paid:'cash'},T);
 ok(bk.s===200&&bk.j.saved===120,'seeded 120 units of the same model in one bulk call');
 await api('/devices','POST',{brand:'Apple',model:'iPhone 14',storage:'128GB',imei:'357000000000011',cost:0,price:0,incomplete:true,branch:A},T);
 const br=await chromium.launch();
 for(const [label,vp] of[['phone',{width:375,height:760}],['laptop',{width:1366,height:800}]]){
  const ctx=await br.newContext({viewport:vp}),pg=await ctx.newPage(),errs=[];pg.on('pageerror',e=>errs.push(e.message));pg.on('dialog',d=>d.accept());
  await pg.goto(base+'/');await pg.waitForSelector('#a2');await pg.fill('#a2','owner');await pg.fill('#a3','Ownr-pass-91');await pg.evaluate('doAuth(true)');await pg.waitForFunction('ME&&ME.role==="owner"');await sl(400);
  await pg.evaluate('go("stock")');await pg.waitForSelector('#ivq_stock');await pg.waitForFunction('document.querySelectorAll("#main tbody tr, main tbody tr, tbody tr").length>0');
  const rows=()=>pg.evaluate('document.querySelectorAll("tbody tr").length');
  ok(await rows()===25,label+': inventory shows page 1 of 25 rows (server-paged), not all 121');
  ok(await pg.evaluate('document.body.scrollWidth<=innerWidth+1'),label+': no horizontal page overflow on Inventory');
  await pg.evaluate('ivSet("stock",{page:3})');await sl(500);ok(/Page 3/.test(await pg.evaluate('document.body.innerText')),label+': pager moves to page 3');
  await pg.fill('#ivq_stock','356000000000028');await sl(700);ok(await rows()===1,label+': search by exact IMEI returns one device');
  await pg.fill('#ivq_stock','SN100005');await sl(700);ok(await rows()===1,label+': search by serial returns one device');
  await pg.fill('#ivq_stock','');await sl(700);await pg.evaluate('ivSet("stock",{mode:"models",page:1})');await sl(600);
  const mt=await pg.evaluate('document.body.innerText');ok(/Galaxy A15/.test(mt)&&/120/.test(mt)&&/iPhone 14/.test(mt),label+': model totals list Galaxy A15 = 120 and iPhone 14');
  if(SHOTS){fs.mkdirSync('/tmp/shots',{recursive:true});await pg.screenshot({path:`/tmp/shots/inv-models-${label}.png`})}
  await pg.evaluate('ivSet("stock",{mode:"list",view:"incomplete",page:1})');await sl(600);ok(await rows()===1,label+': Incomplete filter shows the one incomplete device');
  /* Incomplete Stock section */
  await pg.evaluate('go("incomplete")');await pg.waitForSelector('#ivq_inc');await sl(700);
  const it=await pg.evaluate('document.body.innerText');ok(/Brand|Variant|Selling price|Purchase price/.test(it)&&/iPhone 14/.test(it),label+': Incomplete Stock lists missing fields for the iPhone');
  ok(await pg.evaluate('document.body.scrollWidth<=innerWidth+1'),label+': no horizontal page overflow on Incomplete Stock');
  if(SHOTS)await pg.screenshot({path:`/tmp/shots/incomplete-${label}.png`});
  if(label==='laptop'){
   const id=(await api('/inventory?view=incomplete','GET',null,T)).j.items[0].id;
   /* completion is refused until the required fields exist */
   await pg.evaluate(`ivAct("${id}","complete")`);await sl(500);ok(/Still missing/.test(await pg.evaluate('document.getElementById("msg").textContent')),'laptop: Mark Complete refuses while details are missing');
   await pg.evaluate('closeM()');
   await api('/inventory/'+id,'PUT',{brand:'Apple',variant:'128',supplier:'Sup',cost:150000,price:190000},T);
   await pg.evaluate('ivBump()');await pg.evaluate(`ivAct("${id}","complete")`);await sl(700);ok((await api('/inventory/'+id,'GET',null,T)).j.device.incomplete===false,'laptop: Mark Complete works once details are filled in');
   /* missing / found / delete / restore through the real modals */
   await pg.evaluate(`ivAct("${id}","missing")`);await pg.fill('#rb_t','Not on shelf during count');await pg.click('text=Mark missing >> nth=-1');await sl(700);
   ok((await api('/inventory/'+id,'GET',null,T)).j.device.sstate==='missing','laptop: Mark Missing through the UI');
   await pg.evaluate(`ivAct("${id}","found")`);await pg.fill('#rb_t','Found in drawer');await pg.click('text=Mark found >> nth=-1');await sl(700);
   ok((await api('/inventory/'+id,'GET',null,T)).j.device.sstate==='ok','laptop: Mark Found restores it');
   await pg.evaluate(`ivAct("${id}","delete")`);await pg.fill('#rb_t','Duplicate entry');await pg.click('text=Delete >> nth=-1');await sl(700);
   ok((await api('/inventory/'+id,'GET',null,T)).j.device.sstate==='deleted','laptop: soft Delete through the UI (reason required)');
   await pg.evaluate(`ivAct("${id}","restore")`);await pg.click('text=Restore >> nth=-1');await sl(700);
   ok((await api('/inventory/'+id,'GET',null,T)).j.device.sstate==='ok','laptop: Restore brings it back');
   /* bulk entry UI shows per-line errors and saves nothing */
   await pg.evaluate('go("buy");BUYM8("bulk")');await pg.waitForSelector('#bk_u');await pg.fill('#df_brand','Xiaomi');await pg.fill('#df_model','Redmi 13');await pg.fill('#df_storage','128GB');await pg.fill('#df_cost','30000');await pg.fill('#df_price','38000');await pg.fill('#df_supplier','Sup');
   await pg.fill('#bk_u','356000000000007\n358000000000011, , XM001\n358000000000029, , XM002');await pg.click('#bk button.btn:not(.g)');await sl(800);
   const be=await pg.evaluate('document.getElementById("bk_e").innerText');ok(/Nothing was saved/.test(be)&&/356000000000007|already/i.test(be),'laptop: bulk entry flags the duplicate IMEI row and saves nothing');
   ok((await api('/inventory?q=Redmi','GET',null,T)).j.total===0,'laptop: atomic - no partial rows were saved');
   await pg.fill('#bk_u','358000000000011, , XM001\n358000000000029, , XM002');await pg.click('#bk button.btn:not(.g)');await sl(900);
   const rr=(await api('/inventory?q=Redmi','GET',null,T)).j.total;if(rr!==2)console.log(await pg.evaluate('document.getElementById("bk_e").innerText'));ok(rr===2,'laptop: bulk entry saves two new devices after the fix');
  }
  /* sale + receipt preview/download/print/reprint */
  const dev=(await api('/inventory?view=available&q=Galaxy&size=5','GET',null,T)).j.items[label==='phone'?0:1];
  const sale=await api('/sales','POST',{items:[{id:dev.id,price:51000}],lines:[],pay:'cash',pays:{cash:41000,ep:10000},cust:'Test Customer',branch:A,key:'ui'+label},T);ok(sale.s===200,label+': sale recorded ('+sale.j.no+')');
  await pg.evaluate('load()');await sl(500);
  await pg.evaluate(`rcOpen("${sale.j.id}")`);await pg.waitForSelector('#rc_box iframe',{timeout:8000});await sl(300);
  const info=await pg.evaluate(async()=>{const w=rcWidth(),r=await fetch(BASE+"/sales/"+RC.id+"/receipt.pdf?w="+w,{headers:{Authorization:"Bearer "+TOK}}),b=new Uint8Array(await r.arrayBuffer());return{w,type:r.headers.get("content-type"),magic:new TextDecoder("latin1").decode(b.slice(0,5)),mm:+r.headers.get("X-Receipt-Width-Mm"),h:+r.headers.get("X-Receipt-Height-Pt"),iframe:!!document.querySelector("#rc_box iframe")}});
  ok(info.type==='application/pdf'&&info.magic==='%PDF-'&&info.mm===+info.w&&info.h>150&&info.h<900&&info.iframe,label+': preview is a real '+info.w+' mm PDF, '+Math.round(info.h/72*25.4)+' mm long, shown in the dialog');
  ok(await pg.evaluate('document.body.scrollWidth<=innerWidth+1'),label+': receipt modal fits the '+label+' screen');
  const box=await pg.evaluate('(()=>{const r=document.querySelector("#modal .dlg").getBoundingClientRect();return[r.left>=0,r.right<=innerWidth]})()');ok(box[0]&&box[1],label+': receipt dialog is inside the viewport');
  if(SHOTS)await pg.screenshot({path:`/tmp/shots/receipt-modal-${label}.png`});
  await pg.evaluate('rcW("58")');await sl(900);ok(await pg.evaluate('RC.w==="58"&&!!document.querySelector("#rc_box iframe")'),label+': switch to 58 mm re-renders');
  const dl=pg.waitForEvent('download',{timeout:8000});await pg.evaluate('rcDownload()');const d=await dl;ok(/-58mm\.pdf$/.test(d.suggestedFilename()),label+': Download PDF saves '+d.suggestedFilename());
  await pg.evaluate('RC.copy=true;rcPreview()');await sl(800);
  const au=(await api('/audit?limit=200','GET',null,(await api('/login','POST',{username:'sysadmin',password:'adminpass1',portal:'admin'})).j.token)).j;ok((Array.isArray(au)?au:au.rows).some(x=>x.action==='receipt_reprint'),label+': reprint is recorded in the audit log');
  await pg.evaluate('rcPrint()');await sl(600);ok(await pg.evaluate('!!document.getElementById("rc_pf")'),label+': Print creates a print frame for the PDF (the OS print dialog cannot be driven in headless)');
  ok(errs.length===0,label+': no page errors'+(errs.length?' '+errs[0]:''));
  await ctx.close()}
 await br.close();srv.close();console.log(fails?fails+' FAILED':'ALL PASSED');process.exit(fails?1:0)})().catch(e=>{console.error(e);process.exit(1)});
