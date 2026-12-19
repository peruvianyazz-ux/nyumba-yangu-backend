import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { releaseDueAccountingSchedules } from '../worker/modules/accountingClose/routes.ts';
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
// Task 04B-2: accounting resource-level isolation.
// Business A must never read or change Business B's records through an ID in the URL, and a
// branch-scoped staff member must not reach another branch's journals. Each denied case also checks
// that Business B's data is unchanged and not echoed back.
// ---------------------------------------------------------------------------------------------

type Env = Parameters<typeof workerApp.fetch>[1];

async function postJournal(env: Env, token: string, key: string, minor: number, branch?: string) {
  const res = await apiJson(env, token, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: {
      entry_date: '2026-06-10',
      source_type: 'MANUAL',
      source_id: key,
      memo: `memo-${key}`,
      ...(branch ? { branch_id: branch } : {}),
      lines: [
        { account_code: '1010', debit_minor: minor, credit_minor: 0 },
        { account_code: '4010', debit_minor: 0, credit_minor: minor },
      ],
    },
  });
  assert.equal(res.status, 201, `journal ${key}: ${JSON.stringify(res.data)}`);
  const posted = res.data.posted as { entry?: { id?: string } } | undefined;
  const id = String(posted?.entry?.id || '');
  assert.ok(id, `journal id missing in ${JSON.stringify(res.data)}`);
  return id;
}

function seedTwoTenants() {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'acc_a', token: 'tok_a', tier: 'enterprise' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'acc_b', token: 'tok_b', tier: 'enterprise' });
  return { sqlite, env };
}

function snapshot(sqlite: DatabaseSync, businessId: string) {
  const c = (sql: string) => (sqlite.prepare(sql).get(businessId) as { c: number }).c;
  return {
    journals: c('SELECT COUNT(*) AS c FROM journal_entries WHERE business_id = ?'),
    lines: c('SELECT COUNT(*) AS c FROM journal_lines WHERE business_id = ?'),
    reversed: c('SELECT COUNT(*) AS c FROM journal_entries WHERE business_id = ? AND reversed_by_journal_id IS NOT NULL'),
    accounts: c('SELECT COUNT(*) AS c FROM coa_accounts WHERE business_id = ?'),
    jobs: c('SELECT COUNT(*) AS c FROM jobs WHERE business_id = ?'),
  };
}

test('04B-2: journals by ID (read, reverse, clear suspense) never cross tenants', async () => {
  const { sqlite, env } = seedTwoTenants();
  const aId = await postJournal(env, 'tok_a', 'a-1111', 1111);
  const bId = await postJournal(env, 'tok_b', 'b-2222', 2222);
  const bBefore = snapshot(sqlite, 'biz_b');

  // Allowed: A reads its own journal.
  const own = await apiJson(env, 'tok_a', `/api/v2/accounting/gl/journals/${aId}`);
  assert.equal(own.status, 200);

  // Denied: A reads B's journal by ID. No B data in the response.
  const crossRead = await apiJson(env, 'tok_a', `/api/v2/accounting/gl/journals/${bId}`);
  assert.equal(crossRead.status, 404);
  assert.ok(!JSON.stringify(crossRead.data).includes('2222'));
  assert.ok(!JSON.stringify(crossRead.data).includes('b-2222'));

  // Denied: A reverses B's journal. B is unchanged.
  const crossReverse = await apiJson(env, 'tok_a', `/api/v2/accounting/journals/${bId}/reverse`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'x-rev-b' },
    body: { reason: 'attack' },
  });
  assert.ok([403, 404].includes(crossReverse.status), `reverse status ${crossReverse.status}`);
  assert.deepEqual(snapshot(sqlite, 'biz_b'), bBefore);

  // Denied: A clears suspense on B's journal. B is unchanged.
  const crossClear = await apiJson(env, 'tok_a', `/api/v2/accounting/journals/${bId}/clear-suspense`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'x-clear-b' },
    body: { clearing_account_code: '4010' },
  });
  assert.ok([403, 404].includes(crossClear.status), `clear status ${crossClear.status}`);
  assert.deepEqual(snapshot(sqlite, 'biz_b'), bBefore);

  // Allowed (control): A reverses its own journal; the reversal belongs to A only.
  const ownReverse = await apiJson(env, 'tok_a', `/api/v2/accounting/journals/${aId}/reverse`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'own-rev-a' },
    body: { reason: 'correction' },
  });
  assert.equal(ownReverse.status, 201);
  assert.deepEqual(snapshot(sqlite, 'biz_b'), bBefore);

  // Allowed: the same call with A's own non-suspense journal is a business rule error (not "not found"),
  // proving the route reached A's own record.
  const aId2 = await postJournal(env, 'tok_a', 'a-3333', 3333);
  const ownClear = await apiJson(env, 'tok_a', `/api/v2/accounting/journals/${aId2}/clear-suspense`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'own-clear-a' },
    body: { clearing_account_code: '4010' },
  });
  assert.notEqual(ownClear.status, 404);
  assert.ok(!JSON.stringify(ownClear.data).includes('b-2222'));
});

test('04B-2: GL drill-down by account code and period only returns the caller tenant data', async () => {
  const { env } = seedTwoTenants();
  await postJournal(env, 'tok_a', 'a-1111', 1111);
  await postJournal(env, 'tok_b', 'b-2222', 2222);

  const aPeriods = await apiJson(env, 'tok_a', '/api/v2/accounting/gl/accounts/1010/periods');
  assert.equal(aPeriods.status, 200);
  assert.ok(JSON.stringify(aPeriods.data).includes('1111'));
  assert.ok(!JSON.stringify(aPeriods.data).includes('2222'));

  const aJournals = await apiJson(env, 'tok_a', '/api/v2/accounting/gl/accounts/1010/periods/2026-06/journals');
  assert.equal(aJournals.status, 200);
  assert.ok(JSON.stringify(aJournals.data).includes('a-1111'));
  assert.ok(!JSON.stringify(aJournals.data).includes('b-2222'));

  // business_id override to another tenant is refused.
  const override = await apiJson(env, 'tok_a', '/api/v2/accounting/gl/accounts/1010/periods?business_id=biz_b');
  assert.equal(override.status, 403);
  assert.ok(!JSON.stringify(override.data).includes('2222'));
});

test('04B-2: chart of accounts edit and delete by code never cross tenants', async () => {
  const { sqlite, env } = seedTwoTenants();
  const createB = await apiJson(env, 'tok_b', '/api/v2/accounting/coa/accounts', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'coa-b-6999' },
    body: { account_code: '6999', name: 'B only account', account_type: 'EXPENSE', normal_side: 'DEBIT' },
  });
  assert.ok([200, 201].includes(createB.status), `create B: ${JSON.stringify(createB.data)}`);
  const bBefore = snapshot(sqlite, 'biz_b');
  const bName = (sqlite.prepare("SELECT name FROM coa_accounts WHERE business_id = 'biz_b' AND account_code = '6999'").get() as { name: string }).name;

  // Denied: A edits and deletes the code that exists only in B.
  const crossPatch = await apiJson(env, 'tok_a', '/api/v2/accounting/coa/accounts/6999', {
    method: 'PATCH',
    headers: { 'Idempotency-Key': 'x-patch-b' },
    body: { name: 'hijacked' },
  });
  assert.equal(crossPatch.status, 404, JSON.stringify(crossPatch.data));
  const crossDelete = await apiJson(env, 'tok_a', '/api/v2/accounting/coa/accounts/6999', {
    method: 'DELETE',
    headers: { 'Idempotency-Key': 'x-del-b' },
  });
  assert.equal(crossDelete.status, 404, JSON.stringify(crossDelete.data));
  assert.deepEqual(snapshot(sqlite, 'biz_b'), bBefore);
  assert.equal(
    (sqlite.prepare("SELECT name FROM coa_accounts WHERE business_id = 'biz_b' AND account_code = '6999'").get() as { name: string }).name,
    bName
  );

  // Allowed: A creates, edits and deletes its own account with the same code.
  const createA = await apiJson(env, 'tok_a', '/api/v2/accounting/coa/accounts', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'coa-a-6999' },
    body: { account_code: '6999', name: 'A account', account_type: 'EXPENSE', normal_side: 'DEBIT' },
  });
  assert.ok([200, 201].includes(createA.status));
  const ownPatch = await apiJson(env, 'tok_a', '/api/v2/accounting/coa/accounts/6999', {
    method: 'PATCH',
    headers: { 'Idempotency-Key': 'own-patch-a' },
    body: { name: 'A renamed' },
  });
  assert.equal(ownPatch.status, 200, JSON.stringify(ownPatch.data));
  assert.equal(
    (sqlite.prepare("SELECT name FROM coa_accounts WHERE business_id = 'biz_b' AND account_code = '6999'").get() as { name: string }).name,
    bName,
    "A's edit must not touch B's account with the same code"
  );
  const ownDelete = await apiJson(env, 'tok_a', '/api/v2/accounting/coa/accounts/6999', {
    method: 'DELETE',
    headers: { 'Idempotency-Key': 'own-del-a' },
  });
  assert.equal(ownDelete.status, 200, JSON.stringify(ownDelete.data));
  assert.deepEqual(snapshot(sqlite, 'biz_b'), bBefore);
});

test('04B-2: recurring template schedule and close provisions by ID never cross tenants', async () => {
  const { sqlite, env } = seedTwoTenants();
  const mk = (token: string, key: string) =>
    apiJson(env, token, '/api/v2/accounting/recurring', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: {
        name: `tpl-${key}`,
        frequency: 'MONTHLY',
        next_run_date: '2026-07-01',
        lines: [
          { account_code: '1010', debit_minor: 500, credit_minor: 0 },
          { account_code: '4010', debit_minor: 0, credit_minor: 500 },
        ],
      },
    });
  const tplA = await mk('tok_a', 'rec-a');
  const tplB = await mk('tok_b', 'rec-b');
  assert.ok([200, 201].includes(tplA.status), JSON.stringify(tplA.data));
  assert.ok([200, 201].includes(tplB.status), JSON.stringify(tplB.data));
  const idOf = (r: { data: Record<string, unknown> }) =>
    String(((r.data.template || r.data) as Record<string, unknown>).id || r.data.template_id || '');
  const idA = idOf(tplA);
  const idB = idOf(tplB);
  assert.ok(idA && idB);
  const bJobs = snapshot(sqlite, 'biz_b').jobs;

  const cross = await apiJson(env, 'tok_a', `/api/v2/accounting/recurring/${idB}/schedule`, { method: 'POST', body: {} });
  assert.equal(cross.status, 404);
  assert.equal(snapshot(sqlite, 'biz_b').jobs, bJobs);

  const own = await apiJson(env, 'tok_a', `/api/v2/accounting/recurring/${idA}/schedule`, { method: 'POST', body: {} });
  assert.equal(own.status, 200);
  assert.equal(snapshot(sqlite, 'biz_b').jobs, bJobs);

  const crossProvision = await apiJson(env, 'tok_a', '/api/v2/accounting/close/provisions/prov_does_not_belong/move', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'prov-x' },
    body: { to_account_code: '4010' },
  });
  assert.ok([403, 404, 400].includes(crossProvision.status));
  assert.ok(!JSON.stringify(crossProvision.data).includes('biz_b'));
});

test('04B-2: a branch-scoped manager cannot read or reverse another branch journal', async () => {
  const { sqlite, env } = seedTwoTenants();
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES ('biz_a', 'br_west', 'ent_biz_a', 'WEST', 'West', 0, 1, ?, ?)`
    )
    .run(nowIso, nowIso);
  const mainJournal = await postJournal(env, 'tok_a', 'a-main', 1234, 'main');
  const westJournal = await postJournal(env, 'tok_a', 'a-west', 5678, 'br_west');

  // Positive control: a business-wide manager can read both branches' journals.
  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_biz', role: 'manager' });
  const bizHeaders = await signStaffHeaders(env, { Authorization: 'Bearer tok_a', 'x-staff-id': 'stf_biz' });
  for (const id of [mainJournal, westJournal]) {
    const r = await apiJson(env, 'tok_a', `/api/v2/accounting/gl/journals/${id}`, { headers: bizHeaders });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }

  // A manager assigned only to br_west must not reach the main branch's journal.
  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_west', role: 'manager' });
  sqlite
    .prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'br_west' WHERE staff_id = 'stf_west'")
    .run();
  const staffHeaders = await signStaffHeaders(env, { Authorization: 'Bearer tok_a', 'x-staff-id': 'stf_west' });
  const call = (path: string, init: { method?: string; body?: unknown; extra?: Record<string, string> } = {}) =>
    apiJson(env, 'tok_a', path, { method: init.method, body: init.body, headers: { ...staffHeaders, ...(init.extra || {}) } });

  const other = await call(`/api/v2/accounting/gl/journals/${mainJournal}`);
  assert.ok([403, 404].includes(other.status), `other branch read ${other.status}`);
  assert.ok(!JSON.stringify(other.data).includes('a-main'));

  const reverseOther = await call(`/api/v2/accounting/journals/${mainJournal}/reverse`, {
    method: 'POST',
    body: { reason: 'branch attack' },
    extra: { 'Idempotency-Key': 'branch-rev' },
  });
  assert.ok([403, 404].includes(reverseOther.status), `other branch reverse ${reverseOther.status}`);
  assert.equal(
    (sqlite.prepare('SELECT COUNT(*) AS c FROM journal_entries WHERE business_id = ? AND reversed_by_journal_id IS NOT NULL').get('biz_a') as { c: number }).c,
    0
  );
});


test('04B-2: accounting COA, periods, suspense, recurring and integrity routes stay within verified business context', async () => {
  const { sqlite, env } = seedTwoTenants();

  for (const [token, businessId] of [['tok_a', 'biz_a'], ['tok_b', 'biz_b']] as const) {
    const coaRead = await apiJson(env, token, '/api/v2/accounting/coa');
    assert.equal(coaRead.status, 200);
    assert.equal(coaRead.data.business_id, businessId);

    const createAccount = await apiJson(env, token, '/api/v2/accounting/coa', {
      method: 'POST',
      headers: { 'Idempotency-Key': `coa-${businessId}` },
      body: {
        account_code: '98765',
        name: `Tenant ${businessId} Account`,
        account_type: 'ASSET',
        normal_side: 'DEBIT',
      },
    });
    assert.equal(createAccount.status, 200, JSON.stringify(createAccount.data));

    const lock = await apiJson(env, token, '/api/v2/accounting/periods/lock', {
      method: 'POST',
      headers: { 'Idempotency-Key': `period-${businessId}` },
      body: { period_ym: '2026-12', status: 'LOCKED', reason: `Close ${businessId}` },
    });
    assert.equal(lock.status, 200, JSON.stringify(lock.data));

    const integrity = await apiJson(env, token, '/api/v2/accounting/integrity/check', {
      method: 'POST',
      headers: { 'Idempotency-Key': `integrity-${businessId}` },
      body: { period_ym: '2026-12' },
    });
    assert.equal(integrity.status, 200, JSON.stringify(integrity.data));

    for (const path of [
      '/api/v2/accounting/periods',
      '/api/v2/accounting/suspense',
      '/api/v2/accounting/recurring',
      '/api/v2/accounting/integrity/runs',
    ]) {
      const read = await apiJson(env, token, path);
      assert.equal(read.status, 200, `${businessId} ${path}: ${JSON.stringify(read.data)}`);
      assert.equal(read.data.business_id, businessId);
    }
  }

  const accounts = sqlite.prepare(
    'SELECT business_id, name FROM coa_accounts WHERE account_code = ? ORDER BY business_id'
  ).all('98765') as Array<{ business_id: string; name: string }>;
  assert.deepEqual(accounts.map((r) => ({ ...r })), [
    { business_id: 'biz_a', name: 'Tenant biz_a Account' },
    { business_id: 'biz_b', name: 'Tenant biz_b Account' },
  ]);

  const periods = sqlite.prepare(
    'SELECT business_id, status, lock_reason FROM accounting_periods WHERE period_ym = ? ORDER BY business_id'
  ).all('2026-12') as Array<{ business_id: string; status: string; lock_reason: string }>;
  assert.deepEqual(periods.map((r) => ({ ...r })), [
    { business_id: 'biz_a', status: 'LOCKED', lock_reason: 'Close biz_a' },
    { business_id: 'biz_b', status: 'LOCKED', lock_reason: 'Close biz_b' },
  ]);

  const spoofedPeriod = await apiJson(env, 'tok_a', '/api/v2/accounting/periods/lock', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'period-cross-tenant' },
    body: { business_id: 'biz_b', period_ym: '2027-01', status: 'LOCKED' },
  });
  assert.equal(spoofedPeriod.status, 403);
  assert.equal(
    (sqlite.prepare('SELECT COUNT(*) AS c FROM accounting_periods WHERE business_id = ? AND period_ym = ?')
      .get('biz_b', '2027-01') as { c: number }).c,
    0
  );
});


test('04B-2: COA templates, details, roles, CSV import and export remain tenant-scoped', async () => {
  const { sqlite, env } = seedTwoTenants();

  const templates = await apiJson(env, 'tok_a', '/api/v2/accounting/coa/templates');
  assert.equal(templates.status, 200);
  assert.ok((templates.data.templates as Array<Record<string, unknown>>).length > 0);

  for (const [token, businessId, accountName] of [
    ['tok_a', 'biz_a', 'A Exported Account'],
    ['tok_b', 'biz_b', 'B Exported Account'],
  ] as const) {
    const create = await apiJson(env, token, '/api/v2/accounting/coa', {
      method: 'POST',
      headers: { 'Idempotency-Key': `coa-export-${businessId}` },
      body: {
        account_code: '98766',
        name: accountName,
        account_type: 'ASSET',
        normal_side: 'DEBIT',
      },
    });
    assert.equal(create.status, 200, JSON.stringify(create.data));

    const details = await apiJson(env, token, '/api/v2/accounting/coa/details');
    assert.equal(details.status, 200);
    assert.equal(details.data.business_id, businessId);
    assert.ok((details.data.coa as Array<{ account_code: string }>).some((row) => row.account_code === '98766'));

    const roles = await apiJson(env, token, '/api/v2/accounting/coa/system-roles', {
      method: 'PUT',
      headers: { 'Idempotency-Key': 'same-system-role-key' },
      body: { roles: { cash: '1010' } },
    });
    assert.equal(roles.status, 200, JSON.stringify(roles.data));
    assert.equal(roles.data.business_id, businessId);
  }

  const roleRows = sqlite.prepare(
    'SELECT business_id, account_code FROM coa_system_roles WHERE role_key = ? ORDER BY business_id'
  ).all('cash') as Array<{ business_id: string; account_code: string }>;
  assert.deepEqual(roleRows.map((r) => ({ ...r })), [
    { business_id: 'biz_a', account_code: '1010' },
    { business_id: 'biz_b', account_code: '1010' },
  ]);

  const bBeforeTemplate = (sqlite.prepare(
    'SELECT COUNT(*) AS c FROM coa_accounts WHERE business_id = ?'
  ).get('biz_b') as { c: number }).c;
  const applyA = await apiJson(env, 'tok_a', '/api/v2/accounting/coa/apply-template', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'apply-template-a' },
    body: { business_type: 'retail_duka' },
  });
  assert.equal(applyA.status, 200, JSON.stringify(applyA.data));
  assert.equal(applyA.data.business_id, 'biz_a');
  assert.equal(
    (sqlite.prepare('SELECT COUNT(*) AS c FROM coa_accounts WHERE business_id = ?')
      .get('biz_b') as { c: number }).c,
    bBeforeTemplate
  );

  const exportA = await workerApp.fetch(
    new Request('https://example.workers.dev/api/v2/accounting/coa/export.csv', {
      headers: { Authorization: 'Bearer tok_a' },
    }),
    env
  );
  const exportB = await workerApp.fetch(
    new Request('https://example.workers.dev/api/v2/accounting/coa/export.csv', {
      headers: { Authorization: 'Bearer tok_b' },
    }),
    env
  );
  assert.equal(exportA.status, 200);
  assert.equal(exportB.status, 200);
  const csvA = await exportA.text();
  const csvB = await exportB.text();
  assert.ok(csvA.includes('A Exported Account'));
  assert.ok(!csvA.includes('B Exported Account'));
  assert.ok(csvB.includes('B Exported Account'));
  assert.ok(!csvB.includes('A Exported Account'));

  const importA = await apiJson(env, 'tok_a', '/api/v2/accounting/coa/import-csv', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'coa-csv-import-a' },
    body: { csv_text: csvA.replace('A Exported Account', 'A Imported Account') },
  });
  assert.equal(importA.status, 200, JSON.stringify(importA.data));
  assert.equal(
    (sqlite.prepare('SELECT name FROM coa_accounts WHERE business_id = ? AND account_code = ?')
      .get('biz_a', '98766') as { name: string }).name,
    'A Imported Account'
  );
  assert.equal(
    (sqlite.prepare('SELECT name FROM coa_accounts WHERE business_id = ? AND account_code = ?')
      .get('biz_b', '98766') as { name: string }).name,
    'B Exported Account'
  );
});


test('04B-2: accounting close read models and rules are isolated by business', async () => {
  const { sqlite, env } = seedTwoTenants();
  const readPaths = [
    '/api/v2/accounting/close/overview?period_ym=2026-12',
    '/api/v2/accounting/close/checklist?period_ym=2026-12',
    '/api/v2/accounting/close/prior-period-adjustments',
    '/api/v2/accounting/close/schedules',
    '/api/v2/accounting/close/provisions',
    '/api/v2/accounting/close/equity',
  ];

  for (const [token, businessId] of [['tok_a', 'biz_a'], ['tok_b', 'biz_b']] as const) {
    for (const path of readPaths) {
      const read = await apiJson(env, token, path);
      assert.equal(read.status, 200, `${businessId} ${path}: ${JSON.stringify(read.data)}`);
      assert.equal(read.data.business_id, businessId);
    }

    const rule = await apiJson(env, token, '/api/v2/accounting/close/rules', {
      method: 'POST',
      headers: { 'Idempotency-Key': `close-rule-${businessId}` },
      body: {
        rule_code: 'TEST_CASH_BUFFER',
        rule_name: `Cash buffer ${businessId}`,
        numeric_value: businessId === 'biz_a' ? 1000 : 2000,
        effective_from: '2026-01-01',
      },
    });
    assert.equal(rule.status, 200, JSON.stringify(rule.data));
    assert.equal(rule.data.business_id, businessId);
  }

  const rules = sqlite.prepare(
    'SELECT business_id, numeric_value FROM accounting_close_rules WHERE rule_code = ? ORDER BY business_id'
  ).all('TEST_CASH_BUFFER') as Array<{ business_id: string; numeric_value: number }>;
  assert.deepEqual(rules.map((r) => ({ ...r })), [
    { business_id: 'biz_a', numeric_value: 1000 },
    { business_id: 'biz_b', numeric_value: 2000 },
  ]);

  const spoof = await apiJson(env, 'tok_a', '/api/v2/accounting/close/rules', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'close-rule-spoof' },
    body: {
      business_id: 'biz_b',
      rule_code: 'FOREIGN_RULE',
      rule_name: 'Foreign rule',
      numeric_value: 1,
    },
  });
  assert.equal(spoof.status, 403);
  assert.equal(
    (sqlite.prepare('SELECT COUNT(*) AS c FROM accounting_close_rules WHERE business_id = ? AND rule_code = ?')
      .get('biz_b', 'FOREIGN_RULE') as { c: number }).c,
    0
  );
});


test('04B-2: accounting schedules, provisions and equity writes stay tenant-bound', async () => {
  const { sqlite, env } = seedTwoTenants();

  for (const [token, businessId] of [['tok_a', 'biz_a'], ['tok_b', 'biz_b']] as const) {
    const coa = await apiJson(env, token, '/api/v2/accounting/coa');
    assert.equal(coa.status, 200);

    const schedule = await apiJson(env, token, '/api/v2/accounting/close/schedules', {
      method: 'POST',
      headers: { 'Idempotency-Key': `schedule-${businessId}` },
      body: {
        schedule_type: 'ACCRUAL',
        title: `Accrual ${businessId}`,
        total_minor: 12000,
        start_period_ym: '2026-12',
        periods_total: 2,
        cadence: 'monthly',
        release_day: 28,
      },
    });
    assert.equal(schedule.status, 201, JSON.stringify(schedule.data));
    assert.equal(schedule.data.business_id, businessId);

    const release = await apiJson(env, token, '/api/v2/accounting/close/schedules/release-due', {
      method: 'POST',
      headers: { 'Idempotency-Key': `release-${businessId}` },
      body: { as_of_date: '2026-12-01' },
    });
    assert.equal(release.status, 200, JSON.stringify(release.data));
    assert.equal(release.data.business_id, businessId);

    const provision = await apiJson(env, token, '/api/v2/accounting/close/provisions', {
      method: 'POST',
      headers: { 'Idempotency-Key': `provision-${businessId}` },
      body: {
        kind: 'CONTINGENT_ASSET',
        title: `Contingent asset ${businessId}`,
        amount_minor: 50000,
        probability_bps: 1000,
        effective_date: '2026-12-01',
      },
    });
    assert.equal(provision.status, 201, JSON.stringify(provision.data));
    assert.equal(provision.data.business_id, businessId);

    const equity = await apiJson(env, token, '/api/v2/accounting/close/equity', {
      method: 'POST',
      headers: { 'Idempotency-Key': `equity-${businessId}` },
      body: {
        tx_type: 'CAPITAL_CONTRIBUTION',
        amount_minor: 10000,
        tx_date: '2026-12-16',
        stakeholder_name: businessId,
      },
    });
    assert.equal(equity.status, 201, JSON.stringify(equity.data));
    assert.equal(equity.data.business_id, businessId);
  }

  for (const [token, businessId, foreignId] of [
    ['tok_a', 'biz_a', 'biz_b'],
    ['tok_b', 'biz_b', 'biz_a'],
  ] as const) {
    const schedules = await apiJson(env, token, '/api/v2/accounting/close/schedules');
    const provisions = await apiJson(env, token, '/api/v2/accounting/close/provisions');
    const equity = await apiJson(env, token, '/api/v2/accounting/close/equity');
    assert.equal(schedules.data.business_id, businessId);
    assert.equal(provisions.data.business_id, businessId);
    assert.equal(equity.data.business_id, businessId);
    assert.ok(!(schedules.data.schedules as Array<{ title: string }>).some((r) => r.title.includes(foreignId)));
    assert.ok(!(provisions.data.provisions as Array<{ title: string }>).some((r) => r.title.includes(foreignId)));
    assert.ok(!(equity.data.transactions as Array<{ stakeholder_name: string }>).some((r) => r.stakeholder_name === foreignId));
  }

  for (const table of ['accounting_schedules', 'provisions', 'equity_transactions']) {
    const rows = sqlite.prepare(`SELECT business_id, COUNT(*) AS c FROM ${table} GROUP BY business_id ORDER BY business_id`)
      .all() as Array<{ business_id: string; c: number }>;
    assert.deepEqual(rows.map((r) => ({ ...r })), [
      { business_id: 'biz_a', c: 1 },
      { business_id: 'biz_b', c: 1 },
    ], table);
  }
});


test('04B-2: daily, monthly and annual closes are recorded only for the authenticated business', async () => {
  const { sqlite, env } = seedTwoTenants();

  for (const [token, businessId] of [['tok_a', 'biz_a'], ['tok_b', 'biz_b']] as const) {
    const daily = await apiJson(env, token, '/api/v2/accounting/close/daily', {
      method: 'POST',
      headers: { 'Idempotency-Key': `daily-${businessId}` },
      body: {
        close_date: '2026-12-16',
        branch_id: 'main',
        force_override: true,
        notes: `Daily close ${businessId}`,
      },
    });
    assert.equal(daily.status, 201, JSON.stringify(daily.data));
    assert.equal(daily.data.business_id, businessId);

    const monthly = await apiJson(env, token, '/api/v2/accounting/close/monthly', {
      method: 'POST',
      headers: { 'Idempotency-Key': `monthly-${businessId}` },
      body: {
        period_ym: '2026-12',
        target_status: 'LOCKED',
        force_override: true,
      },
    });
    assert.equal(monthly.status, 200, JSON.stringify(monthly.data));
    assert.equal(monthly.data.business_id, businessId);

    const annual = await apiJson(env, token, '/api/v2/accounting/close/annual', {
      method: 'POST',
      headers: { 'Idempotency-Key': `annual-${businessId}` },
      body: { fiscal_year: 2026, force_override: true },
    });
    assert.equal(annual.status, 201, JSON.stringify(annual.data));
    assert.equal(annual.data.business_id, businessId);
  }

  for (const table of ['daily_closes', 'annual_closes']) {
    const rows = sqlite.prepare(`SELECT business_id, COUNT(*) AS c FROM ${table} GROUP BY business_id ORDER BY business_id`)
      .all() as Array<{ business_id: string; c: number }>;
    assert.deepEqual(rows.map((r) => ({ ...r })), [
      { business_id: 'biz_a', c: 1 },
      { business_id: 'biz_b', c: 1 },
    ], table);
  }
  const periodRows = sqlite.prepare(
    'SELECT business_id, status FROM accounting_periods WHERE period_ym = ? ORDER BY business_id'
  ).all('2026-12') as Array<{ business_id: string; status: string }>;
  assert.deepEqual(periodRows.map((r) => ({ ...r })), [
    { business_id: 'biz_a', status: 'LOCKED' },
    { business_id: 'biz_b', status: 'LOCKED' },
  ]);
});


test('04B-2: inter-branch journals require authorization for both participating branches', async () => {
  const { sqlite, env } = seedTwoTenants();
  const nowIso = new Date().toISOString();
  sqlite.prepare(
    `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
     VALUES ('biz_a', 'br_west', 'ent_biz_a', 'WEST', 'West', 0, 1, ?, ?)`
  ).run(nowIso, nowIso);

  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_west_interbranch', role: 'accountant' });
  sqlite.prepare(
    "UPDATE role_assignments SET scope_type = 'branch', scope_id = 'br_west' WHERE staff_id = ?"
  ).run('stf_west_interbranch');
  const headers = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_west_interbranch',
  });
  const beforeA = snapshot(sqlite, 'biz_a');
  const beforeB = snapshot(sqlite, 'biz_b');

  const denied = await apiJson(env, 'tok_a', '/api/v2/accounting/journals/inter-branch', {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': 'interbranch-cross-scope' },
    body: {
      from_branch_id: 'br_west',
      to_branch_id: 'main',
      transfer_id: 'transfer-cross-scope',
      amount_minor: 5000,
      from_account_code: '1010',
      to_account_code: '1010',
    },
  });
  assert.equal(denied.status, 403, JSON.stringify(denied.data));
  assert.deepEqual(snapshot(sqlite, 'biz_a'), beforeA);
  assert.deepEqual(snapshot(sqlite, 'biz_b'), beforeB);
});


test('04B-2: prior-period adjustment journals are posted only to the authenticated business', async () => {
  const { sqlite, env } = seedTwoTenants();

  for (const [token, businessId] of [['tok_a', 'biz_a'], ['tok_b', 'biz_b']] as const) {
    const coa = await apiJson(env, token, '/api/v2/accounting/coa');
    assert.equal(coa.status, 200);

    const adjustment = await apiJson(env, token, '/api/v2/accounting/close/prior-period-adjustments', {
      method: 'POST',
      headers: { 'Idempotency-Key': `ppa-${businessId}` },
      body: {
        target_period_ym: '2026-11',
        adjustment_date: '2026-12-16',
        adjustment_type: 'PRIOR_PERIOD_CORRECTION',
        debit_account_code: '1010',
        credit_account_code: '3010',
        amount_minor: 2500,
        description: `Correction ${businessId}`,
      },
    });
    assert.equal(adjustment.status, 201, JSON.stringify(adjustment.data));
    assert.equal(adjustment.data.business_id, businessId);
  }

  const rows = sqlite.prepare(
    'SELECT business_id, description FROM prior_period_adjustments ORDER BY business_id'
  ).all() as Array<{ business_id: string; description: string }>;
  assert.deepEqual(rows.map((r) => ({ ...r })), [
    { business_id: 'biz_a', description: 'Correction biz_a' },
    { business_id: 'biz_b', description: 'Correction biz_b' },
  ]);

  const beforeB = snapshot(sqlite, 'biz_b');
  const spoofed = await apiJson(env, 'tok_a', '/api/v2/accounting/close/prior-period-adjustments', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'ppa-cross-tenant-spoof' },
    body: {
      business_id: 'biz_b',
      target_period_ym: '2026-11',
      adjustment_date: '2026-12-16',
      adjustment_type: 'PRIOR_PERIOD_CORRECTION',
      debit_account_code: '1010',
      credit_account_code: '3010',
      amount_minor: 2500,
      description: 'Foreign tenant correction',
    },
  });
  assert.equal(spoofed.status, 403);
  assert.deepEqual(snapshot(sqlite, 'biz_b'), beforeB);
  assert.equal(
    (sqlite.prepare('SELECT COUNT(*) AS c FROM prior_period_adjustments WHERE business_id = ? AND description = ?')
      .get('biz_b', 'Foreign tenant correction') as { c: number }).c,
    0
  );
});


test('accounting schedule release derives next pending line in its atomic schedule update', () => {
  const source = readFileSync(
    new URL('../worker/modules/accountingClose/routes.ts', import.meta.url),
    'utf8'
  );
  const start = source.indexOf('export async function releaseDueAccountingSchedules');
  const end = source.indexOf('\nexport const accountingCloseModule', start);
  assert.ok(start >= 0 && end > start);
  const implementation = source.slice(start, end);

  assert.match(implementation, /UPDATE accounting_schedules[\s\S]*SELECT l\.release_date/);
  assert.match(implementation, /status = CASE[\s\S]*EXISTS \([\s\S]*accounting_schedule_lines/);
  assert.equal(
    implementation.includes('SELECT release_date FROM accounting_schedule_lines'),
    false,
    'schedule release must not perform one next-line SELECT per posted line'
  );
  assert.match(
    implementation,
    /ROW_NUMBER\(\) OVER \(PARTITION BY l\.schedule_id/,
    'bulk schedule release must cap due lines per schedule in one bounded read per ID chunk'
  );
});


test('bulk accounting schedule release reads selected schedules in 80-ID D1 chunks', async () => {
  const calls: Array<{ sql: string; bindings: unknown[] }> = [];
  const db = {
    prepare(sql: string) {
      const statement = {
        bindings: [] as unknown[],
        bind(...values: unknown[]) {
          this.bindings = values;
          return this;
        },
        async all<T>() {
          calls.push({ sql, bindings: this.bindings });
          return { results: [] as T[] };
        },
      };
      return statement;
    },
  } as unknown as Parameters<typeof releaseDueAccountingSchedules>[0];

  const scheduleIds = Array.from({ length: 161 }, (_, index) => `schedule_${index}`);
  const result = await releaseDueAccountingSchedules(db, {
    businessId: 'biz_schedule_batch',
    asOfDate: '2026-12-19',
    scheduleIds,
  });

  assert.equal(result.released_count, 0);
  assert.equal(calls.length, 3, '161 schedule IDs should require only three bounded reads');
  assert.deepEqual(calls.map((call) => call.bindings.length), [83, 83, 4]);
  assert.ok(calls.every((call) => call.sql.includes('ROW_NUMBER() OVER (PARTITION BY l.schedule_id')));
  assert.ok(calls.every((call) => call.bindings.at(-1) === 10));
});
