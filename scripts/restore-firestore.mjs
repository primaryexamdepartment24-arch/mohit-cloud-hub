import path from 'node:path';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import * as firestoreTypes from 'firebase-admin/firestore';
import { getFirestore } from 'firebase-admin/firestore';
import { deserializeFirestore, enforceRestoreSafety, isDryRun, validateBundle } from './backup-core.mjs';
import { restoreRecords } from './restore-core.mjs';

const dryRun = isDryRun();
try {
  const bundleDir = path.resolve(process.env.BACKUP_INPUT_DIR || process.argv[2] || './FINAL_BACKUP/export');
  const { manifest, records } = await validateBundle(bundleDir);
  const targetProjectId = process.env.FIRESTORE_TARGET_PROJECT_ID;
  enforceRestoreSafety({ dryRun, sourceProjectId: manifest.sourceProjectId, targetProjectId });
  if (dryRun) {
    console.log('[FINAL_BACKUP] DRY-RUN PASS: manifest, encrypted files, counts and SHA-256 verified; Firestore was not initialized and no writes occurred.');
    console.log(JSON.stringify({
      sourceProjectId: manifest.sourceProjectId,
      targetProjectId: targetProjectId || '(not set; validation only)',
      documentCount: records.length
    }, null, 2));
  } else {
    const app = initializeApp({ credential: applicationDefault(), projectId: targetProjectId });
    const db = getFirestore(app);
    const result = await restoreRecords({
      db,
      records,
      deserialize: value => deserializeFirestore(value, db, firestoreTypes),
      batchLimit: 400
    });
    console.log('[FINAL_BACKUP] Non-production restore writes completed:', result.documentCount,
      'across', result.committedBatchCount, 'batch(es).');
  }
} catch (error) {
  console.error(error.message || error);
  if (error.committedBatchCount !== undefined) {
    console.error('[FINAL_BACKUP] Recovery required: isolate the partial target; preserve bundle/logs; prefer a fresh empty non-production target.');
  }
  process.exitCode = 1;
}
