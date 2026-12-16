import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";

const serviceWorkerSource = await readFile(new URL("../sw.js", import.meta.url), "utf8");

function createHarness({
  cacheKeys = [],
  cacheEntries = new Map(),
  fetchImpl = async () => ({ source: "network" })
} = {}) {
  const listeners = {};
  const deletedCaches = [];
  const openedCaches = [];
  const precachedFiles = [];
  const cacheMatches = [];
  const cache = {
    addAll: async files => { precachedFiles.push(...files); },
    match: async (request, options) => {
      const requestUrl = typeof request === "string" ? request : request.url;
      const key = options?.ignoreSearch
        ? (() => {
            const parsed = new URL(requestUrl);
            parsed.search = "";
            return parsed.href;
          })()
        : requestUrl;
      cacheMatches.push({ key: requestUrl, options: options ?? null });
      return cacheEntries.get(key) ?? null;
    }
  };
  const caches = {
    keys: async () => cacheKeys,
    delete: async key => {
      deletedCaches.push(key);
      return true;
    },
    open: async name => {
      openedCaches.push(name);
      return cache;
    }
  };
  const self = {
    location: { origin: "https://samadhan.example" },
    registration: { scope: "https://samadhan.example/mohit-cloud-hub/" },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (name, callback) => { listeners[name] = callback; }
  };

  runInNewContext(serviceWorkerSource, {
    self,
    caches,
    URL,
    Promise,
    Response,
    fetch: fetchImpl
  });

  return { listeners, deletedCaches, openedCaches, cacheMatches, precachedFiles };
}

test("install precaches the shared backup V2 constants module", async () => {
  const harness = createHarness();
  let installation;
  harness.listeners.install({ waitUntil: promise => { installation = promise; } });
  await installation;
  assert.deepEqual(harness.openedCaches, ["mohit-cloud-hub-v83-cache-scope"]);
  assert.ok(harness.precachedFiles.includes("./backup-v2-constants.js"));
});

test("activation deletes only older KVS Samadhan cache names", async () => {
  const harness = createHarness({
    cacheKeys: [
      "another-project-cache",
      "mohit-cloud-hub-v80-old",
      "mohit-cloud-hub-v83-cache-scope",
      "mohit-cloud-hub2-unrelated"
    ]
  });
  let activation;
  harness.listeners.activate({ waitUntil: promise => { activation = promise; } });
  await activation;

  assert.deepEqual(harness.deletedCaches, ["mohit-cloud-hub-v80-old"]);
});

test("offline static fallback ignores query strings and stays in the current app cache", async () => {
  const cached = { source: "current-app-cache" };
  const url = "https://samadhan.example/mohit-cloud-hub/index.html?utm_source=test";
  const harness = createHarness({
    cacheEntries: new Map([["https://samadhan.example/mohit-cloud-hub/index.html", cached]]),
    fetchImpl: async () => { throw new Error("offline"); }
  });
  let responsePromise;
  harness.listeners.fetch({
    request: { method: "GET", url, mode: "cors" },
    respondWith: promise => { responsePromise = promise; }
  });

  const response = await responsePromise;
  assert.equal(response, cached);
  assert.deepEqual(harness.openedCaches, ["mohit-cloud-hub-v83-cache-scope"]);
  assert.equal(harness.cacheMatches.length, 1);
  assert.equal(harness.cacheMatches[0].key, url);
  assert.equal(harness.cacheMatches[0].options.ignoreSearch, true);
});

test("offline navigation falls back to the cached app shell", async () => {
  const appShell = { source: "cached-app-shell" };
  const harness = createHarness({
    cacheEntries: new Map([[
      "https://samadhan.example/mohit-cloud-hub/index.html",
      appShell
    ]]),
    fetchImpl: async () => { throw new Error("offline"); }
  });
  let responsePromise;
  harness.listeners.fetch({
    request: {
      method: "GET",
      url: "https://samadhan.example/mohit-cloud-hub/deep-link",
      mode: "navigate"
    },
    respondWith: promise => { responsePromise = promise; }
  });

  const response = await responsePromise;
  assert.equal(response, appShell);
  assert.deepEqual(harness.cacheMatches.map(entry => entry.key), [
    "https://samadhan.example/mohit-cloud-hub/deep-link",
    "https://samadhan.example/mohit-cloud-hub/index.html"
  ]);
});

test("uncached offline GET resolves to a valid non-cacheable 503 Response", async () => {
  const harness = createHarness({
    fetchImpl: async () => { throw new Error("offline"); }
  });
  let responsePromise;
  harness.listeners.fetch({
    request: {
      method: "GET",
      url: "https://samadhan.example/mohit-cloud-hub/missing.js",
      mode: "cors"
    },
    respondWith: promise => { responsePromise = promise; }
  });

  const response = await responsePromise;
  assert.ok(response instanceof Response);
  assert.equal(response.status, 503);
  assert.equal(response.statusText, "Service Unavailable");
  assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("non-GET and cross-origin requests are not intercepted", () => {
  const harness = createHarness();
  let respondWithCalled = false;

  harness.listeners.fetch({
    request: {
      method: "POST",
      url: "https://samadhan.example/mohit-cloud-hub/api",
      mode: "cors"
    },
    respondWith: () => { respondWithCalled = true; }
  });
  harness.listeners.fetch({
    request: {
      method: "GET",
      url: "https://other.example/resource",
      mode: "cors"
    },
    respondWith: () => { respondWithCalled = true; }
  });

  assert.equal(respondWithCalled, false);
  assert.deepEqual(harness.openedCaches, []);
});
