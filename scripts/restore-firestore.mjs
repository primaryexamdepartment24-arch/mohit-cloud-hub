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
    const batchLimit = 400;
    // Preflight the complete destination before the first write. This avoids a
    // predictable partial restore when paths already exist. Batch.create below
    // remains the race-safe no-overwrite guard if another writer appears later.
    for (let offset = 0; offset < records.length; offset += batchLimit) {
      const refs = records.slice(offset, offset + batchLimit).map(record => db.doc(record.path));
      const existing = await db.getAll(...refs);
      const conflicts = existing.filter(snapshot => snapshot.exists).map(snapshot => snapshot.ref.path);
      if (conflicts.length) {
        throw new Error('[FINAL_BACKUP] Restore destination is not empty at bundle paths; refusing overwrite: ' + conflicts.slice(0, 10).join(', '));
      }
    }
    for (let offset = 0; offset < records.length; offset += batchLimit) {
      const batch = db.batch();
      for (const record of records.slice(offset, offset + batchLimit)) {
        // create() is atomic per batch and fails rather than overwriting a document
        // created after the preflight check.
        batch.create(db.doc(record.path), deserializeFirestore(record.data, db, firestoreTypes));
      }
      await batch.commit();
    }
    console.log('[FINAL_BACKUP] Non-production restore writes completed:', records.length);
  }
} catch (error) {
  console.error(error.message || error);
  process.exitCode = 1;
}
