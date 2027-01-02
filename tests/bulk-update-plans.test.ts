import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

// UPDATE ... FROM json_each walks every row of the business unless the ids are also given as an IN list.
test('every update of many products or sales finds its rows by id', () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const files = ['worker/modules/rowStore/salesStore.ts', 'worker/modules/warehouse/blobStock.ts', 'worker/modules/warehouse/mainStock.ts'];
  let checked = 0;
  for (const file of files) {
    for (const [, sql] of readFileSync(file, 'utf8').matchAll(/`(UPDATE biz_(?:products|sales) SET[^`]*FROM json_each[^`]*)`/g)) {
      const numbered = [...sql.matchAll(/\?(\d+)/g)].map((m) => Number(m[1]));
      const count = numbered.length ? Math.max(...numbered) : sql.split('?').length - 1;
      const plan = (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...Array(count).fill(null)) as { detail: string }[]).map((r) => r.detail);
      const search = plan.find((d) => /^SEARCH biz_(products|sales) /.test(d));
      assert.match(String(search), /PRIMARY KEY \(business_id=\? AND id=\?\)/, `${file}: ${plan.join(' | ')}`);
      checked += 1;
    }
  }
  assert.ok(checked >= 5, `only ${checked} updates checked`);
});
