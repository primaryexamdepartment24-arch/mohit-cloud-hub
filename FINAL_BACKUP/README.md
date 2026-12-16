# FINAL_BACKUP — encrypted Firestore export and restore

This tooling is intentionally separate from the application runtime. It does not run during the web build and does not change Firebase Rules, Hosting, OAuth, or production settings.

## Safety model

- Live Firestore export is restricted to FIRESTORE_SOURCE_PROJECT_ID=kvs-samadhan-test-src and CONFIRM_STAGING_EXPORT=I_UNDERSTAND_STAGING_EXPORT.
- Live Firebase Authentication export has a separate confirmation: CONFIRM_STAGING_AUTH_EXPORT=I_UNDERSTAND_STAGING_AUTH_EXPORT. Both live export paths reject production and unknown project IDs.
- The legacy generic CONFIRM_LIVE_PROD_BACKUP token grants no export permission.
- Dry-run validates configuration only: no credentials, Firebase CLI, API calls, or file writes.
- Restore dry-run verifies the bundle without Firestore writes. Live restore remains create-only and blocks production ID, project number, and source project.
- No live export, Auth export, cleanup, deletion, restore, merge, or deployment is performed by CI or this preparation work.

## Requirements

- Node.js 20 or newer.
- Install dependencies with `npm install`.
- For a live export/restore only, use a dedicated service identity with the minimum Firestore permissions and Application Default Credentials. Do not commit credentials or service-account JSON.
- Create a 32-byte encryption key outside the repository, for example:
  `openssl rand -base64 32`
- Store `BACKUP_ENCRYPTION_KEY` in a secure secret manager or offline password manager. Never store it beside the backup.

## Dry-run commands

```sh
FIRESTORE_SOURCE_PROJECT_ID='kvs-samadhan-test-src' npm run backup:export -- --dry-run
BACKUP_INPUT_DIR='./FINAL_BACKUP/export' BACKUP_ENCRYPTION_KEY='<base64-32-byte-key>' npm run backup:verify -- --dry-run
BACKUP_ENCRYPTION_KEY='<base64-32-byte-key>' npm run backup:restore -- --dry-run
```

`backup:verify` is local-only: it reads the bundle, authenticates the manifest, decrypts collection files, and verifies hashes; it never initializes Firestore or contacts Google Drive. Its `--dry-run` argument is included in the CLI subprocess test as an explicit verification invocation. For export dry-run, set `FIRESTORE_SOURCE_PROJECT_ID` and optionally `BACKUP_OUTPUT_DIR`. For verification/restore, set `BACKUP_INPUT_DIR` or pass the bundle directory as the first argument.

## Live staging export (not executed here)

Dry-run only:

FIRESTORE_SOURCE_PROJECT_ID='kvs-samadhan-test-src' npm run backup:export -- --dry-run

A real export is not authorized by this task. If separately approved, it requires the exact staging project ID, CONFIRM_STAGING_EXPORT=I_UNDERSTAND_STAGING_EXPORT, a dedicated least-privilege staging identity, and an external 32-byte encryption key. Production and unknown project IDs are rejected regardless of confirmation values.

## Firebase Authentication backup preparation

Auth export is separate from Firestore and may contain emails, UIDs, provider data and password-hash configuration. The script writes Firebase CLI plaintext only inside a private temporary directory (0700), encrypts the JSON with AES-256-GCM (0600), verifies decryption, checksum and account count, then removes the temporary directory. A live Auth export requires its own separate staging-only confirmation and has not been executed.

Dry-run only:

FIRESTORE_SOURCE_PROJECT_ID='kvs-samadhan-test-src' npm run backup:auth -- --dry-run

Keep BACKUP_ENCRYPTION_KEY outside the repository and separate from backup files. Do not upload Auth backups to Drive or cloud storage until destination encryption and access controls are separately reviewed.

## Restore dry-run and non-production restore

```sh
BACKUP_INPUT_DIR='./FINAL_BACKUP/export' \
BACKUP_ENCRYPTION_KEY='<base64-32-byte-key>' \
npm run backup:restore -- --dry-run
```

After an independently approved non-production Firebase project exists, a live restore additionally requires:

- `FIRESTORE_TARGET_PROJECT_ID` set to that separate project (never `mohit-cloud-hub`).
- `CONFIRM_NON_PROD_RESTORE=I_UNDERSTAND_NON_PROD_RESTORE` (the sole live-restore confirmation; `CONFIRM_LIVE_PROD_RESTORE` is not needed; production project ID `mohit-cloud-hub`, project number `572884166400`, and the manifest `sourceProjectId` remain blocked).

Restore is create-only: it preflights all bundle document paths and refuses to proceed if any target document already exists; each write uses Firestore batch.create() as a race-safe no-overwrite guard. It does not delete destination documents absent from the bundle. A failure in a later batch can still leave earlier batches committed, so use a fresh disposable non-production project and treat the restore as non-transactional across batches. Production project ID `mohit-cloud-hub` and project number `572884166400` are both blocked.

## Cloud storage

The CLI creates encrypted bundle files locally; it does not upload automatically. New manifests retain `sha256` for the decrypted collection payload and add `fileSha256` for the exact encrypted `.json.enc` bytes; the CLI verifies both where available and remains compatible with older manifests that lack `fileSha256`. The `security-hardening` app branch includes an admin-only browser uploader that uses the app's existing Google Drive OAuth (`drive.file`) connection. The uploader requires a locally entered base64 32-byte master key, verifies the V2 manifest HMAC using Web Crypto HKDF/HMAC before trusting its file list or hashes, then computes local SHA-256 for each encrypted file. These checks complete before Drive OAuth, lookup, folder creation or upload. V1 bundles remain CLI-readable but must be regenerated as V2 before browser upload. It then accepts only `manifest.json` plus the exact encrypted collection filenames declared by that manifest, creates a new timestamped folder under the existing `KVS Samadhan/Backup` folder, uploads each file (multipart for files up to 5 MiB; resumable for larger files), and downloads each uploaded file again to compare SHA-256. It never overwrites or deletes earlier backup folders. This uploader still requires a manual staging test with the owner's Drive account before being trusted for a real backup. It does not create a Cloud Storage bucket or change billing. The manifest is signed/authenticated but its metadata is not encrypted; the actual Firestore records are encrypted in the `.json.enc` files. Keep the encryption key separate.

## Known scope limits

- Firestore document data and nested subcollections discoverable through each existing document reference are covered. Firestore subcollections beneath deleted/non-existent parent documents cannot be enumerated by this traversal and require a separate inventory/export method. This Admin SDK traversal is not a point-in-time database snapshot: concurrent writes during export may result in records observed at slightly different times. For a strict consistent recovery point, arrange an approved write freeze/maintenance window or use a supported snapshot/export facility after checking billing and plan requirements.
- Firebase Authentication users, Storage object bytes, security rules/indexes, Google Drive contents, OAuth secrets, and app configuration are not exported by these scripts.
- A successful dry-run is not proof of a successful live export or restore. Disaster-recovery status remains **not fully verified** until a real export and restore into a separate non-production project are independently reviewed.


## V2 key handling

The browser password field is admin-only, cleared immediately after reading, and not persisted to localStorage/sessionStorage, Firestore, Drive or logs. The derived HMAC CryptoKey is non-extractable. JavaScript cannot guarantee physical zeroization of browser memory; close the tab after upload. This client-side check does not protect against compromised same-origin scripts or an infected admin device. V1 bundles remain CLI-readable and are not rewritten.


## Synthetic emulator fixtures and cleanup dry-run

- fixtures/staging-synthetic-data.json contains five synthetic Auth identities and sample documents for accessRequests, databaseAccess, userStorage, driveConnections and communitySharedFiles.
- All fixture emails use the reserved .invalid domain and are not Google OAuth identities.
- fixtures/firestore.rules.emulator uses a dedicated emulator-only admin UID; never deploy it or replace production rules with it.
- scripts/seed-synthetic-emulators.mjs loads these fixtures only when both emulator hosts resolve to loopback and the project ID begins with demo-. Run it with FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099, FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 and GCLOUD_PROJECT=demo-kvs-samadhan; it refuses production and non-loopback targets.
- staging-cleanup-dry-run.mjs requires both verified encrypted Firestore and Auth bundles from the same staging source. It reports aggregate counts only; it does not emit UIDs, emails, document paths, or hashes of those identifiers. It has no Firebase initialization or delete capability and refuses production targets.
- Cleanup requires a separate explicit owner approval that names the exact staging scope. No real staging records are modified by this preparation.

## Step 3 execution status

Code and fixtures are preparation only. No staging export, Auth export, account inventory against a live service, PII modification, deletion, restore, merge or deployment has been executed.


## Synthetic emulator fixtures and cleanup dry-run

- fixtures/staging-synthetic-data.json contains five synthetic Auth identities and dummy documents for accessRequests, databaseAccess, userStorage, driveConnections and communitySharedFiles.
- All fixture emails use the reserved .invalid domain and are not Google OAuth identities.
- fixtures/firestore.rules.emulator uses a dedicated emulator-only admin UID; never deploy it or replace production rules with it.
- staging-cleanup-dry-run.mjs requires both verified encrypted Firestore and Auth bundles from the same staging source. It reports counts and redacted SHA-256 fingerprints only. It has no Firebase initialization or delete capability and refuses production targets.
- Cleanup requires separate explicit owner approval naming the exact staging scope. No real staging records are modified by this preparation.

## Step 3 execution status

Preparation code and fixtures are intended for CI and local synthetic tests only. No staging data was exported, no live Auth inventory was queried, no PII was modified or deleted, and no restore, merge or deployment was executed.
