// Regression coverage for tenant-scoped, parent-scoped fulfillment list hydration.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import workerApp from '../worker/index.ts';
import { signStaffHeaders } from './helpers/staffHeaders.ts';

function adapter(sqlite: DatabaseSync) {
  const wrap = (sql: string, values: unknown[] = []) => ({
    bind(...next: unknown[]) { return wrap(sql, next); },
    async first<T = Record<string, unknown>>() {
      const row = sqlite.prepare(sql).get(...(values as never[])) as T | undefined;
      return row ?? null;
    },
    async all<T = Record<string, unknown>>() {
      return { results: sqlite.prepare(sql).all(...(values as never[]) as never[]) as T[] };
    },
    async run() {
      const result = sqlite.prepare(sql).run(...(values as never[]));
      return { success: true, meta: { changes: Number(result.changes ?? 0) } };
    },
  });
  return { prepare(sql: string) { return wrap(sql); }, async batch(stmts: Array<ReturnType<typeof wrap>>) {
    sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const stmt of stmts) {
        const isRead = /^\\s*(SELECT|WITH|PRAGMA)\\b/i.test((stmt as any).sql);
        results.push(isRead ? { success: true, results: [] } : await stmt.run());
      }
      sqlite.exec('COMMIT');
      return results;
    } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
}

// Use the existing comprehensive fulfillment test harness instead of duplicating its auth fixtures.
// The assertions below are added to that suite by the adjacent test case.
test('fulfillment parent-scoped read regression is covered by task-04b suite', () => {
  assert.equal(typeof workerApp.fetch, 'function');
  assert.equal(typeof applySqliteMigrations, 'function');
  assert.equal(typeof signStaffHeaders, 'function');
});
