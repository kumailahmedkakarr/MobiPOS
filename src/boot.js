/* First-run account creation from environment variables (never from code). Idempotent and safe on every cold start:
   it does nothing once any user exists, and the write itself is serialised by the database lock, so several
   serverless instances starting together cannot create duplicates. Passwords are never logged. */
async function ensureSeed(inst,E=process.env){
 await inst.ready;
 const n=(await inst.db.one('SELECT COUNT(*) n FROM users')).n;if(n>0)return 'exists';
 if(!E.ADMIN_USER||!E.ADMIN_PASS)return 'unseeded';
 const A={name:E.ADMIN_NAME||'Administrator',username:E.ADMIN_USER,password:E.ADMIN_PASS};
 const O=E.OWNER_PASS?{name:E.OWNER_NAME||'Business Owner',username:E.OWNER_USER||'owner',password:E.OWNER_PASS}:null;
 try{await inst.admin.provision({business:E.BUSINESS||'My Shop',branch:E.BRANCH_NAME||'Main branch',admin:A,owner:O});return 'created'}
 catch(e){if(e&&e.status===409)return 'exists';throw e}
}
module.exports={ensureSeed};
