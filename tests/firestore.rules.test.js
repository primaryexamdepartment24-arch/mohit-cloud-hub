import fs from "node:fs";
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from "@firebase/rules-unit-testing";
import {
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  where,
  serverTimestamp,
  setDoc,
  updateDoc,
  runTransaction
} from "firebase/firestore";
import { after, before, beforeEach, describe, it } from "mocha";

const PROJECT_ID = "demo-mohit-cloud-hub";
const ADMIN_UID = "mOg50zvwuFSDOldEtBM8AtwNhdB3";
const USER_A = "teacher-a";
const USER_B = "teacher-b";

let testEnv;

const auth = (uid, email = `${uid}@example.com`, email_verified = true) => ({
  sub: uid, email, email_verified
});

async function seedUser(uid, { approved = true, enabled = true } = {}) {
  await testEnv.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, "accessRequests", uid), {
      name: uid,
      email: `${uid}@example.com`,
      status: approved ? "approved" : "pending",
      databaseStatus: enabled ? "approved" : "pending",
      createdAt: new Date()
    });
    await setDoc(doc(db, "databaseAccess", uid), {
      ownerUid: uid,
      enabled
    });
    await setDoc(doc(db, "userStorage", uid, "records", "sample"), {
      ownerUid: uid,
      title: "Private",
      content: "Private record",
      createdAt: new Date(),
      updatedAt: new Date()
    });
  });
}

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: fs.readFileSync("firestore.rules", "utf8") }
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();
});

after(async () => {
  await testEnv.cleanup();
});

describe("Firestore security rules", () => {
  it("requires both website approval and enabled database permission", async () => {
    await seedUser(USER_A, { approved: true, enabled: true });
    const approvedDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertSucceeds(getDoc(doc(approvedDb, "userStorage", USER_A, "records", "sample")));

    await seedUser(USER_B, { approved: false, enabled: true });
    const pendingDb = testEnv.authenticatedContext(USER_B, auth(USER_B)).firestore();
    await assertFails(getDoc(doc(pendingDb, "userStorage", USER_B, "records", "sample")));
  });

  it("denies access when website is approved but database permission is disabled", async () => {
    await seedUser(USER_A, { approved: true, enabled: false });
    const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertFails(getDoc(doc(db, "userStorage", USER_A, "records", "sample")));
  });

  it("allows Admin to bypass website approval but still requires Admin DB permission", async () => {
    await seedUser(ADMIN_UID, { approved: false, enabled: true });
    const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
    await assertSucceeds(getDoc(doc(adminDb, "userStorage", ADMIN_UID, "records", "sample")));

    await testEnv.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), "databaseAccess", ADMIN_UID), {
        ownerUid: ADMIN_UID,
        enabled: false
      });
    });
    await assertFails(getDoc(doc(adminDb, "userStorage", ADMIN_UID, "records", "sample")));
  });

  it("denies private database access to unauthenticated clients", async () => {
    await seedUser(USER_A);
    const db = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, "userStorage", USER_A, "records", "sample")));
  });

  it("prevents one user from reading another user's private records", async () => {
    await seedUser(USER_A);
    await seedUser(USER_B);
    const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertFails(getDoc(doc(db, "userStorage", USER_B, "records", "sample")));
    await assertFails(getDocs(collection(db, "userStorage", USER_B, "records")));
  });

  it("allows only verified users to create their own pending access request", async () => {
    const verifiedDb = testEnv.authenticatedContext(
      USER_A, auth(USER_A, "teacher-a@example.com", true)
    ).firestore();
    await assertSucceeds(setDoc(doc(verifiedDb, "accessRequests", USER_A), {
      name: "Teacher A",
      email: "teacher-a@example.com",
      status: "pending",
      databaseStatus: "pending",
      createdAt: serverTimestamp()
    }));

    const unverifiedDb = testEnv.authenticatedContext(
      USER_B, auth(USER_B, "teacher-b@example.com", false)
    ).firestore();
    await assertFails(setDoc(doc(unverifiedDb, "accessRequests", USER_B), {
      name: "Teacher B",
      email: "teacher-b@example.com",
      status: "pending",
      databaseStatus: "pending",
      createdAt: serverTimestamp()
    }));
  });

  it("blocks regular users from listing all access requests or changing their own database permission", async () => {
    await seedUser(USER_A);
    const userDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertFails(getDocs(collection(userDb, "accessRequests")));
    await assertFails(updateDoc(doc(userDb, "databaseAccess", USER_A), {
      enabled: false
    }));
    await assertFails(deleteDoc(doc(userDb, "databaseAccess", USER_A)));
  });

  it("blocks deletion of access requests even for Admin", async () => {
    await seedUser(USER_A);
    const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
    await assertFails(deleteDoc(doc(adminDb, "accessRequests", USER_A)));
  });

  it("allows Admin to grant another user's database permission and blocks users doing so", async () => {
    const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
    await assertSucceeds(setDoc(doc(adminDb, "databaseAccess", USER_A), {
      ownerUid: USER_A,
      enabled: true,
      grantedBy: ADMIN_UID,
      grantedAt: serverTimestamp()
    }));

    const userDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertFails(setDoc(doc(userDb, "databaseAccess", USER_B), {
      ownerUid: USER_B,
      enabled: true,
      grantedBy: USER_A,
      grantedAt: serverTimestamp()
    }));
  });

  it("allows Admin to revoke a previously granted database permission", async () => {
    const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
    const permission = doc(adminDb, "databaseAccess", USER_A);
    await assertSucceeds(setDoc(permission, {
      ownerUid: USER_A,
      enabled: true,
      grantedBy: ADMIN_UID,
      grantedAt: serverTimestamp()
    }));
    await assertSucceeds(setDoc(permission, {
      ownerUid: USER_A,
      enabled: false,
      revokedBy: ADMIN_UID,
      revokedAt: serverTimestamp()
    }, { merge: true }));
  });

  it("does not allow a record owner to change the immutable ownerUid", async () => {
    await seedUser(USER_A);
    const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertFails(updateDoc(doc(db, "userStorage", USER_A, "records", "sample"), {
      ownerUid: USER_B,
      title: "Changed owner",
      updatedAt: serverTimestamp()
    }));
  });

  it("allows Admin to approve access requests but blocks user-side approval changes", async () => {
    await testEnv.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), "accessRequests", USER_A), {
        name: "Teacher A",
        email: "teacher-a@example.com",
        status: "pending",
        databaseStatus: "pending",
        createdAt: new Date()
      });
    });
    const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
    await assertSucceeds(updateDoc(doc(adminDb, "accessRequests", USER_A), {
      status: "approved"
    }));
    const userDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertFails(updateDoc(doc(userDb, "accessRequests", USER_A), {
      status: "approved"
    }));
  });

  it("validates private record creation and update fields", async () => {
    await seedUser(USER_A);
    const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertSucceeds(setDoc(doc(db, "userStorage", USER_A, "records", "new"), {
      ownerUid: USER_A,
      title: "New record",
      content: "Details",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
    await assertFails(setDoc(doc(db, "userStorage", USER_A, "records", "bad"), {
      ownerUid: USER_B,
      title: "Wrong owner",
      content: "Details",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
  });

  it("gates Drive connection reads on both website approval and database permission", async () => {
    await seedUser(USER_A, { approved: true, enabled: true });
    await seedUser(USER_B, { approved: false, enabled: true });
    await testEnv.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      const driveRecord = {
        ownerUid: USER_A,
        folderId: "drive-folder-id",
        folderName: "KVS Samadhan",
        parentId: "drive-parent-id",
        connected: true,
        verifiedAt: new Date(),
        updatedAt: new Date()
      };
      await setDoc(doc(db, "driveConnections", USER_A), driveRecord);
      await setDoc(doc(db, "driveConnections", USER_B), {
        ...driveRecord, ownerUid: USER_B
      });
    });
    const approvedDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    const pendingDb = testEnv.authenticatedContext(USER_B, auth(USER_B)).firestore();
    await assertSucceeds(getDoc(doc(approvedDb, "driveConnections", USER_A)));
    await assertFails(getDoc(doc(pendingDb, "driveConnections", USER_B)));
  });

  it("allows the owner to disconnect Drive without deleting the saved folder record", async () => {
    await seedUser(USER_A);
    const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    const connection = doc(db, "driveConnections", USER_A);
    await assertSucceeds(setDoc(connection, {
      ownerUid: USER_A,
      folderId: "drive-folder-id",
      folderName: "KVS Samadhan",
      parentId: "drive-parent-id",
      connected: true,
      verifiedAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    }));
    await assertSucceeds(setDoc(connection, {
      ownerUid: USER_A,
      connected: false,
      folderId: null,
      folderName: "KVS Samadhan",
      updatedAt: serverTimestamp()
    }, { merge: true }));
    await assertFails(deleteDoc(connection));
  });
  it("allows approved users to submit a Drive link and Admin to approve it", async () => {
    await seedUser(USER_A);
    await testEnv.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), "communitySettings", "main"), {
        enabled: true, updatedAt: new Date(), updatedBy: ADMIN_UID
      });
    });
    const userDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    const submitted = await assertSucceeds(addDoc(collection(userDb, "communitySharedFiles"), {
      ownerUid: USER_A,
      ownerName: "Teacher A",
      title: "Class 5 Maths Worksheet",
      fileType: "PDF",
      className: "5B",
      subject: "Mathematics",
      description: "Practice worksheet",
      driveUrl: "https://drive.google.com/file/d/example/view",
      status: "pending",
      createdAt: serverTimestamp()
    }));
    const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
    await assertSucceeds(updateDoc(doc(adminDb, "communitySharedFiles", submitted.id), {
      status: "approved",
      moderatedAt: serverTimestamp(),
      moderatedBy: ADMIN_UID
    }));
    const visible = await assertSucceeds(getDocs(query(
      collection(userDb, "communitySharedFiles"), where("status", "==", "approved")
    )));
    if (visible.size !== 1) throw new Error("Approved community resource was not visible.");
  });

  it("prevents owners from approving their own shared resource and Admin can disable it", async () => {
    await seedUser(USER_A);
    await seedUser(USER_B);
    await testEnv.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await setDoc(doc(db, "communitySettings", "main"), { enabled: true, updatedAt: new Date(), updatedBy: ADMIN_UID });
      await setDoc(doc(db, "communitySharedFiles", "resource1"), {
        ownerUid: USER_A, ownerName: "Teacher A", title: "Worksheet", fileType: "Excel",
        className: "5B", subject: "Maths", description: "", driveUrl: "https://drive.google.com/file/d/example/view",
        status: "approved", createdAt: new Date()
      });
    });
    const userDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertFails(updateDoc(doc(userDb, "communitySharedFiles", "resource1"), { status: "approved" }));
    const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
    await assertSucceeds(updateDoc(doc(adminDb, "communitySharedFiles", "resource1"), {
      status: "disabled", moderatedAt: serverTimestamp(), moderatedBy: ADMIN_UID
    }));
    const otherUserDb = testEnv.authenticatedContext(USER_B, auth(USER_B)).firestore();
    await assertFails(getDoc(doc(otherUserDb, "communitySharedFiles", "resource1")));
    await assertSucceeds(getDoc(doc(userDb, "communitySharedFiles", "resource1"))); // Owner can still see own moderation status.
  });

  it("blocks community submissions and directory reads when Admin turns sharing OFF", async () => {
    await seedUser(USER_A);
    await testEnv.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await setDoc(doc(db, "communitySettings", "main"), {
        enabled: false, updatedAt: new Date(), updatedBy: ADMIN_UID
      });
      await setDoc(doc(db, "communitySharedFiles", "approved1"), {
        ownerUid: USER_B, ownerName: "Teacher B", title: "Resource", fileType: "PDF",
        className: "", subject: "", description: "", driveUrl: "https://drive.google.com/file/d/example/view",
        status: "approved", createdAt: new Date()
      });
      await setDoc(doc(db, "communitySharedFiles", "ownPending"), {
        ownerUid: USER_A, ownerName: "Teacher A", title: "My pending resource", fileType: "PDF",
        className: "", subject: "", description: "", driveUrl: "https://drive.google.com/file/d/own/view",
        status: "pending", createdAt: new Date()
      });
    });
    const userDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
    await assertFails(getDocs(query(collection(userDb, "communitySharedFiles"), where("status", "==", "approved"))));
    const ownVisible = await assertSucceeds(getDocs(query(
      collection(userDb, "communitySharedFiles"), where("ownerUid", "==", USER_A)
    )));
    if (ownVisible.size !== 1) throw new Error("Owner should retain access to their own submission while sharing is OFF.");
    await assertFails(getDoc(doc(userDb, "communitySharedFiles", "approved1")));
    await assertFails(addDoc(collection(userDb, "communitySharedFiles"), {
      ownerUid: USER_A, ownerName: "Teacher A", title: "My file", fileType: "PDF",
      className: "", subject: "", description: "", driveUrl: "https://drive.google.com/file/d/example/view",
      status: "pending", createdAt: serverTimestamp()
    }));
  });


  describe("Shared chat atomicity and access", () => {
    it("allows the first message only when initial state and message are created together", async () => {
      await seedUser(USER_A);
      const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
      await assertSucceeds(runTransaction(db, async transaction => {
        transaction.set(doc(db, "publicChat", "state"), {
          lastSequence: 1, nextSlot: 1, updatedAt: serverTimestamp()
        });
        transaction.set(doc(db, "publicChatMessages", "slot_00"), {
          slotId: "slot_00", slotIndex: 0, sequence: 1,
          text: "First message", senderUid: USER_A, senderName: "Teacher A",
          createdAt: serverTimestamp()
        });
      }));
      await assertSucceeds(getDoc(doc(db, "publicChatMessages", "slot_00")));
    });

    it("rejects a chat state sequence advance without its matching message", async () => {
      await seedUser(USER_A);
      await testEnv.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), "publicChat", "state"), {
          lastSequence: 1, nextSlot: 1, updatedAt: new Date()
        });
      });
      const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
      await assertFails(updateDoc(doc(db, "publicChat", "state"), {
        lastSequence: 2, nextSlot: 2, updatedAt: serverTimestamp()
      }));
    });

    it("rejects a chat message written without the matching state advance", async () => {
      await seedUser(USER_A);
      await testEnv.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), "publicChat", "state"), {
          lastSequence: 1, nextSlot: 1, updatedAt: new Date()
        });
      });
      const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
      await assertFails(setDoc(doc(db, "publicChatMessages", "slot_01"), {
        slotId: "slot_01", slotIndex: 1, sequence: 2,
        text: "Unpaired message", senderUid: USER_A, senderName: "Teacher A",
        createdAt: serverTimestamp()
      }));
    });

    it("allows the next chat message when state and message advance in one transaction", async () => {
      await seedUser(USER_A);
      await testEnv.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), "publicChat", "state"), {
          lastSequence: 1, nextSlot: 1, updatedAt: new Date()
        });
      });
      const db = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
      await assertSucceeds(runTransaction(db, async transaction => {
        transaction.update(doc(db, "publicChat", "state"), {
          lastSequence: 2, nextSlot: 2, updatedAt: serverTimestamp()
        });
        transaction.set(doc(db, "publicChatMessages", "slot_01"), {
          slotId: "slot_01", slotIndex: 1, sequence: 2,
          text: "Paired message", senderUid: USER_A, senderName: "Teacher A",
          createdAt: serverTimestamp()
        });
      }));
    });

    it("denies shared chat to pending, unapproved, and unauthenticated users", async () => {
      await seedUser(USER_A, { approved: false, enabled: true });
      const pendingDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
      const anonymousDb = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(pendingDb, "publicChat", "state")));
      await assertFails(getDocs(collection(pendingDb, "publicChatMessages")));
      await assertFails(getDoc(doc(anonymousDb, "publicChat", "state")));
    });
  });

  describe("Samadhan Sandesh permissions and validation", () => {
    it("allows approved users to read announcements but not pending or anonymous users", async () => {
      await seedUser(USER_A);
      await seedUser(USER_B, { approved: false, enabled: true });
      await testEnv.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), "samadhanAnnouncements", "notice1"), {
          text: "School notice", createdAt: new Date(), createdBy: ADMIN_UID
        });
      });
      const approvedDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
      const pendingDb = testEnv.authenticatedContext(USER_B, auth(USER_B)).firestore();
      const anonymousDb = testEnv.unauthenticatedContext().firestore();
      await assertSucceeds(getDoc(doc(approvedDb, "samadhanAnnouncements", "notice1")));
      await assertFails(getDoc(doc(pendingDb, "samadhanAnnouncements", "notice1")));
      await assertFails(getDoc(doc(anonymousDb, "samadhanAnnouncements", "notice1")));
    });

    it("allows only Admin to publish a valid announcement", async () => {
      await seedUser(USER_A);
      const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
      const userDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
      await assertSucceeds(setDoc(doc(adminDb, "samadhanAnnouncements", "notice1"), {
        text: "Important school notice", createdAt: serverTimestamp(), createdBy: ADMIN_UID
      }));
      await assertFails(setDoc(doc(userDb, "samadhanAnnouncements", "notice2"), {
        text: "Unauthorized notice", createdAt: serverTimestamp(), createdBy: USER_A
      }));
      await assertFails(setDoc(doc(adminDb, "samadhanAnnouncements", "bad"), {
        text: "x".repeat(501), createdAt: serverTimestamp(), createdBy: ADMIN_UID
      }));
      await assertFails(setDoc(doc(adminDb, "samadhanAnnouncements", "extra"), {
        text: "Notice", createdAt: serverTimestamp(), createdBy: ADMIN_UID, extra: true
      }));
    });

    it("prevents announcement edits by users and Admin while allowing Admin deletion", async () => {
      await seedUser(USER_A);
      await testEnv.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), "samadhanAnnouncements", "notice1"), {
          text: "Existing notice", createdAt: new Date(), createdBy: ADMIN_UID
        });
      });
      const adminDb = testEnv.authenticatedContext(ADMIN_UID, auth(ADMIN_UID)).firestore();
      const userDb = testEnv.authenticatedContext(USER_A, auth(USER_A)).firestore();
      await assertFails(updateDoc(doc(adminDb, "samadhanAnnouncements", "notice1"), {
        text: "Edited notice"
      }));
      await assertFails(deleteDoc(doc(userDb, "samadhanAnnouncements", "notice1")));
      await assertSucceeds(deleteDoc(doc(adminDb, "samadhanAnnouncements", "notice1")));
    });
  });

});
