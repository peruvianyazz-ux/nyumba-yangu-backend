import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { readSaleContext } from '../worker/modules/rowStore/salesStore.ts';

// A sale looks earlier sales up by several references. None of those lookups may walk the sales history.
test('looking up earlier sales uses an index for every kind of reference', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const statements: string[] = [];
  const db = {
    prepare(sql: string) {
      statements.push(sql);
      const stmt = { bind: () => stmt, all: async () => ({ results: [] }), first: async () => null };
      return stmt;
    },
    batch: async (list: unknown[]) => list.map(() => ({ results: [] })),
  };
  await readSaleContext(db as never, 'biz', {
    productIds: [],
    saleUuid: 'u', receiptId: 'r', paymentRefs: ['p'], receiptIds: ['r2'], saleIds: ['s'],
    creditNotesOf: ['c'], shiftId: 'h', repaidSince: '2027-01-01', productsOfSales: true,
  } as never);

  const lookups = statements.filter((sql) => sql.includes('biz_sales'));
  assert.ok(lookups.length > 0);
  for (const sql of lookups) {
    const plan = (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail);
    const walks = plan.filter((d) => /^(SCAN biz_sales|SEARCH biz_sales USING PRIMARY KEY \(business_id=\?\))$/.test(d));
    assert.deepEqual(walks, [], sql);
  }
});
