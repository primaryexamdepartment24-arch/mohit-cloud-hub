# Security Hardening — ChatGPT Source Audit

**Date:** 2026-12-16  
**Repository:** `primaryexamdepartment24-arch/mohit-cloud-hub`  
**Audited branch:** `security-hardening`  
**Scope:** Read-only source audit. This document does not authorize production changes.

## Safety boundary

- This audit was performed against the `security-hardening` branch only.
- No changes were made to `main`, PR #56, Firebase project settings, deployed Firestore Rules, OAuth settings, GitHub Pages, or Cloudflare.
- No production deploy, merge, data export, or account/permission change was performed.
- Firebase Spark Free remains the constraint.
- The existing UI and all user-facing workflows must be preserved.

## Verified CI evidence

GitHub Actions run **49622789482** (run #103) on `security-hardening` completed with conclusion **success**. Its single `firestore-rules` job completed all steps, including:
1. Dependency installation
2. `npm audit --audit-level=high`
3. Firestore Rules Emulator test command: `npx firebase emulators:exec --only firestore --project demo-mohit-cloud-hub "npm test"`

This is evidence for the current test suite and audit threshold only. It is not proof of complete application security, production data integrity, restore readiness, or Cloudflare header deployment.

## Source facts verified

- `index.html` is a single-page application of approximately 3,865 lines.
- `package.json` is ESM (`"type": "module"`) and currently defines only the Firestore Rules Mocha test command.
- There is no `package-lock.json`, `jsdom`, `src/`, `dist/`, or build script in the audited branch tree.
- The PWA manifest, service worker, and icons are at repository root. A future build must preserve their existing paths and behavior.
- Admin dashboard markup is currently embedded in `index.html`; it is not currently a separately mounted module.
- Existing Admin DOM IDs include: `adminPanel`, `adminAccessRequestsDropdown`, `refreshBtn`, `requestFilterActive`, `requestFilterRemoved`, `requestList`, `announcementInput`, `publishAnnouncementBtn`, `announcementAdminList`, `communityGlobalStatus`, `communityGlobalToggleBtn`, `communityAdminList`, `communityShareForm`, `refreshCommunityBtn`, `dbApprovalsQuickBtn`, `screenProtectionToggleBtn`, and `chatAdminTools`.

## Findings requiring controlled remediation

### F-01 — Client-side Admin identity check is UID-only
**Evidence:** The `onAuthStateChanged` handler sets `const isAdmin = user.uid === ADMIN_UID;`. Several client-side privileged handlers (including announcement publishing, chat clearing, and access-request changes) also check only the UID.

**Risk:** The UI does not independently require the expected normalized Admin email and `emailVerified === true`. Firestore Rules remain the real authorization boundary; a client-side check is defense-in-depth and must not be represented as a replacement for Rules.

**Required change:** Introduce one shared predicate requiring the configured Admin UID, exact normalized Admin email, and verified email. Use it consistently in all client-side Admin-only paths. Keep the existing UID-based Firestore Rules Admin check unless a separately reviewed Rules change is approved; do not change the Admin UID.

### F-02 — Admin listeners and handlers are not mounted/unmounted as a unit
**Evidence:** Static event listeners are registered at top level around the announcement, access-request, community, and chat controls. The Admin access-request snapshot listener is stored in `unsubscribeAdminRequests`; chat has a separate `chatUnsubscribe`.

**Risk:** Moving or replacing Admin DOM without coordinating listeners can leave stale subscriptions, duplicate handlers, or null-element exceptions. The existing `refreshBtn` and chat controls use non-optional element access in some registrations.

**Required change:** Preserve the existing DOM and behavior while introducing explicit, idempotent Admin mount/unmount lifecycle. Register each Admin listener once per mount and remove it on unmount. Unsubscribe Admin Firestore listeners on sign-out and before switching users. Do not clear a host container unless it is proven dedicated to Admin-only content.

### F-03 — Chat listener cleanup on auth transition needs explicit handling
**Evidence:** `stopChatListener()` unsubscribes the chat snapshot listener and resets `chatIsOpen`, but the auth-state callback shown in the audited source explicitly cleans up `unsubscribeAdminRequests` and does not explicitly call `stopChatListener()` before handling sign-out/user changes.

**Risk:** A chat subscription can outlive the UI state transition until Firestore rejects it or the panel is closed.

**Required change:** Call the shared chat cleanup during auth transition/sign-out and clear chat-only transient state. Confirm this does not interrupt the chat for a still-authenticated user during normal UI rendering.

### F-04 — Auth callback is asynchronous and needs stale-user protection
**Evidence:** The auth-state callback performs awaited Firestore reads/writes and Drive setup. The visible implementation does not show a monotonically increasing auth-transition token guarding post-await UI mutations.

**Risk:** Rapid sign-out/sign-in or account switching can allow a slower prior callback to update UI after a newer auth state has arrived.

**Required change:** Add a transition-generation/current-UID guard after awaited operations before mutating UI or starting user-scoped listeners. Do not alter the existing access approval workflow or create duplicate access requests.

### F-05 — Chat atomicity Rules need reconciliation with PR #56, not blind overwrite
**Evidence:** The current `security-hardening` branch Rules use `getAfter(...publicChat/state)` in `validChatMessage`, but the currently audited version does not contain the PR #56 `existsAfter` atomicity guard.

**Risk:** Rules and client transaction assumptions may diverge. PR #56 is separate and must not be merged or copied blindly.

**Required change:** Compare PR #56's exact Rules and emulator tests against this branch; determine whether a message write is forced to accompany a valid state update in the same atomic operation. Port only the reviewed minimal delta to this branch and add negative emulator tests. Keep PR #56 open/unmerged unless the owner separately approves.

### F-06 — Header file is staging configuration, not proof of active headers
**Evidence:** Root `_headers` contains X-Frame-Options, CSP `frame-ancestors`, X-Content-Type-Options, and Referrer-Policy.

**Risk:** The file only takes effect on a hosting platform that reads this convention (such as Cloudflare Pages); it does not by itself prove that GitHub Pages is serving these headers.

**Required change:** Verify response headers on a non-production Cloudflare preview deployment before claiming they are active. Test Google Sign-In, Google Picker, Firebase Auth redirect/popup flows, and PWA behavior before expanding CSP. Do not change production hosting.

## Required regression coverage before accepting an Admin lifecycle patch

- Admin UID + exact email + verified email: allow.
- Correct UID but wrong email: deny Admin UI and all client Admin handlers.
- Correct UID/email but unverified email: deny Admin UI and all client Admin handlers.
- Non-admin approved user: existing teacher/app/chat flows remain available exactly as before.
- Sign-out while Admin requests listener is active: unsubscribe.
- Sign-out while chat listener is active: unsubscribe and close transient chat UI.
- Repeated auth callbacks: no duplicate listeners or event handlers.
- Account switch during delayed Firestore/Drive work: stale callback cannot mutate the new user's UI.
- Admin publish/delete/approve/revoke/community controls: existing workflows still work for verified Admin.
- Existing PWA manifest, service worker, icons, Drive Picker, Google Sign-In, and dashboard alignment remain intact.

## Do not integrate Gemini V2 as-is

The supplied V2 response used generic demo DOM IDs, introduced a `jsdom` dependency not present in this project, did not wire the actual auth callback or existing handlers, and did not provide a complete unified patch against the actual source. Its generic unmount helper clears the host's children, which is unsafe unless a dedicated Admin-only host is established. Require a line-accurate unified diff against the audited branch.

## Acceptance criteria

A patch is acceptable only when:
1. It is based on the current `security-hardening` branch and exact source.
2. It includes complete code changes and tests, not illustrative snippets.
3. All current user-facing features and dashboard layout are preserved.
4. The test suite and relevant new tests pass in CI.
5. No production, Firebase Console, OAuth, hosting, merge, or deploy action occurs without explicit owner approval.
6. Rollback is documented and the pre-change branch commit remains recoverable.

**Current status:** Audit findings documented; remediation not yet applied. No production changes made.


## PR #56 — Read-only patch review (2026-12-16)

**PR status:** Open / not merged at the time of review. No PR files or production configuration were changed.

### Verified patch scope

The PR changes exactly these three files:
- `.github/workflows/firestore-rules-tests.yml`
- `firestore.rules`
- `tests/firestore.rules.test.js`

### Findings

#### P56-01 — Workflow branch-filter regression if copied as-is
**Status: FAIL for direct port to `security-hardening`.**

The PR workflow changes push branches to `main` and `security/**`. The target working branch is named `security-hardening`, which does not match `security/**`. The current `security-hardening` workflow explicitly includes `security-hardening`; replacing it with the PR workflow would stop push-triggered CI on this branch. Preserve `security-hardening` in the branch filter when reconciling workflow changes.

#### P56-02 — Chat state/message atomic pairing
**Status: PASS by source logic, subject to emulator verification on the exact PR head.**

The PR adds `existsAfter` / `getAfter` checks in both directions:
- State create/update requires the corresponding slot message after the atomic operation.
- Message create/update requires the state-after sequence/slot transition to match the existing state transition (or the initial state-create case).

The current app's `sendSharedChatMessage()` uses one Firestore `runTransaction()` to write both `publicChat/state` and `publicChatMessages/{slotId}`, so the intended write pattern aligns with the proposed rules. This is a source-level assessment, not a claim that every edge case has been tested.

#### P56-03 — Missing circular-buffer rollover coverage
**Status: NOT VERIFIED / TEST GAP.**

The added tests cover first message, unpaired state update, unpaired message, normal paired next message, and access denial. They do not exercise the 100-slot wrap from `slot_99` to `slot_00`, repeated reuse of an occupied slot, or a state/message sequence after one full cycle. Add emulator tests for rollover and slot overwrite before accepting the patch.

#### P56-04 — Missing adversarial field-validation coverage
**Status: NOT VERIFIED / TEST GAP.**

The new tests do not directly test forged `senderUid`, mismatched `slotId` / `slotIndex`, incorrect sequence, invalid `createdAt`, blank/overlong text, extra message fields, or a message overwrite without the matching state transition. Existing rule predicates appear to constrain several of these fields, but negative tests should prove the behavior.

#### P56-05 — Samadhan Sandesh tests are useful but incomplete
**Status: PARTIAL PASS.**

The PR tests approved/pending/anonymous read access, Admin-only creation, invalid text length/extra fields, update denial, user delete denial, and Admin deletion. Add explicit checks for a non-admin attempting to forge `createdBy`, Admin create with wrong timestamp, and unauthenticated list access. Do not change the existing permission model as part of a chat-only patch.

#### P56-06 — Recommendation
**Status: MODIFY BEFORE PORT.**

Do not merge or copy the PR wholesale. The atomicity direction is appropriate and matches the current transaction shape, but preserve the `security-hardening` push trigger and add rollover/adversarial tests. Re-run the exact emulator suite after any minimal port. This review does not authorize merge, deploy, or production Rules changes.

### Evidence boundaries

This review is based on the fetched PR patch and current `security-hardening` source. No PR-head emulator execution was performed as part of this read-only review. The passing CI evidence recorded earlier applies to the current `security-hardening` workflow run #103, not automatically to the PR patch.

#### P56-07 — Admin “Clear entire chat” behavior checked against the actual client
**Status: NO RESET-BYPASS REQUIREMENT IDENTIFIED.**

The current `index.html` implementation of `clearSharedChat()` reads the message collection and deletes only the message documents in a batch. It does not delete or reset `publicChat/state`. The PR Rules explicitly allow message deletion only for `isAdmin()`, while state deletion remains denied. Therefore the Gemini V4 concern that a strict sequence-increment rule necessarily blocks the existing Admin clear operation is not supported by the inspected client implementation. The clear operation should still receive a direct emulator regression test, but no Admin state-reset exception should be added unless the client behavior is intentionally redesigned.

#### P56-08 — PR-head CI evidence
**Status: PASS for the submitted PR test run.**

GitHub check-runs for PR head `a8ff1be8adf1e024ccee85b4f731d00d464c02f4` show two completed `firestore-rules` checks, both with conclusion `success` (workflow runs 49594305850 and 49594385555). This confirms the submitted PR's current emulator test suite and dependency-audit workflow passed in CI. It does not close the untested rollover/adversarial cases listed above.

#### P56-09 — Gemini V4 report reconciliation
The Gemini V4 report's “source diff not accessible” limitation is superseded by this independent authenticated GitHub retrieval. Its rollover, field-integrity, and missing-negative-test concerns remain valid test gaps. Its Admin clear/reset bypass concern is not supported by the actual client code: `clearSharedChat()` deletes message documents only and leaves the state document intact. Its workflow/lockfile caution is directionally correct; the PR workflow uses `npm install`, not `npm ci`, so the no-lockfile issue is not an immediate failure in this exact patch. The branch-filter mismatch remains a real porting regression for `security-hardening`.

**Updated recommendation:** Keep PR #56 open and unmerged. Treat its atomic pairing logic as a viable candidate because it matches the app's two-document `runTransaction()`; add rollover/occupied-slot overwrite and adversarial field tests, add an Admin message-clear test, preserve the target branch's CI filter, then rerun CI on the reconciled target branch. No production or Firebase change is authorized.

#### P56-10 — Chat display-name impersonation remains possible
**Status: SECURITY GAP IN THE PROPOSED RULES (also present in the baseline rule shape).**

The PR validates `senderUid == request.auth.uid` and constrains `senderName` to a non-empty string of at most 254 characters, but it does not bind `senderName` to a trusted identity claim or profile. Since the UI renders `senderName` as the visible author label, an approved user can submit another person's display name while retaining their own UID. Add a test demonstrating this behavior and decide on a safe identity source (for example, a trusted profile document or a verified token claim supported by the actual Firebase provider). Do not guess that every provider supplies the same token field. Until the trusted source is selected and tested, label this as an unresolved identity-spoofing risk rather than claiming sender identity is fully protected.

#### P56-11 — Admin verified-email claim is not enforced by Firestore Rules
**Status: EXISTING AUTHORIZATION MODEL; NOT A PR #56 CHANGE.**

The inspected `isAdmin()` predicate checks the configured Admin UID only; it does not check `request.auth.token.email_verified` or an exact email claim. The PR's Admin test uses the default verified test token, so it does not prove behavior for the same UID with an unverified email claim. Gemini V4's statement that Firestore Rules require both Admin UID and verified email is therefore inaccurate. Keep the existing UID-based Rules model unchanged for this review (the Admin UID is a protected project setting); if an email-verification requirement is desired, treat it as a separate, explicitly approved Rules change with positive and negative tests.

## Additional source review — DOM injection and browser storage (2026-12-16)

### DOM injection sinks
A source-wide scan of the current `index.html` found 25 `innerHTML` assignments, no `insertAdjacentHTML`, no `document.write`, no `eval(`, and no `new Function`.

The inspected database/community/Admin card templates escape Firestore-derived text with the local `escapeHTML()` helper before interpolation. The private-record list uses `textContent` for record title/content. The Samadhan Sandesh display uses `textContent`. The dynamic teacher task-field template is built from a hard-coded in-file configuration object, not remote Firestore content. The lesson-plan preview escapes user-entered values before placing them in its generated HTML.

**Result: No confirmed stored/reflected DOM-XSS path identified in the inspected sinks.** This is a manual source review, not a browser-based penetration test. Keep the escape-before-interpolation rule; prefer DOM node creation plus `textContent` for future user-controlled values. Add tests if the application later accepts rich HTML or remote templates.

### Browser storage
The inspected `localStorage` writes store:
- the selected attendance master Drive file's ID/name/MIME type;
- app favourites;
- Smart Login preference email/phone/site-ID values after an explicit user choice;
- the Smart Login consent decision;
- screen-protection preference.

The source explicitly states that passwords are not stored. No Firebase ID token, OAuth access token, refresh token, service-account key, or password write was found in the inspected `localStorage.setItem` matches. Treat Smart Login contact details and Drive file metadata as personal/device-local information: do not export them into public backups or logs, and clear them on shared/public devices when appropriate.

**Evidence boundary:** This was a source-string review of current `index.html`, not a runtime browser-storage inspection. No user browser data was accessed or modified.

### CI reproducibility — missing committed dependency lockfile
**Status: ACTION REQUIRED BEFORE CALLING THE CI DEPENDENCIES LOCKED.**

The audited branch tree has no `package-lock.json`. The workflow step is named “Install locked test dependencies” but runs `npm install --no-audit --no-fund`. Exact direct dependency versions in `package.json` reduce direct-version drift, but without a committed lockfile the full transitive dependency graph is not reproducibly pinned across runs.

**Required change:** Generate and review a `package-lock.json` from the approved `package.json`, commit it on `security-hardening`, and change the CI install step to `npm ci --no-audit --no-fund`. Verify the lockfile is consistent and the complete Firestore emulator suite plus `npm audit --audit-level=high` passes. Do not run `npm audit fix` or change package versions automatically. This is a branch-only reproducibility improvement; no production dependency installation is involved.



## Auth transition and Admin handler follow-up — 2026-12-16

**Source rechecked:** `index.html` blob SHA `64a3f52d87f7dfd71e2d15c1a49ec4b1000ec531`. Read-only source review; no application code changed.

### Correction to F-03 — chat cleanup is already called
The earlier statement that the auth callback does not explicitly clean up chat was incomplete. `hideAllPanels()` calls `stopChatListener()` (around line 1667), and the auth-state callback calls `hideAllPanels()` at its beginning (around line 2532). Therefore chat listener cleanup is already reached for sign-out and account transitions. Do not add a duplicate call solely to address F-03. The function resets `chatUnsubscribe` and `chatIsOpen`; chat cache is not cleared.

### F-07 — stale asynchronous auth callbacks can race
**Status: CONFIRMED by source structure; runtime reproduction NOT RUN.**

The auth observer callback is asynchronous and performs awaited work before completing:
- Admin branch: read/create the Admin's own `databaseAccess` record, refresh database access, possibly load Drive connection, load announcements, load Admin announcements, create the Admin access-request snapshot listener, and load Community admin/shared content.
- Non-admin branch: read/create the access request, check website access, load announcements/community content for approved users, refresh database access, and possibly load Drive connection.
- The catch branch can also update request UI after an awaited failure.

There is no visible monotonically increasing auth-transition generation or current-user guard after these awaits. A prior callback can therefore continue after a later auth event has hidden panels or switched accounts. This is a race risk, not proof of an observed exploit.

**Minimal remediation direction:** introduce a generation counter captured at callback entry and a small predicate that confirms both the captured generation and current auth UID still match. Re-check after each await and before any subsequent DOM mutation, access-request write, listener subscription, or user-scoped Drive/database operation. Do not add duplicate chat cleanup. Preserve the current approval request schema and normal Admin/teacher flows. Exact unified diff and regression tests are still required before integration.

### F-08 — Admin client-side privilege checks are distributed
The source contains UID-only Admin checks in the auth callback and in separate Admin actions, including `setDatabasePermission`, `loadCommunityAdmin`, `toggleCommunitySharing`, `moderateCommunityFile`, `removeCommunityFile`, `clearSharedChat`, `publishAnnouncementBtn`, and `changeRequestStatus`. Admin request cards also attach action handlers which call these functions. A shared client predicate requiring Admin UID, exact normalized email, and `emailVerified === true` must be applied consistently to every Admin-only entry point if adopted. Do not apply it to teacher-facing `communityShareForm` or `refreshCommunityBtn`. This is defense-in-depth only; Firestore Rules remain the authorization boundary and are not changed by this audit.

### F-09 — Admin request list rendering (separate render-generation guard implemented)

`loadAdminRequests()` previously awaited one database-permission read per visible request while incrementally constructing the list. Repeated filter clicks, refreshes or live snapshot callbacks could allow an older same-session invocation to append stale results after a newer invocation.

Remediation on `security-hardening`:
- Commit `76d77531aa77435bfbbd50e153a403bdeb35ce39` adds a dedicated `adminRequestRenderEpoch` so a newer Admin request-list render invalidates older in-flight renders independently of the Firebase auth-transition epoch.
- Commit `2f69d60c8e919d54e4b588af236be8b9b2c74987` corrects the render guard so it checks session validity before incrementing the generation.
- Commit `64cfb6cb2546004efe5204ba9dafd3878687ba80` prevents a stale callback from another auth generation from incrementing the render generation and cancelling the current Admin's list.
- Commit `31354a28aebc8e068910bb3e2e141239cbb06175` binds the generated Website/Database permission toggle and Remove/Revoked handlers to the render's captured session, checking again between the two actions in the combined revoke flow.
- The Admin status-change action captures the initiating Admin UID/epoch, suppresses stale post-await UI/error handling, and reloads the list with that same captured session.

**Verification:** Run `#170` succeeded: 6 inline JS blocks parsed, service-worker syntax and 2 cache-isolation tests passed, dependency installation and high-severity audit step passed, and 29 Firestore Rules Emulator tests passed. Run `#174` also succeeded against commit `31354a28aebc8e068910bb3e2e141239cbb06175`, including the Admin control-handler guards and lockfile artifact step. Run #174 URL: https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub/actions/runs/49640297994. These CI runs do not execute a DOM/browser interleaving test; rapid filter/snapshot race reproduction remains NOT RUN.

### Verified boundaries
No source application code, package manifest, workflow, Firestore Rules, Firebase settings, OAuth configuration, hosting, main branch, backup branch, PR #56, or production deployment was changed in this follow-up.


### F-10 — User-scoped Drive and database helpers need account-transition guards
**Status: CONFIRMED source-level race exposure; runtime reproduction NOT RUN.**

Additional exact-source review found:
- `refreshOwnDatabaseAccess()` captures `auth.currentUser.uid`, awaits parallel Firestore reads, and then updates shared dashboard DOM and may call `loadPermanentRecords()` without confirming that the same user is still current.
- `createOrReuseSamadhanDriveFolder()` captures a UID and connection reference, awaits multiple Firestore operations, then opens a Google OAuth token flow. Its async token callback can continue through Drive fetches, Firestore writes, and DOM updates after the initiating account has changed. The Firestore writes are scoped to the captured UID, but shared UI/token state can become stale.
- The Drive disconnect handler creates `connectionRef` from `auth.currentUser.uid`, awaits `getDoc(connectionRef)`, then uses `auth.currentUser.uid` again in the subsequent `setDoc`. If the account changes during that await, the old user's document can be written with the new user's `ownerUid` value. This is a concrete cross-account consistency risk from source structure; exploitability depends on timing and Rules, and runtime reproduction is NOT RUN.

**Required remediation:** capture the initiating user and UID once per operation; after every asynchronous boundary, abort UI changes and follow-up work if `auth.currentUser?.uid` no longer matches. In the disconnect handler, always use the captured UID consistently for both the document reference and `ownerUid`. Ensure an old operation cannot overwrite shared `driveAccessToken`, Drive button state, or status text belonging to a newer account. Do not revoke or delete another user's Drive data. Add deterministic account-switch tests/mocks before integration.

### F-11 — Announcement rotation timer is not cleared by auth panel reset
**Status: CONFIRMED source-level lifecycle gap; impact low; runtime reproduction NOT RUN.**

`loadSamadhanAnnouncements()` creates `samadhanAnnouncementTimer` when multiple announcements exist. `hideAllPanels()` resets the visible panels and chat but does not clear this timer. A timer started for a previous session can continue updating the announcement display after sign-out or account switching, and repeated reloads depend on the next successful announcement load to replace the previous timer.

**Required remediation:** clear the timer at the start of a new auth transition or when unloading announcement display, then only start a new timer for the current transition. Keep the announcement display and rotation behavior unchanged for an authenticated user. Include a fake-timer or equivalent deterministic regression test. Do not introduce dependencies.

### Follow-up priority
1. Auth transition generation guard across the auth observer.
2. Account-bound guards for Drive connect/disconnect and database refresh helpers.
3. Independent request-list render generation guard for `loadAdminRequests()`.
4. Announcement timer cleanup on auth transition.
5. Full Admin client-side predicate coverage only after exact call-site inventory and review.

All findings above are read-only source observations. No application code, Firebase Rules/configuration, workflow, packages, production, main, backup, or PR #56 were modified.


### Gemini V7 review — NOT APPROVED FOR IMPLEMENTATION
**Status: REJECTED AS AN INTEGRATION PATCH; useful race-analysis concepts retained.**

The report correctly identifies that every `await` in the actual auth observer can permit a stale callback to resume, and correctly notes that `hideAllPanels()` already invokes `stopChatListener()` and the Admin request listener is already unsubscribed at transition start.

However, its proposed “drop-in” implementation is not based on the actual current source and must not be applied:
- It invents a `users/{uid}` read, `websiteAccess` field, `renderAdminRequests()`, `showPendingApprovalUi()`, and a new `loadCommunitySharing()` auth flow. None of these appear in the actual auth observer in the stated form.
- It removes existing Admin initialization steps and their ordering: own `databaseAccess` creation, `refreshOwnDatabaseAccess()`, `loadDriveConnection()`, announcements, Admin announcements, the live access-request snapshot, `loadCommunityAdmin()`, and teacher-facing community loading.
- It changes the actual non-Admin flow by replacing `checkUserAccess(user)` with invented profile logic, and omits the existing database refresh / Drive connection path.
- It proposes a strict UID+email+emailVerified predicate across all Admin handlers without evidence that this identity policy has been approved or verified against the actual Google sign-in account. This is a separate policy/UX change, not necessary to fix stale async callbacks. Do not apply it in this remediation.
- Its proposed DOM cleanup clears request/announcement/community lists without matching the actual component lifecycle; this risks breaking current rendering.
- The report does not provide an exact unified diff and did not execute tests.

**Verified source baseline:** `index.html` blob SHA `64a3f52d87f7dfd71e2d15c1a49ec4b1000ec531`; actual observer begins at line 2525. The real awaited operations and branch ordering are documented in the current source, not Gemini's reconstructed example.

**Integration decision:** retain only the recommendation to add a monotonically increasing auth-transition epoch and post-await guards. Rework against the exact existing callback, preserving every current branch, UI mutation, approval flow, Drive flow, announcements, listeners, and error handling. Do not change Admin identity policy or add/remove handlers in the same patch. All tests remain NOT RUN until a real runtime executes them.


### F-12 — Nested async helpers and Drive connection lifecycle (account guards implemented; runtime tests outstanding)

The auth-transition epoch remediation is now present in the current feature-branch source. The auth observer increments the epoch on every Firebase auth transition, invalidates active Drive and Attendance operations, clears in-memory roster/token state, closes an open Attendance Picker, and resets account-specific controls. Nested async loaders/actions capture the initiating UID/epoch and suppress stale post-await UI mutations.

Drive lifecycle source review:
- `createOrReuseSamadhanDriveFolder()` captures the Firebase UID, auth epoch and Drive-operation generation at entry. Firestore reads, OAuth callbacks, Drive fetch/JSON awaits, Firestore writes, and subfolder creation are followed by stale-operation checks. Firestore writes use the captured UID in `driveConnections/{uid}`; no later `auth.currentUser.uid` substitution is used.
- `ensureSamadhanSubfolders()` receives the captured UID/epoch/operation and checks it before and after Drive requests. A stale operation does not continue creating further subfolders.
- The Disconnect handler captures UID/epoch, reads and writes only `driveConnections/{capturedUid}`, checks staleness after each await, then invalidates Attendance operations and clears the token state. It does not delete the Drive folder.
- `loadDriveConnection()` checks the captured auth epoch/UID after its Firestore read before changing buttons/status.
- The auth observer now best-effort revokes any already-issued in-memory Drive access token before clearing it. If Google Identity Services is unavailable or revocation fails, the UID/epoch guards still prevent stale app continuation. This is not a claim that an already-started external Drive HTTP request can be cancelled.

The remaining limitation is external side-effect timing: a Drive POST already accepted by Google before the account transition cannot be rolled back by client JavaScript. The implementation checks immediately after the response and does not write the result to the new user's Firestore path. No automatic folder deletion/compensation is attempted.

**Verification:** Current source inspection and CI JavaScript syntax validation only. Real OAuth account switching, folder creation, reconnect, disconnect and multi-account Drive ownership tests are NOT RUN.

### F-13 — Admin client-handler inventory and Rules authority cross-check
A fresh literal `ADMIN_UID` occurrence inventory in the current `index.html` confirms client-side Admin checks are distributed across community moderation, chat deletion/clear, database permission changes, announcement publishing, request status changes, and the auth observer. Several UI entry points/loaders do not independently check Admin at function entry (for example `loadAdminRequests()`, `loadDatabasePermissions()`, announcement delete buttons, request filter/refresh handlers). They are currently rendered under Admin UI and the Firestore Rules remain the actual authorization boundary. Any later UX hardening should consistently fail closed, but must not be described as a backend security fix.

Cross-check of the current `firestore.rules` confirms:
- `accessRequests` list/update are Admin-only; user get is UID-scoped; create requires verified token email matching the signed-in email and pending-only fields.
- `databaseAccess` list/create/update are Admin-only; individual get is Admin or the same UID.
- `userStorage/records` requires the user's own enabled database permission and website approval (Admin bypasses website approval but still requires own enabled DB permission).
- `driveConnections` reads/writes are scoped to own UID plus database access.
- Community moderation/settings are Admin-only; owner removal is separately allowed to the approved owner.
- Announcement create/delete are Admin-only.
- Chat message deletion is Admin-only; chat state deletion is denied.

No Firestore Rules change is recommended from this cross-check. Client-side Admin predicate consistency is defense-in-depth only. The previously recorded chat `senderName` trust gap remains: Rules bind `senderUid` to auth UID but only validate `senderName` as a non-empty bounded string, so an approved user can choose another display label. Do not expand this into an identity-policy change without a separate approved design.

**Verification:** static source/rules inspection only; no emulator, browser, or adversarial test executed in this pass.


### F-14 — Attendance Drive roster operations (UID/epoch binding implemented; browser tests outstanding)

The current source now binds the Attendance workflow to the initiating Firebase UID, auth epoch and Attendance-operation generation:
- `openAttendanceDrivePicker()` captures UID/epoch, creates an operation generation, and checks it after the Drive connection read, token acquisition, Student Data folder query/JSON parsing, Picker library load, Picker visibility changes and every callback. A stale Picker callback closes the overlay and does not import the selected file.
- `getAttendanceDriveToken()` associates a cached token with the expected UID and auth epoch, and associates a pending token request with UID/epoch/operation. A late OAuth callback for a stale operation revokes the returned token and rejects instead of resolving it into the new session.
- Remembered file metadata is stored under `samadhanAttendanceMasterFile:{uid}`; there is no global unscoped remembered-file key in the current flow.
- IndexedDB roster records use Firebase UID as their key. Cache restore verifies the record UID and, when a remembered file exists, its file ID. Account transitions clear in-memory roster/preview state but do not delete another user's IndexedDB record.
- `loadRememberedAttendanceFile()` captures UID/epoch/operation and checks after cache read, Firestore connection read, token acquisition and import. A cached roster can be restored for the same UID without silently reusing another account's Drive file link.
- `importAttendanceStudentFile()` receives captured UID/epoch/operation, checks after script load, Drive download, response parsing and workbook parsing, and saves the local cache using the captured UID rather than a newly read `auth.currentUser.uid`. Its failure path restores the previous roster only if the initiating operation is still current.
- Picker callback localStorage writes use the captured UID and occur only after successful import; status/button changes are suppressed after a session transition.
- Disconnecting Drive increments the Attendance operation generation, closes Picker and clears/revokes the current token state without deleting the user's Drive folder or IndexedDB cache.

**Remaining validation:** Two real Firebase/Google accounts must be tested in a browser, including switching/signing out during token acquisition, Picker load, file download and workbook parsing. Confirm that the new account never sees the previous account's roster and that each UID's IndexedDB/localStorage entry remains isolated. These browser tests are NOT RUN. Emulator and syntax CI do not prove Google Picker or real Drive behavior.

### F-15 — Nested access-check helper mutates DOM before caller can guard (confirmed source review)
`checkUserAccess(user)` awaits `getDoc(accessRequests/{user.uid})` and then directly shows/hides `requestArea`, `approvedArea`, `appsPanel`, and `databaseAccessArea`, and writes request status UI. A guard only after `await checkUserAccess(user)` in the auth observer is too late: if the account changes during the internal read, the helper can render the previous user's approval state into the new session. The manual `requestBtn` handler has the same pattern: it captures `user`, awaits get/set, then mutates status and calls `checkUserAccess(user)` without confirming that the initiating UID is still current.

**Required separate remediation:** pass an expected UID/operation token into the helper and check it immediately after its Firestore read before any DOM mutation. Add the same check after each awaited operation in the manual request handler. Preserve the existing request document schema and Rules contract. This does not justify replacing the existing auth observer flow.

**Verification:** findings are based on static inspection of current `index.html` SHA `64a3f52d87f7dfd71e2d15c1a49ec4b1000ec531`; no browser race simulation or emulator tests executed.


### F-16 — Service-worker cache cleanup and fallback are origin-wide (confirmed source review)
Current `sw.js` uses cache name `mohit-cloud-hub-v81-authfix`. During activation it deletes every CacheStorage entry whose name is not exactly this cache name. CacheStorage is origin-scoped, not service-worker-scope-scoped; on a shared origin such as `primaryexamdepartment24-arch.github.io`, this can delete caches belonging to other project sites/apps on the same origin. The fetch fallback uses global `caches.match(event.request)`, which can also match a same-URL entry from another cache rather than only this app's cache.

**Impact:** local offline caches for unrelated apps under the same origin can be removed or incorrectly used as fallback. This is a client-side availability/isolation concern, not a server-side data disclosure finding.

**Recommended isolated fix (separate patch):** delete only old cache names with this app's explicit prefix (for example `mohit-cloud-hub-`) and use `caches.open(CACHE_NAME).then(cache => cache.match(event.request))` for fallback. Before changing, inventory any historical app cache prefixes and test upgrade/offline behavior on a staging origin. Preserve the current network-first behavior and static asset list. Do not clear all origin caches.

**Verification:** static inspection only; no multi-app origin or offline upgrade test executed.


### F-17 — Auth transition epoch guards implemented on security-hardening (code change; runtime verification pending)
Two commits on `security-hardening` implement the first isolated auth/session remediation:
- Commit `f30148062260e64d75208b16146cc1f28483bbb4`: adds `authTransitionEpoch` and `isStaleAuthTransition(epoch, expectedUid)`; captures an epoch/UID at each auth observer callback; guards post-await paths in Admin and non-Admin auth flows; guards snapshot success/error callbacks; passes the captured UID/epoch into Drive, database, announcement, community and Admin request loaders.
- Commit `dc1808402813f8b14f8e60255f047016c72337f6`: adds stale-session checks to the manual access-request handler and binds permanent-record edit/delete operations to the UID/epoch that rendered the record list.
- `checkUserAccess` now checks staleness immediately after its Firestore read, before it mutates approval UI. `refreshOwnDatabaseAccess`, `loadPermanentRecords`, `loadDriveConnection`, `loadCommunitySharing`, `loadCommunityAdmin`, `loadSamadhanAnnouncements`, `loadAdminAnnouncements`, and `loadAdminRequests` guard their post-await DOM writes and stale error paths. `loadAdminRequests` additionally uses the separate render-generation guard documented under F-09. The announcement rotation interval is cleared at each auth transition and checks its captured epoch before rendering.
- The original auth branch order, access request document schema, Admin UID policy, Firestore Rules, Google sign-in flow, and existing `hideAllPanels()` / `stopChatListener()` cleanup were preserved. No new collection, field, permission rule, or approval flow was introduced.

**Limitations / remaining work:** this patch does not yet guard every nested operation identified in F-12/F-14. In particular, Drive connect/create/disconnect operations and the Samagam Attendance Picker/token/import/cache lifecycle remain separate priorities. Firestore writes already started before an account transition cannot be cancelled by a client-side epoch guard; the patch prevents stale continuation and UI mutation, while Firestore Rules remain the authorization boundary.

**Verification status:** static source review and GitHub commit diffs only. Browser race simulations (EPOCH-01 through EPOCH-05), two-account tests, attendance tests, and app-level runtime tests are NOT RUN. GitHub Actions run #119 completed successfully: dependency install, high/critical advisory audit, and Firestore Rules Emulator tests passed for the auth patch source. A new run #123 also completed the added inline JavaScript syntax-validation step successfully; at the time of this note, its dependency-install / remaining test steps were still in progress. The browser race simulations (EPOCH-01 through EPOCH-05) remain NOT RUN. The Rules Emulator test is not a browser test.

### F-18 — Drive connect/create/disconnect account binding implemented (runtime verification pending)
Commits `112e2a5de98f48346dfd25fb53b75e533229aeda`, `e4a0197b1a5656cf87a15fc3ccdfe06bb865bb9f`, and `8855cf2a545af83faf7a1623b8b2eff6f274239b` on `security-hardening` implement:
- A Drive-operation epoch layered over the Auth Epoch. A new auth transition or a competing disconnect invalidates any older connect operation.
- Immutable Firebase UID / Auth Epoch capture for website approval, database permission, saved Drive connection reads, Firestore writes, and disconnect. The disconnect write now uses the captured UID for both the document path and `ownerUid`; it no longer re-reads `auth.currentUser.uid` after an await.
- Stale OAuth callbacks are ignored; a late token returned to an obsolete operation is revoked instead of being installed into the shared in-memory token variable.
- Folder verification, folder creation, subfolder listing/creation, and their JSON response awaits are guarded before continuing. The connect operation now remains pending until the OAuth callback finishes, and stale click-handler catch/finally blocks cannot overwrite a newer user's UI.
- Auth transition clears the in-memory Drive token/attendance expiry and resets visible Drive controls so a previous user's folder URL or connection button state is not carried into the next account.
- No Drive folder/file is deleted, moved, or renamed. No Firestore Rules, collections, document schema, OAuth client configuration, or Firebase settings changed.

**Important residual limitation:** a Google Drive API POST already dispatched before an account transition cannot be retroactively cancelled; it may finish creating a folder/subfolder in the Google account that authorized that request. After the transition, the old operation cannot continue to later requests, write the new user's Firestore record, or mutate the new user's UI. Firestore writes already sent remain bound to the captured old UID and are still subject to the existing Rules. The Attendance Picker/token/import/cache workflow is not covered by F-18 and remains the next separate patch.

**Verification:** GitHub Actions run #127 for commit `8855cf2` has completed the inline JavaScript syntax step successfully; dependency install and the remaining security/Rules steps were still in progress at the time of this note. Do not call CI fully green until the run completes. No browser two-account Drive race simulation, real Google OAuth callback test, or live Drive folder/subfolder test has been run.

### F-19 — Samagam Attendance account isolation implemented (runtime verification pending)
The following feature-branch commits implement account-bound Attendance Picker, token, import, cache and UI lifecycles:
- `a991c78bd7ea0f0ccf31117524256c5451aee25f`: scopes the Drive token cache to Firebase UID + Auth Epoch; deduplicates a pending token request for the same session/operation; ignores and revokes a token returned after a stale session; clears in-memory token and roster state on auth transition.
- `38fed6cef2c859c9da03d89f8f477308c2191bf6`: captures UID/Auth Epoch/Attendance operation epoch for Picker setup and callback; guards Drive connection read, Student Data folder lookup, Picker library load, file import and callback UI; saves the selected file pointer under `samadhanAttendanceMasterFile:<uid>`.
- `9213d45648f1d3afcf86fe2d43625a50b43aaac0`: guards import parsing/download/cache awaits; uses captured UID for IndexedDB writes; stale imports do not restore an old session's roster into a new session.
- `53c022e591c2a51067470941208a3ed69c0affc1`, `ccd8fd0ccac74f71c293947c6832fd1c1bc1467d`, and `05f788ed75e4cf3e54df48dab34469fd9285ea5f`: scope remembered-file reads and async event handlers; bind pending OAuth responses to the Attendance operation epoch; retain last-known-good UID-keyed IndexedDB cache behavior.
- `21d112f8742757e2d95335b6e0028e85c54ada22`: Drive disconnect invalidates active Attendance operations, closes the Picker, revokes the in-memory token and clears its UID/epoch/expiry binding.
- `6ea70ac1da276ef77c7feca47ef430b2422e8a0e`: Picker and remote remembered-file refresh now require the current user's `driveConnections/{uid}` record to have `connected: true`; local UID-keyed cache can still be used without a remote Drive connection.
- `f29d5909f4dc1968b4ff07f03e16a14f7bb07d58` and `e468fd67357b45bbed60146463fb8a7c324d11d8`: Picker cleanup is resilient during auth transitions and Attendance state is initialized before the Auth observer can reset it.
- `f4296ad147ecd18af822d56e0a0a3a7b72044188`: when a saved folder exists but Drive is disconnected, the Drive panel now offers an explicit Reconnect action instead of a stale Open-folder action. The existing folder remains untouched.

**Data-preservation / compatibility decisions:**
- IndexedDB roster records remain keyed by Firebase UID. No cache is deleted, cleared from IndexedDB, or moved between UIDs.
- The old unscoped `samadhanAttendanceMasterFile` localStorage pointer is intentionally not auto-adopted because its owner cannot be proven. It is left untouched, not deleted. If a user has no UID-scoped pointer and no UID-keyed cache, they must choose their Student Data Excel once using Change File. A matching UID-keyed last-known-good cache can load without the old pointer.
- The selected-file pointer is now stored per UID. One user's remembered file ID is not used by another account.
- In-memory student names/preview are cleared at every auth transition; late import callbacks cannot restore prior-session student names. Account-specific IndexedDB data is retained.
- No student source file, Drive folder, or IndexedDB cache is deleted. No Firebase Rules/schema, OAuth client, Google Picker key, Firebase settings, or production hosting configuration was changed.

**Verification status:** GitHub Actions runs `#129` through `#141` completed successfully, each including inline JavaScript syntax validation, dependency installation, `npm audit --audit-level=high`, and Firestore Rules Emulator tests. Browser tests for two simultaneous accounts, delayed OAuth callbacks, Picker cancellation after sign-out, file-import account switching, and separate IndexedDB caches are NOT RUN. The Emulator suite does not simulate Google OAuth, Picker, Drive, IndexedDB, or browser account switching.

### F-20 — Service-worker cache isolation implemented (real browser/offline verification pending)
Commits `11ac09ba263f5e8e1978a2e533ce09675fea2438`, `e9c0f19df74cf12255099fda26beeb9a657e54f2`, `b4daaa3ecade3f2b996c299d2ded1a3dcdcd9a11`, `e12948cf38d944cbd34d3a1f7faca997e7327a53`, and `7e45c95498efa6d4f8804d615458ab5b90dc7d2f` implement:
- Activation deletes only stale cache names beginning with `mohit-cloud-hub-`; it no longer deletes unrelated CacheStorage entries belonging to other projects on the same origin.
- Offline fetch fallback opens the app's exact cache and calls `cache.match(event.request)`; it no longer uses origin-wide `caches.match(event.request)`.
- Cache version is bumped from `mohit-cloud-hub-v81-authfix` to `mohit-cloud-hub-v82-cache-scope`, so the new isolated cache is populated and the old app cache is eligible for cleanup.
- Added `tests/service-worker.test.js` using Node's test runner and a mocked service-worker environment. It verifies that activation deletes only old KVS Samadhan cache names and that offline fallback reads only the current app cache.
- CI now runs `node --check sw.js` and `node --test tests/service-worker.test.js` before dependency installation and the existing Firestore Emulator suite.

**Verification:** Run `#147` failed because the test fixture still expected the old `v81` cache name after the worker had been bumped to `v82`; this was a test expectation mismatch, not a service-worker syntax failure. The expectation was corrected in commit `f6df734f3cbe00b382d952c10411b78fd75725d3`. Run `#148` then completed successfully against the final `v82` cache name: service-worker syntax, both cache-isolation regression tests, dependency installation, high/critical advisory audit, and Firestore Rules Emulator tests all passed. Actual multi-project same-origin browser testing, offline upgrade testing, and verification that another app's cache survives a live service-worker activation are NOT RUN. No live site or production service worker was changed; this is only the `security-hardening` branch.

### F-21 — Shared Chat sender identity spoofing (UID-only identity implemented; CI rerun pending)
Source finding: the chat composer wrote `user.displayName` into `publicChatMessages.senderName`, while Firestore Rules only validated that the supplied value was a non-empty string of bounded length. A user could therefore submit another person's visible name. This is an identity-integrity issue; it does not by itself grant additional Firestore access.

**Security design correction:** An intermediate patch bound the value to `request.auth.token.name`, but Firebase Auth profile display names can be user-updated; a token name is not a durable, admin-verified identity assertion. That approach was superseded and must not be treated as the final fix.

Final feature-branch remediation:
- Commit `d749d00c2d6395afa5ba5c470ebae4a9a121b24e` removes `senderName` from the allowed Firestore message fields. Chat message identity is now the immutable authenticated `senderUid` only.
- Commit `9602b19615faaca4e34b4324d852c73dbf98e51d` adds emulator tests proving a client-supplied `senderName` field is rejected and a transaction with the authenticated UID and no public name field is accepted.
- Commit `5bb3f6ea3ab213db825e5563924781824f6e4ee4` changes the UI to show a stable pseudonym derived from the sender UID suffix (`Teacher · XXXXXX`). It does not expose email or accept a client-supplied name.
- The earlier `request.auth.token.name` condition in commit `e28ff434166fbeec2c22cbe928c84f362dea42a3` and its test in `f7f70c3b1586c0b4e82518e58cf3dbd02e51b7b3` are superseded by this UID-only design.
- Run `#151` (intermediate Rules-only patch) passed. Run `#152` failed because the test incorrectly expected a read of a non-existent chat-state document to be denied; Firestore permits the read and returns `exists() == false`. The test assertion was corrected in `126ee0a49e91c243bee1efda725983de9b8ee2a3`. Run `#153` tests that intermediate design and is not final verification. Run `#158` completed successfully against the UID-only implementation, including JavaScript syntax, service-worker checks, dependency audit and Firestore Emulator tests.

**User-visible trade-off:** Shared Chat no longer displays staff names. It displays a consistent UID-derived pseudonym instead. This is intentional until an admin-managed, verified public profile mechanism exists. No email or other personal identifier is exposed by the new display label.

**PR #56 independent test-gap review:** its current tests cover first paired send, missing state/message pairing, ordinary next send and basic access, but still do not cover 99→00 rollover, overwriting an occupied slot, concurrent transactions/retry behavior, invalid/tampered sender identity, or the app's Admin clear behavior. PR #56 remains open and unmerged; do not port or merge it blindly. Its branch workflow filter also does not match the literal branch name `security-hardening`.

### F-22 — Shared Chat transaction atomicity, rollover and concurrency (implemented; emulator verified)
Commits on `security-hardening`:
- `f85f8958957e407bc3fa83c7e115764828586bf0`: requires the initial chat state document and `slot_00` message to be created atomically. Every subsequent state sequence advance must include the exact matching message in the same transaction. Message-only writes and state-only advances are rejected. The Rules use `existsAfter` / `getAfter` and validate the sender UID, slot, sequence, text and server timestamp. The UID-only sender schema from F-21 is retained.
- `0ecc3a719ea5a6e506426aab06c3e540c81369fe`: adds emulator regression coverage for initial paired create, state-only rejection, message-only rejection, valid paired send, slot_99→slot_00 rollover, occupied-slot overwrite, concurrent sends, mismatched sender UID, and Admin message clear while preserving the state document.
- `9fd3e0e04edd15122858dc3691c44affe284e39e`: adds bounded client retry (maximum 3 attempts) when a concurrent send collides with a stale sequence and Firestore Rules return `permission-denied`. Each retry performs a fresh transaction/read; Rules are not weakened.
- `c3932101b23d9caeccecebd5996093d8eddecc24`: aligns the concurrency regression helper with the bounded retry behavior.

**Verification:** Run `#160` initially failed only on the concurrent-send test because the client made one attempt and the stale sequence was denied. The bounded retry was then added. Run `#162` completed successfully: 29 Firestore Rules tests passed, including all new chat identity, atomicity, rollover, overwrite, concurrency and Admin-clear tests. Inline application JavaScript syntax, service-worker syntax + cache isolation tests, dependency installation and `npm audit --audit-level=high` also passed. Run `#162`: https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub/actions/runs/49637704486

**Remaining validation:** Browser-based simultaneous sends by two real Google accounts, actual UI display of UID-derived pseudonyms, live shared-chat clear, and offline multi-app service-worker tests are NOT RUN. The Firestore Emulator verifies Rules behavior but is not a substitute for live browser testing.

**PR #56 disposition:** The branch now has an independently implemented and more extensively tested version of the atomic chat protections. PR #56 itself remains open and unmerged; its workflow, Rules and tests have not been merged or changed. Do not merge it blindly because it still lacks the added rollover/concurrency/Admin-clear coverage and has a branch-filter mismatch.

## Consolidated remediation queue — current audit snapshot
This is an ordered work queue, not an assertion that every fix has been applied.

| Priority | Finding | Scope | Required gate |
|---|---|---|---|
| P0 | F-07 / F-12 / F-15 | Auth epoch, nested loader guards, Drive UID binding and best-effort token revocation implemented | Browser two-account, sign-out and real Drive lifecycle tests; app JS syntax validation |
| P0 | F-12 / F-18 | Drive connect/create/disconnect operation guards and stale-token cleanup implemented; in-flight Google POST limitation documented | Browser account-switch and real OAuth/Drive tests; no Drive folder deletion |
| P1 | F-14 / F-19 | Attendance Picker/token/import/cache account binding implemented; no cross-account cache deletion | Two-account tests; preserve each UID's IndexedDB/localStorage data |
| P1 | F-09 / F-12 | Admin request list has a separate render-generation guard; dead-code database permission helper still needs call-site review | Browser rapid-filter/snapshot and Admin sign-out/switch tests; Rules remain authority |
| P1 | F-16 / F-20 | Service-worker cache cleanup/fallback isolated and Node regression tests added | Multi-project same-origin browser/offline upgrade test |
| P1 | F-21 / F-22 | Shared Chat now uses UID-only sender identity and atomic state/message transactions with bounded collision retry | Real two-account browser send/clear tests; admin-managed public display-name design remains future work |
| P2 | CI | No committed package-lock; workflow uses npm install despite a misleading “locked dependencies” step label | Generate/review lockfile, switch to npm ci, prove clean CI |
| P2 | Browser validation | Emulator/Node CI does not exercise real Google Auth, Drive Picker, multi-account UI or offline multi-app behavior | Complete the manual browser test matrix before merge/deploy |
| P3 | F-08 / F-13 | Consistent Admin-only client handler UX guards | Full call-site map; do not confuse with Rules enforcement |

### Current verified boundary
- Feature branch: `security-hardening`; the latest compare before this audit-only update showed 77 commits ahead and 0 behind. Main commit remains `aa36811a8ff2d4b5d5aa35f8146d4d41afb3799d`. No merge or deployment performed.
- Latest verified application-code change: commit `31354a28aebc8e068910bb3e2e141239cbb06175` binds Admin permission controls to the rendered session. Current `index.html` blob SHA: `dbf8cf5d1e202be624f50fb9deb9859f0ad5a26d`. The earlier token-revocation change is commit `7a252a2a7754ca44de4f9e0c60d138d97f9472b0`.
- Other current feature-branch blob SHAs: `firestore.rules` `4f04981768c84729dfe69070e33f729439fb9dc7`; `sw.js` `613307bbb6fe9402ba6f7fd8c4ad3303a6725828`; `tests/firestore.rules.test.js` `015408125b15e45f724ff8860eb724998c22736e`; workflow `.github/workflows/firestore-rules-tests.yml` `72b52bbb02f2e968d1bd2af314d215b650cda102` (temporary lockfile-candidate artifact step added; repository lockfile is not yet committed).
- CI Run `#170` for Admin request render-generation commit `64cfb6cb2546004efe5204ba9dafd3878687ba80` completed successfully. It validated all 6 inline JS blocks, service-worker syntax and 2 cache-isolation tests, dependency installation, `npm audit --audit-level=high`, and all 29 Firestore Rules Emulator tests. Run URL: https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub/actions/runs/49639642484. The audit step passing means no high/critical advisory blocked CI; the dependency tree still reports 15 moderate advisories in the earlier detailed log and is not vulnerability-free.
- CI Run `#164` for the token-revocation change also completed successfully; URL: https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub/actions/runs/49638841491.
- Run `#173` generated the `package-lock-candidate` artifact (`16928180346`, expires 2026-12-18). The candidate is npm lockfile v3, 745 package entries, 357,430 bytes, SHA-256 `6605f46f1824bc88867bcda78b58f4956780f6dfe6d0e1fb2f1da470c70a946d`; its root direct dependency versions match `package.json`, and the `tar` override resolves to `8.1.8`. It has been inspected locally but is NOT committed to the repository. CI still uses `npm install`; switching to `npm ci` is pending a committed lockfile.
- The workflow currently triggers on pushes to the literal `security-hardening` branch and supports manual dispatch. The dependency step still runs `npm install`; its label must not be interpreted as a lockfile-backed `npm ci`.
- No Firestore Rules, Firebase settings, OAuth settings, hosting configuration, live site, `main`, backup branch or PR #56 were changed by the token-revocation patch. PR #56 remains open/unmerged.
- A staging-only manual test matrix is now committed at `SECURITY_HARDENING_MANUAL_BROWSER_TEST_MATRIX.md`; every case is marked NOT RUN and requires a separate Spark staging project/origin with synthetic accounts and student data.
- Browser validation remains NOT RUN: real Google Sign-In, two-account Drive ownership/switching, Picker, attendance import, Shared Chat UI, Admin UI, and offline multi-app service-worker upgrade. No production changes were made.
