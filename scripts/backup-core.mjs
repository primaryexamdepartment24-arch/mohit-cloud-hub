import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const SCHEMA_VERSION = 1;
export const PRODUCTION_PROJECT_ID = 'mohit-cloud-hub';
export const PRODUCTION_PROJECT_NUMBER = '572884166400';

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
  if (targetProjectId === PRODUCTION_PROJECT_ID || targetProjectId === PRODUCTION_PROJECT_NUMBER || targetProjectId === sourceProjectId) {
    throw new Error('[FINAL_BACKUP] Production/source restore target is blocked. Restore only to a separate non-production project.');
  }
  if (env.CONFIRM_NON_PROD_RESTORE !== 'I_UNDERSTAND_NON_PROD_RESTORE') {
    throw new Error('[FINAL_BACKUP] Non-production restore requires CONFIRM_NON_PROD_RESTORE=I_UNDERSTAND_NON_PROD_RESTORE.');
  }
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) throw new Error('Value is not JSON serializable.');
    return encoded;
  }
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + stableStringify(value[k])).join(',') + '}';
}

const isGeoPointLike = value =>
  typeof value.latitude === "number" &&
  Number.isFinite(value.latitude) &&
  typeof value.longitude === "number" &&
  Number.isFinite(value.longitude) &&
  typeof value.isEqual === "function" &&
  typeof value.path !== "string";

const isDocumentReferenceLike = value =>
  typeof value.path === "string" &&
  value.path.length > 0 &&
  typeof value.id === "string" &&
  value.id.length > 0 &&
  typeof value.firestore === "object" &&
  value.firestore !== null &&
  typeof value.collection === "function";

const isTimestampLike = value =>
  typeof value.seconds === "number" &&
  Number.isFinite(value.seconds) &&
  typeof value.nanoseconds === "number" &&
  Number.isFinite(value.nanoseconds) &&
  typeof value.toDate === "function";

export function serializeFirestore(value) {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'bigint') return { __finalBackupType: 'bigint', value: value.toString() };
    if (typeof value === 'undefined' || typeof value === 'function' || typeof value === 'symbol') {
      throw new Error('Unsupported Firestore value type: ' + typeof value);
    }
    if (typeof value === 'number' && !Number.isFinite(value)) {
      return { __finalBackupType: 'number', value: String(value) };
    }
    return value;
  }
  if (value instanceof Date) return { __finalBackupType: 'date', value: value.toISOString() };
  // Firebase Admin SDK returns Firestore byte fields as Node.js Buffer values.
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return { __finalBackupType: 'bytes', base64: Buffer.from(value).toString('base64') };
  }
  if (isTimestampLike(value)) {
    return { __finalBackupType: 'timestamp', seconds: value.seconds, nanoseconds: value.nanoseconds };
  }
  if (isGeoPointLike(value)) {
    return { __finalBackupType: 'geopoint', latitude: value.latitude, longitude: value.longitude };
  }
  if (isDocumentReferenceLike(value)) {
    return { __finalBackupType: 'reference', path: value.path };
  }
  if (value && typeof value.toBase64 === 'function' && value.constructor?.name === 'Bytes') {
    return { __finalBackupType: 'bytes', base64: value.toBase64() };
  }
  if (Array.isArray(value)) return value.map(serializeFirestore);
  const entries = Object.entries(value).map(([key, child]) => [key, serializeFirestore(child)]);
  // Escape user data that uses our reserved type marker so it cannot be mistaken for a tagged value.
  if (Object.prototype.hasOwnProperty.call(value, '__finalBackupType')) {
    return { __finalBackupType: 'map', entries };
  }
  return Object.fromEntries(entries);
}

export function deserializeFirestore(value, db, firestoreTypes) {
  if (Array.isArray(value)) return value.map(v => deserializeFirestore(v, db, firestoreTypes));
  if (!value || typeof value !== 'object') return value;
  switch (value.__finalBackupType) {
    case 'date': return new Date(value.value);
    case 'timestamp': return new firestoreTypes.Timestamp(value.seconds, value.nanoseconds);
    case 'geopoint': return new firestoreTypes.GeoPoint(value.latitude, value.longitude);
    case 'reference': return db.doc(value.path);
    case 'bytes': return Buffer.from(value.base64, 'base64');
    case 'bigint': return BigInt(value.value);
    case 'number':
      if (value.value === 'NaN') return NaN;
      if (value.value === 'Infinity') return Infinity;
      if (value.value === '-Infinity') return -Infinity;
      throw new Error('Invalid tagged number value.');
    case 'map': {
      if (!Array.isArray(value.entries)) throw new Error('Invalid escaped map value.');
      return Object.fromEntries(value.entries.map(([key, child]) => [key, deserializeFirestore(child, db, firestoreTypes)]));
    }
    default: {
      return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, deserializeFirestore(child, db, firestoreTypes)]));
    }
  }
}

function encryptionKey(env = process.env) {
  const raw = env.BACKUP_ENCRYPTION_KEY;
  if (!raw) throw new Error('[FINAL_BACKUP] BACKUP_ENCRYPTION_KEY is required for encrypted backup/restore.');
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32 || key.toString('base64').replace(/=+$/, '') !== raw.replace(/=+$/, '')) {
    throw new Error('[FINAL_BACKUP] BACKUP_ENCRYPTION_KEY must be a base64-encoded 32-byte key.');
  }
  return key;
}

function manifestMac(manifest, env = process.env) {
  const { manifestHmacSha256, ...unsigned } = manifest;
  return crypto.createHmac('sha256', encryptionKey(env))
    .update('KVS-SAMADHAN-FINAL-BACKUP-MANIFEST-V1\0')
    .update(stableStringify(unsigned))
    .digest('hex');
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
  if (envelope.algorithm !== 'aes-256-gcm' ||
      typeof envelope.iv !== 'string' || typeof envelope.authTag !== 'string' ||
      typeof envelope.ciphertext !== 'string') {
    throw new Error('Invalid or unsupported encrypted backup envelope.');
  }
  const iv = Buffer.from(envelope.iv, 'base64');
  const authTag = Buffer.from(envelope.authTag, 'base64');
  if (iv.length !== 12 || authTag.length !== 16) throw new Error('Invalid AES-GCM IV or authentication tag.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(env), iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final()
  ]).toString('utf8');
}

export function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function recordsFileName(collectionPath) {
  return 'collection-' + crypto.createHash('sha256').update(collectionPath).digest('hex').slice(0, 20) + '.json.enc';
}

function validateCollectionPath(collectionPath) {
  if (typeof collectionPath !== 'string' || !collectionPath || collectionPath.startsWith('/') || collectionPath.endsWith('/')) return false;
  const parts = collectionPath.split('/');
  return parts.length % 2 === 1 && parts.every(part => part && part !== '.' && part !== '..');
}

export async function writeBundle({ outputDir, sourceProjectId, collections, generatedAt = new Date().toISOString(), env = process.env }) {
  if (typeof sourceProjectId !== 'string' || !sourceProjectId.trim()) throw new Error('sourceProjectId is required.');
  if (!Array.isArray(collections)) throw new Error('collections must be an array.');
  const targetDir = path.resolve(outputDir);
  const parentDir = path.dirname(targetDir);
  await fs.mkdir(parentDir, { recursive: true });
  try {
    await fs.lstat(targetDir);
    throw new Error('[FINAL_BACKUP] Output directory already exists. Choose a new empty destination; existing backups are never overwritten.');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }

  const stagingDir = await fs.mkdtemp(path.join(parentDir, '.' + path.basename(targetDir) + '.tmp-'));
  try {
    const collectionManifest = {};
    const usedFiles = new Set();
    for (const entry of [...collections].sort((a, b) => a.path.localeCompare(b.path))) {
      if (!validateCollectionPath(entry.path) || !Array.isArray(entry.documents)) {
        throw new Error('[FINAL_BACKUP] Invalid collection path or documents list: ' + entry.path);
      }
      const records = [...entry.documents].sort((a, b) => a.path.localeCompare(b.path));
      const seen = new Set();
      for (const record of records) {
        if (!record || typeof record.path !== 'string' ||
            record.path.split('/').length !== entry.path.split('/').length + 1 ||
            !record.path.startsWith(entry.path + '/') || !record.data || typeof record.data !== 'object' ||
            Array.isArray(record.data) || seen.has(record.path)) {
          throw new Error('[FINAL_BACKUP] Invalid or duplicate document path in collection: ' + entry.path);
        }
        seen.add(record.path);
      }
      const payload = stableStringify({ collectionPath: entry.path, documents: records });
      const fileName = recordsFileName(entry.path);
      if (usedFiles.has(fileName)) throw new Error('Backup collection filename collision.');
      usedFiles.add(fileName);
      const encryptedPayload = encryptText(payload, env);
      await fs.writeFile(path.join(stagingDir, fileName), encryptedPayload, { flag: 'wx', mode: 0o600 });
      collectionManifest[entry.path] = {
        documentCount: records.length,
        sha256: sha256(payload),
        fileSha256: sha256(encryptedPayload),
        file: fileName
      };
    }
    const manifest = { schemaVersion: SCHEMA_VERSION, generatedAt, sourceProjectId, collections: collectionManifest };
    manifest.manifestHmacSha256 = manifestMac(manifest, env);
    await fs.writeFile(path.join(stagingDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await fs.rename(stagingDir, targetDir);
    return manifest;
  } catch (error) {
    await fs.rm(stagingDir, { recursive: true, force: true });
    throw error;
  }
}

export async function validateBundle(bundleDir, env = process.env) {
  const manifestPath = path.join(bundleDir, 'manifest.json');
  const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
  if (manifest.schemaVersion !== SCHEMA_VERSION || typeof manifest.sourceProjectId !== 'string' ||
      !manifest.sourceProjectId.trim() || typeof manifest.generatedAt !== 'string' ||
      !Number.isFinite(Date.parse(manifest.generatedAt)) || !manifest.collections ||
      typeof manifest.collections !== 'object' || Array.isArray(manifest.collections) ||
      typeof manifest.manifestHmacSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.manifestHmacSha256)) {
    throw new Error('[FINAL_BACKUP] Invalid or unsupported manifest schema.');
  }
  const expectedMac = manifestMac(manifest, env);
  const supplied = Buffer.from(manifest.manifestHmacSha256, 'hex');
  const expected = Buffer.from(expectedMac, 'hex');
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    throw new Error('[FINAL_BACKUP] Manifest authentication failed; metadata may be altered.');
  }

  const allRecords = [];
  const seenDocuments = new Set();
  for (const collectionPath of Object.keys(manifest.collections).sort()) {
    if (!validateCollectionPath(collectionPath)) throw new Error('[FINAL_BACKUP] Invalid collection path: ' + collectionPath);
    const meta = manifest.collections[collectionPath];
    if (!meta || !Number.isInteger(meta.documentCount) || meta.documentCount < 0 ||
        typeof meta.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(meta.sha256) ||
        meta.file !== recordsFileName(collectionPath)) {
      throw new Error('[FINAL_BACKUP] Invalid manifest entry: ' + collectionPath);
    }
    const encryptedPayload = await fs.readFile(path.join(bundleDir, meta.file), 'utf8');
    if (meta.fileSha256 !== undefined) {
      if (typeof meta.fileSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(meta.fileSha256) ||
          sha256(encryptedPayload) !== meta.fileSha256) {
        throw new Error('[FINAL_BACKUP] Encrypted file SHA-256 mismatch: ' + collectionPath);
      }
    }
    const plaintext = decryptText(encryptedPayload, env);
    if (sha256(plaintext) !== meta.sha256) throw new Error('[FINAL_BACKUP] SHA-256 mismatch: ' + collectionPath);
    const parsed = JSON.parse(plaintext);
    if (parsed.collectionPath !== collectionPath || !Array.isArray(parsed.documents) ||
        parsed.documents.length !== meta.documentCount) {
      throw new Error('[FINAL_BACKUP] Collection path/count mismatch: ' + collectionPath);
    }
    for (const doc of parsed.documents) {
      if (!doc || typeof doc.path !== 'string' ||
          doc.path.split('/').length !== collectionPath.split('/').length + 1 ||
          !doc.path.startsWith(collectionPath + '/') || !doc.data || typeof doc.data !== 'object' ||
          Array.isArray(doc.data) || seenDocuments.has(doc.path)) {
        throw new Error('[FINAL_BACKUP] Invalid or duplicate document record in ' + collectionPath);
      }
      seenDocuments.add(doc.path);
      allRecords.push(doc);
    }
  }
  return { manifest, records: allRecords };
}
