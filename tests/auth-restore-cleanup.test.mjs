import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupAuthRestoreResources } from '../scripts/auth-restore-cleanup.mjs';

test('cleanup zeroes password hash, salt, SCRYPT key and salt separator buffers', async () => {
  const records = [{
    passwordHash: Buffer.from('synthetic-hash'),
    passwordSalt: Buffer.from('synthetic-salt')
  }];
  const hash = {
    key: Buffer.from('synthetic-scrypt-key'),
    saltSeparator: Buffer.from('synthetic-separator')
  };
  await cleanupAuthRestoreResources({ records, hash });
  for (const buffer of [records[0].passwordHash, records[0].passwordSalt, hash.key, hash.saltSeparator]) {
    assert.equal(buffer.every(byte => byte === 0), true);
  }
});

test('cleanup attempts Admin app deletion after clearing secrets', async () => {
  const key = Buffer.from('synthetic-key');
  let deleted = false;
  await cleanupAuthRestoreResources({
    hash: { key, saltSeparator: Buffer.alloc(0) },
    app: { async delete() { deleted = true; } },
    logger: { log() {}, error() {} }
  });
  assert.equal(key.every(byte => byte === 0), true);
  assert.equal(deleted, true);
});

test('cleanup reports app deletion failure without leaking secrets or masking cleanup', async () => {
  const key = Buffer.from('synthetic-key');
  const messages = [];
  await cleanupAuthRestoreResources({
    hash: { key, saltSeparator: Buffer.alloc(0) },
    app: { async delete() { throw new Error('synthetic cleanup failure'); } },
    logger: { log() {}, error(message) { messages.push(message); } }
  });
  assert.equal(key.every(byte => byte === 0), true);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /do not retry automatically/);
  assert.doesNotMatch(messages[0], /synthetic-key|synthetic cleanup failure/);
});

test('one unexpected buffer cleanup failure does not block other buffers or Admin app deletion', async () => {
  const passwordSalt = Buffer.from('synthetic-salt');
  const scryptKey = Buffer.from('synthetic-scrypt-key');
  const messages = [];
  let deleted = false;
  const badBuffer = { fill() { throw new Error('synthetic buffer failure'); } };

  await cleanupAuthRestoreResources({
    records: [{ passwordHash: badBuffer, passwordSalt }],
    hash: { key: scryptKey, saltSeparator: Buffer.alloc(0) },
    app: { async delete() { deleted = true; } },
    logger: { log() {}, error(message) { messages.push(message); } }
  });

  assert.equal(passwordSalt.every(byte => byte === 0), true);
  assert.equal(scryptKey.every(byte => byte === 0), true);
  assert.equal(deleted, true);
  assert.equal(messages.length, 1);
  assert.doesNotMatch(messages[0], /synthetic buffer failure/);
});
