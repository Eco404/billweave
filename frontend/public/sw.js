const CACHE_NAME = 'billweave-pwa-v2';

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(['/index.html', '/mobile.html', '/manifest.webmanifest', '/pwa-icon.svg'])),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const isMobileEntry = url.pathname.startsWith('/mobile') || url.pathname.startsWith('/m');
        const fallbackEntry = isMobileEntry ? '/mobile.html' : '/index.html';
        try {
          const networkResponse = await fetch(request);
          const cache = await caches.open(CACHE_NAME);
          cache.put(fallbackEntry, networkResponse.clone());
          return networkResponse;
        } catch (_error) {
          return (await caches.match(request)) || (await caches.match(fallbackEntry)) || (await caches.match('/index.html'));
        }
      })(),
    );
    return;
  }

  event.respondWith(
    (async () => {
      const cachedResponse = await caches.match(request);
      if (cachedResponse) {
        return cachedResponse;
      }

      try {
        const networkResponse = await fetch(request);
        const cache = await caches.open(CACHE_NAME);
        cache.put(request, networkResponse.clone());
        return networkResponse;
      } catch (_error) {
        return cachedResponse || Response.error();
      }
    })(),
  );
});
