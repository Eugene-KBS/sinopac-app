/* 永豐帳務 1.1.0 preview service worker (lives at /next/; cache names sp-next-*, it only ever deletes sp-next-*): caches the app shell only (never api.github.com, never data), shows push
   notifications, opens the app when one is tapped, and sets the app badge. */
const CACHE = 'sp-next-1.1.0-1';
const ASSETS = ['./', 'index.html', 'app.js', 'crypto.js', 'style.css', 'manifest.webmanifest', 'demo-data.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k.startsWith('sp-next-')).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;       // never touch api.github.com
  if (!u.pathname.startsWith(new URL('./', self.registration.scope).pathname) || u.pathname.includes('/_local/')) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => {
    if (hit) {                                                                          // cache-first, refresh in background
      fetch(e.request).then((res) => { if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res)); }).catch(() => {});
      return hit;
    }
    return fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match('index.html'));
  }));
});
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: '永豐帳務', body: e.data ? e.data.text() : '' }; }
  const title = d.title || '永豐帳務';
  const opts = { body: d.body || '', tag: d.tag || 'sp', renotify: true, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png',
    data: { url: d.url || './' } };
  const jobs = [self.registration.showNotification(title, opts)];          // iOS requires a visible notification for every push
  if (typeof d.badge === 'number' && self.navigator && 'setAppBadge' in self.navigator) {
    jobs.push((d.badge ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge()).catch(() => {}));
  }
  e.waitUntil(Promise.all(jobs));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope);
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) { if (c.url.startsWith(self.registration.scope)) return c.focus(); }
    return self.clients.openWindow(target.href);
  }));
});
