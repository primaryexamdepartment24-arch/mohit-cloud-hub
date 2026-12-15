# FINAL_BACKUP — MANUAL_PENDING

This file records items that could not be backed up or verified using the currently available GitHub repository connection. Complete these with the Firebase Console / Firebase CLI / Google Cloud tools, or with Gemini-assisted local steps. Never paste private keys, passwords, OAuth tokens, or student records into ChatGPT/Gemini chat.

## A. Firebase / Firestore database
- [ ] Export every Firestore collection and document, including all approved users' data, preserving document paths, IDs, timestamps, references, and ownership fields.
- [ ] Confirm the export includes accessRequests, databaseAccess, admin-controlled settings, Samadhan Sandesh, community-sharing metadata, chat/messages, and all other collections actually used by the live app.
- [ ] Record collection/document counts and export timestamp.
- [ ] Store the export encrypted in a private location; do not commit it to GitHub.
- [ ] Check whether the selected export method requires a Cloud Storage bucket or billing. Keep the project on Firebase Spark; do not enable Blaze without explicit owner approval.

## B. Firebase Authentication
- [ ] Securely record the current Authentication provider settings, authorized domains, OAuth client configuration references, and account recovery procedure.
- [ ] Export user account metadata only through an approved secure process, if supported and needed.
- [ ] Do not assume passwords, active sessions, refresh tokens, or existing login sessions can be restored. Plan for user reauthentication/account recovery.
- [ ] Never put private OAuth credentials, client secrets, password hashes, or tokens in the ordinary ZIP/repository.

## C. Firebase Storage and other cloud resources
- [ ] Confirm whether Firebase Storage is used by the app.
- [ ] If used, export all required objects and metadata, preserving paths and access rules.
- [ ] Record Firebase project settings, hosting configuration, Firestore indexes, security rules, and any other enabled Firebase services.
- [ ] Verify whether any Cloud Functions, scheduled jobs, extensions, or other resources exist; export source/configuration where applicable.

## D. Google Drive — each teacher's own account
- [ ] Each teacher must separately authorize their own Drive backup; one administrator cannot automatically export every teacher's private Drive.
- [ ] Back up required files from each user's KVS Samadhan folder (Student Data, Examination Records, Reports, Backup) with that user's consent.
- [ ] Preserve the separation between each user's Drive and do not copy OAuth tokens into the backup.
- [ ] Record Community Sharing permissions separately. Turning sharing OFF inside the app may not revoke an underlying Google Drive "Anyone with the link" permission; inspect and revoke Drive permissions where appropriate.

## E. Restore and verification
- [ ] Keep the GitHub source archive and sensitive data exports in separate storage locations.
- [ ] Generate SHA-256 checksums for every archive/export and store a manifest with sizes, counts, timestamps, project ID, source commit, and tool versions.
- [ ] Restore first into a separate test Firebase project or emulator, never directly over production.
- [ ] Test Google login, access requests, admin permissions, Firestore reads/writes, chat, Samadhan Sandesh, community sharing, Drive Picker, student roster, attendance helper, PWA installation/offline behavior, and all other active modules.
- [ ] Document exact restore commands, required permissions, environment variables, and rollback steps.
- [ ] Only mark the backup VERIFIED after a successful end-to-end restore test.

## F. Email copy
- [ ] Send a copy to the owner's chosen email using a connected mail service or manual download/attach.
- [ ] Confirm delivery in Sent/recipient inbox. No email has been sent by this backup operation.

## Current known project anchors
- Repository: https://github.com/primaryexamdepartment24-arch/mohit-cloud-hub
- Live app: https://primaryexamdepartment24-arch.github.io/mohit-cloud-hub/
- Firebase project: mohit-cloud-hub
- Main source commit: aa36811a8ff2d4b5d5aa35f8146d4d41afb3799d
- Admin UID reference (do not use as a secret): mOg50zvwuFSDOldEtBM8AtwNhdB3

## Protected changes — do not perform as part of backup
Authentication/login, access approval, Firestore Security Rules, admin UID, and database permissions require the owner's two explicit approvals under the project process. No production merge/deploy is authorized by this backup checklist.
