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


import { runAuthRestoreWithClient } from '../scripts/auth-restore-runner-core.mjs';

function fakeLifecycle({ pages, importResult, importError, afterUsers, appProjectId = 'kvs-samadhan-auth-restore-test' } = {}) {
  let listCalls = 0;
  let importCalls = 0;
  let deleteCalls = 0;
  const auth = {
    async listUsers() {
      listCalls++;
      const item = pages?.[listCalls - 1];
      if (item instanceof Error) throw item;
      if (!item) return { users: afterUsers || [] };
      return item;
    },
    async importUsers() {
      importCalls++;
      if (importError) throw importError;
      return importResult || { successCount: 1, failureCount: 0, errors: [] };
    }
  };
  const app = {
    options: { projectId: appProjectId },
    async delete() { deleteCalls++; }
  };
  return { auth, app, counts: () => ({ listCalls, importCalls, deleteCalls }) };
}

const quietLogger = { log() {}, error() {} };
const projectId = 'kvs-samadhan-auth-restore-test';
const records = [{ uid: 'synthetic-user-1' }];

test('runner paginates target directory and imports exactly once after two empty preflights', async () => {
  const fake = fakeLifecycle({
    pages: [
      { users: [], pageToken: 'page-2' }, { users: [] },
      { users: [] }, { users: [{ uid: 'synthetic-user-1' }] }
    ],
    afterUsers: [{ uid: 'synthetic-user-1' }]
  });
  const result = await runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger });
  assert.equal(result.writesPerformed, true);
  assert.deepEqual(fake.counts(), { listCalls: 4, importCalls: 1, deleteCalls: 0 });
});

test('runner refuses a non-empty target before importing', async () => {
  const fake = fakeLifecycle({ pages: [{ users: [{ uid: 'existing-user' }] }] });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /Target Auth directory is not empty/
  );
  assert.equal(fake.counts().importCalls, 0);
});

test('runner fails closed when target pagination fails', async () => {
  const fake = fakeLifecycle({ pages: [new Error('synthetic pagination failure')] });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /synthetic pagination failure/
  );
  assert.equal(fake.counts().importCalls, 0);
});

test('runner stops on partial import and never retries', async () => {
  const fake = fakeLifecycle({
    pages: [{ users: [] }, { users: [] }],
    importResult: { successCount: 1, failureCount: 1, errors: [{ error: 'synthetic' }] }
  });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /partial\/failed import/
  );
  assert.equal(fake.counts().importCalls, 1);
});

test('runner treats an import timeout as uncertain and never retries', async () => {
  const fake = fakeLifecycle({
    pages: [{ users: [] }, { users: [] }],
    importError: new Error('synthetic timeout')
  });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /synthetic timeout/
  );
  assert.equal(fake.counts().importCalls, 1);
});

test('runner rejects post-import UID/profile verification mismatch', async () => {
  const fake = fakeLifecycle({
    pages: [{ users: [] }, { users: [] }, { users: [{ uid: 'wrong-user' }] }],
    afterUsers: [{ uid: 'wrong-user' }]
  });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /Post-import.*verification mismatch/
  );
  assert.equal(fake.counts().importCalls, 1);
});

test('runner rejects a mismatched Firebase project before listing or importing', async () => {
  const fake = fakeLifecycle({ appProjectId: 'unexpected-project' });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /does not match/
  );
  assert.deepEqual(fake.counts(), { listCalls: 0, importCalls: 0, deleteCalls: 0 });
});


test('runner rejects a repeated pagination token and never imports', async () => {
  const fake = fakeLifecycle({
    pages: [{ users: [], pageToken: 'repeat-token' }, { users: [], pageToken: 'repeat-token' }]
  });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /Repeated pagination token/
  );
  assert.equal(fake.counts().importCalls, 0);
});

test('runner fails closed when a later target pagination page errors', async () => {
  const fake = fakeLifecycle({
    pages: [{ users: [], pageToken: 'page-2' }, new Error('synthetic second-page failure')]
  });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /synthetic second-page failure/
  );
  assert.equal(fake.counts().importCalls, 0);
});

test('runner refuses import if target becomes non-empty during the second preflight', async () => {
  const fake = fakeLifecycle({
    pages: [{ users: [] }, { users: [{ uid: 'concurrent-user' }] }]
  });
  await assert.rejects(
    runAuthRestoreWithClient({ ...fake, targetProjectId: projectId, records, logger: quietLogger }),
    /changed after preflight/
  );
  assert.equal(fake.counts().importCalls, 0);
});
