import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_RESTORE_CONFIRMATION,
  enforceAuthRestoreSafety,
  validateAuthImportPayload,
  buildAuthImportRecords,
  verifyImportedAuthUsers
} from '../scripts/auth-restore-core.mjs';
import { STAGING_PROJECT_ID } from '../scripts/backup-core.mjs';

const safe = { dryRun: false, sourceProjectId: STAGING_PROJECT_ID, targetProjectId: 'kvs-samadhan-auth-restore-test', confirmation: AUTH_RESTORE_CONFIRMATION };

test('Auth restore accepts only explicit isolated non-production target and exact confirmation', () => {
  assert.doesNotThrow(() => enforceAuthRestoreSafety(safe));
  assert.throws(() => enforceAuthRestoreSafety({ ...safe, targetProjectId: 'mohit-cloud-hub' }), /blocked/);
  assert.throws(() => enforceAuthRestoreSafety({ ...safe, targetProjectId: '572884166400' }), /blocked/);
  assert.throws(() => enforceAuthRestoreSafety({ ...safe, targetProjectId: STAGING_PROJECT_ID }), /blocked/);
  assert.throws(() => enforceAuthRestoreSafety({ ...safe, targetProjectId: '' }), /explicitly/);
  assert.throws(() => enforceAuthRestoreSafety({ ...safe, confirmation: 'I_UNDERSTAND_STAGING_EXPORT' }), /Exact non-production confirmation/);
  assert.throws(() => enforceAuthRestoreSafety({ ...safe, sourceProjectId: 'unknown-project' }), /source/);
});

test('Auth restore dry-run still validates target but does not require live confirmation', () => {
  assert.doesNotThrow(() => enforceAuthRestoreSafety({ ...safe, dryRun: true, confirmation: undefined }));
});

test('Auth export payload validates and counts users without exposing identifiers', () => {
  const result = validateAuthImportPayload({ users: [{ localId: 'synthetic-uid', email: 'synthetic@example.invalid' }] });
  assert.equal(result.userCount, 1);
  assert.equal(result.hasPasswordHashes, false);
});

test('Auth payload rejects duplicate UIDs, emails, and phone numbers', () => {
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1' }, { localId: 'u1' }]), /Duplicate UID/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', email: 'A@example.invalid' }, { localId: 'u2', email: 'a@example.invalid' }]), /Duplicate email/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', phoneNumber: '+10000000001' }, { localId: 'u2', phoneNumber: '+10000000001' }]), /Duplicate phone/);
});

test('Auth payload rejects missing UID, malformed providers, claims and hash/salt mismatch', () => {
  assert.throws(() => validateAuthImportPayload([{ email: 'x@example.invalid' }]), /localId/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', providerUserInfo: {} }]), /provider metadata/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', customAttributes: '{bad' }]), /claims JSON/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', passwordHash: 'aGVsbG8=' }]), /hash and salt/);
});

test('Auth restore refuses more than one SDK batch to avoid partial multi-batch replay', () => {
  const users = Array.from({ length: 1001 }, (_, i) => ({ localId: 'uid-' + i }));
  assert.throws(() => validateAuthImportPayload(users), /multi-batch/);
});

test('Auth import record mapping preserves provider data, custom claims and metadata', () => {
  const [record] = buildAuthImportRecords([{
    localId: 'uid-1', email: 'synthetic@example.invalid', emailVerified: true,
    displayName: 'Synthetic', photoUrl: 'https://example.invalid/avatar.png',
    providerUserInfo: [{ rawId: 'google-uid', providerId: 'google.com', email: 'synthetic@example.invalid' }],
    customAttributes: '{"role":"teacher"}', createdAt: '1700000000000', lastSignedInAt: '1700000001000',
    passwordHash: Buffer.from('hash').toString('base64'), salt: Buffer.from('salt').toString('base64')
  }]);
  assert.equal(record.uid, 'uid-1');
  assert.equal(record.photoURL, 'https://example.invalid/avatar.png');
  assert.equal(record.providerData[0].uid, 'google-uid');
  assert.deepEqual(record.customClaims, { role: 'teacher' });
  assert.equal(record.passwordHash.toString(), 'hash');
  assert.equal(record.passwordSalt.toString(), 'salt');
  assert.equal(record.metadata.creationTime, '2023-11-14T22:13:20.000Z');
});

test('Auth payload rejects malformed provider records and non-boolean flags', () => {
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', providerUserInfo: [{ providerId: 'google.com' }] }]), /provider metadata/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', emailVerified: 'false' }]), /emailVerified/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', disabled: 'false' }]), /disabled/);
});

test('Auth metadata timestamps are normalized to ISO-8601 and invalid values fail closed', () => {
  const [record] = buildAuthImportRecords([{ localId: 'u1', createdAt: '1700000000000' }]);
  assert.equal(record.metadata.creationTime, '2023-11-14T22:13:20.000Z');
  assert.throws(() => buildAuthImportRecords([{ localId: 'u1', createdAt: 'not-a-date' }]), /Invalid createdAt timestamp/);
});

test('Auth payload rejects empty exports and malformed Base64 password material', () => {
  assert.throws(() => validateAuthImportPayload({ users: [] }), /Empty Auth backup/);
  assert.throws(() => validateAuthImportPayload([{
    localId: 'u1', passwordHash: 'not-base64!', salt: Buffer.from('salt').toString('base64')
  }]), /valid standard Base64/);
  assert.throws(() => validateAuthImportPayload([{
    localId: 'u1', passwordHash: Buffer.from('hash').toString('base64'), salt: 'not-base64!'
  }]), /valid standard Base64/);
});

test('Auth post-import verification checks profile, provider data, claims and metadata', () => {
  const [expected] = buildAuthImportRecords([{
    localId: 'uid-verify', email: 'verify@example.invalid', emailVerified: true,
    displayName: 'Synthetic', photoUrl: 'https://example.invalid/photo.png',
    phoneNumber: '+10000000001', disabled: false,
    providerUserInfo: [{ rawId: 'provider-uid', providerId: 'google.com', email: 'verify@example.invalid' }],
    customAttributes: '{"role":"teacher"}',
    createdAt: '1700000000000', lastSignedInAt: '1700000001000'
  }]);
  const actual = {
    uid: expected.uid, email: expected.email, emailVerified: expected.emailVerified,
    displayName: expected.displayName, photoURL: expected.photoURL,
    phoneNumber: expected.phoneNumber, disabled: expected.disabled,
    providerData: expected.providerData, customClaims: expected.customClaims,
    metadata: expected.metadata
  };
  assert.deepEqual(verifyImportedAuthUsers([expected], [actual]), { exactUidSet: true, mismatchCount: 0 });
  assert.equal(verifyImportedAuthUsers([expected], [{ ...actual, disabled: true }]).exactUidSet, false);
  assert.equal(verifyImportedAuthUsers([expected], [{ ...actual, customClaims: { role: 'admin' } }]).exactUidSet, false);
  assert.equal(verifyImportedAuthUsers([expected], [{ ...actual, providerData: [] }]).exactUidSet, false);
  assert.equal(verifyImportedAuthUsers([expected], []).exactUidSet, false);
});

test('Auth payload rejects malformed optional profile, hash and provider fields', () => {
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', displayName: 42 }]), /displayName/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', photoUrl: 42 }]), /photoUrl/);
  assert.throws(() => validateAuthImportPayload([{ localId: 'u1', passwordHash: 42, salt: 42 }]), /passwordHash/);
  assert.throws(() => validateAuthImportPayload([{
    localId: 'u1', providerUserInfo: [{ rawId: 'p1', providerId: 'google.com', email: 42 }]
  }]), /provider metadata/);
});


test('Auth payload rejects UIDs longer than Firebase Auth allows', () => {
  assert.throws(() => validateAuthImportPayload([{ localId: 'u'.repeat(129) }]), /1 and 128 characters/);
  assert.doesNotThrow(() => validateAuthImportPayload([{ localId: 'u'.repeat(128) }]));
});


test('Auth payload rejects MFA enrollments until MFA import mapping is implemented', () => {
  assert.throws(() => validateAuthImportPayload([{ localId: 'mfa-user', mfaInfo: [{ mfaEnrollmentId: 'factor-1' }] }]), /does not yet support importing MFA factors/);
  assert.doesNotThrow(() => validateAuthImportPayload([{ localId: 'no-mfa-user', mfaInfo: [] }]));
});


test('Auth import mapping omits null optional email and phone fields accepted by validation', () => {
  const [record] = buildAuthImportRecords([{
    localId: 'uid-null-optionals', email: null, phoneNumber: null
  }]);
  assert.equal(Object.hasOwn(record, 'email'), false);
  assert.equal(Object.hasOwn(record, 'phoneNumber'), false);
  assert.doesNotThrow(() => validateAuthImportPayload([{
    localId: 'uid-null-optionals', email: null, phoneNumber: null
  }]));
});

test('Auth record mapping validates all timestamps before allocating password buffers', () => {
  const hash = Buffer.from('synthetic-hash').toString('base64');
  const salt = Buffer.from('synthetic-salt').toString('base64');
  assert.throws(() => buildAuthImportRecords([
    { localId: 'uid-with-hash', passwordHash: hash, salt },
    { localId: 'uid-bad-time', createdAt: 'not-a-date' }
  ]), /Invalid createdAt timestamp/);
});


test('Auth record mapping zeroes every allocated password buffer if a later allocation fails', () => {
  const hash = Buffer.from('synthetic-hash').toString('base64');
  const salt = Buffer.from('synthetic-salt').toString('base64');
  const allocated = [];
  let calls = 0;
  const decodeBase64 = value => {
    calls++;
    if (calls === 3) throw new Error('synthetic allocation failure');
    const buffer = Buffer.from(value, 'base64');
    allocated.push(buffer);
    return buffer;
  };

  assert.throws(() => buildAuthImportRecords([
    { localId: 'uid-one', passwordHash: hash, salt },
    { localId: 'uid-two', passwordHash: hash, salt }
  ], { decodeBase64 }), /synthetic allocation failure/);

  assert.equal(allocated.length, 2);
  assert.ok(allocated.every(buffer => buffer.every(byte => byte === 0)));
});

test('Auth record mapping clears a hash buffer if salt allocation fails immediately after it', () => {
  const hash = Buffer.from('synthetic-hash').toString('base64');
  const allocated = [];
  const decodeBase64 = value => {
    if (allocated.length === 1) throw new Error('synthetic salt allocation failure');
    const buffer = Buffer.from(value, 'base64');
    allocated.push(buffer);
    return buffer;
  };

  assert.throws(() => buildAuthImportRecords([
    { localId: 'uid-one', passwordHash: hash, salt: Buffer.from('salt').toString('base64') }
  ], { decodeBase64 }), /synthetic salt allocation failure/);
  assert.equal(allocated.length, 1);
  assert.ok(allocated[0].every(byte => byte === 0));
});
