'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
/* Serves sw.js and manifest.webmanifest relative to wherever the app is mounted (/ or /t/<code>/), plus /api/version. */
module.exports=function({app,getBrand}){
 const pub=path.join(__dirname,'..','public'),VERSION=require('../package.json').version;
 const build=()=>{try{const h=crypto.createHash('sha1');for(const f of ['index.html','offline.html'])h.update(fs.readFileSync(path.join(pub,f)));h.update(fs.readFileSync(path.join(__dirname,'sw.js')));return VERSION+'-'+h.digest('hex').slice(0,8)}catch(e){return VERSION}};
 let B=build();const refresh=async ()=>{if(process.env.NODE_ENV!=='production')B=build();return B};
 app.get('/sw.js',async (req,res)=>{res.set({'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-cache','Service-Worker-Allowed':'./'});res.send(fs.readFileSync(path.join(__dirname,'sw.js'),'utf8').replaceAll('__BUILD__',await refresh()))});
 app.get('/manifest.webmanifest',async (req,res)=>{let n='MobiPOS';try{n=((await getBrand()).name||n)}catch(e){}n=String(n).slice(0,40);
  res.set({'Content-Type':'application/manifest+json; charset=utf-8','Cache-Control':'no-cache'});
  res.json({name:n+' POS',short_name:n.slice(0,12),description:'Mobile-shop POS and inventory that keeps selling without internet',start_url:'./',scope:'./',display:'standalone',orientation:'any',background_color:'#f4f7f6',theme_color:'#0f766e',
   icons:[{src:'icons/icon-192.png',sizes:'192x192',type:'image/png',purpose:'any'},{src:'icons/icon-512.png',sizes:'512x512',type:'image/png',purpose:'any'},{src:'icons/icon-maskable-512.png',sizes:'512x512',type:'image/png',purpose:'maskable'}]})});
 app.get('/api/version',async (req,res)=>res.json({version:VERSION,build:await refresh(),node:process.version}));
};
