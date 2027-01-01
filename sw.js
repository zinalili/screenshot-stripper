const CACHE_NAME = 'screenshot-stripper-v7';
const SHARE_CACHE = 'screenshot-share-temp';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icon-512.png',
  './icon.svg'
];

function sharedImageKey() {
  return new URL('./shared-image', self.registration.scope).href;
}

function sharedErrorKey() {
  return new URL('./shared-error', self.registration.scope).href;
}

function detectImageMime(buffer, fileName = '', reportedType = '') {
  const b = new Uint8Array(buffer);
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b.length >= 12 && b[0] === 0x00 && b[1] === 0x00 && b[2] === 0x00 && b[3] === 0x0c &&
      b[4] === 0x4a && b[5] === 0x58 && b[6] === 0x4c && b[7] === 0x20) return 'image/jxl';
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0x0a) return 'image/jxl';
  if (b.length >= 2 && b[0] === 0x42 && b[1] === 0x4d) return 'image/bmp';
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
    if (['heic', 'heix', 'mif1', 'msf1'].includes(brand)) return 'image/heic';
  }
  const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
  const map = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif', jxl: 'image/jxl', svg: 'image/svg+xml' };
  if (map[ext]) return map[ext];
  if (reportedType && reportedType.startsWith('image/') && reportedType !== 'image/*') return reportedType;
  return 'application/octet-stream';
}

async function notifyClients(payload) {
  const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  for (const client of list) client.postMessage(payload);
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(ASSETS.map(async (asset) => {
      try {
        const url = new URL(asset, self.registration.scope).href;
        // Bypass GitHub Pages HTTP cache so updated index.html is always fetched
        const resp = await fetch(new Request(url, { cache: 'reload' }));
        if (resp && resp.ok) await cache.put(url, resp);
      } catch (_) {}
    }));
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

  // 1. Intercept Android Web Share Target POST
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      const ts = Date.now();
      const redirectUrl = new URL('./?shared=1&t=' + ts, self.registration.scope).href;
      const shareCache = await caches.open(SHARE_CACHE);

      try {
        const formData = await event.request.formData();
        let sharedFile = formData.get('shared_image');
        if (!sharedFile || typeof sharedFile === 'string' || sharedFile.size === 0) {
          for (const [, value] of formData.entries()) {
            if (value && typeof value !== 'string' && value.size > 0) {
              sharedFile = value;
              break;
            }
          }
        }

        if (!sharedFile || typeof sharedFile === 'string') {
          await shareCache.put(
            sharedErrorKey(),
            new Response(JSON.stringify({ message: 'No image file received in share request.' }), {
              headers: { 'Content-Type': 'application/json' }
            })
          );
          await notifyClients({ type: 'SHARED_IMAGE_ERROR', message: 'No image file received.' });
          return Response.redirect(redirectUrl, 303);
        }

        const buffer = await sharedFile.arrayBuffer();
        const mimeType = detectImageMime(buffer, sharedFile.name || '', sharedFile.type || '');
        await shareCache.delete(sharedErrorKey());
        await shareCache.put(
          sharedImageKey(),
          new Response(buffer, {
            headers: {
              'Content-Type': mimeType,
              'X-Shared-Name': encodeURIComponent(sharedFile.name || 'shared-image'),
              'X-Shared-Original-Type': sharedFile.type || 'empty'
            }
          })
        );

        await notifyClients({
          type: 'SHARED_IMAGE_READY',
          fileName: sharedFile.name || 'shared-image',
          mimeType,
          timestamp: ts
        });
      } catch (err) {
        const msg = err && err.message ? err.message : 'Failed to parse shared payload.';
        await shareCache.put(
          sharedErrorKey(),
          new Response(JSON.stringify({ message: msg }), {
            headers: { 'Content-Type': 'application/json' }
          })
        );
        await notifyClients({ type: 'SHARED_IMAGE_ERROR', message: msg });
      }

      // Absolute URL required by strict Fetch spec
      return Response.redirect(redirectUrl, 303);
    })());
    return;
  }

  if (event.request.method !== 'GET') return;

  // 2. Network-first for HTML navigations so stale index.html never gets stuck
  if (event.request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const indexUrl = new URL('./index.html', self.registration.scope).href;
      try {
        const fresh = await fetch(event.request);
        if (fresh && fresh.ok) await cache.put(indexUrl, fresh.clone());
        return fresh;
      } catch (_) {
        return (
          (await cache.match(indexUrl)) ||
          (await cache.match(new URL('./', self.registration.scope).href)) ||
          (await cache.match(event.request, { ignoreSearch: true }))
        );
      }
    })());
    return;
  }

  // 3. Cache-first for static assets
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    try {
      const resp = await fetch(event.request);
      if (resp && resp.status === 200) {
        await cache.put(event.request, resp.clone());
      }
      return resp;
    } catch (_) {
      return Response.error();
    }
  })());
});