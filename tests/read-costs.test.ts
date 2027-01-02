import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createTwoBusinessEnv } from './helpers/twoBusiness.ts';
import { verifyExtendedSchemaReady } from '../worker/modules/_shared/schemaReadiness.ts';

const planOf = (sqlite: DatabaseSync, sql: string) =>
  (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(' | ');

test('marketplace browsing walks the price index instead of sorting every listing', () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  assert.match(
    planOf(sqlite, 'SELECT * FROM vendor_listings ORDER BY price ASC, updated DESC LIMIT 300'),
    /USING INDEX idx_vendor_listings_price/
  );
  // The partial index still serves canonical lookups.
  assert.match(planOf(sqlite, "SELECT * FROM vendor_listings WHERE canonical_id = 'x'"), /idx_vendor_listings_canonical_type/);
});

test('the schema check does not scan sqlite_master when every table exists, and still reports a missing one', async () => {
  const { sqlite, env } = createTwoBusinessEnv();
  const queries: string[] = [];
  const prepare = env.DB.prepare.bind(env.DB);
  env.DB.prepare = ((sql: string) => {
    queries.push(sql);
    return prepare(sql);
  }) as typeof env.DB.prepare;

  assert.deepEqual((await verifyExtendedSchemaReady(env.DB)).missing, []);
  assert.equal(queries.filter((q) => /sqlite_master/.test(q)).length, 0);

  sqlite.exec('DROP TABLE events');
  assert.deepEqual((await verifyExtendedSchemaReady(env.DB)).missing.filter((m) => m === 'table:events'), ['table:events']);
});

test('county and category filters are answered from indexes, not by reading every listing', () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const browse = (where: string) =>
    planOf(sqlite, `SELECT * FROM vendor_listings WHERE ${where} ORDER BY price ASC, updated DESC LIMIT 300`);
  assert.match(browse("LOWER(county) = 'a'"), /idx_vendor_listings_county_price/);
  assert.match(browse("LOWER(category) = 'a'"), /idx_vendor_listings_category_price/);
  assert.match(browse("LOWER(category) = 'b' AND LOWER(county) = 'a'"), /idx_vendor_listings_county_category_price/);
  assert.match(browse("canonical_key = 'k' AND LOWER(+county) = 'a'"), /idx_vendor_listings_canonical_price/);
});

test('town and wholesale-only filters have their own indexes', () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const b2b = (sqlite.prepare("SELECT sql FROM sqlite_master WHERE name = 'idx_vendor_listings_b2b_price'").get() as { sql: string }).sql;
  const predicate = b2b.slice(b2b.indexOf('WHERE ') + 6);
  const browse = (where: string) =>
    planOf(sqlite, `SELECT * FROM vendor_listings WHERE ${where} ORDER BY price ASC, updated DESC LIMIT 300`);
  assert.match(browse(predicate), /idx_vendor_listings_b2b_price/);
  assert.match(browse("LOWER(town) = 'a' AND LOWER(+county) = 'b'"), /idx_vendor_listings_town_filter/);
  // The query text must stay identical to the index's, or SQLite silently reads every listing again.
  assert.ok(readFileSync('worker/index.ts', 'utf8').includes(`"${predicate}"`));
});
