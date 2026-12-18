/* Retired preview: unregister this worker and clear the preview caches (the root worker owns sp-app-*). */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('sp-next-')).map((k) => caches.delete(k))))
    .then(() => self.registration.unregister()));
});
