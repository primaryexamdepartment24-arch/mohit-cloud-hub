import path from 'node:path';
import { validateAuthBundle } from './auth-backup-core.mjs';
import {
  AUTH_RESTORE_CONFIRMATION,
  buildAuthImportRecords,
  enforceAuthRestoreSafety,
  validateAuthImportPayload,
  verifyImportedAuthUsers
} from './auth-restore-core.mjs';

const PAGE_SIZE = 1000;
const ISOLATION_CONFIRMATION = 'I_CONFIRM_NO_DEPLOYED_CLIENT_NO_PUBLIC_SIGNUP_NO_OTHER_AUTH_WRITERS';
const OPERATOR_CONFIRMATION = 'I_AM_THE_SOLE_AUTH_RESTORE_OPERATOR';

async function listAllUsers(auth) {
  const users = [];
  const seenTokens = new Set();
  let pageToken;
  do {
    const page = await auth.listUsers(PAGE_SIZE, pageToken);
    users.push(...page.users);
    pageToken = page.pageToken;
    if (pageToken) {
      if (seenTokens.has(pageToken)) throw new Error('[AUTH_RESTORE] Repeated pagination token; target directory could not be verified.');
      seenTokens.add(pageToken);
    }
  } while (pageToken);
  return users;
}

function assertTargetSpecificApproval(targetProjectId, env) {
  if (env.FIREBASE_AUTH_RESTORE_CONFIRMATION !== AUTH_RESTORE_CONFIRMATION) {
    throw new Error('[AUTH_RESTORE] Exact Auth restore confirmation is required.');
  }
  if (env.FIREBASE_AUTH_TARGET_PROJECT_ID_CONFIRMATION !== targetProjectId) {
    throw new Error('[AUTH_RESTORE] Target project ID confirmation must exactly match FIREBASE_AUTH_TARGET_PROJECT_ID.');
  }
  if (env.AUTH_RESTORE_TARGET_ISOLATION_CONFIRMATION !== ISOLATION_CONFIRMATION) {
    throw new Error('[AUTH_RESTORE] Operational isolation confirmation is required.');
  }
  if (env.AUTH_RESTORE_EXCLUSIVE_OPERATOR_CONFIRMATION !== OPERATOR_CONFIRMATION) {
    throw new Error('[AUTH_RESTORE] Exclusive operator confirmation is required.');
  }
}

function decodeBase64Secret(value, name, allowEmpty = false) {
  if (allowEmpty && (value === '' || value === undefined)) return Buffer.alloc(0);
  if (typeof value !== 'string' || !value || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('[AUTH_RESTORE] Invalid ' + name + ' encoding; expected standard Base64.');
  }
  const decoded = Buffer.from(value, 'base64');
  if (decoded.toString('base64') !== value) throw new Error('[AUTH_RESTORE] Invalid ' + name + ' encoding.');
  return decoded;
}

function readScryptConfig(env) {
  let key;
  let saltSeparator;
  try {
    key = decodeBase64Secret(env.FIREBASE_AUTH_SCRYPT_KEY, 'SCRYPT key');
    saltSeparator = decodeBase64Secret(env.FIREBASE_AUTH_SCRYPT_SALT_SEPARATOR ?? '', 'SCRYPT salt separator', true);
    const rounds = Number(env.FIREBASE_AUTH_SCRYPT_ROUNDS);
    const memoryCost = Number(env.FIREBASE_AUTH_SCRYPT_MEMORY_COST);
    if (!Number.isSafeInteger(rounds) || rounds < 1 || !Number.isSafeInteger(memoryCost) || memoryCost < 1) {
      throw new Error('[AUTH_RESTORE] Valid SCRYPT rounds and memory cost are required when password hashes are present.');
    }
    return { algorithm: 'SCRYPT', key, saltSeparator, rounds, memoryCost };
  } catch (error) {
    key?.fill(0);
    saltSeparator?.fill(0);
    throw error;
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run') || process.env.BACKUP_DRY_RUN === '1';
  const bundleDir = path.resolve(process.env.AUTH_BACKUP_INPUT_DIR || process.argv[2] || './FINAL_BACKUP/staging-auth');
  const targetProjectId = process.env.FIREBASE_AUTH_TARGET_PROJECT_ID;

  // Verify the encrypted bundle and every record before loading Firebase credentials or SDK.
  const { manifest, plaintext } = await validateAuthBundle(bundleDir);
  const payload = validateAuthImportPayload(JSON.parse(plaintext));
  enforceAuthRestoreSafety({
    dryRun,
    sourceProjectId: manifest.sourceProjectId,
    targetProjectId,
    confirmation: process.env.FIREBASE_AUTH_RESTORE_CONFIRMATION
  });
  if (payload.userCount !== manifest.userCount) throw new Error('[AUTH_RESTORE] Manifest and payload user counts differ.');

  if (dryRun) {
    console.log('[AUTH_RESTORE] DRY-RUN PASS: encrypted bundle and user records verified; no credentials loaded, no Firebase SDK initialized, no network calls, no writes.');
    console.log(JSON.stringify({
      sourceProjectId: manifest.sourceProjectId,
      targetProjectId,
      userCount: payload.userCount,
      passwordHashesPresent: payload.hasPasswordHashes,
      writesPerformed: false
    }, null, 2));
    return;
  }

  assertTargetSpecificApproval(targetProjectId, process.env);
  const hash = payload.hasPasswordHashes ? readScryptConfig(process.env) : undefined;
  let records;
  let app;
  try {
    records = buildAuthImportRecords(payload.users);
    const { applicationDefault, initializeApp } = await import('firebase-admin/app');
    const { getAuth } = await import('firebase-admin/auth');
    app = initializeApp({ credential: applicationDefault(), projectId: targetProjectId, name: 'kvs-samadhan-auth-restore' });
    if (app.options.projectId !== targetProjectId) throw new Error('[AUTH_RESTORE] Resolved Firebase project does not match the explicitly confirmed target.');

    const auth = getAuth(app);
    const before = await listAllUsers(auth);
    if (before.length !== 0) throw new Error('[AUTH_RESTORE] Target Auth directory is not empty; refusing all imports.');

    // Re-check the explicit target identity and empty-directory gate immediately before the single import call.
    if (app.options.projectId !== targetProjectId) throw new Error('[AUTH_RESTORE] Target project identity changed; aborting.');
    const finalPreflight = await listAllUsers(auth);
    if (finalPreflight.length !== 0) throw new Error('[AUTH_RESTORE] Target Auth directory changed after preflight; refusing import.');

    const result = await auth.importUsers(records, hash ? { hash } : undefined);
    const failureCount = Array.isArray(result.errors) ? result.errors.length : 0;
    if (failureCount > 0 || result.failureCount > 0) {
      throw new Error('[AUTH_RESTORE] Firebase reported a partial/failed import (' + (result.successCount ?? 'unknown') +
        ' successes, ' + (result.failureCount ?? failureCount) + ' failures). Do not retry; isolate and inspect this target manually.');
    }

    const after = await listAllUsers(auth);
    const verification = verifyImportedAuthUsers(records, after);
    if (!verification.exactUidSet) {
      throw new Error('[AUTH_RESTORE] Post-import account/profile/provider/claims verification mismatch (' + verification.mismatchCount + ' checks). Do not retry; isolate and inspect this target manually.');
    }
    console.log('[AUTH_RESTORE] Import and post-import account/profile/provider/claims verification succeeded:', JSON.stringify({
      targetProjectId,
      importedUserCount: records.length,
      verifiedUserCount: after.length,
      writesPerformed: true
    }));
  } catch (error) {
    // Never retry: importUsers can partially succeed even when the request reports errors or times out.
    throw error;
  } finally {
    if (records) {
      for (const record of records) {
        record.passwordHash?.fill(0);
        record.passwordSalt?.fill(0);
      }
    }
    if (hash) {
      hash.key.fill(0);
      hash.saltSeparator.fill(0);
    }
    if (app) {\n      try { await app.delete(); }\n      catch { console.error('[AUTH_RESTORE] Admin app cleanup failed; this is not evidence that the import failed. Inspect the target before any further action; do not retry automatically.'); }\n    }
  }
}

main().catch(error => {
  console.error(error.message || '[AUTH_RESTORE] Failed without exposing account data or secrets.');
  process.exitCode = 1;
});
