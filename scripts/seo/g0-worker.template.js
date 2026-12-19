// Allowlist only public storefront resources. Never intercept forms or CRM/API requests.
const publicCache = 'primestanki-store-public-v2';
const immutableCache = 'primestanki-store-assets-v2';
const immutableAssets = new Set(/* STORE_IMMUTABLE_ASSETS */[]);
const mediaCache = /* STORE_MEDIA_CACHE */null;
const mediaAssets = new Set(/* STORE_MEDIA_ASSETS */[]);
const mediaCachePrefix = 'primestanki-store-media-v1-';
const publicAssets = new Set([
  '/store/catalog.json', '/store/content.json', '/store/prime-logo.svg',
  '/store/pwa/app.webmanifest', '/store/pwa/icon-180.png', '/store/pwa/icon-192.png', '/store/pwa/icon-512.png',
]);

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  // Keep untouched assets across releases; drop the superseded revisions.
  await caches.delete('primestanki-store-v1').catch(() => {});
  try {
    const cache = await caches.open(immutableCache);
    await Promise.all((await cache.keys()).filter(request => !immutableAssets.has(new URL(request.url).pathname))
      .map(request => cache.delete(request)));
    await Promise.all((await caches.keys()).filter(name => name.startsWith(mediaCachePrefix) && name !== mediaCache)
      .map(name => caches.delete(name)));
  } catch { /* Storage may be unavailable. */ }
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search ||
      request.headers.has('Range') || request.headers.has('Authorization')) return;
  const shell = (url.pathname === '/' || url.pathname === '/store/') &&
    (request.mode === 'navigate' || request.cache === 'force-cache');
  const immutable = immutableAssets.has(url.pathname);
  const media = mediaCache && mediaAssets.has(url.pathname);
  if (!shell && !immutable && !media && !publicAssets.has(url.pathname)) return;

  const load = (async () => {
    const cache = await caches.open(immutable ? immutableCache : media ? mediaCache : publicCache).catch(() => null);
    const cached = await cache?.match(request).catch(() => undefined);
    if (cached && (immutable || media || (request.mode !== 'navigate' && request.cache === 'force-cache'))) return { response: cached };
    try {
      // Stable aliases have a release-scoped cache; on its first miss revalidate the HTTP cache.
      const response = media ? await fetch(request, { cache: 'no-cache' }) : await fetch(request);
      if (response.status >= 500 && cached) return { response: cached };
      const control = response.headers.get('Cache-Control') || '';
      const safe = response.status === 200 && !response.redirected && !/\b(?:private|no-store)\b/i.test(control);
      const write = safe && cache ? cache.put(request, response.clone()).catch(() => {}) : undefined;
      return { response, write };
    } catch (error) {
      if (cached) return { response: cached };
      throw error;
    }
  })();
  event.respondWith(load.then(result => result.response));
  event.waitUntil(load.then(result => result.write).catch(() => {}));
});
