import path from 'node:path';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import * as firestoreTypes from 'firebase-admin/firestore';
import { getFirestore } from 'firebase-admin/firestore';
import { deserializeFirestore, enforceRestoreSafety, isDryRun, validateBundle } from './backup-core.mjs';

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
    const firestore = { ...firestoreTypes, db };
    const batchLimit = 400;
    for (let offset = 0; offset < records.length; offset += batchLimit) {
      const batch = db.batch();
      for (const record of records.slice(offset, offset + batchLimit)) {
        batch.set(db.doc(record.path), deserializeFirestore(record.data, firestore));
      }
      await batch.commit();
    }
    console.log('[FINAL_BACKUP] Non-production restore writes completed:', records.length);
  }
} catch (error) {
  console.error(error.message || error);
  process.exitCode = 1;
}
