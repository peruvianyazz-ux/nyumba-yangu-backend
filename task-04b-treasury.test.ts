import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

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
  await signStaffHeaders(env, headers);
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

type Env = Parameters<typeof workerApp.fetch>[1];

let idemCounter = 0;
function idem(label: string): Record<string, string> {
  idemCounter += 1;
  return { 'Idempotency-Key': `tfx_${label}_${idemCounter}` };
}

function post(env: Env, token: string, path: string, body: Record<string, unknown>, extra: Record<string, string> = {}) {
  return apiJson(env, token, path, { method: 'POST', body, headers: { ...idem(path.split('/').pop() || 'x'), ...extra } });
}

function setup() {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'tfx_a', token: 'tok_a' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'tfx_b', token: 'tok_b' });
  return { sqlite, env };
}

const count = (sqlite: DatabaseSync, sql: string, ...args: unknown[]) =>
  Number((sqlite.prepare(sql).get(...(args as never[])) as { n: number }).n);

function seedB(sqlite: DatabaseSync) {
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES ('ent_b_sub', 'org_biz_b', 'biz_b', 'SECRET-B Subsidiary', 0, ?, ?)`
    )
    .run(now, now);
  sqlite
    .prepare(
      `INSERT INTO fx_rates (id, business_id, base_currency, quote_currency, rate_micros, rate_type, effective_from,
        verification_status, source_note, created_at, updated_at)
       VALUES ('fxr_b_secret', 'biz_b', 'USD', 'KES', 129000000, 'SPOT', '2026-01-01', 'VERIFIED', 'SECRET-B rate', ?, ?)`
    )
    .run(now, now);
  sqlite
    .prepare(
      `INSERT INTO treasury_accounts (id, business_id, legal_entity_id, branch_id, account_code, account_name, account_kind,
        currency, current_balance_minor, available_balance_minor, verification_status, created_at, updated_at)
       VALUES ('trac_b_secret', 'biz_b', 'ent_biz_b', 'main', '1030', 'SECRET-B Bank', 'BANK', 'KES', 999, 999, 'VERIFIED', ?, ?)`
    )
    .run(now, now);
}

function seedFxAccounts(sqlite: DatabaseSync, businessId: string) {
  const now = new Date().toISOString();
  const rows: Array<[string, string, string, string, string]> = [
    ['1195', 'Intercompany Due-From (Group Receivable)', 'ASSET', 'DEBIT', 'fx_intercompany'],
    ['2195', 'Intercompany Due-To (Group Payable)', 'LIABILITY', 'CREDIT', 'fx_intercompany'],
    ['3050', 'Non-Controlling Interest (Minority Interest)', 'EQUITY', 'CREDIT', 'fx_equity'],
    ['3060', 'Foreign Currency Translation Reserve (OCI)', 'EQUITY', 'CREDIT', 'fx_equity'],
    ['4105', 'Realised FX Gain / (Loss)', 'REVENUE', 'CREDIT', 'fx_realised'],
    ['5285', 'Unrealised FX Revaluation Loss / (Gain)', 'EXPENSE', 'DEBIT', 'fx_unrealised'],
  ];
  for (const [code, name, type, side, subtype] of rows) {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, normal_balance,
          parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, 3, ?, 'core', '["core","fx"]', 1, 1, 1, ?, ?)`
      )
      .run(businessId, code, name, type, side, side, subtype, now, now);
  }
}

test('04B-3 treasury: legal entity currency route cannot touch, parent under, or reuse another tenant entity', async () => {
  const { sqlite, env } = setup();
  seedB(sqlite);
  const route = '/api/v2/treasury-fx/entities/currency';
  const bBefore = sqlite.prepare("SELECT * FROM legal_entities WHERE id = 'ent_b_sub'").get();

  // allowed: A updates its own default entity and creates a child under it
  const own = await post(env, 'tok_a', route, { entity_id: 'ent_biz_a', functional_currency: 'USD', presentation_currency: 'KES' });
  assert.equal(own.status, 200, JSON.stringify(own.data));
  const child = await post(env, 'tok_a', route, { legal_name: 'A Child', id: 'ent_a_child', parent_entity_id: 'ent_biz_a' });
  assert.equal(child.status, 201, JSON.stringify(child.data));

  // denied: direct ID of B's entity
  const direct = await post(env, 'tok_a', route, { entity_id: 'ent_b_sub', functional_currency: 'EUR' });
  assert.equal(direct.status, 404);
  assert.ok(!JSON.stringify(direct.data).includes('SECRET-B'));

  // denied: parent that belongs to B (on create and on update)
  const badParentCreate = await post(env, 'tok_a', route, { legal_name: 'A Bad Child', id: 'ent_a_bad', parent_entity_id: 'ent_b_sub' });
  assert.equal(badParentCreate.status, 404);
  assert.equal(count(sqlite, "SELECT COUNT(*) AS n FROM legal_entities WHERE id = 'ent_a_bad'"), 0);
  const badParentUpdate = await post(env, 'tok_a', route, { entity_id: 'ent_a_child', parent_entity_id: 'ent_b_sub' });
  assert.equal(badParentUpdate.status, 404);
  assert.equal(
    (sqlite.prepare("SELECT parent_entity_id AS p FROM legal_entities WHERE id = 'ent_a_child'").get() as { p: string }).p,
    'ent_biz_a'
  );

  // denied: self-parent
  const selfParent = await post(env, 'tok_a', route, { entity_id: 'ent_a_child', parent_entity_id: 'ent_a_child' });
  assert.equal(selfParent.status, 400);

  // denied: new entity reusing B's primary key
  const collide = await post(env, 'tok_a', route, { legal_name: 'Hijack', id: 'ent_b_sub' });
  assert.equal(collide.status, 409);
  assert.ok(!JSON.stringify(collide.data).includes('SECRET-B'));

  assert.deepEqual(sqlite.prepare("SELECT * FROM legal_entities WHERE id = 'ent_b_sub'").get(), bBefore);
});

test('04B-3 treasury: rates are isolated; a rate id owned by another tenant is rejected; reads never show it', async () => {
  const { sqlite, env } = setup();
  seedB(sqlite);
  const bBefore = sqlite.prepare("SELECT * FROM fx_rates WHERE id = 'fxr_b_secret'").get();

  const ok = await post(env, 'tok_a', '/api/v2/treasury-fx/rates', {
    id: 'fxr_a_1', base_currency: 'USD', quote_currency: 'KES', rate_micros: 130000000, effective_from: '2026-01-01',
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));

  const collide = await post(env, 'tok_a', '/api/v2/treasury-fx/rates', {
    id: 'fxr_b_secret', base_currency: 'EUR', quote_currency: 'KES', rate_micros: 1, effective_from: '2026-01-01',
  });
  assert.equal(collide.status, 409);
  assert.deepEqual(sqlite.prepare("SELECT * FROM fx_rates WHERE id = 'fxr_b_secret'").get(), bBefore);

  for (const path of ['/api/v2/treasury-fx/overview', '/api/v2/treasury-fx/consolidated']) {
    const read = await apiJson(env, 'tok_a', path);
    assert.equal(read.status, 200, `${path} ${JSON.stringify(read.data)}`);
    const text = JSON.stringify(read.data);
    assert.ok(text.includes('fxr_a_1') || path.endsWith('consolidated'), `${path} should show A's own rate`);
    assert.ok(!text.includes('SECRET-B') && !text.includes('fxr_b_secret'), `${path} leaked B's data`);
    // client-supplied tenant is not trusted
    const spoof = await apiJson(env, 'tok_a', `${path}?business_id=biz_b`);
    assert.equal(spoof.status, 403);
  }
});

test('04B-3 treasury: fx-journal, revaluation and intercompany reject another tenant entity, branch and reused ids', async () => {
  const { sqlite, env } = setup();
  seedB(sqlite);
  await post(env, 'tok_a', '/api/v2/treasury-fx/rates', {
    id: 'fxr_a_usd', base_currency: 'USD', quote_currency: 'KES', rate_micros: 130000000, effective_from: '2026-01-01', rate_type: 'SPOT',
  });
  const journals = () => count(sqlite, "SELECT COUNT(*) AS n FROM journal_entries WHERE business_id IN ('biz_a','biz_b')");
  const fxTx = () => count(sqlite, 'SELECT COUNT(*) AS n FROM fx_transactions');

  const lines = [
    { account_code: '1030', trans_debit_minor: 10000 },
    { account_code: '3010', trans_credit_minor: 10000 },
  ];

  // allowed controls
  const okJournal = await post(env, 'tok_a', '/api/v2/treasury-fx/transactions/fx-journal', {
    id: 'fxj_a_1', trans_currency: 'USD', lines, entry_date: '2026-02-01',
  });
  assert.equal(okJournal.status, 201, JSON.stringify(okJournal.data));

  const beforeJ = journals();
  const beforeTx = fxTx();
  // denied: legal entity of B
  const badEntity = await post(env, 'tok_a', '/api/v2/treasury-fx/transactions/fx-journal', {
    trans_currency: 'USD', lines, entry_date: '2026-02-01', legal_entity_id: 'ent_b_sub',
  });
  assert.equal(badEntity.status, 404);
  assert.ok(!JSON.stringify(badEntity.data).includes('SECRET-B'));
  const badSettlement = await post(env, 'tok_a', '/api/v2/treasury-fx/transactions/fx-journal', {
    mode: 'FX_SETTLEMENT', trans_currency: 'USD', trans_amount_minor: 10000, booked_rate_micros: 120000000, settled_rate_micros: 125000000,
    legal_entity_id: 'ent_b_sub',
  });
  assert.equal(badSettlement.status, 404);
  // denied: reusing an existing transaction id
  const reuse = await post(env, 'tok_a', '/api/v2/treasury-fx/transactions/fx-journal', {
    id: 'fxj_a_1', trans_currency: 'USD', lines, entry_date: '2026-02-01',
  });
  assert.equal(reuse.status, 409);
  // denied: branch that belongs to nobody in A
  const badBranch = await post(env, 'tok_a', '/api/v2/treasury-fx/transactions/fx-journal', {
    trans_currency: 'USD', lines, entry_date: '2026-02-01', branch_id: 'br_of_b',
  });
  assert.equal(badBranch.status, 403);
  assert.equal(journals(), beforeJ);
  assert.equal(fxTx(), beforeTx);

  // Tenants created after migration 0039 have none of its FX accounts (a functional gap, not an
  // isolation issue), so seed them the way the migration does once the default chart exists.
  seedFxAccounts(sqlite, 'biz_a');
  // revaluation
  const reval = (extra: Record<string, unknown>) =>
    post(env, 'tok_a', '/api/v2/treasury-fx/revalue', {
      as_of_date: '2026-02-28',
      positions: [{ account_code: '1030', currency: 'USD', foreign_balance_minor: 10000, carrying_functional_minor: 1000000, closing_rate_micros: 131000000 }],
      ...extra,
    });
  const okReval = await reval({ id: 'fxrv_a_1' });
  assert.ok([200, 201].includes(okReval.status), JSON.stringify(okReval.data));
  const revalsBefore = count(sqlite, 'SELECT COUNT(*) AS n FROM fx_revaluations');
  const jBefore = journals();
  assert.equal((await reval({ legal_entity_id: 'ent_b_sub' })).status, 404);
  assert.equal((await reval({ id: 'fxrv_a_1' })).status, 409);
  assert.equal((await reval({ branch_id: 'br_of_b' })).status, 403);
  assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM fx_revaluations'), revalsBefore);
  assert.equal(journals(), jBefore);

  // intercompany
  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES ('ent_a_sub', 'org_biz_a', 'biz_a', 'A Sub', 0, ?, ?)`
    )
    .run(new Date().toISOString(), new Date().toISOString());
  const ic = (extra: Record<string, unknown>) =>
    post(env, 'tok_a', '/api/v2/treasury-fx/intercompany', {
      source_entity_id: 'ent_biz_a', target_entity_id: 'ent_a_sub', trans_currency: 'USD', trans_amount_minor: 10000,
      fx_rate_micros: 130000000, tx_date: '2026-02-10', ...extra,
    });
  const okIc = await ic({ id: 'ic_a_1' });
  assert.equal(okIc.status, 201, JSON.stringify(okIc.data));
  const icBefore = count(sqlite, 'SELECT COUNT(*) AS n FROM intercompany_transactions');
  const jBeforeIc = journals();
  assert.equal((await ic({ target_entity_id: 'ent_b_sub' })).status, 404);
  assert.equal((await ic({ source_entity_id: 'ent_b_sub' })).status, 404);
  assert.equal((await ic({ id: 'ic_a_1' })).status, 409);
  assert.equal((await ic({ source_branch_id: 'br_of_b' })).status, 403);
  assert.equal((await ic({ target_branch_id: 'br_of_b' })).status, 403);
  assert.equal(count(sqlite, 'SELECT COUNT(*) AS n FROM intercompany_transactions'), icBefore);
  assert.equal(journals(), jBeforeIc);
});

test('04B-3 treasury: treasury accounts and liquidity items cannot link to another tenant entity, account or id', async () => {
  const { sqlite, env } = setup();
  seedB(sqlite);
  const bAcct = sqlite.prepare("SELECT * FROM treasury_accounts WHERE id = 'trac_b_secret'").get();

  const okAcct = await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/accounts', {
    id: 'trac_a_1', account_name: 'A Bank', account_code: '1030', currency: 'KES', current_balance_minor: 5000,
  });
  assert.equal(okAcct.status, 201, JSON.stringify(okAcct.data));
  // own account id is an upsert: A may update its own account
  const reSave = await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/accounts', {
    id: 'trac_a_1', account_name: 'A Bank renamed', account_code: '1030', currency: 'KES', current_balance_minor: 7000,
  });
  assert.equal(reSave.status, 201, JSON.stringify(reSave.data));
  assert.equal(
    (sqlite.prepare("SELECT account_name AS n FROM treasury_accounts WHERE id = 'trac_a_1'").get() as { n: string }).n,
    'A Bank renamed'
  );
  const okItem = await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/liquidity-items', {
    id: 'trliq_a_1', treasury_account_id: 'trac_a_1', direction: 'INFLOW', amount_minor: 1000, due_date: '2026-03-01', currency: 'KES',
  });
  assert.equal(okItem.status, 201, JSON.stringify(okItem.data));

  const accts = () => count(sqlite, 'SELECT COUNT(*) AS n FROM treasury_accounts');
  const items = () => count(sqlite, 'SELECT COUNT(*) AS n FROM treasury_liquidity_items');
  const a0 = accts();
  const i0 = items();

  assert.equal((await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/accounts', { account_name: 'X', legal_entity_id: 'ent_b_sub' })).status, 404);
  assert.equal((await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/accounts', { account_name: 'X', id: 'trac_b_secret' })).status, 409);
  assert.equal((await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/accounts', { account_name: 'X', branch_id: 'br_of_b' })).status, 403);

  const linkB = await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/liquidity-items', {
    treasury_account_id: 'trac_b_secret', direction: 'OUTFLOW', amount_minor: 1, due_date: '2026-03-01', currency: 'KES',
  });
  assert.equal(linkB.status, 404);
  assert.ok(!JSON.stringify(linkB.data).includes('SECRET-B'));
  assert.equal(
    (await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/liquidity-items', { legal_entity_id: 'ent_b_sub', amount_minor: 1, due_date: '2026-03-01' })).status,
    404
  );
  assert.equal(
    (await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/liquidity-items', { id: 'trliq_a_1', amount_minor: 1, due_date: '2026-03-01' })).status,
    409
  );

  assert.equal(accts(), a0);
  assert.equal(items(), i0);
  assert.deepEqual(sqlite.prepare("SELECT * FROM treasury_accounts WHERE id = 'trac_b_secret'").get(), bAcct);

  // reads: A's overview never contains B's treasury account
  const overview = await apiJson(env, 'tok_a', '/api/v2/treasury-fx/overview');
  assert.equal(overview.status, 200);
  assert.ok(!JSON.stringify(overview.data).includes('SECRET-B'));
  assert.ok(JSON.stringify(overview.data).includes('A Bank renamed'));
});

test('04B-3 treasury: signed staff work at business scope, but branch-restricted staff are denied on every branch', async () => {
  const { sqlite, env } = setup();
  const now = new Date().toISOString();
  for (const id of ['br_west', 'br_cbd']) {
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES ('biz_a', ?, 'ent_biz_a', ?, ?, 0, 1, ?, ?)`
      )
      .run(id, id.toUpperCase(), id, now, now);
  }
  // Business-scope accountant (allowed control) and an accountant limited to one branch.
  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_tfx_acct', role: 'accountant' });
  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_tfx_west', role: 'accountant' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'br_west' WHERE staff_id = 'stf_tfx_west'").run();
  const acct = { 'x-staff-id': 'stf_tfx_acct' };
  const west = { 'x-staff-id': 'stf_tfx_west' };
  const accounts = '/api/v2/treasury-fx/treasury/accounts';

  const ok = await post(env, 'tok_a', accounts, { account_name: 'CBD till', id: 'trac_cbd', branch_id: 'br_cbd' }, acct);
  assert.equal(ok.status, 201, JSON.stringify(ok.data));

  const n = () => count(sqlite, 'SELECT COUNT(*) AS n FROM treasury_accounts');
  const before = n();
  // The handlers authorise at business level (declared branch scope: none), so a branch-limited
  // role is refused for its own branch and for other branches alike.
  for (const branch of ['br_west', 'br_cbd']) {
    const r = await post(env, 'tok_a', accounts, { account_name: 'Till', id: `trac_${branch}`, branch_id: branch }, west);
    assert.equal(r.status, 403, `${branch}: ${JSON.stringify(r.data)}`);
  }
  const deniedItem = await post(env, 'tok_a', '/api/v2/treasury-fx/treasury/liquidity-items', {
    branch_id: 'br_cbd', amount_minor: 1, due_date: '2026-03-01',
  }, west);
  assert.equal(deniedItem.status, 403);
  const deniedIc = await post(env, 'tok_a', '/api/v2/treasury-fx/intercompany', {
    source_entity_id: 'ent_biz_a', target_entity_id: 'ent_biz_a', source_branch_id: 'br_cbd', trans_amount_minor: 1, fx_rate_micros: 1000000,
  }, west);
  assert.equal(deniedIc.status, 403);
  assert.equal(n(), before);

  // Unsigned staff headers never work.
  const forged = await apiJson(env, 'tok_a', accounts, {
    method: 'POST', body: { account_name: 'Forged' },
    headers: { ...idem('forged'), 'x-staff-id': 'stf_tfx_acct', 'x-staff-token': 'forged' },
  });
  assert.equal(forged.status, 401);
  assert.equal(n(), before);
});
