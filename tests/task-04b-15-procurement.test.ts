import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: hash('maze-task-04b-15-procurement-test-jwt'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

test('procurement supplier score grouped match aggregate uses its covering tenant index', () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    applySqliteMigrations(sqlite);
    const plan = sqlite.prepare(
      `EXPLAIN QUERY PLAN
       SELECT supplier_id, COUNT(*) AS match_count
       FROM procurement_three_way_matches
       WHERE business_id = ?
       GROUP BY supplier_id`
    ).all('biz_index_test') as Array<{ detail: string }>;
    assert.ok(
      plan.some((row) => row.detail.includes('idx_3way_match_biz_supplier')),
      'supplier match aggregate should use the business/supplier covering index'
    );
  } finally {
    sqlite.close();
  }
});

function seedBusiness(sqlite: DatabaseSync, id: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: id,
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'retail_duka',
    branch_ids: ['branch_a', 'branch_b'],
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`)
    .run(id, id, profile, `${id}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'test', ?, ?)`)
    .run(hash(token), `session_${id}`, id, nowSec + 3600, now, now);
  sqlite.prepare('INSERT INTO organisations (id, owner_uid, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(`org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, ?, 1, ?, ?)`)
    .run(`entity_${id}`, `org_${id}`, id, id, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'retail_duka', ?, 'ACTIVE', ?, ?)`)
    .run(id, id, `org_${id}`, `entity_${id}`, id, now, now);
  for (const [i, branchId] of ['branch_a', 'branch_b'].entries()) {
    sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`)
      .run(id, branchId, `entity_${id}`, branchId, branchId, i === 0 ? 1 : 0, now, now);
  }
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'tables', 1)`)
    .run(id, JSON.stringify({ skus: [], sales: [], restocks: [], dispatches: [] }), now);
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string, branchId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = ? WHERE id = ? AND business_id = ?")
    .run(branchId, `ra_${businessId}_${staffId}`, businessId);
}

function insertSupplier(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, now: string) {
  sqlite.prepare(`INSERT INTO ap_suppliers (
    id, business_id, branch_id, name, payable_account_code, payment_terms_days, status, created_at, updated_at
  ) VALUES (?, ?, ?, ?, '2010', 30, 'ACTIVE', ?, ?)`)
    .run(id, businessId, branchId, id, now, now);
}

function insertSku(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, now: string) {
  sqlite.prepare(`INSERT INTO vendor_skus (
    business_id, id, branch_id, sku_code, name, category, unit, cost_price_minor, sell_price_minor, tax_ty_cd, updated_at
  ) VALUES (?, ?, ?, ?, ?, 'Groceries', 'pack', 100, 150, 'B', ?)`)
    .run(businessId, id, branchId, id.toUpperCase(), id, now);
}

function insertReorderInputs(sqlite: DatabaseSync, businessId: string, branchId: string, skuId: string, supplierId: string, unitCostMinor: number, now: string) {
  sqlite.prepare(`INSERT INTO vendor_stock_levels (
    business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, safety_buffer, reorder_level, reserved_qty, rev, updated_at
  ) VALUES (?, ?, ?, 'default', 0, 0, 0, 5, 0, 1, ?)`)
    .run(businessId, skuId, branchId, now);
  sqlite.prepare(`INSERT INTO warehouse_reorder_rules (
    id, business_id, branch_id, warehouse_id, sku_id, min_qty, reorder_point, reorder_qty,
    max_qty, preferred_supplier, lead_time_days, effective_from, verification_status, active, created_at, updated_at
  ) VALUES (?, ?, ?, 'default', ?, 1, 5, 5, 20, ?, 2, '2025-01-01', 'NEEDS_VERIFICATION', 1, ?, ?)`)
    .run(`wrr_${branchId}_${skuId}`, businessId, branchId, skuId, supplierId, now, now);
  sqlite.prepare(`INSERT INTO supplier_price_history (
    id, business_id, branch_id, supplier_id, supplier_name, sku_id, item_name, unit_cost_minor,
    currency, source_type, effective_date, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'KES', 'QUOTE', '2026-12-01', ?)`)
    .run(`price_${branchId}_${skuId}`, businessId, branchId, supplierId, supplierId, skuId, skuId, unitCostMinor, now);
}

async function call(
  env: TestEnv,
  token: string,
  method: string,
  path: string,
  body?: Record<string, unknown>,
  staffId?: string
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
    'X-Requested-With': 'maze-web',
  };
  if (staffId) Object.assign(headers, await signStaffHeaders(env, { ...headers, 'x-staff-id': staffId }));
  const res = await workerApp.fetch(new Request(`https://maze-04b-15.test${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  }), env);
  const raw = await res.text();
  return { status: res.status, json: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

function insertPurchaseOrder(sqlite: DatabaseSync, opts: {
  id: string; businessId: string; entityId: string; branchId: string; supplierId: string; poNo: string; now: string;
}) {
  sqlite.prepare(`INSERT INTO purchase_orders (
    id, business_id, legal_entity_id, branch_id, warehouse_id, po_no, supplier_id, supplier_name,
    po_date, status, required_approvals, approval_count, approver_uids_json, currency, fx_rate,
    subtotal_minor, tax_minor, total_minor, received_value_minor, billed_value_minor,
    created_by, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'default', ?, ?, ?, '2026-12-17', 'DRAFT', 1, 0, '[]', 'KES', 1, 1000, 0, 1000, 0, 0, 'test', ?, ?, ?)`)
    .run(opts.id, opts.businessId, opts.entityId, opts.branchId, opts.poNo, opts.supplierId, opts.supplierId, `idem_${opts.id}`, opts.now, opts.now);
}

function insertApBill(sqlite: DatabaseSync, opts: {
  id: string; businessId: string; entityId: string; branchId: string; supplierId: string; billNo: string; now: string;
}) {
  sqlite.prepare(`INSERT INTO ap_bills (
    id, business_id, legal_entity_id, branch_id, supplier_id, bill_no, bill_reference_norm,
    bill_date, due_date, subtotal_minor, tax_minor, total_minor, balance_minor, status,
    idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, '2026-12-17', '2027-01-16', 1000, 0, 1000, 1000, 'OPEN', ?, ?, ?)`)
    .run(opts.id, opts.businessId, opts.entityId, opts.branchId, opts.supplierId, opts.billNo, opts.billNo.toUpperCase(), `idem_${opts.id}`, opts.now, opts.now);
}

test('procurement branch rules, price comparisons and reorder drafts stay within the assigned branch', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_proc_scope', 'token_proc_scope');
    seedBranchManager(sqlite, 'biz_proc_scope', 'staff_proc_a', 'branch_a');
    seedBranchManager(sqlite, 'biz_proc_scope', 'staff_proc_b', 'branch_b');
    const now = new Date().toISOString();
    insertSupplier(sqlite, 'biz_proc_scope', 'supplier_a', 'branch_a', now);
    insertSupplier(sqlite, 'biz_proc_scope', 'supplier_b', 'branch_b', now);
    insertSku(sqlite, 'biz_proc_scope', 'sku_a', 'branch_a', now);
    insertSku(sqlite, 'biz_proc_scope', 'sku_b', 'branch_b', now);

    const seededRules = await call(env, 'token_proc_scope', 'GET', '/api/v2/procurement/rules?branch_id=branch_a', undefined, 'staff_proc_a');
    assert.equal(seededRules.status, 200);
    sqlite.prepare(`INSERT INTO procurement_rules (
      id, business_id, branch_id, rule_key, value_int, unit, effective_from, verification_status, active, created_at, updated_at
    ) VALUES ('rule_branch_a', 'biz_proc_scope', 'branch_a', 'REORDER_MAX_DRAFT_LINES', 10, 'count', '2026-01-01', 'VERIFIED', 1, ?, ?),
             ('rule_branch_b', 'biz_proc_scope', 'branch_b', 'REORDER_MAX_DRAFT_LINES', 20, 'count', '2026-01-01', 'VERIFIED', 1, ?, ?)`)
      .run(now, now, now, now);

    const rulesA = await call(env, 'token_proc_scope', 'GET', '/api/v2/procurement/rules?branch_id=branch_a', undefined, 'staff_proc_a');
    const rulesB = await call(env, 'token_proc_scope', 'GET', '/api/v2/procurement/rules?branch_id=branch_b', undefined, 'staff_proc_b');
    assert.equal(rulesA.status, 200);
    assert.equal(rulesB.status, 200);
    const rowsA = rulesA.json.rules as Array<{ branch_id: string; id: string }>;
    const rowsB = rulesB.json.rules as Array<{ branch_id: string; id: string }>;
    assert.ok(rowsA.some((row) => row.id === 'rule_branch_a'));
    assert.ok(!rowsA.some((row) => row.id === 'rule_branch_b'));
    assert.ok(rowsB.some((row) => row.id === 'rule_branch_b'));
    assert.ok(!rowsB.some((row) => row.id === 'rule_branch_a'));

    const ruleWriteA = await call(env, 'token_proc_scope', 'POST', '/api/v2/procurement/rules', {
      branch_id: 'branch_a', rule_key: 'MATCH_QTY_TOLERANCE_BPS', value_int: 150,
      effective_from: '2026-12-17', idempotency_key: 'same-rule-key',
    }, 'staff_proc_a');
    const ruleWriteB = await call(env, 'token_proc_scope', 'POST', '/api/v2/procurement/rules', {
      branch_id: 'branch_b', rule_key: 'MATCH_QTY_TOLERANCE_BPS', value_int: 250,
      effective_from: '2026-12-17', idempotency_key: 'same-rule-key',
    }, 'staff_proc_b');
    assert.equal(ruleWriteA.status, 200);
    assert.equal(ruleWriteB.status, 200);
    assert.equal(ruleWriteB.json.deduplicated, undefined);
    const writtenRulesA = ruleWriteA.json.rules as Array<{ branch_id: string }>;
    const writtenRulesB = ruleWriteB.json.rules as Array<{ branch_id: string }>;
    assert.ok(writtenRulesA.some((rule) => rule.branch_id === 'branch_a'));
    assert.ok(!writtenRulesA.some((rule) => rule.branch_id === 'branch_b'));
    assert.ok(writtenRulesB.some((rule) => rule.branch_id === 'branch_b'));
    assert.ok(!writtenRulesB.some((rule) => rule.branch_id === 'branch_a'));

    insertReorderInputs(sqlite, 'biz_proc_scope', 'branch_a', 'sku_a', 'supplier_a', 100, now);
    insertReorderInputs(sqlite, 'biz_proc_scope', 'branch_b', 'sku_b', 'supplier_b', 10, now);
    // A branch-A reorder rule must not retain a supplier that belongs to branch B.
    sqlite.prepare("UPDATE warehouse_reorder_rules SET preferred_supplier = 'supplier_b' WHERE id = 'wrr_branch_a_sku_a'").run();
    // A cheaper price in branch B must not influence branch A's recommendation for its own SKU.
    sqlite.prepare(`INSERT INTO supplier_price_history (
      id, business_id, branch_id, supplier_id, supplier_name, sku_id, item_name, unit_cost_minor,
      currency, source_type, effective_date, created_at
    ) VALUES ('price_branch_b_for_sku_a', 'biz_proc_scope', 'branch_b', 'supplier_b', 'supplier_b', 'sku_a', 'sku_a', 1, 'KES', 'QUOTE', '2026-12-02', ?)`).run(now);

    const pricesA = await call(env, 'token_proc_scope', 'GET', '/api/v2/procurement/prices?branch_id=branch_a&sku_id=sku_a', undefined, 'staff_proc_a');
    assert.equal(pricesA.status, 200);
    const visiblePricesA = pricesA.json.history as Array<{ branch_id: string; supplier_id: string; unit_cost_minor: number }>;
    assert.equal(visiblePricesA.length, 1);
    assert.equal(visiblePricesA[0].branch_id, 'branch_a');
    assert.equal(visiblePricesA[0].supplier_id, 'supplier_a');

    const scoresA = await call(env, 'token_proc_scope', 'GET', '/api/v2/procurement/suppliers/scores', undefined, 'staff_proc_a');
    assert.equal(scoresA.status, 403);
    const recomputeScoresA = await call(env, 'token_proc_scope', 'POST', '/api/v2/procurement/suppliers/scores/recompute', {
      idempotency_key: 'branch-score-recompute',
    }, 'staff_proc_a');
    assert.equal(recomputeScoresA.status, 403);

    const plansA = await call(env, 'token_proc_scope', 'GET', '/api/v2/procurement/reorder-drafts?branch_id=branch_a&warehouse_id=default&as_of_date=2026-12-17', undefined, 'staff_proc_a');
    const plansB = await call(env, 'token_proc_scope', 'GET', '/api/v2/procurement/reorder-drafts?branch_id=branch_b&warehouse_id=default&as_of_date=2026-12-17', undefined, 'staff_proc_b');
    assert.equal(plansA.status, 200);
    assert.equal(plansB.status, 200);
    const branchAPlan = (plansA.json.plans as Array<{ supplier_id: string; lines: Array<{ sku_id: string; unit_cost_minor: number }> }>)[0];
    const branchBPlan = (plansB.json.plans as Array<{ supplier_id: string; lines: Array<{ sku_id: string; unit_cost_minor: number }> }>)[0];
    assert.equal(branchAPlan.supplier_id, 'supplier_a');
    assert.equal(branchAPlan.lines[0].sku_id, 'sku_a');
    assert.equal(branchAPlan.lines[0].unit_cost_minor, 100);
    assert.equal(branchBPlan.supplier_id, 'supplier_b');
    assert.equal(branchBPlan.lines[0].sku_id, 'sku_b');
    assert.equal(branchBPlan.lines[0].unit_cost_minor, 10);

    const draftA = await call(env, 'token_proc_scope', 'POST', '/api/v2/procurement/reorder-drafts', {
      branch_id: 'branch_a', warehouse_id: 'default', as_of_date: '2026-12-17', idempotency_key: 'same-reorder-key',
    }, 'staff_proc_a');
    const draftB = await call(env, 'token_proc_scope', 'POST', '/api/v2/procurement/reorder-drafts', {
      branch_id: 'branch_b', warehouse_id: 'default', as_of_date: '2026-12-17', idempotency_key: 'same-reorder-key',
    }, 'staff_proc_b');
    assert.equal(draftA.status, 201);
    assert.equal(draftB.status, 201);
    assert.equal((draftA.json.purchase_orders as Array<{ branch_id: string }>)[0].branch_id, 'branch_a');
    assert.equal((draftB.json.purchase_orders as Array<{ branch_id: string }>)[0].branch_id, 'branch_b');
    assert.equal(draftB.json.deduplicated, undefined);

    sqlite.prepare(`INSERT INTO sync_idempotency (
      business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
    ) VALUES (?, 'legacy-reorder-key', 'purchase_orders', 'reorder_branch_a_default', 'applied', ?, ?, ?)`)
      .run('biz_proc_scope', JSON.stringify({ ok: true, purchase_orders: [{ id: 'legacy_po_a', branch_id: 'branch_a' }] }), now, Math.floor(Date.now() / 1000) + 3600);
    const legacyDraftA = await call(env, 'token_proc_scope', 'POST', '/api/v2/procurement/reorder-drafts', {
      branch_id: 'branch_a', warehouse_id: 'default', as_of_date: '2026-12-17', idempotency_key: 'legacy-reorder-key',
    }, 'staff_proc_a');
    const legacyDraftB = await call(env, 'token_proc_scope', 'POST', '/api/v2/procurement/reorder-drafts', {
      branch_id: 'branch_b', warehouse_id: 'default', as_of_date: '2026-12-17', idempotency_key: 'legacy-reorder-key',
    }, 'staff_proc_b');
    assert.equal(legacyDraftA.status, 200);
    assert.equal(legacyDraftA.json.deduplicated, true);
    assert.equal(legacyDraftB.status, 403);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM purchase_orders WHERE business_id = ?').get('biz_proc_scope') as {n:number}).n, 2);
  } finally {
    sqlite.close();
  }
});

test('supplier price quotes validate supplier branch and SKU tenant ownership and isolate idempotency keys', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_proc_prices', 'token_proc_prices');
    seedBusiness(sqlite, 'biz_proc_prices_foreign', 'token_proc_prices_foreign');
    seedBranchManager(sqlite, 'biz_proc_prices', 'staff_price_a', 'branch_a');
    seedBranchManager(sqlite, 'biz_proc_prices', 'staff_price_b', 'branch_b');
    const now = new Date().toISOString();
    insertSupplier(sqlite, 'biz_proc_prices', 'supplier_price_a', 'branch_a', now);
    insertSupplier(sqlite, 'biz_proc_prices', 'supplier_price_b', 'branch_b', now);
    insertSku(sqlite, 'biz_proc_prices', 'sku_price_a', 'branch_a', now);
    insertSku(sqlite, 'biz_proc_prices', 'sku_price_b', 'branch_b', now);
    insertSku(sqlite, 'biz_proc_prices_foreign', 'sku_price_foreign', 'branch_a', now);

    const foreignSupplier = await call(env, 'token_proc_prices', 'POST', '/api/v2/procurement/prices', {
      branch_id: 'branch_a', supplier_id: 'supplier_price_b', sku_id: 'sku_price_a',
      item_name: 'Branch A item', unit_cost_minor: 100, idempotency_key: 'foreign-supplier',
    }, 'staff_price_a');
    assert.equal(foreignSupplier.status, 404);

    const foreignSku = await call(env, 'token_proc_prices', 'POST', '/api/v2/procurement/prices', {
      branch_id: 'branch_a', supplier_id: 'supplier_price_a', sku_id: 'sku_price_foreign',
      item_name: 'Foreign branch SKU', unit_cost_minor: 100, idempotency_key: 'foreign-sku',
    }, 'staff_price_a');
    assert.equal(foreignSku.status, 404);

    const quoteA = await call(env, 'token_proc_prices', 'POST', '/api/v2/procurement/prices', {
      branch_id: 'branch_a', supplier_id: 'supplier_price_a', sku_id: 'sku_price_a',
      item_name: 'Branch A item', unit_cost_minor: 100, idempotency_key: 'same-price-key',
    }, 'staff_price_a');
    const quoteB = await call(env, 'token_proc_prices', 'POST', '/api/v2/procurement/prices', {
      branch_id: 'branch_b', supplier_id: 'supplier_price_b', sku_id: 'sku_price_b',
      item_name: 'Branch B item', unit_cost_minor: 200, idempotency_key: 'same-price-key',
    }, 'staff_price_b');
    assert.equal(quoteA.status, 201);
    assert.equal(quoteB.status, 201);
    assert.equal((quoteA.json.price_entry as { branch_id: string }).branch_id, 'branch_a');
    assert.equal((quoteB.json.price_entry as { branch_id: string }).branch_id, 'branch_b');
    assert.equal(quoteB.json.deduplicated, undefined);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM supplier_price_history WHERE business_id = ? AND idempotency_key IN (?, ?)').get('biz_proc_prices', 'branch_a:same-price-key', 'branch_b:same-price-key') as {n:number}).n, 2);

    sqlite.prepare(`INSERT INTO supplier_price_history (
      id, business_id, branch_id, supplier_id, supplier_name, sku_id, item_name, unit_cost_minor,
      currency, source_type, effective_date, idempotency_key, created_at
    ) VALUES ('price_legacy_a', 'biz_proc_prices', 'branch_a', 'supplier_price_a', 'supplier_price_a', 'sku_price_a', 'Legacy quote', 150, 'KES', 'QUOTE', '2026-12-01', 'legacy-price-key', ?)`).run(now);
    sqlite.prepare(`INSERT INTO sync_idempotency (
      business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
    ) VALUES (?, 'legacy-price-key', 'supplier_price_history', 'price_legacy_a', 'applied', ?, ?, ?)`)
      .run('biz_proc_prices', JSON.stringify({ ok: true, price_entry: { id: 'price_legacy_a', branch_id: 'branch_a' } }), now, Math.floor(Date.now() / 1000) + 3600);
    const legacyQuoteA = await call(env, 'token_proc_prices', 'POST', '/api/v2/procurement/prices', {
      branch_id: 'branch_a', supplier_id: 'supplier_price_a', sku_id: 'sku_price_a',
      item_name: 'Legacy quote', unit_cost_minor: 150, idempotency_key: 'legacy-price-key',
    }, 'staff_price_a');
    const legacyQuoteB = await call(env, 'token_proc_prices', 'POST', '/api/v2/procurement/prices', {
      branch_id: 'branch_b', supplier_id: 'supplier_price_b', sku_id: 'sku_price_b',
      item_name: 'Different branch quote', unit_cost_minor: 250, idempotency_key: 'legacy-price-key',
    }, 'staff_price_b');
    assert.equal(legacyQuoteA.status, 200);
    assert.equal(legacyQuoteA.json.deduplicated, true);
    assert.equal(legacyQuoteB.status, 403);
  } finally {
    sqlite.close();
  }
});

test('requisition conversion rejects a SKU from another tenant without creating a purchase order', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_proc_convert', 'token_proc_convert');
    seedBusiness(sqlite, 'biz_proc_convert_foreign', 'token_proc_convert_foreign');
    seedBranchManager(sqlite, 'biz_proc_convert', 'staff_convert_a', 'branch_a');
    const now = new Date().toISOString();
    insertSupplier(sqlite, 'biz_proc_convert', 'supplier_convert_a', 'branch_a', now);
    insertSku(sqlite, 'biz_proc_convert_foreign', 'sku_convert_foreign', 'branch_a', now);
    sqlite.prepare(`INSERT INTO purchase_requisitions (
      id, business_id, branch_id, warehouse_id, req_no, req_date, preferred_supplier_id,
      status, requested_by, idempotency_key, created_at, updated_at
    ) VALUES ('req_foreign_sku', 'biz_proc_convert', 'branch_a', 'default', 'PR-CONVERT-A',
      '2026-12-17', 'supplier_convert_a', 'APPROVED', 'staff_convert_a', 'idem_req_foreign_sku', ?, ?)`)
      .run(now, now);
    sqlite.prepare(`INSERT INTO purchase_requisition_lines (
      id, requisition_id, business_id, line_no, sku_id, item_name, qty_requested,
      estimated_unit_cost_minor, estimated_total_minor, created_at
    ) VALUES ('req_line_foreign_sku', 'req_foreign_sku', 'biz_proc_convert', 1,
      'sku_convert_foreign', 'Foreign tenant SKU', 1, 100, 100, ?)`).run(now);

    const converted = await call(env, 'token_proc_convert', 'POST', '/api/v2/procurement/requisitions/req_foreign_sku/convert-to-po', {
      branch_id: 'branch_a', supplier_id: 'supplier_convert_a', idempotency_key: 'convert-foreign-sku',
    }, 'staff_convert_a');
    assert.equal(converted.status, 404);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM purchase_orders WHERE business_id = ?').get('biz_proc_convert') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT status FROM purchase_requisitions WHERE business_id = ? AND id = ?').get('biz_proc_convert', 'req_foreign_sku') as {status:string}).status, 'APPROVED');
  } finally {
    sqlite.close();
  }
});

test('three-way match authorizes the purchase-order branch before replay and rejects foreign AP bills', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_proc_match', 'token_proc_match');
    seedBranchManager(sqlite, 'biz_proc_match', 'staff_match_a', 'branch_a');
    const now = new Date().toISOString();
    insertSupplier(sqlite, 'biz_proc_match', 'supplier_match_a', 'branch_a', now);
    insertSupplier(sqlite, 'biz_proc_match', 'supplier_match_b', 'branch_b', now);
    insertPurchaseOrder(sqlite, {
      id: 'po_match_a', businessId: 'biz_proc_match', entityId: 'entity_biz_proc_match',
      branchId: 'branch_a', supplierId: 'supplier_match_a', poNo: 'PO-A', now,
    });
    insertPurchaseOrder(sqlite, {
      id: 'po_match_b', businessId: 'biz_proc_match', entityId: 'entity_biz_proc_match',
      branchId: 'branch_b', supplierId: 'supplier_match_b', poNo: 'PO-B', now,
    });
    insertApBill(sqlite, {
      id: 'bill_match_b', businessId: 'biz_proc_match', entityId: 'entity_biz_proc_match',
      branchId: 'branch_b', supplierId: 'supplier_match_b', billNo: 'BILL-B', now,
    });
    sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
      VALUES ('entity_proc_match_other', 'org_biz_proc_match', 'biz_proc_match', 'Other Procurement Entity', 0, ?, ?)`).run(now, now);
    insertApBill(sqlite, {
      id: 'bill_wrong_entity', businessId: 'biz_proc_match', entityId: 'entity_proc_match_other',
      branchId: 'branch_a', supplierId: 'supplier_match_a', billNo: 'BILL-WRONG-ENTITY', now,
    });
    seedBusiness(sqlite, 'biz_proc_foreign', 'token_proc_foreign');
    insertApBill(sqlite, {
      id: 'bill_foreign_tenant', businessId: 'biz_proc_foreign', entityId: 'entity_biz_proc_foreign',
      branchId: 'branch_a', supplierId: 'supplier_foreign', billNo: 'FOREIGN-BILL', now,
    });
    sqlite.prepare(`INSERT INTO procurement_three_way_matches (
      id, business_id, legal_entity_id, branch_id, match_no, po_id, supplier_id, bill_id, bill_no,
      match_date, grn_ids_json, match_status, qty_variance, price_variance_minor, tax_variance_minor,
      grni_cleared_minor, input_vat_minor, ppv_minor, bill_total_minor, created_by, idempotency_key, created_at
    ) VALUES ('match_secret', 'biz_proc_match', 'entity_biz_proc_match', 'branch_a', 'MATCH-A',
      'po_match_a', 'supplier_match_a', NULL, 'BILL-A', '2026-12-17', '[]', 'MATCHED',
      0, 0, 0, 0, 0, 0, 1000, 'test', 'legacy-match-secret', ?)`).run(now);
    sqlite.prepare(`INSERT INTO sync_idempotency (
      business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
    ) VALUES (?, ?, 'procurement_three_way_matches', ?, 'applied', ?, ?, ?)`)
      .run('biz_proc_match', 'foreign-po-replay', 'match_secret', JSON.stringify({ ok: true, secret: 'branch_a_match' }), now, Math.floor(Date.now() / 1000) + 3600);

    const foreignPo = await call(env, 'token_proc_match', 'POST', '/api/v2/procurement/three-way-match', {
      branch_id: 'branch_a', po_id: 'po_match_b', bill_no: 'BILL-B', idempotency_key: 'foreign-po-replay',
    }, 'staff_match_a');
    assert.equal(foreignPo.status, 403);
    assert.equal(foreignPo.json.secret, undefined);

    const sameBranchLegacyReplay = await call(env, 'token_proc_match', 'POST', '/api/v2/procurement/three-way-match', {
      branch_id: 'branch_a', po_id: 'po_match_a', bill_no: 'BILL-A', idempotency_key: 'foreign-po-replay',
    }, 'staff_match_a');
    assert.equal(sameBranchLegacyReplay.status, 200);
    assert.equal(sameBranchLegacyReplay.json.secret, 'branch_a_match');
    assert.equal(sameBranchLegacyReplay.json.deduplicated, true);

    const foreignBranchBill = await call(env, 'token_proc_match', 'POST', '/api/v2/procurement/three-way-match', {
      branch_id: 'branch_a', po_id: 'po_match_a', bill_id: 'bill_match_b',
      bill_no: 'BILL-B', idempotency_key: 'foreign-branch-bill',
    }, 'staff_match_a');
    assert.equal(foreignBranchBill.status, 404);

    const wrongEntityBill = await call(env, 'token_proc_match', 'POST', '/api/v2/procurement/three-way-match', {
      branch_id: 'branch_a', po_id: 'po_match_a', bill_id: 'bill_wrong_entity',
      bill_no: 'BILL-WRONG-ENTITY', idempotency_key: 'wrong-entity-bill',
    }, 'staff_match_a');
    assert.equal(wrongEntityBill.status, 404);

    const foreignTenantBill = await call(env, 'token_proc_match', 'POST', '/api/v2/procurement/three-way-match', {
      branch_id: 'branch_a', po_id: 'po_match_a', bill_id: 'bill_foreign_tenant',
      bill_no: 'FOREIGN-BILL', idempotency_key: 'foreign-tenant-bill',
    }, 'staff_match_a');
    assert.equal(foreignTenantBill.status, 404);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM procurement_three_way_matches WHERE business_id = ? AND id != 'match_secret'").get('biz_proc_match') as {n:number}).n, 0);
  } finally {
    sqlite.close();
  }
});

test('branch-restricted procurement actors cannot create global rules, mutate foreign IDs, or replay foreign operations', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_proc_boundary', 'token_proc_boundary');
    seedBranchManager(sqlite, 'biz_proc_boundary', 'staff_proc_boundary', 'branch_a');
    const now = new Date().toISOString();
    insertPurchaseOrder(sqlite, {
      id: 'po_branch_b', businessId: 'biz_proc_boundary', entityId: 'entity_biz_proc_boundary',
      branchId: 'branch_b', supplierId: 'supplier_b', poNo: 'PO-B', now,
    });
    sqlite.prepare(`INSERT INTO purchase_requisitions (
      id, business_id, branch_id, warehouse_id, req_no, req_date, status, requested_by,
      idempotency_key, created_at, updated_at
    ) VALUES ('req_branch_b', 'biz_proc_boundary', 'branch_b', 'default', 'REQ-B',
      '2026-12-17', 'DRAFT', 'requester', 'idem_req_branch_b', ?, ?)`).run(now, now);
    const beforePo = sqlite.prepare('SELECT status, branch_id FROM purchase_orders WHERE id = ?').get('po_branch_b') as Record<string, unknown>;
    const beforeReq = sqlite.prepare('SELECT status, branch_id FROM purchase_requisitions WHERE id = ?').get('req_branch_b') as Record<string, unknown>;

    const foreignActions: Array<[string, Record<string, unknown>]> = [
      ['/api/v2/procurement/requisitions/req_branch_b/decide', { decision: 'SUBMIT', idempotency_key: 'foreign-req-submit' }],
      ['/api/v2/procurement/requisitions/req_branch_b/convert-to-po', { idempotency_key: 'foreign-req-convert' }],
      ['/api/v2/procurement/purchase-orders/po_branch_b/submit', { idempotency_key: 'foreign-po-submit' }],
      ['/api/v2/procurement/purchase-orders/po_branch_b/approve', { idempotency_key: 'foreign-po-approve' }],
      ['/api/v2/procurement/purchase-orders/po_branch_b/issue', { idempotency_key: 'foreign-po-issue' }],
      ['/api/v2/procurement/purchase-orders/po_branch_b/cancel', { idempotency_key: 'foreign-po-cancel' }],
      ['/api/v2/procurement/grns', { po_id: 'po_branch_b', idempotency_key: 'foreign-grn' }],
      ['/api/v2/procurement/three-way-match', { po_id: 'po_branch_b', bill_no: 'BILL-B', idempotency_key: 'foreign-match' }],
    ];
    for (const [path, body] of foreignActions) {
      const response = await call(env, 'token_proc_boundary', 'POST', path, body, 'staff_proc_boundary');
      assert.equal(response.status, 403, path);
    }

    const globalRule = await call(env, 'token_proc_boundary', 'POST', '/api/v2/procurement/rules', {
      branch_id: '*', rule_key: 'REORDER_MAX_DRAFT_LINES', value_int: 88,
      effective_from: '2026-12-17', idempotency_key: 'global-rule-attempt',
    }, 'staff_proc_boundary');
    assert.equal(globalRule.status, 403);
    assert.equal((sqlite.prepare("SELECT COUNT(*) AS n FROM procurement_rules WHERE business_id = ? AND branch_id = '*' AND value_int = 88").get('biz_proc_boundary') as {n:number}).n, 0);

    assert.deepEqual({ ...(sqlite.prepare('SELECT status, branch_id FROM purchase_orders WHERE id = ?').get('po_branch_b') as Record<string, unknown>) }, { ...beforePo });
    assert.deepEqual({ ...(sqlite.prepare('SELECT status, branch_id FROM purchase_requisitions WHERE id = ?').get('req_branch_b') as Record<string, unknown>) }, { ...beforeReq });
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM goods_received_notes WHERE business_id = ?').get('biz_proc_boundary') as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM procurement_three_way_matches WHERE business_id = ?').get('biz_proc_boundary') as {n:number}).n, 0);
  } finally {
    sqlite.close();
  }
});

test('procurement idempotency replay validates operation and stored resource branch', async () => {
  const { sqlite, env } = setup();
  try {
    seedBusiness(sqlite, 'biz_proc_replay_guard', 'token_proc_replay_guard');
    seedBranchManager(sqlite, 'biz_proc_replay_guard', 'staff_proc_replay_guard', 'branch_a');
    const now = new Date().toISOString();
    const expiry = Math.floor(Date.now() / 1000) + 3600;
    insertPurchaseOrder(sqlite, {
      id: 'po_branch_a', businessId: 'biz_proc_replay_guard', entityId: 'entity_biz_proc_replay_guard',
      branchId: 'branch_a', supplierId: 'supplier_a', poNo: 'PO-A', now,
    });
    sqlite.prepare(`INSERT INTO purchase_requisitions (
      id, business_id, branch_id, warehouse_id, req_no, req_date, status, requested_by,
      idempotency_key, created_at, updated_at
    ) VALUES ('req_branch_b', 'biz_proc_replay_guard', 'branch_b', 'default', 'REQ-B',
      '2026-12-17', 'DRAFT', 'requester', 'idem_req_branch_b', ?, ?)`).run(now, now);
    const insertReplay = sqlite.prepare(`INSERT INTO sync_idempotency (
      business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
    ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)`);
    insertReplay.run('biz_proc_replay_guard', 'branch_a:wrong-operation', 'purchase_orders', 'po_branch_a', JSON.stringify({ ok: true, secret: 'purchase-order-response' }), now, expiry);
    insertReplay.run('biz_proc_replay_guard', 'branch_a:foreign-resource', 'purchase_requisitions', 'req_branch_b', JSON.stringify({ ok: true, secret: 'branch-b-requisition' }), now, expiry);

    const wrongOperation = await call(env, 'token_proc_replay_guard', 'POST', '/api/v2/procurement/requisitions', {
      branch_id: 'branch_a', idempotency_key: 'wrong-operation',
      lines: [{ item_name: 'New item', qty_requested: 1, estimated_unit_cost_minor: 100 }],
    }, 'staff_proc_replay_guard');
    assert.equal(wrongOperation.status, 409);
    assert.equal(wrongOperation.json.secret, undefined);

    const foreignResource = await call(env, 'token_proc_replay_guard', 'POST', '/api/v2/procurement/requisitions', {
      branch_id: 'branch_a', idempotency_key: 'foreign-resource',
      lines: [{ item_name: 'New item', qty_requested: 1, estimated_unit_cost_minor: 100 }],
    }, 'staff_proc_replay_guard');
    assert.equal(foreignResource.status, 403);
    assert.equal(foreignResource.json.secret, undefined);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM purchase_requisitions WHERE business_id = ?').get('biz_proc_replay_guard') as {n:number}).n, 1);
  } finally {
    sqlite.close();
  }
});

test('procurement route policies and handlers retain resource branch checks', () => {
  const source = readFileSync('worker/modules/procurement/routes.ts', 'utf8');
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  const branchRoutes = [
    'GET /api/v2/procurement/rules',
    'GET /api/v2/procurement/reorder-drafts',
    'POST /api/v2/procurement/rules',
    'POST /api/v2/procurement/requisitions',
    'POST /api/v2/procurement/purchase-orders',
    'POST /api/v2/procurement/prices',
    'POST /api/v2/procurement/reorder-drafts',
    'POST /api/v2/procurement/requisitions/:id/decide',
    'POST /api/v2/procurement/requisitions/:id/convert-to-po',
    'POST /api/v2/procurement/purchase-orders/:id/submit',
    'POST /api/v2/procurement/purchase-orders/:id/approve',
    'POST /api/v2/procurement/purchase-orders/:id/issue',
    'POST /api/v2/procurement/purchase-orders/:id/cancel',
    'POST /api/v2/procurement/grns',
    'POST /api/v2/procurement/three-way-match',
  ];
  for (const route of branchRoutes) {
    assert.ok(policies.includes(`"${route}": {`), `missing policy for ${route}`);
    const line = policies.split('\n').find((entry) => entry.includes(`"${route}":`));
    assert.ok(line?.includes('"branchScope":"branch"'), `resource action must resolve branch before handler: ${route}`);
  }
  const routeBlock = (start: string, end: string) => {
    const startAt = source.indexOf(start);
    const endAt = source.indexOf(end, startAt + start.length);
    assert.ok(startAt >= 0 && endAt > startAt, `missing handler block ${start}`);
    return source.slice(startAt, endAt);
  };
  const listRoutes = [
    ["router.get('/api/v2/procurement/requisitions'", "router.post('/api/v2/procurement/requisitions'"],
    ["router.get('/api/v2/procurement/purchase-orders'", "router.post('/api/v2/procurement/purchase-orders'"],
    ["router.get('/api/v2/procurement/grns'", "router.post('/api/v2/procurement/grns'"],
    ["router.get('/api/v2/procurement/three-way-match'", "router.post('/api/v2/procurement/three-way-match'"],
    ["router.get('/api/v2/procurement/prices'", "router.post('/api/v2/procurement/prices'"],
  ] as const;
  for (const [start, end] of listRoutes) {
    const block = routeBlock(start, end);
    assert.ok(block.includes('resolveConsolidatedOrBranchScope'), `list must resolve consolidated/branch scope: ${start}`);
    assert.ok(block.includes('branchFilter'), `list must apply branch filter: ${start}`);
  }
  const mutationGuards: Array<[string, string, string[]]> = [
    ["router.get('/api/v2/procurement/rules'", "router.post('/api/v2/procurement/rules'", ["requirePermission(ctx, 'reports.view', branchId)"]],
    ["router.post('/api/v2/procurement/rules'", "router.get('/api/v2/procurement/requisitions'", ["requirePermission(", "allRules.filter", "checkBranchScopedProcurementReplay"]],
    ["router.post('/api/v2/procurement/requisitions'", "router.post('/api/v2/procurement/requisitions/:id/decide'", ["requirePermission(ctx, 'purchases.create', branchId)", "assertProcurementSupplierBranch", "assertProcurementSkusTenant", "assertProcurementSuppliersBranch"]],
    ["router.post('/api/v2/procurement/requisitions/:id/decide'", "router.post('/api/v2/procurement/requisitions/:id/convert-to-po'", ["requirePermission(ctx, 'purchases.approve', branchId)"]],
    ["router.post('/api/v2/procurement/requisitions/:id/convert-to-po'", "router.get('/api/v2/procurement/purchase-orders'", ["resolveSupplierInfo", "assertProcurementWarehouseBranch", "assertProcurementSkusTenant"]],
    ["router.post('/api/v2/procurement/purchase-orders'", "router.post('/api/v2/procurement/purchase-orders/:id/submit'", ["resolveSupplierInfo", "assertProcurementWarehouseBranch", "assertProcurementSkusTenant"]],
    ["router.post('/api/v2/procurement/purchase-orders/:id/submit'", "router.post('/api/v2/procurement/purchase-orders/:id/approve'", ["requirePermission(ctx, 'purchases.create', branchId)"]],
    ["router.post('/api/v2/procurement/purchase-orders/:id/approve'", "router.post('/api/v2/procurement/purchase-orders/:id/issue'", ["requirePermission(ctx, 'purchases.approve', branchId)"]],
    ["router.post('/api/v2/procurement/purchase-orders/:id/issue'", "router.post('/api/v2/procurement/purchase-orders/:id/cancel'", ["requirePermission(ctx, 'purchases.approve', branchId)"]],
    ["router.post('/api/v2/procurement/purchase-orders/:id/cancel'", "router.get('/api/v2/procurement/grns'", ["requirePermission(ctx, 'purchases.approve', branchId)"]],
    ["router.post('/api/v2/procurement/grns'", "router.get('/api/v2/procurement/three-way-match'", ["assertProcurementWarehouseBranch", "assertProcurementSupplierBranch", "assertProcurementSkusTenant"]],
    ["router.post('/api/v2/procurement/three-way-match'", "router.get('/api/v2/procurement/suppliers/scores'", ["resolveBranchId(ctx, poRow.branch_id)", "checkBranchScopedProcurementReplay", "linkedBill.branch_id"]],
    ["router.get('/api/v2/procurement/suppliers/scores'", "router.post('/api/v2/procurement/suppliers/scores/recompute'", ["scope !== '__consolidated__'"]],
    ["router.post('/api/v2/procurement/suppliers/scores/recompute'", "router.get('/api/v2/procurement/prices'", ["scope !== '__consolidated__'"]],
    ["router.post('/api/v2/procurement/prices'", "router.get('/api/v2/procurement/reorder-drafts'", ["resolveSupplierInfo", "assertProcurementSkuTenant", "checkBranchScopedProcurementReplay"]],
    ["router.get('/api/v2/procurement/reorder-drafts'", "router.post('/api/v2/procurement/reorder-drafts'", ["requirePermission(ctx, 'reports.view', branchId)", "assertProcurementWarehouseBranch"]],
    ["router.post('/api/v2/procurement/reorder-drafts'", "async function computeReorderPlansForWarehouse(", ["assertProcurementWarehouseBranch", "assertProcurementSupplierBranch", "assertProcurementSkusTenant", "checkBranchScopedProcurementReplay"]],
  ];
  for (const [start, end, needles] of mutationGuards) {
    const block = routeBlock(start, end);
    for (const needle of needles) {
      assert.ok(block.includes(needle), `missing resource guard "${needle}" in ${start}`);
    }
  }
  const consolidatedRoutes = [
    'GET /api/v2/procurement/suppliers/scores',
    'POST /api/v2/procurement/suppliers/scores/recompute',
  ];
  for (const route of consolidatedRoutes) {
    const line = policies.split('\n').find((entry) => entry.includes(`"${route}":`));
    assert.ok(line?.includes('"branchScope":"consolidated"'), `supplier score operation must retain consolidated scope: ${route}`);
  }
  assert.ok(source.includes('assertProcurementSkuTenant(env.DB, businessId, skuId)'));
  assert.ok(source.includes('WHERE business_id = ? AND branch_id = ?'));
  assert.ok(source.includes("SELECT id, name FROM ap_suppliers WHERE business_id = ? AND (branch_id = ? OR branch_id = '*')"));
  assert.ok(source.includes('const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;'));
  assert.ok(source.includes("WHERE business_id = ? AND id = ? LIMIT 1"));
  assert.ok(source.includes('resolveBranchId(ctx, poRow.branch_id)'));
  assert.ok(source.includes("resolveConsolidatedOrBranchScope(ctx, '*', { allowStar: true })"));
  assert.ok(source.includes("'purchase_requisitions' | 'purchase_orders' | 'goods_received_notes'"));
  assert.equal((source.match(/checkIdempotencyReplay\(env\.DB/g) || []).length, 0);
  const threeWayStart = source.indexOf("router.post('/api/v2/procurement/three-way-match'");
  const scoresStart = source.indexOf("router.get('/api/v2/procurement/suppliers/scores'");
  const threeWayHandler = source.slice(threeWayStart, scoresStart);
  assert.equal((threeWayHandler.match(/computeAndPersistSupplierScore\(/g) || []).length, 2);
  assert.equal((threeWayHandler.match(/if \(resolveConsolidatedOrBranchScope\(ctx, null\) === '__consolidated__'\)/g) || []).length, 2);
  assert.match(threeWayHandler, /UPDATE goods_received_note_lines[\s\S]*?AND po_id = \?[\s\S]*?branch_id = \?/);
  assert.match(threeWayHandler, /UPDATE purchase_order_lines[\s\S]*?AND po_id = \?/);
  assert.match(threeWayHandler, /UPDATE purchase_orders[\s\S]*?AND branch_id = \?/);
  assert.match(threeWayHandler, /UPDATE goods_received_notes[\s\S]*?AND branch_id = \?/);
});
