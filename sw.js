const CACHE_NAME = 'quizpilot-v4';
const APP_SHELL = [
  './',
  './index.html',
  './theme.css',
  './styles.css',
  './soundEngine.js',
  './avatar.js',
  './parser.js',
  './ai-studio.js',
  './firebase-sync.js',
  './script.js',
  './arena-runner.js',
  './manifest.json',
  './icon.svg',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => Promise.allSettled(APP_SHELL.map(url => cache.add(url))))
      .then(() => {
        if (!self.registration.active) return self.skipWaiting();
        return undefined;
      })
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  const isNavigation = request.mode === 'navigate';
  const cleanUrl = `${url.origin}${url.pathname}`;

  event.respondWith(
    fetch(request)
      .then(response => {
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then(cache => {
            cache.put(cleanUrl, copy);
          });
        }
        return response;
      })
      .catch(async () => {
        const cached =
          (await caches.match(request, { ignoreSearch: true })) ||
          (await caches.match(cleanUrl, { ignoreSearch: true })) ||
          (isNavigation ? await caches.match('./index.html') : null);
        return cached || Response.error();
      })
  );
});
