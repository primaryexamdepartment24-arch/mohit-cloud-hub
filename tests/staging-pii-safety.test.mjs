import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { enforceExportSafety, enforceAuthExportSafety, STAGING_PROJECT_ID } from '../scripts/backup-core.mjs';
import { createAuthBundle, validateAuthBundle } from '../scripts/auth-backup-core.mjs';

const key = Buffer.alloc(32, 19).toString('base64');

test('Firestore live export requires exact staging project and dedicated confirmation', () => {
  assert.doesNotThrow(() => enforceExportSafety({ dryRun: false, projectId: STAGING_PROJECT_ID, env: { CONFIRM_STAGING_EXPORT: 'I_UNDERSTAND_STAGING_EXPORT' } }));
  assert.throws(() => enforceExportSafety({ dryRun: false, projectId: STAGING_PROJECT_ID, env: {} }), /CONFIRM_STAGING_EXPORT/);
  assert.throws(() => enforceExportSafety({ dryRun: false, projectId: STAGING_PROJECT_ID, env: { CONFIRM_LIVE_PROD_BACKUP: 'I_UNDERSTAND_LIVE_PROD' } }), /CONFIRM_STAGING_EXPORT/);
  for (const projectId of ['mohit-cloud-hub', '572884166400', 'unknown-project', 'demo-mohit-cloud-hub', '']) {
    assert.throws(() => enforceExportSafety({ dryRun: false, projectId, env: { CONFIRM_STAGING_EXPORT: 'I_UNDERSTAND_STAGING_EXPORT' } }), /restricted to the approved staging project/);
  }
  assert.doesNotThrow(() => enforceExportSafety({ dryRun: true, projectId: 'any-project', env: {} }));
});

test('Firebase Auth live export has separate staging-only confirmation', () => {
  assert.doesNotThrow(() => enforceAuthExportSafety({ dryRun: false, projectId: STAGING_PROJECT_ID, env: { CONFIRM_STAGING_AUTH_EXPORT: 'I_UNDERSTAND_STAGING_AUTH_EXPORT' } }));
  assert.throws(() => enforceAuthExportSafety({ dryRun: false, projectId: STAGING_PROJECT_ID, env: {} }), /CONFIRM_STAGING_AUTH_EXPORT/);
  assert.throws(() => enforceAuthExportSafety({ dryRun: false, projectId: STAGING_PROJECT_ID, env: { CONFIRM_STAGING_EXPORT: 'I_UNDERSTAND_STAGING_EXPORT' } }), /CONFIRM_STAGING_AUTH_EXPORT/);
  assert.throws(() => enforceAuthExportSafety({ dryRun: false, projectId: 'mohit-cloud-hub', env: { CONFIRM_STAGING_AUTH_EXPORT: 'I_UNDERSTAND_STAGING_AUTH_EXPORT' } }), /restricted to the approved staging project/);
});

test('Auth backup encrypts export, verifies integrity and refuses overwrite', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kvs-auth-fixture-')), bundle = path.join(root, 'auth-bundle');
  const plaintext = JSON.stringify({ users: [{ localId: 'synthetic-uid', email: 'dummy@example.invalid' }] });
  try {
    const manifest = await createAuthBundle({ outputDir: bundle, sourceProjectId: STAGING_PROJECT_ID, plaintext, env: { BACKUP_ENCRYPTION_KEY: key } });
    assert.equal(manifest.userCount, 1);
    assert.equal((await validateAuthBundle(bundle, { BACKUP_ENCRYPTION_KEY: key })).manifest.userCount, 1);
    const manifestPath = path.join(bundle, 'auth-manifest.json');
    const originalManifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    await fs.writeFile(manifestPath, JSON.stringify({ ...originalManifest, userCount: 99 }));
    await assert.rejects(validateAuthBundle(bundle, { BACKUP_ENCRYPTION_KEY: key }), /manifest authentication failed/);
    await fs.writeFile(manifestPath, JSON.stringify(originalManifest));
    assert.match(await fs.readFile(path.join(bundle, 'auth-users.json.enc'), 'utf8'), /aes-256-gcm/);
    await assert.rejects(createAuthBundle({ outputDir: bundle, sourceProjectId: STAGING_PROJECT_ID, plaintext, env: { BACKUP_ENCRYPTION_KEY: key } }), /refusing overwrite/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Auth export dry-run never invokes Firebase CLI or writes files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'kvs-auth-dry-')), out = path.join(root, 'should-not-exist');
  try {
    const result = spawnSync(process.execPath, [new URL('../scripts/export-auth-users.mjs', import.meta.url).pathname, '--dry-run'], {
      encoding: 'utf8', env: { PATH: process.env.PATH || '', FIRESTORE_SOURCE_PROJECT_ID: STAGING_PROJECT_ID, AUTH_BACKUP_OUTPUT_DIR: out, FIREBASE_CLI: path.join(root, 'no-such-firebase') }
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /no Firebase CLI invoked, no credentials loaded, no API calls, no files written/);
    await assert.rejects(fs.stat(out), { code: 'ENOENT' });
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

test('Synthetic fixture uses invalid-domain emails and separate emulator admin UID', async () => {
  const fixture = JSON.parse(await fs.readFile(new URL('../fixtures/staging-synthetic-data.json', import.meta.url), 'utf8'));
  assert.equal(fixture.authUsers.length, 5);
  assert.equal(fixture.emulatorAdminUid, 'emu-admin-0001');
  assert.ok(fixture.authUsers.every(user => user.email.endsWith('.invalid')));
  assert.ok(fixture.firestore.accessRequests['emu-pending-0001']);
  assert.ok(fixture.firestore.databaseAccess['emu-admin-0001']);
  const rules = await fs.readFile(new URL('../fixtures/firestore.rules.emulator', import.meta.url), 'utf8');
  assert.match(rules, /emu-admin-0001/);
  assert.doesNotMatch(rules, /mohit-cloud-hub/);
});

test('cleanup utility is dry-run only and refuses production target before reading backups', () => {
  const result = spawnSync(process.execPath, [new URL('../scripts/staging-cleanup-dry-run.mjs', import.meta.url).pathname, '--dry-run'], {
    encoding: 'utf8', env: { PATH: process.env.PATH || '', FIRESTORE_TARGET_PROJECT_ID: 'mohit-cloud-hub' }
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Production target explicitly blocked/);
});

test('synthetic seeder refuses to run unless both emulator hosts are loopback and project is demo-only', () => {
  const script = new URL('../scripts/seed-synthetic-emulators.mjs', import.meta.url).pathname;
  const noEmulator = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH || '', GCLOUD_PROJECT: 'demo-kvs-samadhan' } });
  assert.equal(noEmulator.status, 1);
  assert.match(noEmulator.stderr, /both Auth and Firestore emulator hosts must be loopback/);
  const production = spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH || '', GCLOUD_PROJECT: 'mohit-cloud-hub', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099', FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080' } });
  assert.equal(production.status, 1);
  assert.match(production.stderr, /project ID must be a demo-/);
});


test('cleanup dry-run source never emits UID, email, or document-path fingerprints', async () => {
  const source = await fs.readFile(new URL('../scripts/staging-cleanup-dry-run.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /createHash|firestoreFingerprints|authAccountFingerprints|fingerprint\(/);
  assert.match(source, /identifiers: 'not emitted; counts only'/);
});
