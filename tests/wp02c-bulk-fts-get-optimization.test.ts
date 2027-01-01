import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { applyPendingAnalyticsForBusiness } from '../worker/modules/analytics/aggregateJob.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

interface QueryTelemetry {
  sql: string;
  via: 'first' | 'all' | 'run' | 'batch';
}

function createRecordingD1Adapter(sqlite: DatabaseSync) {
  const executed: QueryTelemetry[] = [];
  let batchCallCount = 0;

  const normalize = (sql: string) => sql.replace(/\s+/g, ' ').trim();

  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      executed.push({ sql: normalize(sql), via: 'first' });
      const row = sqlite.prepare(sql).get(...(bound as never[])) as
        | Record<string, unknown>
        | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      executed.push({ sql: normalize(sql), via: 'all' });
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<
        Record<string, unknown>
      >;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      executed.push({ sql: normalize(sql), via: 'run' });
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  const db = {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      batchCallCount += 1;
      const results: Array<{
        success: boolean;
        results?: unknown[];
        meta?: { changes?: number };
      }> = [];
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          executed.push({ sql: normalize(st.sql), via: 'batch' });
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<
              Record<string, unknown>
            >;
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

  return {
    db,
    executed,
    getBatchCallCount: () => batchCallCount,
    clear() {
      executed.length = 0;
      batchCallCount = 0;
    },
  };
}

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: {
    uid: string;
    username: string;
    token: string;
    stateMode?: 'json' | 'dual' | 'tables';
    initialSkus?: Array<Record<string, unknown>>;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const vendorProfile = JSON.stringify({
    shop_name: `${opts.username} Mart`,
    county: 'Nairobi',
    town: 'Westlands',
    exact_location: 'Parklands Rd',
    business_type: 'Retail & Wholesale',
    tax_regime: 'vat_registered',
    branch_ids: ['main'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: opts.initialSkus || [],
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
       VALUES (?, ?, ?, ?, 'wp02c-test', ?, ?)`
    )
    .run(sha256Hex(opts.token), `sess_${opts.uid}`, opts.uid, nowSec + 86_400, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_states (uid, payload, updated, state_mode, sync_rev)
       VALUES (?, ?, ?, ?, 1)`
    )
    .run(opts.uid, statePayload, nowIso, opts.stateMode || 'dual');

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO organisations (id, owner_uid, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, `${opts.username} Org`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO legal_entities (id, organisation_id, business_id, legal_name, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?)`
    )
    .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, `${opts.username} Ltd`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (id, owner_uid, organisation_id, legal_entity_id, business_type, display_name, default_branch_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Retail & Wholesale', ?, 'main', 'ACTIVE', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, `${opts.username} Mart`, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
}

async function workerReq(
  env: Parameters<typeof workerApp.fetch>[1],
  method: string,
  urlPath: string,
  token: string,
  body?: unknown
) {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (method !== 'GET' && method !== 'HEAD') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = `idem_${crypto.randomUUID()}`;
  }
  const req = new Request(`https://maze.local${urlPath}`, {
    method,
    headers,
    body: method !== 'GET' && method !== 'HEAD' ? JSON.stringify(body ?? {}) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const text = await res.text();
  return {
    status: res.status,
    json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
  };
}

test('1. POST /api/business/skus/bulk batches normalized vendor_skus updates via db.batch() without per-SKU sequential .run() loops', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const recorder = createRecordingD1Adapter(sqlite);
  const env = { DB: recorder.db, ENVIRONMENT: 'local' } as unknown as Parameters<
    typeof workerApp.fetch
  >[1];

  const uid = 'biz_wp02c_bulk';
  const token = 'tok_wp02c_bulk';
  const nowIso = new Date().toISOString();

  // Seed 35 normalized vendor_skus rows so updates actually modify rows
  const initialSkus: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 35; i += 1) {
    const id = `sku_b_${i}`;
    initialSkus.push({
      id,
      sku_code: `WHS-${i}`,
      name: `Bulk Product ${i}`,
      category: 'Staples',
      unit: 'unit',
      cost_price: 50,
      sell_price: 100,
      units_remaining: 20,
      reorder_level: 5,
      published: true,
      updated: nowIso,
    });
  }
  seedVendorTenant(sqlite, { uid, username: 'bulkshop', token, initialSkus });

  for (let i = 0; i < 35; i += 1) {
    sqlite
      .prepare(
        `INSERT INTO vendor_skus (
          business_id, id, branch_id, sku_code, name, category, unit,
          cost_price_minor, sell_price_minor, reorder_level, published, rev, updated_at
        ) VALUES (?, ?, 'main', ?, ?, 'Staples', 'unit', 5000, 10000, 5, 1, 1, ?)`
      )
      .run(uid, `sku_b_${i}`, `WHS-${i}`, `Bulk Product ${i}`, nowIso);
  }

  recorder.clear();

  const upserts = initialSkus.map((s, idx) => ({
    ...s,
    sell_price: 120 + idx,
    units_remaining: 25,
  }));

  const res = await workerReq(env, 'POST', '/api/business/skus/bulk', token, { upserts });
  assert.equal(res.status, 200);

  // Assert zero sequential per-SKU UPDATE vendor_skus via .run()
  const sequentialVendorSkuRuns = recorder.executed.filter(
    (q) => q.via === 'run' && /\bUPDATE\s+vendor_skus\b/i.test(q.sql)
  );
  assert.equal(
    sequentialVendorSkuRuns.length,
    0,
    'Expected 0 sequential .run() UPDATE vendor_skus statements in /api/business/skus/bulk'
  );

  // Assert all 35 updates happened via batch()
  const batchedVendorSkuUpdates = recorder.executed.filter(
    (q) => q.via === 'batch' && /\bUPDATE\s+vendor_skus\b/i.test(q.sql)
  );
  assert.equal(batchedVendorSkuUpdates.length, 35);

  // Verify updated prices persisted in normalized vendor_skus and FTS populated
  const row0 = sqlite
    .prepare('SELECT sell_price_minor FROM vendor_skus WHERE business_id = ? AND id = ?')
    .get(uid, 'sku_b_0') as { sell_price_minor: number };
  assert.equal(row0.sell_price_minor, 12000);

  const snap = sqlite
    .prepare('SELECT sku_count FROM vendor_quota_snapshot WHERE uid = ?')
    .get(uid) as { sku_count: number };
  assert.equal(snap.sku_count, 35);

  const ftsRow = sqlite
    .prepare('SELECT listing_id FROM vendor_listings_fts WHERE listing_id = ?')
    .get(`${uid}:sku_b_0`) as { listing_id: string } | undefined;
  assert.equal(ftsRow?.listing_id, `${uid}:sku_b_0`);
});

test('2. POS sales, batch sales, sale edits, and existing-SKU restocks skip vendor_listings_fts rebuilds while still updating stock', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const recorder = createRecordingD1Adapter(sqlite);
  const env = { DB: recorder.db, ENVIRONMENT: 'local' } as unknown as Parameters<
    typeof workerApp.fetch
  >[1];

  const uid = 'biz_wp02c_fts';
  const token = 'tok_wp02c_fts';
  const nowIso = new Date().toISOString();

  seedVendorTenant(sqlite, {
    uid,
    username: 'ftsshop',
    token,
    initialSkus: [
      {
        id: 'sku_fts_1',
        sku_code: 'FTS-1',
        name: 'Sugar 2kg',
        category: 'Staples',
        unit: 'pack',
        cost_price: 200,
        sell_price: 260,
        units_remaining: 50,
        initial_stock: 50,
        reorder_level: 5,
        published: true,
        tax_ty_cd: 'B',
        updated: nowIso,
      },
    ],
  });

  // Initial bulk save creates listing + FTS row
  const initRes = await workerReq(env, 'POST', '/api/business/skus/bulk', token, {
    upserts: [
      {
        id: 'sku_fts_1',
        sku_code: 'FTS-1',
        name: 'Sugar 2kg',
        category: 'Staples',
        unit: 'pack',
        cost_price: 200,
        sell_price: 260,
        units_remaining: 50,
        reorder_level: 5,
        published: true,
      },
    ],
  });
  assert.equal(initRes.status, 200);

  // 2a. POS sale (stock-only delta) -> ZERO vendor_listings_fts writes
  recorder.clear();
  const saleRes = await workerReq(env, 'POST', '/api/business/sales', token, {
    date: nowIso.slice(0, 10),
    items: [
      {
        sku_id: 'sku_fts_1',
        qty: 3,
        unit_price: 260,
        payment_method: 'cash',
      },
    ],
  });
  assert.equal(saleRes.status, 200);
  const ftsWritesOnSale = recorder.executed.filter((q) =>
    /\bvendor_listings_fts\b/i.test(q.sql)
  );
  assert.equal(
    ftsWritesOnSale.length,
    0,
    `POS sale should not touch vendor_listings_fts; got: ${JSON.stringify(ftsWritesOnSale)}`
  );

  // Verify vendor_listings.units_remaining was still updated (50 - 3 = 47)
  const listingAfterSale = sqlite
    .prepare('SELECT units_remaining FROM vendor_listings WHERE id = ?')
    .get(`${uid}:sku_fts_1`) as { units_remaining: number };
  assert.equal(listingAfterSale.units_remaining, 47);

  // 2b. Existing-SKU restock -> ZERO vendor_listings_fts writes
  recorder.clear();
  const restockExistingRes = await workerReq(env, 'POST', '/api/business/restocks', token, {
    date: nowIso.slice(0, 10),
    items: [
      {
        sku_id: 'sku_fts_1',
        item_name: 'Sugar 2kg',
        qty: 5,
        unit_cost: 200,
        supplier: 'Nairobi Sugar Depot',
        category: 'Staples',
        add_to_skus: true,
      },
    ],
  });
  assert.equal(restockExistingRes.status, 200);
  const ftsWritesOnExistingRestock = recorder.executed.filter((q) =>
    /\bvendor_listings_fts\b/i.test(q.sql)
  );
  assert.equal(
    ftsWritesOnExistingRestock.length,
    0,
    'Existing-SKU restock should not rebuild vendor_listings_fts'
  );
  const listingAfterRestock = sqlite
    .prepare('SELECT units_remaining FROM vendor_listings WHERE id = ?')
    .get(`${uid}:sku_fts_1`) as { units_remaining: number };
  assert.equal(listingAfterRestock.units_remaining, 52);

  // 2c. New-SKU restock -> DOES populate vendor_listings_fts for the new SKU
  recorder.clear();
  const restockNewRes = await workerReq(env, 'POST', '/api/business/restocks', token, {
    date: nowIso.slice(0, 10),
    items: [
      {
        item_name: 'Brand New Tea 500g',
        qty: 10,
        unit_cost: 180,
        sell_price: 250,
        supplier: 'Kericho Tea Co',
        category: 'Beverages',
        add_to_skus: true,
      },
    ],
  });
  assert.equal(restockNewRes.status, 200);
  const ftsWritesOnNewRestock = recorder.executed.filter(
    (q) => /\bINSERT (OR REPLACE )?INTO vendor_listings_fts\b/i.test(q.sql)
  );
  assert.ok(
    ftsWritesOnNewRestock.length >= 1,
    'Creating a new SKU via restock must index it in vendor_listings_fts'
  );
});

test('3. GET /api/business/state executes zero vendor_quota_snapshot or table writes on normal read requests', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const recorder = createRecordingD1Adapter(sqlite);
  const env = { DB: recorder.db, ENVIRONMENT: 'local' } as unknown as Parameters<
    typeof workerApp.fetch
  >[1];

  const uid = 'biz_wp02c_get';
  const token = 'tok_wp02c_get';
  seedVendorTenant(sqlite, { uid, username: 'getshop', token });

  // Warm first GET (may issue initial offline license if missing from vendor_states)
  const warm = await workerReq(env, 'GET', '/api/business/state', token);
  assert.equal(warm.status, 200);

  recorder.clear();
  const second = await workerReq(env, 'GET', '/api/business/state', token);
  assert.equal(second.status, 200);

  const writeStatements = recorder.executed.filter((q) =>
    /^(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(q.sql)
  );
  assert.equal(
    writeStatements.length,
    0,
    `GET /api/business/state must perform 0 DB writes, but executed: ${JSON.stringify(writeStatements)}`
  );
});

test('4. applyPendingAnalyticsForBusiness batches IN (...) line queries and skips redundant analytics_applied_events lookups', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const recorder = createRecordingD1Adapter(sqlite);
  const db = recorder.db as unknown as Parameters<typeof applyPendingAnalyticsForBusiness>[0];

  const uid = 'biz_wp02c_anly';
  const token = 'tok_wp02c_anly';
  seedVendorTenant(sqlite, { uid, username: 'anlybatch', token });

  const today = new Date().toISOString().slice(0, 10);
  const nowIso = `${today}T10:00:00.000Z`;

  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, branch_id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, reorder_level, published, rev, updated_at
      ) VALUES (?, 'sku_a1', 'main', 'A1', 'Rice 1kg', 'Grains', 'pack', 12000, 18000, 5, 1, 1, ?)`
    )
    .run(uid, nowIso);

  // Seed 12 unapplied commerce orders (2 lines each) + 12 unapplied vendor sales (2 lines each)
  for (let i = 0; i < 12; i += 1) {
    const orderId = `ord_b_${i}`;
    sqlite
      .prepare(
        `INSERT INTO commerce_orders (
          id, business_id, branch_id, order_no, channel, order_date, status, payment_method,
          gross_subtotal_minor, tier_discount_minor, promo_discount_minor, tax_minor,
          total_minor, cash_settled_minor, idempotency_key, created_by, created_at, updated_at
        ) VALUES (?, ?, 'main', ?, 'RETAIL', ?, 'COMPLETED', 'cash', 36000, 0, 0, 4966, 36000, 36000, ?, ?, ?, ?)`
      )
      .run(orderId, uid, `ORD-${i}`, today, `idem_ord_${i}`, uid, nowIso, nowIso);

    for (let ln = 1; ln <= 2; ln += 1) {
      sqlite
        .prepare(
          `INSERT INTO commerce_order_lines (
            id, business_id, order_id, sku_id, sku_name, category, qty,
            base_unit_price_minor, resolved_unit_price_minor, tier_discount_minor,
            promo_discount_minor, tax_minor, total_minor, cogs_minor, margin_minor
          ) VALUES (?, ?, ?, 'sku_a1', 'Rice 1kg', 'Grains', 1, 18000, 18000, 0, 0, 2483, 18000, 12000, 6000)`
        )
        .run(`ol_${i}_${ln}`, uid, orderId);
    }

    const saleId = `sale_b_${i}`;
    sqlite
      .prepare(
        `INSERT INTO vendor_sales (
          business_id, id, branch_id, sale_date, payment_method,
          cash_amount_minor, mpesa_amount_minor, card_amount_minor, wallet_amount_minor, bank_amount_minor,
          total_minor, tax_amount_minor, paid, rev, created_at, updated_at
        ) VALUES (?, ?, 'main', ?, 'mpesa', 0, 36000, 0, 0, 0, 36000, 4966, 1, 1, ?, ?)`
      )
      .run(uid, saleId, today, nowIso, nowIso);

    for (let ln = 1; ln <= 2; ln += 1) {
      sqlite
        .prepare(
          `INSERT INTO vendor_sale_lines (
            business_id, id, sale_id, branch_id, sku_id, sku_name, qty,
            unit_price_minor, discount_amount_minor, cost_price_minor,
            taxable_amount_minor, tax_amount_minor, total_minor, profit_minor, rev, updated_at
          ) VALUES (?, ?, ?, 'main', 'sku_a1', 'Rice 1kg', 1, 18000, 0, 12000, 15517, 2483, 18000, 6000, 1, ?)`
        )
        .run(uid, `sl_${i}_${ln}`, saleId, nowIso);
    }
  }

  recorder.clear();

  const result = await applyPendingAnalyticsForBusiness(db, {
    businessId: uid,
    fromDate: today,
    toDate: today,
    nowIso,
  });

  assert.equal(result.events_backfilled, 24);

  const orderLineQueries = recorder.executed.filter((q) =>
    /\bFROM commerce_order_lines\b/i.test(q.sql)
  );
  const saleLineQueries = recorder.executed.filter((q) =>
    /\bFROM vendor_sale_lines\b/i.test(q.sql)
  );
  const appliedChecks = recorder.executed.filter((q) =>
    /\bSELECT 1 AS ok FROM analytics_applied_events\b/i.test(q.sql)
  );

  assert.equal(orderLineQueries.length, 1, 'Should batch 12 commerce_order_lines fetches into 1 IN(...) query');
  assert.match(orderLineQueries[0].sql, /\border_id IN \(/i);
  assert.equal(saleLineQueries.length, 1, 'Should batch 12 vendor_sale_lines fetches into 1 IN(...) query');
  assert.match(saleLineQueries[0].sql, /\bl\.sale_id IN \(/i);
  assert.equal(appliedChecks.length, 0, 'Should not run 24 individual analytics_applied_events checks');

  // Verify aggregate math: 12 orders * 2 qty + 12 sales * 2 qty = 48 units sold, 864,000 minor revenue
  const skuSum = sqlite
    .prepare(
      `SELECT qty_sold, revenue_minor, cogs_minor, gross_profit_minor
       FROM daily_sku_branch_summary
       WHERE business_id = ? AND branch_id = 'main' AND business_date = ? AND sku_id = 'sku_a1'`
    )
    .get(uid, today) as {
    qty_sold: number;
    revenue_minor: number;
    cogs_minor: number;
    gross_profit_minor: number;
  };
  assert.equal(skuSum.qty_sold, 48);
  assert.equal(skuSum.revenue_minor, 864000);
  assert.equal(skuSum.cogs_minor, 576000);
  assert.equal(skuSum.gross_profit_minor, 288000);

  const cashSum = sqlite
    .prepare(
      `SELECT cash_in_minor, mpesa_in_minor
       FROM daily_cash_summary
       WHERE business_id = ? AND branch_id = 'main' AND business_date = ?`
    )
    .get(uid, today) as { cash_in_minor: number; mpesa_in_minor: number };
  assert.equal(cashSum.cash_in_minor, 432000);
  assert.equal(cashSum.mpesa_in_minor, 432000);
});

test('4b. pending analytics jobs prefetch exact applied-event markers once and preserve duplicate retry semantics', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const recorder = createRecordingD1Adapter(sqlite);
  const db = recorder.db as unknown as Parameters<typeof applyPendingAnalyticsForBusiness>[0];
  const businessId = 'biz_wp02c_pending_analytics';
  const today = new Date().toISOString().slice(0, 10);
  const nowIso = `${today}T12:00:00.000Z`;

  const makeEvent = (eventId: string) => ({
    event_type: 'SALE_POSTED' as const,
    event_id: eventId,
    business_id: businessId,
    branch_id: 'main',
    business_date: today,
    lines: [{
      sku_id: 'sku_pending',
      sku_name: 'Pending SKU',
      category: 'General',
      qty: 1,
      revenue_minor: 1000,
      cogs_minor: 600,
      tax_minor: 100,
      gross_profit_minor: 400,
    }],
    tx_count_delta: 1,
  });

  const insertJob = (id: string, event: ReturnType<typeof makeEvent>, idempotencyKey: string) => {
    sqlite.prepare(
      `INSERT INTO jobs (
        id, business_id, branch_id, type, payload, status, attempts, max_attempts,
        next_run_at, idempotency_key, created_at, updated_at
      ) VALUES (?, ?, 'main', 'analytics_aggregate', ?, 'pending', 0, 5, ?, ?, ?, ?)`
    ).run(id, businessId, JSON.stringify({ event }), nowIso, idempotencyKey, nowIso, nowIso);
  };

  const duplicateEvent = makeEvent('sale_duplicate');
  insertJob('job_pending_dup_1', duplicateEvent, 'agg:dup:1');
  insertJob('job_pending_dup_2', duplicateEvent, 'agg:dup:2');
  insertJob('job_pending_unique', makeEvent('sale_unique'), 'agg:unique:1');
  insertJob('job_pending_applied', makeEvent('sale_preapplied'), 'agg:applied:1');

  sqlite.prepare(
    `INSERT INTO analytics_applied_events (business_id, event_type, event_id, business_date, applied_at)
     VALUES (?, 'SALE_POSTED', 'sale_preapplied', ?, ?)`
  ).run(businessId, today, nowIso);

  recorder.clear();
  const result = await applyPendingAnalyticsForBusiness(db, {
    businessId,
    fromDate: today,
    toDate: today,
    nowIso,
  });

  assert.equal(result.jobs_processed, 4);
  const markerLookups = recorder.executed.filter((q) =>
    /SELECT business_id, event_type, event_id FROM analytics_applied_events/i.test(q.sql)
  );
  const perJobMarkerLookups = recorder.executed.filter((q) =>
    /SELECT 1 AS ok FROM analytics_applied_events/i.test(q.sql)
  );
  assert.equal(markerLookups.length, 1, 'the pending window should use one exact composite marker lookup');
  assert.equal(perJobMarkerLookups.length, 0, 'successful prefetch should replace per-job marker lookups');

  const summary = sqlite.prepare(
    `SELECT qty_sold, revenue_minor, tx_count
     FROM daily_sku_branch_summary
     WHERE business_id = ? AND branch_id = 'main' AND business_date = ? AND sku_id = 'sku_pending'`
  ).get(businessId, today) as { qty_sold: number; revenue_minor: number; tx_count: number };
  assert.equal(summary.qty_sold, 2, 'duplicate jobs must apply the same event only once');
  assert.equal(summary.revenue_minor, 2000);
  assert.equal(summary.tx_count, 2);

  const completedJobs = sqlite.prepare(
    "SELECT COUNT(*) AS count FROM jobs WHERE business_id = ? AND type = 'analytics_aggregate' AND status = 'completed'"
  ).get(businessId) as { count: number };
  assert.equal(completedJobs.count, 4);
});

test('5. POST /api/v2/business/push uses in-memory headers, batched IN (...) queries, and batched job enqueue for multi-sale/restock sync', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const recorder = createRecordingD1Adapter(sqlite);
  const env = { DB: recorder.db, ENVIRONMENT: 'local' } as unknown as Parameters<
    typeof workerApp.fetch
  >[1];

  const uid = 'biz_wp02c_sync';
  const token = 'tok_wp02c_sync';
  seedVendorTenant(sqlite, { uid, username: 'syncbatch', token, stateMode: 'tables' });

  const today = new Date().toISOString().slice(0, 10);
  const nowIso = `${today}T11:00:00.000Z`;

  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, branch_id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, reorder_level, published, rev, updated_at
      ) VALUES (?, 'sku_s1', 'main', 'S1', 'Cooking Oil 1L', 'Pantry', 'bottle', 22000, 30000, 5, 1, 1, ?)`
    )
    .run(uid, nowIso);

  const mutations: Array<Record<string, unknown>> = [];
  for (let i = 0; i < 10; i += 1) {
    mutations.push({
      table: 'vendor_sales',
      op: 'upsert',
      rev: null,
      idempotency_key: `idem_sale_${i}`,
      row: {
        id: `sync_sale_${i}`,
        business_id: uid,
        branch_id: 'main',
        sale_date: today,
        payment_method: 'cash',
        total_minor: 60000,
        paid: 1,
        created_at: nowIso,
        updated_at: nowIso,
        rev: 1,
      },
    });
    for (let ln = 1; ln <= 2; ln += 1) {
      mutations.push({
        table: 'vendor_sale_lines',
        op: 'upsert',
        rev: null,
        idempotency_key: `idem_sl_${i}_${ln}`,
        row: {
          id: `sync_sl_${i}_${ln}`,
          business_id: uid,
          sale_id: `sync_sale_${i}`,
          line_no: ln,
          sku_id: 'sku_s1',
          sku_name: 'Cooking Oil 1L',
          qty: 1,
          sell_price_minor: 30000,
          cost_price_minor: 22000,
          discount_amount_minor: 0,
          tax_amount_minor: 4138,
          total_minor: 30000,
          profit_minor: 8000,
          created_at: nowIso,
          updated_at: nowIso,
          rev: 1,
        },
      });
    }
  }

  for (let i = 0; i < 5; i += 1) {
    mutations.push({
      table: 'vendor_restocks',
      op: 'upsert',
      rev: null,
      idempotency_key: `idem_rst_${i}`,
      row: {
        id: `sync_rst_${i}`,
        business_id: uid,
        branch_id: 'main',
        restock_date: today,
        total_cost_minor: 220000,
        paid: 1,
        created_at: nowIso,
        updated_at: nowIso,
        rev: 1,
      },
    });
    for (let ln = 1; ln <= 2; ln += 1) {
      mutations.push({
        table: 'vendor_restock_lines',
        op: 'upsert',
        rev: null,
        idempotency_key: `idem_rl_${i}_${ln}`,
        row: {
          id: `sync_rl_${i}_${ln}`,
          business_id: uid,
          restock_id: `sync_rst_${i}`,
          line_no: ln,
          sku_id: 'sku_s1',
          item_name: 'Cooking Oil 1L',
          category: 'Pantry',
          qty: 5,
          actual_qty_received: 5,
          cost_price_minor: 22000,
          total_cost_minor: 110000,
          created_at: nowIso,
          updated_at: nowIso,
          rev: 1,
        },
      });
    }
  }

  recorder.clear();
  const pushRes = await workerReq(env, 'POST', '/api/v2/business/push', token, { mutations });
  assert.equal(pushRes.status, 200);
  assert.equal(pushRes.json.ok, true);

  // Headers were all in-memory, so zero post-write vendor_sales/vendor_restocks header IN(...) fallback queries needed
  const saleHdrQueries = recorder.executed.filter(
    (q) =>
      /\bFROM vendor_sales\b/i.test(q.sql) &&
      /\bWHERE business_id = \? AND id IN\b/i.test(q.sql) &&
      /\bdeleted_at IS NULL\b/i.test(q.sql)
  );
  assert.equal(saleHdrQueries.length, 0);

  // Zero N+1 per-sale or per-restock single-ID queries (both analytics & journal posting)
  const singleRowN1Queries = recorder.executed.filter(
    (q) =>
      /\bFROM (vendor_sales|vendor_sale_lines|vendor_restocks|vendor_restock_lines)\b[\s\S]*\b(id|sale_id|restock_id) = \?/i.test(
        q.sql
      )
  );
  assert.equal(
    singleRowN1Queries.length,
    0,
    `Unexpected N+1 single-row queries: ${JSON.stringify(singleRowN1Queries)}`
  );

  const singleJournalDupQueries = recorder.executed.filter(
    (q) =>
      /\bFROM journal_entries\b/i.test(q.sql) &&
      !/\bIN \(/i.test(q.sql)
  );
  assert.equal(
    singleJournalDupQueries.length,
    0,
    `Expected batched journal_entries lookup, got N+1 queries: ${JSON.stringify(singleJournalDupQueries)}`
  );

  // Sale lines & restock lines fetched in 1 batched IN(...) query each (not 10 + 5 = 15 queries)
  const saleLineQueries = recorder.executed.filter(
    (q) =>
      /\bFROM vendor_sale_lines\b/i.test(q.sql) &&
      /\bl\.sale_id IN \(/i.test(q.sql)
  );
  const restockLineQueries = recorder.executed.filter(
    (q) =>
      /\bFROM vendor_restock_lines\b/i.test(q.sql) &&
      /\brestock_id IN \(/i.test(q.sql)
  );
  assert.equal(saleLineQueries.length, 1);
  assert.equal(restockLineQueries.length, 1);

  // Analytics aggregate jobs enqueued via batch(), zero sequential .run() inserts into jobs
  const sequentialJobInserts = recorder.executed.filter(
    (q) => q.via === 'run' && /\bINSERT OR IGNORE INTO jobs\b/i.test(q.sql)
  );
  assert.equal(sequentialJobInserts.length, 0);

  const queuedJobs = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM jobs WHERE business_id = ? AND type = 'analytics_aggregate'`
    )
    .get(uid) as { cnt: number };
  assert.equal(queuedJobs.cnt, 15);

  // Verify line-only follow-up push (header already in DB, missing from writesToApply) uses batched IN(...) header fetch
  recorder.clear();
  const lineOnlyRes = await workerReq(env, 'POST', '/api/v2/business/push', token, {
    mutations: [
      {
        table: 'vendor_sale_lines',
        op: 'upsert',
        rev: null,
        idempotency_key: 'idem_sl_followup',
        row: {
          id: 'sync_sl_0_3',
          business_id: uid,
          sale_id: 'sync_sale_0',
          line_no: 3,
          sku_id: 'sku_s1',
          sku_name: 'Cooking Oil 1L',
          qty: 1,
          sell_price_minor: 30000,
          cost_price_minor: 22000,
          discount_amount_minor: 0,
          tax_amount_minor: 4138,
          total_minor: 30000,
          profit_minor: 8000,
          created_at: nowIso,
          updated_at: nowIso,
          rev: 1,
        },
      },
    ],
  });
  assert.equal(lineOnlyRes.status, 200);
  const fallbackHdrQueries = recorder.executed.filter(
    (q) =>
      /\bFROM vendor_sales\b/i.test(q.sql) &&
      /\bWHERE business_id = \? AND id IN\b/i.test(q.sql) &&
      /\bdeleted_at IS NULL\b/i.test(q.sql)
  );
  assert.equal(fallbackHdrQueries.length, 1);
});
