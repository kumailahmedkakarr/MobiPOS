// Creates the vendor (software owner) account. There is no public registration page: this is the only way.
// VENDOR_USER=you VENDOR_PASS='a long passphrase' npm run vendor:init
const {createPlatform,newSecret}=require('./src/platform'),bcrypt=require('bcryptjs'),crypto=require('crypto');
const u=String(process.env.VENDOR_USER||'').trim(),pw=String(process.env.VENDOR_PASS||'');
if(u.length<3||pw.length<12){console.error('Set VENDOR_USER (3+ chars) and VENDOR_PASS (12+ chars) in the environment.');process.exit(1)}
const p=createPlatform({quiet:true,autoBackup:false});
if(p.vdb.prepare('SELECT COUNT(*) n FROM vendor_admins').get().n){console.error('A vendor account already exists. Use the panel to change its password.');p.close();process.exit(1)}
const secret=newSecret();
p.vdb.prepare('INSERT INTO vendor_admins(id,username,name,pass_hash,totp_secret,created_at) VALUES(?,?,?,?,?,?)').run(crypto.randomUUID(),u,u,bcrypt.hashSync(pw,12),secret,Date.now());
console.log('Vendor account created: '+u+'\nAdd this to your authenticator app (shown only now):\n  Secret: '+secret+'\n  URI: otpauth://totp/MobiPOS%20Vendor:'+encodeURIComponent(u)+'?secret='+secret+'&issuer=MobiPOS%20Vendor');
p.close();
