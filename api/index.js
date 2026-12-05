/* Vercel serverless entry. State lives ONLY in Supabase PostgreSQL (DATABASE_URL); nothing is read from or written to
   the local disk, so every instance sees the same users, data and JWT secret (JWT_SECRET env var).
   Required env: DATABASE_URL, JWT_SECRET (>=32 chars). First-run accounts: ADMIN_USER, ADMIN_PASS (+ optional OWNER_*, BUSINESS). */
const {createApp}=require('../src/app'),{ensureSeed}=require('../src/boot');
let inst=null,seeded=null;
function boot(){
 if(inst)return inst;
 inst=createApp();
 seeded=ensureSeed(inst).then(r=>{if(r==='created')console.log('[boot] first-run accounts created');if(r==='unseeded')console.warn('[boot] no users yet and ADMIN_USER/ADMIN_PASS not set');return r}).catch(e=>{console.error('[boot] seed failed: '+e.message);seeded=null});
 return inst;
}
module.exports=async(req,res)=>{
 try{const i=boot();await Promise.race([seeded,new Promise(r=>setTimeout(r,8000))]);return i.app(req,res)}
 catch(e){inst=null;seeded=null;console.error('[boot] '+e.message);res.statusCode=500;res.setHeader('content-type','application/json');res.end(JSON.stringify({error:'Server configuration error'}))}
};
