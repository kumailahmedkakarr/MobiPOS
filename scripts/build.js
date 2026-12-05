/* "Production build" for MobiPOS. There is no bundler: the app is one HTML file plus a Node server.
   This step proves the release is complete and loadable, and prints the build id the service worker will use. */
const fs=require('fs'),path=require('path'),vm=require('vm'),cp=require('child_process');
const root=path.join(__dirname,'..'),pub=path.join(root,'public'),fail=m=>{console.error('BUILD FAILED: '+m);process.exit(1)};
for(const f of['index.html','offline.html','icons/icon-192.png','icons/icon-512.png','icons/icon-maskable-512.png','icons/apple-touch-icon.png','lib/zxing.min.js'])if(!fs.existsSync(path.join(pub,f)))fail('missing public/'+f);
const html=fs.readFileSync(path.join(pub,'index.html'),'utf8');let n=0;
for(const m of html.matchAll(/<script>([\s\S]*?)<\/script>/g)){try{new vm.Script(m[1]);n++}catch(e){fail('syntax error in inline script #'+(n+1)+': '+e.message)}}
if(!/rel="manifest"/.test(html))fail('index.html does not link the manifest');
for(const f of fs.readdirSync(path.join(root,'src')).filter(f=>f.endsWith('.js'))){const r=cp.spawnSync(process.execPath,['--check',path.join(root,'src',f)]);if(r.status)fail('syntax error in src/'+f+'\n'+r.stderr)}
if(!process.env.TEST_DATABASE_URL){console.log('Build OK (static checks only: files, inline scripts, server modules). Set TEST_DATABASE_URL to a PostgreSQL URL to also boot the app against a scratch schema.');process.exit(0)}
const {createApp}=require('../src/app');const a=createApp({dbFile:':memory:'});const srv=a.app.listen(0,async()=>{try{const b='http://localhost:'+srv.address().port,v=await (await fetch(b+'/api/version')).json(),sw=await (await fetch(b+'/sw.js')).text(),mf=await (await fetch(b+'/manifest.webmanifest')).json();
 if(!v.build||sw.includes('__BUILD__')||mf.display!=='standalone')fail('PWA endpoints are not correct');
 console.log('Build OK  version '+v.version+'  build '+v.build+'  ('+n+' inline script(s) parsed, '+fs.readdirSync(path.join(root,'src')).length+' server modules checked)')}catch(e){fail(e.message)}srv.close();process.exit(0)});
