// One-time account setup into the configured PostgreSQL database. Credentials come from environment variables only:
//   ADMIN_USER=... ADMIN_PASS=... [OWNER_USER OWNER_PASS BUSINESS BRANCH_NAME] npm run seed
// (The app also does this automatically on first start when ADMIN_USER/ADMIN_PASS are set.)
const {createApp}=require('./src/app'),{ensureSeed}=require('./src/boot');
(async()=>{const inst=createApp();try{
 if(!process.env.ADMIN_USER||!process.env.ADMIN_PASS){console.error('Set ADMIN_USER and ADMIN_PASS');process.exitCode=1;return}
 const r=await ensureSeed(inst);console.log(r==='created'?'Accounts created. Sign in and change the passwords when asked.':r==='exists'?'Users already exist; nothing changed.':'Nothing to do.');
}catch(e){console.error('Seed failed: '+e.message);process.exitCode=1}finally{await inst.db.close()}})();
