/* Nexus Maps — Service Worker offline-first.
   Favoris et signalements restent dans localStorage, jamais dans ce cache. */
const VERSION = 'v22';
const SHELL_CACHE = 'nexus-shell-' + VERSION;
const RUNTIME_CACHE = 'nexus-runtime-' + VERSION;

const SHELL = [
  './',
  './index.html',
  './style.css?v=20',
  './improvements.css?v=22',
  './config.js?v=22',
  './icons.js?v=20',
  './space.js?v=20',
  './store.js?v=20',
  './busengine.js?v=20',
  './gtfsrt.js?v=22',
  './realtime.js?v=22',
  './routing.js?v=20',
  './improvements.js?v=21',
  './app.js?v=22',
  './i18n.js?v=22',
  './icon.svg',
  './manifest.json',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => Promise.allSettled(SHELL.map(url => cache.add(url))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(key => key !== SHELL_CACHE && key !== RUNTIME_CACHE)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function cachable(request) {
  return request.method === 'GET' && /^https?:/.test(request.url);
}
function isLiveOrSearch(url) {
  return /data\.gouv\.fr|corsproxy\.io|allorigins\.win|workers\.dev|photon\.komoot\.io|overpass|routing\.openstreetmap\.de/.test(url.hostname);
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (!cachable(request)) return;
  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;

  // Temps réel, recherche et itinéraires : toujours réseau, jamais cache.
  if (isLiveOrSearch(url)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const fresh = await fetch(request);
        if (fresh?.ok) cache.put('./index.html', fresh.clone()).catch(() => {});
        return fresh;
      } catch {
        return await cache.match('./index.html') || await cache.match('./') ||
          new Response('Hors-ligne', { status: 503, statusText: 'Offline' });
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(sameOrigin ? SHELL_CACHE : RUNTIME_CACHE);
    const cached = await cache.match(request);
    const network = fetch(request).then(response => {
      if (response && (response.ok || response.type === 'opaque')) {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    }).catch(() => null);
    if (cached) return cached;
    const response = await network;
    return response || new Response('Hors-ligne', { status: 503, statusText: 'Offline' });
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});
