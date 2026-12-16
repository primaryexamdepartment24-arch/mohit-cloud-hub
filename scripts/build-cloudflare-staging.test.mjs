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
const productionKey = 'AIzaSyCTEL8sfT9FsHZoe3CjmdZB-CSp4PlzvbU';
const validStagingKey = 'AIza0123456789ABCDEFGHIJKLMNOPQRSTUVWXY';
const assets = ['index.html', 'backup-v2-constants.js', '_headers', 'manifest.webmanifest', 'sw.js', 'icon.svg', 'icon-192.png', 'icon-512.png'];
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'kvs-staging-build-'));
  mkdirSync(join(root, 'scripts'));
  cpSync(buildScript, join(root, 'scripts', 'build-cloudflare-staging.mjs'));
  writeFileSync(join(root, 'backup-v2-constants.js'), 'globalThis.KVS_SAMADHAN_BACKUP_V2 = {};');
  const html = `<!doctype html><script>const firebaseConfig = { apiKey: "${productionKey}", authDomain: "mohit-cloud-hub.firebaseapp.com", projectId: "mohit-cloud-hub", storageBucket: "mohit-cloud-hub.firebasestorage.app" };</script>`;
  writeFileSync(join(root, 'index.html'), html);
  for (const name of assets.slice(1)) writeFileSync(join(root, name), Buffer.from(`fixture:${name}`));
  return { root, html };
}
function run(root, key) {
  const env = { ...process.env };
  delete env.KVS_STAGING_FIREBASE_API_KEY;
  if (key !== undefined) env.KVS_STAGING_FIREBASE_API_KEY = key;
  return spawnSync(process.execPath, [join(root, 'scripts', 'build-cloudflare-staging.mjs')], { cwd: root, env, encoding: 'utf8' });
}
function cleanup(root) { rmSync(root, { recursive: true, force: true }); }

test('1. missing staging key fails closed', () => {
  const f = fixture();
  try { const r = run(f.root); assert.notEqual(r.status, 0); assert.match(r.stderr, /missing or invalid/); assert.equal(existsSync(join(f.root, 'dist')), false); }
  finally { cleanup(f.root); }
});
test('2. invalid staging key fails closed', () => {
  const f = fixture();
  try { const r = run(f.root, 'not-a-valid-key'); assert.notEqual(r.status, 0); assert.match(r.stderr, /missing or invalid/); assert.equal(existsSync(join(f.root, 'dist')), false); }
  finally { cleanup(f.root); }
});
test('3. valid staging key completes the build', () => {
  const f = fixture();
  try { const r = run(f.root, validStagingKey); assert.equal(r.status, 0, r.stderr || r.stdout); assert.match(r.stdout, /PASS/); }
  finally { cleanup(f.root); }
});
test('4. generated dist/index.html contains the staging key', () => {
  const f = fixture();
  try { assert.equal(run(f.root, validStagingKey).status, 0); assert.ok(readFileSync(join(f.root, 'dist/index.html'), 'utf8').includes(validStagingKey)); }
  finally { cleanup(f.root); }
});
test('5. source index.html remains completely unchanged', () => {
  const f = fixture();
  try { const before = readFileSync(join(f.root, 'index.html')); assert.equal(run(f.root, validStagingKey).status, 0); assert.deepEqual(readFileSync(join(f.root, 'index.html')), before); assert.equal(readFileSync(join(f.root, 'index.html'), 'utf8'), f.html); }
  finally { cleanup(f.root); }
});
test('6. production API key is absent from generated dist/index.html', () => {
  const f = fixture();
  try { assert.equal(run(f.root, validStagingKey).status, 0); assert.equal(readFileSync(join(f.root, 'dist/index.html'), 'utf8').includes(productionKey), false); }
  finally { cleanup(f.root); }
});
test('7. other seven whitelisted assets are byte-identical', () => {
  const f = fixture();
  try { assert.equal(run(f.root, validStagingKey).status, 0); for (const name of assets.slice(1)) assert.equal(sha256(readFileSync(join(f.root, name))), sha256(readFileSync(join(f.root, 'dist', name))), name); }
  finally { cleanup(f.root); }
});
