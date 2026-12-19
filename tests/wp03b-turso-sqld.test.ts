import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestD1Database } from './helpers/testDb.ts';
import { applyTursoMigrations } from './helpers/tursoMigrations.ts';

const enabled = process.env.MAZE_TURSO_INTEGRATION === '1';

test('sqld integration: full migrations, FTS5, atomic D1 batch, and CAS contention', {
  skip: !enabled,
}, async () => {
  const handle = createTestD1Database({
    env: {
      MAZE_TEST_DB_PROVIDER: 'turso',
      ENVIRONMENT: 'test',
      NODE_ENV: 'test',
      TURSO_TEST_URL: process.env.TURSO_TEST_URL || 'http://127.0.0.1:8080',
      TURSO_TEST_AUTH_TOKEN: process.env.TURSO_TEST_AUTH_TOKEN || 'local-sqld-token',
    },
    adapterOptions: { recordSqlLog: true },
  });

  try {
    const applied = await applyTursoMigrations(handle.db);
    assert.ok(applied.length > 80, `expected full migration set, got ${applied.length}`);

    const listings = await handle.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'vendor_listings'")
      .first<{ name: string }>();
    assert.deepEqual(listings, { name: 'vendor_listings' });

    const fts = await handle.db
      .prepare("SELECT sql FROM sqlite_master WHERE name = 'vendor_listings_fts'")
      .first<{ sql: string }>();
    assert.match(fts?.sql || '', /CREATE VIRTUAL TABLE[\\s\\S]*USING fts5/i);

    await handle.db.prepare(
      'INSERT INTO vendor_listings_fts (listing_id, product, brand, specs, shop_name, category, county, town) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).bind('wp03-listing', 'Maize Flour', 'Maze Test', '2kg packet', 'Synthetic Shop', 'Groceries', 'Nairobi', 'Westlands').run();
    const matches = await handle.db
      .prepare("SELECT listing_id FROM vendor_listings_fts WHERE vendor_listings_fts MATCH 'maize'")
      .all<{ listing_id: string }>();
    assert.deepEqual(matches.results.map((row) => row.listing_id), ['wp03-listing']);

    await handle.db.exec(
      'CREATE TABLE __wp03_batch_rollback (id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE);'
    );
    await assert.rejects(() => handle.db.batch([
      handle.db.prepare('INSERT INTO __wp03_batch_rollback (id, ref) VALUES (?, ?)').bind(1, 'same'),
      handle.db.prepare('INSERT INTO __wp03_batch_rollback (id, ref) VALUES (?, ?)').bind(2, 'same'),
      handle.db.prepare('INSERT INTO __wp03_batch_rollback (id, ref) VALUES (?, ?)').bind(3, 'after-failure'),
    ]));
    assert.equal(
      await handle.db.prepare('SELECT COUNT(*) AS count FROM __wp03_batch_rollback').first<number>('count'),
      0,
      'a failed D1 batch must roll back every statement'
    );

    await handle.db.exec(
      'CREATE TABLE __wp03_cas (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, value TEXT NOT NULL);'
    );
    await handle.db.prepare(
      'INSERT INTO __wp03_cas (id, revision, value) VALUES (1, 0, ?)'
    ).bind('seed').run();

    const contenders = await Promise.all([
      handle.db.prepare(
        'UPDATE __wp03_cas SET revision = revision + 1, value = ? WHERE id = 1 AND revision = 0 RETURNING revision'
      ).bind('writer-a').run(),
      handle.db.prepare(
        'UPDATE __wp03_cas SET revision = revision + 1, value = ? WHERE id = 1 AND revision = 0 RETURNING revision'
      ).bind('writer-b').run(),
    ]);
    assert.equal(contenders.reduce((sum, result) => sum + result.meta.changes, 0), 1);
    const final = await handle.db
      .prepare('SELECT revision, value FROM __wp03_cas WHERE id = 1')
      .first<{ revision: number; value: string }>();
    assert.equal(final?.revision, 1);
    assert.ok(['writer-a', 'writer-b'].includes(final?.value || ''));

    const telemetry = handle.getTelemetry();
    assert.ok(telemetry.batchesExecuted >= 1);
    assert.ok(telemetry.queriesExecuted > 0);
    assert.equal(telemetry.failedOperations, 1);
  } finally {
    handle.close();
  }
});
