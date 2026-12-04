'use strict';
/* Inventory: one record per physical device, completeness tracking, bulk entry, server-side paging/search,
   missing-stock and soft-delete workflows with accounting reversals, per-device history and audit. */
const NEW_COLS=[['variant','TEXT'],['ram','TEXT'],['color','TEXT'],['serial','TEXT'],['notes','TEXT'],
 ['sstate',"TEXT NOT NULL DEFAULT 'ok'"],['sinfo','TEXT'],['inc','INTEGER NOT NULL DEFAULT 0'],['miss','TEXT'],
 ['jposted','INTEGER NOT NULL DEFAULT 1'],['pay_src','INTEGER'],['rev','INTEGER NOT NULL DEFAULT 0'],['hold','INTEGER NOT NULL DEFAULT 0'],
 ['ret_count','INTEGER NOT NULL DEFAULT 0'],['created_by','TEXT']];

function migrate(db,addCol){
 for(const [c,t] of NEW_COLS)addCol('devices',c,t);
 addCol('device_hist','uname','TEXT');
 /* old databases forbid cost=0/price=0, which an incomplete record needs. SQLite cannot drop a CHECK, so rebuild the table once. */
 const def=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='devices'").get();
 if(def&&/CHECK\(cost>0\)/.test(def.sql)){
  const idx=db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name='devices' AND sql IS NOT NULL").all().map(r=>r.sql);
  const sql=def.sql.replace('CHECK(cost>0)','CHECK(cost>=0)').replace('CHECK(price>0)','CHECK(price>=0)').replace(/CREATE TABLE\s+("?devices"?)/i,'CREATE TABLE devices__new');
  db.exec('PRAGMA foreign_keys=OFF');
  try{db.exec('BEGIN');try{db.exec(sql);db.exec('INSERT INTO devices__new SELECT * FROM devices');db.exec('DROP TABLE devices');db.exec('ALTER TABLE devices__new RENAME TO devices');for(const s of idx)db.exec(s);
   const bad=db.prepare('PRAGMA foreign_key_check').all();if(bad.length)throw new Error('foreign key check failed after devices rebuild');db.exec('COMMIT')}catch(e){try{db.exec('ROLLBACK')}catch(x){}throw e}}
  finally{db.exec('PRAGMA foreign_keys=ON')}
 }
 db.exec("CREATE UNIQUE INDEX IF NOT EXISTS ux_dev_serial ON devices(serial) WHERE serial IS NOT NULL");
 db.exec("CREATE INDEX IF NOT EXISTS ix_dev_state ON devices(sstate,status,inc)");
 db.exec("CREATE INDEX IF NOT EXISTS ix_dev_model ON devices(brand,model)");
}

const REQ_ALL=['brand','model','variant','ram','storage','color','imei','serial','cost','price','supplier'];
const REQ_DEF=['brand','model','storage','imei','cost','price','supplier'];
const LABEL={brand:'Brand',model:'Model',variant:'Variant',ram:'RAM',storage:'Storage',color:'Colour',imei:'IMEI 1',serial:'Serial number',cost:'Purchase price',price:'Selling price',supplier:'Supplier'};

function install({app,auth,can,m,q,one,run,txn,bad,int,uid,audit,top,has,scopeOf,needScope,post,hist,getSet,setSet}){
 const reqList=()=>{try{const a=JSON.parse(getSet('inv_required')||'null');if(Array.isArray(a))return REQ_ALL.filter(k=>a.includes(k)||k==='model'||k==='imei')}catch(e){}return REQ_DEF};
 const missingOf=(d,rq)=>rq.filter(k=>(k==='cost'||k==='price')?!(Number(d[k])>0):!String(d[k]==null?'':d[k]).trim());
 const refresh=id=>{const d=one('SELECT * FROM devices WHERE id=?',id);if(!d)return;const ms=missingOf(d,reqList());run('UPDATE devices SET inc=?,miss=? WHERE id=?',ms.length?1:0,ms.length?JSON.stringify(ms):null,id)};
 const src=d=>{if(d.pay_src)return d.pay_src;const j=one("SELECT id FROM journal WHERE note=? AND branch_id=? ORDER BY at LIMIT 1",'Purchase '+d.model+' '+d.imei,d.branch_id);const cr=j?one('SELECT account FROM journal_lines WHERE journal_id=? AND cr>0 LIMIT 1',j.id):null;return cr?cr.account:1000};
 const sinfo=d=>{try{return d.sinfo?JSON.parse(d.sinfo):null}catch(e){return null}};
 const T=(v,n,max)=>{const s=String(v==null?'':v).trim();if(s.length>max)bad(n+' is too long (max '+max+' characters)');return s};

 /* validate + normalise the editable fields; `cur` is the existing row for edits */
 function fields(b,cur,strict){
  const g=(k,d)=>b[k]!==undefined?b[k]:d,o={};
  o.brand=T(g('brand',cur&&cur.brand),'Brand',60);o.model=T(g('model',cur&&cur.model),'Model',80);if(!o.model)bad('Model is required');
  o.variant=T(g('variant',cur&&cur.variant),'Variant',60);o.ram=T(g('ram',cur&&cur.ram),'RAM',20);o.storage=T(g('storage',cur&&cur.storage),'Storage',30);o.color=T(g('color',cur&&cur.color),'Colour',40);
  o.supplier=T(g('supplier',cur&&cur.supplier),'Supplier',80);o.notes=T(g('notes',cur&&cur.notes),'Notes',500);
  const imei=String(g('imei',cur&&cur.imei)||'').trim(),imei2=String(g('imei2',cur&&cur.imei2)||'').trim()||null;
  if(!/^\d{15}$/.test(imei))bad('IMEI 1 must be exactly 15 digits');if(imei2&&!/^\d{15}$/.test(imei2))bad('IMEI 2 must be exactly 15 digits');if(imei2===imei)bad('IMEI 1 and IMEI 2 must differ');
  o.imei=imei;o.imei2=imei2;
  let sn=String(g('serial',cur&&cur.serial)||'').trim().toUpperCase();if(sn&&!/^[A-Z0-9][A-Z0-9._\/-]{2,39}$/.test(sn))bad('Serial number may use letters, digits and . _ / - (3 to 40 characters)');o.serial=sn||null;
  const min=strict?1:0;o.cost=int(g('cost',cur?cur.cost:0)||0,'Cost',min);o.price=int(g('price',cur?cur.price:0)||0,'Retail price',min);o.wprice=int(g('wprice',cur?cur.wprice:0)||0,'Wholesale price');o.wm=int(g('wm',cur?cur.wm:0)||0,'Warranty months');
  if(o.wm>120)bad('Warranty months must be 120 or less');
  o.wt=g('wt',cur&&cur.wt)||'Shop';if(!['Shop','Manufacturer','Supplier'].includes(o.wt))bad('Bad warranty type');o.cond=g('cond',cur&&cur.cond)||'New';if(!['New','Used','Refurbished'].includes(o.cond))bad('Bad condition');
  return o;
 }
 function dupCheck(o,selfId){
  for(const i of [o.imei,o.imei2].filter(Boolean)){const x=one('SELECT id,sstate FROM devices WHERE (imei=? OR imei2=?)'+(selfId?' AND id!=?':''),...(selfId?[i,i,selfId]:[i,i]));if(x)bad('IMEI '+i+' already exists in your stock'+(x.sstate==='deleted'?' (as a deleted record: restore it instead)':x.sstate==='missing'?' (marked missing)':''),409)}
  if(o.serial){const x=one('SELECT id FROM devices WHERE serial=?'+(selfId?' AND id!=?':''),...(selfId?[o.serial,selfId]:[o.serial]));if(x)bad('Serial number '+o.serial+' already exists in your stock',409)}
 }
 const bookPurchase=(d,u,at)=>{post('Purchase '+d.model+' '+d.imei,[[1100,d.cost,0],[d.pay_src,0,d.cost]],d.branch_id,u.id,at)};

 function create(u,b,opts){
  opts=opts||{};const br=String(b.branch||u.branch_id);needScope(u,br);if(!one('SELECT 1 FROM branches WHERE id=? AND active=1',br))bad('Unknown or inactive branch');
  const inc=b.incomplete===true;const o=fields(b,null,!inc);
  if(!inc&&!o.model)bad('Model is required');
  dupCheck(o);const now=Date.now();let bought=now;if(b.bought!==undefined&&b.bought!==null&&b.bought!==''){bought=/^\d{4}-\d{2}-\d{2}$/.test(String(b.bought))?Date.parse(b.bought+'T12:00:00'):Number(b.bought);if(!Number.isFinite(bought)||bought>now+864e5||bought<946684800000)bad('Purchase date is not valid')}
  const id=uid(),ps=b.paid==='payable'?2000:1000;
  run('INSERT INTO devices(id,brand,model,storage,imei,imei2,cost,price,wprice,cond,wm,wt,supplier,branch_id,bought_at,variant,ram,color,serial,notes,jposted,pay_src,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
   id,o.brand,o.model,o.storage,o.imei,o.imei2,o.cost,o.price,o.wprice,o.cond,o.wm,o.wt,o.supplier,br,bought,o.variant,o.ram,o.color,o.serial,o.notes,o.cost>0?1:0,ps,u.id);
  hist(id,'Purchased'+(opts.bulk?' (bulk entry)':''),u);const d=one('SELECT * FROM devices WHERE id=?',id);if(d.cost>0)bookPurchase(d,u,bought<=now?bought:now);
  refresh(id);const f=one('SELECT inc,miss FROM devices WHERE id=?',id);audit(u,'purchase',{imei:o.imei,cost:o.cost});audit(u,'inventory_create',{id,imei:o.imei,incomplete:!!f.inc});
  return{id,incomplete:!!f.inc,missing:f.miss?JSON.parse(f.miss):[]};
 }

 const view=(d,u,vc)=>({id:d.id,brand:d.brand||'',model:d.model,variant:d.variant||'',ram:d.ram||'',storage:d.storage||'',color:d.color||'',imei:d.imei,imei2:d.imei2||'',serial:d.serial||'',
  ...(vc?{cost:d.cost}:{}),price:d.price,wprice:d.wprice,supplier:d.supplier||'',bought:d.bought_at,wm:d.wm,wt:d.wt,cond:d.cond,branch:d.branch_id,notes:d.notes||'',
  status:d.status,sstate:d.sstate,hold:!!d.hold,returned:(d.ret_count||0)>0,retCount:d.ret_count||0,incomplete:!!d.inc,missing:d.miss?JSON.parse(d.miss):[],info:sinfo(d),booked:!!d.jposted});

 function where(u,p){
  const w=[],a=[],sc=scopeOf(u);
  if(sc){if(!sc.length)w.push('0');else{w.push('branch_id IN ('+sc.map(()=>'?').join(',')+')');a.push(...sc)}}
  const view=String(p.view||'all');
  const V={all:"sstate!='deleted'",available:"sstate='ok' AND status='in_stock' AND hold=0",sold:"status='sold'",incomplete:"inc=1 AND sstate!='deleted'",complete:"inc=0 AND sstate!='deleted'",missing:"sstate='missing'",returned:"ret_count>0 AND sstate!='deleted'",hold:"hold=1 AND sstate='ok'",deleted:"sstate='deleted'"};
  if(!V[view])bad('Unknown filter');w.push(V[view]);
  if(p.branch){w.push('branch_id=?');a.push(String(p.branch))}
  if(p.brand){w.push('brand=? COLLATE NOCASE');a.push(String(p.brand))}
  if(p.model){w.push('model=? COLLATE NOCASE');a.push(String(p.model))}
  const s=String(p.q||'').trim().slice(0,60);
  if(s){const like='%'+s.replace(/[\\%_]/g,'\\$&')+'%';w.push("(imei LIKE ? ESCAPE '\\' OR imei2 LIKE ? ESCAPE '\\' OR serial LIKE ? ESCAPE '\\' OR brand LIKE ? ESCAPE '\\' OR model LIKE ? ESCAPE '\\' OR variant LIKE ? ESCAPE '\\' OR color LIKE ? ESCAPE '\\' OR (brand||' '||model) LIKE ? ESCAPE '\\')");a.push(like,like,like,like,like,like,like,like)}
  return{sql:w.length?' WHERE '+w.join(' AND '):'',a};
 }
 const readAuth=(fn)=>[auth,(req,res,next)=>{try{const u=req.user;if(!['inventory','sell','purchase','edit_product'].some(k=>has(u,k)))bad('Your role is not allowed to do this',403);res.json(fn(req,u))}catch(e){next(e)}}];

 app.get('/api/inventory',...readAuth((req,u)=>{
  const p=req.query,size=Math.min(Math.max(parseInt(p.size,10)||50,5),200),vc=has(u,'view_costs'),W=where(u,p);
  const total=one('SELECT COUNT(*) n FROM devices'+W.sql,...W.a).n,pages=Math.max(1,Math.ceil(total/size)),page=Math.min(Math.max(parseInt(p.page,10)||1,1),pages);
  const SORT={new:'bought_at DESC,rowid DESC',old:'bought_at ASC,rowid ASC',model:'brand,model,variant,imei',price:'price DESC',imei:'imei'};
  const rows=q('SELECT * FROM devices'+W.sql+' ORDER BY '+(SORT[p.sort]||SORT.new)+' LIMIT ? OFFSET ?',...W.a,size,(page-1)*size);
  const base=where(u,{view:'all',branch:p.branch}),cnt=v=>{const w=where(u,{view:v,branch:p.branch});return one('SELECT COUNT(*) n FROM devices'+w.sql,...w.a).n};
  return{items:rows.map(d=>view(d,u,vc)),total,page,size,pages,counts:Object.fromEntries(['all','available','sold','incomplete','complete','missing','returned','hold','deleted'].map(v=>[v,cnt(v)]))}}));

 app.get('/api/inventory/summary',...readAuth((req,u)=>{
  const p=req.query,vc=has(u,'view_costs'),sc=scopeOf(u),size=Math.min(Math.max(parseInt(p.size,10)||50,5),200);const w=[],a=[];
  if(sc){if(!sc.length)w.push('0');else{w.push('branch_id IN ('+sc.map(()=>'?').join(',')+')');a.push(...sc)}}
  if(p.branch){w.push('branch_id=?');a.push(String(p.branch))}
  w.push("sstate!='deleted'");const s=String(p.q||'').trim().slice(0,60);if(s){w.push("(brand||' '||model||' '||variant) LIKE ? ESCAPE '\\'");a.push('%'+s.replace(/[\\%_]/g,'\\$&')+'%')}
  const WS=' WHERE '+w.join(' AND ');
  const groups=q("SELECT brand,model,variant,ram,storage,COUNT(*) total,SUM(CASE WHEN status='in_stock' AND sstate='ok' AND hold=0 THEN 1 ELSE 0 END) available,SUM(CASE WHEN status='sold' THEN 1 ELSE 0 END) sold,SUM(CASE WHEN sstate='missing' THEN 1 ELSE 0 END) missing,SUM(CASE WHEN inc=1 THEN 1 ELSE 0 END) incomplete,SUM(CASE WHEN status='in_stock' AND sstate='ok' THEN cost ELSE 0 END) value FROM devices"+WS+' GROUP BY brand,model,variant,ram,storage ORDER BY brand,model,variant,ram,storage',...a);
  const page=Math.max(parseInt(p.page,10)||1,1),pages=Math.max(1,Math.ceil(groups.length/size)),pg=Math.min(page,pages);
  const t=one("SELECT COUNT(*) total,SUM(CASE WHEN status='in_stock' AND sstate='ok' THEN 1 ELSE 0 END) physical,SUM(CASE WHEN status='in_stock' AND sstate='ok' AND hold=0 THEN 1 ELSE 0 END) available,SUM(CASE WHEN status='sold' THEN 1 ELSE 0 END) sold,SUM(CASE WHEN sstate='missing' THEN 1 ELSE 0 END) missing,SUM(CASE WHEN inc=1 THEN 1 ELSE 0 END) incomplete,SUM(CASE WHEN status='in_stock' AND sstate='ok' THEN cost ELSE 0 END) value FROM devices"+WS,...a);
  const byBranch=q("SELECT branch_id b,COUNT(*) n FROM devices"+WS+" AND status='in_stock' AND sstate='ok' GROUP BY branch_id",...a);
  const strip=g=>({brand:g.brand||'',model:g.model,variant:g.variant||'',ram:g.ram||'',storage:g.storage||'',total:g.total,available:g.available,sold:g.sold,missing:g.missing,incomplete:g.incomplete,...(vc?{value:g.value}:{})});
  return{groups:groups.slice((pg-1)*size,pg*size).map(strip),models:groups.length,page:pg,pages,size,totals:{physical:t.physical||0,available:t.available||0,sold:t.sold||0,missing:t.missing||0,incomplete:t.incomplete||0,records:t.total||0,...(vc?{value:t.value||0}:{})},byBranch:Object.fromEntries(byBranch.map(r=>[r.b,r.n]))}}));

 app.get('/api/inventory/settings',auth,(req,res,next)=>{try{res.json({required:reqList(),all:REQ_ALL.map(k=>({key:k,label:LABEL[k],locked:k==='model'||k==='imei'})),canEdit:!!top(req.user)})}catch(e){next(e)}});
 app.put('/api/inventory/settings',...m('*',req=>{const u=req.user;if(!top(u))bad('Only the business administrator can change inventory rules',403);const r=(req.body||{}).required;if(!Array.isArray(r)||r.some(k=>!REQ_ALL.includes(k)))bad('Invalid required-field list');
  const before=reqList(),nl=REQ_ALL.filter(k=>r.includes(k)||k==='model'||k==='imei');setSet('inv_required',JSON.stringify(nl));
  for(const d of q('SELECT id FROM devices'))refresh(d.id);audit(u,'inventory_rules',{before,after:nl});return{required:nl}}));

 app.get('/api/inventory/:id',...readAuth((req,u)=>{const d=one('SELECT * FROM devices WHERE id=?',req.params.id);if(!d)bad('Device not found',404);needScope(u,d.branch_id);
  const h=q('SELECT at,ev,uname FROM device_hist WHERE device_id=? ORDER BY id',d.id),sale=one('SELECT s.id,s.no,s.at,s.cust,si.price,si.ret FROM sale_items si JOIN sales s ON s.id=si.sale_id WHERE si.device_id=? ORDER BY si.id DESC LIMIT 1',d.id);
  return{device:view(d,u,has(u,'view_costs')),history:h.map(x=>({at:x.at,ev:x.ev,by:x.uname||''})),lastSale:sale?{id:sale.id,no:sale.no,at:sale.at,customer:sale.cust,price:sale.price,returned:!!sale.ret}:null,linked:!!sale}}));

 /* ---- bulk entry: common details + one row per physical unit ---- */
 const bulkFn=req=>{const u=req.user,b=req.body||{},units=Array.isArray(b.units)?b.units:[];
  if(!units.length)bad('Add at least one device');if(units.length>500)bad('Add at most 500 devices at a time');
  const common=b.common&&typeof b.common==='object'?b.common:{},errs=[],seenI=new Set(),seenS=new Set(),ok=[];
  /* validate every row first so a typo in row 37 never leaves rows 1-36 half saved (unless partial entry was asked for) */
  units.forEach((x,i)=>{try{const row={...common,...x,branch:x.branch||common.branch,incomplete:b.allowIncomplete===true};const o=fields(row,null,!row.incomplete);
   for(const k of [o.imei,o.imei2].filter(Boolean)){if(seenI.has(k))bad('IMEI '+k+' appears twice in this list',409);seenI.add(k)}if(o.serial){if(seenS.has(o.serial))bad('Serial '+o.serial+' appears twice in this list',409);seenS.add(o.serial)}
   dupCheck(o);ok.push(row)}catch(e){errs.push({row:i+1,imei:String(x&&x.imei||''),error:e.message})}});
  if(errs.length&&!b.partial){throw Object.assign(new Error(errs.length+' of '+units.length+' rows have problems. Nothing was saved.'),{bulk:errs})}
  const made=ok.map(r=>create(u,r,{bulk:true}));audit(u,'inventory_bulk',{saved:made.length,rejected:errs.length});return{saved:made.length,rejected:errs,ids:made.map(x=>x.id),incomplete:made.filter(x=>x.incomplete).length}};
 app.post('/api/inventory/bulk',auth,can('purchase'),(req,res,next)=>{try{res.json(txn(()=>bulkFn(req))())}catch(e){if(e&&e.bulk)return res.status(400).json({error:e.message,rows:e.bulk});next(e)}});

 

 /* ---- edit ---- */
 app.put('/api/inventory/:id',...m('edit_product',req=>{const u=req.user,b=req.body||{},d=one('SELECT * FROM devices WHERE id=?',req.params.id);if(!d)bad('Device not found',404);needScope(u,d.branch_id);
  if(d.sstate==='deleted')bad('Restore this record before editing it',409);
  if(d.status==='sold'){ /* sold devices keep their identity and prices for the books; only notes may change */
   const extra=Object.keys(b).filter(k=>!['notes','color','serial'].includes(k));if(extra.length)bad('This device has been sold: only notes, colour and a missing serial number can be changed',409);
   if(b.serial!==undefined&&d.serial&&String(b.serial).trim().toUpperCase()!==d.serial)bad('The serial number of a sold device cannot be changed',409)}
  const o=fields(b,d,false);dupCheck(o,d.id);
  if(d.status==='in_stock'&&d.cost!==o.cost){if(d.jposted&&o.cost===0)bad('The purchase price is already in the accounts and cannot be cleared',409)}
  const brn=b.branch!==undefined?String(b.branch):d.branch_id;if(brn!==d.branch_id){bad('Use Transfer to move a device to another branch',409)}
  const before={imei:d.imei,serial:d.serial,cost:d.cost,price:d.price,model:d.model,brand:d.brand};
  run('UPDATE devices SET brand=?,model=?,variant=?,ram=?,storage=?,color=?,imei=?,imei2=?,serial=?,cost=?,price=?,wprice=?,wm=?,wt=?,cond=?,supplier=?,notes=? WHERE id=?',
   o.brand,o.model,o.variant,o.ram,o.storage,o.color,o.imei,o.imei2,o.serial,d.status==='sold'?d.cost:o.cost,d.status==='sold'?d.price:o.price,d.status==='sold'?d.wprice:o.wprice,d.status==='sold'?d.wm:o.wm,d.status==='sold'?d.wt:o.wt,d.status==='sold'?d.cond:o.cond,d.status==='sold'?d.supplier:o.supplier,o.notes,d.id);
  const n=one('SELECT * FROM devices WHERE id=?',d.id);
  if(d.status==='in_stock'&&n.sstate==='ok'&&n.cost!==d.cost){const ps=src(d);
   if(!d.jposted){run('UPDATE devices SET jposted=1,pay_src=? WHERE id=?',ps,d.id);bookPurchase({...n,pay_src:ps},u)}
   else{const diff=n.cost-d.cost;post('Purchase price correction '+n.model+' '+n.imei,diff>0?[[1100,diff,0],[ps,0,diff]]:[[ps,0,-diff],[1100,0,-diff]],n.branch_id,u.id)}}
  hist(d.id,'Edited',u);refresh(d.id);const f=one('SELECT inc,miss FROM devices WHERE id=?',d.id);
  audit(u,'inventory_edit',{id:d.id,before,after:{imei:o.imei,serial:o.serial,cost:n.cost,price:n.price,model:o.model,brand:o.brand}});return{ok:true,incomplete:!!f.inc,missing:f.miss?JSON.parse(f.miss):[]}}));

 /* ---- mark complete (re-checks the rules and books the purchase if it was waiting for a price) ---- */
 app.post('/api/inventory/:id/complete',...m('edit_product',req=>{const u=req.user,d=one('SELECT * FROM devices WHERE id=?',req.params.id);if(!d)bad('Device not found',404);needScope(u,d.branch_id);if(d.sstate==='deleted')bad('Restore this record first',409);
  const ms=missingOf(d,reqList());if(ms.length)bad('Still missing: '+ms.map(k=>LABEL[k]).join(', '),409);
  if(!d.jposted&&d.cost>0){const ps=src(d);run('UPDATE devices SET jposted=1,pay_src=? WHERE id=?',ps,d.id);bookPurchase({...d,pay_src:ps},u)}
  refresh(d.id);hist(d.id,'Marked complete',u);audit(u,'inventory_complete',{id:d.id,imei:d.imei});return{ok:true}}));

 /* ---- missing / found ---- */
 const needReason=r=>{const s=String(r||'').trim();if(s.length<3)bad('Write a short reason (at least 3 characters)');return s.slice(0,200)};
 app.post('/api/inventory/:id/missing',...m('inv_missing',req=>{const u=req.user,d=one('SELECT * FROM devices WHERE id=?',req.params.id);if(!d)bad('Device not found',404);needScope(u,d.branch_id);
  if(d.status!=='in_stock')bad('Only unsold stock can be marked missing',409);if(d.sstate!=='ok')bad('This record is already '+d.sstate,409);const why=needReason((req.body||{}).reason);
  if(d.jposted&&d.cost>0)post('Missing stock written off: '+d.model+' '+d.imei,[[6000,d.cost,0],[1100,0,d.cost]],d.branch_id,u.id);
  run("UPDATE devices SET sstate='missing',sinfo=? WHERE id=?",JSON.stringify({at:Date.now(),by:u.name,reason:why}),d.id);hist(d.id,'Marked missing: '+why,u);audit(u,'inventory_missing',{id:d.id,imei:d.imei,reason:why,cost:d.cost});return{ok:true}}));
 app.post('/api/inventory/:id/found',...m('inv_missing',req=>{const u=req.user,d=one('SELECT * FROM devices WHERE id=?',req.params.id);if(!d)bad('Device not found',404);needScope(u,d.branch_id);
  if(d.sstate!=='missing')bad('This device is not marked missing',409);const note=needReason((req.body||{}).reason);
  if(d.jposted&&d.cost>0)post('Missing stock found: '+d.model+' '+d.imei,[[1100,d.cost,0],[6000,0,d.cost]],d.branch_id,u.id);
  run("UPDATE devices SET sstate='ok',sinfo=NULL WHERE id=?",d.id);hist(d.id,'Found and restored to stock: '+note,u);audit(u,'inventory_found',{id:d.id,imei:d.imei,reason:note});return{ok:true}}));

 /* ---- soft delete / restore ---- */
 function softDelete(u,id,reason){const d=one('SELECT * FROM devices WHERE id=?',id);if(!d)bad('Device not found',404);needScope(u,d.branch_id);
  if(d.sstate==='deleted')bad('Already deleted',409);
  if(d.status!=='in_stock'||one('SELECT 1 FROM sale_items WHERE device_id=?',d.id))bad('This device is linked to a sale, invoice or warranty record, so it cannot be deleted. Reverse the sale with a return first, or keep it for the books.',400);
  const why=needReason(reason);let rev=0;
  if(d.sstate==='ok'&&d.jposted&&d.cost>0){post('Stock record deleted (purchase reversed): '+d.model+' '+d.imei,[[src(d),d.cost,0],[1100,0,d.cost]],d.branch_id,u.id);rev=1}
  run("UPDATE devices SET sstate='deleted',rev=?,sinfo=?,pay_src=? WHERE id=?",rev,JSON.stringify({at:Date.now(),by:u.name,reason:why,was:d.sstate}),src(d),d.id);hist(d.id,'Deleted (soft): '+why,u);audit(u,'inventory_delete',{id:d.id,imei:d.imei,serial:d.serial,reason:why,cost:d.cost});return{ok:true}}
 app.delete('/api/inventory/:id',...m('inv_delete',req=>softDelete(req.user,req.params.id,(req.body||{}).reason||req.query.reason)));
 app.post('/api/inventory/:id/restore',...m('inv_delete',req=>{const u=req.user,d=one('SELECT * FROM devices WHERE id=?',req.params.id);if(!d)bad('Device not found',404);needScope(u,d.branch_id);
  if(d.sstate!=='deleted')bad('This record is not deleted',409);const info=sinfo(d)||{};
  if(d.rev&&d.jposted&&d.cost>0)post('Stock record restored (purchase re-booked): '+d.model+' '+d.imei,[[1100,d.cost,0],[d.pay_src||1000,0,d.cost]],d.branch_id,u.id);
  run("UPDATE devices SET sstate=?,rev=0,sinfo=NULL WHERE id=?",info.was==='missing'?'missing':'ok',d.id);
  if(info.was==='missing'&&d.jposted&&d.cost>0){/* it was already written off as missing; that write-off still stands */}
  hist(d.id,'Restored from deleted',u);refresh(d.id);audit(u,'inventory_restore',{id:d.id,imei:d.imei});return{ok:true}}));

 /* ---- return hold release (after inspection) ---- */
 app.post('/api/inventory/:id/release',...m('return',req=>{const u=req.user,d=one('SELECT * FROM devices WHERE id=?',req.params.id);if(!d)bad('Device not found',404);needScope(u,d.branch_id);if(!d.hold)bad('This device is not on hold',409);
  const note=needReason((req.body||{}).reason);run('UPDATE devices SET hold=0 WHERE id=?',d.id);hist(d.id,'Return inspection passed: '+note,u);audit(u,'inventory_release',{id:d.id,imei:d.imei,note});return{ok:true}}));

 return{create,softDelete,refresh,reqList,missingOf};
}
module.exports={migrate,install,REQ_ALL,REQ_DEF,LABEL};
