const CACHE='rivl-shell-v4';
const SHELL=['/','/index.html','/styles.css','/app.js','/session-storage.js','/page-cache.js','/native-health.js','/runtime-config.js','/manifest.webmanifest','/icon.svg','/icon-192.png','/icon-512.png'];
self.addEventListener('install',e=>e.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  // Add individually: one missing asset must not block the whole update
  // (cache.addAll rejects atomically, which stranded returning users).
  await Promise.allSettled(SHELL.map(url=>cache.add(url)));
  await self.skipWaiting();
})()));
self.addEventListener('activate',e=>e.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)));
  await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/')||u.pathname.startsWith('/uploads/'))return;
  const isShell=e.request.mode==='navigate'||/\.(?:html|js|css|webmanifest)$/.test(u.pathname);
  if(isShell){
    // Network-first: deploys reach returning users immediately;
    // cache is only an offline fallback.
    e.respondWith(fetch(e.request).then(res=>{
      if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}
      return res;
    }).catch(async()=>await caches.match(e.request,{ignoreSearch:true})||caches.match('/index.html')));
    return;
  }
  e.respondWith(caches.match(e.request).then(hit=>hit||fetch(e.request).then(res=>{
    if(res.ok){const copy=res.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}
    return res;
  })));
});
