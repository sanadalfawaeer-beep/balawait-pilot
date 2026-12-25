'use strict';

/* BalaWait service worker: shows the ready push notification and focuses/opens the order page. */

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const icon = data.icon || '/icons/icon-192.png';
  const title = data.title || 'طلبك جاهز ☕';
  const options = {
    body: data.body || 'طلبك جاهز — تفضل عالكاونتر',
    icon,
    badge: data.badge || icon,
    tag: data.tag || 'balawait-order',
    renotify: true,
    requireInteraction: true,
    vibrate: [180, 90, 180, 90, 260],
    dir: data.dir === 'ltr' ? 'ltr' : 'rtl',
    lang: data.lang === 'en' ? 'en' : 'ar',
    data: { url: data.url || '/' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
  const absoluteUrl = new URL(targetUrl, self.location.origin).href;
  event.waitUntil(
    (async () => {
      const clientList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of clientList) {
        try {
          if (client.url.includes(targetUrl)) {
            await client.focus();
            return;
          }
        } catch {}
      }
      if (self.clients.openWindow) await self.clients.openWindow(absoluteUrl);
    })()
  );
});
