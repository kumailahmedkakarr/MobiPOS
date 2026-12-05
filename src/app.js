const {amap,aeach,afilter}=require('./aiter');
const express=require('express'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken'),{createDb}=require('./db'),crypto=require('crypto'),fs=require('fs'),path=require('path');
const CAT=[['dashboard','View dashboard','Overview'],['inventory','View inventory','Stock'],['purchase','Create purchases and add products','Stock'],['edit_product','Edit products','Stock'],['view_costs','View purchase costs','Stock'],['transfer','Transfer stock','Stock'],['sell','Create sales','Sales'],['discount','Apply discounts','Sales'],['approve_discount','Approve discounts without the owner PIN','Sales'],['return','Process returns','Sales'],['inv_delete','Delete and restore inventory records','Stock'],['inv_missing','Mark stock missing or found','Stock'],['customers','View customers','Sales'],['payment','Record customer payments','Sales'],['expense','Record expenses','Money'],['view_expenses','View expenses','Money'],['financials','View financial reports and profit','Money'],['opening','Record opening cash','Money'],['attendance','Record own attendance','People'],['attendance_view','View attendance reports','People'],['attendance_edit','Correct attendance records','People'],['employees','Manage employees of own branch','People'],['branch_settings','Change own branch alert settings','Settings']];
const CATKEYS=new Set(CAT.map(c=>c[0]));
const PERMS={superadmin:['*'],owner:['*'],
 manager:['dashboard','inventory','inv_delete','inv_missing','purchase','edit_product','view_costs','transfer','sell','discount','return','customers','payment','expense','view_expenses','financials','opening','attendance','attendance_view','attendance_edit'],
 cashier:['dashboard','inventory','sell','discount','customers','payment','attendance'],
 staff:['dashboard','inventory','purchase','view_costs','sell','discount','customers','payment','attendance'],
 accountant:['dashboard','expense','view_expenses','financials','payment','opening','customers','attendance'],
 inventory:['dashboard','inventory','inv_delete','inv_missing','purchase','edit_product','view_costs','transfer','attendance'],
 purchase:['dashboard','inventory','purchase','view_costs','attendance'],
 custom:['attendance']};
const ROLE_LABEL={superadmin:'Super Admin',owner:'Business Owner',manager:'Branch Manager',cashier:'Cashier',inventory:'Inventory Manager',purchase:'Purchase Staff',staff:'Branch staff',accountant:'Accountant',custom:'Custom Role'};
const DEF_CFG={name:'My Mobile Shop',addr:'',phone:'',foot:'Thank you! Please keep this receipt for warranty and exchange.',w:'80',maxd:5};
const DEF_BRAND={company:'',welcome:'',footer:'',copyright:'',anim:'standard',density:'normal',shadow:'soft',sbstyle:'solid',fsize:'normal',tcolor:'',cardbg:'',tz:'Asia/Karachi',invtpl:'classic',name:'MobiPOS',tagline:'Mobile shop management',headline:'Run your mobile shop with confidence',bullets:['Sales, IMEI stock and warranty in one place','Keeps working without internet','Every change recorded in a protected ledger'],logo:'📱',logoImg:'',c1:'#0d9488',c2:'#0b1f3a',c3:'#14b8a6',ch:'',cb:'',font:'system',contrast:'normal',biz:'',fav:'',currency:'PKR',datefmt:'dmy',invnote:'',theme:'auto',lang:'en',radius:'normal',texts:[]};
class HttpError extends Error{constructor(s,m){super(m);this.status=s}}
const bad=(m,s=400)=>{throw new HttpError(s,m)};
const uid=()=>crypto.randomUUID();const OFFLINE_MAX_DAYS=Math.max(1,Number(process.env.OFFLINE_MAX_DAYS)||30);
const int=(v,n,min=0)=>{const x=Number(v);if(!Number.isInteger(x)||x<min)bad(n+' must be a whole number'+(min?' of at least '+min:''));return x};

function createApp(opts={}){
 /* opts.dbFile exists only so the test-suite can ask for an isolated database: ':memory:' = a fresh schema, a path = a schema derived from it. Production never sets it. */
 const tdb=opts.dbFile?'t_'+(opts.dbFile===':memory:'?crypto.randomBytes(6).toString('hex'):crypto.createHash('sha1').update(String(opts.dbFile)).digest('hex').slice(0,12)):null;
 const dbx=opts.db||createDb({schema:opts.schema||tdb,url:opts.databaseUrl||(tdb?(process.env.TEST_DATABASE_URL||process.env.DATABASE_URL):undefined)});
 const {q,one,run,txn,exec:dbExec}=dbx,db=dbx;
 /* schema is applied by `npm run migrate` (DIRECT_URL). AUTO_MIGRATE=1 applies it at start-up (local development and tests only). */
 const initDb=()=>(async()=>{if(opts.autoMigrate||tdb||process.env.AUTO_MIGRATE==='1')await dbx.migrate();else{const r=await dbx.one("SELECT to_regclass('settings') t");if(!r||!r.t)throw new Error('Database schema is missing. Run: npm run migrate')}})();
 let ready=initDb();
 ready.catch(e=>console.error('[db] '+e.message)); /* a failed start (e.g. a cold-start network blip) is retried on the next request instead of poisoning the instance */
 /* JWT secret: must be identical on every serverless instance, so it comes from the environment only. */
 const secret=process.env.JWT_SECRET||opts.jwtSecret||(tdb?crypto.createHash('sha256').update('test-secret-'+tdb).digest('hex'):null);if(!secret||String(secret).length<32)throw new Error('JWT_SECRET must be set to a random value of at least 32 characters');
 const getSet=async k=>{const r=await one('SELECT v FROM settings WHERE k=?',k);return r?r.v:null},setSet=async (k,v)=>await run('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v',k,String(v));
 const cfg=async ()=>Object.assign({},DEF_CFG,JSON.parse(await getSet('cfg')||'{}'));
 const kids=async id=>{const o=[id];await aeach(await q('SELECT id FROM branches WHERE parent_id=?',id),async b=>o.push(...await kids(b.id)));return o};
 const top=u=>u.role==='owner'||u.role==='superadmin';
 const permsOf=u=>{if(top(u))return['*'];if(u.perms){try{const a=JSON.parse(u.perms);if(Array.isArray(a))return a.filter(k=>CATKEYS.has(k))}catch(e){}}return PERMS[u.role]||[]};
 const has=(u,k)=>{const p=permsOf(u);return p.includes('*')||p.includes(k)};
 const scopeOf=async u=>top(u)?null:await kids(u.branch_id);
 const inScope=async (u,b)=>{const s=await scopeOf(u);return !s||s.includes(b)};
 const needScope=async (u,b)=>{if(!await inScope(u,b))bad('You do not have access to that branch',403)};
 const audit=async (u,action,detail)=>await run('INSERT INTO audit(at,user_id,user_name,action,detail) VALUES(?,?,?,?,?)',Date.now(),u&&u.id,u&&u.name,action,detail?JSON.stringify(detail):null);
 const post=async (note,lines,br,user,at)=>{lines=lines.filter(l=>l[1]||l[2]);const d=lines.reduce((a,l)=>a+l[1],0),c=lines.reduce((a,l)=>a+l[2],0);if(!d||d!==c)throw new Error('Unbalanced journal entry');const id=uid();await run('INSERT INTO journal(id,at,note,branch_id,user_id) VALUES(?,?,?,?,?)',id,at||Date.now(),note,br,user);await aeach(lines,async l=>await run('INSERT INTO journal_lines(journal_id,account,dr,cr) VALUES(?,?,?,?)',id,l[0],l[1],l[2]))};
 const hist=async (d,ev,u)=>await run('INSERT INTO device_hist(device_id,at,ev,uname) VALUES(?,?,?,?)',d,Date.now(),ev,u?u.name:null);
 const inl=(sc,col)=>sc?' AND '+col+' IN ('+sc.map(x=>"'"+String(x).replace(/'/g,'')+"'").join(',')+')':'';
 const owed=async (c,sc)=>((await one("SELECT COALESCE(SUM(due),0) s FROM sales WHERE cust=? AND due>0"+inl(sc,'branch_id'),c)).s)-((await one('SELECT COALESCE(SUM(amt),0) s FROM receipts WHERE cust=?'+inl(sc,'branch_id'),c)).s);
 const login={async get(k){const r=await one('SELECT n,until_at FROM login_throttle WHERE k=?',k);return r?{n:r.n,until:r.until_at}:undefined},async set(k,t){await run('INSERT INTO login_throttle(k,n,until_at) VALUES(?,?,?) ON CONFLICT(k) DO UPDATE SET n=excluded.n,until_at=excluded.until_at',k,t.n,t.until)},async delete(k){await run('DELETE FROM login_throttle WHERE k=?',k)}};

 const app=express();app.disable('x-powered-by');if(process.env.TRUST_PROXY==='0')app.set('trust proxy',false);else if(process.env.TRUST_PROXY||process.env.VERCEL)app.set('trust proxy',1); /* Vercel/Render sit behind a proxy: real client IP for rate limits */ app.use(async(req,res,next)=>{try{try{await ready}catch(e){ready=initDb();ready.catch(()=>{});await ready}next()}catch(e){console.error('[db] '+e.message);res.status(503).json({error:'Database is not available'})}});if(opts.trustProxy)app.set('trust proxy',opts.trustProxy);app.use(express.json({limit:'200kb'}));
 app.use((req,res,next)=>{res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN','Referrer-Policy':'no-referrer','Cache-Control':'no-store'});next()});
 const hits=new Map(),RL=opts.rateLimit||1200;app.use((req,res,next)=>{const t=Date.now();let h=hits.get(req.ip);if(!h||t>h.r){h={n:0,r:t+60000};hits.set(req.ip,h)}if(++h.n>RL){res.set('Retry-After','30');return res.status(429).json({error:'Too many requests. Wait a moment and try again.'})}next()});setInterval(()=>{const t=Date.now();for(const[k,v]of hits)if(t>v.r)hits.delete(k)},60000).unref();
 if(opts.log)app.use((req,res,next)=>{const t0=Date.now();res.on('finish',()=>{try{opts.log({method:req.method,path:req.originalUrl.split('?')[0],status:res.statusCode,ms:Date.now()-t0,user:req.user&&req.user.id})}catch(e){}});next()});
 const feats=async ()=>Object.assign({customization:true,modules:null,maxBranches:0},JSON.parse(await getSet('features')||'{}')),modOn=async k=>{const m=(await feats()).modules;return !m||m.includes(k)};
 const needMod=k=>async (req,res,next)=>await modOn(k)?next():res.status(403).json({error:'This feature is not included in your plan',code:'module'});
 app.use('/api/attendance',needMod('attendance'));app.use(['/api/expenses','/api/opening'],needMod('accounting'));app.use('/api/transfers',needMod('multibranch'));
 const COMMON=new Set(['password1','password12','password123','12345678','123456789','1234567890','qwerty123','qwertyuiop','admin1234','admin12345','abcd1234','iloveyou1','welcome1','pakistan1','letmein123']);
 const pwOk=(pw,un,l)=>{pw=String(pw||'');const pre=l?l+': ':'';if(pw.length<8)bad(pre+'Password must be at least 8 characters');if(!/[A-Za-z]/.test(pw)||!/[0-9]/.test(pw))bad(pre+'Password needs at least one letter and one number');if(COMMON.has(pw.toLowerCase()))bad(pre+'That password is too common');if(un&&pw.toLowerCase().includes(String(un).trim().toLowerCase())&&String(un).trim().length>=3)bad(pre+'Password must not contain the username')};
 const pv=u=>String(u.pass_hash).slice(-12)+':'+(u.tv||0);
 const sign=u=>jwt.sign({sub:u.id,pv:pv(u)},secret,{expiresIn:'12h'});
 const auth=async (req,res,next)=>{try{const t=(req.headers.authorization||'').replace(/^Bearer /,'');const p=jwt.verify(t,secret);const u=await one('SELECT u.*,b.active ba FROM users u LEFT JOIN branches b ON b.id=u.branch_id WHERE u.id=? AND u.active=1',p.sub);if(!u||p.pv!==pv(u))throw 0;if(!top(u)&&u.ba===0)throw 0;req.user=u;dbx.roleStore.enterWith({role:u.role});
  if(u.must_change&&!/^\/api\/me\/credentials/.test(req.path))return res.status(403).json({error:'You must set a new password before continuing',code:'must_change'});next()}catch(e){res.status(401).json({error:'Please log in again'})}};
 const onlySuper=(req,res,next)=>req.user.role==='superadmin'?next():res.status(403).json({error:'Your role is not allowed to do this'});
 const can=perm=>(req,res,next)=>{if(has(req.user,perm))return next();res.status(403).json({error:'Your role is not allowed to do this'})};
 const m=(perm,fn)=>[auth,can(perm),async (req,res,next)=>{try{res.json(await txn(()=>fn(req))())}catch(e){next(e)}}];

 app.get('/api/status',async (q_,res)=>res.json({configured:(await one('SELECT COUNT(*) n FROM users')).n>0}));
 app.post('/api/setup',async (req,res,next)=>{try{res.json(await txn(async ()=>{if((await one('SELECT COUNT(*) n FROM users')).n)bad('Already set up',409);await dbx.setRole('system');const b=req.body||{},A=b.admin||{},O=b.owner||{};
  const chk=(x,l)=>{if(!String(x.name||'').trim()||!String(x.username||'').trim())bad(l+': name and username are required');pwOk(x.password,x.username,l)};chk(A,'Administrator');chk(O,'Owner');
  if(String(A.username).trim().toLowerCase()===String(O.username).trim().toLowerCase())bad('Administrator and owner need different usernames');
  const br=uid();await run('INSERT INTO branches(id,name) VALUES(?,?)',br,'Main branch');
  const add=async (x,role)=>{const id=uid();await run('INSERT INTO users(id,name,username,pass_hash,role,branch_id) VALUES(?,?,?,?,?,?)',id,String(x.name).trim(),String(x.username).trim(),bcrypt.hashSync(String(x.password),10),role,br);return id};
  const aid=await add(A,'superadmin');await add(O,'owner');await setSet('cfg',JSON.stringify({...DEF_CFG,name:String(b.business||DEF_CFG.name).slice(0,80)}));await audit(await one('SELECT * FROM users WHERE id=?',aid),'setup');return{ok:true}})())}catch(e){next(e)}});
 app.post('/api/login',async (req,res,next)=>{try{const b=req.body||{},key=String(b.username||'').toLowerCase()+'|'+req.ip,t=(await login.get(key))||{n:0,until:0},gk='u|'+String(b.username||'').toLowerCase(),g=(await login.get(gk))||{n:0,until:0};
  if(t.until>Date.now()||g.until>Date.now())bad('Too many attempts. Try again in a minute.',429);
  const u=await one('SELECT u.*,b.active ba FROM users u LEFT JOIN branches b ON b.id=u.branch_id WHERE u.username=? AND u.active=1',String(b.username||'')),portalOk=u&&((b.portal==='admin')===(u.role==='superadmin'))&&(top(u)||u.ba!==0);
  if(!u||!portalOk||!bcrypt.compareSync(String(b.password||''),u.pass_hash)){t.n++;if(t.n>=5){t.until=Date.now()+60000;t.n=0}await login.set(key,t);g.n++;if(g.n>=12){g.until=Date.now()+300000;g.n=0}await login.set(gk,g);await audit(u||{id:null,name:'(unknown) '+String(b.username||'').slice(0,40)},'login_failed');bad('Wrong username or password',401)}
  await login.delete(key);await login.delete(gk);await audit(u,'login',{ip:req.ip});res.json({token:sign(u),must_change:!!u.must_change})}catch(e){next(e)}});

 app.get('/api/state',auth,async (req,res,next)=>{try{const u=req.user,sc=await scopeOf(u),ok=b=>!sc||sc.includes(b);
  const brs=(await q('SELECT * FROM branches')).filter(b=>ok(b.id)).map(b=>({id:b.id,name:b.name,active:b.active!==0,address:b.address||'',phone:b.phone||'',note:b.note||'',sub:!!b.parent_id,parent:b.parent_id&&ok(b.parent_id)&&(top(u)||b.id!==u.branch_id)?b.parent_id:null}));
  const hs={};(await q('SELECT * FROM device_hist ORDER BY id')).forEach(h=>(hs[h.device_id]=hs[h.device_id]||[]).push({at:h.at,ev:h.ev}));
  const vc=has(u,'view_costs'),vdev=['inventory','sell','purchase','transfer','return','edit_product'].some(k=>has(u,k));
  const devices=!vdev?[]:(await q("SELECT * FROM devices WHERE sstate='ok' ORDER BY seq")).filter(d=>ok(d.branch_id)).map(d=>({id:d.id,brand:d.brand,model:d.model,storage:d.storage,variant:d.variant||'',ram:d.ram||'',color:d.color||'',serial:d.serial||'',inc:!!d.inc,hold:!!d.hold,ret:d.ret_count||0,imei:d.imei,imei2:d.imei2||'',...(vc?{cost:d.cost}:{}),price:d.price,wprice:d.wprice,cond:d.cond,wm:d.wm,wt:d.wt,supplier:d.supplier,br:d.branch_id,status:d.status,hist:hs[d.id]||[],war:d.war?JSON.parse(d.war):null}));
  const its={};(await q('SELECT * FROM sale_items ORDER BY id')).forEach(i=>(its[i.sale_id]=its[i.sale_id]||[]).push({id:i.device_id,p:i.price,l:i.list,ret:!!i.ret}));
  const lns={};(await q('SELECT sl.*,p.name,p.sku FROM sale_lines sl JOIN products p ON p.id=sl.product_id ORDER BY sl.id')).forEach(l=>(lns[l.sale_id]=lns[l.sale_id]||[]).push({id:l.id,pid:l.product_id,name:l.name,sku:l.sku,qty:l.qty,p:l.price,l:l.list,ret:l.ret_qty}));
  const vs=['sell','customers','payment','return','financials'].some(k=>has(u,k)),sales=!vs?[]:(await q('SELECT * FROM sales ORDER BY at,seq')).filter(s=>ok(s.branch_id)).map(s=>({id:s.id,no:s.no,at:s.at,cust:s.cust,pay:s.pay,total:s.total,paid:s.paid,due:s.due,disc:s.disc,ptype:s.ptype,br:s.branch_id,pays:JSON.parse(s.pays||'{}'),refs:JSON.parse(s.refs||'{}'),tax:s.tax||0,trate:s.trate||0,payMode:'manual',items:its[s.id]||[],lines:lns[s.id]||[]}));
  const ls={};(await q('SELECT * FROM journal_lines ORDER BY id')).forEach(l=>(ls[l.journal_id]=ls[l.journal_id]||[]).push([l.account,l.dr,l.cr]));
  const journal=!has(u,'financials')?[]:(await q('SELECT * FROM journal ORDER BY at,seq')).filter(j=>ok(j.branch_id)).map(j=>({id:j.id,at:j.at,desc:j.note,br:j.branch_id,lines:ls[j.id]||[]}));
  const pays=!(has(u,'payment')||has(u,'customers'))?[]:(await q('SELECT * FROM receipts ORDER BY at')).filter(p=>ok(p.branch_id)).map(p=>({id:p.id,cust:p.cust,amt:p.amt,at:p.at,br:p.branch_id}));
  const c=await cfg(),hasPin=!!await getSet('pin'),perms=permsOf(u);
  res.json({branches:brs,devices,sales,journal,pays,cfg:top(u)?{...c,pinh:hasPin?'set':''}:{name:c.name,addr:c.addr,phone:c.phone,foot:c.foot,w:c.w},lastBackup:Number(await getSet('lastBackup'))||0,
   users:top(u)?(await q(u.role==='superadmin'?'SELECT * FROM users WHERE active=1':"SELECT * FROM users WHERE active=1 AND role!='superadmin'")).map(x=>({id:x.id,name:x.name,username:x.username,role:x.role,br:x.branch_id})):[],sys:u.role==='superadmin'?{accounts:(await q('SELECT * FROM users')).map(x=>({id:x.id,name:x.name,username:x.username,role:x.role,branch:x.branch_id,active:!!x.active})),audit:await q('SELECT * FROM audit ORDER BY id DESC LIMIT 100'),stats:{devices:(await one('SELECT COUNT(*) n FROM devices')).n,sales:(await one('SELECT COUNT(*) n FROM sales')).n,journal:(await one('SELECT COUNT(*) n FROM journal')).n}}:null,me:{id:u.id,name:u.name,role:u.role,branch:u.branch_id,perms}})}catch(e){next(e)}});

 app.post('/api/devices',...m('purchase',async req=>await INV.create(req.user,req.body||{})));

 const saleFn=async req=>{const b=req.body||{},u=req.user,key=b.key?String(b.key).slice(0,80):null;
  if(key){const ex=await one('SELECT id,no FROM sales WHERE idem_key=?',key);if(ex)return{id:ex.id,no:ex.no,duplicate:true}}
  const list=Array.isArray(b.items)?b.items:[],lines=Array.isArray(b.lines)?b.lines:[];if(!list.length&&!lines.length)bad('Add at least one item');if(list.length+lines.length>200)bad('Too many items in one sale');
  if(new Set(list.map(i=>i.id)).size!==list.length)bad('Duplicate device in cart');if(new Set(lines.map(i=>i.pid)).size!==lines.length)bad('Duplicate product line in cart');
  const ptype=b.ptype==='wholesale'?'wholesale':'retail',mx=(await cfg()).maxd;let sub=0,cogs=0,disc=0,need=false;
  const rows=await amap(list,async i=>{const d=await one('SELECT * FROM devices WHERE id=?',i.id);if(!d)bad('Device not found');await needScope(u,d.branch_id);if(d.status!=='in_stock')bad(d.imei+' is not available (already sold)');if(d.sstate!=='ok')bad(d.imei+' is not available ('+(d.sstate==='missing'?'marked missing':'deleted')+')',409);if(d.hold)bad(d.imei+' is on hold after a return and must be inspected first',409);if(!(d.cost>0&&d.price>0))bad(d.imei+' is an incomplete record: set its purchase and selling price before selling',409);
   const price=int(i.price,'Price'),l=ptype==='wholesale'&&d.wprice>0?d.wprice:d.price;sub+=price;cogs+=d.cost;disc+=Math.max(0,l-price);if(price<d.cost||(l>0&&(l-price)/l*100>mx))need=true;return{d,price,l}});
  const prow=await amap(lines,async i=>{const p=await one('SELECT * FROM products WHERE id=? AND active=1',i.pid);if(!p)bad('Product not found');const qty=int(i.qty,'Quantity',1);if(qty>9999)bad('Quantity is too large');const price=int(i.price,'Price'),l=ptype==='wholesale'&&p.wprice>0?p.wprice:p.price;
   sub+=price*qty;cogs+=p.cost*qty;disc+=Math.max(0,l-price)*qty;if(price<p.cost||(l>0&&(l-price)/l*100>mx))need=true;return{p,qty,price,l}});
  if(disc>0&&!has(u,'discount'))bad('You are not allowed to give discounts',403);
  if(need&&!has(u,'approve_discount')){const h=await getSet('pin');if(!h)bad('An owner PIN must be set before below-cost or large-discount sales',403);if(!b.pin||!bcrypt.compareSync(String(b.pin),h))bad('Owner PIN is required for this discount or below-cost price',403)}
  const trate=Number((await BC.scan()).tax)||0,tax=Math.round(sub*trate/100),total=sub+tax;
  const pm={},raw=b.pays||{};for(const k of ['cash','bank','ep','jc','oth'])pm[k]=int(raw[k]||0,'Payment '+k);let paid=pm.cash+pm.bank+pm.ep+pm.jc+pm.oth;
  const refs={};for(const k of ['bank','ep','jc','oth']){const r=String((b.refs||{})[k]||'').trim().slice(0,40);if(r&&pm[k])refs[k]=r}
  if(!paid&&b.pay!=='credit'){pm.cash=total;paid=total}if(paid>total)bad('Paid amount is more than the total');const due=total-paid,cust=String(b.cust||'').trim();if(due>0&&!cust)bad('Customer name is required when a balance is due');
  const sync=Date.now(),off=b.offline===true,cat=off?Number(b.clientAt):0;if(off){if(!key)bad('An offline sale needs its unique transaction ID');if(!Number.isSafeInteger(cat)||cat>sync+300000||cat<sync-OFFLINE_MAX_DAYS*864e5)bad('The offline sale time is not valid (device clock wrong or sale too old). Ask an administrator to review it.')}
  const now=off?cat:sync,br=rows.length?rows[0].d.branch_id:String(b.branch||u.branch_id);await needScope(u,br);if(!await one('SELECT 1 FROM branches WHERE id=? AND active=1',br))bad('This branch is inactive',403);if(new Set(rows.map(r=>r.d.branch_id)).size>1)bad('A sale cannot mix devices from different branches');
  if(rows.some(r=>r.d.branch_id!==br))bad('A sale cannot mix devices from different branches');
  for(const r of prow){const st=await one('SELECT qty FROM stock WHERE product_id=? AND branch_id=?',r.p.id,br),have=st?st.qty:0;if(have<r.qty)bad(have<=0?r.p.name+' is out of stock at this branch':'Only '+have+' of '+r.p.name+' in stock at this branch',409)}
  const id=uid(),no='INV-'+String((await one('SELECT COUNT(*) n FROM sales')).n+1).padStart(5,'0');
  await run('INSERT INTO sales(id,no,at,cust,pay,total,paid,due,disc,ptype,branch_id,pays,user_id,idem_key,tax,trate,refs,origin,client_at,synced_at,device_ref) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',id,no,now,cust,due>0?'credit':'cash',total,paid,due,disc,ptype,br,JSON.stringify(pm),u.id,key,tax,trate,JSON.stringify(refs),off?'offline':'online',off?cat:null,off?sync:null,off?String(b.device||'').slice(0,40):null);
  await aeach(rows,async ({d,price,l})=>{let war=null;if(d.wm>0){const st=d.wt==='Shop'?now:d.bought_at,e=new Date(st);e.setMonth(e.getMonth()+d.wm);war=JSON.stringify({type:d.wt,m:d.wm,start:st,exp:+e})}
   await run("UPDATE devices SET status='sold',war=? WHERE id=? AND status='in_stock'",war,d.id);await run('INSERT INTO sale_items(sale_id,device_id,price,list) VALUES(?,?,?,?)',id,d.id,price,l);await hist(d.id,'Sold PKR '+price.toLocaleString())});
  await aeach(prow,async ({p,qty,price,l})=>{const r=await run('UPDATE stock SET qty=qty-? WHERE product_id=? AND branch_id=? AND qty>=?',qty,p.id,br,qty);if(r.changes!==1)bad('Stock changed while selling '+p.name+'. Try again.',409);
   await run('INSERT INTO sale_lines(sale_id,product_id,qty,price,list,cost) VALUES(?,?,?,?,?,?)',id,p.id,qty,price,l,p.cost);await run('INSERT INTO stock_moves(at,product_id,branch_id,qty,kind,ref,user_id) VALUES(?,?,?,?,?,?,?)',now,p.id,br,-qty,'sale',no,u.id)});
  await post(no,[[1000,pm.cash,0],[1010,pm.bank,0],[1020,pm.ep,0],[1030,pm.jc,0],[1040,pm.oth,0],[1200,due,0],[4000,0,sub],[2100,0,tax],[5000,cogs,0],[1100,0,cogs]],br,u.id,now);await audit(u,'sale',{no,total,paid,due,tax,approved:need,origin:off?'offline':'online',clientAt:off?cat:undefined});if(off)await OFF.autoResolve(key);return{id,no,total,tax,at:now,origin:off?'offline':'online',syncedAt:off?sync:null}};
 app.post('/api/sales',auth,can('sell'),async (req,res,next)=>{let r;try{r=await txn(async ()=>await saleFn(req))()}catch(e){const b=req.body||{};if(b.offline===true&&e instanceof HttpError)try{const id=await OFF.record(req,e);return res.status(e.status===403?403:409).json({error:e.message,conflict:true,issue:id})}catch(x){}return next(e)}res.json(r)});

 app.post('/api/returns',...m('return',async req=>{const u=req.user,id=String((req.body||{}).device||'');const d=await one('SELECT * FROM devices WHERE id=?',id);if(!d)bad('Device not found');await needScope(u,d.branch_id);
  const it=await one('SELECT si.*,s.due,s.branch_id br,s.no FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.device_id=? AND si.ret=0 ORDER BY si.id DESC',id);if(!it)bad('No active sale found for this device');
  const tr=(await one('SELECT trate FROM sales WHERE id=?',it.sale_id)||{}).trate||0,tx=Math.round(it.price*tr/100),gross=it.price+tx,rd=Math.min(gross,it.due);await run('UPDATE sale_items SET ret=1 WHERE id=?',it.id);await run('UPDATE sales SET total=total-?,tax=tax-?,due=due-? WHERE id=?',gross,tx,rd,it.sale_id);const rsn=String((req.body||{}).reason||'').trim().slice(0,200);await run("UPDATE devices SET status='in_stock',war=NULL,ret_count=ret_count+1,hold=? WHERE id=?",(req.body||{}).inspect?1:0,id);await hist(id,'Returned'+(rsn?' ('+rsn+')':'')+((req.body||{}).inspect?' - on hold for inspection':''),u);
  await post('Return '+it.no,[[4000,it.price,0],[2100,tx,0],[1200,0,rd],[1000,0,gross-rd],[1100,d.cost,0],[5000,0,d.cost]],it.br,u.id);await audit(u,'return',{no:it.no,imei:d.imei,refund:gross});return{ok:true}}));

 app.post('/api/payments',...m('payment',async req=>{const b=req.body||{},u=req.user,c=String(b.cust||'').trim(),amt=int(b.amt,'Amount',1),ik=b.key?String(b.key).slice(0,80):null;if(ik&&await one('SELECT 1 FROM receipts WHERE ikey=?',ik))return{ok:true,duplicate:true};const o=await owed(c,await scopeOf(u));if(o<=0)bad('This customer owes nothing');if(amt>o)bad('Amount is more than the PKR '+o.toLocaleString()+' owed');
  await run('INSERT INTO receipts(id,cust,amt,at,branch_id,ikey) VALUES(?,?,?,?,?,?)',uid(),c,amt,Date.now(),u.branch_id,ik);await post('Receipt from '+c,[[1000,amt,0],[1200,0,amt]],u.branch_id,u.id);await audit(u,'payment',{cust:c,amt});return{ok:true}}));
 app.post('/api/expenses',...m('expense',async req=>{const b=req.body||{},u=req.user,t=String(b.desc||'').trim(),amt=int(b.amt,'Amount',1);if(!t)bad('Description is required');await post('Expense: '+t,[[6000,amt,0],[1000,0,amt]],u.branch_id,u.id);await audit(u,'expense',{t,amt});return{ok:true}}));
 app.post('/api/opening',...m('opening',async req=>{const u=req.user,amt=int((req.body||{}).amount,'Amount',1);await post('Opening balance',[[1000,amt,0],[3000,0,amt]],u.branch_id,u.id);await audit(u,'opening',{amt});return{ok:true}}));
 app.post('/api/branches',...m('*',async req=>{if(req.user.role!=='superadmin')bad('Only the Super Admin can create branches',403);const b=req.body||{},n=String(b.name||'').trim();if(!n)bad('Branch name is required');const nb=(await one('SELECT COUNT(*) n FROM branches')).n;if(nb>0&&!await modOn('multibranch'))bad('Multiple branches are not included in your plan',403);const mx=(await feats()).maxBranches;if(mx&&nb>=mx)bad('Your plan allows '+mx+' branch'+(mx===1?'':'es')+'. Contact your software provider to upgrade.',403);if(b.parent&&!await one('SELECT 1 FROM branches WHERE id=?',b.parent))bad('Unknown parent branch');const id=uid();await run('INSERT INTO branches(id,name,parent_id,address,phone,note,created_at) VALUES(?,?,?,?,?,?,?)',id,n,b.parent||null,String(b.address||'').slice(0,200),String(b.phone||'').slice(0,40),String(b.note||'').slice(0,300),Date.now());await audit(req.user,'branch',{n});return{id}}));
 app.post('/api/transfers',...m('transfer',async req=>{const b=req.body||{},u=req.user,d=await one('SELECT * FROM devices WHERE imei=? OR imei2=?',String(b.imei||''),String(b.imei||''));if(!d||!await inScope(u,d.branch_id))bad('IMEI not found');const to=String(b.to||'');if(!await one('SELECT 1 FROM branches WHERE id=? AND active=1',to))bad('Unknown or inactive target branch');await needScope(u,to);
  if(d.status!=='in_stock'||d.sstate!=='ok'||d.hold)bad('Only available in-stock devices can be transferred');if(d.branch_id===to)bad('Device is already in that branch');const fb=d.branch_id;await run('UPDATE devices SET branch_id=? WHERE id=?',to,d.id);await hist(d.id,'Transfer to '+(await one('SELECT name FROM branches WHERE id=?',to)).name);
  await run('INSERT INTO transfers(id,at,device_id,imei,from_branch,to_branch,user_id) VALUES(?,?,?,?,?,?,?)',uid(),Date.now(),d.id,d.imei,fb,to,u.id);
  await post('Transfer out '+d.imei,[[1150,d.cost,0],[1100,0,d.cost]],fb,u.id);await post('Transfer in '+d.imei,[[1100,d.cost,0],[1150,0,d.cost]],to,u.id);await audit(u,'transfer',{imei:d.imei,from:fb,to});return{ok:true}}));
 const mkUser=async (b,u,roles)=>{const n=String(b.name||'').trim(),un=String(b.username||'').trim(),pw=String(b.password||'');if(!n||!un)bad('Name and username are required');pwOk(pw,un);
  if(!roles.includes(b.role))bad('Invalid role');if(!await one('SELECT 1 FROM branches WHERE id=?',b.branch))bad('Choose a branch');if(await one('SELECT 1 FROM users WHERE username=?',un))bad('Username is taken',409);
  const id=uid();await run('INSERT INTO users(id,name,username,pass_hash,role,branch_id) VALUES(?,?,?,?,?,?)',id,n,un,bcrypt.hashSync(pw,10),b.role,b.branch);await audit(u,'user_create',{un,role:b.role});return{id}};
 app.post('/api/users',...m('*',async req=>{if((req.body||{}).role==='manager'&&req.user.role!=='superadmin')bad('Only the Super Admin can assign branch managers',403);return await mkUser(req.body||{},req.user,['staff','manager','cashier','accountant','inventory'])}));
 const msys=fn=>[auth,onlySuper,async (req,res,next)=>{try{res.json(await txn(()=>fn(req))())}catch(e){next(e)}}];
 app.post('/api/system/users',...msys(async req=>await mkUser(req.body||{},req.user,['owner','staff','manager','cashier','accountant','inventory'])));
 app.post('/api/system/users/:id/password',...msys(async req=>{const pw=String((req.body||{}).password||'');const tu=await one('SELECT * FROM users WHERE id=?',req.params.id);if(!tu)bad('User not found',404);pwOk(pw,tu.username);await run('UPDATE users SET pass_hash=? WHERE id=?',bcrypt.hashSync(pw,10),req.params.id);await audit(req.user,'password_reset',{id:req.params.id});return{ok:true}}));
 app.post('/api/system/users/:id/active',...msys(async req=>{const t=await one('SELECT * FROM users WHERE id=?',req.params.id);if(!t)bad('User not found',404);if(t.id===req.user.id)bad('You cannot change your own account');const a=(req.body||{}).active?1:0;await run('UPDATE users SET active=? WHERE id=?',a,t.id);await audit(req.user,a?'user_activate':'user_deactivate',{id:t.id});return{ok:true}}));
 app.delete('/api/users/:id',...m('*',async req=>{const t=await one('SELECT * FROM users WHERE id=?',req.params.id);if(!t||t.role==='superadmin')bad('User not found',404);if(req.params.id===req.user.id)bad('You cannot deactivate yourself');if(t.role==='owner'&&req.user.role!=='superadmin')bad('Only the administrator can change owner accounts',403);await run('UPDATE users SET active=0 WHERE id=?',req.params.id);await audit(req.user,'user_deactivate',{id:req.params.id});return{ok:true}}));
 app.put('/api/settings',...m('*',async req=>{const b=req.body||{},c=await cfg(),n={...c};for(const k of ['name','addr','phone','foot','email','ntn','invtitle'])if(typeof(b.cfg||{})[k]==='string')n[k]=b.cfg[k].trim().slice(0,200);if((b.cfg||{}).email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n.email))bad('Enter a valid email address');if((b.cfg||{}).custcopy!==undefined){if(typeof b.cfg.custcopy!=='boolean')bad('Customer copy must be on or off');n.custcopy=b.cfg.custcopy}if(typeof(b.cfg||{}).name==='string'&&!n.name)bad('Shop name cannot be empty');
  if((b.cfg||{}).w&&['58','80'].includes(String(b.cfg.w)))n.w=String(b.cfg.w);if((b.cfg||{}).maxd!==undefined){const x=Number(b.cfg.maxd);if(!(x>=0&&x<=100))bad('Max discount must be 0 to 100');n.maxd=x}
  await setSet('cfg',JSON.stringify(n));if(b.pin){if(String(b.pin).length<4)bad('PIN must be at least 4 characters');await setSet('pin',bcrypt.hashSync(String(b.pin),10))}await audit(req.user,'settings');return{ok:true}}));
 app.put('/api/system/users/:id',...msys(async req=>{const t=await one('SELECT * FROM users WHERE id=?',req.params.id);if(!t)bad('User not found',404);const b=req.body||{};
  const n=String(b.name!==undefined?b.name:t.name).trim(),un=String(b.username!==undefined?b.username:t.username).trim();if(!n||!un)bad('Name and username are required');
  if(await one('SELECT 1 FROM users WHERE username=? AND id!=?',un,t.id))bad('Username is taken',409);let role=t.role,br=t.branch_id;
  if(t.role!=='superadmin'){role=b.role||t.role;if(!PERMS[role]||role==='superadmin')bad('Invalid role');if(b.branch){if(!await one('SELECT 1 FROM branches WHERE id=?',b.branch))bad('Unknown branch');br=b.branch}}
  await run('UPDATE users SET name=?,username=?,role=?,branch_id=? WHERE id=?',n,un,role,br,t.id);await audit(req.user,'user_edit',{id:t.id,before:{name:t.name,username:t.username,role:t.role,branch:t.branch_id},after:{name:n,username:un,role,branch:br}});return{ok:true}}));
 app.delete('/api/system/users/:id',...msys(async req=>{const t=await one('SELECT * FROM users WHERE id=?',req.params.id);if(!t)bad('User not found',404);if(t.id===req.user.id||t.role==='superadmin')bad('The administrator account cannot be deleted');
  await run('DELETE FROM users WHERE id=?',t.id);await audit(req.user,'user_delete',{id:t.id,username:t.username,role:t.role});return{ok:true}}));
 app.put('/api/system/branches/:id',...msys(async req=>{const t=await one('SELECT * FROM branches WHERE id=?',req.params.id);if(!t)bad('Branch not found',404);const b=req.body||{},n=String(b.name!==undefined?b.name:t.name).trim();if(!n)bad('Branch name is required');
  let par=b.parent===undefined?t.parent_id:(b.parent||null);if(par){if(!await one('SELECT 1 FROM branches WHERE id=?',par))bad('Unknown parent branch');if((await kids(t.id)).includes(par))bad('A branch cannot sit under itself or its own sub-branch')}
  await run('UPDATE branches SET name=?,parent_id=? WHERE id=?',n,par,t.id);await audit(req.user,'branch_edit',{id:t.id,name:n});return{ok:true}}));
 app.delete(['/api/system/branches/:id','/api/branches/:id'],...msys(async req=>{const t=await one('SELECT * FROM branches WHERE id=?',req.params.id);if(!t)bad('Branch not found',404);if((await one('SELECT COUNT(*) n FROM branches')).n<2)bad('You must keep at least one branch');
  const used=(await one('SELECT (SELECT COUNT(*) FROM branches WHERE parent_id=?1)+(SELECT COUNT(*) FROM devices WHERE branch_id=?1)+(SELECT COUNT(*) FROM sales WHERE branch_id=?1)+(SELECT COUNT(*) FROM users WHERE branch_id=?1)+(SELECT COUNT(*) FROM journal WHERE branch_id=?1) n',t.id)).n;
  if(used)bad('This branch still has sub-branches, staff, stock or accounting records. Move or suspend them first; accounting history is never deleted.');await run('DELETE FROM branches WHERE id=?',t.id);await audit(req.user,'branch_delete',{name:t.name});return{ok:true}}));
 app.put('/api/system/devices/:id',...msys(async req=>{const t=await one('SELECT * FROM devices WHERE id=?',req.params.id);if(!t)bad('Device not found',404);const b=req.body||{},g=(k,d)=>b[k]!==undefined?String(b[k]).trim():d;
  const model=g('model',t.model);if(!model)bad('Model is required');const imei=g('imei',t.imei),imei2=g('imei2',t.imei2||'')||null;if(!/^\d{15}$/.test(imei))bad('IMEI 1 must be exactly 15 digits');if(imei2&&!/^\d{15}$/.test(imei2))bad('IMEI 2 must be exactly 15 digits');if(imei2===imei)bad('IMEI 1 and IMEI 2 must differ');
  for(const i of[imei,imei2].filter(Boolean))if(await one('SELECT 1 FROM devices WHERE (imei=? OR imei2=?) AND id!=?',i,i,t.id))bad('IMEI '+i+' already exists in your stock',409);
  const price=int(b.price!==undefined?b.price:t.price,'Retail price',1),wprice=int(b.wprice!==undefined?b.wprice:t.wprice,'Wholesale price'),wm=int(b.wm!==undefined?b.wm:t.wm,'Warranty months');
  await run('UPDATE devices SET brand=?,model=?,storage=?,imei=?,imei2=?,price=?,wprice=?,cond=?,wm=?,supplier=? WHERE id=?',g('brand',t.brand),model,g('storage',t.storage),imei,imei2,price,wprice,g('cond',t.cond),wm,g('supplier',t.supplier),t.id);await hist(t.id,'Edited by administrator',req.user);await INV.refresh(t.id);
  await audit(req.user,'device_edit',{imei,before:{price:t.price,wprice:t.wprice,model:t.model},after:{price,wprice,model}});return{ok:true}}));
 app.delete('/api/system/devices/:id',...msys(async req=>await INV.softDelete(req.user,req.params.id,String((req.body||{}).reason||'Removed by administrator'))));
  const getBrand=async ()=>Object.assign({},DEF_BRAND,opts.brandDefaults?opts.brandDefaults():{},JSON.parse(await getSet('brand')||'{}'));
 app.get('/api/brand',async (req,res)=>res.json(await getBrand()));
 const cleanBrand=b=>{b=b||{};const n={...DEF_BRAND,...(opts.brandDefaults?opts.brandDefaults():{})};
  const str=(v,l,max)=>{if(typeof v!=='string'||!v.trim()||v.length>max)bad(l+' must be 1 to '+max+' characters');return v.trim()};
  n.name=str(b.name,'Software name',40);n.headline=str(b.headline||DEF_BRAND.headline,'Headline',100);n.tagline=String(b.tagline||'').slice(0,120);
  n.bullets=(Array.isArray(b.bullets)?b.bullets:[]).slice(0,5).map(x=>String(x).trim().slice(0,100)).filter(Boolean);n.logo=String(b.logo||'').trim().slice(0,4)||DEF_BRAND.logo;
  const li=b.logoImg||'';if(li&&(!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+\/=]+$/.test(li)||li.length>200000))bad('Logo image must be PNG, JPEG or WebP under 150 KB');n.logoImg=li;
  for(const k of['c1','c2']){if(!/^#[0-9a-fA-F]{6}$/.test(b[k]||''))bad('Colors must look like #0f766e');n[k]=b[k]}
  const hex=(k,l,opt)=>{const v=b[k];if(!v&&opt)return '';if(!/^#[0-9a-fA-F]{6}$/.test(v||''))bad(l+' must look like #0d9488');return v};
  n.c3=hex('c3','Accent color',1)||DEF_BRAND.c3;n.ch=hex('ch','Header color',1);n.cb=hex('cb','Background color',1);
  if(!['system','inter','serif','mono','naskh'].includes(b.font||'system'))bad('Unknown font');n.font=b.font||'system';if(!['normal','high'].includes(b.contrast||'normal'))bad('Unknown contrast');n.contrast=b.contrast||'normal';
  n.biz=String(b.biz||'').trim().slice(0,60);n.invnote=String(b.invnote||'').slice(0,300);const fv=String(b.fav||'').trim();if(fv&&!(fv.length<=4||(/^data:image\/(png|jpeg|webp|x-icon|svg\+xml);base64,[A-Za-z0-9+\/=]+$/.test(fv)&&fv.length<60000)))bad('Favicon must be a short symbol or a small image');n.fav=fv;
  if(!/^[A-Za-z$₨€£]{1,5}$/.test(String(b.currency||'PKR')))bad('Currency must be 1 to 5 letters or a symbol');n.currency=String(b.currency||'PKR');if(!['dmy','mdy','ymd'].includes(b.datefmt||'dmy'))bad('Unknown date format');n.datefmt=b.datefmt||'dmy';
  if(!['auto','light','dark'].includes(b.theme))bad('Unknown theme');n.theme=b.theme;if(!['en','ur'].includes(b.lang))bad('Unknown language');n.lang=b.lang;if(!['sharp','normal','round'].includes(b.radius))bad('Unknown corner style');n.radius=b.radius;
  const tx=Array.isArray(b.texts)?b.texts:[];if(tx.length>200)bad('Too many text edits (200 max)');n.texts=tx.map(t=>{if(!t||typeof t.from!=='string'||!t.from.trim()||typeof t.to!=='string'||t.from.length>200||t.to.length>200)bad('Each text edit needs original and new text (200 characters max)');return{from:t.from.trim(),to:t.to}});
  
  const sel=(k,list,l)=>{const v=b[k]===undefined?DEF_BRAND[k]:b[k];if(!list.includes(v))bad('Unknown '+l);n[k]=v};
  sel('anim',['minimal','standard','enhanced','disabled'],'animation level');sel('density',['compact','normal','comfortable'],'layout density');sel('shadow',['none','soft','strong'],'shadow intensity');sel('sbstyle',['solid','light'],'sidebar style');sel('fsize',['small','normal','large'],'font size');sel('invtpl',['classic','modern','compact'],'invoice template');
  for(const k of['company','welcome','footer','copyright'])n[k]=String(b[k]||'').slice(0,k==='welcome'?200:150);
  for(const k of['tcolor','cardbg']){const v=b[k]||'';if(v&&!/^#[0-9a-fA-F]{6}$/.test(v))bad('Colors must look like #0d9488');n[k]=v}
  n.tz=String(b.tz||DEF_BRAND.tz).slice(0,40);try{new Intl.DateTimeFormat('en',{timeZone:n.tz})}catch(x){bad('Unknown time zone')}
  return n};
 const saveBrand=async (u,n,how)=>{await setSet('brand',JSON.stringify(n));await run('INSERT INTO brand_versions(at,by,how,cfg) VALUES(?,?,?,?)',Date.now(),u?u.name:'Software provider',how,JSON.stringify(n));await run('DELETE FROM brand_versions WHERE id NOT IN (SELECT id FROM brand_versions ORDER BY id DESC LIMIT 30)');await audit(u,'brand_'+how,{name:n.name});return n};
 const needCust=async ()=>{if(!(await feats()).customization)bad('Customization is not included in your plan',403)};
 app.put('/api/brand',...msys(async req=>{await needCust();return{brand:await saveBrand(req.user,cleanBrand(req.body),'publish')}}));
 app.get('/api/brand/draft',auth,onlySuper,async (req,res)=>res.json({draft:JSON.parse(await getSet('brand_draft')||'null')}));
 app.put('/api/brand/draft',...msys(async req=>{await needCust();const n=cleanBrand(req.body);await setSet('brand_draft',JSON.stringify(n));return{draft:n}}));
 app.delete('/api/brand/draft',...msys(async req=>{await run("DELETE FROM settings WHERE k='brand_draft'");return{ok:true}}));
 app.post('/api/brand/publish',...msys(async req=>{await needCust();const d=JSON.parse(await getSet('brand_draft')||'null');if(!d)bad('There is no saved draft to publish');await run("DELETE FROM settings WHERE k='brand_draft'");return{brand:await saveBrand(req.user,d,'publish')}}));
 app.post('/api/brand/reset',...msys(async req=>{await needCust();return{brand:await saveBrand(req.user,cleanBrand({...DEF_BRAND,...(opts.brandDefaults?opts.brandDefaults():{})}),'reset')}}));
 app.get('/api/brand/versions',auth,onlySuper,async (req,res)=>res.json((await q('SELECT id,at,by,how,cfg FROM brand_versions ORDER BY id DESC LIMIT 30')).map(r=>({id:r.id,at:r.at,by:r.by,how:r.how,name:(JSON.parse(r.cfg)||{}).name}))));
 app.post('/api/brand/restore/:id',...msys(async req=>{await needCust();const r=await one('SELECT cfg FROM brand_versions WHERE id=?',Number(req.params.id));if(!r)bad('Version not found',404);return{brand:await saveBrand(req.user,JSON.parse(r.cfg),'restore')}}));
 app.get('/api/audit',auth,onlySuper,async (req,res)=>{const lim=Math.min(Math.max(Number(req.query.limit)||200,1),500),bf=Number(req.query.before)||9e15;res.json(await q('SELECT * FROM audit WHERE id<? ORDER BY id DESC LIMIT ?',bf,lim))});
 const TABLES=['settings','branches','users','products','devices','device_hist','stock','stock_moves','sales','sale_items','sale_lines','journal','journal_lines','receipts','audit','transfers','attendance','brand_versions','support_grants','sync_issues','device_reports'];
 const dumpAll=async()=>{const o={app:'MobiPOS',format:1,at:Date.now(),tables:{}};for(const t of TABLES)o.tables[t]=await q('SELECT * FROM '+t+' ORDER BY 1');for(const u of o.tables.users)delete u.pass_hash;return o};
 app.get('/api/backup',auth,can('*'),async(req,res,next)=>{try{const d=await dumpAll();await setSet('lastBackup',Date.now());await audit(req.user,'backup');res.set({'Content-Type':'application/json','Content-Disposition':'attachment; filename="mobipos-backup-'+new Date().toISOString().slice(0,10)+'.json"'});res.send(JSON.stringify(d))}catch(e){next(e)}});

 app.post('/api/me/credentials',auth,async (req,res,next)=>{try{res.json(await txn(async ()=>{const b=req.body||{},u=req.user;if(!bcrypt.compareSync(String(b.current||''),u.pass_hash))bad('Current password is wrong',401);
  const un=b.username!==undefined&&String(b.username).trim()?String(b.username).trim():u.username;if(un.length<3)bad('Username must be at least 3 characters');
  if(un.toLowerCase()!==u.username.toLowerCase()&&await one('SELECT 1 FROM users WHERE username=? AND id<>?',un,u.id))bad('That username is already taken',409);
  if(u.must_change&&!b.password)bad('Choose a new password');let h=u.pass_hash;if(b.password){pwOk(b.password,un);if(bcrypt.compareSync(String(b.password),u.pass_hash))bad('Choose a password different from the current one');h=bcrypt.hashSync(String(b.password),10)}else if(un===u.username)bad('Nothing to change');
  await run('UPDATE users SET username=?,pass_hash=?,must_change=0 WHERE id=?',un,h,u.id);const nu=await one('SELECT * FROM users WHERE id=?',u.id);await audit(nu,'credentials_changed',{username:un!==u.username,password:!!b.password});return{ok:true,token:sign(nu),username:un}})())}catch(e){next(e)}});

 /* license, plan and support access */
 app.get('/api/license',auth,async (req,res)=>res.json({...(opts.license?opts.license():{status:'standalone'}),modules:(await feats()).modules,customization:(await feats()).customization,maxBranches:(await feats()).maxBranches}));
 const sg=r=>({id:r.id,reason:r.reason,by:r.requested_by,at:r.requested_at,status:r.status==='approved'&&r.expires_at<Date.now()?'expired':r.status,decidedBy:r.decided_by,expires:r.expires_at});
 app.get('/api/support',auth,onlySuper,async (req,res)=>res.json((await q('SELECT * FROM support_grants ORDER BY requested_at DESC LIMIT 50')).map(sg)));
 app.post('/api/support/:id/decision',...msys(async req=>{const r=await one('SELECT * FROM support_grants WHERE id=?',req.params.id);if(!r||r.status!=='pending')bad('Request not found or already answered',404);const ap=!!(req.body||{}).approve,h=Math.min(Math.max(Number((req.body||{}).hours)||4,1),72);
  await run('UPDATE support_grants SET status=?,decided_by=?,decided_at=?,expires_at=? WHERE id=?',ap?'approved':'denied',req.user.name,Date.now(),ap?Date.now()+h*36e5:null,r.id);await audit(req.user,ap?'support_approve':'support_deny',{id:r.id,hours:ap?h:0});return{ok:true}}));
 app.post('/api/support/:id/revoke',...msys(async req=>{const r=await one('SELECT * FROM support_grants WHERE id=?',req.params.id);if(!r||r.status!=='approved')bad('No active grant',404);await run("UPDATE support_grants SET status='revoked',expires_at=? WHERE id=?",Date.now(),r.id);await audit(req.user,'support_revoke',{id:r.id});return{ok:true}}));
 const INV=require('./inventory').install({app,auth,can,m,q,one,run,txn,bad,int,uid,audit,top,has,scopeOf,needScope,post,hist,getSet,setSet});
 const OFF=require('./offline')({app,auth,q,one,run,txn,bad,audit,top,has,db,uid,getSet});
 const PF=require('./prefs')({app,auth,q,one,run,txn,bad,audit,top,has,inScope,getSet,setSet});
 require('./enterprise')({app,auth,q,one,run,txn,bad,int,uid,audit,top,scopeOf,inScope,has,permsOf,pwOk,bcrypt,CAT,CATKEYS,PERMS,ROLE_LABEL,kids,inl,prefs:PF});
 require('./pwa')({app,getBrand});
 app.use(express.static(path.join(__dirname,'..','public')));
 const BC=require('./barcode').install({app,txn,db,auth,can,m,q,one,run,bad,int,has,needScope,post,audit,getSet,setSet,cfg,top,scopeOf});
 require('./receipt').install({app,auth,q,one,run,audit,has,scopeOf,inScope,bad,getBrand,cfg,scan:async ()=>await BC.scan()});
 const health=async(req,res)=>{try{await one('SELECT 1 ok');res.json({ok:true,db:'postgres'})}catch(e){console.error('[health] '+e.message);res.status(503).json({ok:false,db:'unreachable'})}};app.get('/healthz',health);app.get('/api/health',health);
 app.use('/api',(req,res)=>res.status(404).json({error:'Not found'}));
 app.use((e,req,res,next)=>{if(e instanceof HttpError)return res.status(e.status).json({error:e.message});if(e.type==='entity.parse.failed')return res.status(400).json({error:'Bad JSON'});
  if(e&&/constraint/i.test(String(e.message)))return res.status(409).json({error:'That record conflicts with existing data'});console.error(e);res.status(500).json({error:'Server error'})});

 const admin={
  tenantId:async ()=>await getSet('tenant_id'),setTenantId:async id=>await setSet('tenant_id',id),
  provision:async b=>await txn(async ()=>{if((await one('SELECT COUNT(*) n FROM users')).n)bad('This business is already set up',409);await dbx.setRole('system');const A=b.admin||{},O=b.owner||null;
   const chk=(x,l)=>{if(!String(x.name||'').trim()||!String(x.username||'').trim())bad(l+': name and username are required');pwOk(x.password,x.username,l)};chk(A,'Super Admin');if(O){chk(O,'Owner');if(String(A.username).trim().toLowerCase()===String(O.username).trim().toLowerCase())bad('Super Admin and owner need different usernames')}
   const br=uid();await run('INSERT INTO branches(id,name,created_at) VALUES(?,?,?)',br,String(b.branch||'Main branch').trim().slice(0,80)||'Main branch',Date.now());
   const add=async (x,role)=>{await run('INSERT INTO users(id,name,username,pass_hash,role,branch_id,must_change,created_at) VALUES(?,?,?,?,?,?,1,?)',uid(),String(x.name).trim(),String(x.username).trim(),bcrypt.hashSync(String(x.password),10),role,br,Date.now())};
   await add(A,'superadmin');if(O)await add(O,'owner');await setSet('cfg',JSON.stringify({...DEF_CFG,name:String(b.business||DEF_CFG.name).slice(0,80)}));
   await setSet('brand',JSON.stringify({...cleanBrand({...DEF_BRAND,...(opts.brandDefaults?opts.brandDefaults():{}),...(b.brand||{}),biz:String(b.business||'').slice(0,60),name:String((b.brand||{}).name||b.software||DEF_BRAND.name).slice(0,40)})}));
   await audit(null,'provision',{business:b.business});return{ok:true}},'system')(),
  setBrand:async (b)=>await txn(async ()=>await saveBrand(null,cleanBrand(b),'vendor'),'system')(),getBrand,
  setFeatures:async f=>await setSet('features',JSON.stringify(f||{})),getFeatures:feats,
  integrity:async()=>{await one('SELECT 1 x');return'ok'},
  counts:async ()=>({branches:(await one('SELECT COUNT(*) n FROM branches')).n,users:(await one('SELECT COUNT(*) n FROM users')).n,devices:(await one('SELECT COUNT(*) n FROM devices')).n,sales:(await one('SELECT COUNT(*) n FROM sales')).n,lastBackup:Number(await getSet('lastBackup'))||0}),
  requestSupport:async (reason,by)=>{const id=uid();await run('INSERT INTO support_grants(id,reason,requested_by,requested_at) VALUES(?,?,?,?)',id,String(reason||'').slice(0,300),String(by||'Software provider').slice(0,60),Date.now());return id},
  grantActive:async ()=>!!await one("SELECT 1 FROM support_grants WHERE status='approved' AND expires_at>?",Date.now()),
  auditTail:async n=>await q('SELECT at,user_name,action FROM audit ORDER BY id DESC LIMIT ?',n||50),
  close:()=>{try{return db.close()}catch(e){}}};
 return{app,db,admin,get ready(){return ready}};
}
module.exports={createApp,HttpError};
