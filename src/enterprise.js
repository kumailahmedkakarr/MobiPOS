const {amap,aeach,afilter}=require('./aiter');
// Enterprise multi-branch module: employees, permissions, attendance, branch management, summaries, transfers list.
// Every route verifies: authenticated user -> permission -> branch scope of the target resource.
module.exports=async function mount(c){
 const {app,auth,q,one,run,txn,bad,int,uid,audit,top,scopeOf,inScope,has,permsOf,pwOk,bcrypt,CAT,CATKEYS,PERMS,ROLE_LABEL,kids,inl}=c;
 const wrap=(fn,gate)=>[auth,async (req,res,next)=>{try{if(gate&&!gate(req.user))return res.status(403).json({error:'Your role is not allowed to do this'});res.json(await txn(()=>fn(req))())}catch(e){next(e)}}];
 const read=(fn,gate)=>[auth,async(req,res,next)=>{try{if(gate&&!gate(req.user))return res.status(403).json({error:'Your role is not allowed to do this'});res.json(await fn(req))}catch(e){next(e)}}];
 const TOPROLES=['superadmin','owner'];
 const ASSIGN_TOP=['manager','cashier','inventory','purchase','staff','accountant','custom'],ASSIGN_MGR=['cashier','inventory','purchase','staff','accountant','custom'];
 const NOMGR=ASSIGN_TOP.filter(r=>r!=='manager'),assignable=u=>u.role==='superadmin'?['owner',...ASSIGN_TOP]:top(u)?NOMGR:has(u,'employees')?ASSIGN_MGR:[];
 const mayManage=async (u,t)=>{ // may actor u manage target employee t?
  if(!t||t.role==='superadmin'||t.id===u.id)return false;
  if(u.role==='superadmin')return true;
  if(u.role==='owner')return t.role!=='owner'&&t.role!=='manager';
  if(!has(u,'employees'))return false;
  return !TOPROLES.includes(t.role)&&t.role!=='manager'&&await inScope(u,t.branch_id);
 };
 const getEmp=async (u,id)=>{const t=await one('SELECT * FROM users WHERE id=?',String(id));if(!await mayManage(u,t))bad('Employee not found',404);return t};
 const ymd=(d=new Date())=>d.toLocaleDateString('en-CA');
 const cleanPerms=(u,p)=>{if(!Array.isArray(p))bad('Permissions must be a list');const out=[...new Set(p.map(String))];
  for(const k of out)if(!CATKEYS.has(k))bad('Unknown permission: '+k);
  if(!top(u)){const mine=permsOf(u);for(const k of out){if(k==='employees')bad('You cannot grant the permission to manage employees',403);if(!mine.includes(k))bad('You cannot grant a permission you do not have: '+k,403)}}
  return out};
 const brOk=async (u,b)=>{const r=await one('SELECT * FROM branches WHERE id=?',String(b||''));if(!r||!await inScope(u,r.id))bad('Choose one of your branches');if(r.active===0)bad('That branch is inactive');return r};
 const view=async (x)=>{const ll=(await one("SELECT MAX(at) t FROM audit WHERE user_id=? AND action='login'",x.id)).t||null;return{id:x.id,name:x.name,username:x.username,role:x.role,roleLabel:ROLE_LABEL[x.role]||x.role,branch:x.branch_id,active:!!x.active,phone:x.phone||'',custom:!!x.perms,perms:permsOf(x),mustChange:!!x.must_change,lastLogin:ll}};

 /* roles and permission catalogue */
 app.get('/api/roles',...read(req=>{const u=req.user;return{catalog:CAT.map(([key,label,group])=>({key,label,group})),templates:Object.fromEntries(Object.keys(PERMS).filter(r=>!TOPROLES.includes(r)).map(r=>[r,{label:ROLE_LABEL[r],perms:PERMS[r]}])),assignable:assignable(u),mine:permsOf(u)}},u=>top(u)||has(u,'employees')));

 /* employees */
 app.get('/api/employees',...read(async req=>{const u=req.user;return amap(await afilter(await q('SELECT * FROM users ORDER BY name'),async t=>t.id!==u.id&&(u.role==='superadmin'?t.role!=='superadmin':await mayManage(u,t))),view)},u=>top(u)||has(u,'employees')));
 app.post('/api/employees',...wrap(async req=>{const u=req.user,b=req.body||{},name=String(b.name||'').trim(),un=String(b.username||'').trim(),role=String(b.role||'');
  if(!name||!un)bad('Name and username are required');if(un.length<3)bad('Username must be at least 3 characters');if(!assignable(u).includes(role))bad('You cannot create that kind of account',403);
  const br=await brOk(u,b.branch);pwOk(b.password,un);if(await one('SELECT 1 FROM users WHERE username=?',un))bad('Username is taken',409);
  let perms=null;if(b.perms!==undefined&&b.perms!==null)perms=JSON.stringify(cleanPerms(u,b.perms));else if(role==='custom')perms=JSON.stringify([]);
  if(!top(u)&&!perms){const mine=permsOf(u);const tpl=PERMS[role]||[];if(tpl.some(k=>!mine.includes(k)||k==='employees'))perms=JSON.stringify(tpl.filter(k=>mine.includes(k)&&k!=='employees'))}
  const id=uid();await run('INSERT INTO users(id,name,username,pass_hash,role,branch_id,perms,phone,must_change,created_at) VALUES(?,?,?,?,?,?,?,?,1,?)',id,name,un,bcrypt.hashSync(String(b.password),10),role,br.id,perms,String(b.phone||'').slice(0,40),Date.now());
  await audit(u,'employee_create',{id,username:un,role,branch:br.id});return{id}},u=>top(u)||has(u,'employees')));
 app.put('/api/employees/:id',...wrap(async req=>{const u=req.user,t=await getEmp(u,req.params.id),b=req.body||{};
  const name=String(b.name!==undefined?b.name:t.name).trim();if(!name)bad('Name is required');let role=t.role,br=t.branch_id,perms=t.perms;
  if(b.role!==undefined&&b.role!==t.role){if(!assignable(u).includes(b.role))bad('You cannot assign that role',403);role=b.role}
  if(b.branch!==undefined&&b.branch!==t.branch_id){br=(await brOk(u,b.branch)).id}
  if(b.perms===null)perms=null;else if(b.perms!==undefined)perms=JSON.stringify(cleanPerms(u,b.perms));
  if(role==='custom'&&!perms)perms=JSON.stringify([]);
  await run('UPDATE users SET name=?,phone=?,role=?,branch_id=?,perms=? WHERE id=?',name,b.phone!==undefined?String(b.phone).slice(0,40):t.phone,role,br,perms,t.id);
  await audit(u,'employee_edit',{id:t.id,before:{role:t.role,branch:t.branch_id,perms:t.perms?JSON.parse(t.perms):'template'},after:{role,branch:br,perms:perms?JSON.parse(perms):'template'}});return{ok:true}},u=>top(u)||has(u,'employees')));
 app.post('/api/employees/:id/password',...wrap(async req=>{const u=req.user,t=await getEmp(u,req.params.id),pw=String((req.body||{}).password||'');pwOk(pw,t.username);
  await run('UPDATE users SET pass_hash=?,must_change=1 WHERE id=?',bcrypt.hashSync(pw,10),t.id);await audit(u,'password_reset',{id:t.id,username:t.username});return{ok:true}},u=>top(u)||has(u,'employees')));
 app.post('/api/employees/:id/active',...wrap(async req=>{const u=req.user,t=await getEmp(u,req.params.id),a=(req.body||{}).active?1:0;await run('UPDATE users SET active=?,tv=COALESCE(tv,0)+1 WHERE id=?',a,t.id);await audit(u,a?'user_activate':'user_deactivate',{id:t.id,username:t.username});return{ok:true}},u=>top(u)||has(u,'employees')));
 app.post('/api/employees/:id/revoke',...wrap(async req=>{const u=req.user,t=await getEmp(u,req.params.id);await run('UPDATE users SET tv=COALESCE(tv,0)+1 WHERE id=?',t.id);await audit(u,'sessions_revoked',{id:t.id});return{ok:true}},u=>top(u)||has(u,'employees')));
 app.get('/api/employees/:id/history',...read(async req=>{const u=req.user,self=req.params.id===u.id;if(!self)await getEmp(u,req.params.id);
  return (await q('SELECT at,action,detail FROM audit WHERE user_id=? ORDER BY id DESC LIMIT 100',req.params.id)).map(r=>({at:r.at,action:r.action,detail:r.detail?JSON.parse(r.detail):null}))},u=>true));
 app.post('/api/me/logout-all',...wrap(async req=>{await run('UPDATE users SET tv=COALESCE(tv,0)+1 WHERE id=?',req.user.id);await audit(req.user,'logout_all');return{ok:true}}));

 /* branch management (owner / super admin only) */
 const onlyTop=u=>top(u);
 app.put('/api/branches/:id',...wrap(async req=>{const u=req.user,t=await one('SELECT * FROM branches WHERE id=?',req.params.id);if(!t)bad('Branch not found',404);const b=req.body||{};
  const name=String(b.name!==undefined?b.name:t.name).trim();if(!name)bad('Branch name is required');const s=(k,max)=>b[k]!==undefined?String(b[k]).slice(0,max):(t[k]||'');
  let act=t.active;if(b.active!==undefined){act=b.active?1:0;if(!act&&(await one('SELECT COUNT(*) n FROM branches WHERE active=1 AND id<>?',t.id)).n<1)bad('At least one branch must stay active')}
  await run('UPDATE branches SET name=?,address=?,phone=?,note=?,active=? WHERE id=?',name,s('address',200),s('phone',40),s('note',300),act,t.id);
  await audit(u,act!==t.active?(act?'branch_activate':'branch_deactivate'):'branch_edit',{id:t.id,name});return{ok:true}},u=>u.role==='superadmin'));

 /* statistics */
 const stats=async (ids,perm)=>{const IN=ids.map(x=>"'"+String(x).replace(/'/g,'')+"'").join(',')||"''",now=new Date(),d0=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime(),m0=new Date(now.getFullYear(),now.getMonth(),1).getTime();
  const S=async (cond)=>await one('SELECT COALESCE(SUM(total),0) t,COUNT(*) n FROM sales WHERE branch_id IN ('+IN+') '+cond);
  const J=async (acct,cond='')=>(await one('SELECT COALESCE(SUM(l.dr-l.cr),0) v FROM journal_lines l JOIN journal j ON j.id=l.journal_id WHERE j.branch_id IN ('+IN+') AND l.account=? '+cond,acct)).v;
  const st=await one("SELECT COUNT(*) n,COALESCE(SUM(cost),0) v FROM devices WHERE status='in_stock' AND sstate='ok' AND branch_id IN ("+IN+')');
  const sold={},ins={};(await q('SELECT brand,model,status,COUNT(*) n FROM devices WHERE sstate=\'ok\' AND branch_id IN ('+IN+') GROUP BY brand,model,status')).forEach(r=>{const k=(r.brand+' '+r.model).trim();(r.status==='sold'?sold:ins)[k]=r.n});
  const pe=c.prefs?c.prefs.read():{lowStock:2,lowStockOn:true},bo=c.prefs&&ids.length===1?(c.prefs.branchPrefs()[ids[0]]||{}):{},lv=bo.lowStock!==undefined?bo.lowStock:pe.lowStock,lon=bo.lowStockOn!==undefined?bo.lowStockOn:pe.lowStockOn;
  const low=lon===false?[]:Object.keys(sold).filter(k=>(ins[k]||0)<=lv).map(k=>({name:k,left:ins[k]||0,sold:sold[k]})).sort((a,b)=>a.left-b.left).slice(0,8);
  const out=(await one('SELECT COALESCE(SUM(due),0) v FROM sales WHERE due>0 AND branch_id IN ('+IN+')')).v-(await one('SELECT COALESCE(SUM(amt),0) v FROM receipts WHERE branch_id IN ('+IN+')')).v;
  const emp=(await one("SELECT COUNT(*) n FROM users WHERE active=1 AND role NOT IN ('owner','superadmin') AND branch_id IN ("+IN+')')).n,pres=(await one('SELECT COUNT(*) n FROM attendance WHERE check_in IS NOT NULL AND day=? AND branch_id IN ('+IN+')',ymd())).n;
  const top5={};(await q('SELECT d.brand,d.model,COUNT(*) n,SUM(si.price) v FROM sale_items si JOIN devices d ON d.id=si.device_id JOIN sales s ON s.id=si.sale_id WHERE si.ret=0 AND s.branch_id IN ('+IN+') GROUP BY d.brand,d.model ORDER BY n DESC LIMIT 5')).forEach(r=>top5[(r.brand+' '+r.model).trim()]={n:r.n,v:r.v});
  const r={salesToday:(await S('AND at>='+d0)).t,billsToday:(await S('AND at>='+d0)).n,salesMonth:(await S('AND at>='+m0)).t,salesTotal:(await S('')).t,bills:(await S('')).n,devicesInStock:st.n,outstanding:out,employees:emp,presentToday:pres,lowStock:low,best:Object.entries(top5).map(([name,v])=>({name,...v}))};
  if(perm.costs){r.stockValue=st.v;r.purchasesMonth=await J(1100,"AND j.note LIKE 'Purchase %' AND j.at>="+m0);r.purchasesTotal=await J(1100,"AND j.note LIKE 'Purchase %'")}
  if(perm.fin){const sales=-await J(4000),cogs=await J(5000),exp=await J(6000);r.expenses=exp;r.expensesMonth=await J(6000,'AND j.at>='+m0);r.profit=sales-cogs-exp;r.cash=await J(1000)}
  return r};
 const sec=u=>({costs:has(u,'view_costs'),fin:has(u,'financials')});
 app.get('/api/summary',...read(async req=>{const u=req.user,b=String(req.query.branch||'');let ids;
  if(!b||b==='all'){if(!top(u)&&!has(u,'dashboard'))bad('Not allowed',403);ids=await scopeOf(u)||(await q('SELECT id FROM branches')).map(x=>x.id)}
  else{const r=await one('SELECT id FROM branches WHERE id=?',b);if(!r||!await inScope(u,r.id))bad('You do not have access to that branch',403);ids=await kids(r.id)}
  return await stats(ids,sec(u))},u=>top(u)||has(u,'dashboard')));
 app.get('/api/branches/summary',...read(async req=>{const u=req.user,s=sec(u),rows=await amap(await q('SELECT * FROM branches ORDER BY name'),async b=>({id:b.id,name:b.name,parent:b.parent_id,active:b.active!==0,address:b.address||'',phone:b.phone||'',note:b.note||'',...await stats([b.id],s),managers:(await q("SELECT id,name,username,active FROM users WHERE branch_id=? AND role='manager'",b.id)).map(m=>({id:m.id,name:m.name,username:m.username,active:!!m.active}))}));
  return{branches:rows,total:await stats(rows.map(r=>r.id),s)}},onlyTop));

 /* stock transfers (monitoring) */
 app.get('/api/transfers',...read(async req=>{const u=req.user,sc=await scopeOf(u),nm={};(await q('SELECT id,name FROM branches')).forEach(b=>nm[b.id]=b.name);const un={};(await q('SELECT id,name FROM users')).forEach(x=>un[x.id]=x.name);
  return (await q('SELECT * FROM transfers ORDER BY at DESC LIMIT 300')).filter(t=>!sc||(sc.includes(t.from_branch)&&sc.includes(t.to_branch))).map(t=>({at:t.at,imei:t.imei,from:t.from_branch,fromName:nm[t.from_branch],to:t.to_branch,toName:nm[t.to_branch],by:un[t.user_id]||''}))},u=>top(u)||has(u,'transfer')||has(u,'inventory')));

 /* attendance */
 const dayOk=d=>/^\d{4}-\d{2}-\d{2}$/.test(String(d||''));
 const tsOk=(v,n)=>{if(v===null||v===undefined||v==='')return null;const x=Number(v);if(!Number.isFinite(x)||x<946684800000||x>Date.now()+864e5)bad(n+' is not a valid time');return Math.round(x)};
 const attView=r=>({id:r.id,user:r.user_id,name:r.name,branch:r.branch_id,day:r.day,in:r.check_in,out:r.check_out,note:r.note||'',edited:!!r.edited_by});
 app.get('/api/attendance/roster',...read(async req=>{const u=req.user,sc=await scopeOf(u);return (await q("SELECT id,name,role,branch_id FROM users WHERE active=1 AND role<>'superadmin'")).filter(r=>r.id!==u.id&&(!sc||sc.includes(r.branch_id))&&(u.role==='superadmin'||r.role!=='owner')).map(r=>({id:r.id,name:r.name,role:r.role,roleLabel:ROLE_LABEL[r.role]||r.role,branch:r.branch_id}))},u=>top(u)||has(u,'attendance_view')||has(u,'attendance_edit')));
 app.post('/api/attendance/check-in',...wrap(async req=>{const u=req.user;if(!u.branch_id)bad('Your account has no branch');if((await one('SELECT active FROM branches WHERE id=?',u.branch_id)).active===0)bad('Your branch is inactive',403);const day=ymd(),ex=await one('SELECT * FROM attendance WHERE user_id=? AND day=?',u.id,day);
  if(ex&&ex.check_in)bad('You are already checked in today',409);await run('INSERT INTO attendance(id,user_id,branch_id,day,check_in) VALUES(?,?,?,?,?)',uid(),u.id,u.branch_id,day,Date.now());await audit(u,'check_in');return{ok:true}},u=>has(u,'attendance')));
 app.post('/api/attendance/check-out',...wrap(async req=>{const u=req.user,day=ymd(),ex=await one('SELECT * FROM attendance WHERE user_id=? AND day=?',u.id,day);if(!ex||!ex.check_in)bad('Check in first');if(ex.check_out)bad('You already checked out today',409);
  await run('UPDATE attendance SET check_out=? WHERE id=?',Date.now(),ex.id);await audit(u,'check_out');return{ok:true}},u=>has(u,'attendance')));
 app.get('/api/attendance',...read(async req=>{const u=req.user,from=dayOk(req.query.from)?req.query.from:ymd(new Date(Date.now()-30*864e5)),to=dayOk(req.query.to)?req.query.to:ymd(),all=top(u)||has(u,'attendance_view'),sc=await scopeOf(u),uf=req.query.user?String(req.query.user):null;
  return (await q('SELECT a.*,u.name FROM attendance a JOIN users u ON u.id=a.user_id WHERE a.day>=? AND a.day<=? ORDER BY a.day DESC,u.name LIMIT 1000',from,to)).filter(r=>(r.user_id===u.id||(all&&(!sc||sc.includes(r.branch_id))))&&(!uf||r.user_id===uf)).map(attView)},u=>true));
 app.put('/api/attendance/:id',...wrap(async req=>{const u=req.user,r=await one('SELECT * FROM attendance WHERE id=?',req.params.id);if(!r||!await inScope(u,r.branch_id))bad('Record not found',404);if(r.user_id===u.id&&!top(u))bad('You cannot correct your own attendance',403);
  const b=req.body||{},note=String(b.note||'').trim();if(note.length<3)bad('Give a reason for the correction');const ci=b.in!==undefined?tsOk(b.in,'Check-in'):r.check_in,co=b.out!==undefined?tsOk(b.out,'Check-out'):r.check_out;if(ci&&co&&co<ci)bad('Check-out cannot be before check-in');
  await run('UPDATE attendance SET check_in=?,check_out=?,note=?,edited_by=?,edited_at=? WHERE id=?',ci,co,note.slice(0,200),u.id,Date.now(),r.id);await audit(u,'attendance_edit',{id:r.id,user:r.user_id,day:r.day,before:{in:r.check_in,out:r.check_out},after:{in:ci,out:co},note});return{ok:true}},u=>has(u,'attendance_edit')));
 app.post('/api/attendance',...wrap(async req=>{const u=req.user,b=req.body||{},t=await one('SELECT * FROM users WHERE id=?',String(b.user||''));if(!t||t.role==='superadmin'||!await inScope(u,t.branch_id)||(t.id===u.id&&!top(u)))bad('Employee not found',404);
  if(!dayOk(b.day))bad('Choose a valid date');const note=String(b.note||'').trim();if(note.length<3)bad('Give a reason for this entry');const ci=tsOk(b.in,'Check-in'),co=tsOk(b.out,'Check-out');if(!ci)bad('Check-in time is required');if(co&&co<ci)bad('Check-out cannot be before check-in');
  if(await one('SELECT 1 FROM attendance WHERE user_id=? AND day=?',t.id,b.day))bad('That employee already has a record for that day. Edit it instead.',409);
  await run('INSERT INTO attendance(id,user_id,branch_id,day,check_in,check_out,note,edited_by,edited_at) VALUES(?,?,?,?,?,?,?,?,?)',uid(),t.id,t.branch_id,b.day,ci,co,note.slice(0,200),u.id,Date.now());await audit(u,'attendance_manual',{user:t.id,day:b.day,note});return{ok:true}},u=>has(u,'attendance_edit')));
};
