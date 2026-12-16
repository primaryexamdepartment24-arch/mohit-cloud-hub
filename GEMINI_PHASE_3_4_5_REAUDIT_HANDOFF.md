# Gemini Independent Security Re-Audit Handoff — Phase 3/4/5

**Repository:** `primaryexamdepartment24-arch/mohit-cloud-hub`  
**Audit branch:** `security-hardening`  
**Production branch:** `main` — DO NOT TOUCH  
**Production app/Firebase/Google Drive:** OUT OF SCOPE — DO NOT ACCESS  
**Purpose:** Evidence-led re-audit of the seven blocking items. This handoff intentionally distinguishes code/CI evidence from staging deployment and manual-operation evidence. No real PII, email, UID, token, or secret is included.

## Non-negotiable safety boundary

- Do not merge PR #56, merge any branch, deploy production, or change `main`.
- Do not access or modify production Firebase, live Google Drive, production OAuth, or production data.
- Do not run a live export/restore or any operation that writes to a real Drive.
- Staging rule deployment and staging data cleanup are not authorized by this handoff. Require a verified pre-change backup and separate explicit owner approval for the exact action.
- Use synthetic accounts and synthetic records only. Redact identifiers from screenshots/logs.
- A passing emulator/CI run is not evidence that deployed staging configuration or manual browser workflows passed.

## Evidence currently present in the repository

1. `scripts/backup-core.mjs`: V2 HKDF-SHA-256 derivation with separate domain-separated encryption and manifest-HMAC subkeys; V1 legacy verification/decryption remains supported; V2 encrypted file hashes are validated; malformed DocumentReference paths are rejected before `db.doc()`.
2. `index.html`: Browser uploader uses Web Crypto HKDF/HMAC verification for V2 manifest authentication before Drive OAuth, Firestore Drive-connection lookup, folder creation, or upload. It rejects V1 for browser upload; V1 remains CLI-readable.
3. `tests/backup-v2.test.mjs`: V2 bundle round-trip, Web Crypto HMAC parity, wrong-key rejection, manifest metadata tampering rejection, encrypted-file tampering rejection, V1 authenticated legacy-read compatibility, malformed DocumentReference rejection, and static ordering/key-handling checks.
4. `FINAL_BACKUP/README.md`: V2 format, V1 compatibility, browser uploader ordering and ephemeral-key limitations.
5. `SECURITY_DISASTER_RECOVERY.md` and `scripts/restore-core.mjs`: documented partial multi-batch recovery; restore engine now reports committed batch count and stops without rollback/delete/overwrite on a later batch failure.
6. `firestore.rules`: repository rules include collection-specific authorization and an explicit fallback deny. This is source evidence only, not proof of deployed staging rules.
7. `SECURITY_HARDENING_MANUAL_BROWSER_TEST_MATRIX.md`: manual test matrix explicitly states **Planning only — every test NOT RUN**, including BAK-09 through BAK-11 and Drive tests.
8. `_headers`: current repository policy includes HSTS (`max-age=31536000`), X-Frame-Options DENY, a partial CSP (`frame-ancestors 'none'; object-src 'none'; base-uri 'self'`), X-Content-Type-Options nosniff, X-Permitted-Cross-Domain-Policies none, and Referrer-Policy strict-origin-when-cross-origin. This is not a complete application CSP, and repository contents do not prove that the headers are deployed or returned by the live staging hostname.

## CI evidence (automated only)

Latest completed passing PR CI: run #302, exact tested head `e9be51c982e950273d24619cd26a5bc9bbc05ae2`. The single `firestore-rules` job completed successfully. Its logs verify 38 Node tests, 35 Firestore Rules Emulator tests, and 6 Service Worker tests: 79 automated tests total. Inline JavaScript syntax (6 blocks), Cloudflare staging whitelist/build checks, service-worker syntax/cache isolation, and the high/critical dependency advisory gate passed. `npm audit` still reports 19 moderate severity vulnerabilities; the gate does not claim these are absent. CI used demo/emulator infrastructure only. It did **not** deploy or inspect staging Firebase rules, staging Cloudflare response headers, real staging accounts, or Google Drive.

CI used demo/emulator test infrastructure. It did **not** deploy or inspect staging Firebase rules, staging Cloudflare response headers, real staging accounts, or Google Drive.

---

## Seven blocking items — evidence and required re-audit

### 1. M-02 — Browser Manifest HMAC Verification
**Code status: implemented; automated evidence present.** On current head `e9be51c982e950273d24619cd26a5bc9bbc05ae2`, inspect `backup-v2-constants.js`, the V2 uploader in `index.html`, and tests in `tests/backup-v2.test.mjs`. The HKDF HMAC info constant and encrypted-collection filename grammar are now defined once in the shared browser-safe module and consumed by both Node and browser code. Regression tests cover Web Crypto parity, valid V2 acceptance, tampered manifest rejection, wrong-key rejection, and malformed/traversal filename rejection. Confirm canonical unsigned-manifest bytes, HKDF info label, salt validation, HMAC verify call, and that verification precedes OAuth/Firestore/Drive side effects. Run #302 passed the automated suite including the browser Web Crypto parity/tampering/wrong-key tests.  
**Still required:** Manual staging BAK-09/BAK-10 with a synthetic bundle and synthetic staging Drive account. Current matrix says NOT RUN. Do not label manual proof complete.

### 2. M-01 — Versioned HKDF Key Separation (V2)
**Code status: implemented; automated evidence present.** Inspect `backup-v2-constants.js`, `scripts/backup-core.mjs`, `tests/backup-v2.test.mjs`, and `FINAL_BACKUP/README.md`. Verify independent domain-separated HKDF-SHA-256 subkeys for AES-256-GCM and HMAC-SHA-256, shared HMAC info constant, random 16-byte salt, V2 metadata, wrong-key failure, V2 round-trip, and V1 backward-read test. V1 is read-only compatibility; no silent conversion.  
**Still required:** Reviewer independently reruns the tests and confirms outputs against current branch HEAD.

### 3. Staging Open Rule Removal
**Status: NOT VERIFIED / BLOCKING.** A previously reported temporary rule was `request.time < timestamp.date(2027, 1, 15)` in staging project `kvs-samadhan-test-src`. Repository rules/emulator tests cannot prove the deployed project has had this rule removed. No staging deployment or console inspection is claimed here.  
**Required:** Authorized staging operator verifies current deployed rules in the Firebase console/CLI, removes the temporary open rule using the reviewed least-privilege rules, deploys only to `kvs-samadhan-test-src`, then verifies both allowed and denied synthetic-user operations. Capture project ID, rules release/deployment timestamp, sanitized rules diff, and test output; never include user UIDs/emails. This action requires separate owner authorization and staging credentials kept out of chat.

### 4. Staging PII Cleanup (Owner-Approved)
**Status: NOT PERFORMED / BLOCKING.** No staging records were read, exported, deleted, or modified. No backup or cleanup evidence exists in this code-only workflow.  
**Required:** Obtain Mohit's explicit approval for the exact staging collections/accounts and deletion scope; create and independently verify an encrypted pre-cleanup backup; inventory records with counts and redacted identifiers; remove only the approved staging PII; verify counts and synthetic test accounts/data afterward. Preserve a private audit log. Never place real PII/UIDs in this repository or reviewer report. Do not proceed on generic project permission alone.

### 5. Cloudflare Headers & HTTPS Verification
**Status: PARTIAL / BLOCKING.** Current `_headers` policy is documented above; full CSP and HSTS are absent. A safe CSP must be derived from actual app dependencies (Firebase Auth/Firestore, Google APIs/Picker, CDN scripts/styles, inline scripts/styles, workers and connect endpoints) and tested for breakage. Do not apply a simplistic restrictive CSP.  
**Required:** Design and test a least-privilege CSP in a staging-only preview; decide HSTS only for a confirmed HTTPS-only hostname and suitable subdomain policy; deploy to staging preview; capture sanitized `curl -sSI https://kvs-samadhan-staging.pages.dev` output including redirects and final response, CSP, Strict-Transport-Security, frame, MIME and referrer headers. Confirm no production hostname/config is touched. A repository `_headers` file alone is not live response evidence.

### 6. Manual Browser & Real Drive Upload Test
**Status: NOT RUN / BLOCKING.** Matrix file explicitly marks every case NOT RUN. No real non-production Drive upload/read-back/restore drill has been performed or claimed.  
**Required:** Run applicable AUTH-01–04, DRIVE-01–05, ATT-01–07, ADMIN-01–04, CHAT-01–05, BAK-01–11, SW-01–03 in an isolated staging origin using synthetic users, synthetic workbook and a dedicated synthetic Drive. For backup uploader, run small bundle, >5 MiB resumable upload, interrupted upload, wrong key/tampered manifest, account-switch and remote read-back hash cases. For restore, use a fresh disposable non-production Firebase target only after approved synthetic bundle and explicit staging authorization; validate counts and representative records. Record test ID, commit SHA, browser/OS, pass/fail and sanitized logs. No owner Drive folder or production project.

### 7. Multi-Batch Restore Recovery
**Status: CODE-LEVEL RECOVERY BEHAVIOR + FAULT-INJECTION TESTS IMPLEMENTED; CI PASSED; NOT LIVE-TESTED.** See `scripts/restore-core.mjs`, `tests/restore-recovery.test.mjs`, and `SECURITY_DISASTER_RECOVERY.md` section 13. The restore engine preflights all bundle paths, deserializes before the first commit, uses create-only writes, and if a later batch fails reports the number of committed batches then stops; it never attempts rollback, delete, overwrite, or blind resume. Three synthetic fake-adapter tests passed in CI: failure injected on batch 2 leaves batch 1 committed and reports one committed batch; fresh empty synthetic target restores all records from the beginning; preflight conflict aborts before any commit. This is automated fake-adapter verification, not a live Firestore drill.  
**Still required:** A separately authorized, synthetic-only staging restore drill into a fresh disposable non-production target. Do not test against production data.

## Reviewer response format requested

For each item, return:
- Verdict: PASS / PARTIAL / FAIL / NOT VERIFIED.
- Exact branch commit SHA and file/line references.
- Test name, command, result and environment.
- For deployed staging evidence, sanitized project/hostname and deployment timestamp only; no PII, emails, UIDs, tokens, or secrets.
- Explicit distinction between source code, automated CI, deployed staging config, manual browser behavior, and real Drive/restore drills.

## Current merge recommendation

**KEEP REJECT / BLOCK MERGE.** Items 1–2 have code-level implementation and automated evidence; item 7 now has code-level recovery behavior, synthetic fault-injection tests and passing CI, but no live staging drill; items 3–6 require external staging/owner-approved operations or manual tests. Do not merge PR #56 or touch `main` until all blockers have independently verifiable evidence and a fresh re-audit explicitly changes the verdict.
