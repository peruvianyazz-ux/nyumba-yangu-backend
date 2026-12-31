// Fair use of the database write budget that all businesses share (D1 resets it at 00:00 UTC).
// Only large product imports are counted, so sales and everyday edits cost no extra write.
import type { Env } from '../../index.ts';

export const MAX_BATCH_ROWS = 5_000;
export const MAX_DAILY_IMPORT_ROWS = 20_000;
/** Smaller requests are ordinary editing and are not counted. */
export const METERED_FROM_ROWS = 50;

/** kv_store key set by a platform admin: this Enterprise business has no daily limit. */
export const importWaiverKey = (businessId: string) => `import_waiver:${businessId}`;

export type Allowance = { ok: true } | { ok: false; status: 413 | 429; error: string; code: 'BATCH_TOO_LARGE' | 'DAILY_IMPORT_LIMIT' };

/** Reserves the rows in one statement, so two imports at once cannot both take the last of the allowance. */
export async function reserveImportRows(db: Env['DB'], businessId: string, rows: number, now = new Date(),
  // Asked only when the day's allowance is used up, so ordinary imports pay nothing for it.
  isWaived: () => Promise<boolean> = async () => false
): Promise<Allowance> {
  if (rows > MAX_BATCH_ROWS) {
    return { ok: false, status: 413, code: 'BATCH_TOO_LARGE', error: `Upload up to ${MAX_BATCH_ROWS.toLocaleString('en-KE')} products at a time. Split the file and try again.` };
  }
  if (rows < METERED_FROM_ROWS) return { ok: true };
  const run = () => db.prepare(
    `INSERT INTO tenant_usage_daily (business_id, day, rows_written, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(business_id, day) DO UPDATE SET rows_written = rows_written + excluded.rows_written, updated_at = excluded.updated_at
     WHERE tenant_usage_daily.rows_written + excluded.rows_written <= ?`
  ).bind(businessId, now.toISOString().slice(0, 10), rows, now.toISOString(), MAX_DAILY_IMPORT_ROWS).run();
  let result;
  try {
    result = await run();
  } catch (err) {
    if (!/no such table/i.test(String((err as Error).message))) throw err;
    await db.prepare(
      'CREATE TABLE IF NOT EXISTS tenant_usage_daily (business_id TEXT NOT NULL, day TEXT NOT NULL, requests INTEGER NOT NULL DEFAULT 0, rows_written INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL, PRIMARY KEY (business_id, day))'
    ).run();
    result = await run();
  }
  if (Number(result.meta?.changes) > 0 || (await isWaived())) return { ok: true };
  return { ok: false, status: 429, code: 'DAILY_IMPORT_LIMIT', error: `Today's import limit of ${MAX_DAILY_IMPORT_ROWS.toLocaleString('en-KE')} products is used up. Import the rest tomorrow (the day resets at 3 a.m.).` };
}
