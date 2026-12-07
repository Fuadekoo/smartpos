/**
 * Service worker: lets the POS open and reload without a connection, once it
 * has been loaded online at least once.
 *
 *  - App files (/_next/static/…): cache first. Their names change with every
 *    build, so a cached file is always the right one.
 *  - Pages and other same-origin files: network first, falling back to the
 *    cached copy when offline (any cached page of the app as a last resort;
 *    the app routes on the client).
 *  - The API (/api/…) is never cached: data stays live, and offline sales are
 *    queued by the app itself (localStorage) and synced when the server is back.
 */
const VERSION = "v1";
const CACHE = `smartpos-${VERSION}`;
const START_PAGES = ["/", "/pos/", "/login/"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => Promise.allSettled(START_PAGES.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith("smartpos-") && k !== CACHE).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

/** The page sends the files it already loaded, so they are available offline at once. */
self.addEventListener("message", (event) => {
  if (event.data?.type !== "CACHE_URLS" || !Array.isArray(event.data.urls)) return;
  const urls = event.data.urls.filter((u) => {
    try {
      const url = new URL(u, self.location.origin);
      return url.origin === self.location.origin && !url.pathname.startsWith("/api/");
    } catch {
      return false;
    }
  });
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) =>
        Promise.allSettled(urls.map((u) => cache.match(u).then((hit) => hit || cache.add(u)))),
      ),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(cacheFirst(request));
    return;
  }
  event.respondWith(networkFirst(request));
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (res.ok) cache.put(request, res.clone());
  return res;
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (res.ok && res.type === "basic") cache.put(request, res.clone());
    return res;
  } catch (error) {
    const hit =
      (await cache.match(request)) || (await cache.match(request, { ignoreSearch: true }));
    if (hit) return hit;
    if (request.mode === "navigate") {
      // The app routes on the client: any of its pages can start it.
      for (const page of ["/pos/", "/"]) {
        const shell = await cache.match(page);
        if (shell) return shell;
      }
    }
    throw error;
  }
}
