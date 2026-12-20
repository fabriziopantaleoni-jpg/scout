// Cambiare C a ogni nuova pubblicazione.
const C='scout-v14-existing-vision';
const F=['./','index.html','style.css','cloud-config.js','cloud.js','app.js','documents.js','cloud-state.js','manifest.json','icons/icon-180.png','icons/icon-192.png','icons/icon-512.png','icons/icon-512-maskable.png','icons/logo.png','xlsx.mini.min.js'];
self.addEventListener('install',e=>e.waitUntil(caches.open(C).then(c=>c.addAll(F)).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('scout-')&&k!==C).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin||!u.href.startsWith(self.registration.scope))return;
  const cachedAsset=F.some(f=>new URL(f,self.registration.scope).pathname===u.pathname);
  if(e.request.mode==='navigate'||cachedAsset){
    e.respondWith(fetch(e.request,{cache:'no-cache'}).then(r=>r.ok?r:Promise.reject(new Error('offline'))).catch(async()=>{
      const c=await caches.open(C);
      return (await c.match(e.request,{ignoreSearch:true}))||(e.request.mode==='navigate'?await c.match(new URL('index.html',self.registration.scope)):undefined)||Response.error();
    }));
  }
});
