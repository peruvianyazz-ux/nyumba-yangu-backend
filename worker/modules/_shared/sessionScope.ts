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
