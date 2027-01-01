const CACHE_NAME = 'screenshot-stripper-v6';
const SHARE_CACHE = 'screenshot-share-temp';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME && key !== SHARE_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // 1. Exact working Share Target handler from v4
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const formData = await event.request.formData();
        let sharedFile = formData.get('shared_image');

        if (!sharedFile || typeof sharedFile === 'string') {
          for (const [, value] of formData.entries()) {
            if (value && typeof value !== 'string' && value.size > 0) {
              sharedFile = value;
              break;
            }
          }
        }

        if (sharedFile && typeof sharedFile !== 'string') {
          const mimeType =
            sharedFile.type && sharedFile.type.startsWith('image/')
              ? sharedFile.type
              : 'image/png';
          const buffer = await sharedFile.arrayBuffer();
          const shareCache = await caches.open(SHARE_CACHE);
          await shareCache.put(
            './shared-image',
            new Response(buffer, {
              headers: { 'Content-Type': mimeType }
            })
          );
        }
      } catch (err) {
        // Ignore malformed share payloads
      }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }

  if (event.request.method !== 'GET') return;

  // 2. Cache-first for all GET requests (including ./, ./?shared=1, ./index.html, icons)
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      });
    }).catch(() => caches.match('./index.html'))
  );
});
