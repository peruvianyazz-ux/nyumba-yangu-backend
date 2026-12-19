import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

type TestEnv = Parameters<typeof workerApp.fetch>[1];
const sha256 = (value: string) => crypto.createHash('sha256').update(value).digest('hex');

function setup() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const env = {
    DB: createSqliteD1Adapter(sqlite),
    JWT_SECRET: sha256('maze-04b-17-hardware-test-secret'),
    ENVIRONMENT: 'test',
    NODE_ENV: 'test',
  } as unknown as TestEnv;
  return { sqlite, env };
}

function seedHardwareBusiness(sqlite: DatabaseSync, businessId: string, token: string) {
  const now = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const profile = JSON.stringify({
    shop_name: 'Hardware Test Business',
    county: 'Nairobi',
    town: 'Nairobi',
    business_type: 'Hardware',
    tax_regime: 'vat_registered',
    branch_ids: ['main', 'branch_b'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const state = JSON.stringify({
    skus: [], sales: [], restocks: [], dispatches: [],
    subscription_tier: 'enterprise', subscription_billing: 'monthly',
    subscription_paid_until: paidUntil,
  });
  sqlite.prepare(`INSERT INTO users (
    uid, username, salt, iterations, hash, admin, role, msg_visible, vendor_profile,
    approved, email, email_verified, pending, created, created_ts
  ) VALUES (?, ?, 'salt', 100000, 'hash', 0, 'vendor', 1, ?, 1, ?, 1, 0, ?, ?)`)
    .run(businessId, businessId, profile, `${businessId}@example.test`, now, nowSec);
  sqlite.prepare(`INSERT INTO sessions (digest, id, uid, expires, device_label, created, last_seen)
    VALUES (?, ?, ?, ?, 'test', ?, ?)`)
    .run(sha256(token), `sess_${businessId}`, businessId, nowSec + 86_400, now, now);
  sqlite.prepare(`INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
    VALUES (?, ?, ?, 'dual', 1)`).run(businessId, state, now);
  sqlite.prepare(`INSERT INTO organisations (id, owner_uid, name, created_at, updated_at)
    VALUES (?, ?, 'Hardware Test Business', ?, ?)`).run(`org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
    VALUES (?, ?, ?, 'Hardware Test Business', 1, ?, ?)`)
    .run(`entity_${businessId}`, `org_${businessId}`, businessId, now, now);
  sqlite.prepare(`INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'Hardware', 'Hardware Test Business', 'ACTIVE', ?, ?)`)
    .run(businessId, businessId, `org_${businessId}`, `entity_${businessId}`, now, now);
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`)
    .run(businessId, `entity_${businessId}`, now, now);
  sqlite.prepare(`INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
    VALUES (?, 'branch_b', ?, 'B', 'Branch B', 0, 1, ?, ?)`)
    .run(businessId, `entity_${businessId}`, now, now);
}

function seedBranchManager(sqlite: DatabaseSync, businessId: string, staffId: string) {
  seedTestStaff(sqlite, { businessId, staffId, role: 'manager' });
  sqlite.prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main' WHERE id = ? AND business_id = ?")
    .run(`ra_${businessId}_${staffId}`, businessId);
}

async function call(
  env: TestEnv,
  token: string,
  method: 'GET' | 'POST',
  path: string,
  body?: Record<string, unknown>,
  staffId?: string
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (method === 'POST') headers['Content-Type'] = 'application/json';
  if (staffId) {
    headers['x-staff-id'] = staffId;
    Object.assign(headers, await signStaffHeaders(env, headers));
  }
  const response = await workerApp.fetch(
    new Request(`https://maze-hardware.test${path}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body || {}) : undefined,
    }),
    env,
  );
  const raw = await response.text();
  return { status: response.status, data: raw ? JSON.parse(raw) as Record<string, unknown> : {} };
}

function seedProject(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO projects (
    id, business_id, legal_entity_id, branch_id, project_code, name, start_date,
    created_by, idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, 'Test project', '2026-12-17', 'seed', ?, ?, ?)`)
    .run(id, businessId, `entity_${businessId}`, branchId, `PRJ-${id}`, `seed-${id}`, now, now);
}

function seedItem(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, skuId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_dimensional_items (
    id, business_id, branch_id, sku_id, item_name, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test item', ?, ?)`)
    .run(id, businessId, branchId, skuId, now, now);
}

function seedStockPiece(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, skuId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_stock_pieces (
    id, business_id, branch_id, sku_id, item_name, piece_code, original_length_mm,
    remaining_length_mm, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test stock', ?, 1000, 1000, ?, ?)`)
    .run(id, businessId, branchId, skuId, `PC-${id}`, now, now);
}

function seedProjectQuote(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_quotations (
    id, business_id, branch_id, quote_no, quote_date, valid_until,
    idempotency_key, created_at, updated_at
  ) VALUES (?, ?, ?, ?, '2026-12-17', '2027-01-17', ?, ?, ?)`)
    .run(id, businessId, branchId, `Q-${id}`, `seed-${id}`, now, now);
}

function seedContractor(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, creditUsed = 0) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_contractors (
    id, business_id, branch_id, contractor_code, company_name, credit_used_minor, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test contractor', ?, ?, ?)`)
    .run(id, businessId, branchId, `CTR-${id}`, creditUsed, now, now);
}

function seedInvoice(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, contractorId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_project_invoices (
    id, business_id, legal_entity_id, branch_id, invoice_no, invoice_date, due_date,
    contractor_id, total_minor, paid_minor, balance_minor, status, idempotency_key,
    created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, '2026-12-01', '2026-12-31', ?, 5000, 0, 5000, 'OPEN', ?, 'seed', ?, ?)`)
    .run(id, businessId, `entity_${businessId}`, branchId, `INV-${id}`, contractorId, `seed-${id}`, now, now);
}

function seedApSupplier(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO ap_suppliers (id, business_id, branch_id, name, created_at, updated_at)
    VALUES (?, ?, ?, 'Test supplier', ?, ?)`).run(id, businessId, branchId, now, now);
}

function seedDelivery(sqlite: DatabaseSync, businessId: string, id: string, branchId: string, projectId: string | null = null) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_deliveries (
    id, business_id, branch_id, delivery_no, project_id, scheduled_date,
    site_address, status, idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, ?, '2026-12-17', 'Test site', 'SCHEDULED', ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, `DEL-${id}`, projectId, `seed-${id}`, now, now);
}

function seedBoq(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_boqs (
    id, business_id, branch_id, boq_no, project_name, idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test project', ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, `BOQ-${id}`, `seed-${id}`, now, now);
}

function seedBoqLine(sqlite: DatabaseSync, businessId: string, id: string, boqId: string, lineNo = 1) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_boq_lines (
    id, business_id, boq_id, line_no, item_name, net_qty_milli, gross_qty_milli, created_at
  ) VALUES (?, ?, ?, ?, 'Test line', 1000, 1000, ?)`)
    .run(id, businessId, boqId, lineNo, now);
}

function seedQuotationLine(sqlite: DatabaseSync, businessId: string, id: string, quotationId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_quotation_lines (
    id, business_id, quotation_id, line_no, item_name, qty_milli, created_at
  ) VALUES (?, ?, ?, 1, 'Test line', 1000, ?)`)
    .run(id, businessId, quotationId, now);
}

function seedPolicyRule(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_policy_rules (
    id, business_id, branch_id, rule_key, value_int, effective_from, created_at, updated_at
  ) VALUES (?, ?, ?, 'KERF_WIDTH_MM', 3, '2026-01-01', ?, ?)`)
    .run(id, businessId, branchId, now, now);
}

function seedTaxRule(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_tax_rules (
    id, business_id, branch_id, tax_code, label, rate_bps, effective_from, created_at, updated_at
  ) VALUES (?, ?, ?, ?, 'Test tax', 1600, '2026-01-01', ?, ?)`)
    .run(id, businessId, branchId, `TAX-${id}`, now, now);
}

function seedSupplierQuote(sqlite: DatabaseSync, businessId: string, id: string, branchId: string) {
  const now = new Date().toISOString();
  sqlite.prepare(`INSERT INTO hw_supplier_quotes (
    id, business_id, branch_id, item_name, supplier_name, quoted_price_minor,
    normalized_base_price_minor, valid_from, idempotency_key, created_by, created_at, updated_at
  ) VALUES (?, ?, ?, 'Test material', 'Test supplier', 1000, 1000, '2026-12-01', ?, 'seed', ?, ?)`)
    .run(id, businessId, branchId, `seed-${id}`, now, now);
}

test('Hardware bootstrap returns only the selected branch and parent-owned BOQ/quotation lines', async () => {
  const { sqlite, env } = setup();
  try {
    seedHardwareBusiness(sqlite, 'biz_hw_bootstrap', 'token_hw_bootstrap');
    seedBranchManager(sqlite, 'biz_hw_bootstrap', 'staff_hw_bootstrap');
    seedPolicyRule(sqlite, 'biz_hw_bootstrap', 'policy_main', 'main');
    seedPolicyRule(sqlite, 'biz_hw_bootstrap', 'policy_b', 'branch_b');
    seedTaxRule(sqlite, 'biz_hw_bootstrap', 'tax_main', 'main');
    seedTaxRule(sqlite, 'biz_hw_bootstrap', 'tax_b', 'branch_b');
    seedItem(sqlite, 'biz_hw_bootstrap', 'item_main', 'main', 'SKU-MAIN');
    seedItem(sqlite, 'biz_hw_bootstrap', 'item_b', 'branch_b', 'SKU-B');
    seedContractor(sqlite, 'biz_hw_bootstrap', 'contractor_main', 'main');
    seedContractor(sqlite, 'biz_hw_bootstrap', 'contractor_b', 'branch_b');
    seedBoq(sqlite, 'biz_hw_bootstrap', 'boq_main', 'main');
    seedBoq(sqlite, 'biz_hw_bootstrap', 'boq_b', 'branch_b');
    seedBoqLine(sqlite, 'biz_hw_bootstrap', 'boq_line_main', 'boq_main');
    seedBoqLine(sqlite, 'biz_hw_bootstrap', 'boq_line_b', 'boq_b');
    seedBoqLine(sqlite, 'biz_hw_bootstrap', 'boq_line_wrong_parent', 'boq_b', 2);
    seedProjectQuote(sqlite, 'biz_hw_bootstrap', 'quote_main', 'main');
    seedProjectQuote(sqlite, 'biz_hw_bootstrap', 'quote_b', 'branch_b');
    seedQuotationLine(sqlite, 'biz_hw_bootstrap', 'quote_line_main', 'quote_main');
    seedQuotationLine(sqlite, 'biz_hw_bootstrap', 'quote_line_b', 'quote_b');
    seedSupplierQuote(sqlite, 'biz_hw_bootstrap', 'supplier_main', 'main');
    seedSupplierQuote(sqlite, 'biz_hw_bootstrap', 'supplier_b', 'branch_b');

    const response = await call(
      env, 'token_hw_bootstrap', 'GET',
      '/api/v2/hardware/bootstrap?branch_id=main',
      undefined, 'staff_hw_bootstrap'
    );
    assert.equal(response.status, 200);
    assert.deepEqual((response.data.dimensional_items as Array<{id:string}>).map((x) => x.id), ['item_main']);
    assert.deepEqual((response.data.contractors as Array<{id:string}>).map((x) => x.id), ['contractor_main']);
    const boqs = response.data.boqs as Array<{id:string;lines:Array<{id:string}>}>;
    assert.deepEqual(boqs.map((x) => x.id), ['boq_main']);
    assert.deepEqual(boqs[0].lines.map((x) => x.id), ['boq_line_main']);
    const quotations = response.data.quotations as Array<{id:string;lines:Array<{id:string}>}>;
    assert.deepEqual(quotations.map((x) => x.id), ['quote_main']);
    assert.deepEqual(quotations[0].lines.map((x) => x.id), ['quote_line_main']);
    assert.ok((response.data.supplier_quotes as Array<{branch_id:string}>).every((x) => x.branch_id === 'main'));
    const policyRules = response.data.policy_rules as Array<{branch_id:string}>;
    const taxRules = response.data.tax_rules as Array<{branch_id:string}>;
    assert.ok(policyRules.every((x) => x.branch_id === 'main' || x.branch_id === '*'));
    assert.ok(taxRules.every((x) => x.branch_id === 'main' || x.branch_id === '*'));
    assert.ok(policyRules.some((x) => x.branch_id === '*'), 'branch-only custom rules must not suppress global policy defaults');
    assert.ok(taxRules.some((x) => x.branch_id === '*'), 'branch-only custom rules must not suppress global tax defaults');
  } finally {
    sqlite.close();
  }
});

test('branch-restricted Hardware staff cannot create stock or cutting records using foreign parent IDs', async () => {
  const { sqlite, env } = setup();
  try {
    seedHardwareBusiness(sqlite, 'biz_hw_parent', 'token_hw_parent');
    seedBranchManager(sqlite, 'biz_hw_parent', 'staff_hw_parent');
    seedItem(sqlite, 'biz_hw_parent', 'item_b', 'branch_b', 'SKU-B');
    seedStockPiece(sqlite, 'biz_hw_parent', 'piece_b', 'branch_b', 'SKU-B');
    seedProject(sqlite, 'biz_hw_parent', 'project_b', 'branch_b');
    seedProjectQuote(sqlite, 'biz_hw_parent', 'quote_b', 'branch_b');

    const actions: Array<[string, Record<string, unknown>]> = [
      ['/api/v2/hardware/stock-pieces', { branch_id: 'main', sku_id: 'SKU-OTHER', item_name: 'Stock', length_mm: 1000, qty: 1, parent_piece_id: 'piece_b', idempotency_key: 'parent-piece-b' }],
      ['/api/v2/hardware/stock-pieces', { branch_id: 'main', sku_id: 'SKU-OTHER', item_name: 'Stock', length_mm: 1000, qty: 1, reserved_project_id: 'project_b', idempotency_key: 'reserved-project-b' }],
      ['/api/v2/hardware/stock-pieces', { branch_id: 'main', sku_id: 'SKU-B', item_name: 'Stock', length_mm: 1000, qty: 1, idempotency_key: 'foreign-sku-b' }],
      ['/api/v2/hardware/cutting-jobs', { branch_id: 'main', sku_id: 'SKU-B', project_id: 'project_b', cuts: [{ length_mm: 200, qty: 1 }], idempotency_key: 'foreign-project-cut' }],
      ['/api/v2/hardware/cutting-jobs', { branch_id: 'main', sku_id: 'SKU-B', quotation_id: 'quote_b', cuts: [{ length_mm: 200, qty: 1 }], idempotency_key: 'foreign-quote-cut' }],
    ];
    for (const [path, body] of actions) {
      const response = await call(env, 'token_hw_parent', 'POST', path, body, 'staff_hw_parent');
      assert.ok(response.status === 403 || response.status === 404, `${path}: ${response.status}`);
    }
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_stock_pieces WHERE business_id = ?').get('biz_hw_parent') as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_cutting_jobs WHERE business_id = ?').get('biz_hw_parent') as {n:number}).n, 0);
  } finally {
    sqlite.close();
  }
});

test('Hardware contractor settlement rejects a foreign contractor before posting or changing balances', async () => {
  const { sqlite, env } = setup();
  try {
    seedHardwareBusiness(sqlite, 'biz_hw_payment', 'token_hw_payment');
    seedBranchManager(sqlite, 'biz_hw_payment', 'staff_hw_payment');
    seedContractor(sqlite, 'biz_hw_payment', 'contractor_b', 'branch_b', 5000);
    seedInvoice(sqlite, 'biz_hw_payment', 'invoice_b', 'branch_b', 'contractor_b');

    const response = await call(env, 'token_hw_payment', 'POST', '/api/v2/hardware/contractors/contractor_b/payments', {
      branch_id: 'main', amount_minor: 1000, entry_date: '2026-12-17', payment_method: 'cash', idempotency_key: 'foreign-contractor-payment',
    }, 'staff_hw_payment');
    assert.ok(response.status === 403 || response.status === 404);
    assert.equal((sqlite.prepare('SELECT credit_used_minor FROM hw_contractors WHERE id = ?').get('contractor_b') as {credit_used_minor:number}).credit_used_minor, 5000);
    assert.equal((sqlite.prepare('SELECT paid_minor FROM hw_project_invoices WHERE id = ?').get('invoice_b') as {paid_minor:number}).paid_minor, 0);

  } finally {
    sqlite.close();
  }
});

test('Hardware idempotency is branch-scoped and global policy writes require consolidated access', async () => {
  const { sqlite, env } = setup();
  try {
    seedHardwareBusiness(sqlite, 'biz_hw_replay', 'token_hw_replay');
    seedBranchManager(sqlite, 'biz_hw_replay', 'staff_hw_replay');
    seedPolicyRule(sqlite, 'biz_hw_replay', 'policy_b', 'branch_b');
    seedItem(sqlite, 'biz_hw_replay', 'sku_main', 'main', 'SKU-MAIN-ONLY');
    seedItem(sqlite, 'biz_hw_replay', 'sku_b', 'branch_b', 'SKU-B-ONLY');

    const validBoq = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/boqs', {
      branch_id: 'main', project_name: 'Main project',
      lines: [{ item_name: 'Panel', sku_id: 'SKU-MAIN-ONLY', qty: 1 }],
      idempotency_key: 'boq-replay-parent-check',
    });
    assert.equal(validBoq.status, 201, JSON.stringify(validBoq.data));
    const foreignReplay = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/boqs', {
      branch_id: 'main', project_name: 'Main project',
      lines: [{ item_name: 'Panel', sku_id: 'SKU-B-ONLY', qty: 1 }],
      idempotency_key: 'boq-replay-parent-check',
    });
    assert.ok(foreignReplay.status === 403 || foreignReplay.status === 404, `BOQ replay with foreign SKU: ${foreignReplay.status}`);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_boqs WHERE business_id = ?').get('biz_hw_replay') as {n:number}).n, 1);

    const itemBody = (branchId: string) => ({
      branch_id: branchId, sku_id: 'SKU-SHARED', item_name: 'Shared SKU',
      dimension_type: 'UNIT', unit_price_minor: 1000, unit_cost_minor: 500,
      idempotency_key: 'shared-hardware-key',
    });
    const mainCreate = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/items', itemBody('main'));
    const branchCreate = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/items', itemBody('branch_b'));
    assert.equal(mainCreate.status, 201);
    assert.equal(branchCreate.status, 201);
    const mainReplay = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/items', itemBody('main'));
    const branchReplay = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/items', itemBody('branch_b'));
    assert.equal(mainReplay.status, 200);
    assert.equal(branchReplay.status, 200);
    assert.notEqual(mainCreate.data.id, branchCreate.data.id);

    const stockBody = {
      branch_id: 'main', sku_id: 'SKU-SHARED', item_name: 'Shared SKU', length_mm: 1000,
      qty: 1, idempotency_key: 'shared-hardware-key',
    };
    const differentOperation = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/stock-pieces', stockBody);
    assert.equal(differentOperation.status, 201);
    assert.notEqual(differentOperation.data.id, mainCreate.data.id);
    const stockReplay = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/stock-pieces', stockBody);
    assert.equal(stockReplay.status, 200);

    const deniedGlobal = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/rules', {
      branch_id: '*', rule_key: 'KERF_WIDTH_MM', value_int: 4, idempotency_key: 'global-rule-denied',
    }, 'staff_hw_replay');
    assert.equal(deniedGlobal.status, 403);

    const globalRule = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/rules', {
      branch_id: '*', rule_key: 'KERF_WIDTH_MM', value_int: 4, effective_from: '2026-12-18', idempotency_key: 'global-rule-owner',
    });
    assert.equal(globalRule.status, 201);
    const globalReplay = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/rules', {
      branch_id: '*', rule_key: 'KERF_WIDTH_MM', value_int: 4, effective_from: '2026-12-18', idempotency_key: 'global-rule-owner',
    });
    assert.equal(globalReplay.status, 200);

    const crossBranchId = await call(env, 'token_hw_replay', 'POST', '/api/v2/hardware/rules', {
      branch_id: 'main', id: 'policy_b', rule_key: 'KERF_WIDTH_MM', value_int: 8, idempotency_key: 'cross-branch-rule-id',
    }, 'staff_hw_replay');
    assert.ok(crossBranchId.status === 403 || crossBranchId.status === 404);
  } finally {
    sqlite.close();
  }
});

test('remaining Hardware routes reject foreign-branch BOQ, quotation, delivery, supplier and project resources', async () => {
  const { sqlite, env } = setup();
  try {
    seedHardwareBusiness(sqlite, 'biz_hw_commercial', 'token_hw_commercial');
    seedBranchManager(sqlite, 'biz_hw_commercial', 'staff_hw_commercial');
    seedProject(sqlite, 'biz_hw_commercial', 'project_b', 'branch_b');
    seedItem(sqlite, 'biz_hw_commercial', 'item_b', 'branch_b', 'SKU-B');
    seedItem(sqlite, 'biz_hw_commercial', 'item_main', 'main', 'SKU-MAIN');
    seedContractor(sqlite, 'biz_hw_commercial', 'contractor_b', 'branch_b');
    seedBoq(sqlite, 'biz_hw_commercial', 'boq_b', 'branch_b');
    seedBoqLine(sqlite, 'biz_hw_commercial', 'boq_line_b', 'boq_b');
    seedProjectQuote(sqlite, 'biz_hw_commercial', 'quote_b', 'branch_b');
    seedInvoice(sqlite, 'biz_hw_commercial', 'invoice_b', 'branch_b', 'contractor_b');
    seedSupplierQuote(sqlite, 'biz_hw_commercial', 'supplier_quote_b', 'branch_b');
    seedApSupplier(sqlite, 'biz_hw_commercial', 'ap_supplier_b', 'branch_b');
    seedDelivery(sqlite, 'biz_hw_commercial', 'delivery_b', 'branch_b', 'project_b');

    const denied: Array<{path:string;body:Record<string,unknown>}> = [
      { path: '/api/v2/hardware/boqs', body: { branch_id:'main', project_name:'Main project', project_id:'project_b', lines:[{item_name:'Panel',qty:1}], idempotency_key:'boq-foreign-project' } },
      { path: '/api/v2/hardware/boqs', body: { branch_id:'main', project_name:'Main project', contractor_id:'contractor_b', lines:[{item_name:'Panel',qty:1}], idempotency_key:'boq-foreign-contractor' } },
      { path: '/api/v2/hardware/boqs', body: { branch_id:'main', project_name:'Main project', lines:[{item_name:'Panel',sku_id:'SKU-B',qty:1}], idempotency_key:'boq-foreign-sku' } },
      { path: '/api/v2/hardware/boqs', body: { branch_id:'main', project_name:'Main project', lines:[{item_name:'Panel',preferred_supplier_id:'supplier_quote_b',qty:1}], idempotency_key:'boq-foreign-supplier-quote' } },
      { path: '/api/v2/hardware/boqs/boq_b/create-quotation', body: { branch_id:'main', idempotency_key:'boq-b-create-quote' } },
      { path: '/api/v2/hardware/quotations', body: { branch_id:'main', project_name:'Main project', project_id:'project_b', lines:[{item_name:'Panel',qty:1}], idempotency_key:'quote-foreign-project' } },
      { path: '/api/v2/hardware/quotations', body: { branch_id:'main', boq_id:'boq_b', lines:[{item_name:'Panel',qty:1}], idempotency_key:'quote-foreign-boq' } },
      { path: '/api/v2/hardware/quotations', body: { branch_id:'main', project_name:'Main project', contractor_id:'contractor_b', lines:[{item_name:'Panel',qty:1}], idempotency_key:'quote-foreign-contractor' } },
      { path: '/api/v2/hardware/quotations', body: { branch_id:'main', lines:[{item_name:'Panel',sku_id:'SKU-B',qty:1}], idempotency_key:'quote-foreign-sku' } },
      { path: '/api/v2/hardware/quotations/quote_b/reserve', body: { branch_id:'main', idempotency_key:'reserve-foreign-quote' } },
      { path: '/api/v2/hardware/quotations/quote_b/release', body: { branch_id:'main', idempotency_key:'release-foreign-quote' } },
      { path: '/api/v2/hardware/quotations/quote_b/convert-to-invoice', body: { branch_id:'main', idempotency_key:'convert-foreign-quote' } },
      { path: '/api/v2/hardware/deliveries', body: { branch_id:'main', project_id:'project_b', site_address:'Test site', idempotency_key:'delivery-foreign-project' } },
      { path: '/api/v2/hardware/deliveries', body: { branch_id:'main', contractor_id:'contractor_b', site_address:'Test site', idempotency_key:'delivery-foreign-contractor' } },
      { path: '/api/v2/hardware/deliveries', body: { branch_id:'main', quotation_id:'quote_b', site_address:'Test site', idempotency_key:'delivery-foreign-quote' } },
      { path: '/api/v2/hardware/deliveries', body: { branch_id:'main', invoice_id:'invoice_b', site_address:'Test site', idempotency_key:'delivery-foreign-invoice' } },
      { path: '/api/v2/hardware/deliveries/delivery_b/status', body: { branch_id:'main', status:'IN_TRANSIT', idempotency_key:'status-foreign-delivery' } },
      { path: '/api/v2/hardware/supplier-quotes', body: { branch_id:'main', sku_id:'SKU-B', item_name:'Panel', supplier_name:'Supplier', quoted_price_minor:1000, idempotency_key:'supplier-quote-foreign-sku' } },
      { path: '/api/v2/hardware/supplier-quotes', body: { branch_id:'main', sku_id:'SKU-MAIN', supplier_id:'ap_supplier_b', item_name:'Panel', supplier_name:'Supplier', quoted_price_minor:1000, idempotency_key:'supplier-quote-foreign-supplier' } },
      { path: '/api/v2/hardware/projects/project_b/issue-materials', body: { branch_id:'main', item_name:'Panel', unit_cost_minor:1000, qty:1, idempotency_key:'issue-foreign-project' } },
      { path: '/api/v2/hardware/progress-claims', body: { branch_id:'main', project_id:'project_b', project_name:'Project B', milestone_title:'Stage 1', contract_value_minor:10000, cumulative_pct_bps:1000, idempotency_key:'claim-foreign-project' } },
      { path: '/api/v2/hardware/invoices/invoice_b/record-payment', body: { branch_id:'main', amount_minor:1000, idempotency_key:'payment-foreign-invoice' } },
    ];
    for (const action of denied) {
      const response = await call(env, 'token_hw_commercial', 'POST', action.path, action.body, 'staff_hw_commercial');
      assert.ok(response.status === 403 || response.status === 404, `${action.path} ${JSON.stringify(action.body)}: ${response.status} ${JSON.stringify(response.data)}`);
    }
    const businessId = 'biz_hw_commercial';
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_boqs WHERE business_id = ?').get(businessId) as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_quotations WHERE business_id = ?').get(businessId) as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT status, converted_invoice_id FROM hw_quotations WHERE id = ?').get('quote_b') as {status:string;converted_invoice_id:string|null}).status, 'DRAFT');
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_quotation_lines WHERE business_id = ?').get(businessId) as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_stock_reservations WHERE business_id = ?').get(businessId) as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_deliveries WHERE business_id = ?').get(businessId) as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT status FROM hw_deliveries WHERE id = ?').get('delivery_b') as {status:string}).status, 'SCHEDULED');
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_supplier_quotes WHERE business_id = ?').get(businessId) as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_project_material_issues WHERE business_id = ?').get(businessId) as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_progress_claims WHERE business_id = ?').get(businessId) as {n:number}).n, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_project_invoices WHERE business_id = ?').get(businessId) as {n:number}).n, 1);
    assert.equal((sqlite.prepare('SELECT paid_minor FROM hw_project_invoices WHERE id = ?').get('invoice_b') as {paid_minor:number}).paid_minor, 0);
    assert.equal((sqlite.prepare('SELECT credit_used_minor FROM hw_contractors WHERE id = ?').get('contractor_b') as {credit_used_minor:number}).credit_used_minor, 0);
    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM journal_entries WHERE business_id = ?').get(businessId) as {n:number}).n, 0);
  } finally {
    sqlite.close();
  }
});

test('Hardware commercial workflows remain available within the authorized branch', async () => {
  const { sqlite, env } = setup();
  try {
    seedHardwareBusiness(sqlite, 'biz_hw_positive', 'token_hw_positive');
    seedBranchManager(sqlite, 'biz_hw_positive', 'staff_hw_positive');
    seedProject(sqlite, 'biz_hw_positive', 'project_main', 'main');
    seedContractor(sqlite, 'biz_hw_positive', 'contractor_main', 'main');
    seedSupplierQuote(sqlite, 'biz_hw_positive', 'supplier_quote_main', 'main');
    seedApSupplier(sqlite, 'biz_hw_positive', 'ap_supplier_main', 'main');

    const boq = await call(env, 'token_hw_positive', 'POST', '/api/v2/hardware/boqs', {
      branch_id: 'main',
      project_id: 'project_main',
      project_name: 'Authorized project',
      contractor_id: 'contractor_main',
      lines: [{ item_name: 'Roofing panel', qty: 2, unit_cost_minor: 500, unit_price_minor: 800 }],
      idempotency_key: 'positive-boq-main',
    }, 'staff_hw_positive');
    assert.equal(boq.status, 201);

    const quote = await call(env, 'token_hw_positive', 'POST', `/api/v2/hardware/boqs/${boq.data.boq_id}/create-quotation`, {
      branch_id: 'main',
      idempotency_key: 'positive-quote-main',
    }, 'staff_hw_positive');
    assert.equal(quote.status, 201);

    const delivery = await call(env, 'token_hw_positive', 'POST', '/api/v2/hardware/deliveries', {
      branch_id: 'main',
      project_id: 'project_main',
      contractor_id: 'contractor_main',
      quotation_id: quote.data.quotation_id,
      site_address: 'Authorized project site',
      idempotency_key: 'positive-delivery-main',
    }, 'staff_hw_positive');
    assert.equal(delivery.status, 201);

    const status = await call(env, 'token_hw_positive', 'POST', `/api/v2/hardware/deliveries/${delivery.data.id}/status`, {
      branch_id: 'main',
      status: 'IN_TRANSIT',
      idempotency_key: 'positive-delivery-status-main',
    }, 'staff_hw_positive');
    assert.equal(status.status, 200);
    assert.equal(status.data.status, 'IN_TRANSIT');

    const supplierQuote = await call(env, 'token_hw_positive', 'POST', '/api/v2/hardware/supplier-quotes', {
      branch_id: 'main',
      supplier_id: 'ap_supplier_main',
      item_name: 'Roofing panel',
      supplier_name: 'Authorized supplier',
      quoted_price_minor: 700,
      idempotency_key: 'positive-supplier-quote-main',
    }, 'staff_hw_positive');
    assert.equal(supplierQuote.status, 201);
  } finally {
    sqlite.close();
  }
});

test('Hardware delivery creation rejects foreign-branch resources stored on otherwise branch-owned links', async () => {
  const { sqlite, env } = setup();
  try {
    seedHardwareBusiness(sqlite, 'biz_hw_linked', 'token_hw_linked');
    seedBranchManager(sqlite, 'biz_hw_linked', 'staff_hw_linked');
    seedProject(sqlite, 'biz_hw_linked', 'project_b', 'branch_b');
    seedContractor(sqlite, 'biz_hw_linked', 'contractor_b', 'branch_b');
    seedProjectQuote(sqlite, 'biz_hw_linked', 'quote_b', 'branch_b');
    seedProjectQuote(sqlite, 'biz_hw_linked', 'quote_corrupt', 'main');
    seedInvoice(sqlite, 'biz_hw_linked', 'invoice_corrupt', 'main', 'contractor_b');

    sqlite.prepare('UPDATE hw_quotations SET project_id = ?, contractor_id = ? WHERE business_id = ? AND id = ?')
      .run('project_b', 'contractor_b', 'biz_hw_linked', 'quote_corrupt');
    sqlite.prepare('UPDATE hw_project_invoices SET project_id = ?, quotation_id = ? WHERE business_id = ? AND id = ?')
      .run('project_b', 'quote_b', 'biz_hw_linked', 'invoice_corrupt');

    const foreignQuote = await call(env, 'token_hw_linked', 'POST', '/api/v2/hardware/deliveries', {
      branch_id: 'main', quotation_id: 'quote_corrupt', site_address: 'Main site',
      idempotency_key: 'delivery-corrupt-quote-link',
    }, 'staff_hw_linked');
    assert.ok(foreignQuote.status === 403 || foreignQuote.status === 404, `quote link: ${foreignQuote.status}`);

    const foreignInvoice = await call(env, 'token_hw_linked', 'POST', '/api/v2/hardware/deliveries', {
      branch_id: 'main', invoice_id: 'invoice_corrupt', site_address: 'Main site',
      idempotency_key: 'delivery-corrupt-invoice-link',
    }, 'staff_hw_linked');
    assert.ok(foreignInvoice.status === 403 || foreignInvoice.status === 404, `invoice link: ${foreignInvoice.status}`);

    assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM hw_deliveries WHERE business_id = ?').get('biz_hw_linked') as {n:number}).n, 0);
  } finally {
    sqlite.close();
  }
});

test('Hardware quotation reservation aggregates duplicate SKU quantities before reserving', async () => {
  const { sqlite, env } = setup();
  try {
    seedHardwareBusiness(sqlite, 'biz_hw_bulk_reserve', 'token_hw_bulk_reserve');
    seedBranchManager(sqlite, 'biz_hw_bulk_reserve', 'staff_hw_bulk_reserve');
    seedProjectQuote(sqlite, 'biz_hw_bulk_reserve', 'quote_insufficient', 'main');
    seedProjectQuote(sqlite, 'biz_hw_bulk_reserve', 'quote_sufficient', 'main');
    const now = new Date().toISOString();
    sqlite.prepare(
      `INSERT INTO vendor_stock_levels (
        business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
        safety_buffer, reorder_level, reserved_qty, rev, updated_at
      ) VALUES (?, ?, 'main', 'main', 1, 1, 0, 0, 0, 1, ?)`
    ).run('biz_hw_bulk_reserve', 'SKU-INSUFFICIENT', now);
    sqlite.prepare(
      `INSERT INTO vendor_stock_levels (
        business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
        safety_buffer, reorder_level, reserved_qty, rev, updated_at
      ) VALUES (?, ?, 'main', 'main', 1, 1, 0, 0, 0, 1, ?)`
    ).run('biz_hw_bulk_reserve', 'SKU-SUFFICIENT', now);

    const insertLine = sqlite.prepare(
      `INSERT INTO hw_quotation_lines (
        id, business_id, quotation_id, line_no, sku_id, item_name, qty_milli, created_at
      ) VALUES (?, ?, ?, ?, ?, 'Test material', ?, ?)`
    );
    insertLine.run('line_insufficient_1', 'biz_hw_bulk_reserve', 'quote_insufficient', 1, 'SKU-INSUFFICIENT', 700, now);
    insertLine.run('line_insufficient_2', 'biz_hw_bulk_reserve', 'quote_insufficient', 2, 'SKU-INSUFFICIENT', 700, now);
    insertLine.run('line_sufficient_1', 'biz_hw_bulk_reserve', 'quote_sufficient', 1, 'SKU-SUFFICIENT', 300, now);
    insertLine.run('line_sufficient_2', 'biz_hw_bulk_reserve', 'quote_sufficient', 2, 'SKU-SUFFICIENT', 400, now);

    const insufficient = await call(
      env, 'token_hw_bulk_reserve', 'POST',
      '/api/v2/hardware/quotations/quote_insufficient/reserve',
      { branch_id: 'main', idempotency_key: 'bulk-insufficient-reserve' },
      'staff_hw_bulk_reserve'
    );
    assert.equal(insufficient.status, 400);
    assert.equal((sqlite.prepare(
      'SELECT COUNT(*) AS n FROM hw_stock_reservations WHERE business_id = ? AND quotation_id = ?'
    ).get('biz_hw_bulk_reserve', 'quote_insufficient') as { n: number }).n, 0);
    assert.equal((sqlite.prepare(
      'SELECT reserved_qty FROM vendor_stock_levels WHERE business_id = ? AND sku_id = ?'
    ).get('biz_hw_bulk_reserve', 'SKU-INSUFFICIENT') as { reserved_qty: number }).reserved_qty, 0);

    const sufficient = await call(
      env, 'token_hw_bulk_reserve', 'POST',
      '/api/v2/hardware/quotations/quote_sufficient/reserve',
      { branch_id: 'main', idempotency_key: 'bulk-sufficient-reserve' },
      'staff_hw_bulk_reserve'
    );
    assert.equal(sufficient.status, 200);
    assert.equal(sufficient.data.reserved_lines, 2);
    assert.equal((sqlite.prepare(
      'SELECT COUNT(*) AS n FROM hw_stock_reservations WHERE business_id = ? AND quotation_id = ?'
    ).get('biz_hw_bulk_reserve', 'quote_sufficient') as { n: number }).n, 2);
    assert.equal((sqlite.prepare(
      'SELECT reserved_qty FROM vendor_stock_levels WHERE business_id = ? AND sku_id = ?'
    ).get('biz_hw_bulk_reserve', 'SKU-SUFFICIENT') as { reserved_qty: number }).reserved_qty, 0.7);
  } finally {
    sqlite.close();
  }
});

test('Hardware core routes keep branch-scoped policies, queries, and idempotency checks', () => {
  const source = readFileSync('worker/modules/hardware/routes.ts', 'utf8');
  const policies = readFileSync('worker/modules/_shared/routePolicies.ts', 'utf8');
  const routePaths = [
    '/api/v2/hardware/bootstrap',
    '/api/v2/hardware/rules',
    '/api/v2/hardware/tax-rules',
    '/api/v2/hardware/items',
    '/api/v2/hardware/stock-pieces',
    '/api/v2/hardware/cutting-jobs',
    '/api/v2/hardware/contractors',
    '/api/v2/hardware/contractors/:id/payments',
    '/api/v2/hardware/boqs',
    '/api/v2/hardware/boqs/:id/create-quotation',
    '/api/v2/hardware/quotations',
    '/api/v2/hardware/quotations/:id/reserve',
    '/api/v2/hardware/quotations/:id/release',
    '/api/v2/hardware/quotations/:id/convert-to-invoice',
    '/api/v2/hardware/deliveries',
    '/api/v2/hardware/deliveries/:id/status',
    '/api/v2/hardware/supplier-quotes',
    '/api/v2/hardware/projects/:id/issue-materials',
    '/api/v2/hardware/progress-claims',
    '/api/v2/hardware/invoices/:id/record-payment',
  ];
  for (const path of routePaths) {
    assert.ok(policies.includes(`"${path.startsWith('/api') ? (path.includes(':id') ? 'POST' : path.endsWith('bootstrap') ? 'GET' : 'POST') : 'POST'} ${path}"`), path);
  }
  assert.match(source, /requirePermission\(ctx, 'reports\.view', branchId\)/);
  assert.match(source, /requireHardwareBranchPermission\(ctx, 'branches\.manage', branchId\)/);
  assert.match(source, /SELECT \* FROM hw_contractors WHERE business_id = \? AND branch_id = \?/);
  assert.match(source, /INNER JOIN hw_boqs b ON b\.business_id = l\.business_id AND b\.id = l\.boq_id WHERE l\.business_id = \? AND b\.branch_id = \?/);
  assert.match(source, /INNER JOIN hw_quotations q ON q\.business_id = l\.business_id AND q\.id = l\.quotation_id WHERE l\.business_id = \? AND q\.branch_id = \?/);
  assert.match(source, /WHERE business_id = \? AND branch_id = \? AND contractor_id = \? AND status IN \('OPEN', 'PARTIAL'\)/);
  assert.match(source, /WHERE business_id = \? AND branch_id = \? AND id = \?/);
  assert.ok(source.includes("checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_stock_pieces', branchId, 'stock-piece-create')"));
  assert.match(source, /resolveConsolidatedOrBranchScope\(ctx, null\)/);
  assert.match(source, /parentPieceId/);
  assert.match(source, /reservedProjectId/);
  assert.match(source, /branch_id = \? AND quotation_id = \?/);
  assert.match(source, /branch_id IN \(\?, '\*', 'main'\)/);
  assert.match(source, /assertHardwareResourceBranch/);
  assert.match(source, /assertHardwareProjectBranch/);
  assert.ok(source.includes("if (quotation?.project_id) await assertHardwareProjectBranch"));
  assert.ok(source.includes("if (quotation?.contractor_id) await assertHardwareResourceBranch"));
  assert.ok(source.includes("if (invoice?.project_id) await assertHardwareProjectBranch"));
  assert.ok(source.includes("if (invoice?.quotation_id) await assertHardwareResourceBranch"));
  assert.match(source, /scopedHardwareIdempotencyKey\(branchId, requestKey, 'quotation-reserve'\)/);
  assert.match(source, /scopedHardwareIdempotencyKey\(branchId, requestKey, 'invoice-record-payment'\)/);
});


test('hardware BOQ multi-line SKU and supplier branch checks use set-based prefetches', () => {
  const source = readFileSync('worker/modules/hardware/routes.ts', 'utf8');
  const boqStart = source.indexOf("router.post('/api/v2/hardware/boqs'");
  const boqEnd = source.indexOf('// Helper: create quotation with optional stock reservation', boqStart);
  const boqHandler = source.slice(boqStart, boqEnd);
  assert.ok(boqHandler.includes('loadHardwareSkuBranches'));
  assert.ok(boqHandler.includes('loadHardwareResourceBranches'));
  assert.ok(!boqHandler.includes('assertHardwareSkuBranchIfExists(env.DB'));
  assert.ok(!boqHandler.includes("assertHardwareResourceBranch(env.DB, businessId, 'hw_supplier_quotes'"));

  const convertStart = source.indexOf("router.post('/api/v2/hardware/boqs/:id/create-quotation'");
  const convertEnd = source.indexOf('// 11. Create Quotation (supports dimensional conversion per line)', convertStart);
  const convertHandler = source.slice(convertStart, convertEnd);
  assert.ok(convertHandler.includes('loadHardwareSkuBranches'));
  assert.ok(!convertHandler.includes('assertHardwareSkuBranchIfExists(env.DB'));
});
