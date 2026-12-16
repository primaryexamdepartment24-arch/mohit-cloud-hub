# FINAL_BACKUP — encrypted Firestore export and restore

This tooling is intentionally separate from the application runtime. It does not run during the web build and does not change Firebase Rules, Hosting, OAuth, or production settings.

## Safety model

- Export is fail-closed: without the explicit dry-run flag or the live-export confirmation token, it exits without connecting. Dry-run validates configuration only: it does not load credentials, call Firestore, or write files.
- A live export requires `CONFIRM_LIVE_PROD_BACKUP=I_UNDERSTAND_LIVE_PROD`. This is a deliberate high-risk opt-in. Do not run it as part of routine CI.
- Restore dry-run validates the manifest, decrypts every collection file, verifies document counts and SHA-256 checksums, and makes **no Firestore connection or writes**.
- Live restore is blocked unconditionally when the target is `mohit-cloud-hub`, project number `572884166400`, or the bundle's `sourceProjectId`. A separate non-production target requires only `CONFIRM_NON_PROD_RESTORE=I_UNDERSTAND_NON_PROD_RESTORE`; `CONFIRM_LIVE_PROD_RESTORE` is not required.
- No live export or restore has been run or verified by this commit.

## Requirements

- Node.js 20 or newer.
- Install dependencies with `npm install`.
- For a live export/restore only, use a dedicated service identity with the minimum Firestore permissions and Application Default Credentials. Do not commit credentials or service-account JSON.
- Create a 32-byte encryption key outside the repository, for example:
  `openssl rand -base64 32`
- Store `BACKUP_ENCRYPTION_KEY` in a secure secret manager or offline password manager. Never store it beside the backup.

## Dry-run commands

```sh
npm run backup:export -- --dry-run
BACKUP_INPUT_DIR='./FINAL_BACKUP/export' BACKUP_ENCRYPTION_KEY='<base64-32-byte-key>' npm run backup:verify -- --dry-run
BACKUP_ENCRYPTION_KEY='<base64-32-byte-key>' npm run backup:restore -- --dry-run
```

`backup:verify` is local-only: it reads the bundle, authenticates the manifest, decrypts collection files, and verifies hashes; it never initializes Firestore or contacts Google Drive. Its `--dry-run` argument is included in the CLI subprocess test as an explicit verification invocation. For export dry-run, set `FIRESTORE_SOURCE_PROJECT_ID` and optionally `BACKUP_OUTPUT_DIR`. For verification/restore, set `BACKUP_INPUT_DIR` or pass the bundle directory as the first argument.

## Live export (not executed here)

```sh
FIRESTORE_SOURCE_PROJECT_ID='mohit-cloud-hub' \
BACKUP_OUTPUT_DIR='./FINAL_BACKUP/export' \
BACKUP_ENCRYPTION_KEY='<base64-32-byte-key>' \
CONFIRM_LIVE_PROD_BACKUP='I_UNDERSTAND_LIVE_PROD' \
npm run backup:export
```

The resulting V2 manifest uses schema version 2, a random 16-byte salt and HKDF-SHA-256. Separate domain-separated 32-byte subkeys are derived for AES-256-GCM encryption and HMAC-SHA-256 manifest authentication. The HMAC authenticates canonical manifest metadata before it is trusted. Each encrypted collection envelope records V2 and the salt. The CLI remains backward-readable for authenticated V1 bundles; new exports always write V2. Bundle creation uses a staging directory and atomic rename; an existing destination is never overwritten. Firestore timestamps (with seconds/nanoseconds precision), dates, GeoPoints, document references, bytes, bigint and special numeric values use explicit tagged serialization. Ordinary user objects that contain the reserved type marker are escaped.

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
- staging-cleanup-dry-run.mjs requires both verified encrypted Firestore and Auth bundles from the same staging source. It reports counts and redacted SHA-256 fingerprints only. It has no Firebase initialization or delete capability and refuses production targets.
- Cleanup requires a separate explicit owner approval that names the exact staging scope. No real staging records are modified by this preparation.

## Step 3 execution status

Code and fixtures are preparation only. No staging export, Auth export, account inventory against a live service, PII modification, deletion, restore, merge or deployment has been executed.
