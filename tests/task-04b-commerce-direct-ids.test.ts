import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { handleNodeCommerceRoute } from '../server/commerceStore.ts';
import type { KvClient } from '../server/storage.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { seedTestStaff, signStaffHeaders } from './helpers/staffHeaders.ts';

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
            const info = sqlite.prepare(st.sql).run(...(boundOrEmpty(st.bound) as never[])) as {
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

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; shopName: string; branches?: string[] }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const branches = opts.branches || ['main'];
  const vendorProfile = JSON.stringify({
    shop_name: opts.shopName,
    county: 'Nairobi',
    town: 'Nairobi',
    exact_location: 'CBD',
    business_type: 'Supermarket & Grocery',
    tax_regime: 'vat_registered',
    branch_ids: branches,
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
    .run(`org_${opts.uid}`, opts.uid, opts.shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`ent_${opts.uid}`, `org_${opts.uid}`, opts.uid, opts.shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Supermarket & Grocery', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, opts.shopName, nowIso, nowIso);

  for (const br of branches) {
    sqlite
      .prepare(
        `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(
        opts.uid,
        br,
        `ent_${opts.uid}`,
        br.toUpperCase(),
        `${opts.shopName} ${br}`,
        br === 'main' ? 1 : 0,
        nowIso,
        nowIso
      );
  }
}

async function reqJson(
  env: Parameters<typeof workerApp.fetch>[1],
  opts: {
    token?: string | null;
    staffId?: string;
    staffRole?: string;
    staffHeaders?: Record<string, string>;
    method?: string;
    path: string;
    body?: unknown;
    idem?: string;
  }
) {
  const method = opts.method || 'GET';
  const baseHeaders: Record<string, string> = {
    ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    ...(opts.staffId ? { 'x-staff-id': opts.staffId } : {}),
    ...(opts.staffRole ? { 'x-staff-role': opts.staffRole } : {}),
    ...(opts.staffHeaders || {}),
    ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(method !== 'GET' ? { 'Idempotency-Key': opts.idem || `idem_${Math.random().toString(36).slice(2)}` } : {}),
  };
  const signedHeaders = opts.staffId && !baseHeaders['x-staff-token']
    ? await signStaffHeaders(env, baseHeaders)
    : baseHeaders;
  const res = await workerApp.fetch(
    new Request(`https://example.workers.dev${opts.path}`, {
      method,
      headers: signedHeaders,
      ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    }),
    env
  );
  const text = await res.text();
  let data: Record<string, any> = {};
  try {
    data = JSON.parse(text);
  } catch {
    data = {};
  }
  return { status: res.status, text, data };
}

function setupCommerceFixtures() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const db = createSqliteD1Adapter(sqlite);
  const env = { DB: db } as unknown as Parameters<typeof workerApp.fetch>[1];
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);
  const nextMonth = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  seedVendorTenant(sqlite, {
    uid: 'biz_a',
    username: 'alpha_mart',
    token: 'tok_a',
    shopName: 'Alpha Mart',
    branches: ['main', 'br_west', 'br_cbd'],
  });
  seedVendorTenant(sqlite, {
    uid: 'biz_b',
    username: 'beta_mart',
    token: 'tok_b',
    shopName: 'Beta SECRET-B Mart',
    branches: ['main'],
  });

  seedTestStaff(sqlite, {
    businessId: 'biz_a',
    staffId: 'stf_west',
    role: 'manager',
  });
  sqlite
    .prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = ? WHERE business_id = ? AND staff_id = ?")
    .run('br_west', 'biz_a', 'stf_west');

  seedTestStaff(sqlite, {
    businessId: 'biz_a',
    staffId: 'stf_cbd',
    role: 'manager',
  });
  sqlite
    .prepare("UPDATE role_assignments SET scope_type = 'branch', scope_id = ? WHERE business_id = ? AND staff_id = ?")
    .run('br_cbd', 'biz_a', 'stf_cbd');

  seedTestStaff(sqlite, {
    businessId: 'biz_a',
    staffId: 'stf_biz',
    role: 'manager',
  });

  seedTestStaff(sqlite, {
    businessId: 'biz_b',
    staffId: 'stf_b',
    role: 'manager',
  });

  // SKUs & branch stock levels
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, branch_id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, tax_ty_cd, published, updated_at
      ) VALUES
        ('biz_a', 'sku_a_1', 'main', 'A-SUGAR', 'Alpha Sugar 2kg', 'Pantry', 'pack', 15000, 25000, 'B', 1, ?),
        ('biz_a', 'sku_a_2', 'main', 'A-TEA', 'Alpha Tea 500g', 'Beverages', 'pack', 12000, 20000, 'B', 1, ?),
        ('biz_b', 'sku_b_secret', 'main', 'B-SEC', 'SECRET-B Maize Meal', 'Pantry', 'pack', 10000, 18000, 'B', 1, ?)`
    )
    .run(nowIso, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_stock_levels (
        business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, reorder_level, updated_at
      ) VALUES
        ('biz_a', 'sku_a_1', 'br_west', 'default', 100, 100, 5, ?),
        ('biz_a', 'sku_a_2', 'br_west', 'default', 100, 100, 5, ?),
        ('biz_a', 'sku_a_1', 'br_cbd', 'default', 777, 777, 5, ?),
        ('biz_b', 'sku_b_secret', 'main', 'default', 50, 50, 5, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO inventory_cost_layers (
        id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
        receipt_date, source_type, source_id, unit_cost_minor,
        original_qty, remaining_qty, remaining_value_minor, status,
        created_at, updated_at
      ) VALUES
        ('icl_a_1', 'biz_a', 'br_west', 'default', 'sku_a_1', 'Pantry', 'FIFO', '2026-01-01', 'OPENING_BALANCE', 'open_a1', 15000, 100, 100, 1500000, 'ACTIVE', ?, ?),
        ('icl_a_2', 'biz_a', 'br_west', 'default', 'sku_a_2', 'Beverages', 'FIFO', '2026-01-01', 'OPENING_BALANCE', 'open_a2', 12000, 100, 100, 1200000, 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  // Customers, Gift Cards, Layaways
  sqlite
    .prepare(
      `INSERT INTO ar_customers (
        id, business_id, branch_id, name, phone, credit_limit_minor, payment_terms_days, status, created_at, updated_at
      ) VALUES
        ('cust_a_1', 'biz_a', 'main', 'Alpha Wholesale Buyer', '254700000001', 500000, 30, 'ACTIVE', ?, ?),
        ('cust_b_secret', 'biz_b', 'main', 'SECRET-B Wholesaler', '254700000002', 500000, 30, 'ACTIVE', ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO gift_cards (
        id, business_id, branch_id, card_code, initial_balance_minor, current_balance_minor,
        issued_date, status, idempotency_key, created_at, updated_at
      ) VALUES
        ('gc_b_secret', 'biz_b', 'main', 'GC-SECRET-B', 50000, 50000, ?, 'ACTIVE', 'idem_gc_b', ?, ?)`
    )
    .run(today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO layaway_plans (
        id, business_id, branch_id, plan_no, customer_id, total_minor, deposit_paid_minor, balance_minor,
        due_date, status, idempotency_key, created_at, updated_at
      ) VALUES
        ('lay_a_cbd', 'biz_a', 'br_cbd', 'LAY-CBD-1', 'cust_a_1', 30000, 10000, 20000, ?, 'ACTIVE', 'idem_lay_cbd', ?, ?),
        ('lay_b_secret', 'biz_b', 'main', 'LAY-SEC-B', 'cust_b_secret', 30000, 10000, 20000, ?, 'ACTIVE', 'idem_lay_b', ?, ?)`
    )
    .run(nextMonth, nowIso, nowIso, nextMonth, nowIso, nowIso);

  // Biz B SECRET-B records across all commerce tables
  sqlite
    .prepare(
      `INSERT INTO commerce_policy_rules (
        id, business_id, branch_id, rule_key, value_int, unit, effective_from, active, note, created_at, updated_at
      ) VALUES
        ('pol_a_cbd', 'biz_a', 'br_cbd', 'MAX_LINE_DISCOUNT_BPS', 2500, 'bps', ?, 1, 'CBD policy', ?, ?),
        ('pol_b_secret', 'biz_b', '*', 'MAX_LINE_DISCOUNT_BPS', 1500, 'bps', ?, 1, 'SECRET-B policy', ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_price_levels (
        id, business_id, branch_id, level_code, name, channel, adjustment_bps, is_default, effective_from, active, created_at, updated_at
      ) VALUES
        ('lvl_a_cbd', 'biz_a', 'br_cbd', 'CBD_VIP', 'CBD VIP Level', 'VIP', -1200, 0, ?, 1, ?, ?),
        ('lvl_b_secret', 'biz_b', 'main', 'SECRETB_LVL', 'SECRET-B Price Level', 'RETAIL', -1000, 1, ?, 1, ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_price_publish_settings (
        id, business_id, branch_id, publish_consumer_prices, published_price_level_id,
        publish_promo_prices, publish_wholesale_tiers, hide_out_of_stock, effective_from, created_at, updated_at
      ) VALUES
        ('pub_a_cbd', 'biz_a', 'br_cbd', 1, 'lvl_a_cbd', 1, 0, 0, ?, ?, ?),
        ('pub_b_secret', 'biz_b', 'main', 1, 'lvl_b_secret', 1, 0, 0, ?, ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_sku_prices (
        id, business_id, branch_id, price_level_id, sku_id, tier_min_qty, unit_price_minor, effective_from, active, created_at, updated_at
      ) VALUES
        ('sp_a_cbd', 'biz_a', 'br_cbd', 'lvl_a_cbd', 'sku_a_1', 1, 21000, ?, 1, ?, ?),
        ('sp_b_secret', 'biz_b', 'main', 'lvl_b_secret', 'sku_b_secret', 1, 15000, ?, 1, ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_customer_prices (
        id, business_id, branch_id, customer_id, sku_id, min_qty, unit_price_minor, effective_from, active, created_at, updated_at
      ) VALUES
        ('cp_a_cbd', 'biz_a', 'br_cbd', 'cust_a_1', 'sku_a_1', 1, 20000, ?, 1, ?, ?),
        ('cp_b_secret', 'biz_b', 'main', 'cust_b_secret', 'sku_b_secret', 1, 14000, ?, 1, ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_promotions (
        id, business_id, branch_id, promo_code, name, promo_type, scope_type, scope_ref,
        discount_bps, start_date, end_date, active, idempotency_key, created_at, updated_at
      ) VALUES
        ('promo_a_cbd', 'biz_a', 'br_cbd', 'CBD15', 'CBD 15% Off', 'PCT_BPS', 'ALL', NULL, 1500, ?, ?, 1, 'idem_pr_cbd', ?, ?),
        ('promo_b_secret', 'biz_b', 'main', 'SECRETB20', 'SECRET-B Promo', 'PCT_BPS', 'ALL', NULL, 2000, ?, ?, 1, 'idem_pr_b', ?, ?)`
    )
    .run(today, nextMonth, nowIso, nowIso, today, nextMonth, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_coupons (
        id, business_id, branch_id, coupon_code, name, discount_type, discount_bps,
        start_date, end_date, active, idempotency_key, created_at, updated_at
      ) VALUES
        ('cpn_a_cbd', 'biz_a', 'br_cbd', 'CBDCPN', 'CBD Coupon', 'PCT_BPS', 1000, ?, ?, 1, 'idem_cpn_cbd', ?, ?),
        ('cpn_b_secret', 'biz_b', 'main', 'SECRETBCPN', 'SECRET-B Coupon', 'PCT_BPS', 1500, ?, ?, 1, 'idem_cpn_b', ?, ?)`
    )
    .run(today, nextMonth, nowIso, nowIso, today, nextMonth, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_sales_territories (
        id, business_id, branch_id, territory_code, name, active, created_at, updated_at
      ) VALUES
        ('terr_a_cbd', 'biz_a', 'br_cbd', 'CBD_T', 'CBD Territory', 1, ?, ?),
        ('terr_b_secret', 'biz_b', 'main', 'SEC_T', 'SECRET-B Territory', 1, ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_sales_reps (
        id, business_id, branch_id, rep_code, full_name, territory_id, active, created_at, updated_at
      ) VALUES
        ('rep_a_cbd', 'biz_a', 'br_cbd', 'CBD_REP', 'CBD Rep', 'terr_a_cbd', 1, ?, ?),
        ('rep_b_secret', 'biz_b', 'main', 'SEC_REP', 'SECRET-B Rep', 'terr_b_secret', 1, ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_commission_rules (
        id, business_id, branch_id, rule_name, rep_id, territory_id, rate_bps, basis,
        effective_from, active, created_at, updated_at
      ) VALUES
        ('crule_a_cbd', 'biz_a', 'br_cbd', 'CBD Commission Rule', 'rep_a_cbd', 'terr_a_cbd', 500, 'NET_SALES', ?, 1, ?, ?),
        ('crule_b_secret', 'biz_b', 'main', 'SECRET-B Rule', 'rep_b_secret', 'terr_b_secret', 700, 'NET_SALES', ?, 1, ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_orders (
        id, business_id, branch_id, warehouse_id, order_no, channel, order_date, customer_id, customer_name,
        status, fulfillment_status, taxable_minor, tax_minor, total_minor, cogs_minor, gross_margin_minor,
        idempotency_key, created_at, updated_at
      ) VALUES
        ('ord_a_cbd', 'biz_a', 'br_cbd', 'default', 'ORD-CBD-1', 'RETAIL', ?, 'cust_a_1', 'CBD Buyer', 'COMPLETED', 'PENDING', 21552, 3448, 25000, 15000, 6552, 'idem_ord_cbd', ?, ?),
        ('ord_b_secret', 'biz_b', 'main', 'default', 'ORD-SECRET-B', 'RETAIL', ?, 'cust_b_secret', 'SECRET-B Buyer', 'COMPLETED', 'PENDING', 15517, 2483, 18000, 10000, 5517, 'idem_ord_b', ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_order_lines (
        id, business_id, order_id, line_no, sku_id, sku_name, category, qty,
        base_unit_price_minor, resolved_unit_price_minor, line_net_minor, tax_ty_cd, tax_inclusive, rate_bps,
        taxable_minor, tax_minor, total_minor, unit_cost_minor, cogs_minor, margin_minor
      ) VALUES
        ('col_a_cbd', 'biz_a', 'ord_a_cbd', 1, 'sku_a_1', 'Alpha Sugar CBD-Line', 'Pantry', 1, 25000, 25000, 25000, 'B', 1, 1600, 21552, 3448, 25000, 15000, 15000, 6552),
        ('col_b_secret', 'biz_b', 'ord_b_secret', 1, 'sku_b_secret', 'SECRET-B Line', 'Pantry', 1, 18000, 18000, 18000, 'B', 1, 1600, 15517, 2483, 18000, 10000, 10000, 5517)`
    )
    .run();

  sqlite
    .prepare(
      `INSERT INTO commerce_return_reason_codes (
        id, business_id, reason_code, label, restock_allowed, effective_from, active, updated_at
      ) VALUES
        ('rrc_a_def', 'biz_a', 'DEFECTIVE', 'Defective Item', 1, ?, 1, ?),
        ('rrc_b_secret', 'biz_b', 'SECRETB_RSN', 'SECRET-B Reason', 1, ?, 1, ?)`
    )
    .run(today, nowIso, today, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_returns_exchanges (
        id, business_id, branch_id, warehouse_id, return_no, return_kind, return_date, original_order_id,
        customer_id, reason_code, return_total_minor, idempotency_key, created_at
      ) VALUES
        ('ret_a_cbd', 'biz_a', 'br_cbd', 'default', 'RET-CBD-1', 'RETURN', ?, 'ord_a_cbd', 'cust_a_1', 'DEFECTIVE', 25000, 'idem_ret_cbd', ?),
        ('ret_b_secret', 'biz_b', 'main', 'default', 'RET-SECRET-B', 'RETURN', ?, 'ord_b_secret', 'cust_b_secret', 'SECRETB_RSN', 18000, 'idem_ret_b', ?)`
    )
    .run(today, nowIso, today, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_commission_entries (
        id, business_id, branch_id, rep_id, territory_id, source_type, source_id, order_date,
        commissionable_minor, margin_minor, rate_bps, commission_minor, status, idempotency_key, created_at, updated_at
      ) VALUES
        ('comm_a_cbd', 'biz_a', 'br_cbd', 'rep_a_cbd', 'terr_a_cbd', 'ORDER', 'ord_a_cbd', ?, 20000, 5000, 500, 1000, 'ACCRUED', 'idem_comm_cbd', ?, ?),
        ('comm_b_secret', 'biz_b', 'main', 'rep_b_secret', 'terr_b_secret', 'ORDER', 'ord_b_secret', ?, 20000, 5000, 700, 1400, 'ACCRUED', 'idem_comm_b', ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_van_routes (
        id, business_id, branch_id, route_code, name, territory_id, rep_id, active, created_at, updated_at
      ) VALUES
        ('vroute_a_cbd', 'biz_a', 'br_cbd', 'CBD_RT', 'CBD Route', 'terr_a_cbd', 'rep_a_cbd', 1, ?, ?),
        ('vroute_b_secret', 'biz_b', 'main', 'SEC_RT', 'SECRET-B Route', 'terr_b_secret', 'rep_b_secret', 1, ?, ?)`
    )
    .run(nowIso, nowIso, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_van_loads (
        id, business_id, branch_id, warehouse_id, load_no, route_id, rep_id, territory_id,
        load_date, status, loaded_cost_minor, cash_expected_minor, idempotency_key, created_at, updated_at
      ) VALUES
        ('vload_a_cbd', 'biz_a', 'br_cbd', 'default', 'VL-CBD-1', 'vroute_a_cbd', 'rep_a_cbd', 'terr_a_cbd', ?, 'LOADED', 150000, 0, 'idem_vl_cbd', ?, ?),
        ('vload_b_secret', 'biz_b', 'main', 'default', 'VL-SECRET-B', 'vroute_b_secret', 'rep_b_secret', 'terr_b_secret', ?, 'LOADED', 100000, 0, 'idem_vl_b', ?, ?)`
    )
    .run(today, nowIso, nowIso, today, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO commerce_van_load_lines (
        id, business_id, load_id, line_no, sku_id, sku_name, category, loaded_qty, unit_cost_minor, loaded_cost_minor, unit_price_minor
      ) VALUES
        ('vll_a_cbd', 'biz_a', 'vload_a_cbd', 1, 'sku_a_1', 'Alpha Sugar CBD-Van', 'Pantry', 10, 15000, 150000, 25000),
        ('vll_b_secret', 'biz_b', 'vload_b_secret', 1, 'sku_b_secret', 'SECRET-B Van Item', 'Pantry', 10, 10000, 100000, 18000)`
    )
    .run();

  const snapshotBizB = () =>
    JSON.stringify({
      policies: sqlite.prepare("SELECT * FROM commerce_policy_rules WHERE business_id = 'biz_b' ORDER BY id").all(),
      publish: sqlite.prepare("SELECT * FROM commerce_price_publish_settings WHERE business_id = 'biz_b' ORDER BY id").all(),
      levels: sqlite.prepare("SELECT * FROM commerce_price_levels WHERE business_id = 'biz_b' ORDER BY id").all(),
      skuPrices: sqlite.prepare("SELECT * FROM commerce_sku_prices WHERE business_id = 'biz_b' ORDER BY id").all(),
      custPrices: sqlite.prepare("SELECT * FROM commerce_customer_prices WHERE business_id = 'biz_b' ORDER BY id").all(),
      promos: sqlite.prepare("SELECT * FROM commerce_promotions WHERE business_id = 'biz_b' ORDER BY id").all(),
      coupons: sqlite.prepare("SELECT * FROM commerce_coupons WHERE business_id = 'biz_b' ORDER BY id").all(),
      orders: sqlite.prepare("SELECT * FROM commerce_orders WHERE business_id = 'biz_b' ORDER BY id").all(),
      returns: sqlite.prepare("SELECT * FROM commerce_returns_exchanges WHERE business_id = 'biz_b' ORDER BY id").all(),
      territories: sqlite.prepare("SELECT * FROM commerce_sales_territories WHERE business_id = 'biz_b' ORDER BY id").all(),
      reps: sqlite.prepare("SELECT * FROM commerce_sales_reps WHERE business_id = 'biz_b' ORDER BY id").all(),
      commRules: sqlite.prepare("SELECT * FROM commerce_commission_rules WHERE business_id = 'biz_b' ORDER BY id").all(),
      commEntries: sqlite.prepare("SELECT * FROM commerce_commission_entries WHERE business_id = 'biz_b' ORDER BY id").all(),
      vanRoutes: sqlite.prepare("SELECT * FROM commerce_van_routes WHERE business_id = 'biz_b' ORDER BY id").all(),
      vanLoads: sqlite.prepare("SELECT * FROM commerce_van_loads WHERE business_id = 'biz_b' ORDER BY id").all(),
    });

  const snapshotBranchCbd = () =>
    JSON.stringify({
      policies: sqlite.prepare("SELECT * FROM commerce_policy_rules WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      publish: sqlite.prepare("SELECT * FROM commerce_price_publish_settings WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      levels: sqlite.prepare("SELECT * FROM commerce_price_levels WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      skuPrices: sqlite.prepare("SELECT * FROM commerce_sku_prices WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      custPrices: sqlite.prepare("SELECT * FROM commerce_customer_prices WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      promos: sqlite.prepare("SELECT * FROM commerce_promotions WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      coupons: sqlite.prepare("SELECT * FROM commerce_coupons WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      orders: sqlite.prepare("SELECT * FROM commerce_orders WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      returns: sqlite.prepare("SELECT * FROM commerce_returns_exchanges WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      territories: sqlite.prepare("SELECT * FROM commerce_sales_territories WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      reps: sqlite.prepare("SELECT * FROM commerce_sales_reps WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      commRules: sqlite.prepare("SELECT * FROM commerce_commission_rules WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      commEntries: sqlite.prepare("SELECT * FROM commerce_commission_entries WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      vanRoutes: sqlite.prepare("SELECT * FROM commerce_van_routes WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
      vanLoads: sqlite.prepare("SELECT * FROM commerce_van_loads WHERE business_id = 'biz_a' AND branch_id = 'br_cbd' ORDER BY id").all(),
    });

  return { sqlite, env, today, nextMonth, snapshotBizB, snapshotBranchCbd };
}

// ---------------------------------------------------------------------------------------------
// 04B-5b: direct-ID attacks on the commerce handlers. Business A's OWNER (no staff scope) names
// Business B's record ids while working in branch "main", the same branch B's rows live in, so no
// branch check can mask a missing tenant filter. Every request must be refused, B must be
// unchanged, and nothing of B may be echoed back.
// ---------------------------------------------------------------------------------------------

function seedOwnMainBranchFixtures(sqlite: DatabaseSync) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(`INSERT INTO commerce_sales_territories (id, business_id, branch_id, territory_code, name, active, created_at, updated_at) VALUES ('terr_a_main', 'biz_a', 'main', 'A_MAIN_T', 'A Main Territory', 1, ?, ?)`)
    .run(nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO commerce_sales_reps (id, business_id, branch_id, rep_code, full_name, territory_id, active, created_at, updated_at) VALUES ('rep_a_main', 'biz_a', 'main', 'A_MAIN_R', 'A Main Rep', 'terr_a_main', 1, ?, ?)`)
    .run(nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO commerce_van_routes (id, business_id, branch_id, route_code, name, territory_id, rep_id, active, created_at, updated_at) VALUES ('vroute_a_main', 'biz_a', 'main', 'A_MAIN_RT', 'A Main Route', 'terr_a_main', 'rep_a_main', 1, ?, ?)`)
    .run(nowIso, nowIso);
  const today = nowIso.slice(0, 10);
  sqlite
    .prepare(`INSERT INTO commerce_van_loads (id, business_id, branch_id, warehouse_id, load_no, route_id, rep_id, territory_id, load_date, status, loaded_cost_minor, cash_expected_minor, idempotency_key, created_at, updated_at) VALUES ('vload_a_main', 'biz_a', 'main', 'default', 'VL-A-MAIN', 'vroute_a_main', 'rep_a_main', 'terr_a_main', ?, 'LOADED', 150000, 0, 'idem_vl_a_main', ?, ?)`)
    .run(today, nowIso, nowIso);
  sqlite
    .prepare(`INSERT INTO commerce_van_load_lines (id, business_id, load_id, line_no, sku_id, sku_name, category, loaded_qty, unit_cost_minor, loaded_cost_minor, unit_price_minor) VALUES ('vll_a_main', 'biz_a', 'vload_a_main', 1, 'sku_a_1', 'Alpha Sugar Van', 'Pantry', 10, 15000, 150000, 25000)`)
    .run();
}

type Attack = { name: string; path: string; body: Record<string, unknown>; expect: number[]; code?: string; branch?: string };

test('Commerce 04B-5b: direct-ID attacks with another business\'s ids are refused and leave it unchanged', async () => {
  const { sqlite, env, snapshotBizB } = setupCommerceFixtures();
  seedOwnMainBranchFixtures(sqlite);
  const before = snapshotBizB();
  const aSnap = () =>
    JSON.stringify(
      ['commerce_van_load_lines', 'commerce_van_loads', 'commerce_orders', 'commerce_commission_entries', 'commerce_commission_rules', 'commerce_van_routes', 'commerce_returns_exchanges'].map((t) =>
        sqlite.prepare(`SELECT * FROM ${t} WHERE business_id = 'biz_a' ORDER BY id`).all()
      )
    );
  const aBefore = aSnap();

  const attacks: Attack[] = [
    { name: 'van sell on B load', path: '/api/v2/commerce/van-loads/vload_b_secret/sell', body: { lines: [{ sku_id: 'sku_b_secret', qty: 1 }] }, expect: [404], code: 'NOT_FOUND' },
    { name: 'van return on B load', path: '/api/v2/commerce/van-loads/vload_b_secret/return', body: { lines: [{ sku_id: 'sku_b_secret', returned_qty: 1 }] }, expect: [404], code: 'NOT_FOUND' },
    { name: 'van reconcile on B load', path: '/api/v2/commerce/van-loads/vload_b_secret/reconcile', body: { cash_remitted_minor: 0 }, expect: [404], code: 'NOT_FOUND' },
    { name: 'commission pay on B entry', path: '/api/v2/commerce/commissions/comm_b_secret/pay', body: { payment_method: 'CASH' }, expect: [404], code: 'NOT_FOUND' },
    { name: 'commission rule with B rep', path: '/api/v2/commerce/commission-rules', body: { rule_name: 'x', rate_bps: 100, rep_id: 'rep_b_secret' }, expect: [404], code: 'REP_NOT_FOUND' },
    { name: 'commission rule with B territory', path: '/api/v2/commerce/commission-rules', body: { rule_name: 'x', rate_bps: 100, territory_id: 'terr_b_secret' }, expect: [404], code: 'TERRITORY_NOT_FOUND' },
    { name: 'commission rule with B price level', path: '/api/v2/commerce/commission-rules', body: { rule_name: 'x', rate_bps: 100, price_level_id: 'lvl_b_secret' }, expect: [404], code: 'PRICE_LEVEL_NOT_FOUND' },
    { name: 'van route with B territory', path: '/api/v2/commerce/van-routes', body: { route_code: 'XRT1', name: 'x', territory_id: 'terr_b_secret' }, expect: [404], code: 'TERRITORY_NOT_FOUND' },
    { name: 'van route with B rep', path: '/api/v2/commerce/van-routes', body: { route_code: 'XRT2', name: 'x', rep_id: 'rep_b_secret' }, expect: [404], code: 'REP_NOT_FOUND' },
    { name: 'van load with B route', path: '/api/v2/commerce/van-loads', body: { route_id: 'vroute_b_secret', rep_id: 'rep_a_main', lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [404], code: 'ROUTE_NOT_FOUND' },
    { name: 'van load with B rep', path: '/api/v2/commerce/van-loads', body: { route_id: 'vroute_a_main', rep_id: 'rep_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [404], code: 'REP_NOT_FOUND' },
    { name: 'van load with B territory', path: '/api/v2/commerce/van-loads', body: { route_id: 'vroute_a_main', rep_id: 'rep_a_main', territory_id: 'terr_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [404], code: 'TERRITORY_NOT_FOUND' },
    { name: 'van sell to B customer on own load', path: '/api/v2/commerce/van-loads/vload_a_main/sell', body: { customer_id: 'cust_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [404], code: 'CUSTOMER_NOT_FOUND' },
    { name: 'van sell with B price level on own load', path: '/api/v2/commerce/van-loads/vload_a_main/sell', body: { price_level_id: 'lvl_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [404], code: 'PRICE_LEVEL_NOT_FOUND' },
    { name: 'order for B customer', path: '/api/v2/commerce/orders', body: { customer_id: 'cust_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [404], code: 'CUSTOMER_NOT_FOUND' },
    { name: 'order with B coupon', path: '/api/v2/commerce/orders', body: { coupon_code: 'SECRETBCPN', lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [400, 404], branch: 'br_west' },
    { name: 'order with B territory', path: '/api/v2/commerce/orders', body: { territory_id: 'terr_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [404], code: 'TERRITORY_NOT_FOUND' },
    { name: 'return of B order', path: '/api/v2/commerce/returns', body: { original_order_id: 'ord_b_secret', reason_code: 'DEFECTIVE', return_lines: [{ sku_id: 'sku_a_1', qty: 1 }] }, expect: [404], code: 'ORDER_NOT_FOUND' },
    { name: 'fulfill B order', path: '/api/v2/commerce/orders/ord_b_secret/fulfill', body: {}, expect: [404], code: 'ORDER_NOT_FOUND' },
    { name: 'commercial profile of B customer', path: '/api/v2/commerce/customers/cust_b_secret/commercial-profile', body: { credit_limit_minor: 1 }, expect: [404], code: 'CUSTOMER_NOT_FOUND' },
    { name: 'toggle B promotion', path: '/api/v2/commerce/promotions/toggle', body: { id: 'promo_b_secret', active: false }, expect: [404], code: 'PROMOTION_NOT_FOUND' },
  ];

  for (const a of attacks) {
    const r = await reqJson(env, { token: 'tok_a', method: 'POST', path: a.path, body: { ...a.body, branch_id: a.branch || 'main' } });
    if (a.code) assert.equal(r.data?.error?.code, a.code, `${a.name}: refused for the wrong reason: ${r.text.slice(0, 200)}`);
    assert.ok(a.expect.includes(r.status), `${a.name}: expected ${a.expect.join('/')} got ${r.status}: ${r.text.slice(0, 200)}`);
    assert.ok(!r.text.includes('SECRET-B') && !r.text.includes('SECRETB'), `${a.name}: leaked B data: ${r.text.slice(0, 200)}`);
  }
  assert.equal(snapshotBizB(), before, 'Business B must be unchanged');
  assert.equal(aSnap(), aBefore, 'a refused request must not create or change Business A rows either');
});

test('Commerce 04B-5b: reusing another business\'s record ids creates only the caller\'s own row', async () => {
  const { sqlite, env, snapshotBizB, today } = setupCommerceFixtures();
  const before = snapshotBizB();
  // Tables are keyed (business_id, id): a colliding id must never overwrite or expose B's row.
  const cases: Array<[string, Record<string, unknown>]> = [
    ['/api/v2/commerce/publish-switch', { id: 'pub_b_secret', publish_consumer_prices: true, effective_from: today, branch_id: 'br_cbd' }],
    ['/api/v2/commerce/sku-prices', { id: 'sp_b_secret', price_level_id: 'lvl_a_cbd', sku_id: 'sku_a_1', unit_price_minor: 1, effective_from: today, branch_id: 'br_cbd' }],
    ['/api/v2/commerce/customer-prices', { id: 'cp_b_secret', customer_id: 'cust_a_1', sku_id: 'sku_a_1', unit_price_minor: 1, effective_from: today, branch_id: 'br_cbd' }],
    ['/api/v2/commerce/commission-rules', { id: 'crule_b_secret', rule_name: 'Own rule', rate_bps: 111, branch_id: 'br_cbd' }],
  ];
  for (const [path, body] of cases) {
    const r = await reqJson(env, { token: 'tok_a', method: 'POST', path, body });
    assert.ok(!r.text.includes('SECRET-B') && !r.text.includes('SECRETB'), `${path}: leaked B data: ${r.text.slice(0, 200)}`);
    assert.equal(r.status, 201, `${path}: reusing another business's id must create the caller's own row, got ${r.status}: ${r.text.slice(0, 200)}`);
  }
  for (const [table, id] of [['commerce_price_publish_settings', 'pub_b_secret'], ['commerce_sku_prices', 'sp_b_secret'], ['commerce_customer_prices', 'cp_b_secret'], ['commerce_commission_rules', 'crule_b_secret']]) {
    assert.equal((sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE business_id = 'biz_a' AND id = ?`).get(id) as { c: number }).c, 1, `${table}: caller's own row with the reused id`);
  }
  assert.equal(snapshotBizB(), before, 'Business B rows must be unchanged');
  assert.equal(
    (sqlite.prepare("SELECT COUNT(*) AS c FROM commerce_commission_rules WHERE business_id = 'biz_b' AND rule_name = 'Own rule'").get() as { c: number }).c,
    0
  );
});

test('Commerce 04B-5b: two businesses sharing a client-chosen id never affect each other', async () => {
  const { sqlite, env, today, nextMonth } = setupCommerceFixtures();
  const nowIso = new Date().toISOString();
  const bShared = () =>
    JSON.stringify([
      sqlite.prepare("SELECT * FROM commerce_promotions WHERE business_id = 'biz_b' AND id = 'shared_promo'").all(),
      sqlite.prepare("SELECT * FROM commerce_coupons WHERE business_id = 'biz_b' AND id = 'shared_cpn'").all(),
      sqlite.prepare("SELECT * FROM commerce_sales_reps WHERE business_id = 'biz_b' AND id = 'shared_rep'").all(),
      sqlite.prepare("SELECT * FROM ar_customers WHERE business_id = 'biz_b' AND id = 'cust_shared'").all(),
    ]);
  // Business B is seeded first so an unscoped lookup would pick B's row.
  for (const [biz, tag, branch] of [['biz_b', 'B', 'main'], ['biz_a', 'A', 'br_west']] as const) {
    sqlite
      .prepare(`INSERT INTO commerce_promotions (id, business_id, branch_id, promo_code, name, promo_type, scope_type, scope_ref, discount_bps, start_date, end_date, active, idempotency_key, created_at, updated_at) VALUES ('shared_promo', ?, ?, ?, ?, 'PCT_BPS', 'ALL', NULL, 500, ?, ?, 1, ?, ?, ?)`)
      .run(biz, branch === 'main' ? 'main' : 'main', `SHP_${tag}`, tag === 'B' ? 'SECRET-B shared promo' : 'A shared promo', today, nextMonth, `idem_shp_${tag}`, nowIso, nowIso);
    sqlite
      .prepare(`INSERT INTO commerce_coupons (id, business_id, branch_id, coupon_code, name, discount_type, discount_bps, start_date, end_date, active, idempotency_key, created_at, updated_at) VALUES ('shared_cpn', ?, ?, ?, ?, 'PCT_BPS', 500, ?, ?, 1, ?, ?, ?)`)
      .run(biz, branch, `SHCPN_${tag}`, `${tag} shared coupon`, today, nextMonth, `idem_shc_${tag}`, nowIso, nowIso);
    sqlite
      .prepare(`INSERT INTO commerce_sales_territories (id, business_id, branch_id, territory_code, name, active, created_at, updated_at) VALUES ('shared_terr', ?, 'main', ?, ?, 1, ?, ?)`)
      .run(biz, `ST_${tag}`, `${tag} shared territory`, nowIso, nowIso);
    sqlite
      .prepare(`INSERT INTO commerce_sales_reps (id, business_id, branch_id, rep_code, full_name, territory_id, active, created_at, updated_at) VALUES ('shared_rep', ?, 'main', ?, ?, 'shared_terr', 1, ?, ?)`)
      .run(biz, `SR_${tag}`, tag === 'B' ? 'SECRET-B Shared Rep' : 'A Shared Rep', nowIso, nowIso);
    sqlite
      .prepare(`INSERT INTO ar_customers (id, business_id, branch_id, name, phone, credit_limit_minor, payment_terms_days, status, created_at, updated_at) VALUES ('cust_shared', ?, 'main', ?, ?, 1000, 30, 'ACTIVE', ?, ?)`)
      .run(biz, tag === 'B' ? 'SECRET-B Shared Customer' : 'A Shared Customer', tag === 'B' ? '254711000001' : '254711000002', nowIso, nowIso);
  }
  sqlite
    .prepare(`INSERT INTO commerce_commission_entries (id, business_id, branch_id, rep_id, territory_id, source_type, source_id, order_date, commissionable_minor, margin_minor, rate_bps, commission_minor, status, idempotency_key, created_at, updated_at) VALUES ('comm_a_shared', 'biz_a', 'main', 'shared_rep', 'shared_terr', 'ORDER', 'ord_a_cbd', ?, 20000, 5000, 500, 1000, 'ACCRUED', 'idem_comm_a_shared', ?, ?)`)
    .run(today, nowIso, nowIso);
  const before = bShared();

  // Promotion toggle: only A's promotion changes.
  const tog = await reqJson(env, { token: 'tok_a', method: 'POST', path: '/api/v2/commerce/promotions/toggle', body: { id: 'shared_promo', active: false, branch_id: 'main' } });
  assert.ok(tog.status < 300, `toggle: ${tog.status} ${tog.text.slice(0, 200)}`);
  assert.equal((sqlite.prepare("SELECT active FROM commerce_promotions WHERE business_id = 'biz_a' AND id = 'shared_promo'").get() as { active: number }).active, 0);

  // Order with A's coupon: only A's use count moves.
  const ord = await reqJson(env, { token: 'tok_a', method: 'POST', path: '/api/v2/commerce/orders', body: { branch_id: 'br_west', payment_method: 'cash', coupon_code: 'SHCPN_A', lines: [{ sku_id: 'sku_a_1', qty: 1 }] } });
  assert.equal(ord.status, 201, ord.text.slice(0, 300));
  assert.equal((sqlite.prepare("SELECT uses_count FROM commerce_coupons WHERE business_id = 'biz_a' AND id = 'shared_cpn'").get() as { uses_count: number }).uses_count, 1, 'A coupon use must be counted');

  // Commission payout: the rep name must be A's, never B's.
  const pay = await reqJson(env, { token: 'tok_a', method: 'POST', path: '/api/v2/commerce/commissions/comm_a_shared/pay', body: { payment_method: 'cash', branch_id: 'main' } });
  assert.ok(pay.status < 300, `pay: ${pay.status} ${pay.text.slice(0, 200)}`);
  assert.ok(!pay.text.includes('SECRET-B'), 'payout response must not carry B rep name');
  const memos = sqlite.prepare("SELECT memo FROM journal_entries WHERE business_id = 'biz_a'").all() as Array<{ memo: string }>;
  assert.ok(memos.every((m) => !String(m.memo).includes('SECRET-B')), 'A journals must not carry B rep name');

  // Commercial profile: only A's customer changes.
  const prof = await reqJson(env, { token: 'tok_a', method: 'POST', path: '/api/v2/commerce/customers/cust_shared/commercial-profile', body: { credit_limit_minor: 777, branch_id: 'main' } });
  assert.ok(prof.status < 300, `profile: ${prof.status} ${prof.text.slice(0, 200)}`);

  assert.equal(bShared(), before, 'Business B shared-id rows must be unchanged');
});
