# KVS Samadhan Staging — Admin Bootstrap

This procedure applies only to Firebase project `kvs-samadhan-staging`. It must never be used against Production.

## Safety gates

- Do not deploy these rules until the staging build and emulator checks pass and the owner explicitly approves the deployment.
- Use the dedicated Firebase CLI config in this repository. Do not use the default `firebase.json` for Staging Rules deployment.
- Never create the bootstrap document from browser/client code.
- Do not copy Production users, UID values, database records, Drive files, or credentials into Staging.

## Initial state

- Cloudflare build variable `KVS_STAGING_ADMIN_UID` is absent/empty.
- Firestore document `_staging_config/bootstrap` does not exist.
- Therefore no signed-in user has Admin privileges. A first-time Google user can only create their own verified pending access request.

## Controlled bootstrap

1. Sign in to the Staging app using the intended owner Google account.
2. In Firebase Console, open **Authentication → Users** for `kvs-samadhan-staging`.
3. Independently verify the account/email and copy its UID locally. Do not paste the UID into public chat or commit it.
4. In **Firestore Database → Data**, create collection `_staging_config` and document `bootstrap`.
5. Add field `adminUid` as a string containing the verified Staging Auth UID. Optional audit fields may include `createdAt` (timestamp) and `purpose` (string).
6. In Cloudflare Pages project `kvs-samadhan-staging`, set `KVS_STAGING_ADMIN_UID` to that exact Staging UID and run a Staging Preview build.
7. Verify that the app exposes Admin controls only for that account. The application still requires the Admin's own `databaseAccess/{uid}.enabled` record for private database access.

The Firestore Rules deny all client reads and writes to `_staging_config`; the document is intended to be provisioned by a trusted project administrator through the Firebase Console.

## Rules deployment command — NOT RUN

Only after explicit approval, deploy the Staging Rules with:

```sh
firebase deploy --only firestore:rules --config firebase.staging.json --project kvs-samadhan-staging
```

Never omit `--config firebase.staging.json` for this Staging Rules deployment. The default `firebase.json` continues to point to Production's `firestore.rules`.

## Recovery

If the wrong UID is entered, remove or correct `_staging_config/bootstrap` in the Staging Firebase Console and clear `KVS_STAGING_ADMIN_UID` in Cloudflare. Do not alter Production. Investigate before re-enabling Admin access.
