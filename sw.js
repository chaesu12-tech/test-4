const CACHE_NAME = 'ai-control-tower-v5';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css?v=5',
  './app.js?v=5',
  './manifest.webmanifest',
  './icons/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never cache Gemini API calls
  if (url.hostname.includes('generativelanguage.googleapis.com')) {
    return;
  }

  // Network-first for same-origin app shell so updates deploy cleanly on GitHub Pages
  if (url.origin === self.location.origin) {
    const networkFetch = request.mode === 'navigate'
      ? fetch(request, { cache: 'no-cache' })
      : fetch(request);

    event.respondWith(
      networkFetch
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request))
    );
  }
});
