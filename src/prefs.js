const {amap,aeach,afilter}=require('./aiter');
// Settings module: notification preferences (business + per-branch), settings access map.
// Every write verifies: authenticated -> role/permission -> branch scope, validates input, and is audited.
const DEF_PREFS={lowStockOn:true,lowStock:2,warrantyOn:true,warrantyDays:30,paymentOn:true,dueDays:15,slowOn:true,slowDays:60,backupOn:true};
module.exports=function mount(c){
 const{app,auth,q,one,run,txn,bad,audit,top,has,inScope,getSet,setSet}=c;
 const read=async ()=>{let s={};try{s=JSON.parse(await getSet('prefs')||'{}')}catch(e){}return{...DEF_PREFS,...s}};
 const branchPrefs=async ()=>{let s={};try{s=JSON.parse(await getSet('prefs_branch')||'{}')}catch(e){}return s};
 const wrap=fn=>[auth,async (req,res,next)=>{try{res.json(await txn(()=>fn(req))())}catch(e){next(e)}}];
 const bool=(v,n)=>{if(typeof v!=='boolean')bad(n+' must be on or off');return v};
 const rng=(v,n,lo,hi)=>{const x=Number(v);if(!Number.isInteger(x)||x<lo||x>hi)bad(n+' must be a whole number from '+lo+' to '+hi);return x};
 const clean=(b,cur)=>{const o={...cur};
  if(b.lowStockOn!==undefined)o.lowStockOn=bool(b.lowStockOn,'Low-stock alerts');if(b.lowStock!==undefined)o.lowStock=rng(b.lowStock,'Low-stock level',0,1000);
  if(b.warrantyOn!==undefined)o.warrantyOn=bool(b.warrantyOn,'Warranty alerts');if(b.warrantyDays!==undefined)o.warrantyDays=rng(b.warrantyDays,'Warranty alert days',1,365);
  if(b.paymentOn!==undefined)o.paymentOn=bool(b.paymentOn,'Payment reminders');if(b.dueDays!==undefined)o.dueDays=rng(b.dueDays,'Payment reminder days',1,365);
  if(b.slowOn!==undefined)o.slowOn=bool(b.slowOn,'Slow-stock alerts');if(b.slowDays!==undefined)o.slowDays=rng(b.slowDays,'Slow-stock days',7,730);
  if(b.backupOn!==undefined)o.backupOn=bool(b.backupOn,'Backup reminder');return o};
 /* effective preferences for the signed-in user's branch (business defaults + that branch's overrides) */
 const effective=async u=>{const b=await read(),ov=(await branchPrefs())[u.branch_id]||{};return{...b,...(ov.lowStock!==undefined?{lowStock:ov.lowStock}:{}),...(ov.lowStockOn!==undefined?{lowStockOn:ov.lowStockOn}:{})}};
 app.get('/api/prefs',...wrap(async req=>({business:await read(),effective:await effective(req.user),branch:(await branchPrefs())[req.user.branch_id]||{},canEditBusiness:top(req.user),canEditBranch:top(req.user)||has(req.user,'branch_settings')})));
 app.put('/api/prefs',...wrap(async req=>{if(!top(req.user))bad('Only the business administrator can change notification settings',403);const n=clean(req.body||{},await read());await setSet('prefs',JSON.stringify(n));await audit(req.user,'prefs_update',{});return{business:n}}));
 app.get('/api/prefs/branches',...wrap(async req=>{const u=req.user;if(!top(u)&&!has(u,'branch_settings'))bad('Your role is not allowed to do this',403);const all=await branchPrefs();return (await afilter(await q('SELECT id,name FROM branches ORDER BY name'),async b=>await inScope(u,b.id))).map(b=>({id:b.id,name:b.name,prefs:all[b.id]||{}}))}));
 app.put('/api/prefs/branch/:id',...wrap(async req=>{const u=req.user,id=req.params.id;if(!await one('SELECT 1 FROM branches WHERE id=?',id))bad('Branch not found',404);
  if(!top(u)){if(!has(u,'branch_settings'))bad('Your role is not allowed to do this',403);if(!await inScope(u,id))bad('You do not have access to that branch',403)}
  const b=req.body||{},all=await branchPrefs(),cur=all[id]||{},n={...cur};
  if(b.lowStock!==undefined){if(b.lowStock===null)delete n.lowStock;else n.lowStock=rng(b.lowStock,'Low-stock level',0,1000)}
  if(b.lowStockOn!==undefined){if(b.lowStockOn===null)delete n.lowStockOn;else n.lowStockOn=bool(b.lowStockOn,'Low-stock alerts')}
  all[id]=n;await setSet('prefs_branch',JSON.stringify(all));await audit(u,'prefs_branch_update',{branch:id});return{branch:n}}));
 /* which Settings sections this user may open, and whether they may change them. The UI follows this; each write route enforces it again. */
 const access=u=>{const sa=u.role==='superadmin',t=top(u),s=[{id:'device',edit:true},{id:'account',edit:true},{id:'offline',edit:false}];
  if(t)s.push({id:'general',edit:true},{id:'invoice',edit:true,partial:!sa},{id:'branches',edit:sa},{id:'users',edit:true},{id:'notifications',edit:true},{id:'backup',edit:true},{id:'security',edit:sa},{id:'receipt',edit:sa},{id:'inv_rules',edit:true});
  else{if(has(u,'employees'))s.push({id:'users',edit:true});if(has(u,'branch_settings'))s.push({id:'branch_prefs',edit:true})}
  if(sa)s.push({id:'branding',edit:true},{id:'language',edit:true},{id:'hardware',edit:true},{id:'integrations',edit:false});
  return s};
 app.get('/api/settings/access',...wrap(req=>({role:req.user.role,sections:access(req.user)})));
 return{read,effective,branchPrefs,DEF_PREFS}};
