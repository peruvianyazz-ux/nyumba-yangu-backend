import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

// ---- Routes on SQLite. ----

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: 'test-company-login-jwt',
    R2_SIGNING_SECRET: 'test-company-login-r2',
  } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedBusiness(sqlite: DatabaseSync, uid: string, token: string) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vendorProfile = JSON.stringify({
    shop_name: `${uid} Shop`, county: 'Nairobi', town: 'Westlands', exact_location: 'Shop 1', business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered', branch_ids: ['main'],
  });
  sqlite
    .prepare(
      `INSERT INTO users (uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile, approved, email, email_verified, pending, created, created_ts)
       VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(uid, uid, vendorProfile, `${uid}@example.com`, nowIso, nowSec);
  sqlite
    .prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen) VALUES (?, ?, ?, ?, 'test', ?, ?)`)
    .run(sha256Hex(token), `sess_${uid}`, uid, nowSec + 86_400, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev) VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(uid, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [], subscription_tier: 'enterprise', subscription_billing: 'monthly', subscription_paid_until: new Date(Date.now() + 90 * 86_400_000).toISOString() }), nowIso);
  sqlite
    .prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
    .run(`org_${uid}`, uid, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`)
    .run(`ent_${uid}`, `org_${uid}`, uid, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'ACTIVE', ?, ?)`)
    .run(uid, uid, `org_${uid}`, `ent_${uid}`, `${uid} Shop`, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`)
    .run(uid, `ent_${uid}`, nowIso, nowIso);
}

function seedStaff(sqlite: DatabaseSync, businessId: string, staffId: string, role: string) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(`INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, status, created) VALUES (?, ?, ?, ?, 'salt', 'x', 1, 'active', ?)`)
    .run(staffId, businessId, staffId, role, nowIso);
  sqlite
    .prepare(`INSERT INTO role_assignments (id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at) VALUES (?, ?, ?, 'staff', ?, ?, 'business', ?, 1, ?, ?, ?)`)
    .run(`ra_${businessId}_${staffId}`, businessId, staffId, staffId, role, businessId, businessId, nowIso, nowIso);
}

async function call(env: Parameters<typeof workerApp.fetch>[1], method: 'GET' | 'POST', path: string, token: string, body?: Record<string, unknown>, staffToken?: string) {
  const req = new Request(`https://company-login.test${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      'X-Requested-With': 'maze-web',
      Authorization: `Bearer ${token}`,
      ...(staffToken ? { 'x-staff-token': staffToken } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
}

// The FTS table has no index on listing_id, so rows are found by rowid, and a save of published products
// replaces them without any delete.
test('a bulk import writes each search entry once and deletes nothing', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_reads', 'tok_reads');
  const db = env.DB as unknown as { prepare: (sql: string) => unknown };
  const prepare = db.prepare.bind(db);
  let ftsDeletes = 0;
  db.prepare = (sql: string) => {
    if (/^DELETE FROM vendor_listings_fts WHERE/.test(sql)) ftsDeletes += 1;
    return prepare(sql);
  };
  const upserts = Array.from({ length: 300 }, (_, i) => ({ id: `p${i}`, name: `Item ${i}`, cost_price: 1, sell_price: 2, units_remaining: 3 }));
  const send = () =>
    workerApp.fetch(
      new Request('https://maze.test/api/business/skus/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_reads' },
        body: JSON.stringify({ upserts }),
      }),
      env
    );
  const indexed = () => (sqlite.prepare('SELECT COUNT(*) AS n FROM vendor_listings_fts').get() as { n: number }).n;
  for (const attempt of [1, 2]) {
    ftsDeletes = 0;
    const res = await send();
    assert.equal(res.status, 200, await res.clone().text());
    assert.equal(ftsDeletes, 0, `import ${attempt}`);
    assert.equal(indexed(), 300, 'every product is searchable exactly once');
  }
});

// Rows indexed before the rowid was derived from listing_id cannot be found by rowid.
test('an index written before rowids were keyed is rebuilt once, leaving one entry per product', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_old', 'tok_old');
  const upserts = [{ id: 'p1', name: 'Rice', cost_price: 1, sell_price: 2, units_remaining: 3 }];
  const send = () =>
    workerApp.fetch(
      new Request('https://maze.test/api/business/skus/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_old' },
        body: JSON.stringify({ upserts }),
      }),
      env
    );
  assert.equal((await send()).status, 200);
  const rows = () =>
    sqlite.prepare("SELECT rowid, listing_id FROM vendor_listings_fts").all() as { rowid: number; listing_id: string }[];
  const keyed = rows();
  assert.equal(keyed.length, 1);

  // Put the index back the way the old code left it, in a fresh Worker.
  sqlite.prepare('UPDATE vendor_listings_fts SET rowid = 1').run();
  sqlite.prepare("DELETE FROM kv_store WHERE k = 'migration:listings_fts_keyed_rowid_v1'").run();
  const fresh = { ...env, DB: { ...env.DB, prepare: env.DB.prepare.bind(env.DB), batch: env.DB.batch?.bind(env.DB) } };
  const res = await workerApp.fetch(
    new Request('https://maze.test/api/business/skus/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_old' },
      body: JSON.stringify({ upserts }),
    }),
    fresh as typeof env
  );
  assert.equal(res.status, 200, await res.clone().text());
  assert.deepEqual(rows(), keyed);
});

test('renaming replaces the search entry and unpublishing removes it', async () => {
  const { sqlite, env } = createEnv();
  seedBusiness(sqlite, 'biz_edit', 'tok_edit');
  const save = async (name: string, published: boolean) => {
    const res = await workerApp.fetch(
      new Request('https://maze.test/api/business/skus/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer tok_edit' },
        body: JSON.stringify({ upserts: [{ id: 'p1', name, published, cost_price: 1, sell_price: 2, units_remaining: 3 }] }),
      }),
      env
    );
    assert.equal(res.status, 200, await res.clone().text());
  };
  const names = () =>
    (sqlite.prepare('SELECT product FROM vendor_listings_fts').all() as { product: string }[]).map((r) => r.product);
  await save('Rice', true);
  await save('Beans', true);
  assert.deepEqual(names(), ['Beans']);
  await save('Beans', false);
  assert.deepEqual(names(), []);
});
