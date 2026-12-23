/**
 * sw.js — Privacy-First Service Worker for Family Tree Studio PWA.
 * Caches ONLY public app shell assets for fast repeat loads & offline demo viewing.
 * NEVER caches /api/ routes or private vault payloads (strict zero-leakage boundary!).
 */

const CACHE_NAME = 'fts-shell-v3-24-6';
const SHELL_ASSETS = [
  './',
  './index.html',
  './guide.html',
  './styles.css',
  './manifest.webmanifest',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Strict privacy rule: never intercept or cache /api/ endpoints or cross-origin requests
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;

  // Network-first for HTML & JS so live updates arrive immediately, falling back to cache offline
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok && res.type === 'basic') {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
