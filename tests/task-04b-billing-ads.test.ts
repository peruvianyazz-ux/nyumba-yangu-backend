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

type Env = Parameters<typeof workerApp.fetch>[1];
let n = 0;
const F = '/api/v2/fulfillment';
const A = '/api/v2/ads';
const E = '/api/v2/entitlements';

function setup() {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_a', username: 'bill_a', token: 'tok_a' });
  seedVendorTenant(sqlite, { uid: 'biz_b', username: 'bill_b', token: 'tok_b' });
  const now = new Date().toISOString();
  for (const id of ['br_west', 'br_cbd']) {
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES ('biz_a', ?, 'ent_biz_a', ?, ?, 0, 1, ?, ?)`
      )
      .run(id, id.toUpperCase(), id, now, now);
  }
  seedTestStaff(sqlite, { businessId: 'biz_a', staffId: 'stf_west', role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'br_west' WHERE staff_id = 'stf_west'").run();
  return { sqlite, env };
}

async function call(env: Env, token: string, method: string, path: string, body?: Record<string, unknown>, staff?: string) {
  n += 1;
  return apiJson(env, token, path, {
    method,
    ...(method === 'GET' ? {} : { body: body || {} }),
    headers: { 'Idempotency-Key': `bill_${n}`, ...(staff ? { 'x-staff-id': staff } : {}) },
  });
}

async function ok(env: Env, method: string, path: string, body?: Record<string, unknown>, token = 'tok_a') {
  const r = await call(env, token, method, path, body);
  assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
  return r.data as any;
}

async function denied(env: Env, statuses: number[], method: string, path: string, body?: Record<string, unknown>, staff?: string) {
  const r = await call(env, 'tok_a', method, path, body, staff);
  assert.ok(statuses.includes(r.status), `${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
  assert.ok(!JSON.stringify(r.data).includes('SECRET-B'), `${path} leaked B data`);
}

const snapshot = (sqlite: DatabaseSync, tables: string[]) =>
  JSON.stringify(tables.map((t) => sqlite.prepare(`SELECT * FROM ${t} ORDER BY 1`).all()));

const FULFILLMENT_TABLES = ['pick_lists', 'pick_list_lines', 'pack_lists', 'pack_list_lines', 'delivery_notes', 'delivery_note_lines'];
const line = { sku_id: 'sku_x', requested_qty: 1 };
const dnLine = { sku_id: 'sku_x', qty_dispatched: 1 };

test('04B-4 fulfillment: own documents work; foreign tenant and branch ids are denied', async () => {
  const { sqlite, env } = setup();
  const bPick = (await ok(env, 'POST', `${F}/pick-lists`, { lines: [{ ...line, sku_name: 'SECRET-B item' }] }, 'tok_b')).pick_list?.id;
  const pickB = bPick || (sqlite.prepare("SELECT id FROM pick_lists WHERE business_id = 'biz_b'").get() as any).id;
  const pickLineB = (sqlite.prepare('SELECT id FROM pick_list_lines WHERE pick_list_id = ?').get(pickB) as any).id;
  await ok(env, 'POST', `${F}/pack-lists`, { pick_list_id: pickB }, 'tok_b');
  const packB = (sqlite.prepare("SELECT id FROM pack_lists WHERE business_id = 'biz_b'").get() as any).id;
  await ok(env, 'POST', `${F}/delivery-notes`, { recipient_name: 'SECRET-B', lines: [dnLine] }, 'tok_b');
  const dnB = (sqlite.prepare("SELECT id FROM delivery_notes WHERE business_id = 'biz_b'").get() as any).id;

  await ok(env, 'POST', `${F}/rules`, { rule_code: 'PICK_AUTO_RESERVE', rule_value_text: 'false' });
  await ok(env, 'GET', `${F}/rules`);
  await ok(env, 'POST', `${F}/pick-lists`, { branch_id: 'br_cbd', lines: [line] });
  const pickA = (sqlite.prepare("SELECT id FROM pick_lists WHERE business_id = 'biz_a'").get() as any).id;
  await ok(env, 'POST', `${F}/pick-lists/${pickA}/confirm`, {});
  await ok(env, 'POST', `${F}/pack-lists`, { pick_list_id: pickA });
  const packA = (sqlite.prepare("SELECT id FROM pack_lists WHERE business_id = 'biz_a'").get() as any).id;
  await ok(env, 'POST', `${F}/delivery-notes`, { branch_id: 'br_cbd', recipient_name: 'A', pick_list_id: pickA, pack_list_id: packA, lines: [dnLine] });
  for (const p of ['pick-lists', 'pack-lists', 'delivery-notes']) {
    const data = await ok(env, 'GET', `${F}/${p}`);
    assert.ok(!JSON.stringify(data).includes('SECRET-B'), p);
  }

  const before = snapshot(sqlite, FULFILLMENT_TABLES);
  await denied(env, [404], 'POST', `${F}/pick-lists/${pickB}/confirm`, {});
  await denied(env, [404], 'POST', `${F}/pack-lists`, { pick_list_id: pickB });
  await denied(env, [404], 'POST', `${F}/pack-lists`, { pick_list_id: pickA, lines: [{ sku_id: 'sku_x', packed_qty: 1, pick_line_id: pickLineB }] });
  await denied(env, [404], 'POST', `${F}/delivery-notes`, { branch_id: 'br_cbd', recipient_name: 'A', pick_list_id: pickB, lines: [dnLine] });
  await denied(env, [404], 'POST', `${F}/delivery-notes`, { recipient_name: 'A', pack_list_id: packB, lines: [dnLine] });
  // same tenant, wrong branch
  await denied(env, [404], 'POST', `${F}/delivery-notes`, { branch_id: 'br_west', recipient_name: 'A', pick_list_id: pickA, lines: [dnLine] });
  await denied(env, [404], 'POST', `${F}/delivery-notes/${dnB}/dispatch`, {});
  await denied(env, [404], 'POST', `${F}/delivery-notes/${dnB}/track`, { status: 'IN_TRANSIT' });
  for (const p of ['rules', 'pick-lists', 'pack-lists', 'delivery-notes']) {
    await denied(env, [403], 'GET', `${F}/${p}?business_id=biz_b`);
  }
  for (const p of ['rules', 'pick-lists', 'delivery-notes']) {
    await denied(env, [403], 'POST', `${F}/${p}`, { branch_id: 'br_cbd', lines: [line], recipient_name: 'A', rule_code: 'X' }, 'stf_west');
    await denied(env, [403], 'POST', `${F}/${p}`, { business_id: 'biz_b' });
  }
  await denied(env, [403], 'GET', `${F}/rules?branch_id=br_cbd`, undefined, 'stf_west');
  assert.equal(snapshot(sqlite, FULFILLMENT_TABLES), before);

  // own dispatch and tracking still reach the handler (no stock is seeded, so a domain error is fine)
  const dnA = (sqlite.prepare("SELECT id FROM delivery_notes WHERE business_id = 'biz_a'").get() as any).id;
  for (const [p, b] of [['dispatch', {}], ['track', { status: 'IN_TRANSIT' }]] as const) {
    const r = await call(env, 'tok_a', 'POST', `${F}/delivery-notes/${dnA}/${p}`, b);
    assert.ok(![401, 403, 404, 500].includes(r.status), `${p} ${r.status} ${JSON.stringify(r.data)}`);
  }
});


test('04B-4 fulfillment list reads only child rows for returned parent documents', async () => {
  const { sqlite, env } = setup();
  const insertPickNoise = sqlite.prepare(
    `INSERT INTO pick_list_lines (
      id, pick_list_id, business_id, line_no, sku_id, sku_code, sku_name,
      requested_qty, picked_qty, created_at
    ) VALUES (?, ?, 'biz_a', -1, 'noise', 'NOISE', 'Unrelated line', 1, 0, '2026-01-01')`
  );
  const insertPackNoise = sqlite.prepare(
    `INSERT INTO pack_list_lines (
      id, pack_list_id, business_id, sku_id, sku_code, sku_name,
      package_no, packed_qty, weight_grams, created_at
    ) VALUES (?, ?, 'biz_a', 'noise', 'NOISE', 'Unrelated line', 1, 1, 0, '2026-01-01')`
  );
  const insertDeliveryNoise = sqlite.prepare(
    `INSERT INTO delivery_note_lines (
      id, delivery_note_id, business_id, sku_id, sku_code, sku_name,
      qty_dispatched, qty_delivered, qty_returned, unit_cost_minor, line_cost_minor, created_at
    ) VALUES (?, ?, 'biz_a', 'noise', 'NOISE', 'Unrelated line', 1, 0, 0, 0, 0, '2026-01-01')`
  );
  const insertEventNoise = sqlite.prepare(
    `INSERT INTO dispatch_tracking_events (
      id, business_id, branch_id, delivery_note_id, event_type, status_after,
      recorded_by, recorded_at, idempotency_key, created_at
    ) VALUES (?, 'biz_a', 'main', ?, 'CHECKPOINT', 'IN_TRANSIT',
      'biz_a', '2099-01-01', ?, '2026-01-01')`
  );
  for (let i = 0; i < 405; i += 1) {
    insertPickNoise.run(`noise_pkl_${i}`, `noise_pick_${i}`);
    insertPackNoise.run(`noise_pck_${i}`, `noise_pack_${i}`);
    insertDeliveryNoise.run(`noise_dnl_${i}`, `noise_dn_${i}`);
    insertEventNoise.run(`noise_evt_${i}`, `noise_dn_${i}`, `noise_evt_key_${i}`);
  }

  const pick = await ok(env, 'POST', `${F}/pick-lists`, { lines: [line] });
  const pickId = String((pick.pick_list as { id: string }).id);
  const picks = await ok(env, 'GET', `${F}/pick-lists`);
  const returnedPick = (picks.pick_lists as Array<{ id: string; lines: Array<{ sku_id: string }> }>)
    .find((item) => item.id === pickId);
  assert.ok(returnedPick);
  assert.deepEqual(returnedPick.lines.map((item) => item.sku_id), ['sku_x']);

  const pack = await ok(env, 'POST', `${F}/pack-lists`, { pick_list_id: pickId });
  const packId = String((pack.pack_list as { id: string }).id);
  const packs = await ok(env, 'GET', `${F}/pack-lists`);
  const returnedPack = (packs.pack_lists as Array<{ id: string; lines: Array<{ sku_id: string }> }>)
    .find((item) => item.id === packId);
  assert.ok(returnedPack);
  assert.deepEqual(returnedPack.lines.map((item) => item.sku_id), ['sku_x']);

  const delivery = await ok(env, 'POST', `${F}/delivery-notes`, {
    recipient_name: 'A', lines: [dnLine],
  });
  const deliveryId = String((delivery.delivery_note as { id: string }).id);
  const deliveries = await ok(env, 'GET', `${F}/delivery-notes`);
  const returnedDelivery = (
    deliveries.delivery_notes as Array<{
      id: string;
      lines: Array<{ sku_id: string }>;
      events: Array<{ event_type: string }>;
    }>
  ).find((item) => item.id === deliveryId);
  assert.ok(returnedDelivery);
  assert.deepEqual(returnedDelivery.lines.map((item) => item.sku_id), ['sku_x']);
  assert.deepEqual(returnedDelivery.events.map((item) => item.event_type), ['CREATED']);
});

const AD_TABLES = ['ad_wallets', 'ad_wallet_transactions', 'ad_campaigns', 'ad_paid_event_promos', 'ad_conversions', 'ad_pricing_rules', 'events'];
const campaignBody = { name: 'C', campaign_type: 'sponsored_product', pricing_model: 'CPC', bid_minor: 100000, total_budget_minor: 1000000 };
const promoBody = { event_title: 'Fair', county: 'Nairobi', payment_method: 'WALLET' };

function seedEvent(sqlite: DatabaseSync, id: string, owner: string) {
  sqlite
    .prepare(
      `INSERT INTO events (id, owner_uid, owner_username, title, category, county, venue, event_date, organizer_name, created, updated)
       VALUES (?, ?, 'u', 'SECRET-B fair', 'trade', 'Nairobi', 'v', '2027-01-01', 'o', 'x', 'x')`
    )
    .run(id, owner);
}

test('04B-4 ads: own wallet/campaigns/promos work; foreign tenant, branch and event ids are denied', async () => {
  const { sqlite, env } = setup();
  seedEvent(sqlite, 'evt_b', 'biz_b');
  seedEvent(sqlite, 'evt_a', 'biz_a');
  const cB = (await ok(env, 'POST', `${A}/campaigns`, { ...campaignBody, name: 'SECRET-B campaign' }, 'tok_b')).campaign.id;

  await ok(env, 'POST', `${A}/rules`, { rule_key: 'EVENT_BOOST_FEE_MINOR', value_int: 100 });
  await ok(env, 'GET', `${A}/rules`);
  await ok(env, 'GET', `${A}/wallet`);
  sqlite.prepare("UPDATE ad_wallets SET balance_minor = 1000000 WHERE business_id = 'biz_a'").run();
  await ok(env, 'POST', `${A}/wallet/refund`, { amount_minor: 100 });
  const cA = (await ok(env, 'POST', `${A}/campaigns`, { ...campaignBody, target_event_id: 'evt_a' })).campaign.id;
  await ok(env, 'PATCH', `${A}/campaigns/${cA}`, { name: 'C2' });
  await ok(env, 'POST', `${A}/campaigns/${cA}/status`, { status: 'PAUSED' });
  await ok(env, 'POST', `${A}/conversions`, { campaign_id: cA, external_order_id: 'o1' });
  await ok(env, 'POST', `${A}/event-promos`, { ...promoBody, event_id: 'evt_a' });
  for (const p of ['campaigns', 'analytics', 'event-promos']) {
    const data = await ok(env, 'GET', `${A}/${p}`);
    assert.ok(!JSON.stringify(data).includes('SECRET-B campaign'), p);
  }
  // STK needs provider configuration that tests do not have: only require that the gate passes.
  const top = await call(env, 'tok_a', 'POST', `${A}/wallet/topup`, { amount_minor: 10000, phone: '254700000000' });
  assert.ok(![401, 403, 404].includes(top.status), `${top.status} ${JSON.stringify(top.data)}`);

  const now = new Date().toISOString();
  const wB = 'w_b';
  sqlite.prepare(`INSERT INTO ad_wallets (id, business_id, branch_id, updated_at) VALUES (?, 'biz_b', 'main', ?)`).run(wB, now);
  sqlite
    .prepare(
      `INSERT INTO ad_wallet_transactions (id, business_id, branch_id, wallet_id, tx_type, status, amount_minor, created_at, updated_at)
       VALUES ('adtx_b', 'biz_b', 'main', ?, 'STK_TOPUP', 'PENDING', 500, ?, ?)`
    )
    .run(wB, now, now);
  await ok(env, 'POST', `${A}/event-promos`, { ...promoBody, payment_method: 'WALLET', event_id: 'evt_b2' }, 'tok_a');
  const promoA = (sqlite.prepare("SELECT id FROM ad_paid_event_promos WHERE business_id = 'biz_a' LIMIT 1").get() as any).id;
  const own = await call(env, 'tok_a', 'POST', `${A}/event-promos/${promoA}/confirm`, {});
  assert.equal(own.status, 200);

  sqlite.prepare("UPDATE ad_wallets SET balance_minor = 100000000 WHERE business_id = 'biz_b'").run();
  await ok(env, 'POST', `${A}/event-promos`, { ...promoBody, event_id: 'evt_b' }, 'tok_b');
  const promoBId = (sqlite.prepare("SELECT id FROM ad_paid_event_promos WHERE business_id = 'biz_b'").get() as any).id;

  const before = snapshot(sqlite, AD_TABLES);
  await denied(env, [404], 'PATCH', `${A}/campaigns/${cB}`, { name: 'hijack' });
  await denied(env, [404], 'POST', `${A}/campaigns/${cB}/status`, { status: 'ARCHIVED' });
  await denied(env, [404], 'POST', `${A}/conversions`, { campaign_id: cB, external_order_id: 'o2' });
  await denied(env, [404], 'POST', `${A}/wallet/topup/adtx_b/confirm`, {});
  await denied(env, [404], 'POST', `${A}/event-promos`, { ...promoBody, event_id: 'evt_b' });
  await denied(env, [404], 'POST', `${A}/campaigns`, { ...campaignBody, target_event_id: 'evt_b' });
  await denied(env, [404], 'POST', `${A}/event-promos/${promoBId}/confirm`, {});
  for (const p of ['rules', 'wallet', 'campaigns', 'analytics', 'event-promos']) {
    await denied(env, [403], 'GET', `${A}/${p}?business_id=biz_b`);
  }
  for (const p of ['rules', 'wallet', 'campaigns', 'analytics']) {
    await denied(env, [403], 'GET', `${A}/${p}?branch_id=br_cbd`, undefined, 'stf_west');
  }
  for (const p of ['rules', 'wallet/topup', 'wallet/topup/adtx_b/confirm', 'wallet/refund', 'campaigns', 'conversions', 'event-promos']) {
    await denied(env, [403], 'POST', `${A}/${p}`, { branch_id: 'br_cbd', amount_minor: 1, external_order_id: 'o3', campaign_id: cA }, 'stf_west');
    await denied(env, [403], 'POST', `${A}/${p}`, { business_id: 'biz_b' });
  }
  assert.equal(snapshot(sqlite, AD_TABLES), before);
});

const GETS = ['catalog', 'me', 'usage', 'invoices', 'history', 'discounts'];
const POSTS = ['check', 'usage/refresh', 'usage/meter', 'quote', 'trial/start', 'subscribe', 'seats', 'addons', 'reactivate', 'cancel', 'offline-license/refresh'];
const SUB_TABLES = ['business_subscriptions', 'business_subscription_addons', 'subscription_invoices', 'subscription_discounts', 'usage_meter_events'];

test('04B-4 entitlements: all 17 routes reject a spoofed tenant; private discount codes stay private', async () => {
  const { sqlite, env } = setup();
  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO subscription_history (id, business_id, event_type, plan_code, created_at) VALUES ('h_b', 'biz_b', 'CANCELLED', 'SECRET-B', ?)`
    )
    .run(now);
  sqlite
    .prepare(
      `INSERT INTO subscription_discounts (id, code, business_id, name, discount_type, discount_bps, valid_from, active, created_at, updated_at)
       VALUES ('d_b', 'BONLY', 'biz_b', 'SECRET-B deal', 'percentage', 5000, '2020-01-01', 1, ?, ?)`
    )
    .run(now, now);

  const before = snapshot(sqlite, SUB_TABLES);
  for (const p of GETS) await denied(env, [403], 'GET', `${E}/${p}?business_id=biz_b`);
  for (const p of POSTS) await denied(env, [403], 'POST', `${E}/${p}`, { business_id: 'biz_b', plan_code: 'growth' });
  await denied(env, [403], 'POST', `${E}/quote`, { plan_code: 'growth', discount_code: 'BONLY' });
  await denied(env, [403], 'POST', `${E}/subscribe`, { plan_code: 'growth', discount_code: 'BONLY' });
  assert.equal(snapshot(sqlite, SUB_TABLES), before);
  const bOwn = await call(env, 'tok_b', 'POST', `${E}/quote`, { plan_code: 'growth', discount_code: 'BONLY' });
  assert.equal(bOwn.status, 200, JSON.stringify(bOwn.data));

  for (const p of GETS) {
    const data = await ok(env, 'GET', `${E}/${p}`);
    assert.ok(!JSON.stringify(data).includes('SECRET-B'), p);
  }
  await ok(env, 'POST', `${E}/check`, {});
  await ok(env, 'POST', `${E}/usage/refresh`, {});
  await ok(env, 'POST', `${E}/usage/meter`, { metric_key: 'skus_used', delta: 1 });
  await ok(env, 'POST', `${E}/quote`, { plan_code: 'growth' });
  await ok(env, 'POST', `${E}/offline-license/refresh`, {});
  await ok(env, 'POST', `${E}/subscribe`, { plan_code: 'growth' });
  await ok(env, 'POST', `${E}/seats`, { extra_branches: 1 });
  await ok(env, 'POST', `${E}/addons`, { addon_code: (sqlite.prepare('SELECT addon_code AS c FROM subscription_addons WHERE active = 1 LIMIT 1').get() as any).c });
  await ok(env, 'POST', `${E}/cancel`, {});
  await ok(env, 'POST', `${E}/reactivate`, {});
  const trial = await call(env, 'tok_a', 'POST', `${E}/trial/start`, {});
  assert.ok(![401, 403, 404, 500].includes(trial.status), `${trial.status} ${JSON.stringify(trial.data)}`);
});
