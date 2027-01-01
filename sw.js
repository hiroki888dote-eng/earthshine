// 電波の弱い所でも開けるように、一度読んだファイルを端末に取っておく係
//   プログラムは「新しい物を先に取りに行く」、大きな画像や模型は「取っておいた物を先に使う」
const C = 'tsukitabi-7';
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

// ---- 旅の知らせ：係から届いた知らせを、通知として画面に出す ----
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data.json(); } catch { /* 中身が読めなくても、必ず何か出す */ }
  e.waitUntil(self.registration.showNotification(d.title || 'Earthshine', { body: d.body || '旅に動きがありました。', icon: 'icon-192.png', badge: 'icon-192.png', tag: 'trip-' + (d.k || 'x'), lang: 'ja', data: { k: d.k, t: d.t } }));
});
// 通知を押したら、アプリを開いてその場面へ
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const d = e.notification.data || {};
  e.waitUntil((async () => {
    const c = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).find((x) => x.url.startsWith(self.registration.scope));
    if (c) { c.postMessage({ scene: d.k }); await c.focus().catch(() => {}); return; }
    await self.clients.openWindow('./index.html' + (d.k && d.k !== 'test' ? '#scene=' + d.k : ''));
  })());
});
