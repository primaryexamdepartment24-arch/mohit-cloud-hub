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

## Implemented runner gates (draft; not yet live-validated)

- Encrypted Auth bundle validation, manifest HMAC, encrypted/plaintext hashes, JSON parsing, user-count checks, and record validation occur before Firebase Admin SDK is dynamically loaded.
- Empty exports and exports over 1000 users are rejected. Password hash and salt must be paired, valid standard Base64, and correctly typed; malformed optional profile/provider fields are rejected before SDK initialization.
- Dry-run does not load Firebase credentials, initialize the SDK, make network calls, or write data.
- Live mode requires the exact restore confirmation, a second confirmation matching the exact target project ID, and separate operational-isolation and sole-operator confirmations.
- The runner dynamically initializes Firebase Admin against the explicitly configured target, verifies the configured project ID, paginates the entire Auth directory, and requires it to be empty. It repeats the empty-directory check immediately before one `importUsers()` call.
- No batches or automatic retries are used. Partial import errors cause a stop.
- If password hashes are present, explicit Firebase SCRYPT key, salt separator, rounds, and memory cost must be supplied through protected environment variables. The runner never prints them and clears in-memory buffers after use.
- Post-import verification compares total count and exact UID set, plus all imported profile fields (email, verification, display name, photo, phone, disabled), provider metadata, custom claims, and imported creation/last-sign-in metadata where supplied. It still does not prove end-user password sign-in or Google/provider sign-in; those require isolated integration checks before acceptance.
- Password hash and salt Buffers are cleared in memory in the runner's `finally` path after the import attempt; SCRYPT key and salt-separator Buffers are also cleared.
- Empty-directory preflight is not atomic. The operational isolation confirmations are a necessary human attestation, not a technical lock against concurrent account creation.

## Current restore workflow

1. Validate/decrypt the Auth bundle and all user records locally before loading Firebase Admin SDK.
2. Dry-run reports source ID, target ID, user count, and `writesPerformed: false`; it exits without credentials or network access.
3. Live mode requires exact target-specific approval and operational isolation attestations.
4. Initialize Admin SDK against the explicit non-production target; fully paginate and require an empty Auth directory; repeat the check immediately before the single import.
5. Import at most 1000 records once. Never batch or retry automatically.
6. Fully paginate after import and compare total count, exact UID set, profile fields, provider metadata, custom claims, and supplied metadata.
7. On partial failure, timeout, or mismatch, stop and isolate the target for manual investigation. Do not retry.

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
- Post-import count, UID, profile, provider, claims, and metadata mismatch is reported without exposing PII or secrets.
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


## Export-format fidelity boundary (independent audit finding)

The exporter pins Firebase CLI `firebase-tools@15.39.0`. Inspection of that exact release's `src/accountExporter.ts` shows its JSON allowlist includes `disabled`, `customAttributes`, and `mfaInfo`, in addition to UID, email, verification, SCRYPT password hash/salt, profile fields, timestamps, phone number, and provider-user information. The restore mapper preserves `disabled` and parses `customAttributes` into Admin SDK custom claims. The exporter filters provider records to its supported provider-ID allowlist.

The current restore mapper does not convert CLI `mfaInfo` into the Admin SDK `multiFactor.enrolledFactors` shape. The runner now fails closed if a non-empty `mfaInfo` array is present, rather than silently restoring an account without its enrolled second factors. MFA-capable backups therefore require a future separately reviewed mapping and round-trip test before they can be restored by this runner.

The inspected Firebase CLI 15.39.0 JSON export allowlist does not include `tenantId`; this workflow is not full-fidelity for Identity Platform multi-tenant projects. Do not use it for tenant-scoped accounts without a separately designed and verified tenant-aware exporter/importer.

This limitation is separate from password compatibility: Firebase CLI exports password material only for SCRYPT-hashed accounts; other password algorithms are exported with empty hash/salt fields. A successful account import therefore does not prove every user can sign in with their original password. End-user password and Google/provider sign-in checks remain mandatory in an isolated synthetic integration test.

Audit references:
- Exact pinned Firebase CLI 15.39.0 exporter source: https://github.com/firebase/firebase-tools/blob/v15.39.0/src/accountExporter.ts
- Firebase CLI export documentation and SCRYPT limitation: https://firebase.google.com/docs/auth/import-export-users-cli
- Admin SDK import record fields: https://firebase.google.com/docs/reference/admin/node/firebase-admin.auth.userimportrecord


## Independent security review checklist (required; not yet completed)

The reviewer must be independent of the implementation author and must inspect the exact PR head commit, not only this design note. Record the reviewed commit SHA, reviewer identity, date, findings, severity, evidence, and disposition. A CI pass is not an independent review.

Review these areas explicitly:

1. **Backup authenticity and confidentiality:** verify key derivation, manifest HMAC, AES-GCM handling, nonce/IV requirements, plaintext and ciphertext hashes, path handling, overwrite protection, and secret-buffer cleanup. Confirm no key, hash parameter, credential, token, or personal record is logged or committed.
2. **Export fidelity:** compare the pinned Firebase CLI export implementation and documented limitations with the restore mapper. Verify SCRYPT-only password preservation, provider allowlist behavior, MFA fail-closed behavior, tenant-ID limitation, custom claims, and metadata semantics.
3. **Preflight and target identity:** verify production/source project blocks, explicit target selection, exact confirmation checks, complete pagination, empty-directory checks, and clear handling of concurrent account creation. Confirm the operational isolation limitation is not represented as a technical lock.
4. **Import failure semantics:** verify one-call/no-retry behavior, partial failure handling, timeout/unknown-outcome handling, and that a failed or uncertain import cannot be mistaken for success.
5. **Post-import verification:** verify exact UID-set and field comparisons, pagination, mismatch reporting, and absence of PII/secrets in output.
6. **Cleanup and test quality:** inspect cleanup behavior when individual buffer fills, SDK app deletion, or logging fails. Confirm synthetic tests exercise those failures and do not rely on production credentials or projects.
7. **Operational readiness:** confirm no production, Firestore, Drive, OAuth, deployment, or live Auth action is implied by the code or workflow. Identify every manual approval and isolation prerequisite.

Required reviewer outcome: explicit APPROVE or REQUEST_CHANGES with a written rationale and any residual risks. Any unresolved critical/high finding blocks further integration. A review by another account controlled by the same project owner does not count as independent.

## Repository visibility and source-exposure note

At the time of the latest read-only check, this GitHub repository was **Public**. Draft PR status does not make repository contents private. This note and the source files in the branch are therefore publicly readable. No visibility change is made by this PR. Before any repository-visibility change, separately verify and preserve the current source/backup, confirm Cloudflare Pages access and deployment behavior, and obtain explicit owner approval. Do not assume that changing GitHub visibility alone protects already deployed frontend assets or previously published source maps/bundles.
