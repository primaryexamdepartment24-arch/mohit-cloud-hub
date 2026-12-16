const CACHE_PREFIX = "mohit-cloud-hub-";
const CACHE_NAME = "mohit-cloud-hub-v83-cache-scope";

const FILES = [
  "./",
  "./index.html",
  "./backup-v2-constants.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon.svg"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    try {
      return await fetch(event.request);
    } catch (_networkError) {
      const cache = await caches.open(CACHE_NAME);

      // Ignore query strings (for example analytics parameters) when
      // looking for a previously cached copy of the same static resource.
      const cachedResponse = await cache.match(event.request, {
        ignoreSearch: true
      });

      if (cachedResponse) return cachedResponse;

      // For offline page navigations, fall back to the cached app shell.
      if (event.request.mode === "navigate") {
        const appShellUrl = new URL("./index.html", self.registration.scope);
        const appShell = await cache.match(appShellUrl.href);
        if (appShell) return appShell;
      }

      // respondWith() must always resolve to a valid Response object.
      return new Response("Network unavailable and no cached copy exists.", {
        status: 503,
        statusText: "Service Unavailable",
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store"
        }
      });
    }
  })());
});
