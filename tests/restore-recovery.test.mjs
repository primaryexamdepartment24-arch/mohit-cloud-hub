import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreRecords } from '../scripts/restore-core.mjs';

function makeFakeFirestore({ failCommitAt = Infinity, existingPaths = [] } = {}) {
  const stored = new Map();
  let commitCalls = 0;
  let createCalls = 0;
  const db = {
    doc(path) { return { path }; },
    async getAll(...refs) {
      return refs.map(ref => ({ exists: existingPaths.includes(ref.path) || stored.has(ref.path), ref }));
    },
    batch() {
      const pending = [];
      return {
        create(ref, data) { createCalls += 1; pending.push({ ref, data }); },
        async commit() {
          commitCalls += 1;
          if (commitCalls === failCommitAt) throw new Error('synthetic injected batch failure');
          for (const { ref, data } of pending) {
            if (stored.has(ref.path)) throw new Error('create-only conflict');
            stored.set(ref.path, data);
          }
        }
      };
    }
  };
  return { db, stored, get commitCalls() { return commitCalls; }, get createCalls() { return createCalls; } };
}

const records = Array.from({ length: 5 }, (_, i) => ({
  path: 'syntheticRecords/doc-' + i,
  data: { value: 'synthetic-' + i }
}));

test('partial batch failure stops safely and reports committed batches without rollback or overwrite', async () => {
  const fake = makeFakeFirestore({ failCommitAt: 2 });
  await assert.rejects(
    restoreRecords({ db: fake.db, records, deserialize: value => value, batchLimit: 2 }),
    error => {
      assert.equal(error.name, 'PartialRestoreError');
      assert.equal(error.committedBatchCount, 1);
      assert.match(error.message, /destination may be partial/);
      assert.match(error.message, /do not blindly rerun/);
      assert.match(error.cause.message, /synthetic injected batch failure/);
      return true;
    }
  );
  assert.equal(fake.commitCalls, 2);
  assert.equal(fake.stored.size, 2);
  assert.deepEqual([...fake.stored.keys()], ['syntheticRecords/doc-0', 'syntheticRecords/doc-1']);
  assert.equal(fake.createCalls, 4);
  assert.equal(typeof fake.db.delete, 'undefined');
  assert.equal(typeof fake.db.doc('syntheticRecords/doc-0').delete, 'undefined');
});

test('fresh empty non-production target can restore the same synthetic bundle from the beginning', async () => {
  const fake = makeFakeFirestore();
  const result = await restoreRecords({ db: fake.db, records, deserialize: value => value, batchLimit: 2 });
  assert.deepEqual(result, { documentCount: 5, committedBatchCount: 3 });
  assert.equal(fake.stored.size, 5);
  assert.deepEqual(fake.stored.get('syntheticRecords/doc-4'), { value: 'synthetic-4' });
});

test('preflight conflict aborts before any batch commit', async () => {
  const fake = makeFakeFirestore({ existingPaths: ['syntheticRecords/doc-3'] });
  await assert.rejects(
    restoreRecords({ db: fake.db, records, deserialize: value => value, batchLimit: 2 }),
    /refusing overwrite/
  );
  assert.equal(fake.commitCalls, 0);
  assert.equal(fake.stored.size, 0);
});
