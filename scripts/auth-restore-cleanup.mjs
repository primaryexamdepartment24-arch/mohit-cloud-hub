export async function cleanupAuthRestoreResources({ records, hash, app, logger = console } = {}) {
  // Cleanup is best-effort per resource: one unexpected failure must not prevent
  // later secret buffers from being cleared or the Admin app from being deleted.
  let cleanupFailed = false;
  const clearBuffer = (buffer) => {
    if (!buffer) return;
    try {
      buffer.fill(0);
    } catch {
      cleanupFailed = true;
    }
  };

  if (records) {
    for (const record of records) {
      try {
        clearBuffer(record?.passwordHash);
      } catch {
        cleanupFailed = true;
      }
      try {
        clearBuffer(record?.passwordSalt);
      } catch {
        cleanupFailed = true;
      }
    }
  }

  if (hash) {
    try {
      clearBuffer(hash.key);
    } catch {
      cleanupFailed = true;
    }
    try {
      clearBuffer(hash.saltSeparator);
    } catch {
      cleanupFailed = true;
    }
  }

  if (app) {
    try {
      await app.delete();
    } catch {
      cleanupFailed = true;
    }
  }

  if (cleanupFailed) {
    try {
      logger.error('[AUTH_RESTORE] One or more cleanup operations failed; this is not evidence that the import failed. Inspect the target before any further action; do not retry automatically.');
    } catch {
      // Logging must never mask the original restore result.
    }
  }
}
