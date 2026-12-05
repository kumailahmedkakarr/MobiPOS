/* Applies migrations/*.sql to the database. Uses DIRECT_URL (Supabase session pooler / direct, port 5432), NOT the
   transaction-mode DATABASE_URL (port 6543), because DDL and advisory locks need a real session.
   Safe to run repeatedly: applied files are recorded in schema_migrations and skipped. Never prints the URL or password. */
const {createDb,parseUrl}=require('../src/db');
(async()=>{
 const url=process.env.DIRECT_URL||process.env.DATABASE_URL;
 if(!url){console.error('Set DIRECT_URL (Supabase session pooler, port 5432). It is the connection used for migrations.');process.exit(1)}
 const host=(()=>{try{const u=parseUrl(url);return u.host+':'+u.port}catch(e){console.error(e.message);process.exit(1)}})();
 const db=createDb({url,max:1});
 try{
  console.log('Applying migrations to '+host+' ...');
  const done=await db.migrate();
  console.log(Array.isArray(done)&&done.length?'Applied: '+done.join(', '):'Database is up to date.');
 }catch(e){console.error('Migration failed: '+e.message);process.exitCode=1}
 finally{await db.close()}
})();
