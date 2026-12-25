/* 全球旅遊互動行程規劃地圖 — Service Worker (v1.3.10) */
const APP_CACHE = 'global-trip-app-v14';
const CDN_CACHE = 'global-trip-cdn-v1';
const TILE_CACHE = 'global-trip-tiles-v1';
const MAX_TILES = 400;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/apple-touch-icon-167.png',
  './icons/apple-touch-icon-152.png',
  './icons/favicon-32.png'
];

const NETWORK_ONLY_HOSTS = [
  'firestore.googleapis.com',
  'firebase.googleapis.com',
  'firebaseinstallations.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
  'firebaseapp.com',
  'web.app',
  'router.project-osrm.org',
  'nominatim.openstreetmap.org',
  'overpass-api.de',
  'overpass.kumi.systems',
  'open.er-api.com',
  'script.google.com',
  'script.googleusercontent.com'
];

const TILE_HOSTS = [
  'mt0.google.com',
  'mt1.google.com',
  'mt2.google.com',
  'mt3.google.com',
  'basemaps.cartocdn.com',
  'tile.openstreetmap.org',
  'server.arcgisonline.com'
];

const CDN_HOSTS = [
  'unpkg.com',
  'cdn.tailwindcss.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'www.gstatic.com'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_CACHE)
      .then((cache) => Promise.allSettled(
        APP_SHELL_ASSETS.map((url) => cache.add(new Request(url, { cache: 'reload' })))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([APP_CACHE, CDN_CACHE, TILE_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !validCaches.has(k)).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (event.data.type === 'CLEAR_TILE_CACHE') {
    event.waitUntil(
      caches.delete(TILE_CACHE).then(() => {
        if (event.ports && event.ports[0]) event.ports[0].postMessage({ cleared: true });
      })
    );
  } else if (event.data.type === 'GET_CACHE_STATS') {
    event.waitUntil(
      Promise.all([
        caches.open(TILE_CACHE).then((c) => c.keys()).then((k) => k.length),
        caches.open(CDN_CACHE).then((c) => c.keys()).then((k) => k.length),
        caches.open(APP_CACHE).then((c) => c.keys()).then((k) => k.length)
      ]).then(([tiles, cdn, app]) => {
        if (event.ports && event.ports[0]) event.ports[0].postMessage({ tiles, cdn, app });
      })
    );
  }
});

async function trimTileCache() {
  const cache = await caches.open(TILE_CACHE);
  const keys = await cache.keys();
  if (keys.length > MAX_TILES) {
    await Promise.all(keys.slice(0, keys.length - MAX_TILES).map((k) => cache.delete(k)));
  }
}

function hostMatches(hostname, list) {
  return list.some((h) => hostname === h || hostname.endsWith('.' + h));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;
  if (hostMatches(url.hostname, NETWORK_ONLY_HOSTS)) return;

  if (hostMatches(url.hostname, TILE_HOSTS)) {
    event.respondWith(
      caches.open(TILE_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && (res.status === 200 || res.type === 'opaque')) {
            cache.put(req, res.clone());
            trimTileCache();
          }
          return res;
        } catch (err) {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  if (hostMatches(url.hostname, CDN_HOSTS)) {
    event.respondWith(
      caches.open(CDN_CACHE).then(async (cache) => {
        const cached = await cache.match(req);
        const net = fetch(req).then((res) => {
          if (res && (res.status === 200 || res.type === 'opaque')) cache.put(req, res.clone());
          return res;
        }).catch(() => null);
        return cached || (await net) || Response.error();
      })
    );
    return;
  }

  if (url.origin === self.location.origin && req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(APP_CACHE).then((c) => c.put('./index.html', copy));
        }
        return res;
      }).catch(async () => {
        const cache = await caches.open(APP_CACHE);
        return (await cache.match(req, { ignoreSearch: true })) ||
               (await cache.match('./index.html', { ignoreSearch: true })) ||
               (await cache.match('./', { ignoreSearch: true })) ||
               Response.error();
      })
    );
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.open(APP_CACHE).then(async (cache) => {
        const cached = await cache.match(req, { ignoreSearch: true });
        const net = fetch(req).then((res) => {
          if (res && res.status === 200) cache.put(req, res.clone());
          return res;
        }).catch(() => null);
        return cached || (await net) || Response.error();
      })
    );
  }
});
