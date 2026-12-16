import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { enforceAuthExportSafety, isDryRun } from './backup-core.mjs';
import { createAuthBundle, validateAuthBundle } from './auth-backup-core.mjs';

const run = promisify(execFile), dryRun = isDryRun();
try {
  const projectId = process.env.FIRESTORE_SOURCE_PROJECT_ID;
  if (!projectId) throw new Error('[AUTH_BACKUP] Set FIRESTORE_SOURCE_PROJECT_ID explicitly.');
  enforceAuthExportSafety({ dryRun, projectId });
  const outputDir = path.resolve(process.env.AUTH_BACKUP_OUTPUT_DIR || './FINAL_BACKUP/staging-auth');
  if (dryRun) {
    console.log('[AUTH_BACKUP] DRY-RUN PASS: staging identity checked; no Firebase CLI invoked, no credentials loaded, no API calls, no files written.');
    console.log(JSON.stringify({ projectId, outputDir, liveExportAllowed: false }));
  } else {
    if (!process.env.BACKUP_ENCRYPTION_KEY) throw new Error('[AUTH_BACKUP] BACKUP_ENCRYPTION_KEY is required.');
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kvs-auth-export-'));
    try {
      await fs.chmod(tempDir, 0o700);
      const plaintextPath = path.join(tempDir, 'auth-export.json');
      await run(process.env.FIREBASE_CLI || 'firebase', ['auth:export', plaintextPath, '--format=json', '--project', projectId], { maxBuffer: 4 * 1024 * 1024 });
      await fs.chmod(plaintextPath, 0o600);
      const plaintext = await fs.readFile(plaintextPath, 'utf8');
      const manifest = await createAuthBundle({ outputDir, sourceProjectId: projectId, plaintext });
      const verified = await validateAuthBundle(outputDir);
      if (verified.manifest.plaintextSha256 !== manifest.plaintextSha256) throw new Error('[AUTH_BACKUP] Read-back verification failed.');
      console.log('[AUTH_BACKUP] Encrypted Auth bundle created and verified:', JSON.stringify({ outputDir, userCount: manifest.userCount, encrypted: true }));
    } finally { await fs.rm(tempDir, { recursive: true, force: true }); }
  }
} catch (error) { console.error(error.message || error); process.exitCode = 1; }
