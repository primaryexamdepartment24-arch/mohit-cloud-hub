import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runStagingBuild } from "./build-cloudflare-staging.mjs";

const prod = {
  apiKey: "AIza" + "P".repeat(35),
  authDomain: "production.firebaseapp.com",
  projectId: "production-project",
  storageBucket: "production-project.firebasestorage.app",
  sender: "572884166400",
  appId: "1:572884166400:web:abcdef123456",
  measurementId: "G-PRODUCTION123",
  adminUid: "mOg50zvwuFSDOldEtBM8AtwNhdB3",
  oauth: "572884166400-production.apps.googleusercontent.com",
  pickerKey: "AIza" + "Q".repeat(35),
  pagesUrl: "https://primaryexamdepartment24-arch.github.io/mohit-cloud-hub/"
};

function env(overrides = {}) {
  return {
    KVS_STAGING_FIREBASE_API_KEY: "AIza" + "S".repeat(35),
    KVS_STAGING_FIREBASE_AUTH_DOMAIN: "synthetic-staging.firebaseapp.com",
    KVS_STAGING_FIREBASE_PROJECT_ID: "synthetic-staging-project",
    KVS_STAGING_FIREBASE_STORAGE_BUCKET: "synthetic-staging-project.firebasestorage.app",
    KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID: "999000111222",
    KVS_STAGING_FIREBASE_APP_ID: "1:999000111222:web:abcdef987654",
    KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID: "999000111222-synthetic.apps.googleusercontent.com",
    KVS_STAGING_GOOGLE_PICKER_API_KEY: "AIza" + "T".repeat(35),
    NODE_VERSION: process.versions.node.split(".")[0],
    ...overrides
  };
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kvs-staging-test-"));
  const sourceHtmlPath = path.join(root, "index.html");
  const finalDistDir = path.join(root, "dist");
  const sourceHtml = [
    '<!doctype html><html><head></head><body>',
    '<a href="' + prod.pagesUrl + '">Production</a>',
    '<script type="module">',
    'const firebaseConfig = {',
    '  apiKey: "' + prod.apiKey + '",',
    '  authDomain: "' + prod.authDomain + '",',
    '  projectId: "' + prod.projectId + '",',
    '  storageBucket: "' + prod.storageBucket + '",',
    '  messagingSenderId: "' + prod.sender + '",',
    '  appId: "' + prod.appId + '",',
    '  measurementId: "' + prod.measurementId + '"',
    '};',
    'const ADMIN_UID = "' + prod.adminUid + '";',
    'const DRIVE_OAUTH_CLIENT_ID = "' + prod.oauth + '";',
    'const picker = new google.picker.PickerBuilder().setDeveloperKey("' + prod.pickerKey + '");',
    '</script></body></html>'
  ].join("\n");
  fs.writeFileSync(sourceHtmlPath, sourceHtml);
  for (const name of ["backup-v2-constants.js", "_headers", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"]) {
    fs.writeFileSync(path.join(root, name), "synthetic asset " + name);
  }
  fs.writeFileSync(path.join(root, "sw.js"),
    'const CACHE_PREFIX = "mohit-cloud-hub-";\n' +
    'const CACHE_NAME = "mohit-cloud-hub-v83-cache-scope";\n');
  return { root, sourceHtmlPath, finalDistDir, sourceHtml };
}

test("injects all Staging config, removes Production markers, and isolates SW cache", () => {
  const f = fixture();
  const e = env();
  const result = runStagingBuild({ env: e, sourceHtmlPath: f.sourceHtmlPath, finalDistDir: f.finalDistDir });
  const html = fs.readFileSync(result.distIndexPath, "utf8");
  assert.equal(result.bootstrapFailClosed, true);
  assert.equal(result.sourceUnchanged, true);
  assert.equal(result.fileCount, 8);
  assert.equal(fs.readFileSync(f.sourceHtmlPath, "utf8"), f.sourceHtml);
  for (const key of [
    e.KVS_STAGING_FIREBASE_API_KEY, e.KVS_STAGING_FIREBASE_AUTH_DOMAIN,
    e.KVS_STAGING_FIREBASE_PROJECT_ID, e.KVS_STAGING_FIREBASE_STORAGE_BUCKET,
    e.KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID, e.KVS_STAGING_FIREBASE_APP_ID,
    e.KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID, e.KVS_STAGING_GOOGLE_PICKER_API_KEY
  ]) assert.ok(html.includes(key), "missing Staging value " + key);
  for (const value of Object.values(prod)) assert.ok(!html.includes(value), "Production value leaked: " + value);
  assert.match(html, /const ADMIN_UID = ""/);
  assert.ok(html.includes("https://kvs-samadhan-staging.pages.dev/"));
  assert.doesNotMatch(html, /measurementId\s*:/);
  const worker = fs.readFileSync(path.join(f.finalDistDir, "sw.js"), "utf8");
  assert.ok(worker.includes('const CACHE_PREFIX = "synthetic-staging-project-"'));
  assert.ok(worker.includes('const CACHE_NAME = "synthetic-staging-project-v83-cache-scope"'));
  assert.ok(!worker.includes("mohit-cloud-hub-"));
  assert.deepEqual(fs.readdirSync(f.finalDistDir).sort(), [
    "_headers", "backup-v2-constants.js", "icon-192.png", "icon-512.png",
    "icon.svg", "index.html", "manifest.webmanifest", "sw.js"
  ]);
});

test("only injects an explicitly supplied Staging Admin UID", () => {
  const f = fixture();
  const result = runStagingBuild({
    env: env({ KVS_STAGING_ADMIN_UID: "synthetic-staging-admin-uid" }),
    sourceHtmlPath: f.sourceHtmlPath,
    finalDistDir: f.finalDistDir
  });
  const html = fs.readFileSync(result.distIndexPath, "utf8");
  assert.equal(result.bootstrapFailClosed, false);
  assert.match(html, /const ADMIN_UID = "synthetic-staging-admin-uid"/);
});

test("missing required variables fail before touching existing dist", () => {
  const f = fixture();
  fs.mkdirSync(f.finalDistDir);
  fs.writeFileSync(path.join(f.finalDistDir, "keep.txt"), "EXISTING_DIST_MUST_SURVIVE");
  assert.throws(() => runStagingBuild({
    env: env({ KVS_STAGING_FIREBASE_APP_ID: "" }),
    sourceHtmlPath: f.sourceHtmlPath,
    finalDistDir: f.finalDistDir
  }), /Missing required staging variable/);
  assert.equal(fs.readFileSync(path.join(f.finalDistDir, "keep.txt"), "utf8"), "EXISTING_DIST_MUST_SURVIVE");
});

test("missing source mapping fails closed and preserves existing dist", () => {
  const f = fixture();
  fs.mkdirSync(f.finalDistDir);
  fs.writeFileSync(path.join(f.finalDistDir, "keep.txt"), "SAFE");
  fs.writeFileSync(f.sourceHtmlPath, f.sourceHtml.replace("setDeveloperKey", "setOtherKey"));
  assert.throws(() => runStagingBuild({
    env: env(),
    sourceHtmlPath: f.sourceHtmlPath,
    finalDistDir: f.finalDistDir
  }), /Google Picker developer key/);
  assert.equal(fs.readFileSync(path.join(f.finalDistDir, "keep.txt"), "utf8"), "SAFE");
});

test("rejects unsafe Admin UID characters before HTML injection", () => {
  const f = fixture();
  assert.throws(() => runStagingBuild({
    env: env({ KVS_STAGING_ADMIN_UID: 'safe";globalThis.pwned=true;//' }),
    sourceHtmlPath: f.sourceHtmlPath,
    finalDistDir: f.finalDistDir
  }), /KVS_STAGING_ADMIN_UID is invalid/);
  assert.equal(fs.existsSync(f.finalDistDir), false);
});

test("rejects Production Admin UID and invalid Pages URL", () => {
  const f = fixture();
  assert.throws(() => runStagingBuild({
    env: env({ KVS_STAGING_ADMIN_UID: prod.adminUid }),
    sourceHtmlPath: f.sourceHtmlPath,
    finalDistDir: f.finalDistDir
  }), /Production Admin UID/);
  assert.throws(() => runStagingBuild({
    env: env({ CF_PAGES_URL: "https://example.com/" }),
    sourceHtmlPath: f.sourceHtmlPath,
    finalDistDir: f.finalDistDir
  }), /CF_PAGES_URL/);
});
