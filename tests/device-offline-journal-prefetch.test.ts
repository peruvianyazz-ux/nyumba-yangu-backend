import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadExistingPosSaleJournalMatches } from '../worker/modules/devices/routes.ts';

type JournalRow = {
  id: string;
  idempotency_key?: string | null;
  source_type: string;
  source_id?: string | null;
};

function makeLookupDb(
  resolve: (sql: string, params: unknown[]) => Promise<JournalRow[]>
) {
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      return {
        bind(...params: unknown[]) {
          return {
            async all<T>() {
              queries.push(sql);
              return { results: (await resolve(sql, params)) as T[] };
            },
          };
        },
      };
    },
  };
  return { db: db as unknown as Parameters<typeof loadExistingPosSaleJournalMatches>[0], queries };
}

test('offline POS journal duplicate lookup batches id, idempotency and source matches', async () => {
  const { db, queries } = makeLookupDb(async () => [
    { id: 'j_off_sale_1', source_type: 'POS_SALE', source_id: 'sale_1' },
    { id: 'legacy_journal_2', idempotency_key: 'j_off_sale_2', source_type: 'MANUAL' },
    { id: 'legacy_journal_3', source_type: 'POS_SALE', source_id: 'sale_3' },
  ]);

  const matches = await loadExistingPosSaleJournalMatches(db, 'biz_1', ['sale_1', 'sale_2', 'sale_3']);

  assert.equal(queries.length, 1);
  assert.ok(queries[0].includes('id IN'));
  assert.ok(queries[0].includes('idempotency_key IN'));
  assert.ok(queries[0].includes("source_type = 'POS_SALE'"));
  assert.ok(matches.journalIds.has('j_off_sale_1'));
  assert.ok(matches.journalIds.has('j_off_sale_2'));
  assert.ok(matches.sourceIds.has('sale_1'));
  assert.ok(matches.sourceIds.has('sale_3'));

  const source = readFileSync(new URL('../worker/modules/devices/routes.ts', import.meta.url), 'utf8');
  assert.match(source, /loadExistingPosSaleJournalMatches\\(\\s*env\\.DB/);
  assert.ok(!source.includes('findExistingJournalId(env.DB, entryToPost)'));
});

test('offline POS journal duplicate lookup falls back when idempotency_key is unavailable', async () => {
  const { db, queries } = makeLookupDb(async (sql) => {
    if (sql.includes('idempotency_key')) throw new Error('no such column: idempotency_key');
    return [{ id: 'legacy_source_journal', source_type: 'POS_SALE', source_id: 'sale_1' }];
  });

  const matches = await loadExistingPosSaleJournalMatches(db, 'biz_1', ['sale_1']);

  assert.equal(queries.length, 2);
  assert.ok(!queries[1].includes('idempotency_key'));
  assert.ok(matches.sourceIds.has('sale_1'));
  assert.ok(matches.journalIds.has('legacy_source_journal'));
});

test('offline POS journal duplicate lookup chunks large sale ID sets', async () => {
  const { db, queries } = makeLookupDb(async () => []);
  const saleIds = Array.from({ length: 81 }, (_, index) => `sale_${index + 1}`);

  const matches = await loadExistingPosSaleJournalMatches(db, 'biz_1', saleIds);

  assert.equal(queries.length, 2);
  assert.equal(matches.journalIds.size, 0);
  assert.equal(matches.sourceIds.size, 0);
});
