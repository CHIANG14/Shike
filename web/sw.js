/* 食刻 v2.0.0 PWA service worker: app-shell offline cache + Web Share Target receiver. */
const CACHE = 'shike-pwa-v2.0.0-1';
const SHARE_CACHE = 'shike-share-v1';
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './css/app.css',
  './js/main.js', './js/icons.js', './js/native.js', './js/pwa.js', './js/app.js',
  './js/modules/crypto.js', './js/modules/data.js', './js/modules/export.js',
  './js/modules/charts.js', './js/modules/barcode.js', './js/modules/health.js',
  './js/modules/sync.js', './js/modules/workout-ai.js', './js/modules/coach.js',
  './icons/icon-32.png?v=2', './icons/icon-192.png?v=2', './icons/icon-512.png?v=2',
  './icons/icon-maskable-512.png?v=2', './icons/apple-touch-icon.png?v=2',
  './assets/sample/breakfast.webp', './assets/sample/lunch.webp', './assets/sample/dinner.webp',
  './assets/sample/snack.webp', './assets/sample/scan.webp', './assets/sample/onboarding.webp'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== SHARE_CACHE && k.startsWith('shike-pwa-')).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Web Share Target：接收从系统相册/第三方 App 分享来的餐食或运动截图
  if (req.method === 'POST' && url.origin === self.location.origin && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const formData = await req.formData();
        const file = formData.get('media');
        if (file && typeof file.arrayBuffer === 'function') {
          const cache = await caches.open(SHARE_CACHE);
          await cache.put('./_shared_image', new Response(file, { headers: { 'Content-Type': file.type || 'image/jpeg' } }));
          return Response.redirect('./?shared=1', 303);
        }
      } catch (e) { /* noop */ }
      return Response.redirect('./', 303);
    })());
    return;
  }

  if (req.method !== 'GET' || req.headers.has('range')) return;
  if (url.origin !== self.location.origin) return;
  const scope = new URL(self.registration.scope);
  if (!url.pathname.startsWith(scope.pathname)) return;
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) caches.open(CACHE).then((cache) => cache.put('./index.html', res.clone()));
          return res;
        })
        .catch(() => caches.match('./index.html').then((cached) => cached || caches.match('./')))
    );
    return;
  }
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) caches.open(CACHE).then((cache) => cache.put(req, res.clone()));
        return res;
      });
    })
  );
});
