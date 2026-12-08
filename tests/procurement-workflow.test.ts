import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function boundOrEmpty(vals: unknown[]): unknown[] {
  return Array.isArray(vals) ? vals : [];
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
    town: 'Nairobi CBD',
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

function seedManagerUser(
  sqlite: DatabaseSync,
  opts: { businessId: string; uid: string; username: string }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO shop_staff (id, shop_uid, name, role, pin_salt, pin_hash, active, created)
       VALUES (?, ?, ?, 'manager', 'salt', 'hash', 1, ?)`
    )
    .run(opts.uid, opts.businessId, opts.username, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO role_assignments (
        id, business_id, subject_uid, subject_type, staff_id, role_id, scope_type, scope_id, active, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'staff', ?, 'manager', 'business', ?, 1, ?, ?, ?)`
    )
    .run(`ra_${opts.uid}`, opts.businessId, opts.uid, opts.uid, opts.businessId, opts.businessId, nowIso, nowIso);
}

async function apiJson(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  urlPath: string,
  init?: { method?: string; body?: unknown; headers?: Record<string, string> }
) {
  const method = init?.method || 'GET';
  const resolvedAuth: Record<string, string> =
    token === 'tok_mgr_a'
      ? {
          Authorization: 'Bearer tok_owner_a',
          'x-staff-id': 'mgr_proc_a',
          'x-staff-role': 'manager',
        }
      : { Authorization: `Bearer ${token}` };
  const headers: Record<string, string> = {
    ...resolvedAuth,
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

test('end-to-end procurement: PR, PO approval limits, partial GRNs, 3-way match + PPV, scores, prices, and reorder draft separation', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_proc_a', username: 'owner_a', token: 'tok_owner_a' });
  seedManagerUser(sqlite, { businessId: 'biz_proc_a', uid: 'mgr_proc_a', username: 'mgr_a' });
  seedVendorTenant(sqlite, { uid: 'biz_proc_b', username: 'owner_b', token: 'tok_owner_b' });

  const nowIso = new Date().toISOString();
  // Seed SKUs, stock levels, reorder rules & suppliers in business A
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (business_id, id, branch_id, sku_code, name, category, unit, cost_price_minor, sell_price_minor, tax_ty_cd, updated_at)
       VALUES ('biz_proc_a', 'sku_sugar', 'main', 'SUGAR-2KG', 'Kabras Sugar 2kg', 'Groceries', 'pack', 25000, 32000, 'B', ?)`
    )
    .run(nowIso);
  sqlite
    .prepare(
      `INSERT INTO vendor_stock_levels (business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, safety_buffer, reorder_level, reserved_qty, rev, updated_at)
       VALUES ('biz_proc_a', 'sku_sugar', 'main', 'default', 4, 20, 0, 10, 1, 1, ?)`
    )
    .run(nowIso);
  sqlite
    .prepare(
      `INSERT INTO warehouse_reorder_rules (id, business_id, branch_id, warehouse_id, sku_id, min_qty, reorder_point, reorder_qty, max_qty, preferred_supplier, lead_time_days, effective_from, verification_status, active, created_at, updated_at)
       VALUES ('wrr_sugar', 'biz_proc_a', 'main', 'default', 'sku_sugar', 5, 10, 25, 80, 'sup_alpha', 2, '2025-01-01', 'NEEDS_VERIFICATION', 1, ?, ?)`
    )
    .run(nowIso, nowIso);
  sqlite
    .prepare(
      `INSERT INTO ap_suppliers (id, business_id, branch_id, name, payable_account_code, payment_terms_days, status, created_at, updated_at)
       VALUES ('sup_alpha', 'biz_proc_a', 'main', 'Alpha Wholesalers Ltd', '2010', 30, 'ACTIVE', ?, ?),
              ('sup_beta', 'biz_proc_a', 'main', 'Beta Distributors Ltd', '2010', 30, 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  // 1. Rules seeded NEEDS_VERIFICATION
  const rulesRes = await apiJson(env, 'tok_owner_a', '/api/v2/procurement/rules');
  assert.equal(rulesRes.status, 200);
  const rulesArr = rulesRes.data.rules as Array<{ rule_key: string; verification_status: string }>;
  assert.equal(rulesArr.length, 8);
  assert.ok(rulesArr.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Price comparison quotes from two suppliers
  const q1 = await apiJson(env, 'tok_owner_a', '/api/v2/procurement/prices', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_q1' },
    body: {
      supplier_id: 'sup_alpha',
      sku_id: 'sku_sugar',
      item_name: 'Kabras Sugar 2kg',
      unit_cost_minor: 25_000,
      lead_time_days: 2,
    },
  });
  assert.equal(q1.status, 201);

  const q2 = await apiJson(env, 'tok_owner_a', '/api/v2/procurement/prices', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_q2' },
    body: {
      supplier_id: 'sup_beta',
      sku_id: 'sku_sugar',
      item_name: 'Kabras Sugar 2kg',
      unit_cost_minor: 27_000,
      lead_time_days: 3,
    },
  });
  assert.equal(q2.status, 201);

  const cmpRes = await apiJson(env, 'tok_owner_a', '/api/v2/procurement/prices?sku_id=sku_sugar');
  assert.equal(cmpRes.status, 200);
  const comparisons = cmpRes.data.comparisons as Array<{ best_price_supplier_id: string; spread_minor: number }>;
  assert.equal(comparisons[0].best_price_supplier_id, 'sup_alpha');
  assert.equal(comparisons[0].spread_minor, 2_000);

  // 3. Reorder-driven draft PO: generates STRICTLY DRAFT PO (never auto-approved or auto-issued)
  const rdrGen = await apiJson(env, 'tok_owner_a', '/api/v2/procurement/reorder-drafts', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_rdr_1' },
    body: { as_of_date: '2026-06-15' },
  });
  assert.equal(rdrGen.status, 201);
  assert.equal(rdrGen.data.drafted_count, 1);
  const draftedPo = (rdrGen.data.purchase_orders as Array<Record<string, unknown>>)[0];
  assert.equal(draftedPo.status, 'DRAFT');
  assert.equal(draftedPo.source_mode, 'REORDER_DRAFT');
  assert.equal(draftedPo.created_by, 'system:reorder');

  // Cannot issue a DRAFT PO directly
  const badIssue = await apiJson(env, 'tok_owner_a', `/api/v2/procurement/purchase-orders/${draftedPo.id}/issue`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_bad_issue' },
    body: {},
  });
  assert.equal(badIssue.status, 409);

  // Cancel reorder draft so open_po_qty doesn't interfere with the main PR->PO flow test
  await apiJson(env, 'tok_owner_a', `/api/v2/procurement/purchase-orders/${draftedPo.id}/cancel`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_cancel_rdr' },
    body: {},
  });

  // 4. Create Purchase Requisition -> Manager approves -> Convert to PO (above L1 limit so requires human approval)
  const prRes = await apiJson(env, 'tok_mgr_a', '/api/v2/procurement/requisitions', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_pr_1' },
    body: {
      req_date: '2026-06-15',
      preferred_supplier_id: 'sup_alpha',
      submit_immediately: true,
      lines: [
        {
          sku_id: 'sku_sugar',
          item_name: 'Kabras Sugar 2kg',
          qty_requested: 100,
          estimated_unit_cost_minor: 25_000,
        },
      ],
    },
  });
  assert.equal(prRes.status, 201);
  const prObj = prRes.data.requisition as { id: string };

  // Owner approves manager's PR (maker-checker)
  const prApprove = await apiJson(env, 'tok_owner_a', `/api/v2/procurement/requisitions/${prObj.id}/decide`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_pr_apr' },
    body: { decision: 'APPROVE' },
  });
  assert.equal(prApprove.status, 200);
  assert.equal((prApprove.data.requisition as { status: string }).status, 'APPROVED');

  // Convert PR to Draft PO (100 * 25,000 = 2,500,000 + 16% VAT = 2,900,000 > 1,000,000 L1 limit -> requires 1 approval)
  const convRes = await apiJson(env, 'tok_mgr_a', `/api/v2/procurement/requisitions/${prObj.id}/convert-to-po`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_conv_1' },
    body: { po_date: '2026-06-15', expected_delivery_date: '2026-06-20' },
  });
  assert.equal(convRes.status, 201);
  const po = convRes.data.purchase_order as {
    id: string;
    total_minor: number;
    required_approvals: number;
    lines: Array<{ id: string }>;
  };
  assert.equal(po.total_minor, 2_900_000);
  assert.equal(po.required_approvals, 1);

  // Manager submits PO -> PENDING_APPROVAL
  const subRes = await apiJson(env, 'tok_mgr_a', `/api/v2/procurement/purchase-orders/${po.id}/submit`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_po_sub' },
    body: {},
  });
  assert.equal(subRes.status, 200);
  assert.equal((subRes.data.purchase_order as { status: string }).status, 'PENDING_APPROVAL');

  // Manager cannot self-approve
  const selfApr = await apiJson(env, 'tok_mgr_a', `/api/v2/procurement/purchase-orders/${po.id}/approve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_self_apr' },
    body: { decision: 'APPROVE' },
  });
  assert.equal(selfApr.status, 403);

  // Owner approves PO -> APPROVED, then issues PO -> ISSUED
  const ownerApr = await apiJson(env, 'tok_owner_a', `/api/v2/procurement/purchase-orders/${po.id}/approve`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_owner_apr' },
    body: { decision: 'APPROVE' },
  });
  assert.equal(ownerApr.status, 200);
  assert.equal((ownerApr.data.purchase_order as { status: string }).status, 'APPROVED');

  const issueRes = await apiJson(env, 'tok_owner_a', `/api/v2/procurement/purchase-orders/${po.id}/issue`, {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_po_iss' },
    body: {},
  });
  assert.equal(issueRes.status, 200);
  assert.equal((issueRes.data.purchase_order as { status: string }).status, 'ISSUED');

  // 5. Tenancy check: Business B cannot see Business A's PO
  const bizBList = await apiJson(env, 'tok_owner_b', '/api/v2/procurement/purchase-orders');
  assert.equal(bizBList.status, 200);
  assert.equal((bizBList.data.purchase_orders as unknown[]).length, 0);

  // 6. Partial Delivery GRN #1 (40 of 100 accepted, 2 rejected) + Idempotency replay
  const poLineId = po.lines[0].id;
  const grn1 = await apiJson(env, 'tok_mgr_a', '/api/v2/procurement/grns', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_grn_1' },
    body: {
      po_id: po.id,
      received_date: '2026-06-18',
      delivery_note_ref: 'DN-001',
      lines: [
        {
          po_line_id: poLineId,
          qty_delivered: 42,
          qty_accepted: 40,
          qty_rejected: 2,
          rejection_reason: 'Damaged bags',
        },
      ],
    },
  });
  assert.equal(grn1.status, 201);
  assert.equal(grn1.data.po_status, 'PARTIALLY_RECEIVED');

  // Idempotency replay does not double-receive
  const grn1Replay = await apiJson(env, 'tok_mgr_a', '/api/v2/procurement/grns', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_grn_1' },
    body: {
      po_id: po.id,
      received_date: '2026-06-18',
      lines: [{ po_line_id: poLineId, qty_delivered: 42, qty_accepted: 40, qty_rejected: 2 }],
    },
  });
  assert.equal(grn1Replay.status, 200);
  assert.equal(grn1Replay.data.deduplicated, true);

  // Partial Delivery GRN #2 (remaining 60 accepted -> RECEIVED)
  const grn2 = await apiJson(env, 'tok_mgr_a', '/api/v2/procurement/grns', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_grn_2' },
    body: {
      po_id: po.id,
      received_date: '2026-06-19',
      delivery_note_ref: 'DN-002',
      lines: [{ po_line_id: poLineId, qty_delivered: 60, qty_accepted: 60 }],
    },
  });
  assert.equal(grn2.status, 201);
  assert.equal(grn2.data.po_status, 'RECEIVED');

  // Verify stock level increased cleanly from 4 -> 104 (4 + 40 + 60)
  const stockRow = sqlite
    .prepare(
      `SELECT qty FROM vendor_stock_levels
       WHERE business_id = 'biz_proc_a' AND sku_id = 'sku_sugar' AND branch_id = 'main' AND warehouse_id = 'default'`
    )
    .get() as { qty: number };
  assert.equal(stockRow.qty, 104);

  // 7. Three-Way Match: First test BLOCKED_VARIANCE (+5% price jump), then test VARIANCE_WITHIN_TOLERANCE (+0.8% -> PPV)
  const blockedMatch = await apiJson(env, 'tok_owner_a', '/api/v2/procurement/three-way-match', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_match_blocked' },
    body: {
      po_id: po.id,
      bill_no: 'INV-BAD-1',
      match_date: '2026-06-21',
      bill_lines: [{ po_line_id: poLineId, bill_qty: 100, bill_unit_cost_minor: 26_250 }],
    },
  });
  assert.equal(blockedMatch.status, 200);
  assert.equal(blockedMatch.data.posted, false);
  assert.equal((blockedMatch.data.match as { match_status: string }).match_status, 'BLOCKED_VARIANCE');

  const okMatch = await apiJson(env, 'tok_owner_a', '/api/v2/procurement/three-way-match', {
    method: 'POST',
    headers: { 'Idempotency-Key': 'idem_match_ok' },
    body: {
      po_id: po.id,
      bill_no: 'INV-ALPHA-88',
      match_date: '2026-06-21',
      bill_lines: [{ po_line_id: poLineId, bill_qty: 100, bill_unit_cost_minor: 25_200 }],
    },
  });
  assert.equal(okMatch.status, 201);
  assert.equal(okMatch.data.posted, true);
  assert.equal(
    (okMatch.data.match as { match_status: string }).match_status,
    'VARIANCE_WITHIN_TOLERANCE'
  );

  // Verify GL integrity across all posted procurement journals:
  // GRNI 2015 net cleared to zero (2,500,000 CR from GRNs, 2,500,000 DR from 3-way match)
  const grniBal = sqlite
    .prepare(
      `SELECT COALESCE(SUM(debit_minor), 0) AS dr, COALESCE(SUM(credit_minor), 0) AS cr
       FROM journal_lines WHERE business_id = 'biz_proc_a' AND account_code = '2015'`
    )
    .get() as { dr: number; cr: number };
  assert.equal(grniBal.dr, 2_500_000);
  assert.equal(grniBal.cr, 2_500_000);

  // Verify PPV 5110 debited 20,000 minor, Input VAT 1350 debited 403,200 minor, AP 2010 credited 2,923,200 minor
  const ppvRow = sqlite
    .prepare(
      `SELECT COALESCE(SUM(debit_minor), 0) AS dr FROM journal_lines WHERE business_id = 'biz_proc_a' AND account_code = '5110'`
    )
    .get() as { dr: number };
  assert.equal(ppvRow.dr, 20_000);

  const apRow = sqlite
    .prepare(`SELECT total_minor, balance_minor, status FROM ap_bills WHERE business_id = 'biz_proc_a' AND id = ?`)
    .get(String(okMatch.data.bill_id)) as { total_minor: number; balance_minor: number; status: string };
  assert.equal(apRow.total_minor, 2_923_200);
  assert.equal(apRow.balance_minor, 2_923_200);
  assert.equal(apRow.status, 'OPEN');

  // 8. Supplier evaluation scores updated cleanly
  const scoresRes = await apiJson(env, 'tok_owner_a', '/api/v2/procurement/suppliers/scores');
  assert.equal(scoresRes.status, 200);
  const scores = scoresRes.data.scores as Array<{
    supplier_id: string;
    grn_count: number;
    on_time_count: number;
    composite_score_bps: number;
  }>;
  const alphaScore = scores.find((s) => s.supplier_id === 'sup_alpha');
  assert.ok(alphaScore);
  assert.equal(alphaScore.grn_count, 2);
  assert.equal(alphaScore.on_time_count, 2);
  assert.ok(alphaScore.composite_score_bps > 0);
});
