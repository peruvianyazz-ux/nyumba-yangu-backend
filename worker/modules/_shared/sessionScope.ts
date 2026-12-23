import type { Env } from '../../index.ts';
import { verifyStaffToken } from './staffToken.ts';
import { SESSION_IDLE_CLAUSE } from './sessionPolicy.ts';

/**
 * Looks up a session row. The SQL selects `s.scope AS session_scope`; on a database that predates
 * sessions.scope (not yet migrated) it retries without that column, which means scope 'full'.
 * Likewise, on a database that predates migration 0096 (sessions.last_active_sec / risk_tier) it
 * retries without the idle clause, so the idle timeout applies once the migration is in place.
 */
export async function firstWithSessionScope<T>(
  db: { prepare(sql: string): { bind(...v: unknown[]): { first<R>(): Promise<R | null> } } },
  sql: string,
  binds: unknown[]
): Promise<T | null> {
  try {
    return await db.prepare(sql).bind(...binds).first<T>();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (/no such column/i.test(msg) && /scope/i.test(msg)) {
      const plain = sql.replace(/,\s*s\.scope AS session_scope/, '');
      return db.prepare(plain).bind(...binds).first<T>();
    }
    if (/no such column/i.test(msg) && /last_active_sec|risk_tier/i.test(msg) && sql.includes(SESSION_IDLE_CLAUSE)) {
      // The idle clause binds exactly one value (the current time), which is always the last bind.
      const plain = sql.replace(SESSION_IDLE_CLAUSE, '');
      return db.prepare(plain).bind(...binds.slice(0, -1)).first<T>();
    }
    throw err;
  }
}

/**
 * After company sign-in a session is only usable with the signed-in person's staff token, so a second
 * tab or a reopened browser lands on company sign-in instead of inheriting the account's full access.
 */
export async function staffTokenState(
  db: Env['DB'],
  request: Request,
  digest: string,
  ownerUid: string
): Promise<'ok' | 'missing' | 'invalid'> {
  let row: { staff_required?: number } | null;
  try {
    row = await db.prepare('SELECT staff_required FROM sessions WHERE digest = ?').bind(digest).first<{ staff_required?: number }>();
  } catch (err) {
    if (/no such column/i.test(err instanceof Error ? err.message : String(err))) return 'ok';
    throw err;
  }
  if (!Number(row?.staff_required)) return 'ok';
  const token = String(request.headers.get('x-staff-token') || '').trim();
  if (!token) return 'missing';
  const claims = await verifyStaffToken(digest, token, ownerUid);
  if (!claims) return 'invalid';
  const staff = await db
    .prepare('SELECT active, credentials_version FROM shop_staff WHERE shop_uid = ? AND id = ?')
    .bind(ownerUid, claims.sid)
    .first<{ active: number; credentials_version: number | null }>();
  const current = Number(staff?.credentials_version ?? 1) || 1;
  return staff && Number(staff.active) === 1 && (claims.cv ?? 1) === current ? 'ok' : 'invalid';
}
