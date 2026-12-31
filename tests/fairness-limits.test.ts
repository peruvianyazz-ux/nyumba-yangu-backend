import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { MAX_BATCH_ROWS, MAX_DAILY_IMPORT_ROWS, reserveImportRows } from '../worker/modules/_shared/usageMeter.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

test('bulk imports: a per-request cap and a daily allowance per business', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite) as unknown as Parameters<typeof reserveImportRows>[0];
  const day = new Date('2027-01-01T10:00:00Z');
  const take = (biz: string, rows: number, at = day) => reserveImportRows(db, biz, rows, at);
  const rowsUsed = () => sqlite.prepare('SELECT business_id, rows_written FROM tenant_usage_daily').all();

  assert.equal((await take('biz_a', 1)).ok, true);
  assert.equal(rowsUsed().length, 0, 'everyday edits are not counted');
  const tooBig = await take('biz_a', MAX_BATCH_ROWS + 1);
  assert.equal(tooBig.ok === false && tooBig.status, 413);

  for (let used = 0; used < MAX_DAILY_IMPORT_ROWS; used += MAX_BATCH_ROWS) assert.equal((await take('biz_a', MAX_BATCH_ROWS)).ok, true);
  const over = await take('biz_a', 50);
  assert.equal(over.ok === false && over.status, 429);
  assert.equal((await reserveImportRows(db, 'biz_a', 50, day, async () => true)).ok, true, 'a waived business keeps importing');
  assert.equal((await reserveImportRows(db, 'biz_a', MAX_BATCH_ROWS + 1, day, async () => true)).ok, false, 'one request is still capped');
  assert.equal((await take('biz_b', 50)).ok, true, 'one business does not use up another\'s allowance');
  assert.equal((await take('biz_a', 50, new Date('2027-01-02T00:00:00Z'))).ok, true);
});
