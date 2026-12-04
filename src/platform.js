// MobiPOS platform: one vendor control plane + one isolated database (and JWT secret) per customer business.
// Customers reach their own business at /t/<code>/. The vendor panel lives at /vendor with a separate auth system.
const express=require('express'),fs=require('fs'),path=require('path'),crypto=require('crypto'),bcrypt=require('bcryptjs'),jwt=require('jsonwebtoken');
const {DatabaseSync}=require('node:sqlite');
const {createApp,HttpError}=require('./app');
const VERSION=require('../package.json').version;

const VSCHEMA=`
PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS vendor_admins(id TEXT PRIMARY KEY,username TEXT NOT NULL UNIQUE COLLATE NOCASE,name TEXT,pass_hash TEXT NOT NULL,totp_secret TEXT NOT NULL,last_step INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,tv INTEGER NOT NULL DEFAULT 0,fails INTEGER NOT NULL DEFAULT 0,locked_until INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS tenants(id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE COLLATE NOCASE,name TEXT NOT NULL,business_type TEXT,status TEXT NOT NULL DEFAULT 'active',edition TEXT NOT NULL DEFAULT 'standard',db_file TEXT NOT NULL,notes TEXT,features TEXT,legacy INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS licenses(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL REFERENCES tenants(id),code_hash TEXT NOT NULL UNIQUE,code_hint TEXT,edition TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'pending',issued_at INTEGER NOT NULL,activated_at INTEGER,term_months INTEGER NOT NULL DEFAULT 12,expires_at INTEGER,grace_days INTEGER NOT NULL DEFAULT 7,max_installs INTEGER NOT NULL DEFAULT 3,sig TEXT);
CREATE TABLE IF NOT EXISTS installs(id TEXT PRIMARY KEY,license_id TEXT NOT NULL REFERENCES licenses(id),install_hash TEXT NOT NULL,label TEXT,first_seen INTEGER NOT NULL,last_seen INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,UNIQUE(license_id,install_hash));
CREATE TABLE IF NOT EXISTS releases(id TEXT PRIMARY KEY,version TEXT NOT NULL,channel TEXT NOT NULL DEFAULT 'stable',notes TEXT,at INTEGER NOT NULL,forced INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS product(k TEXT PRIMARY KEY,v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS support_requests(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,reason TEXT,by TEXT,at INTEGER NOT NULL,tenant_ref TEXT);
CREATE TABLE IF NOT EXISTS vendor_audit(id INTEGER PRIMARY KEY AUTOINCREMENT,at INTEGER NOT NULL,admin TEXT,action TEXT NOT NULL,detail TEXT);
CREATE TRIGGER IF NOT EXISTS va_noupd BEFORE UPDATE ON vendor_audit BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS va_nodel BEFORE DELETE ON vendor_audit BEGIN SELECT RAISE(ABORT,'audit log is append-only'); END;
CREATE INDEX IF NOT EXISTS ix_lic_tenant ON licenses(tenant_id);
`;
const EDITIONS={
 basic:{label:'Basic',modules:['pos','inventory','purchases','customers','warranty'],maxBranches:1},
 standard:{label:'Standard',modules:['pos','inventory','purchases','customers','warranty','attendance','accounting','multibranch'],maxBranches:5},
 premium:{label:'Premium',modules:['pos','inventory','purchases','customers','warranty','attendance','accounting','multibranch','customization'],maxBranches:0}};
const RESERVED=new Set(['vendor','platform','api','t','admin','www','static','assets','healthz','readyz','default-vendor']);
const BRAND_KEYS={name:'s40',headline:'s100',tagline:'s120',company:'s150',welcome:'s200',footer:'s150',copyright:'s150',c1:'hex',c2:'hex',c3:'hex',theme:['auto','light','dark'],lang:['en','ur'],radius:['sharp','normal','round'],font:['system','inter','serif','mono','naskh'],anim:['minimal','standard','enhanced','disabled'],density:['compact','normal','comfortable'],currency:'cur',datefmt:['dmy','mdy','ymd'],tz:'s40'};

/* ---------- TOTP (RFC 6238) ---------- */
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc=buf=>{let bits='',o='';for(const b of buf)bits+=b.toString(2).padStart(8,'0');for(let i=0;i<bits.length;i+=5)o+=B32[parseInt(bits.slice(i,i+5).padEnd(5,'0'),2)];return o};
const b32dec=s=>{let bits='';for(const c of s.replace(/=+$/,'').toUpperCase())bits+=B32.indexOf(c).toString(2).padStart(5,'0');const o=[];for(let i=0;i+8<=bits.length;i+=8)o.push(parseInt(bits.slice(i,i+8),2));return Buffer.from(o)};
const hotp=(secret,step)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(step));const h=crypto.createHmac('sha1',b32dec(secret)).update(b).digest(),o=h[19]&15,n=((h[o]&0x7f)<<24)|(h[o+1]<<16)|(h[o+2]<<8)|h[o+3];return String(n%1e6).padStart(6,'0')};
const totp=(secret,t=Date.now())=>hotp(secret,Math.floor(t/30000));
const newSecret=()=>b32enc(crypto.randomBytes(20));

function createPlatform(opts={}){
 const dataDir=opts.dataDir||process.env.DATA_DIR||path.join(__dirname,'..','data');
 fs.mkdirSync(path.join(dataDir,'tenants'),{recursive:true});fs.mkdirSync(path.join(dataDir,'backups'),{recursive:true});
 const vfile=path.join(dataDir,'vendor.db'),vdb=new DatabaseSync(vfile);vdb.exec(VSCHEMA);
 const vq=(s,...a)=>vdb.prepare(s).all(...a),v1=(s,...a)=>vdb.prepare(s).get(...a),vrun=(s,...a)=>vdb.prepare(s).run(...a);
 const uid=()=>crypto.randomUUID(),now=()=>Date.now();
 const bad=(m,s=400)=>{throw new HttpError(s,m)};
 const keyFile=(n)=>path.join(dataDir,n);
 const secret=process.env.VENDOR_JWT_SECRET||(()=>{const f=keyFile('vendor.secret');if(!fs.existsSync(f))fs.writeFileSync(f,crypto.randomBytes(32).toString('hex'),{mode:0o600});return fs.readFileSync(f,'utf8').trim()})();
 // license signing key (Ed25519). The private key never leaves this server and is never given to customers.
 const lk=(()=>{const f=keyFile('license.key');if(!fs.existsSync(f)){const {privateKey}=crypto.generateKeyPairSync('ed25519');fs.writeFileSync(f,privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600})}return crypto.createPrivateKey(fs.readFileSync(f))})(),lpub=crypto.createPublicKey(lk);
 const pepper=crypto.createHash('sha256').update('code:'+secret).digest();
 const codeHash=c=>crypto.createHmac('sha256',pepper).update(String(c||'').toUpperCase().replace(/[^A-Z0-9]/g,'')).digest('hex');
 const sigText=l=>[l.id,l.tenant_id,l.edition,l.expires_at||0,l.max_installs,l.grace_days].join('|');
 const sign=l=>crypto.sign(null,Buffer.from(sigText(l)),lk).toString('base64');
 const sigOk=l=>{try{return crypto.verify(null,Buffer.from(sigText(l)),lpub,Buffer.from(l.sig||'','base64'))}catch(e){return false}};
 /* logging + metrics */
 const logDir=opts.logDir===undefined?process.env.LOG_DIR:opts.logDir,quiet=opts.quiet;
 const M={start:now(),reqs:0,s2:0,s4:0,s5:0,errors:[]};
 const log=(level,msg,f)=>{const line=JSON.stringify({t:new Date().toISOString(),level,msg,...f});if(!quiet)console.log(line);if(logDir){try{fs.mkdirSync(logDir,{recursive:true});fs.appendFileSync(path.join(logDir,'app-'+new Date().toISOString().slice(0,10)+'.log'),line+'\n')}catch(e){}}};
 const track=(code)=>e=>{M.reqs++;if(e.status>=500){M.s5++;M.errors.unshift({at:now(),tenant:code,path:e.path,status:e.status});M.errors.length=Math.min(M.errors.length,50)}else if(e.status>=400)M.s4++;else M.s2++;if(!quiet&&(e.status>=400||e.path.startsWith('/api/')&&e.method!=='GET'))log(e.status>=500?'error':'info','request',{tenant:code,...e})};
 const vaudit=(a,action,detail)=>vrun('INSERT INTO vendor_audit(at,admin,action,detail) VALUES(?,?,?,?)',now(),a?a.username:null,action,detail?JSON.stringify(detail):null);
 /* product settings */
 const pget=(k,d)=>{const r=v1('SELECT v FROM product WHERE k=?',k);return r?JSON.parse(r.v):d},pset=(k,v)=>vrun('INSERT INTO product(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v',k,JSON.stringify(v));
 const brandDefaults=()=>pget('brand_defaults',{});
 /* tenants */
 const insts=new Map();
 const tRow=idOrCode=>v1('SELECT * FROM tenants WHERE id=? OR code=?',idOrCode,idOrCode);
 const featuresOf=t=>{const e=EDITIONS[t.edition]||EDITIONS.standard,o=JSON.parse(t.features||'{}');return{modules:o.modules||e.modules,maxBranches:o.maxBranches!==undefined?o.maxBranches:e.maxBranches,customization:o.customization!==undefined?o.customization:(o.modules||e.modules).includes('customization')}};
 const curLicense=tid=>v1("SELECT * FROM licenses WHERE tenant_id=? AND status<>'revoked' ORDER BY issued_at DESC LIMIT 1",tid)||v1('SELECT * FROM licenses WHERE tenant_id=? ORDER BY issued_at DESC LIMIT 1',tid);
 const MSG={none:'No license is assigned to this business. Contact your software provider.',pending:'This software has not been activated yet. Enter your activation code.',suspended:'Your license is suspended. Contact your software provider.',revoked:'Your license was withdrawn. Contact your software provider.',expired:'Your license has expired. Contact your software provider to renew it.',invalid:'The license record failed its integrity check. Contact your software provider.',tsuspended:'This business account is suspended. Contact your software provider.'};
 // Policy: active and grace (up to grace_days after expiry, with a warning) allow use. Everything else blocks every API call.
 const lstate=(t,cache=true)=>{const l=curLicense(t.id);let st,days=null;
  if(t.status!=='active')st='tsuspended';else if(!l)st='none';else if(!sigOk(l))st='invalid';else if(l.status!=='active')st=l.status;
  else if(!l.expires_at)st='active';else{const d=l.expires_at-now();days=Math.ceil(d/864e5);st=d>=0?'active':(-d<=l.grace_days*864e5?'grace':'expired')}
  const ok=st==='active'||st==='grace';return{status:st,ok,days,expires:l?l.expires_at:null,edition:l?l.edition:t.edition,message:ok?(st==='grace'?'Your license expired. Renew it within '+Math.max(0,Math.ceil((l.expires_at+l.grace_days*864e5-now())/864e5))+' day(s) to avoid interruption.':''):MSG[st]||'License problem'}};
 const open=t=>{let i=insts.get(t.id);if(i)return i;
  const dbFile=path.isAbsolute(t.db_file)?t.db_file:path.join(dataDir,t.db_file);
  i=createApp({dbFile,rateLimit:opts.rateLimit,trustProxy:opts.trustProxy||process.env.TRUST_PROXY,log:track(t.code),brandDefaults,license:()=>({...lstate(tRow(t.id)),latest:(v1("SELECT version FROM releases WHERE channel='stable' ORDER BY at DESC LIMIT 1")||{}).version||VERSION,version:VERSION,business:t.name})});
  const tid=i.admin.tenantId();if(!tid)i.admin.setTenantId(t.id);else if(tid!==t.id){i.admin.close();throw new Error('Database belongs to a different tenant')}
  i.admin.setFeatures(featuresOf(t));insts.set(t.id,i);return i};
 const close=t=>{const i=insts.get(t.id);if(i){i.admin.close();insts.delete(t.id)}};

 /* ---------- backups ---------- */
 const bdir=t=>{const d=path.join(dataDir,'backups',t.code.toLowerCase());fs.mkdirSync(d,{recursive:true});return d};
 const backup=(t,tag='auto')=>{const i=open(t),f=path.join(bdir(t),new Date().toISOString().replace(/[:.]/g,'-')+'-'+tag+'.db');i.admin.backupTo(f);const keep=fs.readdirSync(bdir(t)).filter(x=>x.endsWith('-auto.db')).sort();while(keep.length>(opts.keepBackups||14)){try{fs.unlinkSync(path.join(bdir(t),keep.shift()))}catch(e){}}return path.basename(f)};
 const backups=t=>fs.readdirSync(bdir(t)).filter(x=>x.endsWith('.db')).sort().reverse().map(f=>({file:f,size:fs.statSync(path.join(bdir(t),f)).size}));
 const restore=(t,file)=>{const src=path.join(bdir(t),path.basename(String(file||'')));if(!fs.existsSync(src)||!src.endsWith('.db'))bad('Backup file not found',404);
  const chk=new DatabaseSync(src,{readOnly:true});let ok,tid;try{ok=chk.prepare('PRAGMA integrity_check').get().integrity_check;const r=chk.prepare("SELECT v FROM settings WHERE k='tenant_id'").get();tid=r&&r.v}finally{chk.close()}
  if(ok!=='ok')bad('That backup failed its integrity check and was not restored');if(tid&&tid!==t.id)bad('That backup belongs to a different business and was not restored',409);
  const safety=backup(t,'prerestore');close(t);const dbFile=path.isAbsolute(t.db_file)?t.db_file:path.join(dataDir,t.db_file);
  for(const x of['-wal','-shm'])try{fs.unlinkSync(dbFile+x)}catch(e){}fs.copyFileSync(src,dbFile);open(t);return{restored:path.basename(src),safetyBackup:safety}};
 let timer=null;if(opts.autoBackup!==false){const h=Number(process.env.BACKUP_EVERY_HOURS)||24;timer=setInterval(()=>{for(const t of vq('SELECT * FROM tenants')){try{backup(t)}catch(e){log('error','backup failed',{tenant:t.code,err:String(e.message)})}}},h*36e5);timer.unref()}

 /* ---------- app ---------- */
 const app=express();app.disable('x-powered-by');if(opts.trustProxy||process.env.TRUST_PROXY)app.set('trust proxy',opts.trustProxy||process.env.TRUST_PROXY);
 const bucket=new Map(),limit=(name,max,ms)=>(req,res,next)=>{const k=name+':'+req.ip,t=now();let b=bucket.get(k);if(!b||t>b.r){b={n:0,r:t+ms};bucket.set(k,b)}if(++b.n>max){res.set('Retry-After',String(Math.ceil((b.r-t)/1000)));return res.status(429).json({error:'Too many attempts. Please wait and try again.'})}next()};
 setInterval(()=>{const t=now();for(const[k,b]of bucket)if(t>b.r)bucket.delete(k)},60000).unref();
 app.get('/healthz',(req,res)=>res.json({ok:true,version:VERSION,uptime:Math.round((now()-M.start)/1000)}));
 app.get('/readyz',(req,res)=>{try{v1('SELECT 1');res.json({ok:true})}catch(e){res.status(503).json({ok:false})}});
 const pub=path.join(__dirname,'..','public');
 const send=f=>(req,res)=>{res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'});res.sendFile(path.join(pub,f))};
 app.get('/vendor',send('vendor.html'));
 app.get('/',(req,res,next)=>{const rt=opts.rootTenant||process.env.ROOT_TENANT;if(rt&&tRow(rt))return res.redirect('/t/'+tRow(rt).code+'/');const all=vq('SELECT code FROM tenants');if(all.length===1&&v1('SELECT legacy FROM tenants').legacy)return res.redirect('/t/'+all[0].code+'/');send('activate.html')(req,res)});

 /* public: activation by code */
 app.post('/platform/activate',limit('act',20,15*60*1000),express.json({limit:'4kb'}),(req,res,next)=>{try{const b=req.body||{},l=v1('SELECT * FROM licenses WHERE code_hash=?',codeHash(b.code));
  if(!l){vaudit(null,'activate_failed',{ip:req.ip});return res.status(404).json({error:'Activation code not recognised'})}
  const t=tRow(l.tenant_id);if(l.status==='revoked'||l.status==='suspended'||t.status!=='active')return res.status(403).json({error:MSG[l.status==='pending'?'tsuspended':l.status]||MSG.tsuspended});
  const ih=crypto.createHash('sha256').update(String(b.installId||'').slice(0,100)||'unknown').digest('hex');
  if(!sigOk(l))return res.status(403).json({error:MSG.invalid});
  let ex=v1('SELECT * FROM installs WHERE license_id=? AND install_hash=?',l.id,ih);
  if(ex&&ex.revoked)return res.status(403).json({error:'This device was removed from the license'});
  if(!ex){const n=v1('SELECT COUNT(*) n FROM installs WHERE license_id=? AND revoked=0',l.id).n;if(n>=l.max_installs)return res.status(409).json({error:'Installation limit reached ('+l.max_installs+'). Ask your software provider to raise the limit.'})}
  if(l.status==='pending'){const exp=l.term_months>0?new Date(new Date().setMonth(new Date().getMonth()+l.term_months)).getTime():null,u={...l,expires_at:exp};vrun("UPDATE licenses SET status='active',activated_at=?,expires_at=?,sig=? WHERE id=?",now(),exp,sign(u),l.id);vaudit(null,'license_activated',{tenant:t.code})}
  if(ex)vrun('UPDATE installs SET last_seen=? WHERE id=?',now(),ex.id);else vrun('INSERT INTO installs(id,license_id,install_hash,label,first_seen,last_seen) VALUES(?,?,?,?,?,?)',uid(),l.id,ih,String(b.label||'').slice(0,60),now(),now());
  const st=lstate(tRow(t.id));if(!st.ok)return res.status(403).json({error:st.message});
  res.json({url:'/t/'+t.code+'/',name:open(t).admin.getBrand().name,business:t.name})}catch(e){next(e)}});
 app.get('/platform/version',(req,res)=>res.json({version:VERSION,latest:(v1("SELECT version FROM releases WHERE channel='stable' ORDER BY at DESC LIMIT 1")||{}).version||VERSION}));

 /* tenant gateway: tenant and license are resolved from the URL on the server; the browser never chooses a tenant id */
 app.use('/t/:code',(req,res,next)=>{const t=tRow(String(req.params.code||''));if(!t||!/^[a-z0-9-]+$/i.test(t.code))return res.status(404).type('text').send('Not found');
  const st=lstate(t);if(req.url.startsWith('/api/license-status'))return res.json({status:st.status,ok:st.ok,message:st.message});
  if(!st.ok&&req.url.startsWith('/api/')&&!(req.method==='GET'&&/^\/api\/(brand|status)(\?|$)/.test(req.url)))return res.status(402).json({error:st.message,code:'license',status:st.status});
  try{open(t).app(req,res,next)}catch(e){log('error','tenant open failed',{tenant:t.code,err:String(e.message)});res.status(503).json({error:'This business is temporarily unavailable'})}});

 /* ---------- vendor control plane ---------- */
 const V=express.Router();V.use(express.json({limit:'400kb'}));
 V.use((req,res,next)=>{res.set({'Cache-Control':'no-store','X-Frame-Options':'DENY'});next()});
 const vpv=a=>String(a.pass_hash).slice(-12)+':'+a.tv;
 const vauth=(req,res,next)=>{try{const p=jwt.verify((req.headers.authorization||'').replace(/^Bearer /,''),secret+':vendor');const a=v1('SELECT * FROM vendor_admins WHERE id=? AND active=1',p.sub);if(!a||p.pv!==vpv(a))throw 0;req.vadmin=a;next()}catch(e){res.status(401).json({error:'Please sign in again'})}};
 V.post('/login',limit('vlogin',opts.vendorLoginLimit||10,15*60*1000),(req,res,next)=>{try{const b=req.body||{},a=v1('SELECT * FROM vendor_admins WHERE username=? AND active=1',String(b.username||''));
  const fail=()=>{if(a){const f=a.fails+1;vrun('UPDATE vendor_admins SET fails=?,locked_until=? WHERE id=?',f>=5?0:f,f>=5?now()+15*60000:0,a.id)}vaudit(a,'login_failed',{ip:req.ip});return res.status(401).json({error:'Wrong username, password or code'})};
  if(a&&a.locked_until>now())return res.status(429).json({error:'Account locked for a few minutes after repeated failures'});
  if(!a||!bcrypt.compareSync(String(b.password||''),a.pass_hash))return fail();
  const step=Math.floor(now()/30000),otp=String(b.otp||'').replace(/\s/g,'');let ok=false,used=0;for(const d of[-1,0,1])if(otp===hotp(a.totp_secret,step+d)){ok=true;used=step+d}
  if(!ok||used<=a.last_step)return fail();
  vrun('UPDATE vendor_admins SET fails=0,locked_until=0,last_step=? WHERE id=?',used,a.id);vaudit(a,'login',{ip:req.ip});
  res.json({token:jwt.sign({sub:a.id,pv:vpv(a)},secret+':vendor',{expiresIn:'2h'}),name:a.name||a.username})}catch(e){next(e)}});
 const W=fn=>[vauth,(req,res,next)=>{try{const r=fn(req,res);if(r&&typeof r.then==='function')r.then(x=>res.json(x),next);else res.json(r)}catch(e){next(e)}}];
 V.get('/me',...W(r=>({username:r.vadmin.username,name:r.vadmin.name,version:VERSION,editions:EDITIONS})));
 V.post('/logout-all',...W(r=>{vrun('UPDATE vendor_admins SET tv=tv+1 WHERE id=?',r.vadmin.id);vaudit(r.vadmin,'logout_all');return{ok:true}}));
 V.post('/password',...W(r=>{const b=r.body||{};if(!bcrypt.compareSync(String(b.current||''),r.vadmin.pass_hash))bad('Current password is wrong',401);if(String(b.password||'').length<12)bad('Use at least 12 characters');vrun('UPDATE vendor_admins SET pass_hash=?,tv=tv+1 WHERE id=?',bcrypt.hashSync(String(b.password),12),r.vadmin.id);vaudit(r.vadmin,'password_change');return{ok:true}}));
 const tview=t=>{const st=lstate(t),l=curLicense(t.id),f=featuresOf(t);let c=null;try{c=open(t).admin.counts()}catch(e){}return{id:t.id,code:t.code,name:t.name,type:t.business_type,status:t.status,edition:t.edition,notes:t.notes||'',legacy:!!t.legacy,created:t.created_at,url:'/t/'+t.code+'/',features:f,license:{id:l&&l.id,hint:l&&l.code_hint,state:st.status,ok:st.ok,days:st.days,expires:st.expires,term:l&&l.term_months,grace:l&&l.grace_days,maxInstalls:l&&l.max_installs,installs:l?v1('SELECT COUNT(*) n FROM installs WHERE license_id=? AND revoked=0',l.id).n:0},counts:c}};
 const genCode=()=>{const b=crypto.randomBytes(20);return b32enc(b).slice(0,20).match(/.{4}/g).join('-')};
 const issue=(t,{term,grace,max,edition})=>{const code=genCode(),l={id:uid(),tenant_id:t.id,edition:edition||t.edition,max_installs:max||3,grace_days:grace===undefined?7:grace,expires_at:null};l.sig=sign(l);
  vrun('INSERT INTO licenses(id,tenant_id,code_hash,code_hint,edition,status,issued_at,term_months,expires_at,grace_days,max_installs,sig) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',l.id,t.id,codeHash(code),code.slice(-4),l.edition,'pending',now(),term===undefined?12:term,null,l.grace_days,l.max_installs,l.sig);return{license:l,code}};
 const reLicense=(l,patch)=>{const n={...l,...patch};n.sig=sign(n);vrun('UPDATE licenses SET edition=?,status=?,expires_at=?,grace_days=?,max_installs=?,term_months=?,sig=? WHERE id=?',n.edition,n.status,n.expires_at,n.grace_days,n.max_installs,n.term_months,n.sig,n.id);return n};
 const slug=s=>String(s||'').trim().toLowerCase();
 V.get('/tenants',...W(r=>vq('SELECT * FROM tenants ORDER BY created_at DESC').map(tview)));
 V.post('/tenants',...W(r=>{const b=r.body||{},code=slug(b.code),name=String(b.name||'').trim();
  if(!name)bad('Business name is required');if(!/^[a-z0-9][a-z0-9-]{2,29}$/.test(code))bad('Customer code must be 3 to 30 letters, numbers or hyphens');if(RESERVED.has(code))bad('That code is reserved');if(tRow(code))bad('That customer code is already used',409);
  const ed=EDITIONS[b.edition]?b.edition:'standard',id=uid(),dbf=path.join('tenants',id+'.db');
  vrun('INSERT INTO tenants(id,code,name,business_type,edition,db_file,created_at,features) VALUES(?,?,?,?,?,?,?,?)',id,code,name.slice(0,80),String(b.type||'Mobile shop').slice(0,40),ed,dbf,now(),b.features?JSON.stringify(b.features):null);
  const t=tRow(id);
  try{const i=open(t);i.admin.provision({business:name,software:b.software,branch:b.branch,admin:b.admin,owner:b.owner||null,brand:b.brand||{}})}
  catch(e){close(t);vrun('DELETE FROM tenants WHERE id=?',id);for(const x of['','-wal','-shm','.secret'])try{fs.unlinkSync(path.join(dataDir,dbf)+x)}catch(z){}throw e}
  const lic=issue(t,{term:b.term_months===undefined?12:Number(b.term_months),max:Number(b.max_installs)||3,grace:b.grace_days,edition:ed});vaudit(r.vadmin,'tenant_register',{code,edition:ed});
  return{tenant:tview(tRow(id)),activationCode:lic.code,url:'/t/'+code+'/',note:'The activation code is shown only now. Give it to the customer together with the URL and the Super Admin sign-in details; the Super Admin must change the password at first sign-in.'}}));
 V.get('/tenants/:id',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);const l=curLicense(t.id);return{...tview(t),installs:l?vq('SELECT id,label,first_seen,last_seen,revoked FROM installs WHERE license_id=?',l.id):[],licenses:vq('SELECT id,code_hint,edition,status,issued_at,activated_at,expires_at,term_months FROM licenses WHERE tenant_id=? ORDER BY issued_at DESC',t.id)}}));
 V.put('/tenants/:id',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);const b=r.body||{};const ed=b.edition===undefined?t.edition:(EDITIONS[b.edition]?b.edition:bad('Unknown edition'));
  vrun('UPDATE tenants SET name=?,business_type=?,edition=?,notes=?,features=? WHERE id=?',String(b.name!==undefined?b.name:t.name).trim().slice(0,80)||t.name,String(b.type!==undefined?b.type:t.business_type||'').slice(0,40),ed,String(b.notes!==undefined?b.notes:t.notes||'').slice(0,500),b.features!==undefined?JSON.stringify(b.features):t.features,t.id);
  const n=tRow(t.id),l=curLicense(t.id);if(l&&ed!==l.edition)reLicense(l,{edition:ed});open(n).admin.setFeatures(featuresOf(n));vaudit(r.vadmin,'tenant_edit',{code:t.code,edition:ed});return tview(n)}));
 for(const [act,st] of [['suspend','suspended'],['activate','active']])V.post('/tenants/:id/'+act,...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);vrun('UPDATE tenants SET status=? WHERE id=?',st,t.id);vaudit(r.vadmin,'tenant_'+act,{code:t.code});return tview(tRow(t.id))}));
 /* licenses */
 const lget=r=>{const l=v1('SELECT * FROM licenses WHERE id=?',r.params.lid);if(!l)bad('License not found',404);return l};
 V.post('/licenses/:lid/suspend',...W(r=>{const l=lget(r);reLicense(l,{status:'suspended'});vaudit(r.vadmin,'license_suspend',{lic:l.id});return{ok:true}}));
 V.post('/licenses/:lid/revoke',...W(r=>{const l=lget(r);reLicense(l,{status:'revoked'});vaudit(r.vadmin,'license_revoke',{lic:l.id});return{ok:true}}));
 V.post('/licenses/:lid/activate',...W(r=>{const l=lget(r);if(l.status==='revoked')bad('A revoked license cannot be reactivated. Issue a new one.');const exp=l.expires_at||(l.term_months>0?new Date(new Date().setMonth(new Date().getMonth()+l.term_months)).getTime():null);reLicense(l,{status:'active',expires_at:exp});vrun('UPDATE licenses SET activated_at=COALESCE(activated_at,?) WHERE id=?',now(),l.id);vaudit(r.vadmin,'license_activate',{lic:l.id});return{ok:true}}));
 V.post('/licenses/:lid/renew',...W(r=>{const l=lget(r),m=Math.min(Math.max(Number((r.body||{}).months)||12,1),120);if(l.status==='revoked')bad('A revoked license cannot be renewed');const base=Math.max(l.expires_at||0,now()),e=new Date(base);e.setMonth(e.getMonth()+m);reLicense(l,{status:'active',expires_at:e.getTime()});vrun('UPDATE licenses SET activated_at=COALESCE(activated_at,?) WHERE id=?',now(),l.id);vaudit(r.vadmin,'license_renew',{lic:l.id,months:m});return{ok:true,expires:e.getTime()}}));
 V.put('/licenses/:lid',...W(r=>{const l=lget(r),b=r.body||{};const mi=b.maxInstalls===undefined?l.max_installs:Math.min(Math.max(Number(b.maxInstalls)||1,1),500),g=b.grace===undefined?l.grace_days:Math.min(Math.max(Number(b.grace)||0,0),90);reLicense(l,{max_installs:mi,grace_days:g});vaudit(r.vadmin,'license_limits',{lic:l.id,mi,g});return{ok:true}}));
 V.post('/tenants/:id/licenses',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);const b=r.body||{};vrun("UPDATE licenses SET status='revoked' WHERE tenant_id=? AND status IN ('pending','active','suspended')",t.id);const lic=issue(t,{term:Number(b.term_months)||12,max:Number(b.max_installs)||3,grace:b.grace_days,edition:t.edition});vaudit(r.vadmin,'license_issue',{code:t.code});return{activationCode:lic.code,note:'Shown only once. Previous licenses of this customer were revoked.'}}));
 V.post('/installs/:iid/revoke',...W(r=>{vrun('UPDATE installs SET revoked=1 WHERE id=?',r.params.iid);vaudit(r.vadmin,'install_revoke',{id:r.params.iid});return{ok:true}}));
 /* branding of a customer, and product defaults */
 V.get('/tenants/:id/brand',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);return open(t).admin.getBrand()}));
 V.put('/tenants/:id/brand',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);const i=open(t),cur=i.admin.getBrand(),b={...cur,...(r.body||{})};const n=i.admin.setBrand(b);vaudit(r.vadmin,'tenant_brand',{code:t.code});return{brand:n}}));
 V.get('/product/brand-defaults',...W(()=>brandDefaults()));
 V.put('/product/brand-defaults',...W(r=>{const b=r.body||{},o={};for(const[k,t]of Object.entries(BRAND_KEYS)){if(b[k]===undefined)continue;const v=b[k];
   if(t==='hex'){if(!/^#[0-9a-fA-F]{6}$/.test(v))bad(k+' must look like #0d9488')}else if(t==='cur'){if(!/^[A-Za-z$₨€£]{1,5}$/.test(v))bad('Bad currency')}else if(Array.isArray(t)){if(!t.includes(v))bad('Unknown '+k)}else if(typeof v!=='string'||v.length>Number(t.slice(1)))bad(k+' is too long');o[k]=v}
  if(b.bullets!==undefined){if(!Array.isArray(b.bullets))bad('Bullets must be a list');o.bullets=b.bullets.slice(0,5).map(x=>String(x).slice(0,100))}pset('brand_defaults',o);vaudit(r.vadmin,'brand_defaults');return o}));
 /* releases, product settings */
 V.get('/releases',...W(()=>vq('SELECT * FROM releases ORDER BY at DESC LIMIT 50')));
 V.post('/releases',...W(r=>{const b=r.body||{};if(!/^\d+\.\d+\.\d+$/.test(String(b.version||'')))bad('Version must look like 1.4.0');const id=uid();vrun('INSERT INTO releases(id,version,channel,notes,at,forced) VALUES(?,?,?,?,?,?)',id,b.version,b.channel==='beta'?'beta':'stable',String(b.notes||'').slice(0,1000),now(),b.forced?1:0);vaudit(r.vadmin,'release',{version:b.version});return{id}}));
 V.get('/product/settings',...W(()=>pget('settings',{supportEmail:'',maintenance:false})));
 V.put('/product/settings',...W(r=>{const b=r.body||{};const o={supportEmail:String(b.supportEmail||'').slice(0,120),maintenance:!!b.maintenance};pset('settings',o);vaudit(r.vadmin,'product_settings');return o}));
 /* support access: the customer's Super Admin must approve; diagnostics are read-only and limited */
 V.post('/tenants/:id/support-request',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);const reason=String((r.body||{}).reason||'').trim();if(reason.length<5)bad('Explain why support access is needed');const ref=open(t).admin.requestSupport(reason,r.vadmin.name||r.vadmin.username);vrun('INSERT INTO support_requests(id,tenant_id,reason,by,at,tenant_ref) VALUES(?,?,?,?,?,?)',uid(),t.id,reason.slice(0,300),r.vadmin.username,now(),ref);vaudit(r.vadmin,'support_request',{code:t.code});return{ok:true}}));
 V.get('/support',...W(()=>vq('SELECT s.*,t.code,t.name tname FROM support_requests s JOIN tenants t ON t.id=s.tenant_id ORDER BY at DESC LIMIT 100').map(s=>{let st='unknown';try{const g=open(tRow(s.tenant_id)).db.prepare('SELECT status,expires_at FROM support_grants WHERE id=?').get(s.tenant_ref);if(g)st=g.status==='approved'&&g.expires_at<now()?'expired':g.status}catch(e){}return{id:s.id,tenant:s.tname,code:s.code,reason:s.reason,by:s.by,at:s.at,status:st}})));
 V.get('/tenants/:id/diagnostics',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);const i=open(t);if(!i.admin.grantActive()){vaudit(r.vadmin,'diagnostics_denied',{code:t.code});bad('The customer has not approved support access (or it expired)',403)}
  vaudit(r.vadmin,'diagnostics_read',{code:t.code});return{counts:i.admin.counts(),integrity:i.admin.integrity(),recentActivity:i.admin.auditTail(50).map(a=>({at:a.at,action:a.action})),license:lstate(t)}}));
 /* backups and recovery */
 V.post('/tenants/:id/backup',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);const f=backup(t,'manual');vaudit(r.vadmin,'backup',{code:t.code,f});return{file:f}}));
 V.get('/tenants/:id/backups',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);return backups(t)}));
 V.post('/tenants/:id/restore',...W(r=>{const t=tRow(r.params.id);if(!t)bad('Customer not found',404);const b=r.body||{};if(slug(b.confirm)!==t.code.toLowerCase())bad('Type the customer code to confirm the restore');const x=restore(t,b.file);vaudit(r.vadmin,'restore',{code:t.code,...x});return x}));
 /* monitoring and audit */
 V.get('/monitor',...W(()=>{const ts=vq('SELECT * FROM tenants'),by={};let exp=[];for(const t of ts){const s=lstate(t);by[s.status]=(by[s.status]||0)+1;if(s.ok&&s.days!==null&&s.days<=30)exp.push({code:t.code,name:t.name,days:s.days})}
  return{version:VERSION,uptime:Math.round((now()-M.start)/1000),requests:M.reqs,ok:M.s2,clientErrors:M.s4,serverErrors:M.s5,recentErrors:M.errors.slice(0,10),tenants:{total:ts.length,byLicense:by},expiring:exp,tenantsDetail:ts.map(t=>{let sz=0,lb=0;try{sz=fs.statSync(path.isAbsolute(t.db_file)?t.db_file:path.join(dataDir,t.db_file)).size;lb=open(t).admin.counts().lastBackup}catch(e){}return{code:t.code,dbBytes:sz,lastBackup:lb}})}}));
 V.get('/audit',...W(r=>vq('SELECT * FROM vendor_audit ORDER BY id DESC LIMIT ?',Math.min(Number(r.query.limit)||200,500))));
 app.use('/vendor/api',V,(req,res)=>res.status(404).json({error:'Not found'}));
 app.use((e,req,res,next)=>{if(e instanceof HttpError)return res.status(e.status).json({error:e.message});if(e&&e.type==='entity.parse.failed')return res.status(400).json({error:'Bad JSON'});log('error','unhandled',{path:req.path,err:String(e&&e.message)});res.status(500).json({error:'Server error'})});

 /* one-time adoption of a pre-platform single-business database so no existing records are lost */
 const legacy=opts.legacyDb||path.join(dataDir,'mobipos.db');
 if(!v1('SELECT COUNT(*) n FROM tenants').n&&fs.existsSync(legacy)){const id=uid();vrun('INSERT INTO tenants(id,code,name,business_type,edition,db_file,legacy,created_at) VALUES(?,?,?,?,?,?,1,?)',id,'default','My business','Mobile shop','premium',legacy,now());const t=tRow(id);open(t);
  const l={id:uid(),tenant_id:id,edition:'premium',max_installs:50,grace_days:7,expires_at:null};l.sig=sign(l);vrun("INSERT INTO licenses(id,tenant_id,code_hash,code_hint,edition,status,issued_at,activated_at,term_months,expires_at,grace_days,max_installs,sig) VALUES(?,?,?,?,'premium','active',?,?,0,NULL,7,50,?)",l.id,id,codeHash(crypto.randomBytes(8)),'----',now(),now(),l.sig);log('info','existing database adopted as tenant "default"',{});}
 const closeAll=()=>{if(timer)clearInterval(timer);for(const i of insts.values())i.admin.close();insts.clear();try{vdb.close()}catch(e){}};
 return{app,vdb,close:closeAll,lstate,tRow,backup,open,VERSION,EDITIONS};
}
module.exports={createPlatform,totp,newSecret,VSCHEMA,EDITIONS};
