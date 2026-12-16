import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const SCHEMA_VERSION = 1;
export const PRODUCTION_PROJECT_ID = 'mohit-cloud-hub';

export function isDryRun(argv = process.argv, env = process.env) {
  return argv.includes('--dry-run') || env.BACKUP_DRY_RUN === '1';
}

export function enforceExportSafety({ dryRun, env = process.env }) {
  const allowLiveProd = env.CONFIRM_LIVE_PROD_BACKUP === 'I_UNDERSTAND_LIVE_PROD';
  if (!dryRun && !allowLiveProd) {
    throw new Error('[FINAL_BACKUP] Refusing live execution. Pass --dry-run (or BACKUP_DRY_RUN=1) for verification.');
  }
}

export function enforceRestoreSafety({ dryRun, sourceProjectId, targetProjectId, env = process.env }) {
  if (dryRun) return;
  if (!targetProjectId) throw new Error('[FINAL_BACKUP] Set FIRESTORE_TARGET_PROJECT_ID explicitly.');
  if (targetProjectId === PRODUCTION_PROJECT_ID || targetProjectId === sourceProjectId) {
    throw new Error('[FINAL_BACKUP] Production/source restore target is blocked. Restore only to a separate non-production project.');
  }
  if (env.CONFIRM_LIVE_PROD_RESTORE !== 'RESTORE_LIVE_PROD_CONFIRMED') {
    throw new Error('[FINAL_BACKUP] Live restore blocked. Use --dry-run to validate backup integrity.');
  }
  if (env.CONFIRM_NON_PROD_RESTORE !== 'I_UNDERSTAND_NON_PROD_RESTORE') {
    throw new Error('[FINAL_BACKUP] Non-production restore requires CONFIRM_NON_PROD_RESTORE=I_UNDERSTAND_NON_PROD_RESTORE.');
  }
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

export function serializeFirestore(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') return { __finalBackupType: 'bigint', value: value.toString() };
    if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol') {
      throw new Error('Unsupported Firestore value type: ' + typeof value);
    }
    return value;
  }
  if (value instanceof Date) return { __finalBackupType: 'date', value: value.toISOString() };
  if (value && typeof value.toMillis === 'function' && typeof value.toDate === 'function') {
    return { __finalBackupType: 'timestamp', seconds: value.seconds, nanoseconds: value.nanoseconds };
  }
  if (typeof value.latitude === 'number' && typeof value.longitude === 'number' && value.constructor?.name === 'GeoPoint') {
    return { __finalBackupType: 'geopoint', latitude: value.latitude, longitude: value.longitude };
  }
  if (value && typeof value.path === 'string' && value.constructor?.name === 'DocumentReference') {
    return { __finalBackupType: 'reference', path: value.path };
  }
  if (value && typeof value.toBase64 === 'function' && value.constructor?.name === 'Bytes') {
    return { __finalBackupType: 'bytes', base64: value.toBase64() };
  }
  if (Array.isArray(value)) return value.map(serializeFirestore);
  const out = {};
  for (const [key, child] of Object.entries(value)) out[key] = serializeFirestore(child);
  return out;
}

export function deserializeFirestore(value, db, firestoreTypes) {
  if (Array.isArray(value)) return value.map(v => deserializeFirestore(v, db, firestoreTypes));
  if (!value || typeof value !== 'object') return value;
  switch (value.__finalBackupType) {
    case 'date': return new Date(value.value);
    case 'timestamp': return firestoreTypes.Timestamp.fromMillis(value.seconds * 1000 + value.nanoseconds / 1e6);
    case 'geopoint': return new firestoreTypes.GeoPoint(value.latitude, value.longitude);
    case 'reference': return db.doc(value.path);
    case 'bytes': return firestoreTypes.Blob.fromBase64(value.base64);
    case 'bigint': return BigInt(value.value);
    default: {
      const out = {};
      for (const [key, child] of Object.entries(value)) out[key] = deserializeFirestore(child, db, firestoreTypes);
      return out;
    }
  }
}

function encryptionKey(env = process.env) {
  const raw = env.BACKUP_ENCRYPTION_KEY;
  if (!raw) throw new Error('[FINAL_BACKUP] BACKUP_ENCRYPTION_KEY is required for encrypted backup/restore.');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) throw new Error('[FINAL_BACKUP] BACKUP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  return key;
}

export function encryptText(plainText, env = process.env) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(env), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  return JSON.stringify({
    algorithm: 'aes-256-gcm',
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    ciphertext: encrypted.toString('base64')
  }, null, 2) + '\n';
}

export function decryptText(envelopeText, env = process.env) {
  const envelope = JSON.parse(envelopeText);
  if (envelope.algorithm !== 'aes-256-gcm') throw new Error('Unsupported backup encryption algorithm.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(env), Buffer.from(envelope.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final()
  ]).toString('utf8');
}

export function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export async function writeBundle({ outputDir, sourceProjectId, collections, generatedAt = new Date().toISOString(), env = process.env }) {
  await fs.mkdir(outputDir, { recursive: true });
  const collectionManifest = {};
  for (const entry of [...collections].sort((a, b) => a.path.localeCompare(b.path))) {
    const records = [...entry.documents].sort((a, b) => a.path.localeCompare(b.path));
    const payload = stableStringify({ collectionPath: entry.path, documents: records });
    const fileName = recordsFileName(entry.path);
    await fs.writeFile(path.join(outputDir, fileName), encryptText(payload, env), { flag: 'wx' });
    collectionManifest[entry.path] = { documentCount: records.length, sha256: sha256(payload), file: fileName };
  }
  const manifest = { schemaVersion: SCHEMA_VERSION, generatedAt, sourceProjectId, collections: collectionManifest };
  await fs.writeFile(path.join(outputDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  return manifest;
}

export function recordsFileName(collectionPath) {
  return 'collection-' + crypto.createHash('sha256').update(collectionPath).digest('hex').slice(0, 20) + '.json.enc';
}

export async function validateBundle(bundleDir, env = process.env) {
  const manifestPath = path.join(bundleDir, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (manifest.schemaVersion !== SCHEMA_VERSION || typeof manifest.sourceProjectId !== 'string' ||
      typeof manifest.generatedAt !== 'string' || !manifest.collections || typeof manifest.collections !== 'object' ||
      Array.isArray(manifest.collections)) {
    throw new Error('[FINAL_BACKUP] Invalid or unsupported manifest schema.');
  }
  const allRecords = [];
  for (const collectionPath of Object.keys(manifest.collections).sort()) {
    const meta = manifest.collections[collectionPath];
    if (!meta || !Number.isInteger(meta.documentCount) || meta.documentCount < 0 ||
        typeof meta.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(meta.sha256) ||
        typeof meta.file !== 'string' || path.basename(meta.file) !== meta.file || !meta.file.endsWith('.json.enc')) {
      throw new Error('[FINAL_BACKUP] Invalid manifest entry: ' + collectionPath);
    }
    const plaintext = decryptText(await fs.readFile(path.join(bundleDir, meta.file), 'utf8'), env);
    if (sha256(plaintext) !== meta.sha256) throw new Error('[FINAL_BACKUP] SHA-256 mismatch: ' + collectionPath);
    const parsed = JSON.parse(plaintext);
    if (parsed.collectionPath !== collectionPath || !Array.isArray(parsed.documents) ||
        parsed.documents.length !== meta.documentCount) {
      throw new Error('[FINAL_BACKUP] Collection path/count mismatch: ' + collectionPath);
    }
    for (const doc of parsed.documents) {
      if (!doc || typeof doc.path !== 'string' || !doc.data || typeof doc.data !== 'object' ||
          !doc.path.startsWith(collectionPath + '/') || doc.path.split('/').length % 2 !== 0) {
        throw new Error('[FINAL_BACKUP] Invalid document record in ' + collectionPath);
      }
      allRecords.push(doc);
    }
  }
  return { manifest, records: allRecords };
}
