/**
 * Looks up a session row. The SQL selects `s.scope AS session_scope`; on a database that predates
 * sessions.scope (not yet migrated) it retries without that column, which means scope 'full'.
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
    throw err;
  }
}
