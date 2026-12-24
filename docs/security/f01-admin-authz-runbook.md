# F-01 — Removing email-based fallback admin authorization: migration runbook

Audit finding (Critical): the `isAdmin()` function in `firestore.rules`
granted platform-administrator privileges to a hard-coded, verified email
address (`mazeverif@gmail.com`). That authorization path:

- did not require any `admins/{uid}` record to exist,
- survived email-address changes, account recycling and mail-domain takeover,
- could not be attributed to or revoked per person, and
- exposed every user's private PII collection to that single address.

The replacement authorization is: **custom claim `admin == true` AND a
provisioned `admins/{uid}` document** (both must hold). Custom claims are
minted only by the Firebase Admin SDK (service account) via
`scripts/provision-admin-claims.ts`. Changing an email address can never
grant or preserve administrator privileges, because the replacement path
never consults `request.auth.token.email`.

> **Do not simply delete the email check first.**
> If the corresponding administrator record does not exist, deleting the
> fallback path locks everyone out of platform administration. The steps
> below are ordered to make lockout impossible. Do not skip or reorder them.

## Stages

| Branch | Changes | Merges when |
|---|---|---|
| `security/f01-stage1-admin-claims` | claims + record path live; legacy email retained for a short migration window; provisioning tooling, tests, this runbook | after Steps 1–4 below all pass |
| `security/f01-stage2-remove-legacy-email` | deletes the legacy email path from `isAdmin()` | only after stage 1 is deployed and verified (Steps 5–6) |

**No stage merges without the repository owner's explicit approval.**

## The safe sequence

### Step 1 — Verify the intended administrator's Firebase UID

- Firebase Console → Authentication → Users: locate every intended human
  administrator and record the **UID** (never infer a UID from an email guess).
- Cross-check `lastSignInTime` / `createdAt` on each account.
- If the only current administrator is the legacy address and its account does
  not correspond to a real, intended administrator: create and verify the real
  administrator account **before** anything else. Do not proceed with a
  half-provisioned admin directory.

### Step 2 — Confirm the admin record exists and is correctly provisioned

```bash
bun add -D firebase-admin
export GOOGLE_APPLICATION_CREDENTIALS=/path/to/prod-service-account.json

tsx scripts/provision-admin-claims.ts create-doc <UID> --by <operator-email>
tsx scripts/provision-admin-claims.ts provision <UID> --email <expected-account-email>
tsx scripts/provision-admin-claims.ts verify <UID>
```

- `create-doc` writes the `admins/{uid}` record server-side (client SDKs are
  blocked from writing `/admins/*` by the rules themselves).
- `provision` refuses to run when the UID does not resolve, when `admins/{uid}`
  is missing, or when `--email` does not match the account, and revokes
  refresh tokens so the new claim is picked up at the next sign-in.
- `verify` exits non-zero unless claim AND record are both present.
- Repeat for every administrator. Use `revoke` for offboarding.

### Step 3 — Test the replacement authorization rules (before deploying)

```bash
bun test
```

`firestore.rules.test.ts` now asserts the claims path and the `LEGACY-F01`
removal marker. Then run the behavioral matrix against the Firestore
emulator with these rules:

| Authentication state | Stage 1 expected | Stage 2 expected |
|---|---|---|
| claim + `admins/{uid}` record, verified identity | allow | allow |
| claim, but no `admins/{uid}` record | deny | deny |
| no claim, `admins/{uid}` record present | deny | deny |
| `mazeverif@gmail.com` (verified) — legacy | allow (window) | **deny** |
| claim + record but unverified email and phone provider | deny | deny |
| administrator changes their email address | privileges unchanged | privileges unchanged |

The last two rows are the point of the fix: no email value can grant or
preserve admin.

### Step 4 — Verify authorized and unauthorized access (staging)

- Deploy the same rules to the **staging** Firebase project and repeat the
  matrix with real signed-in users.
- Authorized: the provisioned admin can read a test user's
  `/users/{uid}/private/info` (the exact capability the audit flagged).
- Unauthorized: a regular user cannot read another user's private info; a
  throwaway account with the legacy email must be **denied after stage 2**
  (during stage 1 it is still allowed — that is the migration window).

### Step 5 — Deploy the replacement rules (stage 1)

```bash
firebase deploy --only firestore:rules
```

- Confirm `.firebaserc` targets production before running this.
- Immediately after deploy, confirm the claims-provisioned administrator can
  administer the platform (one full business day of normal admin operation is
  the runbook's soak criterion before stage 2).
- Keep the migration window short — days, not weeks. The PR merge commit and
  CI deploy log are the audit trail for this change.

### Step 6 — Remove the hard-coded email authorization path (stage 2)

- Merge `security/f01-stage2-remove-legacy-email` **only after** Steps 1–5
  are done and signed off in this runbook.
- Deploy again (`firebase deploy --only firestore:rules`).
- Re-verify on staging that the throwaway account with the legacy email is
  now denied, then confirm in production.
- Final check: `grep -c mazeverif firestore.rules` must print `0`.

### Step 7 — Review historical access and audit

1. **Authentication history** for the legacy address: Firebase Console →
   Authentication → the `mazeverif@gmail.com` user → `lastSignInTime`,
   `createdAt`, provider list; review the Google account's own security
   events if it is a Google-linked account.
2. **Cloud audit logs** (Cloud Logging → Logs Explorer). Firestore Data
   Access logs are often **not enabled by default** — record honestly whether
   you have historical coverage, and enable them from now on regardless:

   ```text
   resource.type="firestore.googleapis.com/Database"
   protoPayload.methodName=~"google.firestore.v1.Firestore.(GetDocument|ListDocuments|ListCollectionIds|RunQuery|CreateDocument|UpdateDocument|DeleteDocument)"
   protoPayload.authenticationInfo.principalEmail="mazeverif@gmail.com"
   ```

   Expand the `timestamp` filter to the full retention window. Look for reads
   of `/users/*/private/*`, writes to `admins/*`, and any activity outside
   expected admin workflows.

3. **Authentication/IdP events** for the same principal:

   ```text
   protoPayload.authenticationInfo.principalEmail="mazeverif@gmail.com"
   resource.type=("firebase.googleapis.com" OR "identitytoolkit.googleapis.com")
   ```

4. **Admin directory hygiene:** review every document in the `admins`
   collection; each must map to a verified, intended human. Records without a
 matching claim grant nothing (defense in depth), but stale entries should
   still be removed.
5. **If unauthorized access is evidenced:** treat it as a personal-data
   breach — preserve/export the log entries, rotate the account's
   credentials, enumerate every private document accessed during the window,
   and assess and, where required, fulfil breach-notification obligations
   under the Kenya Data Protection Act, 2019 (notification to the Office of
   the Data Protection Commissioner; treat 72 hours as the operational
   target) and notify affected data subjects where a real risk is likely.

## Residual risks and notes

- `.firebaserc` project targeting, service-account custody and audit-log
  enablement are console-side configuration — outside this repository.
- Apply the same principle in Google Cloud IAM: the legacy email should not
  hold owner/editor roles on the Firebase/GCP project either.
- The `admin` claim is visible to its holder inside their ID token; it grants
  nothing in Firestore without the `admins/{uid}` record.
