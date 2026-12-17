# KVS Samadhan / Mohit Cloud Hub
# SECURITY & DISASTER RECOVERY MASTER FILE

**Document type:** Recovery runbook and configuration inventory  
**Prepared:** 2026-12-15  
**Repository:** https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub  
**Live site:** https://primaryexamdepartment24-arch.github.io/mohit-cloud-hub/  
**Default branch:** main  
**Known-good source snapshot at preparation:** `ebee563a90ea0e8e0ce99adf6cbbd42d37a4381b`  
**Firebase project ID:** `mohit-cloud-hub`  
**Hosting:** GitHub Pages (static website)  
**Backend data/auth:** Firebase Authentication + Cloud Firestore  
**PWA service worker:** `sw.js`

> This file is a recovery guide, not a complete data backup and not a secret vault. It does not contain passwords, OAuth client secrets, service-account private keys, Firebase Admin credentials, Google Drive tokens, or student records. Never add those to this repository or send them in chat.

---

## 1. What this system consists of

1. **Frontend/site:** `index.html` (single-page application) hosted by GitHub Pages.
2. **Firebase configuration:** `firebase.json`.
3. **Firestore security policy:** `firestore.rules`.
4. **PWA/offline cache:** `sw.js`, manifest and icon files.
5. **Security test suite:** `tests/firestore.rules.test.js`.
6. **CI workflow:** `.github/workflows/firestore-rules-tests.yml`.
7. **Node test tooling:** `package.json`.
8. **Encrypted Firestore backup tooling:** `scripts/backup-core.mjs`, `scripts/export-firestore.mjs`, `scripts/verify-backup.mjs`, `scripts/restore-firestore.mjs`, and `tests/backup.test.mjs`.

The GitHub repository contains source code and configuration. It is not a backup of live Firestore documents, Google Drive file contents, Google account state, or GitHub/Firebase secrets.

## 2. Current repository snapshot

Known-good source commit when this runbook was prepared:

- Commit: `ebee563a90ea0e8e0ce99adf6cbbd42d37a4381b`
- Main source: `index.html`
- Firestore rules: `firestore.rules`
- Firebase CLI config: `firebase.json`
- PWA cache version observed: `mohit-cloud-hub-v80`
- Test command: `npm test`
- Rules emulator command: `npx firebase emulators:exec --only firestore --project demo-mohit-cloud-hub "npm test"`

Root files observed:
```
.github/workflows/firestore-rules-tests.yml
README.md
firebase.json
firestore.rules
icon-192.png
icon-512.png
icon.svg
index.html
manifest.webmanifest
mohit_cloud_hub_pwa_files.zip
package.json
sw.js
tests/firestore.rules.test.js
```

Always inspect the latest `main` before restoring this snapshot. The commit above is a historical checkpoint, not necessarily the newest or the correct rollback target after this date.

## 3. Authentication and access model

- Firebase Authentication is used for sign-in (Google provider is referenced by the frontend).
- Firestore rules require authentication and apply collection-specific authorization.
- The administrator identity is hard-coded in `firestore.rules` as a Firebase Auth UID. Verify the intended admin account in Firebase Authentication before changing this UID. Do not replace it with an email guess.
- Website approval is represented by `accessRequests/{uid}`.
- Database permission is separately represented by `databaseAccess/{uid}`; enabled must be true.
- Admin bypasses website approval for its own access path, but database permission remains required by the current rules.
- Default/fallback rule denies all unmatched reads and writes.
- Do not loosen rules to `allow read, write: if true` as a crash workaround.

## 4. Firestore collections identified in current rules/frontend

Collection names visible in current source/rules include:

| Collection/path | Purpose / handling |
|---|---|
| `accessRequests/{uid}` | User access request and approval status |
| `databaseAccess/{uid}` | Per-user database permission record |
| `userStorage/{uid}/records/{recordId}` | Private per-user records |
| `driveConnections/{uid}` | Google Drive connection metadata (not Drive file bytes) |
| `communitySettings/main` | Community sharing enable/disable setting |
| `communitySharedFiles/{fileId}` | Community catalogue metadata and Drive URL; moderation status |
| `publicChat/state` | Shared chat sequence/slot state |
| `publicChatMessages/{slotId}` | Bounded shared chat messages |
| `samadhanAnnouncements/{announcementId}` | Admin-published Samadhan announcements |

This inventory is based on the source files inspected on the preparation date. Re-scan source and Firestore before any migration or restore; there may be additional collections, Storage objects, or external Drive data not covered here.

## 5. Security rules: critical safeguards

The current `firestore.rules` includes:
- signed-in checks;
- verified email requirement for creating access requests;
- user UID ownership checks;
- admin-only approval/moderation actions;
- strict allowed-key and field-type validation for important documents;
- size limits on text fields;
- community sharing gated by an explicit setting and approval status;
- bounded shared-chat slot/sequence validation;
- explicit fallback deny.

**Before publishing any rules change:**
1. Review the complete diff; do not overwrite the rules file from memory.
2. Run the Firestore rules emulator tests.
3. Confirm admin and ordinary-user permissions separately.
4. Deploy rules only after tests pass.
5. Verify that unauthorized reads/writes remain denied.

## 6. First-response procedure if the website crashes

1. Do not delete the repository, Firebase project, Firestore database, or GitHub Pages settings.
2. Record the live URL, exact error text, time, and a screenshot.
3. Open GitHub Actions and check the latest Pages deployment. A green build means deployment succeeded; it does not prove the browser app works.
4. Check the latest commit and compare it with the last known-good commit.
5. Inspect browser console errors and the deployed `index.html`.
6. If a recent code change caused the crash, prepare a reviewed revert/rollback PR to a known-good commit. Preserve the current broken commit for diagnosis.
7. After deployment, hard-refresh and verify the live page, sign-in, admin access, and key user flows.
8. If the issue is authentication or Firestore, do not repeatedly change frontend code; inspect Firebase Auth configuration, authorized domains, rules and service status separately.

### Safe source rollback (maintainer procedure)

- Use GitHub's Revert action for the offending commit/PR where possible, or create a new branch from the chosen known-good commit and open a PR.
- Do not force-push or rewrite main history as a first response.
- A source rollback does **not** roll back Firestore data, Auth users, Google Drive files, OAuth settings, or Firebase configuration in the console.
- Never restore an old `firestore.rules` blindly without reviewing the security consequences.

## 7. Firestore data recovery: not yet verified

**Important status:** Encrypted Firestore export, verification, and guarded restore scripts have now been added on the `security-hardening` branch. GitHub Actions passed the repository test workflow for commit `587639f4b4abcf2296958236aeefda50a953e61f`, including the backup unit tests through `npm test`, dependency audit, staging build checks, and Firestore Rules Emulator tests. This is code/test validation only: no live Firestore export, cloud upload, or restore has been run. Therefore no recent production data backup is yet confirmed, and a successful test restore is still pending. Do not tell anyone that database backup is active until a real encrypted export has been completed and a restore into a separate non-production project has succeeded.

### Added encrypted backup tooling (security-hardening only)

**Current code boundary:** inspect `scripts/backup-core.mjs` before each use. At this revision, live export is staging-only and restore is restricted to a separate non-production target. No production backup or restore has been executed or verified.

- `npm run backup:export -- --dry-run`: configuration-only validation; no credentials/API calls/files.
- `npm run backup:verify`: decrypts local bundle files and validates manifest, counts, and SHA-256.
- `npm run backup:restore -- --dry-run`: validates bundle without initializing Firestore or writing data.
- Live Firestore/Auth export is restricted by the current scripts to the approved non-production staging source project and requires the staging-export confirmation specified by the script. Production export is blocked in code; the older `CONFIRM_LIVE_PROD_BACKUP` wording must not be followed. A dry-run is not a backup and does not create files or contact Firebase.
- Restore blocks production project ID `mohit-cloud-hub`, its project number `572884166400`, and the bundle's source project ID. Restore preflights bundle paths and uses create-only writes so existing documents are not overwritten; a later batch failure can still leave earlier batches committed. Live restore requires a separate non-production target and only `CONFIRM_NON_PROD_RESTORE=I_UNDERSTAND_NON_PROD_RESTORE`; no `CONFIRM_LIVE_PROD_RESTORE` variable is required. The target is blocked if it is `mohit-cloud-hub`, project number `572884166400`, or the manifest's `sourceProjectId`.
- Collection payloads use AES-256-GCM. The manifest is plaintext metadata; the encryption key must be kept separately.
- An admin-only browser uploader has been added to the `security-hardening` app branch. New manifests record `fileSha256` for every encrypted `.json.enc` file; the uploader computes each local SHA-256 and checks it against the manifest before any Drive folder creation or upload, then reads each uploaded file back and verifies SHA-256. The CLI continues to accept older authenticated manifests without `fileSha256`, using the existing decrypted-payload SHA-256 check. It has not yet passed a manual staging test with the owner's Drive account. No Cloud Storage bucket or billing change was created. See `FINAL_BACKUP/README.md`.
- The recursive Admin SDK export is not a transactionally consistent point-in-time snapshot. Concurrent writes can be observed at different times; use an approved write freeze/maintenance window or a supported snapshot/export facility for a strict recovery point. Subcollections under deleted/non-existent parent documents are not discoverable by the current traversal.

Recommended backup controls to configure in Google Cloud/Firebase:
1. Choose a Cloud Storage bucket in the correct project/region and apply least-privilege IAM.
2. Schedule Firestore managed exports (for example daily) using a supported Cloud Scheduler + Cloud Functions/Cloud Run job or approved managed process.
3. Set retention/lifecycle policy (for example keep daily exports for 30 days and periodic monthly exports longer, according to school data policy).
4. Ensure the export service identity has only required Firestore export and bucket permissions.
5. Monitor job success/failure and storage costs.
6. Perform a restore drill into a separate test project/database; never test by overwriting production.
7. Document bucket name, schedule, region, retention, last successful export timestamp and tested restore date in a **private** operations record, not this public repository.

Firestore exports are not a substitute for Google Drive file backups. Drive file bytes must be backed up using a separately authorized Drive process. Authentication users, OAuth settings, secrets and GitHub configuration also need separate recovery procedures.

## 8. Cloudflare staging build: required isolated configuration

The staging build must not reuse production Firebase or Google integration settings. The current branch-only build requires nine owner-supplied values before it will create `dist/`:

- `KVS_STAGING_FIREBASE_API_KEY`
- `KVS_STAGING_FIREBASE_AUTH_DOMAIN`
- `KVS_STAGING_FIREBASE_PROJECT_ID`
- `KVS_STAGING_FIREBASE_STORAGE_BUCKET`
- `KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID`
- `KVS_STAGING_FIREBASE_APP_ID`
- `KVS_STAGING_GOOGLE_OAUTH_CLIENT_ID`
- `KVS_STAGING_GOOGLE_PICKER_API_KEY`
- `KVS_STAGING_ADMIN_UID`

The first six must come from a dedicated staging Firebase web app. The OAuth client ID and Picker API key must belong to a staging Google Cloud configuration with only the required APIs, exact authorized origins, and appropriate HTTP-referrer/API restrictions. The staging Admin UID must belong to the intended administrator identity in the staging Firebase Auth project. Do not copy production values into staging.

CI uses synthetic placeholders only. Those placeholders do not establish a real Firebase project, OAuth consent configuration, API restriction, authorized domain, or working Drive Picker. Owner-side Cloudflare Pages environment variables and Preview testing remain mandatory.

The build replaces the Firebase web config, Google OAuth client ID, Picker developer key, and Admin UID in generated staging HTML. It also changes the generated Service Worker cache namespace to the staging project ID and rewrites the app's self-link away from the production GitHub Pages URL. The build is assembled in a sibling temporary directory, validates the eight-file whitelist, scans every generated file for known production Firebase/Google identifiers, and only then promotes the candidate to `dist/`; if validation fails, the existing `dist/` remains untouched. An interrupted prior-build backup causes a fail-closed stop for manual recovery rather than deletion. It does not change the source `index.html`, source `sw.js`, or production deployment. Browser-delivered configuration values are public identifiers, not secrets; API keys must still be restricted. Never put service-account keys, OAuth client secrets, Drive access tokens, or encryption keys in frontend code or build variables exposed to the browser.

## 9. Secrets and account recovery checklist (keep private)

Do not put actual values in this file. Keep the following in a secure password manager / organization vault and share only through the official console:

- Google account owner/recovery methods and 2-step verification.
- GitHub account recovery methods and repository admin access.
- Firebase/Google Cloud project owner access.
- OAuth consent screen / authorized domains / redirect configuration.
- Any server-side service-account key only if absolutely required; prefer workload identity/managed identities and rotate compromised keys.
- GitHub Actions secrets and environment variables, if later introduced.
- Firestore export bucket and IAM configuration.
- Google Drive ownership and file-sharing recovery.
- Domain/DNS ownership if a custom domain is added.

If a secret is exposed: revoke/rotate it first, inspect audit logs, then update dependent services. Do not paste it into ChatGPT or commit it.

## 10. Recovery order after a major incident

1. Secure owner accounts and revoke compromised sessions/keys.
2. Restore GitHub repository source from a reviewed commit/backup.
3. Restore GitHub Pages deployment and verify the static site.
4. Reapply Firebase project configuration and Authentication authorized domains.
5. Deploy reviewed Firestore rules.
6. Restore Firestore data from a verified export into the intended target.
7. Reconnect Google Drive using fresh OAuth consent; never restore stale access tokens from a text backup.
8. Verify administrator and normal-user access, private data isolation, community moderation, chat and announcements.
9. Confirm logs, monitoring, backup schedule and restore drill.
10. Record the incident, actions, source commit and data export used.

## 11. Post-restore verification checklist

- [ ] Live URL loads without JavaScript syntax/runtime error.
- [ ] GitHub Pages deployment corresponds to the intended commit.
- [ ] PWA service worker updates to the expected cache version.
- [ ] Google sign-in works for an authorized account.
- [ ] Unapproved user cannot access protected features.
- [ ] Approved user with database permission can access only their own records.
- [ ] User A cannot read/write User B's private records.
- [ ] Admin can review access requests and manage approved community content.
- [ ] Community sharing respects the enabled setting and approval status.
- [ ] Shared chat and announcements work under the intended rules.
- [ ] Firestore rules emulator tests pass.
- [ ] Latest Firestore export exists and a restore drill is documented.
- [ ] Drive files and metadata are checked independently.
- [ ] No secrets or student personal data have been committed to the public repository.

## 11. Commands for a maintainer with repository access

Run from a trusted computer with Git and Node.js installed:

```bash
git clone https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub.git
cd mohit-cloud-hub
git log -10 --oneline
npm install
npm test
npx firebase emulators:exec --only firestore --project demo-mohit-cloud-hub "npm test"
```

For a production rules deployment, first authenticate with the authorized Firebase account, review the project selected by Firebase CLI, and deploy only the rules after approval. Do not run a production deploy as part of an unverified recovery.

## 12. Scope and limitations

This runbook helps a future assistant/maintainer understand the architecture and recover source/configuration safely. It cannot recreate:
- Firestore documents without a real export;
- Google Drive files or deleted attachments;
- Firebase Auth users and provider settings from source code alone;
- GitHub secrets, OAuth secrets, account access or 2FA recovery;
- uncommitted local changes;
- any configuration that was never recorded.

**Cloudflare staging isolation requirement:** the staging build now requires all six Firebase config values to be supplied as environment variables: `KVS_STAGING_FIREBASE_API_KEY`, `KVS_STAGING_FIREBASE_AUTH_DOMAIN`, `KVS_STAGING_FIREBASE_PROJECT_ID`, `KVS_STAGING_FIREBASE_STORAGE_BUCKET`, `KVS_STAGING_FIREBASE_MESSAGING_SENDER_ID`, and `KVS_STAGING_FIREBASE_APP_ID`. Configure them only from a dedicated Firebase staging web app; do not reuse production values. If these values are absent or identify the production project, the build must fail closed. CI uses synthetic test values only. The Cloudflare Pages environment still needs owner-side configuration and a successful preview verification; this code change alone does not prove the deployed site is isolated.

**Keep a separate dated, offline/private backup of actual data and account recovery information.** Update this runbook after major architecture, hosting, database, authentication, or security changes.

---
**Samadhan : Your Digital Solution powered by Mohit Sharma**


## 13. V2 cryptography and partial restore recovery

New bundles use schema V2: HKDF-SHA-256 with a random 16-byte salt derives separate encryption and manifest-HMAC subkeys using distinct domain-separation labels. The CLI authenticates the manifest before trusting metadata and validates encrypted file hashes. V1 bundles remain readable using the legacy V1 verification path; they are not silently upgraded. Browser upload accepts V2 only and performs Web Crypto HMAC verification before OAuth or Drive side effects. The master key is entered locally in an admin-only password field and is not persisted; browser memory cannot be guaranteed physically zeroized.

### Partial multi-batch restore recovery
Firestore batch commits are not globally atomic. If a restore stops after one or more batches:
1. Stop; do not blindly rerun against the same partially populated target.
2. Preserve the encrypted bundle and sanitized logs.
3. Isolate the target from application users and treat it as partial.
4. Preferred recovery: use a fresh, empty non-production project/database, re-verify the bundle, restore from the beginning, and validate counts/representative records.
5. If retaining the same target is unavoidable, inventory every document written by the interrupted run and compare full contents against the authenticated bundle. Never overwrite a conflict or delete uncertain data without explicit owner-approved recovery.
6. The restore engine reports the number of fully committed batches when a later batch fails, stops immediately, and does not attempt rollback, delete, overwrite, or blind resume. Use a fresh isolated target for recovery. A deterministic synthetic fault-injection suite is in `tests/restore-recovery.test.mjs`: it injects a failure on batch 2, verifies batch 1 remains committed, verifies the error reports one committed batch, confirms no delete/rollback path is invoked, then verifies a fresh empty synthetic target can restore the full bundle from the beginning. It also verifies a preflight conflict aborts before the first commit. These are local fake-adapter tests, not a live Firestore drill.

### Export consistency
The Admin SDK traversal is not a point-in-time snapshot and cannot enumerate subcollections beneath deleted/non-existent parents. Use an approved write-freeze/maintenance window or supported snapshot/export facility for a consistent recovery point.
