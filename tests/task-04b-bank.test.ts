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
// Task 04B-3 / G3: bank reconciliation resource-level isolation.
// Business A must not match, unmatch, post journals for, sign off, or overwrite rules of
// Business B by passing B's IDs. Every denied case checks B is unchanged and not echoed back.
// ---------------------------------------------------------------------------------------------

type BankEnv = Parameters<typeof workerApp.fetch>[1];

function bankPost(env: BankEnv, token: string, path: string, key: string, body: unknown, extra: Record<string, string> = {}) {
  return apiJson(env, token, path, { method: 'POST', headers: { 'Idempotency-Key': key, ...extra }, body });
}

function bankSnapshot(sqlite: DatabaseSync, businessId: string) {
  const c = (sql: string) => (sqlite.prepare(sql).get(businessId) as { c: number }).c;
  return {
    lines: JSON.parse(
      JSON.stringify(
        sqlite
          .prepare(
            'SELECT id, match_status, matched_journal_id, matched_journal_line_id, matched_c2b_trans_id FROM bank_statement_lines WHERE business_id = ? ORDER BY id'
          )
          .all(businessId)
      )
    ),
    rules: JSON.parse(
      JSON.stringify(
        sqlite
          .prepare(
            'SELECT id, rule_code, rule_name, numeric_value, effective_from, verification_status, note FROM bank_reconciliation_rules WHERE business_id = ? ORDER BY id'
          )
          .all(businessId)
      )
    ),
    journals: c('SELECT COUNT(*) AS c FROM journal_entries WHERE business_id = ?'),
    signoffs: c('SELECT COUNT(*) AS c FROM bank_reconciliation_signoffs WHERE business_id = ?'),
  };
}

async function postJournalFor(env: BankEnv, token: string, key: string, minor: number) {
  const res = await apiJson(env, token, '/api/v2/accounting/journals', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: {
      entry_date: '2026-06-10',
      source_type: 'MANUAL',
      source_id: key,
      memo: `SECRET-${key}`,
      lines: [
        { account_code: '1030', debit_minor: minor, credit_minor: 0 },
        { account_code: '4010', debit_minor: 0, credit_minor: minor },
      ],
    },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return String((res.data.posted as { entry: { id: string } }).entry.id);
}

async function seedBankTenant(sqlite: DatabaseSync, env: BankEnv, token: string, uid: string, tag: string, minor: number) {
  const journalId = await postJournalFor(env, token, `bank-${tag}`, minor);
  const journalLineId = (
    sqlite
      .prepare("SELECT id FROM journal_lines WHERE business_id = ? AND journal_id = ? AND account_code = '1030'")
      .get(uid, journalId) as { id: string }
  ).id;
  const imp = await bankPost(env, token, '/api/v2/bank-reconciliation/import', `imp-${tag}`, {
    account_code: '1030',
    file_name: `SECRET-${tag}.csv`,
    lines: [
      { tx_date: '2026-06-10', direction: 'CREDIT', amount_minor: minor, description: `SECRET-${tag}-DEPOSIT`, external_ref: `ref-${tag}-1` },
      { tx_date: '2026-06-12', direction: 'DEBIT', amount_minor: 4321, description: `SECRET-${tag}-BANK FEE`, external_ref: `ref-${tag}-2` },
    ],
  });
  assert.equal(imp.status, 201, JSON.stringify(imp.data));
  const lines = sqlite
    .prepare('SELECT id, direction FROM bank_statement_lines WHERE business_id = ? ORDER BY line_no')
    .all(uid) as Array<{ id: string; direction: string }>;
  assert.equal(lines.length, 2);
  return { journalId, journalLineId, depositLineId: lines[0].id, feeLineId: lines[1].id };
}

test('04B-3 bank: match, unmatch, journal posting, auto-match and sign-off never cross tenants', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'bk_a', token: 'tok_a', tier: 'enterprise' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'bk_b', token: 'tok_b', tier: 'enterprise' });
  const a = await seedBankTenant(sqlite, env, 'tok_a', 'biz_a', 'A', 111100);
  const b = await seedBankTenant(sqlite, env, 'tok_b', 'biz_b', 'B', 222200);
  const noLeak = (r: { data: unknown }) => {
    const text = JSON.stringify(r.data);
    assert.ok(!text.includes('SECRET-B'), `leaked B data: ${text.slice(0, 200)}`);
  };

  // Give B a matched line so "unmatch" has something real to attack.
  const bMatch = await bankPost(env, 'tok_b', '/api/v2/bank-reconciliation/manual-match', 'b-match', {
    statement_line_id: b.depositLineId,
    target_type: 'JOURNAL_LINE',
    journal_line_id: b.journalLineId,
  });
  assert.equal(bMatch.status, 200, JSON.stringify(bMatch.data));
  // And a C2B pool row owned by B on the M-Pesa account.
  sqlite
    .prepare(
      `INSERT INTO mpesa_c2b_pool (trans_id, uid, short_code, amount, bill_ref, payer_name, msisdn, trans_time, status, received_at)
       VALUES ('c2b_belongs_to_b', 'biz_b', '123456', 99, 'SECRET-B-REF', 'SECRET-B-PAYER', '254700000009', '20260610120000', 'UNCLAIMED', ?)`
    )
    .run(new Date().toISOString());
  const bBefore = bankSnapshot(sqlite, 'biz_b');
  const c2bBefore = sqlite.prepare("SELECT status, claimed_receipt_id FROM mpesa_c2b_pool WHERE trans_id = 'c2b_belongs_to_b'").get();

  // manual-match: B's statement line, and A's line pointed at B's journal line.
  const m1 = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/manual-match', 'x-m1', {
    statement_line_id: b.feeLineId,
    target_type: 'JOURNAL_LINE',
    journal_line_id: a.journalLineId,
  });
  assert.equal(m1.status, 404);
  noLeak(m1);
  const m2 = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/manual-match', 'x-m2', {
    statement_line_id: a.depositLineId,
    target_type: 'JOURNAL_LINE',
    journal_line_id: b.journalLineId,
  });
  assert.equal(m2.status, 404);
  noLeak(m2);

  // unmatch and create-journal on B's lines.
  const un = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/unmatch', 'x-un', { statement_line_id: b.depositLineId });
  assert.equal(un.status, 404);
  noLeak(un);
  const cj = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/create-journal', 'x-cj', {
    statement_line_id: b.feeLineId,
    kind: 'BANK_FEE',
  });
  assert.equal(cj.status, 404);
  noLeak(cj);

  // auto-match by A (with C2B claiming) must not touch B's lines or B's pool.
  const am = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/auto-match', 'x-am', {
    account_code: '1030',
    period_ym: '2026-06',
    claim_c2b_pool: true,
  });
  assert.equal(am.status, 200, JSON.stringify(am.data));
  noLeak(am);
  const amMpesa = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/auto-match', 'x-am2', {
    account_code: '1020',
    period_ym: '2026-06',
    claim_c2b_pool: true,
  });
  noLeak(amMpesa);

  // sign-off by A is recorded for A only.
  const so = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/sign-off', 'x-so', {
    account_code: '1030',
    period_ym: '2026-06',
    statement_closing_minor: 0,
  });
  noLeak(so);

  assert.deepEqual(bankSnapshot(sqlite, 'biz_b'), { ...bBefore, signoffs: bBefore.signoffs });
  assert.deepEqual(
    sqlite.prepare("SELECT status, claimed_receipt_id FROM mpesa_c2b_pool WHERE trans_id = 'c2b_belongs_to_b'").get(),
    c2bBefore
  );

  // A manual match against B's C2B pool row is refused too.
  const m3 = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/manual-match', 'x-m3', {
    statement_line_id: a.depositLineId,
    target_type: 'C2B_POOL',
    c2b_trans_id: 'c2b_belongs_to_b',
  });
  assert.ok(m3.status >= 400);
  noLeak(m3);
  assert.deepEqual(
    sqlite.prepare("SELECT status, claimed_receipt_id FROM mpesa_c2b_pool WHERE trans_id = 'c2b_belongs_to_b'").get(),
    c2bBefore
  );

  // Reads for A never show B's data; business_id override is refused.
  for (const path of [
    '/api/v2/bank-reconciliation/summary?account_code=1030&period_ym=2026-06',
    '/api/v2/bank-reconciliation/unreconciled-report?account_code=1030&period_ym=2026-06',
    '/api/v2/bank-reconciliation/unreconciled-report?account_code=1020&period_ym=2026-06',
  ]) {
    const r = await apiJson(env, 'tok_a', path);
    assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.data)}`);
    noLeak(r);
  }
  const override = await apiJson(env, 'tok_a', '/api/v2/bank-reconciliation/summary?business_id=biz_b&account_code=1030&period_ym=2026-06');
  assert.equal(override.status, 403);

  // Allowed controls: A can match, unmatch and post a fee journal on its own lines.
  // Fee expense account used by create-journal: clone an existing postable account for biz_a.
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO coa_accounts (business_id, account_code, name, account_type, normal_side, is_system, active, created_at, normal_balance, level, is_postable, updated_at)
       SELECT business_id, '5270', 'Bank charges', 'EXPENSE', 'DEBIT', 0, 1, created_at, 'DEBIT', level, 1, updated_at
       FROM coa_accounts WHERE business_id = 'biz_a' AND account_code = '4010'`
    )
    .run();
  const ownUnmatch = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/unmatch', 'own-u', { statement_line_id: a.depositLineId });
  assert.equal(ownUnmatch.status, 200, JSON.stringify(ownUnmatch.data));
  const ownMatch = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/manual-match', 'own-m', {
    statement_line_id: a.depositLineId,
    target_type: 'JOURNAL_LINE',
    journal_line_id: a.journalLineId,
  });
  assert.equal(ownMatch.status, 200, JSON.stringify(ownMatch.data));
  const ownFee = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/create-journal', 'own-cj', {
    statement_line_id: a.feeLineId,
    kind: 'BANK_FEE',
  });
  assert.ok([200, 201].includes(ownFee.status), JSON.stringify(ownFee.data));
  assert.deepEqual(bankSnapshot(sqlite, 'biz_b').lines, bBefore.lines);
  assert.deepEqual(bankSnapshot(sqlite, 'biz_b').rules, bBefore.rules);
});

test('04B-3 bank: a reconciliation rule id belonging to another tenant cannot be overwritten', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'bk_a', token: 'tok_a', tier: 'enterprise' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'bk_b', token: 'tok_b', tier: 'enterprise' });
  const create = await bankPost(env, 'tok_b', '/api/v2/bank-reconciliation/rules', 'b-rule', {
    id: 'brr_shared_id',
    rule_code: 'AMOUNT_TOLERANCE_MINOR',
    rule_name: 'B original rule',
    numeric_value: 50,
    effective_from: '2026-01-01',
    verification_status: 'VERIFIED',
    note: 'B-original-note',
  });
  assert.equal(create.status, 200, JSON.stringify(create.data));
  const before = sqlite.prepare("SELECT * FROM bank_reconciliation_rules WHERE id = 'brr_shared_id'").get();
  assert.equal((before as { business_id: string }).business_id, 'biz_b');

  // A sends B's rule id with different values.
  const attack = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/rules', 'a-attack', {
    id: 'brr_shared_id',
    rule_code: 'AMOUNT_TOLERANCE_MINOR',
    rule_name: 'HIJACKED',
    numeric_value: 999999,
    effective_from: '2030-01-01',
    note: 'hijacked',
  });
  assert.ok(attack.status >= 400, `overwrite of another tenant's rule must be refused, got ${attack.status}`);
  assert.deepEqual(sqlite.prepare("SELECT * FROM bank_reconciliation_rules WHERE id = 'brr_shared_id'").get(), before);

  // A may still create and update its own rule with its own id.
  const ownCreate = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/rules', 'a-own', {
    id: 'brr_a_rule',
    rule_code: 'AMOUNT_TOLERANCE_MINOR',
    rule_name: 'A rule',
    numeric_value: 10,
    effective_from: '2026-01-01',
  });
  assert.equal(ownCreate.status, 200, JSON.stringify(ownCreate.data));
  const ownUpdate = await bankPost(env, 'tok_a', '/api/v2/bank-reconciliation/rules', 'a-own-2', {
    id: 'brr_a_rule',
    rule_code: 'AMOUNT_TOLERANCE_MINOR',
    rule_name: 'A rule renamed',
    numeric_value: 20,
    effective_from: '2026-01-01',
  });
  assert.equal(ownUpdate.status, 200, JSON.stringify(ownUpdate.data));
  assert.equal(
    (sqlite.prepare("SELECT rule_name FROM bank_reconciliation_rules WHERE id = 'brr_a_rule' AND business_id = 'biz_a'").get() as { rule_name: string }).rule_name,
    'A rule renamed'
  );
  assert.deepEqual(sqlite.prepare("SELECT * FROM bank_reconciliation_rules WHERE id = 'brr_shared_id'").get(), before);
});

test('04B-3 bank: a branch-scoped staff member cannot import or post journals into another branch', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'bk_a', token: 'tok_a', tier: 'enterprise' });
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES ('biz_a', 'br_west', 'ent_biz_a', 'WEST', 'West', 0, 1, ?, ?)`
    )
    .run(nowIso, nowIso);
  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_west', role: 'accountant' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'br_west' WHERE staff_id = 'stf_west'").run();
  const headers = await signStaffHeaders(env, { Authorization: 'Bearer tok_a', 'x-staff-id': 'stf_west' });
  const imp = (branch: string, key: string) =>
    apiJson(env, 'tok_a', '/api/v2/bank-reconciliation/import', {
      method: 'POST',
      headers: { ...headers, 'Idempotency-Key': key },
      body: {
        branch_id: branch,
        account_code: '1030',
        lines: [{ tx_date: '2026-06-10', direction: 'CREDIT', amount_minor: 5000, description: 'deposit', external_ref: key }],
      },
    });
  const denied = await imp('main', 'west-main');
  assert.ok([403, 404].includes(denied.status), `other branch ${denied.status}: ${JSON.stringify(denied.data)}`);
  assert.equal((sqlite.prepare("SELECT COUNT(*) AS c FROM bank_statement_lines WHERE business_id = 'biz_a'").get() as { c: number }).c, 0);
  const allowed = await imp('br_west', 'west-west');
  assert.equal(allowed.status, 201, JSON.stringify(allowed.data));
});
