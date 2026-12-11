import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleInventoryScienceWorkerMessage } from '../src/inventoryScience/worker.ts';
import type {
  InventoryScienceDatasetPayload,
  InventoryScienceRuleRecord,
} from '../src/shared/inventoryScience/types.ts';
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
  const migDir = path.join(process.cwd(), 'migrations');
  const files = fs
    .readdirSync(migDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migDir, file), 'utf8');
    sqlite.exec(sql);
  }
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
});
