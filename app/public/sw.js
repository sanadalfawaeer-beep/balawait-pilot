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
  const title = data.title || 'طلبك جاهز ☕';
  const options = {
    body: data.body || 'طلبك جاهز — تفضل عالكاونتر',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    tag: data.tag || 'balawait-order',
    renotify: true,
    requireInteraction: true,
    dir: 'rtl',
    lang: 'ar',
    data: { url: data.url || '/' }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || '/';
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
      if (self.clients.openWindow) await self.clients.openWindow(targetUrl);
    })()
  );
});
