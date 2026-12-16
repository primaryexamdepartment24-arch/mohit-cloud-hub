import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { decryptText, encryptText, sha256, stableStringify, STAGING_PROJECT_ID } from './backup-core.mjs';

function manifestMac(manifest, env = process.env) {
  const { manifestHmacSha256, ...unsigned } = manifest;
  const raw = Buffer.from(env.BACKUP_ENCRYPTION_KEY || '', 'base64');
  if (raw.length !== 32) throw new Error('[AUTH_BACKUP] A valid 32-byte encryption key is required.');
  const salt = Buffer.from(manifest.manifestSalt || '', 'base64');
  if (salt.length !== 16) throw new Error('[AUTH_BACKUP] Invalid Auth manifest salt.');
  const key = Buffer.from(crypto.hkdfSync('sha256', raw, salt, Buffer.from('KVS-SAMADHAN-AUTH-MANIFEST-HMAC-V1\\0'), 32));
  raw.fill(0);
  try { return crypto.createHmac('sha256', key).update(stableStringify(unsigned)).digest('hex'); }
  finally { key.fill(0); }
}
function usersFromExport(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && Array.isArray(parsed.users)) return parsed.users;
  throw new Error('[AUTH_BACKUP] Unsupported Firebase Auth JSON export structure.');
}
export async function createAuthBundle({ outputDir, sourceProjectId, plaintext, env = process.env, generatedAt = new Date().toISOString() }) {
  if (sourceProjectId !== STAGING_PROJECT_ID) throw new Error('[AUTH_BACKUP] Auth backup source must be the approved staging project.');
  const parsed = JSON.parse(plaintext), userCount = usersFromExport(parsed).length;
  const encrypted = encryptText(plaintext, env), target = path.resolve(outputDir), parent = path.dirname(target);
  await fs.mkdir(parent, { recursive: true });
  try { await fs.lstat(target); throw new Error('[AUTH_BACKUP] Output directory exists; refusing overwrite.'); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temp = await fs.mkdtemp(path.join(parent, '.' + path.basename(target) + '.tmp-'));
  try {
    await fs.chmod(temp, 0o700);
    await fs.writeFile(path.join(temp, 'auth-users.json.enc'), encrypted, { flag: 'wx', mode: 0o600 });
    const manifest = { schemaVersion: 1, sourceProjectId, generatedAt, userCount, plaintextSha256: sha256(plaintext), encryptedSha256: sha256(encrypted), manifestSalt: crypto.randomBytes(16).toString('base64') };
    manifest.manifestHmacSha256 = manifestMac(manifest, env);
    await fs.writeFile(path.join(temp, 'auth-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await fs.rename(temp, target);
    return manifest;
  } catch (error) { await fs.rm(temp, { recursive: true, force: true }); throw error; }
}
export async function validateAuthBundle(bundleDir, env = process.env) {
  const manifest = JSON.parse(await fs.readFile(path.join(bundleDir, 'auth-manifest.json'), 'utf8'));
  if (manifest.schemaVersion !== 1 || manifest.sourceProjectId !== STAGING_PROJECT_ID ||
      !Number.isInteger(manifest.userCount) || manifest.userCount < 0 ||
      !/^[a-f0-9]{64}$/.test(manifest.plaintextSha256 || '') || !/^[a-f0-9]{64}$/.test(manifest.encryptedSha256 || '') ||
      !/^[a-f0-9]{64}$/.test(manifest.manifestHmacSha256 || '')) {
    throw new Error('[AUTH_BACKUP] Invalid Auth backup manifest.');
  }
  const expectedMac = Buffer.from(manifestMac(manifest, env), 'hex');
  const suppliedMac = Buffer.from(manifest.manifestHmacSha256, 'hex');
  if (expectedMac.length !== suppliedMac.length || !crypto.timingSafeEqual(expectedMac, suppliedMac)) throw new Error('[AUTH_BACKUP] Auth manifest authentication failed.');
  const encrypted = await fs.readFile(path.join(bundleDir, 'auth-users.json.enc'), 'utf8');
  if (sha256(encrypted) !== manifest.encryptedSha256) throw new Error('[AUTH_BACKUP] Encrypted Auth backup checksum mismatch.');
  const plaintext = decryptText(encrypted, env);
  if (sha256(plaintext) !== manifest.plaintextSha256) throw new Error('[AUTH_BACKUP] Auth backup plaintext checksum mismatch.');
  if (usersFromExport(JSON.parse(plaintext)).length !== manifest.userCount) throw new Error('[AUTH_BACKUP] Auth backup user count mismatch.');
  return { manifest, plaintext };
}
