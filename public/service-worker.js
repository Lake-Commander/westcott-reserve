self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    payload = { body: event.data?.text() || '' };
  }

  const title = payload.title || 'Westcott Reserve';
  const options = {
    body: payload.body || payload.message || '',
    icon: '/app-icon.png',
    badge: '/app-icon.png',
    data: payload.data || { url: '/' },
    tag: 'westcott-reserve-alert',
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const requestedUrl = event.notification.data?.url || '/';
  const targetUrl = new URL(requestedUrl, self.location.origin);
  const safeUrl = targetUrl.origin === self.location.origin
    ? targetUrl.href
    : self.location.origin;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if (new URL(client.url).origin === self.location.origin) {
          if (client.url !== safeUrl && 'navigate' in client) client.navigate(safeUrl);
          return client.focus();
        }
      }
      return self.clients.openWindow(safeUrl);
    })
  );
});
