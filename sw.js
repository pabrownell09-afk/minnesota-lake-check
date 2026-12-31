// Newest page first; the saved copy is used only when there is no signal.
const C='lake-check-1';
self.addEventListener('install',e=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin||!u.href.startsWith(self.registration.scope))return;
  const key=e.request.mode==='navigate'?self.registration.scope:u.origin+u.pathname;
  e.respondWith(fetch(e.request).then(r=>{if(r.ok){const c=r.clone();e.waitUntil(caches.open(C).then(k=>k.put(key,c)))}return r}).catch(()=>caches.open(C).then(k=>k.match(key)).then(r=>r||Response.error())))});
