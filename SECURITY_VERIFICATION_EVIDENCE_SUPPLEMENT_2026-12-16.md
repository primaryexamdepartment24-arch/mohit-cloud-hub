# Security Verification Evidence Supplement — 2026-12-16

Branch: `security-hardening`  
Tested code SHA: `738bfcd312ae34e545ecb73db8b925e6c60ccff1`  
Current branch HEAD when recorded: `81e1469e315bb1bb4b0a0a070fcb908beedbeec8`

## 1. Backup V2 browser HMAC test — PASS (automated)

GitHub Actions workflow run #246:
https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub/actions/runs/49857902462

Run ID: `49857902462`; job ID: `153634478925`; conclusion: success.

Relevant decoded job-log output:
```
> node --test scripts/build-cloudflare-staging.test.mjs tests/backup.test.mjs tests/backup-v2.test.mjs tests/restore-recovery.test.mjs && mocha --timeout 15000 tests/firestore.rules.test.js

✔ V2 bundle derives separate HKDF encryption and manifest authentication keys
✔ V2 manifest signature verifies with Web Crypto HKDF/HMAC
✔ browser uploader verifies V2 manifest HMAC before any Drive OAuth or write path
...
ℹ pass 30
ℹ fail 0
...
35 passing (6s)
```

The Web Crypto test in `tests/backup-v2.test.mjs` asserts:
- Authentic manifest + correct derived HMAC key => `true`.
- Changed `sourceProjectId` with original signature => `false`.
- Different master key-derived HMAC key => `false`.

The source test was fetched from the exact tested branch. CI executed the test file on the exact SHA above. This is automated cryptographic/unit evidence, not a manual browser upload test.

## 1A. Re-validation on current branch HEAD — PASS (automated CI)

GitHub Actions push run #248 tested the exact current branch HEAD:
- Commit: `81e1469e315bb1bb4b0a0a070fcb908beedbeec8`
- Run: https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub/actions/runs/49858935218
- Run ID: `49858935218`; job ID: `153638130473`; conclusion: success.
- Cloudflare staging whitelist and source-asset parity checks: PASS.
- Inline JavaScript syntax: 6 blocks validated.
- Service Worker syntax and tests: 5 passed, 0 failed.
- Backup/build/restore Node test suite: 30 passed, 0 failed.
- Firestore Rules Emulator: 35 passing.
- High/critical dependency advisory gate: completed successfully.

This is a fresh automated run on the documentation-bearing HEAD. It does not convert any manual staging/browser/Drive test into a pass and does not prove deployed Firebase rules or response headers.

## 2. Staging Firebase deployed rules — NOT VERIFIED

The repository contains restrictive Firestore Rules source and the emulator suite passed 35 tests. No authenticated Firebase Console session or Firebase admin connector is available in this execution. Therefore there is no proof that the deployed rules in project `kvs-samadhan-test-src` have had the temporary time-based rule removed. Emulator/source proof is not deployment proof.

Required evidence: inspect the deployed (default) database ruleset in the staging project; verify the time-based allow is absent; capture the deployed ruleset/version and run staging-only synthetic allow/deny checks. Do not touch production Firebase.

## 3. Staging PII cleanup — NOT PERFORMED / NOT VERIFIED

No staging backup or cleanup was performed. No real identity data was read or repeated. This operation is destructive and remains blocked until:
1. A verifiable encrypted backup of the exact staging scope exists and its integrity is checked.
2. The owner separately approves the exact staging collections/records to remove.
3. Cleanup is executed only against staging and post-cleanup counts are checked.
Do not infer deletion approval from a general request to finish verification.

## 4. CSP / HSTS — NOT COMPLETE

Current repository `_headers` has:
- X-Frame-Options: DENY
- Content-Security-Policy: frame-ancestors 'none'
- X-Content-Type-Options: nosniff
- Referrer-Policy: strict-origin-when-cross-origin

It does not currently define a full restrictive CSP or Strict-Transport-Security. The application loads Firebase modules, Google Identity/Picker APIs, Google Drive API, and SheetJS from external origins. A policy must be built from actual required origins and tested on staging before it is accepted. No live staging response-header capture was available; therefore HSTS/CSP deployment is NOT VERIFIED. No production header change was made.

## 5. Manual browser matrix and non-production Drive drill — NOT RUN

`SECURITY_HARDENING_MANUAL_BROWSER_TEST_MATRIX.md` explicitly labels all manual scenarios NOT RUN. Connected browser tabs at the time of this review contained only ChatGPT and a new tab; no authenticated staging app, Firebase Console, or synthetic Drive session was available.

No staging Drive upload, remote read-back hash check, or restore was attempted. CI tests do not substitute for these manual end-to-end checks.

## Safety disposition

Production `main`, live app, production Firebase, production OAuth, billing and live Google Drive were not accessed or changed. No merge or deployment is authorized by this evidence. Keep Phase 5 at **REJECT / BLOCK MERGE** until the outstanding staging and manual evidence is independently reviewed.

## 6. Repository governance observations — ACTION REQUIRED

- GitHub branch metadata currently reports `security-hardening` as **unprotected** (`protected: false`; protection enabled: false). No branch-protection setting was changed. Project Lead should configure required reviews/status checks using GitHub repository settings before merge, if supported by the owner's governance policy.
- PR #56 is still open and targets `main`, but its head branch is `security/chat-atomicity-tests-ci-2026-12-15` at `a8ff1be8adf1e024ccee85b4f731d00d464c02f4`; it is not the current `security-hardening` branch. Do not merge or retarget it automatically. Gemini must decide whether it is superseded, needs a fresh PR, or requires a separately reviewed cherry-pick.
- The latest documentation commit `9aaf52368045fd7e1a5ae0abad2300e7c1b65e81` records the successful CI evidence from its parent code/documentation HEAD `81e1469...`. No workflow run has yet been observed for this latest docs-only commit at the time of this update.
