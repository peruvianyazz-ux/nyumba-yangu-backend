import crypto from 'node:crypto';
import { signStaffToken } from '../../worker/modules/_shared/staffToken.ts';

/**
 * Test-only: models the signed staff token the till receives after a successful PIN verification.
 * If the headers carry a bearer session and an x-staff-id but no x-staff-token, a valid signed token
 * is added. Unsigned x-staff-* headers on their own are rejected by the server (STAFF_TOKEN_REQUIRED);
 * tests for that use dedicated forged-header cases that do not call this helper.
 */
export async function signStaffHeaders(
  envIn: unknown,
  headers: Record<string, string>
): Promise<Record<string, string>> {
  const env = envIn as {
    DB: { prepare: (sql: string) => { bind: (...v: unknown[]) => { first: <T>() => Promise<T | null> } } };
  };
  const auth = headers.Authorization || headers.authorization || '';
  const token = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7).trim() : '';
  if (!token || !headers['x-staff-id'] || headers['x-staff-token']) return headers;
  const digest = crypto.createHash('sha256').update(token).digest('hex');
  const session = await env.DB.prepare('SELECT uid FROM sessions WHERE digest = ? LIMIT 1')
    .bind(digest)
    .first<{ uid: string }>();
  if (session?.uid) {
    headers['x-staff-token'] = await signStaffToken(digest, {
      sid: String(headers['x-staff-id']),
      uid: session.uid,
      exp: Math.floor(Date.now() / 1000) + 600,
    });
  }
  return headers;
}

/** Test-only: seeds an active staff member with a role assignment (mirrors the PIN-login staff model). */
export function seedTestStaff(
  sqlite: { prepare: (sql: string) => { run: (...v: never[]) => unknown } },
  opts: { businessId: string; staffId: string; role: 'cashier' | 'manager' | 'accountant' | 'auditor' | 'hr_manager' | 'it_admin' }
): void {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created)
       VALUES (?, ?, ?, ?, 'salt', 'hash', 1, 'active', ?)`
    )
    .run(opts.staffId as never, opts.businessId as never, `${opts.role} ${opts.staffId}` as never, opts.role as never, nowIso as never);
  sqlite
    .prepare(
      `INSERT INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, ?, 'business', ?, 1, ?, ?, ?)`
    )
    .run(
      `ra_${opts.businessId}_${opts.staffId}` as never,
      opts.businessId as never,
      opts.staffId as never,
      opts.staffId as never,
      opts.role as never,
      opts.businessId as never,
      opts.businessId as never,
      nowIso as never,
      nowIso as never
    );
}
