/* 食刻 PWA service worker: app-shell offline cache. Bump CACHE when web assets change. */
const CACHE = 'shike-pwa-v1.3.0-2';
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './css/app.css', './js/icons.js', './js/native.js', './js/data.js', './js/app.js', './js/pwa.js',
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
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k.startsWith('shike-pwa-')).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // API / cloud requests always go to the network.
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
