import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  decryptText, encryptText, enforceExportSafety, enforceRestoreSafety,
  isDryRun, sha256, stableStringify, validateBundle, writeBundle
} from '../scripts/backup-core.mjs';

const key = Buffer.alloc(32, 7).toString('base64');

test('stable JSON sorts object keys', () => {
  assert.equal(stableStringify({ z: 1, a: 2 }), '{"a":2,"z":1}');
});

test('AES-256-GCM round trip and tamper detection', () => {
  const encrypted = encryptText('backup payload', { BACKUP_ENCRYPTION_KEY: key });
  assert.equal(decryptText(encrypted, { BACKUP_ENCRYPTION_KEY: key }), 'backup payload');
  const envelope = JSON.parse(encrypted);
  envelope.ciphertext = Buffer.alloc(5).toString('base64');
  assert.throws(() => decryptText(JSON.stringify(envelope), { BACKUP_ENCRYPTION_KEY: key }));
});

test('dry-run and live export guard', () => {
  assert.equal(isDryRun(['node', 'script', '--dry-run'], {}), true);
  assert.throws(() => enforceExportSafety({ dryRun: false, env: {} }), /Refusing live execution/);
  assert.doesNotThrow(() => enforceExportSafety({ dryRun: true, env: {} }));
  assert.doesNotThrow(() => enforceExportSafety({ dryRun: false, env: { CONFIRM_LIVE_PROD_BACKUP: 'I_UNDERSTAND_LIVE_PROD' } }));
});

test('restore always blocks production and requires explicit non-prod confirmations', () => {
  assert.throws(() => enforceRestoreSafety({
    dryRun: false, sourceProjectId: 'mohit-cloud-hub', targetProjectId: 'mohit-cloud-hub',
    env: { CONFIRM_LIVE_PROD_RESTORE: 'RESTORE_LIVE_PROD_CONFIRMED', CONFIRM_NON_PROD_RESTORE: 'I_UNDERSTAND_NON_PROD_RESTORE' }
  }), /Production\/source restore target is blocked/);
  assert.throws(() => enforceRestoreSafety({
    dryRun: false, sourceProjectId: 'mohit-cloud-hub', targetProjectId: 'kvs-samadhan-test',
    env: { CONFIRM_LIVE_PROD_RESTORE: 'RESTORE_LIVE_PROD_CONFIRMED' }
  }), /CONFIRM_NON_PROD_RESTORE/);
});

test('bundle manifest, encrypted collection and hashes validate', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'final-backup-'));
  try {
    await writeBundle({
      outputDir: dir, sourceProjectId: 'mohit-cloud-hub',
      generatedAt: '2026-12-16T00:00:00.000Z',
      collections: [{ path: 'students', documents: [
        { path: 'students/a', data: { name: 'A' } },
        { path: 'students/b', data: { name: 'B' } }
      ] }],
      env: { BACKUP_ENCRYPTION_KEY: key }
    });
    const result = await validateBundle(dir, { BACKUP_ENCRYPTION_KEY: key });
    assert.equal(result.records.length, 2);
    assert.equal(result.manifest.collections.students.documentCount, 2);
    assert.match(result.manifest.collections.students.sha256, /^[a-f0-9]{64}$/);
    await assert.rejects(validateBundle(dir, { BACKUP_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64') }));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('manifest rejects invalid path/count metadata', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'final-backup-invalid-'));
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
