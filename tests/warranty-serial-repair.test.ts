import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  computeRefurbGradingMetrics,
  computeRepairOrderTotals,
  computeWarrantyExpiryDate,
  evaluateWarrantyStatus,
  validateSerialAndImeis,
} from '../src/shared/warranty/engine.ts';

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
      const row = sqlite.prepare(sql).get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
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
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
              Record<string, unknown>
            >;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(st.bound as never[])) as {
              changes?: number;
            };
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

function createMigratedTestEnv() {
  const sqlite = new DatabaseSync(':memory:');
  const migDir = path.join(process.cwd(), 'migrations');
  const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(migDir, file), 'utf8'));
  }
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, env };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; vertical?: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vertical = opts.vertical || 'Electronics, Mobile & Appliances';
  const shopName = `${opts.username} Tech Hub`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'CBD',
    business_type: vertical,
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [],
    sales: [],
    restocks: [],
    dispatches: [],
    subscription_tier: 'enterprise',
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
       VALUES (?, ?, ?, ?, 'warranty-test-suite', ?, ?)`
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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, vertical, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

async function callApi(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    method: 'GET' | 'POST';
    path: string;
    token: string;
    body?: Record<string, unknown>;
    idempotencyKey?: string;
  }
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.token}`,
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (opts.idempotencyKey) headers['Idempotency-Key'] = opts.idempotencyKey;
  if (opts.method === 'POST') headers['Content-Type'] = 'application/json';
  const req = new Request(`https://worker.test${opts.path}`, {
    method: opts.method,
    headers,
    body: opts.method === 'GET' ? undefined : JSON.stringify(opts.body ?? {}),
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

function assertJournalBalanced(sqlite: DatabaseSync, journalId: string) {
  const rows = sqlite
    .prepare('SELECT debit_minor, credit_minor FROM journal_lines WHERE journal_id = ?')
    .all(journalId) as Array<{ debit_minor: number; credit_minor: number }>;
  assert.ok(rows.length >= 2, `Journal ${journalId} should have at least 2 lines`);
  const debits = rows.reduce((s, r) => s + Number(r.debit_minor || 0), 0);
  const credits = rows.reduce((s, r) => s + Number(r.credit_minor || 0), 0);
  assert.ok(debits > 0, `Journal ${journalId} total debits must be > 0`);
  assert.equal(debits, credits, `Journal ${journalId} must balance (D=${debits}, C=${credits})`);
}

test('Warranty pure engine: IMEI Luhn validation, expiry calendar clamping, repair totals & refurb grading', () => {
  const okSerial = validateSerialAndImeis({
    serial_no: 'SN-A55-1001',
    imei_1: '356938035643809',
  });
  assert.equal(okSerial.ok, true);
  assert.equal(okSerial.imei_1, '356938035643809');

  const badLuhn = validateSerialAndImeis({
    serial_no: 'SN-A55-1002',
    imei_1: '356938035643800',
  });
  assert.equal(badLuhn.ok, false);

  const dupImei = validateSerialAndImeis({
    serial_no: 'SN-A55-1003',
    imei_1: '356938035643809',
    imei_2: '356938035643809',
  });
  assert.equal(dupImei.ok, false);

  // Month-end clamping (Jan 31 + 1 month => Feb 28 on non-leap year)
  assert.equal(computeWarrantyExpiryDate('2025-01-31', 1), '2025-02-28');
  assert.equal(computeWarrantyExpiryDate('2026-03-01', 12), '2027-03-01');

  const activeEval = evaluateWarrantyStatus(
    { status: 'ACTIVE', warranty_expiry_date: '2027-03-01' },
    '2026-06-15'
  );
  assert.equal(activeEval.effective_status, 'ACTIVE');
  assert.equal(activeEval.is_covered, true);

  const expiredEval = evaluateWarrantyStatus(
    { status: 'ACTIVE', warranty_expiry_date: '2026-06-01' },
    '2026-06-15'
  );
  assert.equal(expiredEval.effective_status, 'EXPIRED');
  assert.equal(expiredEval.is_covered, false);

  const paidRepair = computeRepairOrderTotals({
    lines: [
      { line_type: 'PART', qty: 1, unit_cost_minor: 400_000, unit_price_minor: 650_000 },
      { line_type: 'LABOUR', qty: 2, unit_cost_minor: 50_000, unit_price_minor: 150_000 },
    ],
    is_warranty_covered: false,
    tax_rate_bps: 1600,
  });
  assert.equal(paidRepair.parts_cost_minor, 400_000);
  assert.equal(paidRepair.labour_cost_minor, 100_000);
  assert.equal(paidRepair.parts_charge_minor, 650_000);
  assert.equal(paidRepair.labour_charge_minor, 300_000);
  assert.equal(paidRepair.tax_minor, 152_000); // 16% of 950,000 minor
  assert.equal(paidRepair.total_charge_minor, 1_102_000);

  const warrantyRepair = computeRepairOrderTotals({
    lines: [
      { line_type: 'PART', qty: 1, unit_cost_minor: 400_000, unit_price_minor: 650_000 },
      { line_type: 'LABOUR', qty: 1, unit_cost_minor: 80_000, unit_price_minor: 200_000 },
    ],
    is_warranty_covered: true,
    tax_rate_bps: 1600,
  });
  assert.equal(warrantyRepair.total_charge_minor, 0);
  assert.equal(warrantyRepair.parts_cost_minor, 400_000);

  const refurb = computeRefurbGradingMetrics({
    condition_grade: 'GRADE_B',
    original_cost_minor: 3_000_000,
    refurb_cost_minor: 250_000,
    rules: [],
    asOfDate: '2026-06-15',
  });
  assert.equal(refurb.assessed_value_minor, 1_950_000); // 65% of 3,000,000
  assert.equal(refurb.write_down_minor, 1_300_000); // (3,000,000 + 250,000) - 1,950,000
});

test('Warranty, Serial/IMEI, Repair, Refurb, Replacements, Supplier Claims & Prompt 13 Provisions E2E', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_w1', username: 'electro_1', token: 'tok_w1' });
  seedVendorTenant(sqlite, { uid: 'biz_w2', username: 'electro_2', token: 'tok_w2' });

  const nowIso = new Date().toISOString();
  // Seed physical inventory SKUs & stock levels for repair parts deduction test
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, branch_id, sku_code, barcode, name, category, unit,
        cost_price_minor, sell_price_minor, updated_at
      ) VALUES
      ('biz_w1', 'sku_phone_a55', 'main', 'A55-128', '880001', 'Galaxy A55 128GB', 'Phones', 'pcs', 3500000, 4500000, ?),
      ('biz_w1', 'sku_screen_a55', 'main', 'A55-OLED', '880002', 'A55 OLED Screen', 'Spare Parts', 'pcs', 600000, 950000, ?),
      ('biz_w1', 'sku_case_a55', 'main', 'A55-CASE', '880003', 'A55 Armor Case', 'Accessories', 'pcs', 40000, 120000, ?)`
    )
    .run(nowIso, nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO vendor_stock_levels (
        business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, safety_buffer, reorder_level, updated_at
      ) VALUES
      ('biz_w1', 'sku_phone_a55', 'main', 'default', 10, 10, 0, 2, ?),
      ('biz_w1', 'sku_screen_a55', 'main', 'default', 5, 5, 0, 1, ?),
      ('biz_w1', 'sku_case_a55', 'main', 'default', 20, 20, 0, 5, ?)`
    )
    .run(nowIso, nowIso, nowIso);

  // 1) Bootstrap lazily seeds NEEDS_VERIFICATION warranty policy rules
  const boot = await callApi(env, {
    method: 'GET',
    path: '/api/v2/warranty/bootstrap?as_of_date=2026-06-15',
    token: 'tok_w1',
  });
  assert.equal(boot.status, 200);
  const seededRules = boot.json.rules as Array<Record<string, unknown>>;
  assert.ok(seededRules.length >= 9);
  assert.ok(seededRules.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2) Configure verified policy rules for claim rate, avg cost & repair tax
  const rulesToSet = [
    { rule_key: 'EXPECTED_CLAIM_RATE_BPS', value_int: 2000, unit: 'bps' }, // 20%
    { rule_key: 'AVG_WARRANTY_CLAIM_COST_MINOR', value_int: 1_000_000, unit: 'minor' }, // KES 10,000
    { rule_key: 'REPAIR_TAX_RATE_BPS', value_int: 1600, unit: 'bps' }, // 16%
  ];
  for (let i = 0; i < rulesToSet.length; i++) {
    const r = rulesToSet[i];
    const res = await callApi(env, {
      method: 'POST',
      path: '/api/v2/warranty/rules',
      token: 'tok_w1',
      idempotencyKey: `rule_set_${i}`,
      body: {
        rule_key: r.rule_key,
        value_int: r.value_int,
        unit: r.unit,
        effective_from: '2026-01-01',
        verification_status: 'VERIFIED',
      },
    });
    assert.equal(res.status, 201);
  }

  // 3) Reject invalid IMEI on capture
  const badCapture = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/serials/capture',
    token: 'tok_w1',
    idempotencyKey: 'cap_bad_imei',
    body: {
      capture_mode: 'RECEIPT',
      sku_id: 'sku_phone_a55',
      item_name: 'Galaxy A55 128GB',
      serial_no: 'SN-BAD-001',
      imei_1: '356938035643800',
    },
  });
  assert.equal(badCapture.status, 400);

  // 4) Capture 3 units at RECEIPT (valid Luhn IMEI) + idempotency replay
  const capPayload1 = {
    capture_mode: 'RECEIPT',
    sku_id: 'sku_phone_a55',
    item_name: 'Galaxy A55 128GB',
    serial_no: 'SN-A55-001',
    imei_1: '356938035643809',
    unit_cost_minor: 3_500_000,
    supplier_id: 'sup_sam_ke',
    supplier_name: 'Samsung East Africa',
    receipt_date: '2026-06-01',
    warranty_months: 12,
  };
  const cap1 = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/serials/capture',
    token: 'tok_w1',
    idempotencyKey: 'cap_sn_001',
    body: capPayload1,
  });
  assert.equal(cap1.status, 201);
  const ser1Id = String(cap1.json.serial_unit_id);

  const cap1Replay = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/serials/capture',
    token: 'tok_w1',
    idempotencyKey: 'cap_sn_001',
    body: capPayload1,
  });
  assert.equal(cap1Replay.status, 200);
  assert.equal(cap1Replay.json.deduplicated, true);

  const cap2 = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/serials/capture',
    token: 'tok_w1',
    idempotencyKey: 'cap_sn_002',
    body: {
      ...capPayload1,
      serial_no: 'SN-A55-002',
      imei_1: '490154203237518',
    },
  });
  assert.equal(cap2.status, 201);
  const ser2Id = String(cap2.json.serial_unit_id);

  const cap3 = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/serials/capture',
    token: 'tok_w1',
    idempotencyKey: 'cap_sn_003',
    body: {
      ...capPayload1,
      serial_no: 'SN-A55-003',
      imei_1: null,
    },
  });
  assert.equal(cap3.status, 201);
  const ser3Id = String(cap3.json.serial_unit_id);

  // 5) Link accessory compatibility (Phone -> Armor Case + OLED Screen spare)
  const accLink = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/accessories',
    token: 'tok_w1',
    idempotencyKey: 'acc_link_1',
    body: {
      primary_sku_id: 'sku_phone_a55',
      primary_sku_name: 'Galaxy A55 128GB',
      accessory_sku_id: 'sku_case_a55',
      accessory_sku_name: 'A55 Armor Case',
      compatibility_type: 'CASE_PROTECTION',
    },
  });
  assert.equal(accLink.status, 201);

  // 6) Capture at SALE -> updates unit to SOLD, auto-registers 12-month warranty, returns compatible accessories
  const saleCap = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/serials/capture',
    token: 'tok_w1',
    idempotencyKey: 'sale_sn_001',
    body: {
      capture_mode: 'SALE',
      sku_id: 'sku_phone_a55',
      item_name: 'Galaxy A55 128GB',
      serial_no: 'SN-A55-001',
      imei_1: '356938035643809',
      sale_id: 'sale_1001',
      receipt_no: 'RCPT-1001',
      sale_date: '2026-06-10',
      customer_name: 'Wanjiku Kamau',
      customer_phone: '0712345678',
      warranty_months: 12,
    },
  });
  assert.equal(saleCap.status, 201);
  assert.equal(saleCap.json.warranty_expiry_date, '2027-06-10');
  const reg1Id = String(saleCap.json.warranty_registration_id);
  const compatReturned = saleCap.json.compatible_accessories as Array<Record<string, unknown>>;
  assert.equal(compatReturned.length, 1);

  // Also sell SN-003 to test 2 active warranties -> estimated liability = 2 * 20% * 1,000,000 = 400,000 minor (KES 4,000)
  const saleCap3 = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/serials/capture',
    token: 'tok_w1',
    idempotencyKey: 'sale_sn_003',
    body: {
      capture_mode: 'SALE',
      sku_id: 'sku_phone_a55',
      item_name: 'Galaxy A55 128GB',
      serial_no: 'SN-A55-003',
      sale_id: 'sale_1002',
      receipt_no: 'RCPT-1002',
      sale_date: '2026-06-11',
      customer_name: 'Brian Ochieng',
      warranty_months: 12,
    },
  });
  assert.equal(saleCap3.status, 201);

  // 7) Sync Warranty Provision through Prompt 13 Provisions Feature (`provisions` + `provision_movements`)
  const provSync = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/provisions/sync',
    token: 'tok_w1',
    idempotencyKey: 'prov_sync_1',
    body: {
      effective_date: '2026-06-15',
      probability_bps: 8000,
    },
  });
  assert.equal(provSync.status, 201);
  assert.equal(provSync.json.action, 'CREATE');
  assert.equal(provSync.json.amount_minor, 400_000);
  const provisionId = String(provSync.json.provision_id);
  assertJournalBalanced(sqlite, String(provSync.json.journal_id));

  const provRowAfterCreate = sqlite
    .prepare('SELECT remaining_minor, utilised_minor, status FROM provisions WHERE id = ?')
    .get(provisionId) as { remaining_minor: number; utilised_minor: number; status: string };
  assert.equal(provRowAfterCreate.remaining_minor, 400_000);
  assert.equal(provRowAfterCreate.status, 'ACTIVE');

  // 8) Warranty-Covered Repair Order on SN-001 -> deducts A55 OLED Screen from inventory & utilises Prompt 13 provision!
  const warRepairCreate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/repairs',
    token: 'tok_w1',
    idempotencyKey: 'rep_war_1',
    body: {
      serial_unit_id: ser1Id,
      warranty_registration_id: reg1Id,
      fault_description: 'OLED touch digitizer flickering',
      technician_name: 'Kevin Tech',
      opened_date: '2026-06-14',
      lines: [
        {
          line_type: 'PART',
          sku_id: 'sku_screen_a55',
          description: 'A55 OLED Screen',
          qty: 1,
          unit_cost_minor: 200_000,
          unit_price_minor: 950_000,
          deduct_stock: true,
        },
        {
          line_type: 'LABOUR',
          description: 'Technician diagnostics & replacement',
          qty: 1,
          unit_cost_minor: 50_000,
          unit_price_minor: 150_000,
          deduct_stock: false,
        },
      ],
    },
  });
  assert.equal(warRepairCreate.status, 201);
  assert.equal(warRepairCreate.json.is_warranty_covered, true);
  assert.equal(warRepairCreate.json.total_charge_minor, 0);
  const warRepairId = String(warRepairCreate.json.repair_order_id);

  const warRepairComplete = await callApi(env, {
    method: 'POST',
    path: `/api/v2/warranty/repairs/${warRepairId}/status`,
    token: 'tok_w1',
    idempotencyKey: 'rep_war_1_comp',
    body: {
      status: 'COMPLETED',
      completed_date: '2026-06-15',
    },
  });
  assert.equal(warRepairComplete.status, 200);
  assert.equal(warRepairComplete.json.provision_id, provisionId);
  assert.ok(warRepairComplete.json.provision_movement_id);
  assertJournalBalanced(sqlite, String(warRepairComplete.json.cost_journal_id));

  // Verify stock deducted (5 -> 4) & Prompt 13 provision utilised (400,000 - 250,000 = 150,000 remaining)
  const screenStock = sqlite
    .prepare(
      `SELECT qty FROM vendor_stock_levels
       WHERE business_id = ? AND sku_id = ? AND branch_id = 'main' AND warehouse_id = 'default'`
    )
    .get('biz_w1', 'sku_screen_a55') as { qty: number };
  assert.equal(screenStock.qty, 4);

  const provAfterRepair = sqlite
    .prepare('SELECT remaining_minor, utilised_minor FROM provisions WHERE id = ?')
    .get(provisionId) as { remaining_minor: number; utilised_minor: number };
  assert.equal(provAfterRepair.utilised_minor, 250_000);
  assert.equal(provAfterRepair.remaining_minor, 150_000);

  // 9) Out-of-warranty Billable Customer Repair -> posts Cost journal + Revenue/VAT journal
  const paidRepairCreate = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/repairs',
    token: 'tok_w1',
    idempotencyKey: 'rep_paid_1',
    body: {
      item_name: 'Walk-in Laptop Pro 14',
      customer_name: 'Amina Hassan',
      is_warranty_covered: false,
      fault_description: 'Broken hinge and battery replacement',
      opened_date: '2026-06-15',
      payment_method: 'mpesa',
      lines: [
        {
          line_type: 'PART',
          description: 'OEM Battery Pack',
          qty: 1,
          unit_cost_minor: 300_000,
          unit_price_minor: 500_000,
          deduct_stock: false,
        },
        {
          line_type: 'LABOUR',
          description: 'Bench repair labour',
          qty: 1,
          unit_cost_minor: 80_000,
          unit_price_minor: 200_000,
          deduct_stock: false,
        },
      ],
    },
  });
  assert.equal(paidRepairCreate.status, 201);
  assert.equal(paidRepairCreate.json.total_charge_minor, 812_000); // 700,000 + 16% VAT (112,000)

  const paidRepairComp = await callApi(env, {
    method: 'POST',
    path: `/api/v2/warranty/repairs/${String(paidRepairCreate.json.repair_order_id)}/status`,
    token: 'tok_w1',
    idempotencyKey: 'rep_paid_1_comp',
    body: {
      status: 'COMPLETED',
      completed_date: '2026-06-15',
      payment_method: 'mpesa',
    },
  });
  assert.equal(paidRepairComp.status, 200);
  assertJournalBalanced(sqlite, String(paidRepairComp.json.cost_journal_id));
  assertJournalBalanced(sqlite, String(paidRepairComp.json.revenue_journal_id));

  // 10) Refurbished Stock Grading -> GRADE_B write-down journal (Dr 5105 / Cr 1300)
  const refurbRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/refurbish',
    token: 'tok_w1',
    idempotencyKey: 'refurb_1',
    body: {
      serial_unit_id: ser3Id,
      condition_grade: 'GRADE_B',
      grading_date: '2026-06-15',
      inspector_name: 'Faith QA',
      original_cost_minor: 3_500_000,
      refurb_cost_minor: 150_000,
      checklist_notes: 'Minor bezel scuff; battery 96% health',
    },
  });
  assert.equal(refurbRes.status, 201);
  assert.equal(refurbRes.json.assessed_value_minor, 2_275_000);
  assert.equal(refurbRes.json.write_down_minor, 1_375_000);
  assertJournalBalanced(sqlite, String(refurbRes.json.journal_id));

  // 11) Replacement Tracking (swap defective SN-001 -> in-stock SN-002) -> utilises remaining Prompt 13 provision + posts remainder
  const replaceRes = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/replacements',
    token: 'tok_w1',
    idempotencyKey: 'replace_1',
    body: {
      original_serial_unit_id: ser1Id,
      replacement_serial_unit_id: ser2Id,
      warranty_registration_id: reg1Id,
      repair_order_id: warRepairId,
      replacement_date: '2026-06-15',
      replacement_reason: 'Recurring display fault within warranty',
      defective_disposition: 'RETURNED',
      replacement_cost_minor: 3_500_000,
    },
  });
  assert.equal(replaceRes.status, 201);
  assert.equal(replaceRes.json.provision_id, provisionId);
  assertJournalBalanced(sqlite, String(replaceRes.json.journal_id));

  const provAfterReplace = sqlite
    .prepare('SELECT remaining_minor, utilised_minor, status FROM provisions WHERE id = ?')
    .get(provisionId) as { remaining_minor: number; utilised_minor: number; status: string };
  assert.equal(provAfterReplace.remaining_minor, 0);
  assert.equal(provAfterReplace.utilised_minor, 400_000);
  assert.equal(provAfterReplace.status, 'UTILISED');

  // 12) Supplier Warranty Claim & Settlement
  const claimSubmit = await callApi(env, {
    method: 'POST',
    path: '/api/v2/warranty/supplier-claims',
    token: 'tok_w1',
    idempotencyKey: 'sclaim_1',
    body: {
      supplier_id: 'sup_sam_ke',
      supplier_name: 'Samsung East Africa',
      serial_unit_id: ser1Id,
      serial_no: 'SN-A55-001',
      sku_id: 'sku_phone_a55',
      item_name: 'Galaxy A55 128GB',
      claim_date: '2026-06-15',
      defect_summary: 'Factory display IC failure',
      expected_recovery_minor: 3_500_000,
      recognize_receivable: true,
    },
  });
  assert.equal(claimSubmit.status, 201);
  assertJournalBalanced(sqlite, String(claimSubmit.json.submit_journal_id));

  const claimSettle = await callApi(env, {
    method: 'POST',
    path: `/api/v2/warranty/supplier-claims/${String(claimSubmit.json.claim_id)}/settle`,
    token: 'tok_w1',
    idempotencyKey: 'sclaim_1_settle',
    body: {
      settlement_method: 'CREDIT_NOTE',
      recovered_minor: 3_000_000,
      written_off_minor: 500_000,
      settled_date: '2026-06-16',
    },
  });
  assert.equal(claimSettle.status, 200);
  assert.equal(claimSettle.json.status, 'SETTLED');
  assertJournalBalanced(sqlite, String(claimSettle.json.settlement_journal_id));

  // 13) Verify Reports (Failure Rates, Repair Cost Analysis, Warranty Liability Estimate)
  const reportRes = await callApi(env, {
    method: 'GET',
    path: '/api/v2/warranty/reports?as_of_date=2026-06-16',
    token: 'tok_w1',
  });
  assert.equal(reportRes.status, 200);
  const reports = reportRes.json.reports as Record<string, unknown>;
  const failureRates = reports.failure_rates_by_product as Array<Record<string, unknown>>;
  assert.ok(failureRates.some((r) => r.sku_id === 'sku_phone_a55'));
  const repairAnalysis = reports.repair_cost_analysis as Record<string, unknown>;
  assert.equal(repairAnalysis.completed_orders, 2);
  assert.equal(repairAnalysis.warranty_covered_orders, 1);
  assert.equal(repairAnalysis.customer_paid_orders, 1);
  assert.equal(repairAnalysis.parts_cost_minor, 500_000);
  assert.equal(repairAnalysis.customer_billed_total_minor, 812_000);
  assert.equal(repairAnalysis.supplier_recovered_minor, 3_000_000);

  // 14) Cross-tenant isolation check (biz_w2 cannot access biz_w1)
  const crossTenant = await callApi(env, {
    method: 'GET',
    path: '/api/v2/warranty/bootstrap?business_id=biz_w1',
    token: 'tok_w2',
  });
  assert.equal(crossTenant.status, 403);
});
