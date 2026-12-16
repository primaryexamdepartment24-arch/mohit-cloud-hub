/**
 * Create-only, multi-batch Firestore restore engine.
 * A Firestore batch is atomic, but the complete restore is not. On a later
 * failure this function reports how many earlier batches committed and stops;
 * it never attempts rollback, delete, overwrite, or blind resume.
 */
export async function restoreRecords({ db, records, deserialize, batchLimit = 400 }) {
  if (!db || typeof db.doc !== 'function' || typeof db.getAll !== 'function' ||
      typeof db.batch !== 'function') throw new Error('[FINAL_BACKUP] Invalid Firestore adapter.');
  if (!Array.isArray(records) || typeof deserialize !== 'function' ||
      !Number.isInteger(batchLimit) || batchLimit < 1) {
    throw new Error('[FINAL_BACKUP] Invalid restore input.');
  }

  // Complete destination preflight before any writes.
  for (let offset = 0; offset < records.length; offset += batchLimit) {
    const refs = records.slice(offset, offset + batchLimit).map(record => db.doc(record.path));
    const existing = await db.getAll(...refs);
    const conflicts = existing.filter(snapshot => snapshot.exists).map(snapshot => snapshot.ref.path);
    if (conflicts.length) {
      throw new Error('[FINAL_BACKUP] Restore destination is not empty at bundle paths; refusing overwrite: ' +
        conflicts.slice(0, 10).join(', '));
    }
  }

  // Deserialize all values before the first commit so malformed payloads do
  // not cause an avoidable partial restore after earlier batches have landed.
  const prepared = records.map(record => ({
    ref: db.doc(record.path),
    data: deserialize(record.data)
  }));

  let committedBatchCount = 0;
  for (let offset = 0; offset < prepared.length; offset += batchLimit) {
    const batch = db.batch();
    for (const item of prepared.slice(offset, offset + batchLimit)) batch.create(item.ref, item.data);
    try {
      await batch.commit();
      committedBatchCount += 1;
    } catch (cause) {
      const error = new Error(
        '[FINAL_BACKUP] Restore stopped after ' + committedBatchCount +
        ' batch(es) committed; destination may be partial. Isolate it and do not blindly rerun.'
      );
      error.name = 'PartialRestoreError';
      error.committedBatchCount = committedBatchCount;
      error.cause = cause;
      throw error;
    }
  }
  return { documentCount: prepared.length, committedBatchCount };
}
