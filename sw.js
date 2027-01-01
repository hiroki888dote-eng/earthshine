// 電波の弱い所でも開けるように、一度読んだファイルを端末に取っておく係
//   プログラムは「新しい物を先に取りに行く」、大きな画像や模型は「取っておいた物を先に使う」
const C = 'tsukitabi-6';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k !== C && k.startsWith('tsukitabi-')) await caches.delete(k); await self.clients.claim(); })()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const big = /\/(tex|models|vendor|img)\//.test(u.pathname);
  e.respondWith((async () => {
    const c = await caches.open(C), old = await c.match(e.request, { ignoreSearch: true });
    if (big && old) return old;
    try { const r = await fetch(e.request, big ? {} : { cache: 'no-cache' }); if (r.ok && r.status === 200) c.put(e.request, r.clone()).catch(() => {}); return r; } catch (x) { if (old) return old; throw x; }
  })());
});
