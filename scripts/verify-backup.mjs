import path from 'node:path';
import { validateBundle } from './backup-core.mjs';

try {
  const bundleDir = path.resolve(process.env.BACKUP_INPUT_DIR || process.argv[2] || './FINAL_BACKUP/export');
  const { manifest, records } = await validateBundle(bundleDir);
  console.log('[FINAL_BACKUP] PASS: manifest, encryption, collection counts and SHA-256 verified.');
  console.log(JSON.stringify({
    sourceProjectId: manifest.sourceProjectId,
    generatedAt: manifest.generatedAt,
    collectionCount: Object.keys(manifest.collections).length,
    documentCount: records.length
  }, null, 2));
} catch (error) {
  console.error('[FINAL_BACKUP] FAIL:', error.message || error);
  process.exitCode = 1;
}
