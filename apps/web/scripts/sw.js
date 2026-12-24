// Built by scripts/precache.mjs, which fills in the file list and version.
const CACHE = 'krikbuzz-__VERSION__';
const FILES = __FILES__;

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api') || url.pathname === '/ws') return;
  if (e.request.mode === 'navigate') {
    // Pages: newest version first, saved copy when there is no network.
    e.respondWith(fetch(e.request).catch(async () => (await caches.match(url.pathname.startsWith('/match/') ? '/match/demo' : '/')) ?? Response.error()));
    return;
  }
  e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request)));
});
self.addEventListener('push', (e) => {
  const d = e.data?.json() ?? {};
  e.waitUntil(self.registration.showNotification(d.title ?? 'Wicket!', { body: d.body, icon: '/icon-192.png', badge: '/icon-192.png', tag: 'wicket', renotify: true, data: { url: d.url ?? '/match/demo' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => list.find((c) => new URL(c.url).pathname === e.notification.data.url)?.focus() ?? self.clients.openWindow(e.notification.data.url)));
});
