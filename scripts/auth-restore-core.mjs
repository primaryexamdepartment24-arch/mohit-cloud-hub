import { PRODUCTION_PROJECT_ID, PRODUCTION_PROJECT_NUMBER, STAGING_PROJECT_ID, stableStringify } from './backup-core.mjs';

export const AUTH_RESTORE_CONFIRMATION = 'I_UNDERSTAND_NON_PROD_AUTH_RESTORE';
export const AUTH_IMPORT_MAX_USERS = 1000;

export function enforceAuthRestoreSafety({ dryRun, sourceProjectId, targetProjectId, confirmation }) {
  if (typeof sourceProjectId !== 'string' || sourceProjectId !== STAGING_PROJECT_ID) {
    throw new Error('[AUTH_RESTORE] Backup source is not the approved staging project.');
  }
  if (typeof targetProjectId !== 'string' || !targetProjectId.trim()) {
    throw new Error('[AUTH_RESTORE] Set FIREBASE_AUTH_TARGET_PROJECT_ID explicitly.');
  }
  if ([PRODUCTION_PROJECT_ID, PRODUCTION_PROJECT_NUMBER, STAGING_PROJECT_ID].includes(targetProjectId)) {
    throw new Error('[AUTH_RESTORE] Production and source projects are blocked as restore targets.');
  }
  if (!dryRun && confirmation !== AUTH_RESTORE_CONFIRMATION) {
    throw new Error('[AUTH_RESTORE] Exact non-production confirmation is required.');
  }
}

function isStandardBase64(value) {
  if (typeof value !== 'string' || !value || value.length % 4 !== 0 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return false;
  return Buffer.from(value, 'base64').toString('base64') === value;
}

export function validateAuthImportPayload(parsed) {
  const users = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.users) ? parsed.users : null;
  if (!users) throw new Error('[AUTH_RESTORE] Unsupported Firebase Auth export JSON structure.');
  if (users.length === 0) throw new Error('[AUTH_RESTORE] Empty Auth backup: refusing a no-op or ambiguous restore.');
  if (users.length > AUTH_IMPORT_MAX_USERS) {
    throw new Error('[AUTH_RESTORE] More than 1000 users: refusing multi-batch restore.');
  }
  const seenUids = new Set();
  const seenEmails = new Set();
  const seenPhones = new Set();
  for (const user of users) {
    if (!user || typeof user !== 'object' || Array.isArray(user) ||
        typeof user.localId !== 'string' || !user.localId.trim() || user.localId.length > 128) {
      throw new Error('[AUTH_RESTORE] Every account must have a localId between 1 and 128 characters.');
    }
    if (seenUids.has(user.localId)) throw new Error('[AUTH_RESTORE] Duplicate UID in backup.');
    seenUids.add(user.localId);
    if (user.displayName !== undefined && typeof user.displayName !== 'string') throw new Error('[AUTH_RESTORE] Invalid displayName field.');
    if (user.photoUrl !== undefined && typeof user.photoUrl !== 'string') throw new Error('[AUTH_RESTORE] Invalid photoUrl field.');
    if (user.passwordHash !== undefined && typeof user.passwordHash !== 'string') throw new Error('[AUTH_RESTORE] Invalid passwordHash field.');
    if (user.salt !== undefined && typeof user.salt !== 'string') throw new Error('[AUTH_RESTORE] Invalid password salt field.');
    if (user.emailVerified !== undefined && typeof user.emailVerified !== 'boolean') throw new Error('[AUTH_RESTORE] Invalid emailVerified field.');
    if (user.disabled !== undefined && typeof user.disabled !== 'boolean') throw new Error('[AUTH_RESTORE] Invalid disabled field.');
    if (user.email !== undefined && user.email !== null) {
      if (typeof user.email !== 'string' || !user.email.trim()) throw new Error('[AUTH_RESTORE] Invalid email field.');
      const email = user.email.trim().toLowerCase();
      if (seenEmails.has(email)) throw new Error('[AUTH_RESTORE] Duplicate email in backup.');
      seenEmails.add(email);
    }
    if (user.phoneNumber !== undefined && user.phoneNumber !== null) {
      if (typeof user.phoneNumber !== 'string' || !user.phoneNumber.trim()) throw new Error('[AUTH_RESTORE] Invalid phone number field.');
      if (seenPhones.has(user.phoneNumber)) throw new Error('[AUTH_RESTORE] Duplicate phone number in backup.');
      seenPhones.add(user.phoneNumber);
    }
    const hasHash = typeof user.passwordHash === 'string' && user.passwordHash.length > 0;
    const hasSalt = typeof user.salt === 'string' && user.salt.length > 0;
    if (hasHash !== hasSalt) throw new Error('[AUTH_RESTORE] Password hash and salt must either both exist or both be absent.');
    if (hasHash && (!isStandardBase64(user.passwordHash) || !isStandardBase64(user.salt))) {
      throw new Error('[AUTH_RESTORE] Password hash and salt must use valid standard Base64 encoding.');
    }
    if (user.mfaInfo !== undefined && (!Array.isArray(user.mfaInfo) || user.mfaInfo.length > 0)) {
      throw new Error('[AUTH_RESTORE] MFA enrollment data is present but this restore runner does not yet support importing MFA factors.');
    }
    if (user.providerUserInfo !== undefined && (!Array.isArray(user.providerUserInfo) ||
        user.providerUserInfo.some(provider => !provider || typeof provider !== 'object' || Array.isArray(provider) ||
          typeof provider.rawId !== 'string' || !provider.rawId.trim() ||
          typeof provider.providerId !== 'string' || !provider.providerId.trim() ||
          ['email', 'displayName', 'photoUrl', 'phoneNumber'].some(field => provider[field] !== undefined && typeof provider[field] !== 'string')))) {
      throw new Error('[AUTH_RESTORE] Invalid provider metadata.');
    }
    if (user.customAttributes !== undefined && user.customAttributes !== '') {
      if (typeof user.customAttributes !== 'string') throw new Error('[AUTH_RESTORE] Invalid custom claims encoding.');
      let claims;
      try { claims = JSON.parse(user.customAttributes); } catch { throw new Error('[AUTH_RESTORE] Invalid custom claims JSON.'); }
      if (!claims || typeof claims !== 'object' || Array.isArray(claims)) throw new Error('[AUTH_RESTORE] Custom claims must be a JSON object.');
    }
  }
  return { users, userCount: users.length, hasPasswordHashes: users.some(user => typeof user.passwordHash === 'string' && user.passwordHash.length > 0) };
}

function toFirebaseIsoTimestamp(value, fieldName) {
  if (value === undefined || value === null || value === '') return undefined;
  const date = typeof value === 'number' || /^\d+$/.test(String(value))
    ? new Date(Number(value))
    : new Date(String(value));
  if (!Number.isFinite(date.getTime())) throw new Error('[AUTH_RESTORE] Invalid ' + fieldName + ' timestamp.');
  return date.toISOString();
}

export function buildAuthImportRecords(users, { decodeBase64 = value => Buffer.from(value, 'base64') } = {}) {
  // Complete all fallible metadata/claims mapping before allocating password buffers.
  const records = users.map(user => {
    const record = {
      uid: user.localId,
      ...(user.email !== undefined && user.email !== null ? { email: user.email } : {}),
      ...(user.emailVerified !== undefined ? { emailVerified: user.emailVerified } : {}),
      ...(user.displayName !== undefined ? { displayName: user.displayName } : {}),
      ...(user.photoUrl !== undefined ? { photoURL: user.photoUrl } : {}),
      ...(user.phoneNumber !== undefined && user.phoneNumber !== null ? { phoneNumber: user.phoneNumber } : {}),
      ...(user.disabled !== undefined ? { disabled: user.disabled } : {}),
      ...(user.providerUserInfo ? { providerData: user.providerUserInfo.map(provider => ({
        ...(provider.rawId !== undefined ? { uid: provider.rawId } : {}),
        ...(provider.providerId !== undefined ? { providerId: provider.providerId } : {}),
        ...(provider.email !== undefined ? { email: provider.email } : {}),
        ...(provider.displayName !== undefined ? { displayName: provider.displayName } : {}),
        ...(provider.photoUrl !== undefined ? { photoURL: provider.photoUrl } : {}),
        ...(provider.phoneNumber !== undefined ? { phoneNumber: provider.phoneNumber } : {})
      })) } : {})
    };
    if (user.customAttributes) record.customClaims = JSON.parse(user.customAttributes);
    if (user.createdAt || user.lastSignedInAt) {
      record.metadata = {
        ...(user.createdAt ? { creationTime: toFirebaseIsoTimestamp(user.createdAt, 'createdAt') } : {}),
        ...(user.lastSignedInAt ? { lastSignInTime: toFirebaseIsoTimestamp(user.lastSignedInAt, 'lastSignedInAt') } : {})
      };
    }
    return record;
  });

  // Track every sensitive allocation immediately. If any later allocation fails,
  // zero all buffers already created and remove their references before rethrowing.
  const sensitiveBuffers = [];
  try {
    for (let index = 0; index < users.length; index++) {
      const user = users[index];
      if (typeof user.passwordHash === 'string' && user.passwordHash.length > 0) {
        const passwordHash = decodeBase64(user.passwordHash);
        sensitiveBuffers.push(passwordHash);
        records[index].passwordHash = passwordHash;

        const passwordSalt = decodeBase64(user.salt);
        sensitiveBuffers.push(passwordSalt);
        records[index].passwordSalt = passwordSalt;
      }
    }
    return records;
  } catch (error) {
    for (const buffer of sensitiveBuffers) buffer.fill(0);
    for (const record of records) {
      delete record.passwordHash;
      delete record.passwordSalt;
    }
    throw error;
  }
}

function normalizedProviderData(providers = []) {
  return providers.map(provider => Object.fromEntries(Object.entries({
    uid: provider.uid,
    providerId: provider.providerId,
    email: provider.email,
    displayName: provider.displayName,
    photoURL: provider.photoURL,
    phoneNumber: provider.phoneNumber
  }).filter(([, value]) => value !== undefined))).sort((a, b) => String(a.providerId).localeCompare(String(b.providerId)) || String(a.uid).localeCompare(String(b.uid)));
}

export function verifyImportedAuthUsers(expectedRecords, actualUsers) {
  const actualByUid = new Map(actualUsers.map(user => [user.uid, user]));
  const expectedUids = new Set(expectedRecords.map(user => user.uid));
  let mismatchCount = actualUsers.length === expectedUids.size ? 0 : 1;
  const fields = ['email', 'emailVerified', 'displayName', 'photoURL', 'phoneNumber', 'disabled'];
  for (const expected of expectedRecords) {
    const actual = actualByUid.get(expected.uid);
    if (!actual) { mismatchCount++; continue; }
    for (const field of fields) {
      if (Object.hasOwn(expected, field) && actual[field] !== expected[field]) mismatchCount++;
    }
    if (Object.hasOwn(expected, 'providerData') &&
        stableStringify(normalizedProviderData(actual.providerData)) !== stableStringify(normalizedProviderData(expected.providerData))) mismatchCount++;
    if (Object.hasOwn(expected, 'customClaims') &&
        stableStringify(actual.customClaims || {}) !== stableStringify(expected.customClaims || {})) mismatchCount++;
    if (expected.metadata) {
      for (const field of ['creationTime', 'lastSignInTime']) {
        if (expected.metadata[field] && actual.metadata?.[field] !== expected.metadata[field]) mismatchCount++;
      }
    }
  }
  return { exactUidSet: mismatchCount === 0, mismatchCount };
}
