/* MobiPOS service worker — build __BUILD__ . Caches the app shell only. API calls are never cached here:
   business data lives in IndexedDB under the app's own control (bound to the signed-in user). */
const BUILD='__BUILD__',SHELL='mobipos-shell-'+BUILD,RT='mobipos-rt';
const ASSETS=['./','offline.html','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','icons/apple-touch-icon.png','lib/zxing.min.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(SHELL).then(c=>Promise.all(ASSETS.map(a=>c.add(new Request(a,{cache:'reload'})).catch(()=>{})))));/* no skipWaiting: the page asks the user first, so a sale in progress is never interrupted */});
self.addEventListener('activate',e=>{e.waitUntil((async()=>{for(const k of await caches.keys())if(k.startsWith('mobipos-shell-')&&k!==SHELL)await caches.delete(k);await self.clients.claim()})())});
self.addEventListener('message',e=>{if(e.data==='SKIP_WAITING')self.skipWaiting();if(e.data==='GET_BUILD'&&e.source)e.source.postMessage({build:BUILD})});
const scope=new URL(self.registration.scope).pathname;
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET')return;const u=new URL(r.url);
 if(u.origin===location.origin&&u.pathname.startsWith(scope+'api/'))return;           /* API: always the network */
 if(u.origin===location.origin&&(u.pathname.endsWith('/sw.js')))return;
 if(r.mode==='navigate'){e.respondWith((async()=>{try{const n=await fetch(r);if(n.ok&&u.pathname===scope){(await caches.open(SHELL)).put('./',n.clone())}return n}catch(x){return (await caches.match('./'))||(await caches.match('offline.html'))||new Response('Offline',{status:503})}})());return}
 if(u.origin===location.origin){e.respondWith((async()=>{const c=await caches.match(r);const f=fetch(r).then(async n=>{if(n.ok)(await caches.open(SHELL)).put(r,n.clone());return n}).catch(()=>null);return c||(await f)||new Response('',{status:504})})());return}
 if(/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)){e.respondWith((async()=>{const c=await caches.match(r);if(c)return c;try{const n=await fetch(r);(await caches.open(RT)).put(r,n.clone());return n}catch(x){return new Response('',{status:504})}})())}
});
