# KVS Samadhan — Security Hardening Manual Browser Test Matrix

**Branch:** security-hardening  
**Status:** Planning only — every test below is NOT RUN.  
**Production safety:** Do not run these tests against the live GitHub Pages app or production Firebase project. Use a separate staging origin and a separate Firebase Spark project with synthetic accounts and synthetic student data. No production rules, OAuth settings, data, Drive files, or hosting settings may be changed as part of this matrix.

## Preconditions

- [ ] Isolated staging Firebase project exists on the Spark plan.
- [ ] Staging Google OAuth client/origins are configured separately; do not edit production OAuth configuration.
- [ ] Staging deployment is a preview only; GitHub Pages live app remains unchanged.
- [ ] Two synthetic Google/Firebase accounts (Teacher A and Teacher B) are approved in staging; Admin is a separate staging identity.
- [ ] Synthetic student workbook is used. No real student names, DOBs, contacts, IDs, or records.
- [ ] Record browser, OS, branch commit SHA, test date, and screenshots/logs without exposing tokens or private data.

## Authentication and stale-session isolation

| ID | Scenario | Steps | Expected result | Status |
|---|---|---|---|---|
| AUTH-01 | Sign out while an auth-gated Firestore read is pending | Throttle network; sign in; trigger dashboard load; sign out before read resolves | Old callback does not reopen panels, alter current status, or render prior user's data | NOT RUN |
| AUTH-02 | Switch Teacher A → Teacher B during nested loaders | Start dashboard, Community Sharing and Drive status loads as A; switch to B before awaits finish | B sees only B's data; A's late callbacks do not mutate B's UI | NOT RUN |
| AUTH-03 | Switch account during Admin listener callback | As staging Admin, trigger request snapshot; sign out/switch before render completes | Old Admin snapshot does not populate the next session's UI | NOT RUN |
| AUTH-04 | Re-authenticate same Admin after sign-out | Start an Admin list render, sign out, sign in again as same Admin | Previous auth epoch remains stale; only latest render can update the list | NOT RUN |

## Google Drive connection lifecycle

| ID | Scenario | Steps | Expected result | Status |
|---|---|---|---|---|
| DRIVE-01 | Connect A then switch to B during OAuth | Start Drive connect as A; switch Firebase account before OAuth callback | Late token is revoked; no A folder ID is written to B's driveConnections document | NOT RUN |
| DRIVE-02 | Switch during folder verification/create | Start folder verification/create as A; switch to B while Drive request is pending | No stale Firestore write under B; an already accepted Drive POST is documented and not automatically deleted | NOT RUN |
| DRIVE-03 | Disconnect during another Drive operation | Start a Drive operation, then disconnect from the same staging account | Disconnect affects only that UID's connection record; no Drive folder is deleted | NOT RUN |
| DRIVE-04 | Reconnect same account | Disconnect and reconnect the same staging account | Existing dedicated folder is reused and verified; no duplicate folder is created | NOT RUN |
| DRIVE-05 | Cross-account Drive isolation | Connect A and B to separate synthetic Google Drives; switch repeatedly | Each Firebase UID sees only its own saved folder ID/status | NOT RUN |

## Samagam Attendance file and roster isolation

| ID | Scenario | Steps | Expected result | Status |
|---|---|---|---|---|
| ATT-01 | First-time Picker selection | Connect staging Drive; open Attendance Picker; choose synthetic workbook in KVS Samadhan/Student Data | Correct workbook is selected; expected class/section roster parses | NOT RUN |
| ATT-02 | Switch during token acquisition | Start Attendance Picker/token request as A; switch to B before token callback | A's late token is revoked/rejected; B's session does not receive A's token | NOT RUN |
| ATT-03 | Switch during workbook download/parse | Start import as A; switch to B during script load, Drive download or workbook parsing | A's roster is not rendered for B; cache write remains keyed to A's captured UID | NOT RUN |
| ATT-04 | Local cache isolation | Import synthetic workbook as A; sign in as B; open Attendance Helper | B does not see A's roster or remembered file; A's IndexedDB cache is not deleted | NOT RUN |
| ATT-05 | Same-user offline restore | Import synthetic workbook as A; go offline; reopen helper as A | Only A's own last-known-good roster restores from A's UID-keyed cache | NOT RUN |
| ATT-06 | Invalid workbook zero-loss | Select a workbook with no supported Roll No./Name headings | Import fails safely; prior successful roster and remembered file remain intact | NOT RUN |
| ATT-07 | Class/section filtering | Use synthetic rows for 4A, 5A and 5B; change class selector | Correct class/section is displayed; unavailable class does not erase prior successful roster | NOT RUN |

## Admin dashboard render-generation checks

| ID | Scenario | Steps | Expected result | Status |
|---|---|---|---|---|
| ADMIN-01 | Rapid Active/Removed filter toggles | Click Active/Removed repeatedly while throttling Firestore reads | Only the latest request-list render populates the list | NOT RUN |
| ADMIN-02 | Live snapshot during manual refresh | Trigger a live access-request snapshot and manual refresh close together | Older render is discarded; no duplicate/stale cards | NOT RUN |
| ADMIN-03 | Old card handler after auth transition | Render Admin cards; sign out/switch; attempt old handler via UI/test harness | Handler does not execute for a stale render/session | NOT RUN |
| ADMIN-04 | Combined Remove/Revoked action | In staging, remove a synthetic user; switch session between the two awaited actions | Second action is suppressed after the initiating render/session becomes stale | NOT RUN |

## Shared Chat and Firestore Rules

| ID | Scenario | Steps | Expected result | Status |
|---|---|---|---|---|
| CHAT-01 | Two concurrent sends | Two approved staging users send simultaneously | Bounded retry resolves a stale-sequence collision without duplicate sequence/slot | NOT RUN |
| CHAT-02 | Circular slot rollover | Seed staging chat state at slot_99 using test-only setup; send next message | Next message is slot_00 and state/message commit atomically | NOT RUN |
| CHAT-03 | Admin clear | Admin clears messages | Message documents are cleared while state document remains; next send continues safely | NOT RUN |
| CHAT-04 | Sender identity | Send from Teacher A and Teacher B | UI shows UID-derived pseudonyms; client-supplied senderName is not stored or trusted | NOT RUN |
| CHAT-05 | Adversarial direct writes | Attempt state-only, message-only, mismatched UID and occupied-slot tampering from staging clients | Firestore Rules deny invalid writes | NOT RUN |

## Encrypted FINAL_BACKUP Google Drive uploader

| ID | Scenario | Steps | Expected result | Status |
|---|---|---|---|---|
| BAK-01 | Admin-only visibility | Sign in as Admin, then sign in as an ordinary approved teacher | Backup uploader is visible only to Admin; teacher cannot invoke upload handler | NOT RUN |
| BAK-02 | Bundle allow-list | Select a bundle missing manifest.json, with an extra plain .json file, duplicate names, or a file not listed in the manifest | Upload is rejected before Drive folder creation or file upload | NOT RUN |
| BAK-03 | Small synthetic bundle | Use a dedicated test Google Drive account and synthetic encrypted bundle with one small collection file | A new timestamped folder is created under KVS Samadhan/Backup; manifest and encrypted file upload; each remote file is downloaded and SHA-256 matches local | NOT RUN |
| BAK-04 | Large encrypted file | Use a synthetic encrypted file larger than 5 MiB | Resumable upload completes; remote read-back SHA-256 matches | NOT RUN |
| BAK-05 | Account switch during upload | Start upload as staging Admin; switch Firebase account while a Drive request is pending | Further operations stop; no data is uploaded under another account; any already completed files remain in the original timestamped folder | NOT RUN |
| BAK-06 | Partial upload failure | Interrupt network after one file uploads | UI reports failure and does not delete completed files; retry creates a new timestamped folder rather than overwriting prior files | NOT RUN |
| BAK-07 | Wrong source project | Select a bundle whose manifest sourceProjectId differs from the app Firebase project ID | Upload is rejected before Drive API writes | NOT RUN |
| BAK-08 | Read-back mismatch | Simulate a failed or altered remote download in a controlled test harness | Upload is not reported as complete unless every file's SHA-256 read-back matches | NOT RUN |
| BAK-09 | V2 manifest authentication | Select a fresh V2 synthetic bundle and enter its master key locally | Web Crypto HKDF/HMAC verifies the canonical manifest before OAuth or any Drive lookup/write | NOT RUN |
| BAK-10 | Wrong key / manifest tampering | Enter a wrong key, then separately alter sourceProjectId, collection list, filename or fileSha256 without recomputing HMAC | Upload fails at HMAC verification; no OAuth token request, Drive lookup, folder creation or upload occurs | NOT RUN |
| BAK-11 | Ephemeral key handling | Enter the key and start upload; inspect browser storage and the password field after submit | Password field is cleared immediately; no key is written to localStorage/sessionStorage, Firestore, Drive or logs | NOT RUN |

**Safety note:** Do not run these tests against the owner's real Drive backup folder until a synthetic test account/folder or explicit owner-approved test destination is available. The uploader has not yet been manually tested.

## Service Worker and offline behavior

| ID | Scenario | Steps | Expected result | Status |
|---|---|---|---|---|
| SW-01 | Same-origin other-app cache isolation | Install another test app on the same staging origin with its own CacheStorage entry; activate Samadhan worker | Samadhan activation deletes only its own older cache names | NOT RUN |
| SW-02 | Offline fallback isolation | Put same URL in another app's cache; take Samadhan offline and request a missing resource | Samadhan does not return another app's cached response | NOT RUN |
| SW-03 | Upgrade/offline sequence | Install previous staging worker, cache assets, deploy new staging worker, go offline and reload | Expected current app assets remain available; no other app cache is deleted | NOT RUN |

## Exit criteria

- All applicable tests pass on staging with two synthetic users and a staging Admin.
- Any failure is recorded with test ID, exact commit SHA, browser, sanitized console output, and reproduction steps.
- No real student data or production account tokens appear in screenshots/logs.
- No merge, production deployment, Firebase production Rules change, OAuth production change, or billing change is implied by passing this matrix.
- A passing CI run is not a substitute for these browser tests.
