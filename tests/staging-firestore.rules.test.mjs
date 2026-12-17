import fs from "node:fs";
import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} from "@firebase/rules-unit-testing";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc
} from "firebase/firestore";

const PROJECT_ID = "demo-kvs-samadhan-staging-rules";
const ADMIN_UID = "synthetic-staging-admin-uid";
const USER_UID = "synthetic-staging-teacher-uid";
let testEnv;

const auth = uid => ({
  sub: uid,
  email: uid + "@example.test",
  email_verified: true
});

async function seedBootstrap() {
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), "_staging_config", "bootstrap"), {
      adminUid: ADMIN_UID,
      createdAt: new Date(),
      purpose: "synthetic emulator fixture"
    });
  });
}

async function seedAccessRequest() {
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), "accessRequests", USER_UID), {
      name: "Synthetic Teacher",
      email: USER_UID + "@example.test",
      status: "pending",
      databaseStatus: "pending",
      createdAt: new Date()
    });
  });
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync(new URL("../firestore.staging.rules", import.meta.url), "utf8")
    }
  });
});

beforeEach(async () => testEnv.clearFirestore());
after(async () => testEnv?.cleanup());

test("no signed-in user receives Admin privileges before bootstrap", async () => {
  const candidateDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
  const userDb = testEnv.authenticatedContext(USER_UID, auth(USER_UID)).firestore();
  await seedAccessRequest();
  await assertFails(getDocs(collection(candidateDb, "accessRequests")));
  await assertFails(updateDoc(doc(candidateDb, "accessRequests", USER_UID), { status: "approved" }));
  await assertSucceeds(getDoc(doc(userDb, "accessRequests", USER_UID)));
});

test("clients cannot read or write the protected bootstrap document", async () => {
  await seedBootstrap();
  const userDb = testEnv.authenticatedContext(USER_UID, auth(USER_UID)).firestore();
  const ref = doc(userDb, "_staging_config", "bootstrap");
  await assertFails(getDoc(ref));
  await assertFails(setDoc(ref, { adminUid: USER_UID }));
});

test("a verified user can create only their own pending access request before bootstrap", async () => {
  const userDb = testEnv.authenticatedContext(USER_UID, auth(USER_UID)).firestore();
  await assertSucceeds(setDoc(doc(userDb, "accessRequests", USER_UID), {
    name: "Synthetic Teacher",
    email: USER_UID + "@example.test",
    status: "pending",
    databaseStatus: "pending",
    createdAt: serverTimestamp()
  }));
  await assertFails(setDoc(doc(userDb, "accessRequests", "another-user"), {
    name: "Impersonated User",
    email: "another@example.test",
    status: "pending",
    databaseStatus: "pending",
    createdAt: serverTimestamp()
  }));
});

test("only the manually bootstrapped Admin can list and moderate access requests", async () => {
  await seedBootstrap();
  await seedAccessRequest();
  const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
  const userDb = testEnv.authenticatedContext(USER_UID, auth(USER_UID)).firestore();
  const requests = await assertSucceeds(getDocs(collection(adminDb, "accessRequests")));
  assert.equal(requests.size, 1);
  await assertSucceeds(updateDoc(doc(adminDb, "accessRequests", USER_UID), { status: "approved" }));
  await assertFails(getDocs(collection(userDb, "accessRequests")));
  await assertFails(updateDoc(doc(userDb, "accessRequests", USER_UID), { status: "approved" }));
});

test("bootstrapped Admin still needs their own database permission for private records", async () => {
  await seedBootstrap();
  const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
  const recordRef = doc(adminDb, "userStorage", ADMIN_UID, "records", "sample");
  await assertFails(getDoc(recordRef));
  await assertSucceeds(setDoc(doc(adminDb, "databaseAccess", ADMIN_UID), {
    ownerUid: ADMIN_UID,
    enabled: true,
    grantedBy: ADMIN_UID,
    grantedAt: serverTimestamp()
  }));
  await testEnv.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), "userStorage", ADMIN_UID, "records", "sample"), {
      ownerUid: ADMIN_UID,
      title: "Synthetic private record",
      content: "Synthetic only",
      createdAt: new Date(),
      updatedAt: new Date()
    });
  });
  await assertSucceeds(getDoc(recordRef));
});

test("staging rules are isolated from the Production Admin UID and protect bootstrap", () => {
  const rules = fs.readFileSync(new URL("../firestore.staging.rules", import.meta.url), "utf8");
  assert.equal(rules.includes("mOg50zvwuFSDOldEtBM8AtwNhdB3"), false);
  assert.ok(rules.includes("match /_staging_config/{configId}"));
  assert.ok(rules.includes("allow read, write: if false;"));
  for (const collectionName of [
    "accessRequests", "databaseAccess", "userStorage", "driveConnections",
    "communitySettings", "communitySharedFiles", "publicChat",
    "publicChatMessages", "samadhanAnnouncements"
  ]) assert.ok(rules.includes("match /" + collectionName + "/"));
});
