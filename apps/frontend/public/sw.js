// IronWatch app service worker: shows alert notifications and an offline page.
// Pages and data always come from the network (they are live); nothing else is cached.
const CACHE = 'iw-shell-1';
const OFFLINE = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, '/icons/icon-192.png', '/icons/badge-96.png'])));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE)));
});

/** Only IronWatch's own pages may be opened from a notification. */
function safeUrl(url) {
  try {
    const u = new URL(url || '/alerts', self.location.origin);
    return u.origin === self.location.origin ? u.href : new URL('/alerts', self.location.origin).href;
  } catch {
    return new URL('/alerts', self.location.origin).href;
  }
}

self.addEventListener('push', (event) => {
  let d = {};
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { body: event.data ? event.data.text() : '' };
  }
  const critical = d.severity === 'CRITICAL';
  event.waitUntil(
    self.registration.showNotification(d.title || 'IronWatch', {
      body: d.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: d.tag,
      renotify: !!d.tag,
      // A critical alert stays on screen until someone looks at it
      requireInteraction: critical,
      vibrate: critical ? [200, 100, 200, 100, 400] : [150],
      timestamp: Date.now(),
      data: { url: safeUrl(d.url) },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (open) {
        return open
          .focus()
          .then((w) => w.navigate(url))
          .catch(() => self.clients.openWindow(url));
      }
      return self.clients.openWindow(url);
    }),
  );
});
