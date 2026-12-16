import path from 'node:path';
import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { enforceExportSafety, isDryRun, serializeFirestore, writeBundle } from './backup-core.mjs';

const dryRun = isDryRun();
try {
  const projectId = process.env.FIRESTORE_SOURCE_PROJECT_ID;
  if (!projectId) throw new Error('[FINAL_BACKUP] Set FIRESTORE_SOURCE_PROJECT_ID explicitly.');
  enforceExportSafety({ dryRun, projectId });
  const outputDir = path.resolve(process.env.BACKUP_OUTPUT_DIR || './FINAL_BACKUP/staging-firestore');
  if (dryRun) {
    console.log('[FINAL_BACKUP] DRY-RUN PASS: configuration validated; no credentials loaded, no API calls, no files written.');
    console.log(JSON.stringify({ projectId, outputDir }, null, 2));
  } else {
    if (!process.env.BACKUP_ENCRYPTION_KEY) throw new Error('[FINAL_BACKUP] Encrypted export requires BACKUP_ENCRYPTION_KEY.');
    const app = initializeApp({ credential: applicationDefault(), projectId });
    const db = getFirestore(app);
    const collections = [];
    async function walkCollection(collectionRef) {
      const snapshot = await collectionRef.get();
      const documents = [];
      for (const doc of snapshot.docs) {
        documents.push({ path: doc.ref.path, data: serializeFirestore(doc.data()) });
        const children = await doc.ref.listCollections();
        for (const child of children) await walkCollection(child);
      }
      collections.push({ path: collectionRef.path, documents });
    }
    for (const collection of await db.listCollections()) await walkCollection(collection);
    const manifest = await writeBundle({ outputDir, sourceProjectId: projectId, collections });
    console.log('[FINAL_BACKUP] Encrypted export completed:', JSON.stringify({
      outputDir, collectionCount: Object.keys(manifest.collections).length,
      documentCount: Object.values(manifest.collections).reduce((n, c) => n + c.documentCount, 0)
    }));
  }
} catch (error) {
  console.error(error.message || error);
  process.exitCode = 1;
}
