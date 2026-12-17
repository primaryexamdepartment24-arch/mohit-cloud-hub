export async function cleanupAuthRestoreResources({ records, hash, app, logger = console } = {}) {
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
