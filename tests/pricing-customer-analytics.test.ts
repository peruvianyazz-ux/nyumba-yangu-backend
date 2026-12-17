import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { handleAnalyticsWorkerMessage } from '../src/analytics/worker.ts';
import {
  computePricingCustomerAnalyticsSuite,
  resolvePricingAnalyticsPolicyBundle,
} from '../src/shared/pricingCustomerAnalytics/engine.ts';
import type { PricingCustomerDatasetInput } from '../src/shared/pricingCustomerAnalytics/types.ts';
import { computePlatformSaaSMetrics } from '../src/shared/platformSaaSMetrics.ts';
import { buildAdminSaasErpSummary } from '../src/shared/marketplaceErpCore.ts';
import { defaultPricingConfig } from '../src/shared/syncCore.ts';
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

function seedTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Store`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'retail_shop',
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
       VALUES (?, ?, ?, ?, 'retail_shop', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, county, town, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', ?, 'Nairobi', 'Westlands', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, shopName, nowIso, nowIso);
}

async function apiReq(
  env: Parameters<typeof workerApp.fetch>[1],
  method: string,
  urlPath: string,
  headersIn: Record<string, string>,
  body?: unknown
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...headersIn,
  };
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
    if (!headers['Idempotency-Key']) {
      headers['Idempotency-Key'] = `idem_${crypto.randomUUID()}`;
    }
  }
  await signStaffHeaders(env, headers);
  const req = new Request(`https://app.local${urlPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

test('Pricing & Customer Analytics engine computes elasticity, margin price suggestions, promo lift, bundles, CLV, and ABC-XYZ with confidence & evidence', () => {
  const policy = resolvePricingAnalyticsPolicyBundle([], {
    branchId: 'main',
    asOfDate: '2026-04-30',
  });
  assert.equal(policy.has_unverified_rules, true);

  // Synthetic dataset:
  // sku_elastic: elastic demand (eps ~ -2.0) with 4 distinct prices & 10 observations
  // sku_inelastic: inelastic demand (eps ~ -0.3) with 4 distinct prices & 8 observations
  // sku_loss: selling below cost floor with single price (insufficient variation)
  const pricePoints: PricingCustomerDatasetInput['daily_price_points'] = [];
  const elasticPrices = [10000, 9000, 8000, 11000]; // KES 100, 90, 80, 110
  for (let i = 0; i < 10; i += 1) {
    const p = elasticPrices[i % elasticPrices.length];
    const q = Math.round(30 * Math.pow(p / 10000, -2.6));
    const day = `2026-04-${String(i + 1).padStart(2, '0')}`;
    const isPromo = p < 10000;
    pricePoints.push({
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: day,
      sku_id: 'sku_elastic',
      sku_name: 'Premium Roast Coffee',
      category: 'Beverages',
      unit_price_minor: p,
      qty_sold: q,
      revenue_minor: p * q,
      cogs_minor: 5000 * q,
      discount_minor: isPromo ? (10000 - p) * q : 0,
      promo_qty: isPromo ? q : 0,
      regular_qty: isPromo ? 0 : q,
      tx_count: 4,
    });
  }

  const inelasticPrices = [20000, 22000, 24000, 18000];
  for (let i = 0; i < 8; i += 1) {
    const p = inelasticPrices[i % inelasticPrices.length];
    const q = Math.round(12 * Math.pow(p / 20000, -0.25));
    const day = `2026-04-${String(i + 1).padStart(2, '0')}`;
    pricePoints.push({
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: day,
      sku_id: 'sku_inelastic',
      sku_name: 'Printer Thermal Rolls 50pk',
      category: 'Stationery',
      unit_price_minor: p,
      qty_sold: q,
      revenue_minor: p * q,
      cogs_minor: 11000 * q,
      discount_minor: 0,
      promo_qty: 0,
      regular_qty: q,
      tx_count: 3,
    });
  }

  // Constant price SKU -> must report INSUFFICIENT_VARIATION
  for (let i = 0; i < 5; i += 1) {
    pricePoints.push({
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: `2026-04-${String(i + 1).padStart(2, '0')}`,
      sku_id: 'sku_loss',
      sku_name: 'Bottled Water 500ml',
      category: 'Beverages',
      unit_price_minor: 4500,
      qty_sold: 10,
      revenue_minor: 45000,
      cogs_minor: 50000,
      discount_minor: 0,
      promo_qty: 0,
      regular_qty: 10,
      tx_count: 2,
    });
  }

  const dailySummary: PricingCustomerDatasetInput['daily_sku_summary'] = [];
  for (let w = 0; w < 4; w += 1) {
    const d = `2026-04-${String(1 + w * 7).padStart(2, '0')}`;
    dailySummary.push(
      {
        business_id: 'biz_1',
        branch_id: 'main',
        business_date: d,
        sku_id: 'sku_elastic',
        sku_name: 'Premium Roast Coffee',
        category: 'Beverages',
        qty_sold: 50,
        qty_returned: 0,
        qty_restocked: 0,
        qty_adjusted: 0,
        revenue_minor: 500000,
        cogs_minor: 250000,
        discount_minor: 0,
        tax_minor: 0,
        gross_profit_minor: 250000,
        tx_count: 10,
        updated_at: '2026-04-30T00:00:00Z',
      },
      {
        business_id: 'biz_1',
        branch_id: 'main',
        business_date: d,
        sku_id: 'sku_inelastic',
        sku_name: 'Printer Thermal Rolls 50pk',
        category: 'Stationery',
        qty_sold: 12,
        qty_returned: 0,
        qty_restocked: 0,
        qty_adjusted: 0,
        revenue_minor: 240000,
        cogs_minor: 132000,
        discount_minor: 0,
        tax_minor: 0,
        gross_profit_minor: 108000,
        tx_count: 5,
        updated_at: '2026-04-30T00:00:00Z',
      }
    );
  }
  // Sporadic Z item (only sold once in 4-week window)
  dailySummary.push({
    business_id: 'biz_1',
    branch_id: 'main',
    business_date: '2026-04-02',
    sku_id: 'sku_loss',
    sku_name: 'Bottled Water 500ml',
    category: 'Beverages',
    qty_sold: 10,
    qty_returned: 0,
    qty_restocked: 0,
    qty_adjusted: 0,
    revenue_minor: 45000,
    cogs_minor: 50000,
    discount_minor: 0,
    tax_minor: 0,
    gross_profit_minor: -5000,
    tx_count: 2,
    updated_at: '2026-04-30T00:00:00Z',
  });

  const input: PricingCustomerDatasetInput = {
    business_id: 'biz_1',
    branch_id: 'main',
    as_of_date: '2026-04-30',
    window_start: '2026-04-01',
    window_end: '2026-04-30',
    policy,
    skus: [
      {
        sku_id: 'sku_elastic',
        sku_name: 'Premium Roast Coffee',
        category: 'Beverages',
        branch_id: 'main',
        cost_price_minor: 5000,
        sell_price_minor: 10000,
        promo_price_minor: 8500,
        promo_label: 'Coffee Promo',
      },
      {
        sku_id: 'sku_inelastic',
        sku_name: 'Printer Thermal Rolls 50pk',
        category: 'Stationery',
        branch_id: 'main',
        cost_price_minor: 11000,
        sell_price_minor: 20000,
        promo_price_minor: null,
        promo_label: null,
      },
      {
        sku_id: 'sku_loss',
        sku_name: 'Bottled Water 500ml',
        category: 'Beverages',
        branch_id: 'main',
        cost_price_minor: 5000,
        sell_price_minor: 4500,
        promo_price_minor: null,
        promo_label: null,
      },
    ],
    daily_sku_summary: dailySummary,
    daily_price_points: pricePoints,
    basket_pairs: [
      {
        business_id: 'biz_1',
        branch_id: 'main',
        sku_a_id: 'sku_elastic',
        sku_a_name: 'Premium Roast Coffee',
        sku_b_id: 'sku_loss',
        sku_b_name: 'Bottled Water 500ml',
        co_tx_count: 18,
        combined_revenue_minor: 261000,
        combined_cogs_minor: 180000,
        combined_margin_minor: 81000,
        last_seen_date: '2026-04-29',
      },
    ],
    basket_sku_counts: [
      {
        business_id: 'biz_1',
        branch_id: 'main',
        sku_id: 'sku_elastic',
        sku_name: 'Premium Roast Coffee',
        basket_tx_count: 30,
      },
      {
        business_id: 'biz_1',
        branch_id: 'main',
        sku_id: 'sku_loss',
        sku_name: 'Bottled Water 500ml',
        basket_tx_count: 25,
      },
    ],
    basket_totals: [
      {
        business_id: 'biz_1',
        branch_id: 'main',
        total_baskets: 120,
        multi_item_baskets: 40,
      },
    ],
    promotions: [
      {
        id: 'promo_coffee',
        promo_code: 'COFFEE15',
        name: 'Coffee Flash',
        promo_type: 'PCT_BPS',
        scope_type: 'SKU',
        scope_ref: 'sku_elastic',
        discount_bps: 1500,
        discount_minor: 0,
        start_date: '2026-04-01',
        end_date: '2026-04-30',
        active: 1,
      },
    ],
    customer_snapshots: [
      {
        business_id: 'biz_1',
        customer_key: 'id:c_champ',
        customer_id: 'c_champ',
        customer_name: 'Amina Wanjiku',
        customer_phone: '+254711000111',
        branch_id: 'main',
        order_count: 8,
        rebook_count: 7,
        lifetime_revenue_minor: 960000,
        lifetime_cogs_minor: 520000,
        lifetime_margin_minor: 440000,
        discount_received_minor: 0,
        first_purchase_date: '2026-01-10',
        last_purchase_date: '2026-04-28',
        avg_days_between_orders: 14,
        active_contract_mrr_minor: 0,
        loyalty_points: 120,
      },
      {
        business_id: 'biz_1',
        customer_key: 'id:c_risk',
        customer_id: 'c_risk',
        customer_name: 'Brian Ochieng',
        customer_phone: '+254722000222',
        branch_id: 'main',
        order_count: 3,
        rebook_count: 2,
        lifetime_revenue_minor: 240000,
        lifetime_cogs_minor: 160000,
        lifetime_margin_minor: 80000,
        discount_received_minor: 10000,
        first_purchase_date: '2025-11-01',
        last_purchase_date: '2026-01-15',
        avg_days_between_orders: 20,
        active_contract_mrr_minor: 0,
        loyalty_points: 20,
      },
    ],
  };

  // Run via Web Worker message handler to verify worker routing as well
  const workerRes = handleAnalyticsWorkerMessage({
    id: 'req_pc_1',
    type: 'RUN_PRICING_CUSTOMER_ANALYTICS',
    payload: input,
  });
  assert.equal(workerRes.ok, true);
  assert.equal(workerRes.type, 'RUN_PRICING_CUSTOMER_ANALYTICS');
  const suite = computePricingCustomerAnalyticsSuite(input);

  // Elasticity checks
  const el = suite.elasticity_estimates.find((e) => e.sku_id === 'sku_elastic');
  const inel = suite.elasticity_estimates.find((e) => e.sku_id === 'sku_inelastic');
  const loss = suite.elasticity_estimates.find((e) => e.sku_id === 'sku_loss');
  assert.ok(el && el.elasticity !== null && el.elasticity < -1.2);
  assert.equal(el.regime, 'ELASTIC');
  assert.ok(inel && inel.elasticity !== null && inel.elasticity > -0.85 && inel.elasticity < 0);
  assert.equal(inel.regime, 'INELASTIC');
  assert.ok(loss && loss.elasticity === null && loss.regime === 'INSUFFICIENT_VARIATION');
  assert.equal(loss.confidence_level, 'LOW');

  // Price suggestions checks
  const sugLoss = suite.price_suggestions.find((s) => s.sku_id === 'sku_loss');
  const sugEl = suite.price_suggestions.find((s) => s.sku_id === 'sku_elastic');
  const sugInel = suite.price_suggestions.find((s) => s.sku_id === 'sku_inelastic');
  assert.ok(sugLoss && sugLoss.reason_code === 'BELOW_COST_FLOOR');
  assert.ok(sugLoss.suggested_price_minor > sugLoss.unit_cost_minor);
  assert.equal(sugLoss.requires_human_approval, true);
  assert.ok(sugEl && sugEl.reason_code === 'ELASTIC_VOLUME_EXPANSION');
  assert.ok(sugEl.suggested_price_minor < sugEl.current_price_minor);
  assert.ok(sugInel && sugInel.reason_code === 'INELASTIC_MARGIN_CAPTURE');
  assert.ok(sugInel.suggested_price_minor > sugInel.current_price_minor);

  // Promo effectiveness checks
  assert.ok(suite.promo_effectiveness.length >= 1);
  const promoCoffee = suite.promo_effectiveness.find((p) => p.sku_id === 'sku_elastic');
  assert.ok(promoCoffee && promoCoffee.volume_lift_bps > 0);
  assert.ok(promoCoffee.data_used.metrics_summary.length > 10);

  // Basket bundle discovery checks
  assert.equal(suite.bundle_suggestions.length, 1);
  const bnd = suite.bundle_suggestions[0];
  assert.ok(bnd.lift_x100 > 200);
  assert.ok(bnd.suggested_bundle_price_minor < bnd.regular_total_minor);
  assert.ok(bnd.estimated_margin_minor > 0);
  assert.equal(bnd.requires_human_approval, true);

  // Customer segmentation, CLV, churn & rebooking checks
  const champ = suite.customer_profiles.find((c) => c.customer_id === 'c_champ');
  const risk = suite.customer_profiles.find((c) => c.customer_id === 'c_risk');
  assert.ok(champ && champ.segment === 'CHAMPIONS');
  assert.ok(champ.predicted_clv_minor > champ.historical_margin_minor);
  assert.ok(champ.rebooking_probability_bps > 6000);
  assert.ok(risk && (risk.segment === 'HIBERNATING' || risk.segment === 'AT_RISK'));
  assert.ok(risk.churn_probability_bps > champ.churn_probability_bps);

  // ABC-XYZ matrix checks
  const ax = suite.abc_xyz_matrix.find((r) => r.sku_id === 'sku_elastic');
  const cz = suite.abc_xyz_matrix.find((r) => r.sku_id === 'sku_loss');
  assert.ok(ax && ax.abc_class === 'A' && ax.xyz_class === 'X');
  assert.ok(cz && cz.xyz_class === 'Z');
});

test('Worker pricing-analytics endpoints enforce tenancy, idempotent refresh, and strict human-only suggestion decisions', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedTenant(sqlite, { uid: 'biz_alpha', username: 'alpha', token: 'tok_alpha' });
  seedTenant(sqlite, { uid: 'biz_beta', username: 'beta', token: 'tok_beta' });
  seedTestStaff(sqlite, { businessId: 'biz_alpha', staffId: 'stf_pa_cashier', role: 'cashier' });

  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  // Seed 2 SKUs and 3 multi-item sales for biz_alpha
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, branch_id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, updated_at
      ) VALUES (?, ?, 'main', ?, ?, 'Groceries', 'pcs', ?, ?, ?)`
    )
    .run('biz_alpha', 'sku_tea', 'TEA1', 'Kenyan Gold Tea', 15000, 22000, nowIso);
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, branch_id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, updated_at
      ) VALUES (?, ?, 'main', ?, ?, 'Groceries', 'pcs', ?, ?, ?)`
    )
    .run('biz_alpha', 'sku_milk', 'MLK1', 'Fresh Dairy Milk', 5000, 6500, nowIso);

  for (let i = 1; i <= 3; i += 1) {
    const saleId = `sale_alpha_${i}`;
    sqlite
      .prepare(
        `INSERT INTO vendor_sales (
          business_id, id, branch_id, sale_date, created_at, rcpt_ty_cd,
          total_minor, profit_minor, customer_name, customer_phone, updated_at
        ) VALUES ('biz_alpha', ?, 'main', ?, ?, 'S', 28500, 8500, 'Mary Njoki', '+254712345678', ?)`
      )
      .run(saleId, today, nowIso, nowIso);

    sqlite
      .prepare(
        `INSERT INTO vendor_sale_lines (
          business_id, id, sale_id, branch_id, sku_id, sku_name, qty,
          unit_price_minor, catalog_unit_price_minor, discount_amount_minor,
          cost_price_minor, total_minor, profit_minor, updated_at
        ) VALUES ('biz_alpha', ?, ?, 'main', 'sku_tea', 'Kenyan Gold Tea', 1, 22000, 22000, 0, 15000, 22000, 7000, ?)`
      )
      .run(`line_t_${i}`, saleId, nowIso);

    sqlite
      .prepare(
        `INSERT INTO vendor_sale_lines (
          business_id, id, sale_id, branch_id, sku_id, sku_name, qty,
          unit_price_minor, catalog_unit_price_minor, discount_amount_minor,
          cost_price_minor, total_minor, profit_minor, updated_at
        ) VALUES ('biz_alpha', ?, ?, 'main', 'sku_milk', 'Fresh Dairy Milk', 1, 6500, 6500, 0, 5000, 6500, 1500, ?)`
      )
      .run(`line_m_${i}`, saleId, nowIso);
  }

  const alphaAuth = { Authorization: 'Bearer tok_alpha' };
  const betaAuth = { Authorization: 'Bearer tok_beta' };

  // 1. Seeded rules start as NEEDS_VERIFICATION
  const rulesRes = await apiReq(env, 'GET', '/api/v2/pricing-analytics/rules', alphaAuth);
  assert.equal(rulesRes.status, 200);
  const rulesList = rulesRes.data.rules as Array<{ verification_status: string }>;
  assert.equal(rulesList.length, 12);
  assert.ok(rulesList.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Refresh rollups once -> processes 3 sales, builds basket pairs & customer snapshot
  const ref1 = await apiReq(env, 'POST', '/api/v2/pricing-analytics/refresh', alphaAuth, {});
  assert.equal(ref1.status, 200);
  assert.equal(ref1.data.pos_sales_processed, 3);
  assert.equal(ref1.data.basket_pairs_updated, 1);
  assert.equal(ref1.data.customers_updated, 1);

  // Refresh again with a new idempotency key -> 0 duplicate sales re-processed
  const ref2 = await apiReq(env, 'POST', '/api/v2/pricing-analytics/refresh', alphaAuth, {});
  assert.equal(ref2.status, 200);
  assert.equal(ref2.data.pos_sales_processed, 0);

  // 3. Cross-tenant isolation check
  const crossRes = await apiReq(
    env,
    'GET',
    '/api/v2/pricing-analytics/inputs?business_id=biz_alpha',
    betaAuth
  );
  assert.equal(crossRes.status, 403);

  // 4. Inputs do NOT mutate SKU price automatically
  const inputsRes = await apiReq(env, 'GET', '/api/v2/pricing-analytics/inputs', alphaAuth);
  assert.equal(inputsRes.status, 200);
  const skuBefore = sqlite
    .prepare("SELECT sell_price_minor FROM vendor_skus WHERE business_id = 'biz_alpha' AND id = 'sku_tea'")
    .get() as { sell_price_minor: number };
  assert.equal(skuBefore.sell_price_minor, 22000);

  // 5. Cashier/Auditor blocked from applying suggestions
  const blockedRes = await apiReq(
    env,
    'POST',
    '/api/v2/pricing-analytics/decisions',
    { ...alphaAuth, 'x-staff-id': 'stf_pa_cashier' },
    {
      suggestion_type: 'PRICE_CHANGE',
      target_id: 'sku_tea',
      target_label: 'Kenyan Gold Tea',
      action_taken: 'APPLIED',
      previous_value: { sell_price_minor: 22000 },
      applied_value: { sell_price_minor: 23500 },
      data_used: {
        sample_size: 3,
        observation_days: 30,
        window_start: today,
        window_end: today,
        metrics_summary: '3 observations',
        sources: ['vendor_skus'],
      },
      confidence_level: 'MEDIUM',
    }
  );
  assert.equal(blockedRes.status, 403);

  // 6. Authorized owner applies PRICE_CHANGE with Idempotency-Key -> updates SKU price & audit log
  const priceDecisionIdem = 'idem_price_apply_1';
  const decBody = {
    suggestion_type: 'PRICE_CHANGE',
    target_id: 'sku_tea',
    target_label: 'Kenyan Gold Tea',
    action_taken: 'APPLIED',
    previous_value: { sell_price_minor: 22000 },
    applied_value: { sell_price_minor: 23500 },
    data_used: {
      sample_size: 3,
      observation_days: 30,
      window_start: today,
      window_end: today,
      metrics_summary: 'Current KES 220.00, Cost KES 150.00',
      sources: ['vendor_skus', 'daily_sku_price_points'],
    },
    confidence_level: 'HIGH',
    note: 'Owner approved margin update',
  };
  const applyRes = await apiReq(
    env,
    'POST',
    '/api/v2/pricing-analytics/decisions',
    { ...alphaAuth, 'Idempotency-Key': priceDecisionIdem },
    decBody
  );
  assert.equal(applyRes.status, 200);
  const skuAfter = sqlite
    .prepare("SELECT sell_price_minor FROM vendor_skus WHERE business_id = 'biz_alpha' AND id = 'sku_tea'")
    .get() as { sell_price_minor: number };
  assert.equal(skuAfter.sell_price_minor, 23500);

  // Replay returns cached result without duplicating decision row
  const replayRes = await apiReq(
    env,
    'POST',
    '/api/v2/pricing-analytics/decisions',
    { ...alphaAuth, 'Idempotency-Key': priceDecisionIdem },
    decBody
  );
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.data.replayed, true);

  // 7. Authorized owner creates human-approved Bundle
  const bundleRes = await apiReq(
    env,
    'POST',
    '/api/v2/pricing-analytics/decisions',
    alphaAuth,
    {
      suggestion_type: 'BUNDLE_CREATE',
      target_id: 'sku_tea+sku_milk',
      target_label: 'Kenyan Gold Tea + Fresh Dairy Milk',
      action_taken: 'APPLIED',
      previous_value: { regular_total_minor: 28500 },
      applied_value: {
        sku_ids: ['sku_tea', 'sku_milk'],
        sku_names: ['Kenyan Gold Tea', 'Fresh Dairy Milk'],
        bundle_name: 'Morning Chai Bundle',
        regular_total_minor: 28500,
        bundle_price_minor: 27000,
        discount_bps: 526,
        estimated_margin_minor: 7000,
      },
      data_used: {
        sample_size: 3,
        observation_days: 30,
        window_start: today,
        window_end: today,
        metrics_summary: '3 co-baskets, lift 1.50x',
        sources: ['sku_basket_pairs'],
      },
      confidence_level: 'HIGH',
    }
  );
  assert.equal(bundleRes.status, 200);
  const bundlesCheck = await apiReq(env, 'GET', '/api/v2/pricing-analytics/bundles', alphaAuth);
  assert.equal(bundlesCheck.status, 200);
  assert.equal((bundlesCheck.data.bundles as unknown[]).length, 1);

  // Branch B must see only its own pricing analytics resources and must not
  // trigger the consolidated refresh pipeline.
  sqlite.prepare(
    `INSERT INTO branches (
       business_id, id, legal_entity_id, code, name, county, town,
       is_default, active, created_at, updated_at
     ) VALUES ('biz_alpha', 'branch_b', 'ent_biz_alpha', 'BR-B', 'Branch B',
               'Nairobi', 'Westlands', 0, 1, ?, ?)`
  ).run(nowIso, nowIso);
  const userRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?')
    .get('biz_alpha') as { vendor_profile: string };
  const vendorProfile = JSON.parse(userRow.vendor_profile) as Record<string, unknown>;
  vendorProfile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?')
    .run(JSON.stringify(vendorProfile), 'biz_alpha');

  sqlite.prepare(
    `INSERT INTO role_assignments (
       id, business_id, subject_uid, subject_type, staff_id, role_id,
       scope_type, scope_id, active, created_by, created_at, updated_at
     ) VALUES ('ra_pa_branch_owner', 'biz_alpha', 'biz_alpha', 'user', NULL,
               'owner', 'branch', 'branch_b', 1, 'biz_alpha', ?, ?)`
  ).run(nowIso, nowIso);

  for (const [id, code, name] of [
    ['sku_branch_b1', 'BB1', 'Branch B Item One'],
    ['sku_branch_b2', 'BB2', 'Branch B Item Two'],
  ]) {
    sqlite.prepare(
      `INSERT INTO vendor_skus (
         business_id, id, branch_id, sku_code, name, category, unit,
         cost_price_minor, sell_price_minor, updated_at
       ) VALUES ('biz_alpha', ?, 'branch_b', ?, ?, 'Groceries', 'pcs', 1000, 1500, ?)`
    ).run(id, code, name, nowIso);
  }

  sqlite.prepare(
    `INSERT INTO pricing_analytics_rules (
       id, business_id, branch_id, rule_key, value_int, unit, effective_from,
       verification_status, active, created_by, created_at, updated_at
     ) VALUES ('par_main_branch_test', 'biz_alpha', 'main',
               'TARGET_MIN_GROSS_MARGIN_BPS', 7100, 'bps', '2025-01-01',
               'VERIFIED', 1, 'biz_alpha', ?, ?)`
  ).run(nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO pricing_analytics_rules (
       id, business_id, branch_id, rule_key, value_int, unit, effective_from,
       verification_status, active, created_by, created_at, updated_at
     ) VALUES ('par_branch_b_test', 'biz_alpha', 'branch_b',
               'TARGET_MIN_GROSS_MARGIN_BPS', 6500, 'bps', '2025-01-01',
               'VERIFIED', 1, 'biz_alpha', ?, ?)`
  ).run(nowIso, nowIso);

  sqlite.prepare(
    `INSERT INTO sku_bundles (
       id, business_id, branch_id, bundle_code, bundle_name, sku_ids_json,
       sku_names_json, regular_total_minor, bundle_price_minor, discount_bps,
       estimated_margin_minor, active, created_by, created_at, updated_at
     ) VALUES ('bnd_branch_b_test', 'biz_alpha', 'branch_b', 'BR-B-BND',
               'Branch B Bundle', '["sku_branch_b1","sku_branch_b2"]',
               '["Branch B Item One","Branch B Item Two"]', 3000, 2700, 1000,
               800, 1, 'biz_alpha', ?, ?)`
  ).run(nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO pricing_suggestion_decisions (
       id, business_id, branch_id, suggestion_type, target_id, target_label,
       action_taken, previous_value_json, applied_value_json, data_used_json,
       confidence_level, applied_by_uid, idempotency_key, created_at
     ) VALUES ('pdec_branch_b_test', 'biz_alpha', 'branch_b', 'CUSTOMER_ACTION',
               'cust_branch_b', 'Branch B Customer', 'DISMISSED', '{}', '{}',
               '{"metrics_summary":"branch B evidence"}', 'MEDIUM', 'biz_alpha',
               'idem_branch_b_decision', ?)`
  ).run(nowIso);

  sqlite.prepare(
    `INSERT OR IGNORE INTO role_permissions (role_id, permission_key, created_at)
     VALUES ( 'owner', ?, ?), ( 'owner', ?, ?), ( 'owner', ?, ?), ( 'owner', ?, ?)`
  ).run('reports.view', nowIso, 'branches.manage', nowIso, 'inventory.adjust', nowIso, 'sales.create', nowIso);

  const branchHeaders = alphaAuth;
  const branchRules = await apiReq(env, 'GET', '/api/v2/pricing-analytics/rules', branchHeaders);
  assert.equal(branchRules.status, 200);
  const visibleRules = branchRules.data.rules as Array<Record<string, unknown>>;
  assert.ok(visibleRules.every((rule) => rule.branch_id === '*' || rule.branch_id === 'branch_b'));
  assert.ok(!visibleRules.some((rule) => rule.branch_id === 'main'));

  const branchInputs = await apiReq(env, 'GET', '/api/v2/pricing-analytics/inputs', branchHeaders);
  assert.equal(branchInputs.status, 200);
  const branchDataset = branchInputs.data.dataset as Record<string, unknown>;
  const branchSkus = branchDataset.skus as Array<Record<string, unknown>>;
  assert.equal(branchSkus.length, 2);
  assert.ok(branchSkus.every((sku) => sku.branch_id === 'branch_b'));
  const branchBundlesInInputs = branchInputs.data.bundles as Array<Record<string, unknown>>;
  assert.equal(branchBundlesInInputs.length, 1);
  assert.equal(branchBundlesInInputs[0].id, 'bnd_branch_b_test');
  const branchDecisionsInInputs = branchInputs.data.recent_decisions as Array<Record<string, unknown>>;
  assert.equal(branchDecisionsInInputs.length, 1);
  assert.equal(branchDecisionsInInputs[0].id, 'pdec_branch_b_test');

  const branchBundles = await apiReq(env, 'GET', '/api/v2/pricing-analytics/bundles', branchHeaders);
  assert.equal(branchBundles.status, 200);
  assert.deepEqual((branchBundles.data.bundles as Array<Record<string, unknown>>).map((row) => row.id), ['bnd_branch_b_test']);
  const branchDecisions = await apiReq(env, 'GET', '/api/v2/pricing-analytics/decisions', branchHeaders);
  assert.equal(branchDecisions.status, 200);
  assert.deepEqual((branchDecisions.data.decisions as Array<Record<string, unknown>>).map((row) => row.id), ['pdec_branch_b_test']);

  for (const path of [
    '/api/v2/pricing-analytics/inputs?branch_id=main',
    '/api/v2/pricing-analytics/inputs?branch_id=*',
    '/api/v2/pricing-analytics/bundles?branch_id=main',
    '/api/v2/pricing-analytics/decisions?branch_id=main',
  ]) {
    const denied = await apiReq(env, 'GET', path, branchHeaders);
    assert.equal(denied.status, 403, `branch B must not access another pricing scope through ${path}`);
  }

  const globalRuleWrite = await apiReq(
    env,
    'POST',
    '/api/v2/pricing-analytics/rules',
    { ...branchHeaders, 'Idempotency-Key': 'branch-b-global-rule-denied' },
    {
      rule_key: 'TARGET_MIN_GROSS_MARGIN_BPS',
      value_int: 7000,
      branch_id: '*',
    }
  );
  assert.equal(globalRuleWrite.status, 403);

  const foreignSkuPriceChange = await apiReq(
    env,
    'POST',
    '/api/v2/pricing-analytics/decisions',
    { ...branchHeaders, 'Idempotency-Key': 'branch-b-foreign-sku-denied' },
    {
      suggestion_type: 'PRICE_CHANGE',
      target_id: 'sku_tea',
      target_label: 'Foreign branch SKU',
      action_taken: 'APPLIED',
      applied_value: { sell_price_minor: 24000 },
      data_used: { metrics_summary: 'foreign SKU access attempt' },
      confidence_level: 'HIGH',
    }
  );
  assert.equal(foreignSkuPriceChange.status, 404);

  const foreignBundleCreate = await apiReq(
    env,
    'POST',
    '/api/v2/pricing-analytics/decisions',
    { ...branchHeaders, 'Idempotency-Key': 'branch-b-foreign-bundle-denied' },
    {
      suggestion_type: 'BUNDLE_CREATE',
      target_id: 'foreign_bundle',
      target_label: 'Foreign branch bundle',
      action_taken: 'APPLIED',
      applied_value: {
        sku_ids: ['sku_tea', 'sku_milk'],
        bundle_price_minor: 25000,
      },
      data_used: { metrics_summary: 'foreign bundle SKU access attempt' },
      confidence_level: 'HIGH',
    }
  );
  assert.equal(foreignBundleCreate.status, 404);

  const branchRefresh = await apiReq(
    env,
    'POST',
    '/api/v2/pricing-analytics/refresh',
    { ...branchHeaders, 'Idempotency-Key': 'branch-b-refresh-denied' },
    {}
  );
  assert.equal(branchRefresh.status, 403);
});

test('Platform SaaS metrics compute MRR, ARR, growth, expansion/contraction waterfall, CAC, LTV, LTV:CAC, GRR/NRR, cohorts & renewal probability', () => {
  const pricing = defaultPricingConfig();
  const vendors = [
    {
      uid: 'v1',
      username: 'shop_v1',
      admin: false,
      approved: true,
      created: '2026-01-05T00:00:00Z',
      vendorProfile: { shop_name: 'V1 Mart', business_type: 'retail_shop', county: 'Nairobi', town: 'CBD', exact_location: 'Moi Ave', contact_info: '0700000001' },
      storedTier: 'enterprise',
      billing: 'monthly',
      paidUntil: '2026-04-30T00:00:00Z',
      skuCount: 30,
      staffCount: 3,
      managerCount: 1,
    },
    {
      uid: 'v2',
      username: 'shop_v2',
      admin: false,
      approved: true,
      created: '2026-01-10T00:00:00Z',
      vendorProfile: { shop_name: 'V2 Chemist', business_type: 'pharmacy_chemist', county: 'Nairobi', town: 'Kilimani', exact_location: 'Argwings', contact_info: '0700000002' },
      storedTier: 'starter',
      billing: 'monthly',
      paidUntil: '2026-04-25T00:00:00Z',
      skuCount: 15,
      staffCount: 1,
      managerCount: 0,
    },
    {
      uid: 'v3',
      username: 'shop_v3',
      admin: false,
      approved: true,
      created: '2026-01-12T00:00:00Z',
      vendorProfile: { shop_name: 'V3 Cafe', business_type: 'restaurant_cafe', county: 'Mombasa', town: 'Nyali', exact_location: 'Links', contact_info: '0700000003' },
      storedTier: 'free',
      billing: 'monthly',
      paidUntil: '2026-02-15T00:00:00Z',
      skuCount: 0,
      staffCount: 0,
      managerCount: 0,
    },
    {
      uid: 'v4',
      username: 'shop_v4',
      admin: false,
      approved: true,
      created: '2026-03-02T00:00:00Z',
      vendorProfile: { shop_name: 'V4 Hardware', business_type: 'hardware_timber', county: 'Nakuru', town: 'Town', exact_location: 'Kenyatta', contact_info: '0700000004' },
      storedTier: 'growth',
      billing: 'monthly',
      paidUntil: '2026-04-30T00:00:00Z',
      skuCount: 22,
      staffCount: 2,
      managerCount: 1,
    },
  ];

  // Cohort 2026-02:
  // v1 pays 1500 (growth), expands to 3500 (enterprise) in 2026-03 -> +2000 expansion
  // v2 pays 1500 (growth), contracts to 650 (starter) in 2026-03 -> 850 contraction
  // v3 pays 1500 (growth) in 2026-02, churns in 2026-03 -> 1500 churned
  // v4 is new in 2026-03 paying 1500 -> +1500 new MRR
  // Starting 2026-02 = 4500, Ending 2026-03 = 3500 + 650 + 1500 = 5650
  const payments = [
    { id: 'p1', uid: 'v1', username: 'shop_v1', tier: 'growth' as const, billing: 'monthly' as const, method: 'mpesa_stk' as const, amount_kes: 1500, base_amount_kes: 1500, discount_pct: 0, discount_kes: 0, status: 'paid' as const, created_at: '2026-02-05T00:00:00Z', updated_at: '2026-02-05T00:00:00Z', paid_at: '2026-02-05T00:00:00Z' },
    { id: 'p2', uid: 'v2', username: 'shop_v2', tier: 'growth' as const, billing: 'monthly' as const, method: 'mpesa_stk' as const, amount_kes: 1500, base_amount_kes: 1500, discount_pct: 0, discount_kes: 0, status: 'paid' as const, created_at: '2026-02-08T00:00:00Z', updated_at: '2026-02-08T00:00:00Z', paid_at: '2026-02-08T00:00:00Z' },
    { id: 'p3', uid: 'v3', username: 'shop_v3', tier: 'growth' as const, billing: 'monthly' as const, method: 'mpesa_stk' as const, amount_kes: 1500, base_amount_kes: 1500, discount_pct: 0, discount_kes: 0, status: 'paid' as const, created_at: '2026-02-10T00:00:00Z', updated_at: '2026-02-10T00:00:00Z', paid_at: '2026-02-10T00:00:00Z' },
    { id: 'p4', uid: 'v1', username: 'shop_v1', tier: 'enterprise' as const, billing: 'monthly' as const, method: 'mpesa_stk' as const, amount_kes: 3500, base_amount_kes: 3500, discount_pct: 0, discount_kes: 0, status: 'paid' as const, created_at: '2026-03-05T00:00:00Z', updated_at: '2026-03-05T00:00:00Z', paid_at: '2026-03-05T00:00:00Z' },
    { id: 'p5', uid: 'v2', username: 'shop_v2', tier: 'starter' as const, billing: 'monthly' as const, method: 'mpesa_stk' as const, amount_kes: 650, base_amount_kes: 650, discount_pct: 0, discount_kes: 0, status: 'paid' as const, created_at: '2026-03-08T00:00:00Z', updated_at: '2026-03-08T00:00:00Z', paid_at: '2026-03-08T00:00:00Z' },
    { id: 'p6', uid: 'v4', username: 'shop_v4', tier: 'growth' as const, billing: 'monthly' as const, method: 'mpesa_stk' as const, amount_kes: 1500, base_amount_kes: 1500, discount_pct: 0, discount_kes: 0, status: 'paid' as const, created_at: '2026-03-09T00:00:00Z', updated_at: '2026-03-09T00:00:00Z', paid_at: '2026-03-09T00:00:00Z' },
  ];

  const expenses = [
    {
      id: 'ex1',
      category_code: '5220' as const,
      title: 'Field agent onboarding commission',
      amount_kes: 1200,
      expense_date: '2026-03-10',
      payment_method: 'mpesa_b2b',
      created_by: 'admin',
      created_at: '2026-03-10T00:00:00Z',
    },
  ];

  const metrics = computePlatformSaaSMetrics({
    periodYm: '2026-03',
    subscriptionPayments: payments,
    expenses,
    vendorsInput: vendors,
    pricing,
    nowIso: '2026-03-20T00:00:00Z',
  });

  assert.equal(metrics.mrr_kes, 5650);
  assert.equal(metrics.arr_kes, 67800);
  assert.equal(metrics.prev_mrr_kes, 4500);
  assert.equal(metrics.mrr_growth_kes, 1150);
  assert.equal(metrics.mrr_waterfall.starting_mrr_kes, 4500);
  assert.equal(metrics.mrr_waterfall.new_mrr_kes, 1500);
  assert.equal(metrics.mrr_waterfall.expansion_mrr_kes, 2000);
  assert.equal(metrics.mrr_waterfall.contraction_mrr_kes, 850);
  assert.equal(metrics.mrr_waterfall.churned_mrr_kes, 1500);
  assert.equal(metrics.mrr_waterfall.ending_mrr_kes, 5650);
  assert.equal(metrics.cac_kes, 1200);
  assert.ok(metrics.ltv_kes > 0 && metrics.ltv_to_cac_ratio !== null && metrics.ltv_to_cac_ratio > 1);
  assert.ok(metrics.logo_churn_pct > 30); // 1 / 3 = 33.33%
  assert.ok(metrics.nrr_pct > metrics.grr_pct); // expansion pushes NRR above GRR

  const febCohort = metrics.cohorts.find((c) => c.cohort_month === '2026-02');
  assert.ok(febCohort);
  assert.equal(febCohort.initial_logos, 3);
  assert.equal(febCohort.initial_mrr_kes, 4500);
  assert.equal(febCohort.periods[1].retained_logos, 2);
  assert.equal(febCohort.periods[1].retained_mrr_kes, 4150);

  assert.ok(metrics.renewal_probability.vendors.length >= 3);
  assert.ok(metrics.renewal_probability.mrr_weighted_pct > 0);

  // Also verify buildAdminSaasErpSummary integrates platform_metrics cleanly
  const erp = buildAdminSaasErpSummary({
    periodYm: '2026-03',
    subscriptionPayments: payments,
    mpesaPayments: [],
    attributions: [],
    expenses,
    vendorsInput: vendors,
    pricing,
    nowIso: '2026-03-20T00:00:00Z',
  });
  assert.ok(erp.platform_metrics);
  assert.equal(erp.platform_metrics.mrr_kes, 5650);
});
