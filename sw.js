const CACHE_NAME = 'screenshot-stripper-v5';
const SHARE_CACHE = 'screenshot-share-temp';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Cache each asset individually so one hiccup never breaks offline caching
    await Promise.all(
      ASSETS.map(async (url) => {
        try {
          const resp = await fetch(new Request(url, { cache: 'reload' }));
          if (resp && resp.ok) {
            await cache.put(url, resp);
          }
        } catch (err) {
          // Ignore individual fetch error during install
        }
      })
    );
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((key) => key !== CACHE_NAME && key !== SHARE_CACHE)
        .map((key) => caches.delete(key))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // 1. Intercept Android Share Target POST request (works both online & offline)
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

  // 2. Navigation requests (opening PWA or redirecting from share-target): Cache-first with offline fallback
  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cachedPage =
        (await cache.match('./index.html')) ||
        (await cache.match('./')) ||
        (await cache.match(event.request, { ignoreSearch: true }));

      if (cachedPage) {
        // Refresh cache in background when online
        fetch(event.request)
          .then((fresh) => {
            if (fresh && fresh.ok) cache.put('./index.html', fresh.clone());
          })
          .catch(() => {});
        return cachedPage;
      }

      try {
        const networkResp = await fetch(event.request);
        if (networkResp && networkResp.ok) {
          await cache.put('./index.html', networkResp.clone());
        }
        return networkResp;
      } catch (err) {
        return new Response('Offline — open once while online to cache app.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain' }
        });
      }
    })());
    return;
  }

  // 3. Static assets (manifest, icons, etc.): Cache-first, fallback to network
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;

    try {
      const networkResp = await fetch(event.request);
      if (networkResp && networkResp.ok) {
        await cache.put(event.request, networkResp.clone());
      }
      return networkResp;
    } catch (err) {
      return (await cache.match('./index.html')) || Response.error();
    }
  })());
});
