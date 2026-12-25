/**
 * F-01 admin authorization migration (stage 1 tooling).
 *
 * The replacement `isAdmin()` in firestore.rules requires BOTH:
 *   1. the custom claim `{ admin: true }` on the Firebase Auth user, and
 *   2. a provisioned `admins/{uid}` Firestore document.
 *
 * Custom claims can only be written server-side with a service account
 * through the Firebase Admin SDK: no client SDK can mint, read or change
 * them, and changing a user's email address has no effect on them.
 *
 * Prerequisites:
 *   bun add -D firebase-admin
 *   export GOOGLE_APPLICATION_CREDENTIALS=/path/to/service-account.json
 *   (or export SERVICE_ACCOUNT_JSON=/path/to/service-account.json)
 *   The service account must come from the SAME Firebase project the
 *   production app uses. Run against production only on purpose.
 *
 * Usage:
 *   tsx scripts/provision-admin-claims.ts create-doc <UID> --by <operator-email>
 *   tsx scripts/provision-admin-claims.ts provision <UID> [--email <expected-email>]
 *   tsx scripts/provision-admin-claims.ts verify <UID>
 *   tsx scripts/provision-admin-claims.ts revoke <UID>
 *
 * `provision` intentionally fails hard when the UID does not resolve, when
 * admins/{UID} is missing, or when --email does not match the account. That
 * is the runbook guarantee that the replacement path is fully provisioned
 * before anyone removes the legacy email fallback.
 * See docs/security/f01-admin-authz-runbook.md.
 */
import fs from 'node:fs';
import process from 'node:process';
import {
  applicationDefault,
  cert,
  getApps,
  initializeApp,
  type App,
} from 'firebase-admin/app';
import { getAuth, type UserRecord } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

type Command = 'create-doc' | 'provision' | 'verify' | 'revoke';

const USAGE = `Usage:
  tsx scripts/provision-admin-claims.ts create-doc <UID> --by <operator-email>
  tsx scripts/provision-admin-claims.ts provision <UID> [--email <expected-email>]
  tsx scripts/provision-admin-claims.ts verify <UID>
  tsx scripts/provision-admin-claims.ts revoke <UID>
Env: GOOGLE_APPLICATION_CREDENTIALS (or SERVICE_ACCOUNT_JSON) = service account key
Runbook: docs/security/f01-admin-authz-runbook.md`;

function die(msg: string): never {
  console.error(`ABORT: ${msg}`);
  process.exit(1);
}

function initApp(): App {
  if (getApps().length > 0) return getApps()[0]!;
  const saPath = process.env.SERVICE_ACCOUNT_JSON;
  return initializeApp({
    credential: saPath
      ? cert(JSON.parse(fs.readFileSync(saPath, 'utf8')) as Parameters<typeof cert>[0])
      : applicationDefault(),
  });
}

function adminsDoc(uid: string) {
  return getFirestore().collection('admins').doc(uid);
}

async function getUserOrDie(uid: string): Promise<UserRecord> {
  return getAuth()
    .getUser(uid)
    .catch(() => die(`UID "${uid}" does not resolve to a Firebase Auth user in this project`));
}

function flagValue(name: string, args: string[]): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : undefined;
}

async function createDoc(uid: string, by: string): Promise<void> {
  const user = await getUserOrDie(uid);
  const snapshot = await adminsDoc(uid).get();
  if (snapshot.exists) {
    console.log(`admins/${uid} already exists — nothing to do.`);
    return;
  }
  await adminsDoc(uid).set({
    uid,
    grantedAt: FieldValue.serverTimestamp(),
    grantedBy: by,
  });
  console.log(`OK: created admins/${uid} (for ${user.email ?? 'no email'}, granted by ${by}).`);
}

async function provision(uid: string, expectedEmail?: string): Promise<void> {
  const user = await getUserOrDie(uid);
  if (expectedEmail && (user.email ?? '') !== expectedEmail) {
    die(
      `email mismatch for ${uid}: the account is "${user.email ?? '(no email)'}" but you expected "${expectedEmail}" — re-verify the UID before touching anything`,
    );
  }
  if (!(await adminsDoc(uid).get()).exists) {
    die(
      `admins/${uid} is missing — run "create-doc" first. Refusing to set the claim without the record.`,
    );
  }
  await getAuth().setCustomUserClaims(uid, { ...(user.customClaims ?? {}), admin: true });
  // Existing ID tokens do not carry the new claim: revoke sessions so the
  // administrator signs in again and receives a token that includes it.
  await getAuth().revokeRefreshTokens(uid);
  console.log(
    `OK: { admin: true } claim set for ${uid} (${user.email ?? 'no email'}); refresh tokens revoked — the administrator must sign in again.`,
  );
}

async function verify(uid: string): Promise<void> {
  const user = await getUserOrDie(uid);
  const doc = await adminsDoc(uid).get();
  const hasClaim = user.customClaims?.admin === true;
  console.log('----------------------------------------------------------');
  console.log(`uid                  : ${user.uid}`);
  console.log(`email                : ${user.email ?? '(none)'}`);
  console.log(`emailVerified        : ${user.emailVerified}`);
  console.log(`disabled             : ${user.disabled}`);
  console.log(`custom claim admin   : ${hasClaim}`);
  console.log(`admins/{uid} record  : ${doc.exists ? 'exists' : 'MISSING'}`);
  const verdict =
    hasClaim && doc.exists ? 'ADMIN via replacement path' : 'NOT ADMIN (or incomplete provisioning)';
  console.log(`verdict              : ${verdict}`);
  console.log('----------------------------------------------------------');
  if (!hasClaim || !doc.exists) process.exitCode = 1;
}

async function revoke(uid: string): Promise<void> {
  await getUserOrDie(uid);
  // Fail closed: remove the Firestore authorization record first. Since
  // isAdmin() requires BOTH the record and the custom claim, this immediately
  // denies admin access even if a later Auth operation fails.
  await adminsDoc(uid).delete();
  const user = await getUserOrDie(uid);
  const { admin: _admin, ...rest } = user.customClaims ?? {};
  await getAuth().setCustomUserClaims(uid, rest);
  await getAuth().revokeRefreshTokens(uid);
  console.log(`OK: admin access revoked, refresh tokens revoked, and admins/${uid} deleted.`);
}

async function main(): Promise<void> {
  const [rawCmd, rawUid, ...rest] = process.argv.slice(2);
  const cmd = rawCmd as Command | '--help' | undefined;
  const uid = rawUid;
  if (cmd === '--help' || cmd === undefined) {
    console.log(USAGE);
    process.exit(0);
  }
  if (!uid) {
    console.error(`missing UID argument\n${USAGE}`);
    process.exit(1);
  }
  initApp();
  if (cmd === 'create-doc') {
    const by = flagValue('--by', rest);
    if (!by) die('--by <operator-email> is required so the grant is attributable');
    return createDoc(uid, by);
  }
  if (cmd === 'provision') return provision(uid, flagValue('--email', rest));
  if (cmd === 'verify') return verify(uid);
  if (cmd === 'revoke') return revoke(uid);
  die(`unknown command "${rawCmd}"\n${USAGE}`);
}

void main().catch((error: unknown) => die(error instanceof Error ? error.message : String(error)));
