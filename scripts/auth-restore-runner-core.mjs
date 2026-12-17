const PAGE_SIZE = 1000;

async function listAllUsers(auth) {
  const users = [];
  const seenTokens = new Set();
  let pageToken;
  do {
    const page = await auth.listUsers(PAGE_SIZE, pageToken);
    if (!page || !Array.isArray(page.users)) {
      throw new Error('[AUTH_RESTORE] Invalid Auth pagination response; target directory could not be verified.');
    }
    users.push(...page.users);
    pageToken = page.pageToken;
    if (pageToken) {
      if (seenTokens.has(pageToken)) {
        throw new Error('[AUTH_RESTORE] Repeated pagination token; target directory could not be verified.');
      }
      seenTokens.add(pageToken);
    }
  } while (pageToken);
  return users;
}

export async function runAuthRestoreWithClient({ auth, app, targetProjectId, records, hash, logger = console }) {
  try {
    if (app?.options?.projectId !== targetProjectId) {
      throw new Error('[AUTH_RESTORE] Resolved Firebase project does not match the explicitly confirmed target.');
    }

    const before = await listAllUsers(auth);
    if (before.length !== 0) {
      throw new Error('[AUTH_RESTORE] Target Auth directory is not empty; refusing all imports.');
    }

    // Re-check immediately before the single import call. This is not an atomic lock;
    // operational isolation remains mandatory to prevent concurrent account creation.
    if (app.options.projectId !== targetProjectId) {
      throw new Error('[AUTH_RESTORE] Target project identity changed; aborting.');
    }
    const finalPreflight = await listAllUsers(auth);
    if (finalPreflight.length !== 0) {
      throw new Error('[AUTH_RESTORE] Target Auth directory changed after preflight; refusing import.');
    }

    // Exactly one import attempt. A timeout or partial result is an uncertain outcome;
    // never retry automatically.
    const result = await auth.importUsers(records, hash ? { hash } : undefined);
    const reportedErrors = Array.isArray(result?.errors) ? result.errors.length : 0;
    const failureCount = Number(result?.failureCount || 0);
    if (reportedErrors > 0 || failureCount > 0) {
      throw new Error('[AUTH_RESTORE] Firebase reported a partial/failed import (' +
        (result?.successCount ?? 'unknown') + ' successes, ' +
        (result?.failureCount ?? reportedErrors) +
        ' failures). Do not retry; isolate and inspect this target manually.');
    }

    const after = await listAllUsers(auth);
    const verification = await Promise.resolve(
      // Keep the verifier injectable so tests can exercise mismatch handling without Firebase.
      verifyImportedAuthUsers(records, after)
    );
    if (!verification?.exactUidSet) {
      throw new Error('[AUTH_RESTORE] Post-import account/profile/provider/claims verification mismatch (' +
        (verification?.mismatchCount ?? 'unknown') +
        ' checks). Do not retry; isolate and inspect this target manually.');
    }

    logger.log('[AUTH_RESTORE] Import and post-import account/profile/provider/claims verification succeeded:',
      JSON.stringify({
        targetProjectId,
        importedUserCount: records.length,
        verifiedUserCount: after.length,
        writesPerformed: true
      }));
    return { importedUserCount: records.length, verifiedUserCount: after.length, writesPerformed: true };
  } finally {
    if (records) {
      for (const record of records) {
        record.passwordHash?.fill(0);
        record.passwordSalt?.fill(0);
      }
    }
    if (hash) {
      hash.key?.fill(0);
      hash.saltSeparator?.fill(0);
    }
    if (app) {
      try {
        await app.delete();
      } catch {
        logger.error('[AUTH_RESTORE] Admin app cleanup failed; this is not evidence that the import failed. Inspect the target before any further action; do not retry automatically.');
      }
    }
  }
}

import { verifyImportedAuthUsers } from './auth-restore-core.mjs';
