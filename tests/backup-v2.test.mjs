import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import '../backup-v2-constants.js';
import { deserializeFirestore, encryptText, manifestMacV1, sha256, stableStringify, validateBundle, writeBundle } from '../scripts/backup-core.mjs';

const BACKUP_V2 = globalThis.KVS_SAMADHAN_BACKUP_V2;

const raw = Buffer.alloc(32, 41);
const env = { BACKUP_ENCRYPTION_KEY: raw.toString('base64') };
const wrongEnv = { BACKUP_ENCRYPTION_KEY: Buffer.alloc(32, 42).toString('base64') };

test('V2 bundle derives separate HKDF encryption and manifest authentication keys', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'backup-v2-'));
  const dir = path.join(root, 'bundle');
  try {
    const manifest = await writeBundle({ outputDir: dir, sourceProjectId: 'synthetic-source',
      collections: [{ path: 'students', documents: [{ path: 'students/a', data: { name: 'Synthetic' } }] }], env });
    assert.equal(manifest.schemaVersion, 2);
    assert.equal(manifest.keyDerivation, 'HKDF-SHA-256');
    assert.equal(manifest.keyDerivationVersion, 2);
    assert.equal(Buffer.from(manifest.kdfSalt, 'base64').length, 16);
    const envelope = JSON.parse(await fs.readFile(path.join(dir, manifest.collections.students.file), 'utf8'));
    assert.equal(envelope.formatVersion, 2);
    assert.deepEqual((await validateBundle(dir, env)).records[0].data, { name: 'Synthetic' });
    await assert.rejects(validateBundle(dir, wrongEnv), /Manifest authentication failed/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('V2 manifest signature verifies with Web Crypto HKDF/HMAC', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'backup-v2-webcrypto-'));
  const dir = path.join(root, 'bundle');
  try {
    const manifest = await writeBundle({ outputDir: dir, sourceProjectId: 'synthetic-source', collections: [], env });
    const { manifestHmacSha256, ...unsigned } = manifest;
    const salt = Buffer.from(manifest.kdfSalt, 'base64');
    const imported = await crypto.webcrypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
    const hmacKey = await crypto.webcrypto.subtle.deriveKey({
      name: 'HKDF', hash: 'SHA-256', salt,
      info: new TextEncoder().encode('KVS-SAMADHAN-FINAL-BACKUP-MANIFEST-HMAC-V2\0')
    }, imported, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['verify']);
    const signature = Uint8Array.from(manifestHmacSha256.match(/.{2}/g), p => parseInt(p, 16));
    const canonical = new TextEncoder().encode(stableStringify(unsigned));
    assert.equal(await crypto.webcrypto.subtle.verify('HMAC', hmacKey, signature, canonical), true,
      'browser Web Crypto accepts an authentic V2 manifest');

    const tampered = { ...unsigned, sourceProjectId: 'tampered-source' };
    assert.equal(await crypto.webcrypto.subtle.verify('HMAC', hmacKey, signature,
      new TextEncoder().encode(stableStringify(tampered))), false,
      'browser Web Crypto rejects a manifest after metadata tampering');

    const wrongImported = await crypto.webcrypto.subtle.importKey('raw', Buffer.alloc(32, 42),
      'HKDF', false, ['deriveKey']);
    const wrongHmacKey = await crypto.webcrypto.subtle.deriveKey({
      name: 'HKDF', hash: 'SHA-256', salt,
      info: new TextEncoder().encode('KVS-SAMADHAN-FINAL-BACKUP-MANIFEST-HMAC-V2\0')
    }, wrongImported, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['verify']);
    assert.equal(await crypto.webcrypto.subtle.verify('HMAC', wrongHmacKey, signature, canonical), false,
      'browser Web Crypto rejects a manifest with the wrong master key');
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('V2 rejects modified manifest metadata and encrypted bytes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'backup-v2-tamper-'));
  const dir = path.join(root, 'bundle');
  try {
    await writeBundle({ outputDir: dir, sourceProjectId: 'synthetic-source',
      collections: [{ path: 'students', documents: [{ path: 'students/a', data: { name: 'Synthetic' } }] }], env });
    const mp = path.join(dir, 'manifest.json');
    const original = JSON.parse(await fs.readFile(mp, 'utf8'));
    await fs.writeFile(mp, JSON.stringify({ ...original, sourceProjectId: 'tampered-source' }));
    await assert.rejects(validateBundle(dir, env), /Manifest authentication failed/);
    await fs.writeFile(mp, JSON.stringify(original));
    const fp = path.join(dir, original.collections.students.file);
    const bytes = await fs.readFile(fp); bytes[bytes.length - 2] ^= 1; await fs.writeFile(fp, bytes);
    await assert.rejects(validateBundle(dir, env), /Encrypted file SHA-256 mismatch/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('V1 authenticated bundles remain readable', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'backup-v1-'));
  const dir = path.join(root, 'bundle');
  try {
    await fs.mkdir(dir);
    const payload = stableStringify({ collectionPath: 'students', documents: [{ path: 'students/legacy-1', data: { legacy: true } }] });
    const encrypted = encryptText(payload, env);
    const file = 'collection-' + crypto.createHash('sha256').update('students').digest('hex').slice(0, 20) + '.json.enc';
    await fs.writeFile(path.join(dir, file), encrypted);
    const unsigned = { schemaVersion: 1, generatedAt: '2026-12-16T00:00:00.000Z', sourceProjectId: 'legacy-source',
      collections: { students: { documentCount: 1, sha256: sha256(payload), file } } };
    const manifest = { ...unsigned, manifestHmacSha256: manifestMacV1(unsigned, env) };
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
    const result = await validateBundle(dir, env);
    assert.equal(result.manifest.schemaVersion, 1);
    assert.deepEqual(result.records[0].data, { legacy: true });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});


test('DocumentReference deserialization rejects malformed and non-document paths before db.doc', () => {
  let calls = 0;
  const db = { doc(path) { calls += 1; return { path }; } };
  for (const path of ['', '/students/a', 'students', 'students//a', 'students/../a', 'students/a/']) {
    assert.throws(() => deserializeFirestore({ __finalBackupType: 'reference', path }, db, {}),
      /Invalid tagged DocumentReference path/);
  }
  assert.equal(calls, 0);
  assert.deepEqual(deserializeFirestore({ __finalBackupType: 'reference', path: 'students/a' }, db, {}),
    { path: 'students/a' });
  assert.equal(calls, 1);
});


test('browser uploader verifies V2 manifest HMAC before any Drive OAuth or write path', async () => {
  const html = await fs.readFile(new URL('../index.html', import.meta.url), 'utf8');
  const start = html.indexOf('async function uploadEncryptedProjectBackup()');
  const end = html.indexOf('const encryptedBackupUploadButton', start);
  assert.ok(start >= 0 && end > start);
  const uploader = html.slice(start, end);
  const verifyAt = uploader.indexOf('crypto.subtle.verify("HMAC"');
  const oauthAt = uploader.indexOf('getAttendanceDriveToken(');
  const driveLookupAt = uploader.indexOf('getDoc(doc(db, "driveConnections"');
  assert.ok(verifyAt >= 0 && oauthAt > verifyAt && driveLookupAt > verifyAt);
  assert.match(uploader, /Manifest HMAC verification failed/);
  assert.ok(uploader.includes('globalThis.KVS_SAMADHAN_BACKUP_V2.manifestHkdfInfo'));
  const slash = String.fromCharCode(92);
  const manifestInfo = 'MANIFEST-HMAC-V2' + slash + '0';
  const doubleEscapedManifestInfo = 'MANIFEST-HMAC-V2' + slash + slash + '0';
  assert.ok(uploader.includes(manifestInfo), 'browser HKDF info label matches the Node V2 derivation domain');
  assert.ok(!uploader.includes(doubleEscapedManifestInfo), 'browser HKDF info label must not contain a literal backslash-zero');
  assert.equal(BACKUP_V2.manifestHkdfInfo, manifestInfo.replace('MANIFEST-HMAC-V2', 'KVS-SAMADHAN-FINAL-BACKUP-MANIFEST-HMAC-V2'));
  assert.equal(BACKUP_V2.isEncryptedCollectionFilename('collection-0123456789abcdefabcd.json.enc'), true);
  for (const invalid of ['collection-0123456789abcdefabcdXjsonXenc', 'collection-0123456789abcdefabcd.jsonXenc', 'collection-0123456789abcdefabcdXjson.enc', 'collection-0123456789abcdefabcg.json.enc', '../collection-0123456789abcdefabcd.json.enc']) {
    assert.equal(BACKUP_V2.isEncryptedCollectionFilename(invalid), false, 'reject invalid encrypted filename: ' + invalid);
  }
  const escapedDot = slash + '.';
  const filenamePattern = 'isEncryptedCollectionFilename(name)';
  const doubleEscapedDot = slash + slash + '.';
  const doubleEscapedFilenamePattern = '/^collection-[a-f0-9]{20}' + doubleEscapedDot + 'json' + doubleEscapedDot + 'enc$/';
  assert.ok(uploader.includes(filenamePattern), 'browser uploader uses shared encrypted filename validator');
  assert.ok(!uploader.includes(doubleEscapedFilenamePattern), 'filename regex must not require literal backslashes');
  assert.match(uploader, /keyInput\.value = ""/);
  assert.doesNotMatch(uploader, /localStorage|sessionStorage/);
});
