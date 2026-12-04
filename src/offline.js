'use strict';
/* Offline-sync support: conflict/failure records for offline sales, admin review, device pending reports, version. */
module.exports=function({app,auth,q,one,run,txn,bad,audit,top,has,db,uid}){
 db.exec(`CREATE TABLE IF NOT EXISTS sync_issues(id TEXT PRIMARY KEY,ikey TEXT NOT NULL,at INTEGER NOT NULL,last_at INTEGER NOT NULL,attempts INTEGER NOT NULL DEFAULT 1,user_id TEXT,user_name TEXT,branch_id TEXT,client_at INTEGER,device TEXT,error TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'open',payload TEXT,resolved_by TEXT,resolved_at INTEGER,note TEXT);
  CREATE UNIQUE INDEX IF NOT EXISTS ux_si_key ON sync_issues(ikey);
  CREATE TABLE IF NOT EXISTS device_reports(device TEXT PRIMARY KEY,user_id TEXT,user_name TEXT,at INTEGER NOT NULL,pending INTEGER NOT NULL DEFAULT 0,failed INTEGER NOT NULL DEFAULT 0,oldest INTEGER,last_sync INTEGER,ua TEXT);`);
 const clean=b=>({items:(Array.isArray(b.items)?b.items:[]).slice(0,200).map(i=>({id:String(i.id||'').slice(0,60),price:Number(i.price)||0,imei:String(i.imei||'').slice(0,20),name:String(i.name||'').slice(0,80)})),
  lines:(Array.isArray(b.lines)?b.lines:[]).slice(0,200).map(i=>({pid:String(i.pid||'').slice(0,60),qty:Number(i.qty)||0,price:Number(i.price)||0,name:String(i.name||'').slice(0,80)})),
  pays:b.pays&&typeof b.pays==='object'?Object.fromEntries(['cash','bank','ep','jc','oth'].map(k=>[k,Number(b.pays[k])||0])):{},cust:String(b.cust||'').slice(0,80),ptype:b.ptype==='wholesale'?'wholesale':'retail'}); /* the PIN is never stored */
 const record=(req,e)=>{const b=req.body||{},u=req.user,key=String(b.key||'').slice(0,80)||('nokey-'+uid()),now=Date.now(),msg=String(e.message||'Rejected').slice(0,300);
  const ex=one('SELECT id FROM sync_issues WHERE ikey=?',key);
  return txn(()=>{if(ex){run("UPDATE sync_issues SET attempts=attempts+1,last_at=?,error=?,status=CASE WHEN status='dismissed' THEN 'dismissed' ELSE 'open' END WHERE id=?",now,msg,ex.id);return ex.id}
   const id=uid();run('INSERT INTO sync_issues(id,ikey,at,last_at,user_id,user_name,branch_id,client_at,device,error,payload) VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,key,now,now,u.id,u.name,String(b.branch||u.branch_id||''),Number(b.clientAt)||null,String(b.device||'').slice(0,40),msg,JSON.stringify(clean(b)));
   audit(u,'sync_issue',{id,key,error:msg});return id})()};
 const view=r=>({id:r.id,key:r.ikey,at:r.at,lastAt:r.last_at,attempts:r.attempts,user:r.user_name,branch:r.branch_id,clientAt:r.client_at,device:r.device,error:r.error,status:r.status,payload:r.payload?JSON.parse(r.payload):null,resolvedBy:r.resolved_by,resolvedAt:r.resolved_at,note:r.note});
 app.get('/api/sync/issues',auth,(req,res,next)=>{try{const u=req.user,all=top(u)||has(u,'audit');
  const rows=all?q('SELECT * FROM sync_issues ORDER BY last_at DESC LIMIT 300'):q('SELECT * FROM sync_issues WHERE user_id=? ORDER BY last_at DESC LIMIT 100',u.id);res.json({canReview:!!top(u),issues:rows.map(view)})}catch(e){next(e)}});
 app.post('/api/sync/issues/:id/resolve',auth,(req,res,next)=>{try{const u=req.user;if(!top(u))bad('Only the business owner or administrator can review sync conflicts',403);
  res.json(txn(()=>{const r=one('SELECT * FROM sync_issues WHERE id=?',req.params.id);if(!r)bad('Not found',404);const st=(req.body||{}).action==='dismiss'?'dismissed':'resolved',note=String((req.body||{}).note||'').trim().slice(0,300);if(!note)bad('Write a short note about how this was handled');
   run('UPDATE sync_issues SET status=?,resolved_by=?,resolved_at=?,note=? WHERE id=?',st,u.name,Date.now(),note,r.id);audit(u,'sync_issue_'+st,{id:r.id,key:r.ikey,note});return{ok:true,status:st}})())}catch(e){next(e)}});
 /* each device reports how many sales it still holds; the server cannot see an offline device's queue, only what it last told us */
 app.post('/api/sync/report',auth,(req,res,next)=>{try{const b=req.body||{},u=req.user,dev=String(b.device||'').slice(0,40);if(!dev)bad('device required');const n=v=>Math.max(0,Math.min(100000,parseInt(v,10)||0));
  run('INSERT INTO device_reports(device,user_id,user_name,at,pending,failed,oldest,last_sync,ua) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(device) DO UPDATE SET user_id=excluded.user_id,user_name=excluded.user_name,at=excluded.at,pending=excluded.pending,failed=excluded.failed,oldest=excluded.oldest,last_sync=excluded.last_sync,ua=excluded.ua',
   dev,u.id,u.name,Date.now(),n(b.pending),n(b.failed),Number(b.oldest)||null,Number(b.lastSync)||null,String(req.get('user-agent')||'').slice(0,120));res.json({ok:true})}catch(e){next(e)}});
 app.get('/api/sync/summary',auth,(req,res,next)=>{try{const u=req.user;if(!top(u)&&!has(u,'audit'))bad('Not allowed',403);
  const dev=q('SELECT device,user_name,at,pending,failed,oldest,last_sync FROM device_reports WHERE pending>0 OR failed>0 ORDER BY at DESC LIMIT 100');
  res.json({openIssues:one("SELECT COUNT(*) n FROM sync_issues WHERE status='open'").n,devices:dev.map(d=>({device:d.device,user:d.user_name,reportedAt:d.at,pending:d.pending,failed:d.failed,oldest:d.oldest,lastSync:d.last_sync})),
   offlineSales:one("SELECT COUNT(*) n FROM sales WHERE origin='offline'").n,note:'Pending counts are what each device last reported while online; a device that stays offline cannot report.'})}catch(e){next(e)}});
 const autoResolve=key=>{const r=one("SELECT id FROM sync_issues WHERE ikey=? AND status='open'",key);if(r)run("UPDATE sync_issues SET status='resolved',resolved_by='system',resolved_at=?,note='Retried and accepted by the server' WHERE id=?",Date.now(),r.id)};
 return{record,autoResolve};
};
