import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createAuthBundle } from '../scripts/auth-backup-core.mjs';

const run = promisify(execFile);

async function expectFailure(command, args, options, pattern) {
  try {
    await run(command, args, options);
    assert.fail('Expected command to fail.');
  } catch (error) {
    assert.match(String(error.stderr || error.message), pattern);
  }
}

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'auth-restore-runner-test-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const bundleDir = path.join(root, 'bundle');
  const key = crypto.randomBytes(32).toString('base64');
  await createAuthBundle({
    outputDir: bundleDir,
    sourceProjectId: 'kvs-samadhan-test-src',
    plaintext: JSON.stringify({ users: [{ localId: 'synthetic-user-1', email: 'synthetic@example.invalid' }] }),
    env: { BACKUP_ENCRYPTION_KEY: key }
  });
  return { bundleDir, key };
}

test('Auth restore runner dry-run validates bundle and exits without Firebase initialization', async t => {
  const { bundleDir, key } = await fixture(t);
  const env = {
    ...process.env,
    BACKUP_ENCRYPTION_KEY: key,
    AUTH_BACKUP_INPUT_DIR: bundleDir,
    FIREBASE_AUTH_TARGET_PROJECT_ID: 'kvs-samadhan-auth-restore-test'
  };
  const { stdout } = await run(process.execPath, ['scripts/restore-auth-users.mjs', '--dry-run'], { cwd: process.cwd(), env });
  assert.match(stdout, /DRY-RUN PASS/);
  assert.match(stdout, /"writesPerformed": false/);
  assert.match(stdout, /"userCount": 1/);
});

test('Auth restore runner rejects production target before credentials or SDK initialization', async t => {
  const { bundleDir, key } = await fixture(t);
  const env = {
    ...process.env,
    BACKUP_ENCRYPTION_KEY: key,
    AUTH_BACKUP_INPUT_DIR: bundleDir,
    FIREBASE_AUTH_TARGET_PROJECT_ID: 'mohit-cloud-hub'
  };
  await expectFailure(process.execPath, ['scripts/restore-auth-users.mjs', '--dry-run'], { cwd: process.cwd(), env }, /Production and source projects are blocked/);
});

test('Auth restore runner requires explicit target-specific and isolation approvals before SDK initialization', async t => {
  const { bundleDir, key } = await fixture(t);
  const env = {
    ...process.env,
    BACKUP_ENCRYPTION_KEY: key,
    AUTH_BACKUP_INPUT_DIR: bundleDir,
    FIREBASE_AUTH_TARGET_PROJECT_ID: 'kvs-samadhan-auth-restore-test',
    FIREBASE_AUTH_RESTORE_CONFIRMATION: 'I_UNDERSTAND_NON_PROD_AUTH_RESTORE',
    FIREBASE_AUTH_TARGET_PROJECT_ID_CONFIRMATION: 'kvs-samadhan-auth-restore-test'
  };
  await expectFailure(process.execPath, ['scripts/restore-auth-users.mjs'], { cwd: process.cwd(), env }, /Operational isolation confirmation is required/);
});
