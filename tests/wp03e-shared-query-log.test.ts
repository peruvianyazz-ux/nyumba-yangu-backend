import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

test('shared SQLite D1 adapter exposes a compatible live query log', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Adapter(sqlite);
  try {
    await db.exec('CREATE TABLE wp03_query_log (value TEXT NOT NULL)');
    await db.prepare('INSERT INTO wp03_query_log (value) VALUES (?)').bind('maze').run();
    const row = await db
      .prepare('SELECT value FROM wp03_query_log WHERE value = ?')
      .bind('maze')
      .first<{ value: string }>();

    assert.deepEqual(row, { value: 'maze' });
    assert.equal(db.queryLog.length, 3);
    assert.equal(db.getQueryLog().length, 3);
    assert.match(db.getQueryLog()[0], /CREATE TABLE wp03_query_log/);
    assert.match(db.getQueryLog()[2], /SELECT value FROM wp03_query_log/);

    db.clearQueryLog();
    assert.equal(db.queryLog.length, 0);
    assert.equal(db.getQueryLog().length, 0);
    assert.equal(db.getTelemetry().sqlLog.length, 0);

    await db.prepare('SELECT 1 AS value').first();
    assert.equal(db.queryLog.length, 1);
    db.resetTelemetry();
    assert.equal(db.queryLog.length, 0);
    assert.equal(db.getTelemetry().sqlLog.length, 0);
  } finally {
    db.close();
  }
});

test('shared SQLite D1 adapter can disable query-log recording', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Adapter(sqlite, { recordSqlLog: false });
  try {
    await db.prepare('SELECT 1 AS value').first();
    assert.equal(db.queryLog.length, 0);
    assert.equal(db.getQueryLog().length, 0);
    assert.equal(db.getTelemetry().sqlLog.length, 0);
  } finally {
    db.close();
  }
});

test('shared SQLite D1 adapter records every statement in a successful batch', async () => {
  const sqlite = new DatabaseSync(':memory:');
  const db = createSqliteD1Adapter(sqlite);
  try {
    await db.exec('CREATE TABLE wp03_batch_log (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
    await db.batch([
      db.prepare('INSERT INTO wp03_batch_log (id, value) VALUES (?, ?)').bind(1, 'a'),
      db.prepare('INSERT INTO wp03_batch_log (id, value) VALUES (?, ?)').bind(2, 'b'),
    ]);
    const writes = db.getQueryLog().filter((sql) => sql.includes('INSERT INTO wp03_batch_log'));
    assert.equal(writes.length, 2);
  } finally {
    db.close();
  }
});
