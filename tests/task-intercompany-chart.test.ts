import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const stmt = sqlite.prepare(sql);
      const info = stmt.run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(boundOrEmpty(st.bound) as never[])) as { changes?: number };
            results.push({ success: true, meta: { changes: Number(info?.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  };
}

function boundOrEmpty(vals: unknown[]): unknown[] {
  return Array.isArray(vals) ? vals : [];
}

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    shopName?: string;
    tier?: 'free' | 'growth' | 'business' | 'enterprise';
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = opts.shopName || `${opts.username} Shop`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Nairobi CBD',
    exact_location: 'Kenyatta Ave',
    business_type: 'retail_duka',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const tier = opts.tier || 'enterprise';
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [
      {
        id: `sku_${opts.uid}_1`,
        name: 'Sugar 2kg',
        category: 'Groceries',
        unit: 'pack',
        cost_price: 180,
        sell_price: 250,
        units_remaining: 50,
        reorder_level: 5,
        published: true,
        updated: nowIso,
      },
    ],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: tier,
    subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });

  sqlite
    .prepare(
      `INSERT INTO users (
        uid, username, salt, iterations, hash, admin, role, msg_visible,
        vendor_profile, approved, email, email_verified, pending, created, created_ts
      ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(opts.uid, opts.username, vendorProfile, `${opts.uid}@example.com`, nowIso, nowSec);

  sqlite
    .prepare(
      `INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
       VALUES (?, ?, ?, ?, 'test-suite', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, 'dual', 1)`
    )
    .run(opts.uid, statePayload, nowIso);

  sqlite
    .prepare(
      `INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'retail_duka', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function apiJson(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  urlPath: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> }
) {
  const method = init?.method || 'GET';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.headers || {}),
  };
  const res = await workerApp.fetch(
    new Request(`https://example.workers.dev${urlPath}`, {
      method,
      headers,
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
    env
  );
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

// ---------------------------------------------------------------------------------------------
// Intercompany accounts 1195 / 2195 must exist for new businesses (template) and for existing
// businesses whose chart predates them (idempotent top-up), so POST /treasury-fx/intercompany
// never fails with "Unknown chart of accounts code '1195'".
// ---------------------------------------------------------------------------------------------

const TRX = '/api/v2/treasury-fx';
type IcEnv = Parameters<typeof workerApp.fetch>[1];

async function twoEntities(env: IcEnv, token: string, tag: string) {
  for (const n of [1, 2]) {
    const r = await apiJson(env, token, `${TRX}/entities/currency`, {
      method: 'POST',
      headers: { 'Idempotency-Key': `ent${n}-${tag}` },
      body: { id: `ent_${tag}_${n}`, legal_name: `${tag} entity ${n}`, functional_currency: 'KES' },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
}

const intercompany = (env: IcEnv, token: string, tag: string, key: string) =>
  apiJson(env, token, `${TRX}/intercompany`, {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: { source_entity_id: `ent_${tag}_1`, target_entity_id: `ent_${tag}_2`, trans_currency: 'KES', trans_amount_minor: 100000, tx_date: '2026-06-15', description: 'test' },
  });

const icRows = (sqlite: DatabaseSync, biz: string) =>
  sqlite
    .prepare("SELECT account_code, account_type, normal_side, parent_code, is_postable, active FROM coa_accounts WHERE business_id = ? AND account_code IN ('1195','2195') ORDER BY account_code")
    .all(biz) as Array<Record<string, unknown>>;

test('intercompany: a brand-new business gets 1195/2195 and can post an intercompany transaction', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_new', username: 'ic_new', token: 'tok_new', tier: 'enterprise' });
  assert.equal(icRows(sqlite, 'biz_new').length, 0, 'precondition: no chart yet');
  await twoEntities(env, 'tok_new', 'new');
  const r = await intercompany(env, 'tok_new', 'new', 'ic-new');
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.data));
  const rows = icRows(sqlite, 'biz_new');
  assert.deepEqual(
    rows.map((x) => [x.account_code, x.account_type, x.normal_side, x.parent_code, x.is_postable, x.active]),
    [['1195', 'ASSET', 'DEBIT', '1105', 1, 1], ['2195', 'LIABILITY', 'CREDIT', '2005', 1, 1]]
  );
});

test('intercompany: an existing business whose chart lacks 1195/2195 is topped up once, without touching other accounts', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_old', username: 'ic_old', token: 'tok_old', tier: 'enterprise' });
  await twoEntities(env, 'tok_old', 'old');
  // Build a healthy chart, then simulate an older business created before the accounts existed,
  // with an owner-added custom account and a renamed standard account.
  await apiJson(env, 'tok_old', `${TRX}/consolidated?period_ym=2026-06`);
  sqlite.prepare("DELETE FROM coa_accounts WHERE business_id = 'biz_old' AND account_code IN ('1195','2195')").run();
  sqlite.prepare("UPDATE coa_accounts SET name = 'My own sales name' WHERE business_id = 'biz_old' AND account_code = '4010'").run();
  sqlite
    .prepare(
      `INSERT INTO coa_accounts (business_id, account_code, name, account_type, normal_side, is_system, active, created_at, normal_balance, level, is_postable, updated_at)
       SELECT business_id, '7777', 'Owner custom account', 'EXPENSE', 'DEBIT', 0, 1, created_at, 'DEBIT', level, 1, updated_at FROM coa_accounts WHERE business_id = 'biz_old' AND account_code = '4010'`
    )
    .run();
  assert.equal(icRows(sqlite, 'biz_old').length, 0);
  const others = () =>
    JSON.stringify(sqlite.prepare("SELECT * FROM coa_accounts WHERE business_id = 'biz_old' AND account_code NOT IN ('1195','2195') ORDER BY account_code").all());
  const before = others();

  const r = await intercompany(env, 'tok_old', 'old', 'ic-old');
  assert.ok([200, 201].includes(r.status), JSON.stringify(r.data));
  assert.equal(icRows(sqlite, 'biz_old').length, 2);
  assert.equal(others(), before, 'no other account may be changed or added');

  // Idempotent: a second call neither fails nor adds duplicates.
  const r2 = await intercompany(env, 'tok_old', 'old', 'ic-old-2');
  assert.ok([200, 201].includes(r2.status), JSON.stringify(r2.data));
  assert.equal(icRows(sqlite, 'biz_old').length, 2);
});

test('intercompany: an owner who deactivated 1195 keeps their choice (the account is not re-created or re-enabled)', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_off', username: 'ic_off', token: 'tok_off', tier: 'enterprise' });
  await apiJson(env, 'tok_off', `${TRX}/consolidated?period_ym=2026-06`);
  sqlite.prepare("UPDATE coa_accounts SET active = 0 WHERE business_id = 'biz_off' AND account_code = '1195'").run();
  await apiJson(env, 'tok_off', `${TRX}/consolidated?period_ym=2026-06`);
  assert.equal((icRows(sqlite, 'biz_off').find((x) => x.account_code === '1195') as { active: number }).active, 0);
});
