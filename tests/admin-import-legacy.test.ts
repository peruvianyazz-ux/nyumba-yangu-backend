import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

test('admin legacy import batches local existence reads while preserving first-wins imports', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite, { recordSqlLog: true });
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];

  const token = 'legacy-import-admin-session';
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  sqlite.prepare(`
    INSERT INTO users (
      uid, username, salt, iterations, hash, admin, role, msg_visible,
      approved, email_verified, pending, created, created_ts
    ) VALUES ('admin_uid', 'legacy_admin', 'salt', 100000, 'hash', 1, 'consumer', 1, 1, 1, 0, ?, ?)
  `).run(nowIso, nowSec);
  sqlite.prepare(`
    INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, 'legacy_admin_session', 'admin_uid', ?, 'legacy-import-test', ?, ?)
  `).run(sha256Hex(token), nowSec + 3600, nowIso, nowIso);

  sqlite.prepare(`
    INSERT INTO users (
      uid, username, salt, iterations, hash, admin, role, msg_visible,
      approved, email_verified, pending, created, created_ts
    ) VALUES ('existing_uid', 'already_imported', 'salt', 100000, 'hash', 0, 'consumer', 1, 1, 1, 0, ?, ?)
  `).run(nowIso, nowSec);
  sqlite.prepare(
    'INSERT INTO household_ledgers (uid, payload, rev, updated) VALUES (?, ?, 1, ?)'
  ).run('existing_uid', '{"existing":true}', nowIso);
  sqlite.prepare(`
    INSERT INTO market_prices (
      id, owner_uid, product, brand, qty, unit, store, price,
      display_name, date, anonymous, entry_type, image_url
    ) VALUES ('price_existing', NULL, 'Existing Maize', '', 1, 'kg', 'Test Shop', 100,
              'Existing Maize', '2026-12-19', 0, 'purchase', NULL)
  `).run();

  const users = [
    { uid: 'legacy_u1', username: 'legacy_one', salt: 's1', hash: 'h1' },
    { uid: 'existing_uid', username: 'already_imported', salt: 's2', hash: 'h2' },
    { uid: 'legacy_u2', username: 'legacy_two', salt: 's3', hash: 'h3' },
    { uid: 'legacy_u3', username: 'legacy_three', salt: 's4', hash: 'h4' },
    { uid: 'legacy_u1', username: 'legacy_one_duplicate', salt: 's5', hash: 'h5' },
    { uid: 'legacy_existing_name', username: 'ALREADY_IMPORTED', salt: 's6', hash: 'h6' },
    { uid: 'legacy_u1_case', username: 'LEGACY_ONE', salt: 's7', hash: 'h7' },
  ];
  const marketEntries = [
    { id: 'price_new_1', product: 'Maize Flour 1', qty: 1, unit: 'kg', store: 'Shop 1', price: 100, display_name: 'Maize Flour 1', date: '2026-12-19' },
    { id: 'price_existing', product: 'Existing Duplicate', qty: 1, unit: 'kg', store: 'Shop 2', price: 110, display_name: 'Existing Duplicate', date: '2026-12-19' },
    { id: 'price_new_2', product: 'Maize Flour 2', qty: 2, unit: 'kg', store: 'Shop 2', price: 200, display_name: 'Maize Flour 2', date: '2026-12-19' },
    { id: 'price_new_1', product: 'Duplicate New ID', qty: 3, unit: 'kg', store: 'Shop 3', price: 300, display_name: 'Duplicate New ID', date: '2026-12-19' },
    { id: 'price_new_3', product: 'Maize Flour 3', qty: 3, unit: 'kg', store: 'Shop 3', price: 300, display_name: 'Maize Flour 3', date: '2026-12-19' },
  ];
  const legacyValues = new Map<string, string>([
    ['hh:users', JSON.stringify({ users })],
    ['market:prices', JSON.stringify({ entries: marketEntries })],
    ['market:ads', JSON.stringify({ ads: [] })],
    ...users.map((user) => [`hh:data:${user.uid}`, JSON.stringify({ uid: user.uid, purchases: [] })] as [string, string]),
  ]);

  const originalFetch = globalThis.fetch;
  const requestedKeys: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const requestBody = JSON.parse(String(init?.body || '[]')) as string[];
    const key = requestBody[1] || '';
    requestedKeys.push(key);
    return new Response(JSON.stringify({ result: legacyValues.get(key) ?? null }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const response = await workerApp.fetch(
      new Request('https://maze.test/api/admin/import-legacy', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-Requested-With': 'maze-web',
        },
        body: JSON.stringify({
          upstash_url: 'https://legacy.example.com',
          upstash_token: 'legacy-test-token',
        }),
      }),
      env
    );
    const payload = await response.json() as {
      imported_users: number;
      imported_ledgers: number;
      imported_market_prices: number;
    };
    assert.equal(response.status, 200);
    assert.equal(payload.imported_users, 3);
    assert.equal(payload.imported_ledgers, 5);
    assert.equal(payload.imported_market_prices, 3);

    const userRows = sqlite.prepare('SELECT uid, username FROM users WHERE uid LIKE \'legacy_%\' ORDER BY uid').all() as Array<{ uid: string; username: string }>;
    assert.deepEqual(userRows.map((row) => ({ uid: row.uid, username: row.username })), [
      { uid: 'legacy_u1', username: 'legacy_one' },
      { uid: 'legacy_u2', username: 'legacy_two' },
      { uid: 'legacy_u3', username: 'legacy_three' },
    ]);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM household_ledgers WHERE uid LIKE \'legacy_%\'').get()?.count, 5);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM market_prices WHERE id LIKE \'price_new_%\'').get()?.count, 3);
    assert.equal(requestedKeys.filter((key) => key.startsWith('hh:data:')).length, users.length);

    const sqlLog = (db.getTelemetry().sqlLog || []) as Array<{ sql: string }>;
    const userExistenceReads = sqlLog.filter(({ sql }) =>
      /SELECT uid, username FROM users\s+WHERE uid IN/i.test(sql)
    );
    const ledgerExistenceReads = sqlLog.filter(({ sql }) =>
      /SELECT uid FROM household_ledgers WHERE uid IN/i.test(sql)
    );
    const marketExistenceReads = sqlLog.filter(({ sql }) =>
      /SELECT id FROM market_prices WHERE id IN/i.test(sql)
    );
    assert.equal(userExistenceReads.length, 1, 'user UID/username existence should be prefetched once for this batch');
    assert.equal(ledgerExistenceReads.length, 1, 'ledger existence should be prefetched once for this batch');
    assert.equal(marketExistenceReads.length, 1, 'market-price IDs should be prefetched once for this batch');
    assert.equal(
      sqlLog.filter(({ sql }) => /SELECT uid FROM users WHERE uid = \? OR username = \?/i.test(sql)).length,
      0,
      'per-user existence SELECTs must not return'
    );
  } finally {
    globalThis.fetch = originalFetch;
    sqlite.close();
  }
});
