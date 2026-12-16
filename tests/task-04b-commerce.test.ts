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

test('Commerce 04B-5 (1/5): Policies, publish-switch, and consumer-prices enforce tenant & branch isolation', async () => {
  const { sqlite, env, snapshotBizB, snapshotBranchCbd } = setupCommerceFixtures();
  const westHeaders = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_west',
    'x-staff-role': 'manager',
  });
  const bizHeaders = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_biz',
    'x-staff-role': 'manager',
  });
  const snapB0 = snapshotBizB();
  const snapCbd0 = snapshotBranchCbd();

  // Business-wide manager positive control on business-scoped policy route
  const bizPol = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: bizHeaders,
    method: 'POST',
    path: '/api/v2/commerce/policies',
    body: { rule_key: 'PROMO_STACK_ALLOWED', value_int: 1, unit: 'flag' },
  });
  assert.equal(bizPol.status, 201);

  // Positive controls for stf_west (br_west)
  const postPol = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/policies',
    body: { branch_id: 'br_west', rule_key: 'MAX_LINE_DISCOUNT_BPS', value_int: 3000, unit: 'bps' },
  });
  assert.equal(postPol.status, 201);
  assert.equal(postPol.data.rule_key, 'MAX_LINE_DISCOUNT_BPS');

  const getPol = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    path: '/api/v2/commerce/policies?branch_id=br_west',
  });
  assert.equal(getPol.status, 200);
  assert.ok(!getPol.text.includes('SECRET-B'));
  assert.ok(!getPol.text.includes('pol_a_cbd'));

  const lvlWest = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/price-levels',
    body: { level_code: 'WEST_RET', name: 'West Retail', channel: 'RETAIL' },
  });
  assert.equal(lvlWest.status, 201);
  const lvlWestId = lvlWest.data.price_level.id as string;

  const postPub = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/publish-switch',
    body: { published_price_level_id: lvlWestId, publish_consumer_prices: true, hide_out_of_stock: true },
  });
  assert.equal(postPub.status, 201);
  assert.equal(postPub.data.setting.branch_id, 'br_west');

  const getPub = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    path: '/api/v2/commerce/publish-switch',
  });
  assert.equal(getPub.status, 200);
  assert.ok(!getPub.text.includes('SECRET-B'));
  assert.ok(!getPub.text.includes('pub_a_cbd'));

  const getCons = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    path: '/api/v2/commerce/consumer-prices',
  });
  assert.equal(getCons.status, 200);
  assert.ok(!getCons.text.includes('SECRET-B'));
  assert.ok(!getCons.text.includes('777'), 'br_west must not receive br_cbd stock qty');
  const sugarRow = (getCons.data.items as Array<Record<string, any>>).find((x) => x.sku_id === 'sku_a_1');
  assert.equal(sugarRow?.units_remaining, 100);

  const snapStar0 = JSON.stringify(
    sqlite.prepare("SELECT * FROM commerce_policy_rules WHERE business_id = 'biz_a' AND branch_id = '*' ORDER BY id").all()
  );

  // Cross-tenant & cross-branch denials
  for (const r of [
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/policies?business_id=biz_b' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/policies?branch_id=br_cbd' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/policies?branch_id=__consolidated__' }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/policies',
      body: { business_id: 'biz_b', rule_key: 'MAX_LINE_DISCOUNT_BPS', value_int: 1000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/policies',
      body: { branch_id: '__consolidated__', rule_key: 'MAX_LINE_DISCOUNT_BPS', value_int: 1000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/policies',
      body: { branch_id: '*', rule_key: 'MAX_LINE_DISCOUNT_BPS', value_int: 1000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/publish-switch',
      body: { published_price_level_id: 'lvl_b_secret' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/publish-switch',
      body: { published_price_level_id: 'lvl_a_cbd' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/publish-switch',
      body: { id: 'pub_a_cbd', published_price_level_id: lvlWestId },
    }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/consumer-prices?branch_id=br_cbd' }),
  ]) {
    assert.ok([403, 404].includes(r.status), `Expected 403/404, got ${r.status}: ${r.text}`);
    assert.ok(!r.text.includes('SECRET-B'));
  }

  assert.equal(snapshotBizB(), snapB0);
  assert.equal(snapshotBranchCbd(), snapCbd0);
  assert.equal(
    JSON.stringify(sqlite.prepare("SELECT * FROM commerce_policy_rules WHERE business_id = 'biz_a' AND branch_id = '*' ORDER BY id").all()),
    snapStar0
  );
});

test('Commerce 04B-5 (2/5): Price levels, SKU/customer prices, commercial profiles & quote-price enforce FKs and branch isolation', async () => {
  const { env, snapshotBizB, snapshotBranchCbd } = setupCommerceFixtures();
  const westHeaders = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_west',
    'x-staff-role': 'manager',
  });
  const snapB0 = snapshotBizB();
  const snapCbd0 = snapshotBranchCbd();

  const lvlRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/price-levels',
    body: { level_code: 'WEST_WS', name: 'West Wholesale', channel: 'WHOLESALE', adjustment_bps: -500 },
  });
  assert.equal(lvlRes.status, 201);
  const lvlId = lvlRes.data.price_level.id as string;

  const spRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/sku-prices',
    body: { price_level_id: lvlId, sku_id: 'sku_a_1', tier_min_qty: 2, unit_price_minor: 23000 },
  });
  assert.equal(spRes.status, 201);

  const cpRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/customer-prices',
    body: { customer_id: 'cust_a_1', sku_id: 'sku_a_1', min_qty: 1, unit_price_minor: 22000 },
  });
  assert.equal(cpRes.status, 201);

  const terrWest = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/territories',
    body: { territory_code: 'WEST_T', name: 'West Territory' },
  });
  assert.equal(terrWest.status, 201);

  const repWest = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/reps',
    body: { rep_code: 'WEST_REP', full_name: 'West Rep', staff_uid: 'stf_west', territory_id: terrWest.data.territory.id },
  });
  assert.equal(repWest.status, 201);

  const profRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/customers/cust_a_1/commercial-profile',
    body: {
      branch_id: 'br_west',
      price_level_id: lvlId,
      territory_id: terrWest.data.territory.id,
      rep_id: repWest.data.rep.id,
      credit_limit_minor: 600000,
    },
  });
  assert.equal(profRes.status, 200);

  const quoteRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/quote-price',
    body: { customer_id: 'cust_a_1', price_level_id: lvlId, lines: [{ sku_id: 'sku_a_1', qty: 2 }] },
  });
  assert.equal(quoteRes.status, 200);
  assert.equal(quoteRes.data.quote.total_minor, 44000);

  for (const r of [
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/price-levels?branch_id=br_west' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/sku-prices?branch_id=br_west' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/customer-prices?branch_id=br_west' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/customers?branch_id=br_west' }),
  ]) {
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes('SECRET-B'));
    assert.ok(!r.text.includes('lvl_a_cbd'));
    assert.ok(!r.text.includes('sp_a_cbd'));
    assert.ok(!r.text.includes('cp_a_cbd'));
  }

  // Cross-tenant & cross-branch denials
  for (const r of [
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/price-levels',
      body: { id: 'lvl_a_cbd', level_code: 'CBD_VIP', name: 'Hijack', channel: 'VIP' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/sku-prices',
      body: { price_level_id: 'lvl_b_secret', sku_id: 'sku_a_1', unit_price_minor: 10000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/sku-prices',
      body: { price_level_id: lvlId, sku_id: 'sku_b_secret', unit_price_minor: 10000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/sku-prices',
      body: { price_level_id: 'lvl_a_cbd', sku_id: 'sku_a_1', unit_price_minor: 10000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/sku-prices',
      body: { id: 'sp_a_cbd', price_level_id: lvlId, sku_id: 'sku_a_1', unit_price_minor: 10000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/customer-prices',
      body: { customer_id: 'cust_b_secret', sku_id: 'sku_a_1', unit_price_minor: 10000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/customer-prices',
      body: { customer_id: 'cust_a_1', sku_id: 'sku_b_secret', unit_price_minor: 10000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/customer-prices',
      body: { id: 'cp_a_cbd', customer_id: 'cust_a_1', sku_id: 'sku_a_1', unit_price_minor: 10000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/customers/cust_b_secret/commercial-profile',
      body: { branch_id: 'br_west', credit_limit_minor: 999999 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/customers/cust_a_1/commercial-profile',
      body: { branch_id: 'br_west', price_level_id: 'lvl_b_secret' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/customers/cust_a_1/commercial-profile',
      body: { branch_id: 'br_west', price_level_id: 'lvl_a_cbd' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/customers/cust_a_1/commercial-profile',
      body: { branch_id: 'br_west', territory_id: 'terr_b_secret' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/customers/cust_a_1/commercial-profile',
      body: { branch_id: 'br_west', rep_id: 'rep_b_secret' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/quote-price',
      body: { customer_id: 'cust_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/quote-price',
      body: { price_level_id: 'lvl_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/quote-price',
      body: { price_level_id: 'lvl_a_cbd', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/quote-price',
      body: { lines: [{ sku_id: 'sku_b_secret', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/quote-price',
      body: { coupon_code: 'CBDCPN', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
  ]) {
    assert.ok([403, 404].includes(r.status), `Expected 403/404, got ${r.status}: ${r.text}`);
    assert.ok(!r.text.includes('SECRET-B'));
  }

  assert.equal(snapshotBizB(), snapB0);
  assert.equal(snapshotBranchCbd(), snapCbd0);
});

test('Commerce 04B-5 (3/5): Promotions & Coupons enforce FK, tenant, and branch ownership', async () => {
  const { env, today, nextMonth, snapshotBizB, snapshotBranchCbd } = setupCommerceFixtures();
  const westHeaders = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_west',
    'x-staff-role': 'manager',
  });
  const snapB0 = snapshotBizB();
  const snapCbd0 = snapshotBranchCbd();

  const postPromo = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/promotions',
    body: {
      promo_code: 'WEST10',
      name: 'West 10% Off Sugar',
      promo_type: 'PCT_BPS',
      scope_type: 'SKU',
      scope_ref: 'sku_a_1',
      discount_bps: 1000,
      start_date: today,
      end_date: nextMonth,
    },
  });
  assert.equal(postPromo.status, 201);
  const westPromoId = postPromo.data.promotion.id as string;

  const toggleOk = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/promotions/toggle',
    body: { id: westPromoId, active: false },
  });
  assert.equal(toggleOk.status, 200);

  const postCpn = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/coupons',
    body: {
      coupon_code: 'WESTCPN',
      name: 'West Coupon',
      discount_type: 'PCT_BPS',
      discount_bps: 500,
      start_date: today,
      end_date: nextMonth,
    },
  });
  assert.equal(postCpn.status, 201);

  const valOk = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/coupons/validate',
    body: { branch_id: 'br_west', coupon_code: 'WESTCPN', order_subtotal_minor: 25000, customer_id: 'cust_a_1' },
  });
  assert.equal(valOk.status, 200);
  assert.equal(valOk.data.valid, true);

  const listPromos = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/promotions?branch_id=br_west' });
  const listCpns = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/coupons?branch_id=br_west' });
  assert.equal(listPromos.status, 200);
  assert.equal(listCpns.status, 200);
  assert.ok(!listPromos.text.includes('SECRET-B') && !listPromos.text.includes('promo_a_cbd'));
  assert.ok(!listCpns.text.includes('SECRET-B') && !listCpns.text.includes('cpn_a_cbd'));

  // Cross-tenant & cross-branch denials
  for (const r of [
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/promotions',
      body: { promo_code: 'W_BAD_SKU', name: 'Bad SKU', promo_type: 'PCT_BPS', scope_type: 'SKU', scope_ref: 'sku_b_secret', discount_bps: 500, start_date: today, end_date: nextMonth },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/promotions',
      body: { promo_code: 'W_BAD_LVL', name: 'Bad Lvl', promo_type: 'PCT_BPS', scope_type: 'PRICE_LEVEL', scope_ref: 'lvl_b_secret', discount_bps: 500, start_date: today, end_date: nextMonth },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/promotions',
      body: { promo_code: 'W_CBD_LVL', name: 'CBD Lvl', promo_type: 'PCT_BPS', scope_type: 'PRICE_LEVEL', scope_ref: 'lvl_a_cbd', discount_bps: 500, start_date: today, end_date: nextMonth },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/promotions',
      body: { promo_code: 'CBD15', name: 'Hijack CBD Promo', promo_type: 'PCT_BPS', scope_type: 'ALL', discount_bps: 900, start_date: today, end_date: nextMonth },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/promotions/toggle',
      body: { id: 'promo_b_secret', active: false },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/promotions/toggle',
      body: { id: 'promo_a_cbd', active: false },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/coupons',
      body: { coupon_code: 'CBDCPN', name: 'Hijack CBD Coupon', discount_type: 'PCT_BPS', discount_bps: 500, start_date: today, end_date: nextMonth },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/coupons/validate',
      body: { branch_id: 'br_west', coupon_code: 'SECRETBCPN', customer_id: 'cust_b_secret', order_subtotal_minor: 25000 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/coupons/validate',
      body: { branch_id: 'br_west', coupon_code: 'CBDCPN', order_subtotal_minor: 25000 },
    }),
  ]) {
    assert.ok([403, 404].includes(r.status), `Expected 403/404, got ${r.status}: ${r.text}`);
    assert.ok(!r.text.includes('SECRET-B'));
  }

  assert.equal(snapshotBizB(), snapB0);
  assert.equal(snapshotBranchCbd(), snapCbd0);
});

test('Commerce 04B-5 (4/5): Orders, Fulfill, Return Reasons, Returns, Reports & Express store parity', async () => {
  const { env, snapshotBizB, snapshotBranchCbd } = setupCommerceFixtures();
  const westHeaders = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_west',
    'x-staff-role': 'manager',
  });
  const bizHeaders = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_biz',
    'x-staff-role': 'manager',
  });
  const snapB0 = snapshotBizB();
  const snapCbd0 = snapshotBranchCbd();

  // Positive control flow on br_west
  const ordRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/orders',
    body: {
      customer_id: 'cust_a_1',
      payment_method: 'cash',
      lines: [
        { sku_id: 'sku_a_1', qty: 2 },
        { sku_id: 'sku_a_2', qty: 1 },
      ],
    },
  });
  assert.equal(ordRes.status, 201);
  const westOrderId = ordRes.data.order.id as string;

  const fulRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: `/api/v2/commerce/orders/${westOrderId}/fulfill`,
    body: { branch_id: 'br_west', mode: 'COUNTER_HANDOVER' },
  });
  assert.equal(fulRes.status, 200);
  assert.equal(fulRes.data.fulfillment_status, 'FULFILLED');

  const getRr = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/return-reasons?branch_id=br_west' });
  assert.equal(getRr.status, 200);
  assert.ok(!getRr.text.includes('SECRET-B'));

  const postRr = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/return-reasons',
    body: { branch_id: 'br_west', reason_code: 'WEST_DAMAGED', label: 'Damaged at West' },
  });
  assert.equal(postRr.status, 201);

  const retRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/returns',
    body: {
      reason_code: 'DEFECTIVE',
      original_order_id: westOrderId,
      customer_id: 'cust_a_1',
      return_lines: [{ sku_id: 'sku_a_2', qty: 1 }],
    },
  });
  assert.equal(retRes.status, 201);

  const listOrders = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/orders?branch_id=br_west' });
  const listReturns = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/returns?branch_id=br_west' });
  const repGm = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/reports/gross-margin?branch_id=br_west' });
  const repCat = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/reports/category-profitability?branch_id=br_west' });
  const repBasket = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/reports/basket-analysis?branch_id=br_west' });

  for (const r of [listOrders, listReturns, repGm, repCat, repBasket]) {
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes('SECRET-B'));
    assert.ok(!r.text.includes('ord_a_cbd') && !r.text.includes('CBD-Line') && !r.text.includes('ret_a_cbd'));
  }

  // Cross-tenant & cross-branch denials
  for (const r of [
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { customer_id: 'cust_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { price_level_id: 'lvl_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { rep_id: 'rep_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { territory_id: 'terr_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { lines: [{ sku_id: 'sku_b_secret', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { gift_card_id: 'gc_b_secret', gift_card_applied_minor: 1000, lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { layaway_id: 'lay_b_secret', layaway_applied_minor: 1000, lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { layaway_id: 'lay_a_cbd', layaway_applied_minor: 1000, lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { price_level_id: 'lvl_a_cbd', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders',
      body: { coupon_code: 'CBDCPN', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders/ord_b_secret/fulfill',
      body: { branch_id: 'br_west', mode: 'COUNTER_HANDOVER' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: bizHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders/ord_b_secret/fulfill',
      body: { mode: 'COUNTER_HANDOVER' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/orders/ord_a_cbd/fulfill',
      body: { branch_id: 'br_west', mode: 'COUNTER_HANDOVER' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/returns',
      body: { reason_code: 'DEFECTIVE', original_order_id: 'ord_b_secret', return_lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/returns',
      body: { reason_code: 'DEFECTIVE', original_order_id: 'ord_a_cbd', return_lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/returns',
      body: { reason_code: 'DEFECTIVE', customer_id: 'cust_b_secret', return_lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/returns',
      body: { reason_code: 'DEFECTIVE', return_lines: [{ sku_id: 'sku_b_secret', qty: 1 }] },
    }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/orders?branch_id=br_cbd' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/returns?branch_id=br_cbd' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/reports/gross-margin?branch_id=br_cbd' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/reports/category-profitability?branch_id=br_cbd' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/reports/basket-analysis?branch_id=__consolidated__' }),
  ]) {
    assert.ok([400, 403, 404].includes(r.status), `Expected 400/403/404, got ${r.status}: ${r.text}`);
    assert.ok(!r.text.includes('SECRET-B'));
  }

  // Express store 404 parity checks for non-owned promo/order IDs
  const mem = new Map<string, string>();
  const kv: KvClient = {
    isRemote: false,
    async get(k) { return mem.get(k) ?? null; },
    async getMany(ks) { return ks.map((k) => mem.get(k) ?? null); },
    async set(k, v) { mem.set(k, v); },
    async saveIfUnchanged(k, _fp, v) { mem.set(k, v); },
    async countFailure() { return 1; },
    async secondsLeft() { return 0; },
    async delete(k) { mem.delete(k); },
    async setEx(k, v) { mem.set(k, v); },
    async bump() { return 1; },
  };
  const tog404 = await handleNodeCommerceRoute({
    kv,
    businessId: 'biz_a',
    skus: [],
    method: 'POST',
    path: '/api/v2/commerce/promotions/toggle',
    query: {},
    body: { id: 'promo_b_secret', active: false },
  });
  const ful404 = await handleNodeCommerceRoute({
    kv,
    businessId: 'biz_a',
    skus: [],
    method: 'POST',
    path: '/api/v2/commerce/orders/ord_b_secret/fulfill',
    query: {},
    body: { mode: 'COUNTER_HANDOVER' },
  });
  assert.equal(tog404.status, 404);
  assert.equal(ful404.status, 404);

  assert.equal(snapshotBizB(), snapB0);
  assert.equal(snapshotBranchCbd(), snapCbd0);
});

test('Commerce 04B-5 (5/5): Territories, Reps, Commissions & Van Routes/Loads enforce tenant, FK & branch isolation', async () => {
  const { env, snapshotBizB, snapshotBranchCbd } = setupCommerceFixtures();
  const westHeaders = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_west',
    'x-staff-role': 'manager',
  });
  const bizHeaders = await signStaffHeaders(env, {
    Authorization: 'Bearer tok_a',
    'x-staff-id': 'stf_biz',
    'x-staff-role': 'manager',
  });
  const snapB0 = snapshotBizB();
  const snapCbd0 = snapshotBranchCbd();

  // Positive flow on br_west
  const tRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/territories',
    body: { territory_code: 'WEST_Z1', name: 'West Zone 1' },
  });
  assert.equal(tRes.status, 201);
  const terrId = tRes.data.territory.id as string;

  const rRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/reps',
    body: { rep_code: 'WEST_R1', full_name: 'West Rep One', staff_uid: 'stf_west', territory_id: terrId },
  });
  assert.equal(rRes.status, 201);
  const repId = rRes.data.rep.id as string;

  const crRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/commission-rules',
    body: { rule_name: 'West 5%', rep_id: repId, territory_id: terrId, rate_bps: 500, basis: 'NET_SALES' },
  });
  assert.equal(crRes.status, 201);

  const vrRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/van-routes',
    body: { route_code: 'WRT_1', name: 'West Van Route', territory_id: terrId, rep_id: repId },
  });
  assert.equal(vrRes.status, 201);
  const routeId = vrRes.data.route.id as string;

  const vlRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: '/api/v2/commerce/van-loads',
    body: { route_id: routeId, rep_id: repId, lines: [{ sku_id: 'sku_a_1', qty: 5 }] },
  });
  assert.equal(vlRes.status, 201);
  const loadId = vlRes.data.load.id as string;

  const vsRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: `/api/v2/commerce/van-loads/${loadId}/sell`,
    body: { branch_id: 'br_west', customer_id: 'cust_a_1', payment_method: 'cash', lines: [{ sku_id: 'sku_a_1', qty: 2 }] },
  });
  assert.equal(vsRes.status, 201);
  const commId = vsRes.data.sale.commission_id as string;
  assert.ok(commId);

  const listComm = await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/commissions?branch_id=br_west' });
  assert.equal(listComm.status, 200);
  assert.ok(!listComm.text.includes('SECRET-B') && !listComm.text.includes('comm_a_cbd'));

  const payComm = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: `/api/v2/commerce/commissions/${commId}/pay`,
    body: { payment_method: 'cash' },
  });
  assert.equal(payComm.status, 200);

  const vRetRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: `/api/v2/commerce/van-loads/${loadId}/return`,
    body: { branch_id: 'br_west', lines: [{ sku_id: 'sku_a_1', returned_qty: 2 }] },
  });
  assert.equal(vRetRes.status, 200);

  const vRecRes = await reqJson(env, {
    token: 'tok_a',
    staffHeaders: westHeaders,
    method: 'POST',
    path: `/api/v2/commerce/van-loads/${loadId}/reconcile`,
    body: { branch_id: 'br_west' },
  });
  assert.equal(vRecRes.status, 200);

  for (const r of [
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/territories?branch_id=br_west' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/reps?branch_id=br_west' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/commission-rules?branch_id=br_west' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/van-routes?branch_id=br_west' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/van-loads?branch_id=br_west' }),
  ]) {
    assert.equal(r.status, 200);
    assert.ok(!r.text.includes('SECRET-B'));
    assert.ok(
      !r.text.includes('terr_a_cbd') &&
        !r.text.includes('rep_a_cbd') &&
        !r.text.includes('crule_a_cbd') &&
        !r.text.includes('vroute_a_cbd') &&
        !r.text.includes('vload_a_cbd')
    );
  }

  // Cross-tenant & cross-branch denials across all 15 van/rep/commission endpoints
  for (const r of [
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/territories',
      body: { territory_code: 'CBD_T', name: 'Hijack CBD Terr' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/reps',
      body: { rep_code: 'R_B_STAFF', full_name: 'Spoof Staff', staff_uid: 'stf_b' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/reps',
      body: { rep_code: 'R_B_TERR', full_name: 'Spoof Terr', territory_id: 'terr_b_secret' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/reps',
      body: { rep_code: 'CBD_REP', full_name: 'Hijack CBD Rep' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/commission-rules',
      body: { rule_name: 'Spoof Rep Rule', rep_id: 'rep_b_secret', rate_bps: 500 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/commission-rules',
      body: { rule_name: 'CBD Rule Hijack', id: 'crule_a_cbd', rate_bps: 900 },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/commissions/comm_b_secret/pay',
      body: { payment_method: 'cash' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: bizHeaders,
      method: 'POST',
      path: '/api/v2/commerce/commissions/comm_b_secret/pay',
      body: { payment_method: 'cash' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/commissions/comm_a_cbd/pay',
      body: { payment_method: 'cash' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-routes',
      body: { route_code: 'VR_B_REP', name: 'Spoof Van', rep_id: 'rep_b_secret' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-routes',
      body: { route_code: 'CBD_RT', name: 'Hijack CBD Route' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads',
      body: { route_id: 'vroute_b_secret', rep_id: repId, lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads',
      body: { route_id: 'vroute_a_cbd', rep_id: repId, lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads',
      body: { route_id: routeId, rep_id: 'rep_b_secret', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads/vload_b_secret/sell',
      body: { branch_id: 'br_west', lines: [{ sku_id: 'sku_b_secret', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads/vload_a_cbd/sell',
      body: { branch_id: 'br_west', lines: [{ sku_id: 'sku_a_1', qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads/vload_b_secret/return',
      body: { branch_id: 'br_west', lines: [{ sku_id: 'sku_b_secret', returned_qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads/vload_a_cbd/return',
      body: { branch_id: 'br_west', lines: [{ sku_id: 'sku_a_1', returned_qty: 1 }] },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads/vload_b_secret/reconcile',
      body: { branch_id: 'br_west' },
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: bizHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads/vload_b_secret/reconcile',
      body: {},
    }),
    await reqJson(env, {
      token: 'tok_a',
      staffHeaders: westHeaders,
      method: 'POST',
      path: '/api/v2/commerce/van-loads/vload_a_cbd/reconcile',
      body: { branch_id: 'br_west' },
    }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/van-loads?branch_id=br_cbd' }),
    await reqJson(env, { token: 'tok_a', staffHeaders: westHeaders, path: '/api/v2/commerce/commissions?branch_id=br_cbd' }),
  ]) {
    assert.ok([403, 404].includes(r.status), `Expected 403/404, got ${r.status}: ${r.text}`);
    assert.ok(!r.text.includes('SECRET-B'));
  }

  assert.equal(snapshotBizB(), snapB0);
  assert.equal(snapshotBranchCbd(), snapCbd0);
});
