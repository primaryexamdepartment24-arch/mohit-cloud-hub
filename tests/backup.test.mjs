import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { GeoPoint, Timestamp } from 'firebase-admin/firestore';
import {
  decryptText, deserializeFirestore, encryptText, enforceExportSafety, enforceRestoreSafety,
  isDryRun, serializeFirestore, sha256, stableStringify, validateBundle, writeBundle
} from '../scripts/backup-core.mjs';

const key = Buffer.alloc(32, 7).toString('base64');
const otherKey = Buffer.alloc(32, 8).toString('base64');

test('stable JSON sorts object keys and rejects non-JSON values', () => {
  assert.equal(stableStringify({ z: 1, a: 2 }), '{"a":2,"z":1}');
  assert.throws(() => stableStringify(undefined), /not JSON serializable/);
});

test('AES-256-GCM round trip and tamper detection', () => {
  const encrypted = encryptText('backup payload', { BACKUP_ENCRYPTION_KEY: key });
  assert.equal(decryptText(encrypted, { BACKUP_ENCRYPTION_KEY: key }), 'backup payload');
  const envelope = JSON.parse(encrypted);
  envelope.ciphertext = Buffer.alloc(5).toString('base64');
  assert.throws(() => decryptText(JSON.stringify(envelope), { BACKUP_ENCRYPTION_KEY: key }));
  assert.throws(() => decryptText(encrypted, { BACKUP_ENCRYPTION_KEY: otherKey }));
});

test('dry-run and live export guard', () => {
  assert.equal(isDryRun(['node', 'script', '--dry-run'], {}), true);
  assert.throws(() => enforceExportSafety({ dryRun: false, projectId: 'unknown-project', env: {} }), /restricted to the approved staging project/);
  assert.doesNotThrow(() => enforceExportSafety({ dryRun: true, env: {} }));
  assert.throws(() => enforceExportSafety({ dryRun: false, projectId: 'kvs-samadhan-test-src', env: { CONFIRM_LIVE_PROD_BACKUP: 'I_UNDERSTAND_LIVE_PROD' } }), /CONFIRM_STAGING_EXPORT/);
});

test('restore requires only the explicit non-production confirmation and always blocks production/source', () => {
  assert.throws(() => enforceRestoreSafety({
    dryRun: false,
    sourceProjectId: 'mohit-cloud-hub',
    targetProjectId: 'kvs-samadhan-test',
    env: {}
  }), /CONFIRM_NON_PROD_RESTORE/);

  assert.throws(() => enforceRestoreSafety({
    dryRun: false,
    sourceProjectId: 'other-source-project',
    targetProjectId: 'mohit-cloud-hub',
    env: { CONFIRM_NON_PROD_RESTORE: 'I_UNDERSTAND_NON_PROD_RESTORE' }
  }), /Production\/source restore target is blocked/);

  assert.throws(() => enforceRestoreSafety({
    dryRun: false,
    sourceProjectId: 'staging-source-project',
    targetProjectId: 'staging-source-project',
    env: { CONFIRM_NON_PROD_RESTORE: 'I_UNDERSTAND_NON_PROD_RESTORE' }
  }), /Production\/source restore target is blocked/);

  assert.doesNotThrow(() => enforceRestoreSafety({
    dryRun: false,
    sourceProjectId: 'mohit-cloud-hub',
    targetProjectId: 'kvs-samadhan-test',
    env: { CONFIRM_NON_PROD_RESTORE: 'I_UNDERSTAND_NON_PROD_RESTORE' }
  }));
});

test('restore guard blocks production project ID and project number even with non-prod confirmation', () => {
  const confirmation = { CONFIRM_NON_PROD_RESTORE: 'I_UNDERSTAND_NON_PROD_RESTORE' };
  for (const targetProjectId of ['mohit-cloud-hub', '572884166400']) {
    assert.throws(() => enforceRestoreSafety({
      dryRun: false, sourceProjectId: 'separate-source-project', targetProjectId,
      env: confirmation
    }), /Production\/source restore target is blocked/);
  }
});

test('Admin SDK binary Buffer fields round-trip as Buffer values', () => {
  const original = Buffer.from([0, 1, 127, 128, 255]);
  const serialized = serializeFirestore(original);
  const restored = deserializeFirestore(serialized, {}, {});
  assert.equal(Buffer.isBuffer(restored), true);
  assert.deepEqual(restored, original);
});

test('Timestamp, GeoPoint and DocumentReference values round-trip using structural serialization', () => {
  const originalTimestamp = new Timestamp(1765843200, 123456789);
  const originalGeoPoint = new GeoPoint(28.6139, 77.2090);
  const originalReference = {
    path: 'students/student-1',
    id: 'student-1',
    firestore: {},
    collection() {},
    isEqual() { return true; }
  };
  const serialized = serializeFirestore({
    timestamp: originalTimestamp,
    location: originalGeoPoint,
    reference: originalReference
  });
  assert.equal(serialized.timestamp.__finalBackupType, 'timestamp');
  assert.equal(serialized.location.__finalBackupType, 'geopoint');
  assert.equal(serialized.reference.__finalBackupType, 'reference');
  const restored = deserializeFirestore(serialized, {
    doc(documentPath) { return { path: documentPath }; }
  }, { Timestamp, GeoPoint });
  assert.ok(restored.timestamp instanceof Timestamp);
  assert.equal(restored.timestamp.seconds, originalTimestamp.seconds);
  assert.equal(restored.timestamp.nanoseconds, originalTimestamp.nanoseconds);
  assert.ok(restored.location instanceof GeoPoint);
  assert.equal(restored.location.latitude, originalGeoPoint.latitude);
  assert.equal(restored.location.longitude, originalGeoPoint.longitude);
  assert.deepEqual(restored.reference, { path: 'students/student-1' });
});

test('Firestore special values use structural duck-typing and reject invalid Timestamp fields', () => {
  const geoPointLike = Object.assign(Object.create({
    isEqual() { return true; }
  }), { latitude: 28.6139, longitude: 77.2090 });
  const timestampLike = Object.assign(Object.create({
    toDate() { return new Date(0); }
  }), { seconds: 1765843200, nanoseconds: 123456789 });
  const referenceLike = {
    path: 'students/student-2',
    id: 'student-2',
    firestore: {},
    collection() {}
  };

  const serialized = serializeFirestore({
    location: geoPointLike,
    timestamp: timestampLike,
    reference: referenceLike
  });
  assert.equal(serialized.location.__finalBackupType, 'geopoint');
  assert.equal(serialized.timestamp.__finalBackupType, 'timestamp');
  assert.equal(serialized.reference.__finalBackupType, 'reference');

  const restored = deserializeFirestore(serialized, {
    doc(documentPath) { return { path: documentPath }; }
  }, { Timestamp, GeoPoint });
  assert.ok(restored.timestamp instanceof Timestamp);
  assert.equal(restored.timestamp.seconds, timestampLike.seconds);
  assert.equal(restored.timestamp.nanoseconds, timestampLike.nanoseconds);
  assert.ok(restored.location instanceof GeoPoint);
  assert.equal(restored.location.latitude, geoPointLike.latitude);
  assert.equal(restored.location.longitude, geoPointLike.longitude);
  assert.deepEqual(restored.reference, { path: 'students/student-2' });

  const invalidTimestamp = Object.assign(Object.create({
    toDate() { return new Date(0); }
  }), { seconds: Infinity, nanoseconds: 0 });
  const invalidGeoPoint = Object.assign(Object.create({
    isEqual() { return true; }
  }), { latitude: Infinity, longitude: 77.2090 });
  const invalidSerialized = serializeFirestore({
    timestamp: invalidTimestamp,
    location: invalidGeoPoint
  });
  assert.notEqual(invalidSerialized.timestamp.__finalBackupType, 'timestamp');
  assert.equal(invalidSerialized.timestamp.seconds.__finalBackupType, 'number');
  assert.notEqual(invalidSerialized.location.__finalBackupType, 'geopoint');
  assert.equal(invalidSerialized.location.latitude.__finalBackupType, 'number');
});

test('reserved type marker in ordinary user data round-trips safely', () => {
  const original = { __finalBackupType: 'date', value: 'this is ordinary user text' };
  const serialized = serializeFirestore(original);
  assert.equal(serialized.__finalBackupType, 'map');
  const restored = deserializeFirestore(serialized, {}, {});
  assert.deepEqual(restored, original);
});

test('bundle is encrypted, atomic, authenticated and validates counts and hashes', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'final-backup-'));
  const dir = path.join(root, 'bundle');
  try {
    await writeBundle({
      outputDir: dir, sourceProjectId: 'mohit-cloud-hub',
      generatedAt: '2026-12-16T00:00:00.000Z',
      collections: [
        { path: 'students', documents: [
          { path: 'students/a', data: { name: 'A' } },
          { path: 'students/b', data: { name: 'B' } }
        ] },
        { path: 'students/a/notes', documents: [
          { path: 'students/a/notes/n1', data: { note: 'nested record' } }
        ] }
      ],
      env: { BACKUP_ENCRYPTION_KEY: key }
    });
    const result = await validateBundle(dir, { BACKUP_ENCRYPTION_KEY: key });
    assert.equal(result.records.length, 3);
    assert.equal(result.manifest.collections.students.documentCount, 2);
    assert.equal(result.manifest.collections['students/a/notes'].documentCount, 1);
    assert.match(result.manifest.collections.students.sha256, /^[a-f0-9]{64}$/);
    await assert.rejects(validateBundle(dir, { BACKUP_ENCRYPTION_KEY: otherKey }));
    await assert.rejects(writeBundle({
      outputDir: dir, sourceProjectId: 'mohit-cloud-hub', collections: [],
      env: { BACKUP_ENCRYPTION_KEY: key }
    }), /already exists/);

    const manifestPath = path.join(dir, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    delete manifest.collections.students;
    await fs.writeFile(manifestPath, JSON.stringify(manifest));
    await assert.rejects(validateBundle(dir, { BACKUP_ENCRYPTION_KEY: key }), /Manifest authentication failed/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('bundle rejects corrupted encrypted .json.enc bytes before decrypting', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'final-backup-corrupt-'));
  const dir = path.join(root, 'bundle');
  try {
    await writeBundle({
      outputDir: dir, sourceProjectId: 'source-project',
      collections: [{ path: 'students', documents: [{ path: 'students/a', data: { name: 'A' } }] }],
      env: { BACKUP_ENCRYPTION_KEY: key }
    });
    const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
    const entry = manifest.collections.students;
    assert.match(entry.fileSha256, /^[a-f0-9]{64}$/);
    const encryptedPath = path.join(dir, entry.file);
    const encrypted = await fs.readFile(encryptedPath);
    encrypted[0] ^= 0xff;
    await fs.writeFile(encryptedPath, encrypted);
    assert.notEqual(sha256(await fs.readFile(encryptedPath, 'utf8')), entry.fileSha256);
    await assert.rejects(
      validateBundle(dir, { BACKUP_ENCRYPTION_KEY: key }),
      /Encrypted file SHA-256 mismatch: students/
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('bundle rejects invalid collection/document paths and duplicate records', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'final-backup-invalid-'));
  try {
    await assert.rejects(writeBundle({
      outputDir: path.join(root, 'bad-collection'), sourceProjectId: 'p',
      collections: [{ path: 'students/a', documents: [] }],
      env: { BACKUP_ENCRYPTION_KEY: key }
    }), /Invalid collection path/);
    await assert.rejects(writeBundle({
      outputDir: path.join(root, 'bad-docs'), sourceProjectId: 'p',
      collections: [{ path: 'students', documents: [
        { path: 'students/a', data: { name: 'A' } },
        { path: 'students/a', data: { name: 'duplicate' } }
      ] }],
      env: { BACKUP_ENCRYPTION_KEY: key }
    }), /Invalid or duplicate document path/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('export and restore CLI --dry-run subprocesses do not load credentials or write to Firestore', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'final-backup-cli-dry-run-'));
  const bundleDir = path.join(root, 'bundle');
  const exportOutputDir = path.join(root, 'export-output-must-not-exist');
  const cleanEnv = {
    PATH: process.env.PATH || '',
    BACKUP_ENCRYPTION_KEY: key
  };
  try {
    await writeBundle({
      outputDir: bundleDir, sourceProjectId: 'source-project',
      collections: [{ path: 'students', documents: [{ path: 'students/a', data: { name: 'A' } }] }],
      env: { BACKUP_ENCRYPTION_KEY: key }
    });
    const exportResult = spawnSync(process.execPath, [
      new URL('../scripts/export-firestore.mjs', import.meta.url).pathname, '--dry-run'
    ], {
      encoding: 'utf8',
      env: { PATH: cleanEnv.PATH, FIRESTORE_SOURCE_PROJECT_ID: 'demo-kvs-samadhan', BACKUP_OUTPUT_DIR: exportOutputDir },
      timeout: 15000
    });
    assert.equal(exportResult.status, 0, exportResult.stderr || exportResult.stdout);
    assert.match(exportResult.stdout, /DRY-RUN PASS: configuration validated/);
    await assert.rejects(fs.stat(exportOutputDir), { code: 'ENOENT' });

    const verifyResult = spawnSync(process.execPath, [
      new URL('../scripts/verify-backup.mjs', import.meta.url).pathname,
      bundleDir, '--dry-run'
    ], {
      encoding: 'utf8',
      env: { ...cleanEnv, BACKUP_INPUT_DIR: bundleDir },
      timeout: 15000
    });
    assert.equal(verifyResult.status, 0, verifyResult.stderr || verifyResult.stdout);
    assert.match(verifyResult.stdout, /PASS: manifest, encryption, collection counts and SHA-256 verified/);

    const restoreResult = spawnSync(process.execPath, [
      new URL('../scripts/restore-firestore.mjs', import.meta.url).pathname,
      bundleDir, '--dry-run'
    ], {
      encoding: 'utf8',
      env: { ...cleanEnv, BACKUP_INPUT_DIR: bundleDir },
      timeout: 15000
    });
    assert.equal(restoreResult.status, 0, restoreResult.stderr || restoreResult.stdout);
    assert.match(restoreResult.stdout, /DRY-RUN PASS/);
    assert.match(restoreResult.stdout, /Firestore was not initialized and no writes occurred/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('manifest rejects invalid metadata', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'final-backup-invalid-manifest-'));
  try {
    await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({
      schemaVersion: 1, generatedAt: 'now', sourceProjectId: 'p',
      collections: { students: { documentCount: -1, sha256: sha256('x'), file: '../bad.json.enc' } }
    }));
    await assert.rejects(validateBundle(dir, { BACKUP_ENCRYPTION_KEY: key }));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
