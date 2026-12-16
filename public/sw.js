// Minimal service worker: makes the site installable and shows the home page when offline.
// Only page loads are handled (network first); scores and sign-in always go to the network.
const CACHE = 'kys-v1';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.add('/'))); self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
// Phone notifications: show them, and open the right page when tapped
self.addEventListener('push', (e) => {
  const m = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(m.title || 'Kalika Mata Yuva Sports Club', {
    body: m.body || '', icon: '/icons/icon-192.png', badge: '/icons/favicon-48.png', data: { url: m.url || '/me/' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || '/me/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((ws) => {
    const w = ws.find((c) => 'focus' in c);
    return w ? w.navigate(url).then((c) => c && c.focus()) : self.clients.openWindow(url);
  }));
});
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => caches.match('/')));
});
