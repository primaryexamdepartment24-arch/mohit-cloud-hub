import crypto from 'node:crypto';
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
  const fingerprint = value => crypto.createHash('sha256').update(value).digest('hex').slice(0, 16);
  const inventoryByCollection = Object.entries(manifest.collections).map(([collectionPath, meta]) => ({ collectionFingerprint: fingerprint(collectionPath), documentCount: meta.documentCount }));
  const firestoreCandidates = records.map(record => fingerprint(record.path));
  const authCandidates = users.map((user, index) => fingerprint(String(user.localId || user.uid || user.email || ('account-' + index))));
  console.log(JSON.stringify({
    mode: 'DRY_RUN_ONLY',
    sourceProjectId: manifest.sourceProjectId,
    firestoreBackup: { status: 'VERIFIED', collectionCount: Object.keys(manifest.collections).length, documentCount: records.length },
    authBackup: { status: 'VERIFIED', userCount: users.length },
    inventoryByCollection,
    proposedDeletionScope: { firestoreDocuments: records.length, authAccounts: users.length, identifiers: 'redacted SHA-256 fingerprints only', firestoreFingerprints: firestoreCandidates.slice(0, 1000), authAccountFingerprints: authCandidates.slice(0, 1000), fingerprintListTruncated: records.length > 1000 || users.length > 1000 },
    deletionExecuted: false,
    approvalRequired: 'Separate explicit owner approval specifying exact staging scope; this utility has no delete capability.'
  }, null, 2));
} catch (error) { console.error(error.message || error); process.exitCode = 1; }
