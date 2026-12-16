import { validateBundle } from './backup-core.mjs';
import { validateAuthBundle } from './auth-backup-core.mjs';

try {
  if (!process.argv.includes('--dry-run')) throw new Error('[STAGING_CLEANUP] This utility is dry-run only; pass --dry-run. No deletion implementation exists.');
  if (['mohit-cloud-hub', '572884166400'].includes(process.env.FIRESTORE_TARGET_PROJECT_ID)) throw new Error('[STAGING_CLEANUP] Production target explicitly blocked.');
  if (!process.env.BACKUP_INPUT_DIR || !process.env.AUTH_BACKUP_INPUT_DIR) throw new Error('[STAGING_CLEANUP] Set BACKUP_INPUT_DIR and AUTH_BACKUP_INPUT_DIR to verified local backup bundles.');
  const [{ manifest, records }, { manifest: authManifest, plaintext }] = await Promise.all([
    validateBundle(process.env.BACKUP_INPUT_DIR), validateAuthBundle(process.env.AUTH_BACKUP_INPUT_DIR)
  ]);
  if (manifest.sourceProjectId !== 'kvs-samadhan-test-src' || authManifest.sourceProjectId !== manifest.sourceProjectId) throw new Error('[STAGING_CLEANUP] Backup source mismatch; proposal blocked.');
  const parsed = JSON.parse(plaintext), users = Array.isArray(parsed) ? parsed : parsed.users;
  // Report counts only. Even one-way hashes of UIDs, emails, or document paths
  // can be dictionary-attacked; the cleanup preview has no need to expose them.
  const collectionDocumentCounts = Object.values(manifest.collections).map(meta => meta.documentCount);
  console.log(JSON.stringify({
    mode: 'DRY_RUN_ONLY',
    sourceProjectId: manifest.sourceProjectId,
    firestoreBackup: { status: 'VERIFIED', collectionCount: Object.keys(manifest.collections).length, documentCount: records.length },
    authBackup: { status: 'VERIFIED', userCount: users.length },
    collectionDocumentCounts,
    proposedDeletionScope: { firestoreDocuments: records.length, authAccounts: users.length, identifiers: 'not emitted; counts only' },
    deletionExecuted: false,
    approvalRequired: 'Separate explicit owner approval specifying exact staging scope; this utility has no delete capability.'
  }, null, 2));
} catch (error) { console.error(error.message || error); process.exitCode = 1; }
