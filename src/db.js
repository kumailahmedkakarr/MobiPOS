/* PostgreSQL access layer (Supabase-compatible). Replaces node:sqlite.
   - Runtime connection: DATABASE_URL (Supabase transaction-mode pooler, port 6543). Only unnamed, parameterised statements are used,
     which is what the transaction pooler supports. No session state is kept between statements.
   - Schema migrations: migrations/*.sql, applied by scripts/migrate.js using DIRECT_URL (session pooler / direct, port 5432).
   - Every write transaction takes one advisory lock so money, stock and IMEI checks stay serialised exactly as they were with SQLite.
   - The acting role for the database guard triggers is set per transaction with set_config(..., true): nothing is shared between requests. */
const fs=require('fs'),path=require('path'),{AsyncLocalStorage}=require('node:async_hooks'),{Pool,types}=require('pg');
types.setTypeParser(20,v=>v===null?null:Number(v));   /* bigint -> number (PKR and epoch ms are far below 2^53) */
types.setTypeParser(1700,v=>v===null?null:Number(v)); /* numeric */
const LOCK_KEY=727001;
const als=new AsyncLocalStorage(),roleStore=new AsyncLocalStorage();
const cache=new Map();
/* ? placeholders -> $1..$n, ignoring quoted text; LIKE -> ILIKE (SQLite's LIKE was case-insensitive) */
function tr(sql){let c=cache.get(sql);if(c)return c;let out='',n=0,q=null;
 for(let i=0;i<sql.length;i++){const ch=sql[i];
  if(q){out+=ch;if(ch===q){if(sql[i+1]===q){out+=sql[++i]}else q=null}continue}
  if(ch==="'"||ch==='"'){q=ch;out+=ch;continue}
  if(ch==='?'){let j=i+1;while(/\d/.test(sql[j]||''))j++;if(j>i+1){out+='$'+sql.slice(i+1,j);i=j-1}else out+='$'+(++n);continue}
  out+=ch}
 c=out.replace(/\bLIKE\b/g,'ILIKE');if(cache.size>2000)cache.clear();cache.set(sql,c);return c}
function sslFor(url,o){if(o.ssl!==undefined)return o.ssl;if(/sslmode=disable/.test(url)||process.env.PGSSL==='off')return false;try{const h=parseUrl(url).host;if(h==='localhost'||h==='127.0.0.1'||h==='::1')return false}catch(e){}return{rejectUnauthorized:false}}
/* Tolerant connection-string parser. Accepts surrounding quotes/spaces (a common paste slip) and an UNENCODED password
   containing @ # / ? : (the password is everything between the first ":" after the user and the LAST "@").
   On failure it explains the shape problem WITHOUT printing the value (never leak the password). */
function parseUrl(raw){
 let u=String(raw||'').trim().replace(/^(["'`])(.*)\1$/s,'$2').trim();
 const m=/^postgres(?:ql)?:\/\/([^:@\/]+):(.*)@([^@\/?#]+)(?:\/([^?#]*))?(?:\?(.*))?$/s.exec(u);
 if(!m){
  const hints=[];if(!/^postgres(ql)?:\/\//i.test(u))hints.push('must start with postgresql://');if(/\s/.test(u))hints.push('contains whitespace');
  if(/^[a-z_]+=/i.test(u))hints.push('looks like NAME=value: paste only the value, not DATABASE_URL=');if(!/:[^@]*@/.test(u))hints.push('needs user:password@host');
  throw new Error('DATABASE_URL is malformed ('+(hints.join('; ')||'unrecognised format')+'). Expected postgresql://USER:PASSWORD@HOST:PORT/DATABASE');
 }
 const dec=x=>{try{return decodeURIComponent(x)}catch(e){return x}};
 let host=m[3],port=5432;const pm=/^(.*):(\d+)$/.exec(host);if(pm){host=pm[1];port=Number(pm[2])}
 const pw=m[2];if(/^\[.*\]$/.test(pw))console.warn('[db] the password in DATABASE_URL is wrapped in [ ]: remove the brackets unless they are part of the real password');
 return{host,port,user:dec(m[1]),password:dec(pw),database:dec(m[4]||'postgres'),query:m[5]||''};
}
function createDb(o={}){
 const url=o.url||process.env.DATABASE_URL;if(!url)throw new Error('DATABASE_URL is not set');
 const pool=new Pool({...(({host,port,user,password,database})=>({host,port,user,password,database}))(parseUrl(url)),max:o.max||Number(process.env.PG_POOL_MAX)||(process.env.VERCEL?3:10),idleTimeoutMillis:o.idle||10000,connectionTimeoutMillis:15000,ssl:sslFor(url,o)});
 pool.on('error',e=>console.error('[db] idle client error:',e.message));
 if(o.schema){const sc=o.schema.replace(/[^a-z0-9_]/gi,'');pool.on('connect',c=>{c.query('CREATE SCHEMA IF NOT EXISTS '+sc+'; SET search_path TO '+sc+',public')})} /* test isolation only: the Supabase pooler does not accept startup options */
 const cl=()=>{const s=als.getStore();return s?s.client:pool};
 const q=async(sql,...a)=>(await cl().query(tr(sql),a)).rows;
 const one=async(sql,...a)=>(await cl().query(tr(sql),a)).rows[0];
 const run=async(sql,...a)=>{const r=await cl().query(tr(sql),a);return{changes:r.rowCount}};
 /* txn(fn, role)() : one transaction, serialised by an advisory lock, with the acting role visible to the guard triggers */
 const txn=(fn,role)=>async()=>{const s=als.getStore();if(s)return fn();
  const client=await pool.connect();let failed=false;
  try{await client.query('BEGIN');await client.query('SELECT set_config($1,$2,true)',['app.role',role||(roleStore.getStore()||{}).role||'']);await client.query('SELECT pg_advisory_xact_lock($1)',[LOCK_KEY]);
   const r=await als.run({client},fn);await client.query('COMMIT');return r}
  catch(e){failed=true;try{await client.query('ROLLBACK')}catch(x){}throw e}
  finally{client.release(failed?true:undefined)}};
 /* a transaction whose guard-trigger role is decided inside it (used when the role is only known after authentication) */
 const setRole=async role=>{const s=als.getStore();if(s)await s.client.query('SELECT set_config($1,$2,true)',['app.role',role||(roleStore.getStore()||{}).role||''])};
 const exec=async sql=>cl().query(sql);
 const close=()=>pool.end();
 const migrate=async(dir=path.join(__dirname,'..','migrations'))=>{const c=await pool.connect();let locked=false;try{
   await c.query('SELECT pg_advisory_lock(727002)');locked=true; /* two deploys migrating at once: the second waits */
   await c.query('CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY,applied_at BIGINT NOT NULL)');
   const done=new Set((await c.query('SELECT name FROM schema_migrations')).rows.map(r=>r.name)),applied=[];
   for(const f of fs.readdirSync(dir).filter(x=>/\.sql$/.test(x)).sort()){if(done.has(f))continue;
    await c.query('BEGIN');try{await c.query(fs.readFileSync(path.join(dir,f),'utf8'));await c.query('INSERT INTO schema_migrations(name,applied_at) VALUES($1,$2)',[f,Date.now()]);await c.query('COMMIT');applied.push(f)}catch(e){await c.query('ROLLBACK');throw new Error('Migration '+f+' failed: '+e.message)}}
   return applied}finally{if(locked)await c.query('SELECT pg_advisory_unlock(727002)').catch(()=>{});c.release()}};
 return{pool,q,one,run,txn,setRole,exec,close,migrate,als,roleStore,tr};
}
module.exports={parseUrl,createDb,tr};
