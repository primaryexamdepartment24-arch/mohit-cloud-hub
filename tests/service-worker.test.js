import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";

const serviceWorkerSource = await readFile(new URL("../sw.js", import.meta.url), "utf8");

function createHarness({cacheKeys = [], fetchImpl = async () => ({source:"network"})} = {}) {
  const listeners = {};
  const deletedCaches = [];
  const openedCaches = [];
  const appCacheMatches = [];
  const globalCacheMatches = [];
  const cachedResponse = {source:"current-app-cache"};
  const appCache = {
    addAll: async () => {},
    match: async request => {
      appCacheMatches.push(request.url);
      return cachedResponse;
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
      return appCache;
    },
    match: async request => {
      globalCacheMatches.push(request.url);
      return {source:"another-app-cache"};
    }
  };
  const self = {
    location: {origin:"https://samadhan.example"},
    clients: {claim: async () => {}},
    skipWaiting: async () => {},
    addEventListener: (name, callback) => { listeners[name] = callback; }
  };

  runInNewContext(serviceWorkerSource, {
    self,
    caches,
    URL,
    Promise,
    fetch: fetchImpl
  });

  return {
    listeners,
    deletedCaches,
    openedCaches,
    appCacheMatches,
    globalCacheMatches,
    cachedResponse
  };
}

test("activation deletes only older KVS Samadhan cache names", async () => {
  const harness = createHarness({
    cacheKeys: [
      "another-project-cache",
      "mohit-cloud-hub-v80-old",
      "mohit-cloud-hub-v82-cache-scope",
      "mohit-cloud-hub2-unrelated"
    ]
  });
  let activation;
  harness.listeners.activate({waitUntil: promise => { activation = promise; }});
  await activation;

  assert.deepEqual(harness.deletedCaches, ["mohit-cloud-hub-v80-old"]);
});

test("offline fallback looks only inside the current KVS Samadhan cache", async () => {
  const harness = createHarness({
    fetchImpl: async () => { throw new Error("offline"); }
  });
  let responsePromise;
  harness.listeners.fetch({
    request: {
      method: "GET",
      url: "https://samadhan.example/mohit-cloud-hub/index.html"
    },
    respondWith: promise => { responsePromise = promise; }
  });

  const response = await responsePromise;
  assert.equal(response, harness.cachedResponse);
  assert.deepEqual(harness.openedCaches, ["mohit-cloud-hub-v82-cache-scope"]);
  assert.deepEqual(harness.appCacheMatches, ["https://samadhan.example/mohit-cloud-hub/index.html"]);
  assert.deepEqual(harness.globalCacheMatches, []);
});
