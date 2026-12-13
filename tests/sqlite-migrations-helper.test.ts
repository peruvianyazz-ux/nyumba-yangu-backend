import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  VENDOR_LISTINGS_FTS_COLUMNS,
  applySqliteMigrations,
  rewriteVendorListingsFts5ForTest,
  supportsSqliteFts5,
} from './helpers/sqliteMigrations.ts';

test('migration 0015 creates all non-FTS5 tables/indexes and expected vendor_listings_fts columns under non-FTS5 fallback', () => {
  const sqlite = new DatabaseSync(':memory:');
  const applied = applySqliteMigrations(sqlite, { fts5Supported: false });

  assert.ok(applied.length >= 85);
  assert.ok(applied.includes('0015_pricing_tax_batch_fts.sql'));
  assert.deepEqual(applied, [...applied].sort());

  // Non-FTS5 tables from 0015 must exist
  const tables = sqlite
    .prepare(
      `SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name IN (
        'platform_config',
        'daily_branch_summary',
        'pos_receipt_batches',
        'business_licenses',
        'vendor_listings_fts'
      )`
    )
    .all() as Array<{ name: string; sql: string }>;

  const tableMap = new Map(tables.map((row) => [row.name, row.sql]));
  assert.ok(tableMap.has('platform_config'));
  assert.ok(tableMap.has('daily_branch_summary'));
  assert.ok(tableMap.has('pos_receipt_batches'));
  assert.ok(tableMap.has('business_licenses'));
  assert.ok(tableMap.has('vendor_listings_fts'));

  // Fallback table must be a regular table, not a VIRTUAL TABLE
  assert.doesNotMatch(tableMap.get('vendor_listings_fts') || '', /CREATE\s+VIRTUAL\s+TABLE/i);

  // Non-FTS5 index from 0015 must exist
  const idx = sqlite
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_pos_receipt_batches_uid_date'`
    )
    .get() as { name?: string } | undefined;
  assert.equal(idx?.name, 'idx_pos_receipt_batches_uid_date');

  // Fallback vendor_listings_fts must expose the exact declared columns
  const colRows = sqlite
    .prepare(`PRAGMA table_info('vendor_listings_fts')`)
    .all() as Array<{ name: string }>;
  assert.deepEqual(
    colRows.map((c) => c.name),
    [...VENDOR_LISTINGS_FTS_COLUMNS]
  );
});

test('supportsSqliteFts5 detects FTS5 support and applies original 0015 virtual table unchanged when available', () => {
  const sqlite = new DatabaseSync(':memory:');
  const detected = supportsSqliteFts5(sqlite);
  assert.equal(typeof detected, 'boolean');

  if (detected) {
    applySqliteMigrations(sqlite, { maxPrefix: '0015_pricing_tax_batch_fts.sql' });
    const row = sqlite
      .prepare(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'vendor_listings_fts'`)
      .get() as { sql?: string } | undefined;
    assert.match(row?.sql || '', /CREATE\s+VIRTUAL\s+TABLE/i);
    assert.match(row?.sql || '', /USING\s+fts5/i);
  }
});

test('unrelated migration errors and non-vendor_listings_fts SQL still surface without being swallowed or rewritten', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maze-mig-err-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, '0001_valid.sql'),
      'CREATE TABLE valid_tbl (id TEXT PRIMARY KEY);\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, '0002_broken.sql'),
      'CREATE TABLE broken_tbl (id TEXT PRIMARY KEY;\n',
      'utf8'
    );

    const sqlite = new DatabaseSync(':memory:');
    assert.throws(() => applySqliteMigrations(sqlite, { migrationsDir: tmpDir, fts5Supported: false }));

    const unrelatedFts = 'CREATE VIRTUAL TABLE other_search_fts USING fts5(a, b);';
    const res = rewriteVendorListingsFts5ForTest(unrelatedFts);
    assert.equal(res.rewritten, false);
    assert.equal(res.sql, unrelatedFts);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
