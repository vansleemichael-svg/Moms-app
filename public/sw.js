self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Show the default text below.
  }
  event.waitUntil(self.registration.showNotification(message.title || 'You have a bill coming up', {
    body: message.body || 'Open the app to see it.',
    tag: message.tag,
    icon: './icons/icon-192.png',
    badge: './icons/badge-96.png',
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return windows.length ? windows[0].focus() : self.clients.openWindow('./');
  })());
});
