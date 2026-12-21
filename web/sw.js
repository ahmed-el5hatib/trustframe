/* Caches the Python runtime and this page's files so a second visit starts instantly. */
const VERSION = "tf-web-1.0.8";
const RUNTIME_CACHE = `${VERSION}-runtime`;
const PAGE_CACHE = `${VERSION}-page`;

const PRECACHE = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js?v=1.0.8",
  "./model.js?v=1.0.8",
  "./pdf.js",
  "./worker.js",
  "./light.js?v=1.0.7",
  "./light-rules.json",
  "./sample-photo.jpg",
  "./sample-photo-recompressed.jpg",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PAGE_CACHE);
    await cache.addAll(PRECACHE).catch(() => {});
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((name) => !name.startsWith(VERSION)).map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response && response.ok && response.status === 200) {
    cache.put(request, response.clone());
  }
  return response;
}

async function networkFirst(request) {
  const cache = await caches.open(PAGE_CACHE);
  try {
    const response = await fetch(request);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    const hit = await cache.match(request);
    if (hit) return hit;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (url.hostname === "cdn.jsdelivr.net") {
    event.respondWith(cacheFirst(request, RUNTIME_CACHE));
    return;
  }
  if (url.origin === self.location.origin) {
    if (/sample-photo/.test(url.pathname)) {
      event.respondWith(cacheFirst(request, PAGE_CACHE));
      return;
    }
    event.respondWith(networkFirst(request));
  }
});
