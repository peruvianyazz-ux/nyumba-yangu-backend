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
// Task 04B-3 / G4: treasury and FX resource-level isolation.
// Business A must not overwrite B's rows by reusing B's ids, nor post journals or intercompany
// transactions that reference B's legal entities. Every denied case checks B is unchanged and
// not echoed back.
// ---------------------------------------------------------------------------------------------

type TrEnv = Parameters<typeof workerApp.fetch>[1];
const TR = '/api/v2/treasury-fx';

function trPost(env: TrEnv, token: string, path: string, key: string, body: unknown, extra: Record<string, string> = {}) {
  return apiJson(env, token, `${TR}${path}`, { method: 'POST', headers: { 'Idempotency-Key': key, ...extra }, body });
}

const rowsOf = (sqlite: DatabaseSync, sql: string, ...p: string[]) => JSON.parse(JSON.stringify(sqlite.prepare(sql).all(...p)));

function trSnapshot(sqlite: DatabaseSync, biz: string) {
  const n = (t: string) => (sqlite.prepare(`SELECT COUNT(*) AS c FROM ${t} WHERE business_id = ?`).get(biz) as { c: number }).c;
  return {
    entities: rowsOf(sqlite, 'SELECT * FROM legal_entities WHERE business_id = ? ORDER BY id', biz),
    rates: rowsOf(sqlite, 'SELECT * FROM fx_rates WHERE business_id = ? ORDER BY id', biz),
    accounts: rowsOf(sqlite, 'SELECT * FROM treasury_accounts WHERE business_id = ? ORDER BY id', biz),
    items: rowsOf(sqlite, 'SELECT * FROM treasury_liquidity_items WHERE business_id = ? ORDER BY id', biz),
    counts: [n('fx_transactions'), n('fx_revaluations'), n('intercompany_transactions'), n('journal_entries')],
  };
}

async function seedTreasuryTenant(env: TrEnv, token: string, tag: string) {
  const ent1 = await trPost(env, token, '/entities/currency', `ent1-${tag}`, { id: `ent_${tag}_1`, legal_name: `SECRET-${tag} Holdings`, functional_currency: 'KES' });
  assert.equal(ent1.status, 201, JSON.stringify(ent1.data));
  const ent2 = await trPost(env, token, '/entities/currency', `ent2-${tag}`, { id: `ent_${tag}_2`, legal_name: `SECRET-${tag} Subsidiary`, functional_currency: 'KES' });
  assert.equal(ent2.status, 201, JSON.stringify(ent2.data));
  const rate = await trPost(env, token, '/rates', `rate-${tag}`, { id: `fxr_${tag}`, base_currency: 'USD', quote_currency: 'KES', rate: 130, effective_from: '2026-01-01', rate_type: 'SPOT', source_note: `SECRET-${tag}-NOTE` });
  assert.equal(rate.status, 201, JSON.stringify(rate.data));
  const acct = await trPost(env, token, '/treasury/accounts', `acct-${tag}`, { id: `trac_${tag}`, account_name: `SECRET-${tag} operating`, current_balance_minor: 5000000, legal_entity_id: `ent_${tag}_1` });
  assert.equal(acct.status, 201, JSON.stringify(acct.data));
  const item = await trPost(env, token, '/treasury/liquidity-items', `item-${tag}`, { id: `trliq_${tag}`, direction: 'INFLOW', counterparty_name: `SECRET-${tag} customer`, amount_minor: 123456, due_date: '2026-07-01', treasury_account_id: `trac_${tag}` });
  assert.equal(item.status, 201, JSON.stringify(item.data));
  return { e1: `ent_${tag}_1`, e2: `ent_${tag}_2`, rate: `fxr_${tag}`, acct: `trac_${tag}`, item: `trliq_${tag}` };
}

function makeTr() {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'tr_a', token: 'tok_a', tier: 'enterprise' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'tr_b', token: 'tok_b', tier: 'enterprise' });
  return { sqlite, env };
}
const noLeakB = (r: { data: unknown }) => assert.ok(!JSON.stringify(r.data).includes('SECRET-B'), `leaked B data: ${JSON.stringify(r.data).slice(0, 200)}`);

test('04B-3 treasury: another tenant\'s treasury account, rate, entity and liquidity ids cannot be overwritten or reused', async () => {
  const { sqlite, env } = makeTr();
  await seedTreasuryTenant(env, 'tok_a', 'A');
  const b = await seedTreasuryTenant(env, 'tok_b', 'B');
  const before = trSnapshot(sqlite, 'biz_b');

  // Treasury account upsert: A reuses B's id with different values (was an overwrite).
  const ta = await trPost(env, 'tok_a', '/treasury/accounts', 'x-acct', { id: b.acct, account_name: 'HIJACKED', current_balance_minor: 1, available_balance_minor: 1, verification_status: 'VERIFIED' });
  assert.equal(ta.status, 409, `overwrite of another tenant's treasury account must be refused, got ${ta.status}`);
  noLeakB(ta);
  // Plain inserts that reuse B's primary key must fail without touching B.
  const tr = await trPost(env, 'tok_a', '/rates', 'x-rate', { id: b.rate, base_currency: 'USD', quote_currency: 'KES', rate: 1 });
  assert.equal(tr.status, 409, JSON.stringify(tr.data));
  noLeakB(tr);
  const ti = await trPost(env, 'tok_a', '/treasury/liquidity-items', 'x-item', { id: b.item, direction: 'OUTFLOW', counterparty_name: 'HIJACKED', amount_minor: 1, due_date: '2026-07-01' });
  assert.equal(ti.status, 409, JSON.stringify(ti.data));
  noLeakB(ti);
  const te = await trPost(env, 'tok_a', '/entities/currency', 'x-ent-new', { id: b.e1, legal_name: 'HIJACKED' });
  assert.equal(te.status, 409, JSON.stringify(te.data));
  noLeakB(te);
  // Updating B's entity by id is refused (entity_id path is tenant scoped).
  const tu = await trPost(env, 'tok_a', '/entities/currency', 'x-ent-upd', { entity_id: b.e1, functional_currency: 'USD' });
  assert.equal(tu.status, 404);
  noLeakB(tu);

  assert.deepEqual(trSnapshot(sqlite, 'biz_b'), before);

  // Allowed controls: A can create and update its own account.
  const own = await trPost(env, 'tok_a', '/treasury/accounts', 'own-acct', { id: 'trac_A', account_name: 'SECRET-A operating renamed', current_balance_minor: 7 });
  assert.equal(own.status, 201, JSON.stringify(own.data));
  assert.equal((sqlite.prepare("SELECT account_name FROM treasury_accounts WHERE id = 'trac_A' AND business_id = 'biz_a'").get() as { account_name: string }).account_name, 'SECRET-A operating renamed');
});

test('04B-3 treasury: journals and intercompany transactions cannot reference another tenant\'s legal entities or branches', async () => {
  const { sqlite, env } = makeTr();
  const a = await seedTreasuryTenant(env, 'tok_a', 'A');
  const b = await seedTreasuryTenant(env, 'tok_b', 'B');
  const nowIso = new Date().toISOString();
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES ('biz_b', 'br_b_only', 'ent_biz_b', 'BONLY', 'B only', 0, 1, ?, ?)`).run(nowIso, nowIso);
  const beforeA = trSnapshot(sqlite, 'biz_a');
  const beforeB = trSnapshot(sqlite, 'biz_b');

  const ic = (key: string, src: string, tgt: string) =>
    trPost(env, 'tok_a', '/intercompany', key, { source_entity_id: src, target_entity_id: tgt, trans_currency: 'KES', trans_amount_minor: 100000, tx_date: '2026-06-15', description: 'test' });
  const denied = [
    await ic('ic-b-src', b.e1, a.e2),
    await ic('ic-b-tgt', a.e1, b.e2),
    await trPost(env, 'tok_a', '/transactions/fx-journal', 'fx-b', { mode: 'FX_SETTLEMENT', legal_entity_id: b.e1, trans_currency: 'USD', trans_amount_minor: 100000, booked_rate: 120, settled_rate: 130, entry_date: '2026-06-15', settlement_direction: 'RECEIVABLE_COLLECTION' }),
    await trPost(env, 'tok_a', '/revalue', 'rv-b', { legal_entity_id: b.e1, as_of_date: '2026-06-30', positions: [{ account_code: '1100', currency: 'USD', foreign_balance_minor: 100000, carrying_functional_minor: 12000000, closing_rate: 130 }] }),
    await trPost(env, 'tok_a', '/treasury/accounts', 'acct-b-ent', { id: 'trac_A_x', account_name: 'x', legal_entity_id: b.e1 }),
    // Branch ids that belong only to B.
    await trPost(env, 'tok_a', '/treasury/accounts', 'acct-b-br', { id: 'trac_A_y', account_name: 'y', branch_id: 'br_b_only' }),
    await trPost(env, 'tok_a', '/transactions/fx-journal', 'fx-b-br', { mode: 'FX_SETTLEMENT', branch_id: 'br_b_only', trans_currency: 'USD', trans_amount_minor: 100000, booked_rate: 120, settled_rate: 130, entry_date: '2026-06-15', settlement_direction: 'RECEIVABLE_COLLECTION' }),
    await trPost(env, 'tok_a', '/revalue', 'rv-b-br', { branch_id: 'br_b_only', as_of_date: '2026-06-30', positions: [{ account_code: '1100', currency: 'USD', foreign_balance_minor: 100000, carrying_functional_minor: 12000000, closing_rate: 130 }] }),
    await trPost(env, 'tok_a', '/intercompany', 'ic-b-br', { source_entity_id: a.e1, target_entity_id: a.e2, source_branch_id: 'br_b_only', trans_currency: 'KES', trans_amount_minor: 100000, tx_date: '2026-06-15' }),
    // A liquidity item pointing at B's treasury account.
    await trPost(env, 'tok_a', '/treasury/liquidity-items', 'item-b-acct', { id: 'trliq_A_x', direction: 'INFLOW', counterparty_name: 'x', amount_minor: 1, due_date: '2026-07-01', treasury_account_id: b.acct }),
    // A parent entity that belongs to B.
    await trPost(env, 'tok_a', '/entities/currency', 'ent-b-parent', { id: 'ent_A_x', legal_name: 'x', parent_entity_id: b.e1 }),
  ];
  for (const r of denied) {
    assert.ok(r.status >= 400 && r.status < 500, `expected a 4xx denial, got ${r.status}: ${JSON.stringify(r.data).slice(0, 160)}`);
    noLeakB(r);
  }
  assert.deepEqual(trSnapshot(sqlite, 'biz_a'), beforeA, 'A must not gain journals, FX or intercompany rows from a denied request');
  assert.deepEqual(trSnapshot(sqlite, 'biz_b'), beforeB);

  // Allowed control: A can post intercompany between its own two entities.
  // New businesses have no 1195/2195 in their chart (see HANDOFF finding), so seed them for the control.
  await apiJson(env, 'tok_a', `${TR}/consolidated?period_ym=2026-06`); // creates A's chart of accounts lazily
  for (const [code, name, type, side] of [['1195', 'Intercompany Due-From', 'ASSET', 'DEBIT'], ['2195', 'Intercompany Due-To', 'LIABILITY', 'CREDIT']]) {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (business_id, account_code, name, account_type, normal_side, is_system, active, created_at, normal_balance, level, is_postable, updated_at)
         SELECT business_id, ?, ?, ?, ?, 0, 1, created_at, ?, level, 1, updated_at FROM coa_accounts WHERE business_id = 'biz_a' AND account_code = '4010'`
      )
      .run(code, name, type, side, side);
  }
  const own = await ic('ic-own', a.e1, a.e2);
  assert.ok([200, 201].includes(own.status), JSON.stringify(own.data));
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS c FROM intercompany_transactions WHERE business_id = 'biz_a'").get() as { c: number }).c, 1);
  assert.deepEqual(trSnapshot(sqlite, 'biz_b'), beforeB);
});

test('04B-3 treasury: overview and consolidated reads never include another tenant and refuse a business_id override', async () => {
  const { env } = makeTr();
  await seedTreasuryTenant(env, 'tok_a', 'A');
  await seedTreasuryTenant(env, 'tok_b', 'B');
  for (const path of [`${TR}/overview?period_ym=2026-06`, `${TR}/consolidated?period_ym=2026-06`]) {
    const r = await apiJson(env, 'tok_a', path);
    assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.data)}`);
    noLeakB(r);
    assert.ok(JSON.stringify(r.data).includes('SECRET-A'), `${path} should show A's own data`);
    const o = await apiJson(env, 'tok_a', `${path}&business_id=biz_b`);
    assert.equal(o.status, 403, `${path} override`);
  }
});

test('04B-3 treasury: a branch-scoped staff member is not given business-wide treasury write access', async () => {
  const { sqlite, env } = makeTr();
  await seedTreasuryTenant(env, 'tok_a', 'A');
  const nowIso = new Date().toISOString();
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at) VALUES ('biz_a', 'br_west', 'ent_biz_a', 'WEST', 'West', 0, 1, ?, ?)`).run(nowIso, nowIso);
  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_west', role: 'accountant' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'br_west' WHERE staff_id = 'stf_west'").run();
  const headers = await signStaffHeaders(env, { Authorization: 'Bearer tok_a', 'x-staff-id': 'stf_west' });
  const before = trSnapshot(sqlite, 'biz_a');
  const r = await apiJson(env, 'tok_a', `${TR}/treasury/accounts`, {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': 'west-acct' },
    body: { id: 'trac_main_branch', account_name: 'Main branch account', branch_id: 'main' },
  });
  // A branch-scoped member may either be refused outright or confined to its own branch.
  if (r.status === 201) {
    const row = sqlite.prepare("SELECT branch_id FROM treasury_accounts WHERE id = 'trac_main_branch'").get() as { branch_id: string };
    assert.equal(row.branch_id, 'br_west', 'a branch-scoped member must not create a treasury account in another branch');
  } else {
    assert.ok([403, 404].includes(r.status), `${r.status}: ${JSON.stringify(r.data)}`);
    assert.deepEqual(trSnapshot(sqlite, 'biz_a'), before);
  }
});
