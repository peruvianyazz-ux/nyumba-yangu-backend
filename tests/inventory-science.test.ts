import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import { handleInventoryScienceWorkerMessage } from '../src/inventoryScience/worker.ts';
import type {
  InventoryScienceDatasetPayload,
  InventoryScienceRuleRecord,
} from '../src/shared/inventoryScience/types.ts';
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
            const info = sqlite
              .prepare(st.sql)
              .run(...((Array.isArray(st.bound) ? st.bound : []) as never[])) as { changes?: number };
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
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, env };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Traders`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'retail_duka',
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
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(init?.headers || {}),
  };
  await signStaffHeaders(env, headers);
  const res = await workerApp.fetch(
    new Request(`https://example.workers.dev${urlPath}`, {
      method: init?.method || 'GET',
      headers,
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    }),
    env
  );
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

test('inventory science Worker routes, Web Worker compute, snapshot idempotency, tenancy, and Prompt 27 DRAFT PO integration', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_sci_a', username: 'sci_owner_a', token: 'tok_sci_a' });
  seedVendorTenant(sqlite, { uid: 'biz_sci_b', username: 'sci_owner_b', token: 'tok_sci_b' });

  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (business_id, id, branch_id, sku_code, name, category, unit, cost_price_minor, sell_price_minor, tax_ty_cd, updated_at)
       VALUES ('biz_sci_a', 'sku_rice', 'main', 'RICE-5KG', 'Pishori Rice 5kg', 'Groceries', 'bag', 90000, 120000, 'B', ?)`
    )
    .run(nowIso);
  sqlite
    .prepare(
      `INSERT INTO vendor_stock_levels (business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, safety_buffer, reorder_level, reserved_qty, rev, updated_at)
       VALUES ('biz_sci_a', 'sku_rice', 'main', 'default', 6, 40, 0, 10, 1, 1, ?)`
    )
    .run(nowIso);
  sqlite
    .prepare(
      `INSERT INTO ap_suppliers (id, business_id, branch_id, name, payable_account_code, payment_terms_days, status, created_at, updated_at)
       VALUES ('sup_mwea', 'biz_sci_a', 'main', 'Mwea Rice Millers', '2010', 30, 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO warehouse_reorder_rules (id, business_id, branch_id, warehouse_id, sku_id, min_qty, reorder_point, reorder_qty, max_qty, preferred_supplier, lead_time_days, effective_from, verification_status, active, created_at, updated_at)
       VALUES ('wrr_rice', 'biz_sci_a', 'main', 'default', 'sku_rice', 5, 10, 20, 120, 'sup_mwea', 5, '2025-01-01', 'NEEDS_VERIFICATION', 1, ?, ?)`
    )
    .run(nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO supplier_score_snapshots (id, business_id, supplier_id, supplier_name, as_of_date, grn_count, on_time_count, total_delivered_qty, total_accepted_qty, match_count, clean_match_count, delivery_score_bps, accuracy_score_bps, price_score_bps, composite_score_bps, weights_json, updated_at)
       VALUES ('ss_mwea', 'biz_sci_a', 'sup_mwea', 'Mwea Rice Millers', '2026-03-30', 5, 4, 100, 99, 5, 5, 8000, 9950, 8200, 8742, '{}', ?)`
    )
    .run(nowIso);

  // Seed 20 days of sales in daily_sku_branch_summary
  for (let d = 1; d <= 20; d++) {
    const dt = `2026-03-${String(d).padStart(2, '0')}`;
    const qty = d % 2 === 0 ? 4 : 2;
    sqlite
      .prepare(
        `INSERT INTO daily_sku_branch_summary (business_id, branch_id, business_date, sku_id, sku_name, category, qty_sold, qty_returned, qty_restocked, qty_adjusted, revenue_minor, cogs_minor, discount_minor, tax_minor, gross_profit_minor, tx_count, updated_at)
         VALUES ('biz_sci_a', 'main', ?, 'sku_rice', 'Pishori Rice 5kg', 'Groceries', ?, 0, 0, 0, ?, ?, 0, 0, ?, 2, ?)`
      )
      .run(dt, qty, qty * 120000, qty * 90000, qty * 30000, nowIso);
  }

  // 1. Seeded effective-dated rules start as NEEDS_VERIFICATION
  const rulesRes = await apiJson(env, 'tok_sci_a', '/api/v2/inventory-science/rules');
  assert.equal(rulesRes.status, 200);
  const rules = rulesRes.data.rules as InventoryScienceRuleRecord[];
  assert.ok(rules.length >= 9);
  assert.ok(rules.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Tenancy enforcement: tenant B cannot read tenant A inputs
  const crossRes = await apiJson(
    env,
    'tok_sci_b',
    '/api/v2/inventory-science/inputs?business_id=biz_sci_a'
  );
  assert.equal(crossRes.status, 403);

  // 3. Fetch bounded inputs from Worker & execute heavy math inside client Web Worker
  const inputsRes = await apiJson(
    env,
    'tok_sci_a',
    '/api/v2/inventory-science/inputs?as_of_date=2026-03-30&window_days=30'
  );
  assert.equal(inputsRes.status, 200);
  const dataset = inputsRes.data.dataset as InventoryScienceDatasetPayload;
  assert.equal(dataset.skus.length, 1);
  assert.equal(dataset.daily_demand.length, 20);

  const workerOut = handleInventoryScienceWorkerMessage({
    id: 'w_1',
    type: 'COMPUTE_INVENTORY_SCIENCE',
    payload: dataset,
  });
  assert.equal(workerOut.ok, true);
  if (!workerOut.ok) throw new Error('Expected worker ok');
  assert.equal(workerOut.result.metrics.length, 1);
  const rice = workerOut.result.metrics[0];
  assert.ok(rice.stockout_prob_bps !== null && rice.stockout_prob_bps >= 5000);
  assert.ok(rice.stockout_message && rice.stockout_message.includes('n=30 days'));
  assert.equal(rice.supplier_reliability_bps, 8742);

  // 4. Persist snapshots idempotently
  const saveRes1 = await apiJson(env, 'tok_sci_a', '/api/v2/inventory-science/snapshots', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_snap_1' },
    body: { branch_id: 'main', warehouse_id: 'default', metrics: workerOut.result.metrics },
  });
  assert.equal(saveRes1.status, 201);
  assert.equal(saveRes1.data.saved_count, 1);

  const saveRes2 = await apiJson(env, 'tok_sci_a', '/api/v2/inventory-science/snapshots', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_snap_1' },
    body: { branch_id: 'main', warehouse_id: 'default', metrics: workerOut.result.metrics },
  });
  assert.equal(saveRes2.status, 200);
  assert.equal(saveRes2.data.deduplicated, true);

  // 5. Feed snapshots into Prompt 27 Draft POs (strictly DRAFT, human approval required)
  const draftPoRes = await apiJson(env, 'tok_sci_a', '/api/v2/inventory-science/draft-pos', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_draft_po_1' },
    body: { branch_id: 'main', warehouse_id: 'default', as_of_date: '2026-03-30' },
  });
  assert.equal(draftPoRes.status, 201);
  assert.equal(draftPoRes.data.drafted_count, 1);
  const pos = draftPoRes.data.purchase_orders as Array<{
    id: string;
    status: string;
    source_mode: string;
    created_by: string;
    required_approvals: number;
  }>;
  assert.equal(pos[0].status, 'DRAFT');
  assert.equal(pos[0].source_mode, 'REORDER_DRAFT');
  assert.equal(pos[0].created_by, 'system:inventory_science');
  assert.ok(pos[0].required_approvals >= 1);

  // Verify the drafted PO appears in Prompt 27 Procurement PO list and cannot skip approval
  const poListRes = await apiJson(env, 'tok_sci_a', '/api/v2/procurement/purchase-orders');
  assert.equal(poListRes.status, 200);
  const listed = poListRes.data.purchase_orders as Array<{ id: string; status: string }>;
  assert.ok(listed.some((p) => p.id === pos[0].id && p.status === 'DRAFT'));

  // Branch B reads and writes must remain isolated from Main while sharing the
  // business-wide SKU and supplier catalogues.
  sqlite.prepare(
    `INSERT INTO branches (
       business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
     ) VALUES ('biz_sci_a', 'branch_b', 'ent_biz_sci_a', 'BR-B', 'Branch B', 0, 1, ?, ?)`
  ).run(nowIso, nowIso);
  const userRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
    .get('biz_sci_a') as { vendor_profile: string };
  const vendorProfile = JSON.parse(userRow.vendor_profile) as Record<string, unknown>;
  vendorProfile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
    .run(JSON.stringify(vendorProfile), 'biz_sci_a');

  seedTestStaff(sqlite, { businessId: 'biz_sci_a', staffId: 'stf_sci_branch_b', role: 'manager' });
  sqlite.prepare(
    `UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_b'
     WHERE business_id = 'biz_sci_a' AND staff_id = 'stf_sci_branch_b'`
  ).run();

  sqlite.prepare(
    `INSERT INTO vendor_stock_levels (
       business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
       safety_buffer, reorder_level, reserved_qty, rev, updated_at
     ) VALUES ('biz_sci_a', 'sku_rice', 'branch_b', 'default', 18, 18, 0, 10, 2, 1, ?)`
  ).run(nowIso);
  sqlite.prepare(
    `INSERT INTO warehouse_reorder_rules (
       id, business_id, branch_id, warehouse_id, sku_id, min_qty, reorder_point,
       reorder_qty, max_qty, preferred_supplier, lead_time_days, effective_from,
       verification_status, active, created_at, updated_at
     ) VALUES ('wrr_rice_b', 'biz_sci_a', 'branch_b', 'default', 'sku_rice',
               5, 10, 20, 120, 'sup_mwea', 5, '2025-01-01',
               'NEEDS_VERIFICATION', 1, ?, ?)`
  ).run(nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO daily_sku_branch_summary (
       business_id, branch_id, business_date, sku_id, sku_name, category,
       qty_sold, qty_returned, qty_restocked, qty_adjusted, revenue_minor,
       cogs_minor, discount_minor, tax_minor, gross_profit_minor, tx_count, updated_at
     ) VALUES ('biz_sci_a', 'branch_b', '2026-03-30', 'sku_rice',
               'Pishori Rice 5kg', 'Groceries', 7, 0, 0, 0, 840000,
               630000, 0, 0, 210000, 3, ?)`
  ).run(nowIso);
  sqlite.prepare(
    `INSERT INTO supplier_price_history (
       id, business_id, branch_id, supplier_id, supplier_name, sku_id, item_name,
       unit_cost_minor, currency, source_type, effective_date, created_by, created_at
     ) VALUES ('sph_branch_b', 'biz_sci_a', 'branch_b', 'sup_mwea',
               'Mwea Rice Millers', 'sku_rice', 'Pishori Rice 5kg',
               88000, 'KES', 'QUOTE', '2026-03-30', 'biz_sci_a', ?)`
  ).run(nowIso);
  sqlite.prepare(
    `INSERT INTO inventory_science_rules (
       id, business_id, branch_id, rule_key, value_int, unit, effective_from,
       verification_status, active, created_by, created_at, updated_at
     ) VALUES ('isr_main_branch_b_test', 'biz_sci_a', 'main',
               'DEAD_STOCK_DAYS', 111, 'days', '2025-01-01',
               'VERIFIED', 1, 'biz_sci_a', ?, ?)`
  ).run(nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO inventory_science_rules (
       id, business_id, branch_id, rule_key, value_int, unit, effective_from,
       verification_status, active, created_by, created_at, updated_at
     ) VALUES ('isr_branch_b_test', 'biz_sci_a', 'branch_b',
               'DEAD_STOCK_DAYS', 45, 'days', '2025-01-01',
               'VERIFIED', 1, 'biz_sci_a', ?, ?)`
  ).run(nowIso, nowIso);

  const branchHeaders = {
    Authorization: 'Bearer tok_sci_a',
    'x-staff-id': 'stf_sci_branch_b',
  };
  const branchRules = await apiJson(env, 'tok_sci_a', '/api/v2/inventory-science/rules', {
    headers: { 'x-staff-id': 'stf_sci_branch_b' },
  });
  assert.equal(branchRules.status, 200);
  const visibleRules = branchRules.data.rules as InventoryScienceRuleRecord[];
  assert.ok(visibleRules.every((rule) => rule.branch_id === '*' || rule.branch_id === 'branch_b'));
  assert.ok(!visibleRules.some((rule) => rule.branch_id === 'main'));

  const branchInputs = await apiJson(
    env,
    'tok_sci_a',
    '/api/v2/inventory-science/inputs?as_of_date=2026-03-30&window_days=30',
    { headers: { 'x-staff-id': 'stf_sci_branch_b' } }
  );
  assert.equal(branchInputs.status, 200);
  const branchDataset = branchInputs.data.dataset as InventoryScienceDatasetPayload;
  assert.equal(branchDataset.skus.length, 1);
  assert.equal(branchDataset.skus[0].qty_on_hand, 18);
  assert.equal(branchDataset.daily_demand.length, 1);
  assert.equal(branchDataset.supplier_quotes.length, 1);
  assert.equal(branchDataset.supplier_quotes[0].unit_cost_minor, 88000);
  assert.equal(branchDataset.supplier_scores.length, 0);

  const deniedBranchInputs = await apiJson(
    env,
    'tok_sci_a',
    '/api/v2/inventory-science/inputs?branch_id=main',
    { headers: { 'x-staff-id': 'stf_sci_branch_b' } }
  );
  assert.equal(deniedBranchInputs.status, 403);
  const deniedGlobalRule = await apiJson(env, 'tok_sci_a', '/api/v2/inventory-science/rules', {
    method: 'POST',
    headers: { 'x-staff-id': 'stf_sci_branch_b', 'Idempotency-Key': 'branch-b-global-rule-denied' },
    body: { rule_key: 'DEAD_STOCK_DAYS', value_int: 90, branch_id: '*' },
  });
  assert.equal(deniedGlobalRule.status, 403);

  const branchSave = await apiJson(env, 'tok_sci_a', '/api/v2/inventory-science/snapshots', {
    method: 'POST',
    headers: { 'x-staff-id': 'stf_sci_branch_b', 'Idempotency-Key': 'idem_snap_1' },
    body: { branch_id: 'branch_b', warehouse_id: 'default', metrics: workerOut.result.metrics },
  });
  assert.equal(branchSave.status, 201);
  assert.equal(branchSave.data.deduplicated, undefined);
  const branchSnapshots = await apiJson(
    env,
    'tok_sci_a',
    '/api/v2/inventory-science/snapshots',
    { headers: { 'x-staff-id': 'stf_sci_branch_b' } }
  );
  assert.equal(branchSnapshots.status, 200);
  const branchSnapshotRows = branchSnapshots.data.snapshots as Array<Record<string, unknown>>;
  assert.equal(branchSnapshotRows.length, 1);
  assert.equal(branchSnapshotRows[0].branch_id, 'branch_b');
});
