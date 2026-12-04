/* Vercel serverless entry for a PROTOTYPE / DEMO deployment.
   IMPORTANT: Vercel's disk is temporary. The SQLite file lives in /tmp and is erased whenever the function cold-starts
   or is redeployed, so shop data is NOT kept. Use this to show the screens and try the workflow, never for real sales.
   For real data use the Render blueprint (persistent disk) - see docs/DEPLOYMENT.md.
   First-time accounts come from environment variables (never from code): ADMIN_USER, ADMIN_PASS, OWNER_USER, OWNER_PASS, BUSINESS. */
const path=require('path'),crypto=require('crypto');
process.env.DATA_DIR=process.env.DATA_DIR||'/tmp';
const {createApp}=require('../src/app');
let ready=null;
function boot(){
 const {app}=createApp({dbFile:path.join('/tmp','mobipos-demo.db')}),E=process.env;
 return new Promise(resolve=>{
  const srv=app.listen(0,'127.0.0.1',async()=>{
   try{
    if(E.ADMIN_USER&&E.ADMIN_PASS){
     const base='http://127.0.0.1:'+srv.address().port,rnd=()=>crypto.randomBytes(9).toString('base64url')+'7a';
     const owner={name:E.OWNER_NAME||'Business Owner',username:E.OWNER_USER||'owner',password:E.OWNER_PASS||rnd()};
     const r=await fetch(base+'/api/setup',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({business:E.BUSINESS||'Demo Shop',admin:{name:E.ADMIN_NAME||'Administrator',username:E.ADMIN_USER,password:E.ADMIN_PASS},owner})});
     if(!r.ok&&r.status!==409)console.error('Setup failed:',r.status,(await r.json().catch(()=>({}))).error);
     else if(r.ok&&!E.OWNER_PASS)console.error('Owner password was not set; set OWNER_PASS in Vercel to log in as the owner.');
    }
   }catch(e){console.error('Setup error:',e.message)}
   srv.close();resolve(app)})});
}
module.exports=async(req,res)=>{try{ready=ready||boot();const app=await ready;return app(req,res)}catch(e){ready=null;res.statusCode=500;res.setHeader('content-type','application/json');res.end(JSON.stringify({error:'Server failed to start: '+e.message}))}};
