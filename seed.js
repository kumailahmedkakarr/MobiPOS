// One-time account setup. Credentials come from environment variables, never from this file.
//   ADMIN_USER=... ADMIN_PASS=... npm run seed
// Optional: OWNER_USER/OWNER_PASS/OWNER_NAME, BRANCH_NAME, BRANCH_USER/BRANCH_PASS/BRANCH_ACCOUNT_NAME, BUSINESS
// Passwords you leave out are generated randomly and printed once.
const crypto=require('crypto'),{createApp}=require('./src/app');
const E=process.env,rnd=()=>crypto.randomBytes(9).toString('base64url')+'7a';
const need=k=>{if(!E[k]){console.error('Missing '+k);process.exit(1)}return E[k]};
const admin={name:E.ADMIN_NAME||'Administrator',username:need('ADMIN_USER'),password:need('ADMIN_PASS')};
const owner={name:E.OWNER_NAME||'Business Owner',username:E.OWNER_USER||'owner',password:E.OWNER_PASS||rnd()};
const bUser={name:E.BRANCH_ACCOUNT_NAME||E.BRANCH_NAME||'Branch One',username:E.BRANCH_USER||'branch1',password:E.BRANCH_PASS||rnd(),role:'staff'};
const {app}=createApp({dbFile:E.DB_FILE});
const srv=app.listen(0,'127.0.0.1',async()=>{
 const base='http://127.0.0.1:'+srv.address().port,call=async(p,b,t)=>{const r=await fetch(base+p,{method:b?'POST':'GET',headers:{'content-type':'application/json',...(t?{authorization:'Bearer '+t}:{})},body:b?JSON.stringify(b):undefined});const j=await r.json();if(!r.ok)throw new Error(p+': '+j.error);return j};
 try{
  await call('/api/setup',{business:E.BUSINESS||'My Shop',admin,owner});
  const t=(await call('/api/login',{username:admin.username,password:admin.password,portal:'admin'})).token;
  const br=await call('/api/branches',{name:E.BRANCH_NAME||'Branch One'},t);
  await call('/api/users',{...bUser,branch:br.id},t);
  console.log('Created.\n  Administrator: '+admin.username+'  (password as you supplied)\n  Owner: '+owner.username+' / '+owner.password+'\n  Branch staff: '+bUser.username+' / '+bUser.password+'  -> '+(E.BRANCH_NAME||'Branch One')+'\nChange generated passwords after first sign-in.');
 }catch(e){console.error('Failed: '+e.message);process.exitCode=1}finally{srv.close();setTimeout(()=>process.exit(),200)}});
