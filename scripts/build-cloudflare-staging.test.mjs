import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, cpSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const buildScript = join(repoRoot, 'scripts', 'build-cloudflare-staging.mjs');
const production = {
  apiKey: 'AIzaSyCTEL8sfT9FsHZoe3CjmdZB-CSp4PlzvbU',
  authDomain: 'mohit-cloud-hub.firebaseapp.com',
  projectId: 'mohit-cloud-hub',
  storageBucket: 'mohit-cloud-hub.firebasestorage.app',
  messagingSenderId: '572884166400',
  appId: '1:572884166400:web:e7b98b87cce0bb921ff5e5',
  measurementId: 'G-DQNVHLFPQE',
  googleOAuthClientId: '572884166400-8iq062j9np0orf0nv30aaejk13rqeb0c.apps.googleusercontent.com',
  googlePickerApiKey: 'AIzaSyCqWNDhZm69MlOHj3c-e6F_fOj0wZU7KVc',
  adminUid: 'mOg50zvwuFSDOldEtBM8AtwNhdB3',
};
const staging = {
  apiKey: 'AIza0123456789ABCDEFGHIJKLMNOPQRSTUVWXY',
  authDomain: 'kvs-samadhan-staging.firebaseapp.com',
  projectId: 'kvs-samadhan-staging',
  storageBucket: 'kvs-samadhan-staging.firebasestorage.app',
  messagingSenderId: '123456789012',
  appId: '1:123456789012:web:abcdef0123456789',
  googleOAuthClientId: '123456789012-abcdef0123456789.apps.googleusercontent.com',
  googlePickerApiKey: 'AIzaBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB',
  adminUid: 'staging-admin-uid-0000000000000001',
};
const envNames = {
  apiKey: 'KVS_STAGING_FIREBASE_API_KEY',
  authDomain: 'KVS_STAGING_FIREBASE_AUTH_DOMAIN',
  projectId: 'KVS_STAGING_FIREBASE_PROJECT_ID',
  storageBucket: 'KVS_STAGING_FIREBASE_STORAGE_BUCKET',
  messagingSenderId: 'KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID',
  appId: 'KVS_STAGING_FIREBASE_APP_ID',
  googleOAuthClientId: 'KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID',
  googlePickerApiKey: 'KVS_STAGING_GOOGLE_PICKER_API_KEY',
  adminUid: 'KVS_STAGING_ADMIN_UID',
};
const assets = ['index.html', 'backup-v2-constants.js', '_headers', 'manifest.webmanifest', 'sw.js', 'icon.svg', 'icon-192.png', 'icon-512.png'];
const sha256 = value => createHash('sha256').update(value).digest('hex');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'kvs-staging-build-'));
  mkdirSync(join(root, 'scripts'));
  cpSync(buildScript, join(root, 'scripts', 'build-cloudflare-staging.mjs'));
  writeFileSync(join(root, 'backup-v2-constants.js'), 'globalThis.KVS_SAMADHAN_BACKUP_V2 = {};');
  const html = '<!doctype html><a href="https://primaryexamdepartment24-arch.github.io/mohit-cloud-hub/">production app</a><script>const firebaseConfig = { ' +
    Object.entries(production).filter(([k]) => ['apiKey','authDomain','projectId','storageBucket','messagingSenderId','appId','measurementId'].includes(k)).map(([k,v]) => k + ': "' + v + '"').join(', ') +
    ' };\nconst DRIVE_OAUTH_CLIENT_ID = "' + production.googleOAuthClientId + '";\nconst ADMIN_UID = "' + production.adminUid + '";\nwindow.google.picker.PickerBuilder().setDeveloperKey("' + production.googlePickerApiKey + '");</script>';
  writeFileSync(join(root, 'index.html'), html);
  for (const name of assets.slice(1)) writeFileSync(join(root, name), Buffer.from(name === 'sw.js' ? 'const CACHE_PREFIX = "mohit-cloud-hub-";\\nconst CACHE_NAME = "mohit-cloud-hub-v1-cache-scope";' : 'fixture:' + name));
  return { root, html };
}
function run(root, config = staging) {
  const env = { ...process.env };
  for (const name of Object.values(envNames)) delete env[name];
  if (config) for (const [key, envName] of Object.entries(envNames)) env[envName] = config[key];
  return spawnSync(process.execPath, [join(root, 'scripts', 'build-cloudflare-staging.mjs')], { cwd: root, env, encoding: 'utf8' });
}
function cleanup(root) { rmSync(root, { recursive: true, force: true }); }

test('missing staging configuration fails closed before dist changes', () => {
  const f = fixture();
  try { const r = run(f.root, null); assert.notEqual(r.status, 0); assert.match(r.stderr, /complete staging Firebase.*configuration/); assert.equal(existsSync(join(f.root, 'dist')), false); }
  finally { cleanup(f.root); }
});
test('invalid staging API key fails closed', () => {
  const f = fixture();
  try { const r = run(f.root, { ...staging, apiKey: 'invalid' }); assert.notEqual(r.status, 0); assert.match(r.stderr, /invalid format/); }
  finally { cleanup(f.root); }
});
test('production project identifiers cannot be supplied as staging config', () => {
  const f = fixture();
  try { const r = run(f.root, { ...staging, projectId: production.projectId }); assert.notEqual(r.status, 0); assert.match(r.stderr, /must not identify the production project/); }
  finally { cleanup(f.root); }
});
test('production OAuth client, Picker key, and Admin UID cannot be reused', () => {
  for (const key of ['googleOAuthClientId', 'googlePickerApiKey', 'adminUid']) {
    const f = fixture();
    try {
      const r = run(f.root, { ...staging, [key]: production[key] });
      assert.notEqual(r.status, 0, key);
      assert.match(r.stderr, /must be separate from production/);
      assert.equal(existsSync(join(f.root, 'dist')), false);
    } finally { cleanup(f.root); }
  }
});
test('full output leak scan rejects production markers and preserves previous dist', () => {
  const f = fixture();
  try {
    mkdirSync(join(f.root, 'dist'));
    writeFileSync(join(f.root, 'dist', 'keep.txt'), 'previous-good-build');
    writeFileSync(join(f.root, 'sw.js'), 'const CACHE_PREFIX = "mohit-cloud-hub-";\nconst CACHE_NAME = "mohit-cloud-hub-v1-cache-scope"; // 572884166400');
    const r = run(f.root);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /production identifier remains in dist candidate file: sw.js/);
    assert.equal(readFileSync(join(f.root, 'dist', 'keep.txt'), 'utf8'), 'previous-good-build');
  } finally { cleanup(f.root); }
});
test('valid complete staging configuration completes the build', () => {
  const f = fixture();
  try { const r = run(f.root); assert.equal(r.status, 0, r.stderr || r.stdout); assert.match(r.stdout, /PASS/); }
  finally { cleanup(f.root); }
});
test('generated dist/index.html contains all staging config and no production identifiers', () => {
  const f = fixture();
  try {
    assert.equal(run(f.root).status, 0);
    const output = readFileSync(join(f.root, 'dist/index.html'), 'utf8');
    const firebaseConfig = output.match(/const\s+firebaseConfig\s*=\s*\{[\s\S]*?\}\s*;/)?.[0] ?? '';
    assert.ok(firebaseConfig);
    for (const key of ['apiKey','authDomain','projectId','storageBucket','messagingSenderId','appId']) assert.ok(firebaseConfig.includes(staging[key]));
    for (const key of ['apiKey','authDomain','projectId','storageBucket','messagingSenderId','appId','measurementId']) assert.equal(firebaseConfig.includes(production[key]), false);
    assert.ok(output.includes(staging.googleOAuthClientId));
    assert.ok(output.includes(staging.googlePickerApiKey));
    assert.ok(output.includes(staging.adminUid));
    assert.ok(output.includes('https://kvs-samadhan-staging.pages.dev/'));
    assert.equal(output.includes('https://primaryexamdepartment24-arch.github.io/mohit-cloud-hub/'), false);
    assert.equal(output.includes(production.googleOAuthClientId), false);
    assert.equal(output.includes(production.googlePickerApiKey), false);
    assert.equal(output.includes(production.adminUid), false);
    assert.equal(firebaseConfig.includes('G-DQNVHLFPQE'), false);
  } finally { cleanup(f.root); }
});
test('source index.html remains completely unchanged', () => {
  const f = fixture();
  try { assert.equal(run(f.root).status, 0); assert.deepEqual(readFileSync(join(f.root, 'index.html')), Buffer.from(f.html)); }
  finally { cleanup(f.root); }
});
test('six unchanged assets remain byte-identical and Service Worker cache namespace is staging-only', () => {
  const f = fixture();
  try {
    assert.equal(run(f.root).status, 0);
    for (const name of assets.filter(name => !['index.html','sw.js'].includes(name))) {
      assert.equal(sha256(readFileSync(join(f.root, name))), sha256(readFileSync(join(f.root, 'dist', name))), name);
    }
    const sw = readFileSync(join(f.root, 'dist', 'sw.js'), 'utf8');
    assert.ok(sw.includes('kvs-samadhan-staging-'));
    assert.equal(sw.includes('mohit-cloud-hub'), false);
  }
  finally { cleanup(f.root); }
});
