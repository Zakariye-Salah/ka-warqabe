const CACHE_VERSION = 'kw-finance-shell-v14';
const APP_BASE = new URL('./', self.registration.scope);
const APP_INDEX = new URL('index.html', APP_BASE).toString();
const APP_SHELL = [
  'index.html', 'manifest.webmanifest', 'css/styles.css',
  'js/app.js', 'js/auth.js', 'js/firebase.js', 'js/firebase-sdk.js', 'js/icons.js', 'js/data.js',
  'js/views.js', 'js/i18n.js', 'js/calculations.js', 'js/ui.js', 'js/xlsx-export.js', 'js/xlsx-import.js',
  'js/password-policy.js', 'js/offline-cache.js', 'js/device-accounts.js', 'js/device-avatar.js', 'assets/finance-mark.svg',
  'assets/icon-192.png', 'assets/icon-512.png'
].map((path) => new URL(path, APP_BASE).toString());

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => name.startsWith('kw-finance-') && name !== CACHE_VERSION).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Navigation: try network first, keep the application shell usable offline.
  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        const cache = await caches.open(CACHE_VERSION);
        await cache.put(APP_INDEX, fresh.clone());
        return fresh;
      } catch {
        return (await caches.match(APP_INDEX)) || Response.error();
      }
    })());
    return;
  }

  // Cache same-origin app assets and remote Firebase SDK modules for repeat/offline launches.
  const localAsset = url.origin === self.location.origin && url.pathname.startsWith(new URL('./', APP_BASE).pathname)
    && /\.(?:js|css|svg|png|webmanifest|woff2?)$/i.test(url.pathname);
  const firebaseSdk = (url.hostname === 'www.gstatic.com' && url.pathname.startsWith('/firebasejs/13.5.1/')) || url.hostname === 'esm.sh';
  if (localAsset || firebaseSdk) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(request, { ignoreSearch: true });
      // Keep a deterministic cache-first response for static assets. The cache
      // version changes with releases, so a new service worker downloads the
      // refreshed shell during installation instead of refreshing inside a
      // fetch event after its extendable lifetime may have closed.
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && (response.ok || response.type === 'opaque')) await cache.put(request, response.clone());
        return response;
      } catch {
        return Response.error();
      }
    })());
  }
});
