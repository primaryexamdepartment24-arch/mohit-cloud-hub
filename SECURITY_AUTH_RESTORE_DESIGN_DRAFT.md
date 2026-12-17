# Firebase Auth Restore — Safety Design (Draft)

Status: IMPLEMENTATION DRAFT. A guarded runner is present, but it is not approved for live use; isolated integration testing and independent review remain mandatory.
Scope: isolated non-production Firebase Auth recovery for KVS Samadhan.

## Current verified state

- `scripts/export-auth-users.mjs` exports only from the exact staging source project `kvs-samadhan-test-src`.
- The Auth export is encrypted and read-back verified by `scripts/auth-backup-core.mjs`.
- `scripts/restore-auth-users.mjs` and `npm run backup:auth-restore` now provide a guarded, single-call restore path for an isolated non-production target. This is code-only; no import has been executed.
- Firestore restore is separate and does not restore Firebase Authentication accounts.
- Firebase Auth import can overwrite an existing account when the imported UID already exists. Therefore an Auth restore must never be treated as a merge operation.

## Non-negotiable safety rules

1. Never import into production project `mohit-cloud-hub` or production project number `572884166400`.
2. Never import back into the source project `kvs-samadhan-test-src`.
3. Require an explicitly configured, separately created non-production target project. Do not infer a target from the current Firebase CLI login or default project.
4. Before import, enumerate the target Auth directory completely using paginated Admin SDK `listUsers`. Require it to contain zero accounts. Any existing account, UID collision, pagination failure, or inability to verify the target project ID must abort before import.
5. Do not offer overwrite, merge, delete, or automatic collision-resolution modes.
6. Verify the encrypted Auth bundle (manifest HMAC, encrypted-file hash, AES-GCM authentication, plaintext hash, JSON structure, and user count) before any Firebase Admin SDK initialization or network call.
7. Validate all imported user records before import: unique non-empty UIDs; valid record shape; reject duplicate UIDs and malformed provider metadata; never log email, UID, password hash, salt, or tokens.
8. Treat password hashes and hash parameters as secrets. The import must require the correct Firebase SCRYPT hash configuration from a trusted, separately protected source. Never guess defaults and never place hash secrets in logs, Git, or chat.
9. Require an exact, separate, human confirmation string for the exact non-production target project ID. Dry-run must never initialize Firebase, load credentials, or make network calls.
10. Import must be a single explicitly invoked operation. No automatic retry after partial failure. Report counts/status only; on uncertain outcome, stop and require manual inspection of the isolated target.
11. Auth restore is independent of Firestore restore. Document the required order and consistency checks; do not imply that restoring one restores the other.
12. Keep the current encrypted backup format backward compatible. Do not change existing backup bundles or encryption formats as part of this feature.

## SDK behavior that materially affects safety

The Firebase Admin SDK documentation explicitly states that `importUsers()` does not check UID/email/phone duplication and replaces an existing user when the UID collides. It accepts at most 1000 users per call and may partially succeed, returning per-user errors. Therefore:
- The implementation must reject more than 1000 users rather than split into automatic batches.
- A preflight empty-directory check is necessary but is not an atomic lock. It cannot by itself prevent a concurrent account creation between the check and import.
- Before any live restore, the target project must be operationally isolated: no deployed client/app, no public sign-up path, no other operator/service account able to create users, and a single controlled restore operator. If this isolation cannot be demonstrated, do not import.
- Any per-user import error or uncertain request outcome means stop; never retry automatically.

## Implemented runner gates (draft; not yet live-validated)\n\n- Encrypted Auth bundle validation, manifest HMAC, encrypted/plaintext hashes, JSON parsing, user-count checks, and record validation occur before Firebase Admin SDK is dynamically loaded.\n- Dry-run does not load Firebase credentials, initialize the SDK, make network calls, or write data.\n- Live mode requires the exact restore confirmation, a second confirmation matching the exact target project ID, and separate operational-isolation and sole-operator confirmations.\n- The runner dynamically initializes Firebase Admin against the explicitly configured target, verifies the configured project ID, paginates the entire Auth directory, and requires it to be empty. It repeats the empty-directory check immediately before one `importUsers()` call.\n- More than 1000 users are rejected; no batches or automatic retries are used. Partial import errors cause a stop.\n- If password hashes are present, explicit Firebase SCRYPT key, salt separator, rounds, and memory cost must be supplied through protected environment variables. The runner never prints them and clears in-memory buffers after use.\n- Post-import verification currently checks total count and exact UID set only. It does not yet prove password sign-in, provider sign-in, or every profile/claims field. These require isolated integration checks before acceptance.\n- Empty-directory preflight is not atomic. The operational isolation confirmations are a necessary human attestation, not a technical lock against concurrent account creation.\n\n## Proposed restore workflow

1. Validate command mode and explicit target configuration.
2. Validate/decrypt the Auth bundle locally and validate every record.
3. Validate required SCRYPT import configuration without printing it.
4. Dry-run: report source ID, target ID, user count, and `writesPerformed: false`; exit without credentials or network.
5. Live non-production run: initialize Admin SDK explicitly against the configured target; verify resolved project ID; fully paginate target Auth users and require an empty directory. The project must also meet the operational isolation conditions above.
6. Re-check all safety gates immediately before import.
7. Invoke Firebase Admin SDK `importUsers()` once (maximum 1000 users) using the verified export data and exact SCRYPT parameters where password hashes are present. Map and test UID, provider data, custom claims, metadata, and profile fields. Do not split into multiple batches.
8. Post-import: fully paginate target users; compare counts and a privacy-preserving, local-only canonical integrity comparison against the validated source export. Never print identifiers or hashes.
9. On mismatch or partial failure, stop. Do not retry automatically; preserve the bundle and logs and isolate the target for investigation.

## Required automated tests before implementation is accepted

- Production project ID and project number are rejected.
- Source project ID is rejected as a target.
- Missing target, missing confirmation, and confirmation for a different target are rejected.
- Dry-run makes no credential load, SDK initialization, network call, or file write.
- Invalid/tampered manifest, encrypted file, AES-GCM tag, plaintext hash, malformed JSON, and count mismatch all fail before network access.
- Duplicate UIDs, empty UIDs, malformed records, and unsupported hash metadata fail before network access.
- Target with one existing account is rejected; this includes a UID collision and a non-colliding account.
- Target pagination errors and project-ID mismatch abort before import.
- Successful synthetic import preserves UID, email verification, display name, phone, provider metadata, and password hash semantics.
- Import failure/timeout never triggers an automatic retry.
- Post-import count/content mismatch is reported without exposing PII or secrets.
- Existing Firestore backup/restore and staging safety tests remain passing.

## Manual staging test prerequisites

- A dedicated non-production Firebase target project, separate from source and production.
- A separate test Google account for browser/Drive checks; do not use the owner/admin account.
- Synthetic-only Auth users; no real teacher/student/parent accounts.
- A verified encrypted Auth bundle and separately protected SCRYPT hash configuration.
- Explicit owner approval naming the exact target project and authorizing one staging import.

## Out of scope

- Production Auth backup or restore.
- Import into an existing/non-empty Auth directory.
- Deleting accounts or overwriting collisions.
- Changing Firebase production settings, OAuth clients, Firestore data, or Drive contents.
- Making the repository private or changing deployments.

## Acceptance gate

This document is a design checkpoint only. Implementation must be added on a separate reviewable branch, pass automated tests, receive independent review, and be exercised only against a dedicated empty non-production target after separate explicit approval. No staging or production import is authorized by this document.
