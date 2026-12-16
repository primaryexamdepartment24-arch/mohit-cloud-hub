import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

function isLoopbackHost(value) {
  if (typeof value !== 'string' || !value) return false;
  try {
    const parsed = new URL('http://' + value);
    return ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname) && Boolean(parsed.port);
  } catch { return false; }
}
const projectId = process.env.GCLOUD_PROJECT || process.env.GOOGLE_CLOUD_PROJECT;
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const firestoreHost = process.env.FIRESTORE_EMULATOR_HOST;
if (!isLoopbackHost(authHost) || !isLoopbackHost(firestoreHost)) {
  console.error('[SYNTHETIC_SEED] Refusing to run: both Auth and Firestore emulator hosts must be loopback addresses.');
  process.exit(1);
}
if (!projectId || !projectId.startsWith('demo-') || ['mohit-cloud-hub', '572884166400'].includes(projectId)) {
  console.error('[SYNTHETIC_SEED] Refusing to run: project ID must be a demo-* emulator project.');
  process.exit(1);
}
try {
  const fixturePath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'staging-synthetic-data.json');
  const fixture = JSON.parse(await fs.readFile(fixturePath, 'utf8'));
  if (!fixture.authUsers.every(user => String(user.email).endsWith('.invalid'))) throw new Error('Fixture contains a non-reserved email domain.');
  const app = initializeApp({ projectId });
  const auth = getAuth(app), db = getFirestore(app);
  for (const user of fixture.authUsers) {
    const record = { uid: user.localId, email: user.email, displayName: user.displayName, emailVerified: user.emailVerified, disabled: user.disabled };
    try { await auth.createUser(record); }
    catch (error) {
      if (error.code !== 'auth/uid-already-exists' && error.code !== 'auth/email-already-exists') throw error;
      await auth.updateUser(user.localId, record);
    }
  }
  let documentCount = 0;
  for (const [collection, documents] of Object.entries(fixture.firestore)) {
    for (const [id, data] of Object.entries(documents)) {
      await db.collection(collection).doc(id).set(data);
      documentCount += 1;
    }
  }
  for (const user of fixture.authUsers) {
    const stored = await auth.getUser(user.localId);
    if (stored.email !== user.email) throw new Error('Auth emulator read-back mismatch.');
  }
  for (const [collection, documents] of Object.entries(fixture.firestore)) {
    for (const id of Object.keys(documents)) {
      const stored = await db.collection(collection).doc(id).get();
      if (!stored.exists) throw new Error('Firestore emulator read-back mismatch.');
    }
  }
  console.log('[SYNTHETIC_SEED] Emulator-only fixture loaded and read-back verified:', JSON.stringify({ projectId, authUsers: fixture.authUsers.length, firestoreDocuments: documentCount }));
} catch (error) {
  console.error('[SYNTHETIC_SEED] Failed:', error.message || error);
  process.exitCode = 1;
}
