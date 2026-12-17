import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import { processAnalyticsAggregateJob } from '../worker/modules/analytics/aggregateJob.ts';
import { handleAnalyticsWorkerMessage } from '../src/analytics/worker.ts';
import type { JobRecord } from '../src/shared/jobs/types.ts';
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
  opts: {
    uid: string;
    username: string;
    token: string;
    isAdmin?: boolean;
  }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Mart`;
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
      ) VALUES (?, ?, 'salt', 100000, 'hash', ?, ?, 1, ?, 1, ?, 1, 0, ?, ?)`
    )
    .run(
      opts.uid,
      opts.username,
      opts.isAdmin ? 1 : 0,
      opts.isAdmin ? 'admin' : 'vendor',
      vendorProfile,
      `${opts.uid}@example.com`,
      nowIso,
      nowSec
    );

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

test('incremental analytics aggregate job updates rollups idempotently on sales and movements', async () => {
  const { sqlite, db, env } = createMigratedTestEnv();
  const bizId = 'biz_anly_1';
  const token = 'tok_anly_1';
  seedTenant(sqlite, { uid: bizId, username: 'anlyshop', token });

  const today = new Date().toISOString().slice(0, 10);
  const saleTime = `${today}T09:15:00.000Z`;

  // Push SKU, sale, sale_line, restock, and restock_line via v2/business/push
  const pushRes = await apiReq(
    env,
    'POST',
    '/api/v2/business/push',
    { Authorization: `Bearer ${token}` },
    {
      mutations: [
        {
          table: 'vendor_skus',
          op: 'upsert',
          rev: null,
          idempotency_key: 'idem_sku_1',
          row: {
            id: 'sku_maize_2kg',
            business_id: bizId,
            name: 'Maize Flour 2kg',
            category: 'Staples',
            sell_price_minor: 21000,
            cost_price_minor: 16000,
            tax_ty_cd: 'B',
            created_at: saleTime,
            updated_at: saleTime,
            rev: 1,
          },
        },
        {
          table: 'vendor_sales',
          op: 'upsert',
          rev: null,
          idempotency_key: 'idem_sale_hdr_1',
          row: {
            id: 'sale_101',
            business_id: bizId,
            branch_id: 'main',
            sale_date: today,
            payment_method: 'mpesa',
            total_minor: 63000,
            paid: 1,
            created_at: saleTime,
            updated_at: saleTime,
            rev: 1,
          },
        },
        {
          table: 'vendor_sale_lines',
          op: 'upsert',
          rev: null,
          idempotency_key: 'idem_sale_ln_1',
          row: {
            id: 'sl_101',
            business_id: bizId,
            sale_id: 'sale_101',
            line_no: 1,
            sku_id: 'sku_maize_2kg',
            sku_name: 'Maize Flour 2kg',
            qty: 3,
            sell_price_minor: 21000,
            cost_price_minor: 16000,
            discount_amount_minor: 0,
            tax_amount_minor: 8690,
            total_minor: 63000,
            profit_minor: 6310,
            created_at: saleTime,
            updated_at: saleTime,
            rev: 1,
          },
        },
        {
          table: 'vendor_restocks',
          op: 'upsert',
          rev: null,
          idempotency_key: 'idem_rst_hdr_1',
          row: {
            id: 'rst_201',
            business_id: bizId,
            branch_id: 'main',
            restock_date: today,
            total_cost_minor: 192000,
            paid: 0,
            created_at: saleTime,
            updated_at: saleTime,
            rev: 1,
          },
        },
        {
          table: 'vendor_restock_lines',
          op: 'upsert',
          rev: null,
          idempotency_key: 'idem_rst_ln_1',
          row: {
            id: 'rl_201',
            business_id: bizId,
            restock_id: 'rst_201',
            line_no: 1,
            sku_id: 'sku_maize_2kg',
            item_name: 'Maize Flour 2kg',
            category: 'Staples',
            qty: 12,
            actual_qty_received: 12,
            cost_price_minor: 16000,
            line_total_minor: 192000,
            created_at: saleTime,
            updated_at: saleTime,
            rev: 1,
          },
        },
      ],
    }
  );
  assert.equal(pushRes.status, 200);

  // Confirm analytics_aggregate jobs were queued
  const queuedJobs = sqlite
    .prepare(`SELECT * FROM jobs WHERE business_id = ? AND type = 'analytics_aggregate'`)
    .all(bizId) as Array<Record<string, unknown>>;
  assert.ok(queuedJobs.length >= 2, 'Expected analytics_aggregate jobs queued for sale and restock');

  // Drain pending jobs via POST /api/v2/analytics/refresh
  const refreshRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/refresh',
    { Authorization: `Bearer ${token}` },
    { from_date: today, to_date: today }
  );
  assert.equal(refreshRes.status, 200);
  assert.ok(Number(refreshRes.json.jobs_processed) >= 2);

  // Query aggregates endpoint
  const aggRes = await apiReq(
    env,
    'GET',
    `/api/v2/analytics/aggregates?from_date=${today}&to_date=${today}&include_stock=1`,
    { Authorization: `Bearer ${token}` }
  );
  assert.equal(aggRes.status, 200);

  const skuRows = aggRes.json.daily_sku_branch_summary as Array<Record<string, unknown>>;
  assert.equal(skuRows.length, 1);
  assert.equal(skuRows[0].sku_id, 'sku_maize_2kg');
  assert.equal(Number(skuRows[0].qty_sold), 3);
  assert.equal(Number(skuRows[0].qty_restocked), 12);
  assert.equal(Number(skuRows[0].revenue_minor), 63000);
  assert.equal(Number(skuRows[0].cogs_minor), 48000);

  const catRows = aggRes.json.daily_category_summary as Array<Record<string, unknown>>;
  assert.equal(catRows.length, 1);
  assert.equal(catRows[0].category, 'Staples');
  assert.equal(Number(catRows[0].revenue_minor), 63000);

  const cashRows = aggRes.json.daily_cash_summary as Array<Record<string, unknown>>;
  assert.equal(cashRows.length, 1);
  assert.equal(Number(cashRows[0].mpesa_in_minor), 63000);
  assert.equal(Number(cashRows[0].net_cash_flow_minor), 63000);

  // Replay exact same job payload and confirm analytics_applied_events prevents double counting
  const replayJob = queuedJobs[0] as unknown as JobRecord;
  const replayPayload = JSON.parse(replayJob.payload) as Record<string, unknown>;
  const replayOut = await processAnalyticsAggregateJob(
    env as unknown as Parameters<typeof processAnalyticsAggregateJob>[0],
    replayJob,
    replayPayload,
    new Date().toISOString()
  );
  assert.equal(replayOut.output.already_applied, true);
  assert.equal(replayOut.statements.length, 0);

  const aggAfterReplay = await apiReq(
    env,
    'GET',
    `/api/v2/analytics/aggregates?from_date=${today}&to_date=${today}`,
    { Authorization: `Bearer ${token}` }
  );
  const skuRowsAfter = aggAfterReplay.json.daily_sku_branch_summary as Array<Record<string, unknown>>;
  assert.equal(Number(skuRowsAfter[0].qty_sold), 3);
  assert.equal(Number(skuRowsAfter[0].revenue_minor), 63000);
});

test('scoped API keys enforce tenancy, scopes, revocation, quantile invariants, and idempotency', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const bizA = 'biz_alpha';
  const tokA = 'tok_alpha';
  const bizB = 'biz_beta';
  const tokB = 'tok_beta';
  const adminUid = 'usr_admin';
  const tokAdmin = 'tok_admin';

  seedTenant(sqlite, { uid: bizA, username: 'alpha', token: tokA });
  seedTenant(sqlite, { uid: bizB, username: 'beta', token: tokB });
  seedTenant(sqlite, { uid: adminUid, username: 'rootadmin', token: tokAdmin, isAdmin: true });

  // Cashier & auditor cannot create API keys or trigger refresh
  const cashierRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    {
      Authorization: `Bearer ${tokA}`,
      'x-staff-id': 'staff_cash_1',
      'x-staff-role': 'cashier',
    },
    { name: 'Cashier Attempt', scopes: ['analytics:read'] }
  );
  assert.equal(cashierRes.status, 403);

  const auditorRefreshRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/refresh',
    {
      Authorization: `Bearer ${tokA}`,
      'x-staff-id': 'staff_aud_1',
      'x-staff-role': 'auditor',
    },
    {}
  );
  assert.equal(auditorRefreshRes.status, 403);

  // Non-admin owner cannot create platform-wide (*) key
  const wildDeny = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { Authorization: `Bearer ${tokA}` },
    { business_id: '*', name: 'Wildcard Attempt', scopes: ['analytics:read'] }
  );
  assert.equal(wildDeny.status, 403);

  // Owner A issues read-only key
  const readKeyRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { Authorization: `Bearer ${tokA}` },
    { name: 'ReadOnly Python Key', scopes: ['analytics:read'], expires_in_days: 30 }
  );
  assert.equal(readKeyRes.status, 201);
  const readToken = String(readKeyRes.json.plaintext_token || '');
  assert.ok(readToken.startsWith('mza_'));

  // Owner A issues ingest+read key
  const ingestKeyRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { Authorization: `Bearer ${tokA}` },
    {
      name: 'CI Pipeline Key',
      scopes: ['analytics:read', 'analytics:ingest'],
      expires_in_days: 90,
    }
  );
  assert.equal(ingestKeyRes.status, 201);
  const ingestToken = String(ingestKeyRes.json.plaintext_token || '');
  const ingestKeyMeta = ingestKeyRes.json.api_key as Record<string, unknown>;

  // Platform-admin idempotency must also distinguish target businesses.
  const adminKeyA = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { Authorization: `Bearer ${tokAdmin}`, 'Idempotency-Key': 'admin-cross-business-key' },
    { business_id: bizA, name: 'Admin key A', scopes: ['analytics:read'] }
  );
  assert.equal(adminKeyA.status, 201);
  const adminKeyB = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { Authorization: `Bearer ${tokAdmin}`, 'Idempotency-Key': 'admin-cross-business-key' },
    { business_id: bizB, name: 'Admin key B', scopes: ['analytics:read'] }
  );
  assert.equal(adminKeyB.status, 201);
  assert.notEqual(
    (adminKeyA.json.api_key as Record<string, unknown>).id,
    (adminKeyB.json.api_key as Record<string, unknown>).id
  );
  assert.equal((adminKeyB.json.api_key as Record<string, unknown>).business_id, bizB);

  // Confirm DB stores SHA-256 hash, never plaintext
  const dbKeyRow = sqlite
    .prepare('SELECT key_hash FROM analytics_api_keys WHERE id = ?')
    .get(String(ingestKeyMeta.id)) as { key_hash: string };
  assert.equal(dbKeyRow.key_hash, sha256Hex(ingestToken));

  // Read-only key can pull aggregates for Tenant A, blocked from Tenant B & blocked from ingest
  const readAggA = await apiReq(
    env,
    'GET',
    '/api/v2/analytics/aggregates',
    { 'X-Analytics-Key': readToken }
  );
  assert.equal(readAggA.status, 200);
  assert.equal(readAggA.json.business_id, bizA);

  const readAggB = await apiReq(
    env,
    'GET',
    `/api/v2/analytics/aggregates?business_id=${bizB}`,
    { 'X-Analytics-Key': readToken }
  );
  assert.equal(readAggB.status, 403);

  const readTryIngest = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/ingest',
    { 'X-Analytics-Key': readToken },
    {
      model: {
        model_id: 'm1',
        version: '1.0',
        trained_on_start: '2026-11-01',
        trained_on_end: '2026-11-14',
      },
      forecasts: [],
    }
  );
  assert.equal(readTryIngest.status, 403);
  assert.equal((readTryIngest.json.error as { code?: string })?.code, 'INSUFFICIENT_SCOPE');

  // Invalid quantile order (p10 > p50) rejected
  const badQuantileRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/ingest',
    { 'X-Analytics-Key': ingestToken },
    {
      forecasts: [
        {
          entity_type: 'sku',
          entity_id: 'sku_1',
          horizon: 7,
          forecast_date: '2026-12-18',
          p10: 25,
          p50: 15,
          p90: 30,
        },
      ],
    }
  );
  assert.equal(badQuantileRes.status, 400);

  // Valid ingest with deterministic Idempotency-Key + replay
  const idemKey = 'py_ingest_batch_001';
  const ingestPayload = {
    model: {
      model_id: 'maze_damped_seasonal',
      version: '2026.12.11',
      trained_on_start: '2026-11-12',
      trained_on_end: '2026-12-11',
      parameters: { alpha: 0.32, beta: 0.12, phi: 0.88 },
      validation_metrics: { mae: 1.4, mape: 0.09, coverage_80: 0.84 },
      status: 'ACTIVE',
    },
    forecasts: [
      {
        branch_id: 'main',
        entity_type: 'sku',
        entity_id: 'sku_maize_2kg',
        horizon: 7,
        forecast_date: '2026-12-18',
        p10: 14,
        p50: 21,
        p90: 29,
      },
      {
        branch_id: 'main',
        entity_type: 'cash_branch',
        entity_id: 'main',
        horizon: 7,
        forecast_date: '2026-12-18',
        p10: 180000,
        p50: 250000,
        p90: 320000,
      },
    ],
  };

  const ingestOk = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/ingest',
    { 'X-Analytics-Key': ingestToken, 'Idempotency-Key': idemKey },
    ingestPayload
  );
  assert.equal(ingestOk.status, 201);
  assert.equal(ingestOk.json.ingested_count, 2);

  const replayIngest = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/ingest',
    { 'X-Analytics-Key': ingestToken, 'Idempotency-Key': idemKey },
    ingestPayload
  );
  assert.equal(replayIngest.status, 200);
  assert.equal(replayIngest.json.ingested_count, 2);

  // Admin can issue platform-wide (*) key and access Tenant B with explicit business_id
  const wildRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { Authorization: `Bearer ${tokAdmin}` },
    { business_id: '*', name: 'Global CI Runner', scopes: ['analytics:read', 'analytics:ingest'] }
  );
  assert.equal(wildRes.status, 201);
  const wildToken = String(wildRes.json.plaintext_token || '');

  const wildReadB = await apiReq(
    env,
    'GET',
    `/api/v2/analytics/aggregates?business_id=${bizB}`,
    { 'X-Analytics-Key': wildToken }
  );
  assert.equal(wildReadB.status, 200);
  assert.equal(wildReadB.json.business_id, bizB);

  // Revoke ingest key and verify subsequent usage returns 403
  const revokeRes = await apiReq(
    env,
    'POST',
    `/api/v2/analytics/api-keys/${String(ingestKeyMeta.id)}/revoke`,
    { Authorization: `Bearer ${tokA}` },
    {}
  );
  assert.equal(revokeRes.status, 200);

  const revokedTry = await apiReq(
    env,
    'GET',
    '/api/v2/analytics/aggregates',
    { 'X-Analytics-Key': ingestToken }
  );
  assert.equal(revokedTry.status, 403);
  assert.equal((revokedTry.json.error as { code?: string })?.code, 'REVOKED_ANALYTICS_KEY');
});

test('Web Worker host typed message protocol summarizes, ranks ABC, evaluates stockout risk, and computes cash trends', () => {
  const skuRows = [
    {
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: '2026-12-10',
      sku_id: 'sku_a',
      sku_name: 'Cooking Oil 2L',
      category: 'Groceries',
      qty_sold: 20,
      qty_returned: 0,
      qty_restocked: 30,
      qty_adjusted: 0,
      revenue_minor: 900000,
      cogs_minor: 700000,
      discount_minor: 0,
      tax_minor: 124138,
      gross_profit_minor: 200000,
      tx_count: 15,
      updated_at: '2026-12-10T18:00:00Z',
    },
    {
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: '2026-12-10',
      sku_id: 'sku_b',
      sku_name: 'Salt 500g',
      category: 'Condiments',
      qty_sold: 10,
      qty_returned: 0,
      qty_restocked: 0,
      qty_adjusted: 0,
      revenue_minor: 50000,
      cogs_minor: 30000,
      discount_minor: 0,
      tax_minor: 6897,
      gross_profit_minor: 20000,
      tx_count: 8,
      updated_at: '2026-12-10T18:00:00Z',
    },
  ];
  const categoryRows = [
    {
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: '2026-12-10',
      category: 'Groceries',
      qty_sold: 20,
      qty_returned: 0,
      qty_restocked: 30,
      qty_adjusted: 0,
      revenue_minor: 900000,
      cogs_minor: 700000,
      discount_minor: 0,
      tax_minor: 124138,
      gross_profit_minor: 200000,
      tx_count: 15,
      updated_at: '2026-12-10T18:00:00Z',
    },
    {
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: '2026-12-10',
      category: 'Condiments',
      qty_sold: 10,
      qty_returned: 0,
      qty_restocked: 0,
      qty_adjusted: 0,
      revenue_minor: 50000,
      cogs_minor: 30000,
      discount_minor: 0,
      tax_minor: 6897,
      gross_profit_minor: 20000,
      tx_count: 8,
      updated_at: '2026-12-10T18:00:00Z',
    },
  ];
  const cashRows = [
    {
      business_id: 'biz_1',
      branch_id: 'main',
      business_date: '2026-12-10',
      cash_in_minor: 450000,
      mpesa_in_minor: 500000,
      card_in_minor: 0,
      bank_in_minor: 0,
      wallet_in_minor: 0,
      credit_issued_minor: 0,
      cash_out_minor: 150000,
      mpesa_out_minor: 0,
      bank_out_minor: 0,
      net_cash_flow_minor: 800000,
      tx_count: 23,
      updated_at: '2026-12-10T18:00:00Z',
    },
  ];
  const forecasts = [
    {
      id: 'fc_1',
      business_id: 'biz_1',
      branch_id: 'main',
      entity_type: 'sku' as const,
      entity_id: 'sku_a',
      horizon: 7,
      forecast_date: '2026-12-17',
      p10: 45,
      p50: 60,
      p90: 80,
      model_id: 'm1',
      model_version: '1.0',
      generated_at: '2026-12-11T00:00:00Z',
    },
    {
      id: 'fc_2',
      business_id: 'biz_1',
      branch_id: 'main',
      entity_type: 'cash_branch' as const,
      entity_id: 'main',
      horizon: 7,
      forecast_date: '2026-12-17',
      p10: 4000000,
      p50: 5200000,
      p90: 6100000,
      model_id: 'm1',
      model_version: '1.0',
      generated_at: '2026-12-11T00:00:00Z',
    },
  ];

  const sumRes = handleAnalyticsWorkerMessage({
    id: 'm1',
    type: 'SUMMARIZE_AGGREGATES',
    payload: { skuRows, categoryRows, cashRows },
  });
  assert.equal(sumRes.ok, true);
  if (sumRes.ok && sumRes.type === 'SUMMARIZE_AGGREGATES') {
    assert.equal(sumRes.result.total_revenue_minor, 950000);
    assert.equal(sumRes.result.net_cash_flow_minor, 800000);
    assert.equal(sumRes.result.active_sku_count, 2);
  }

  const abcRes = handleAnalyticsWorkerMessage({
    id: 'm2',
    type: 'RANK_SKUS_ABC',
    payload: { skuRows, daysObserved: 1 },
  });
  assert.equal(abcRes.ok, true);
  if (abcRes.ok && abcRes.type === 'RANK_SKUS_ABC') {
    assert.equal(abcRes.result[0].sku_id, 'sku_a');
    assert.equal(abcRes.result[0].abc_class, 'A');
  }

  const riskRes = handleAnalyticsWorkerMessage({
    id: 'm3',
    type: 'EVALUATE_FORECAST_RISK',
    payload: {
      forecasts,
      stockLevels: [{ sku_id: 'sku_a', branch_id: 'main', qty_on_hand: 25, reorder_level: 10 }],
    },
  });
  assert.equal(riskRes.ok, true);
  if (riskRes.ok && riskRes.type === 'EVALUATE_FORECAST_RISK') {
    assert.equal(riskRes.result[0].risk_level, 'CRITICAL');
    assert.equal(riskRes.result[0].projected_stock_gap_p50, -35);
  }

  const cashRes = handleAnalyticsWorkerMessage({
    id: 'm4',
    type: 'COMPUTE_CASH_TREND',
    payload: { cashRows, forecasts },
  });
  assert.equal(cashRes.ok, true);
  if (cashRes.ok && cashRes.type === 'COMPUTE_CASH_TREND') {
    assert.equal(cashRes.result.avg_daily_net_minor, 800000);
    assert.equal(cashRes.result.forecast_band.length, 1);
  }

  const tsFcRes = handleAnalyticsWorkerMessage({
    id: 'm5',
    type: 'RUN_TS_FORECASTS',
    payload: {
      skuRows,
      categoryRows,
      stockLevels: [{ sku_id: 'sku_a', branch_id: 'main', qty_on_hand: 25, reorder_level: 10 }],
      horizonDays: 14,
    },
  });
  assert.equal(tsFcRes.ok, true);
  if (tsFcRes.ok && tsFcRes.type === 'RUN_TS_FORECASTS') {
    assert.ok(tsFcRes.result.forecasts.length > 0);
    const entities = new Set(tsFcRes.result.forecasts.map((f) => f.entity_type));
    assert.ok(entities.has('sku'));
    assert.ok(entities.has('category'));
    assert.ok(entities.has('branch'));
    assert.ok(entities.has('business'));
  }
});

test('forecast calendar rules API and multi-granularity branch forecasts enforce tenancy, idempotency, and verification flags', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const bizId = 'biz_cal_1';
  const token = 'tok_cal_1';
  seedTenant(sqlite, { uid: bizId, username: 'calshop', token });

  // Seeded fixed Kenyan holidays exist globally and carry NEEDS_VERIFICATION
  const listInitial = await apiReq(
    env,
    'GET',
    '/api/v2/analytics/calendar-rules',
    { Authorization: `Bearer ${token}` }
  );
  assert.equal(listInitial.status, 200);
  const seededRules = listInitial.json.calendar_rules as Array<Record<string, unknown>>;
  assert.ok(seededRules.length >= 1);
  assert.ok(seededRules.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // Cashier cannot create calendar rules
  const cashierDeny = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/calendar-rules',
    {
      Authorization: `Bearer ${token}`,
      'x-staff-id': 'st_cash',
      'x-staff-role': 'cashier',
    },
    {
      event_type: 'school_term',
      name: 'School Term Test',
      effective_from: '2026-09-01',
      effective_to: '2026-10-30',
    }
  );
  assert.equal(cashierDeny.status, 403);

  // Owner creates effective-dated school term rule idempotently
  const calIdem = 'cal_term_idem_1';
  const rulePayload = {
    event_type: 'school_term',
    name: 'Term 3 Window',
    effective_from: '2026-09-01',
    effective_to: '2026-10-28',
    weight: 1.2,
    verification_status: 'NEEDS_VERIFICATION',
  };
  const createRuleRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/calendar-rules',
    { Authorization: `Bearer ${token}`, 'Idempotency-Key': calIdem },
    rulePayload
  );
  assert.equal(createRuleRes.status, 201);
  assert.equal((createRuleRes.json.rule as Record<string, unknown>).verification_status, 'NEEDS_VERIFICATION');

  const replayRuleRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/calendar-rules',
    { Authorization: `Bearer ${token}`, 'Idempotency-Key': calIdem },
    rulePayload
  );
  assert.equal(replayRuleRes.status, 200);

  // Issue analytics key and ingest day + week + month forecasts for branch + business entities
  const keyRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { Authorization: `Bearer ${token}` },
    { name: 'Granular Forecast Key', scopes: ['analytics:read', 'analytics:ingest'] }
  );
  assert.equal(keyRes.status, 201);
  const apiKey = String(keyRes.json.plaintext_token || '');

  const ingestRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/ingest',
    { 'X-Analytics-Key': apiKey, 'Idempotency-Key': 'ingest_gran_1' },
    {
      model: {
        model_id: 'maze_cc',
        version: '2.0.0',
        trained_on_start: '2026-10-01',
        trained_on_end: '2026-11-15',
      },
      forecasts: [
        {
          branch_id: 'main',
          entity_type: 'branch',
          entity_id: 'main',
          granularity: 'day',
          horizon: 1,
          forecast_date: '2026-11-16',
          p10: 150000,
          p50: 210000,
          p90: 270000,
          selected_model: 'holt_winters',
          backtest_mape: 0.085,
          backtest_wape: 0.072,
          stockout_days_corrected: 0,
        },
        {
          branch_id: 'main',
          entity_type: 'branch',
          entity_id: 'main',
          granularity: 'week',
          horizon: 7,
          forecast_date: '2026-11-22',
          p10: 1100000,
          p50: 1470000,
          p90: 1850000,
          selected_model: 'prophet_style',
          backtest_mape: 0.065,
          backtest_wape: 0.058,
          stockout_days_corrected: 2,
        },
      ],
    }
  );
  assert.equal(ingestRes.status, 201);
  assert.equal(ingestRes.json.ingested_count, 2);

  const weekRes = await apiReq(
    env,
    'GET',
    '/api/v2/analytics/forecasts?granularity=week&entity_type=branch',
    { Authorization: `Bearer ${token}` }
  );
  assert.equal(weekRes.status, 200);
  const weekRows = weekRes.json.forecasts as Array<Record<string, unknown>>;
  assert.equal(weekRows.length, 1);
  assert.equal(weekRows[0].granularity, 'week');
  assert.equal(weekRows[0].selected_model, 'prophet_style');
  assert.equal(Number(weekRows[0].stockout_days_corrected), 2);
});


test('analytics resource routes enforce branch scope and branch-qualified idempotency', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  const bizId = 'biz_analytics_branch_scope';
  const token = 'tok_analytics_branch_scope';
  const managerId = 'staff_analytics_branch_manager';
  const ownerId = 'staff_analytics_branch_owner';
  seedTenant(sqlite, { uid: bizId, username: 'analytics_branch_owner', token });

  const nowIso = new Date().toISOString();
  sqlite.prepare(
    `INSERT INTO branches (business_id, id, legal_entity_id, code, name, active, created_at, updated_at)
     VALUES (?, 'branch_b', ?, 'BR-B', 'Branch B', 1, ?, ?)`
  ).run(bizId, `ent_${bizId}`, nowIso, nowIso);

  const userRow = sqlite.prepare('SELECT vendor_profile FROM users WHERE uid = ?').get(bizId) as { vendor_profile: string };
  const vendorProfile = JSON.parse(userRow.vendor_profile) as Record<string, unknown>;
  vendorProfile.branch_ids = ['main', 'branch_b'];
  sqlite.prepare('UPDATE users SET vendor_profile = ? WHERE uid = ?').run(JSON.stringify(vendorProfile), bizId);

  seedTestStaff(sqlite, { businessId: bizId, staffId: managerId, role: 'manager' });
  sqlite.prepare(
    `UPDATE role_assignments SET scope_type = 'branch', scope_id = 'branch_b'
     WHERE business_id = ? AND staff_id = ?`
  ).run(bizId, managerId);

  seedTestStaff(sqlite, { businessId: bizId, staffId: ownerId, role: 'manager' });
  sqlite.prepare(
    `UPDATE role_assignments
     SET role_id = 'owner', scope_type = 'branch', scope_id = 'branch_b'
     WHERE business_id = ? AND staff_id = ?`
  ).run(bizId, ownerId);
  sqlite.prepare(
    `UPDATE shop_staff SET role = 'owner' WHERE business_id = ? AND id = ?`
  ).run(bizId, ownerId);

  const managerHeaders = {
    Authorization: `Bearer ${token}`,
    'x-staff-id': managerId,
  };
  const branchOwnerHeaders = {
    Authorization: `Bearer ${token}`,
    'x-staff-id': ownerId,
  };
  const ownerHeaders = { Authorization: `Bearer ${token}` };

  for (const path of [
    '/api/v2/analytics/aggregates?branch_id=main',
    '/api/v2/analytics/forecasts?branch_id=main',
    '/api/v2/analytics/models?branch_id=main',
    '/api/v2/analytics/calendar-rules?branch_id=main',
  ]) {
    const denied = await apiReq(env, 'GET', path, managerHeaders);
    assert.equal(denied.status, 403, `branch-B staff must not select main branch through ${path}`);
  }

  sqlite.prepare(
    `INSERT INTO vendor_stock_levels (
       business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
       safety_buffer, reorder_level, rev, updated_at
     ) VALUES (?, ?, ?, 'default', ?, ?, 0, 1, 1, ?)`
  ).run(bizId, 'sku_scope_test', 'main', 10, 10, nowIso);
  sqlite.prepare(
    `INSERT INTO vendor_stock_levels (
       business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
       safety_buffer, reorder_level, rev, updated_at
     ) VALUES (?, ?, ?, 'default', ?, ?, 0, 1, 1, ?)`
  ).run(bizId, 'sku_scope_test', 'branch_b', 25, 25, nowIso);

  const branchAggregates = await apiReq(
    env,
    'GET',
    '/api/v2/analytics/aggregates?include_stock=1',
    managerHeaders
  );
  assert.equal(branchAggregates.status, 200);
  const branchStock = branchAggregates.json.stock_levels as Array<Record<string, unknown>>;
  assert.equal(branchStock.length, 1);
  assert.equal(branchStock[0].branch_id, 'branch_b');
  assert.equal(Number(branchStock[0].qty_on_hand), 25);

  const mainKeyRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { ...ownerHeaders, 'Idempotency-Key': 'analytics-key-same-raw-key' },
    { name: 'Main branch ingest key', scopes: ['analytics:read', 'analytics:ingest'], branch_id: 'main' }
  );
  assert.equal(mainKeyRes.status, 201);
  const mainKey = mainKeyRes.json.api_key as Record<string, unknown>;

  // A shared raw idempotency key must not replay an API-key result into another operation.
  const sameKeyCalendarRule = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/calendar-rules',
    { ...ownerHeaders, 'Idempotency-Key': 'analytics-key-same-raw-key' },
    {
      event_type: 'school_term',
      name: 'Independent calendar operation',
      effective_from: '2027-03-01',
      effective_to: '2027-03-31',
      branch_id: 'main',
    }
  );
  assert.equal(sameKeyCalendarRule.status, 201);
  assert.equal(
    (sameKeyCalendarRule.json.rule as Record<string, unknown>).name,
    'Independent calendar operation'
  );

  const branchKeyRes = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/api-keys',
    { ...branchOwnerHeaders, 'Idempotency-Key': 'analytics-key-same-raw-key' },
    { name: 'Branch B ingest key', scopes: ['analytics:read', 'analytics:ingest'] }
  );
  assert.equal(branchKeyRes.status, 201);
  const branchKey = branchKeyRes.json.api_key as Record<string, unknown>;
  assert.equal(branchKey.branch_id, 'branch_b');
  assert.notEqual(branchKey.id, mainKey.id);

  const branchKeyList = await apiReq(
    env,
    'GET',
    '/api/v2/analytics/api-keys',
    branchOwnerHeaders
  );
  assert.equal(branchKeyList.status, 200);
  const visibleKeys = branchKeyList.json.api_keys as Array<Record<string, unknown>>;
  assert.ok(visibleKeys.some((key) => key.id === branchKey.id));
  assert.ok(visibleKeys.every((key) => key.branch_id === 'branch_b'));

  const forecastRow = (branchId: string) => ({
    branch_id: branchId,
    entity_type: 'branch',
    entity_id: branchId,
    granularity: 'day',
    horizon: 1,
    forecast_date: '2027-01-01',
    p10: 100,
    p50: 150,
    p90: 200,
    selected_model: 'holt_winters',
    backtest_mape: 0.08,
    backtest_wape: 0.07,
    stockout_days_corrected: 0,
  });
  const mainIngest = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/ingest',
    {
      Authorization: `Bearer ${String(mainKeyRes.json.plaintext_token)}`,
      'Idempotency-Key': 'analytics-shared-ingest-key',
    },
    { branch_id: 'main', forecasts: [forecastRow('main')] }
  );
  assert.equal(mainIngest.status, 201);
  assert.equal(mainIngest.json.ingested_count, 1);

  const branchIngest = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/ingest',
    {
      Authorization: `Bearer ${String(branchKeyRes.json.plaintext_token)}`,
      'Idempotency-Key': 'analytics-shared-ingest-key',
    },
    { branch_id: 'branch_b', forecasts: [forecastRow('branch_b')] }
  );
  assert.equal(branchIngest.status, 201);
  assert.equal(branchIngest.json.ingested_count, 1);

  const branchForecasts = await apiReq(
    env,
    'GET',
    '/api/v2/analytics/forecasts',
    managerHeaders
  );
  assert.equal(branchForecasts.status, 200);
  const visibleForecasts = branchForecasts.json.forecasts as Array<Record<string, unknown>>;
  assert.ok(visibleForecasts.length >= 1);
  assert.ok(visibleForecasts.every((row) => row.branch_id === 'branch_b'));

  const mainRule = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/calendar-rules',
    { ...ownerHeaders, 'Idempotency-Key': 'analytics-calendar-same-raw-key' },
    {
      event_type: 'school_term',
      name: 'Main branch term',
      effective_from: '2027-01-01',
      effective_to: '2027-01-31',
      branch_id: 'main',
    }
  );
  assert.equal(mainRule.status, 201);

  const branchRule = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/calendar-rules',
    { ...branchOwnerHeaders, 'Idempotency-Key': 'analytics-calendar-same-raw-key' },
    {
      event_type: 'school_term',
      name: 'Branch B term',
      effective_from: '2027-02-01',
      effective_to: '2027-02-28',
    }
  );
  assert.equal(branchRule.status, 201);
  assert.equal((branchRule.json.rule as Record<string, unknown>).branch_id, 'branch_b');

  const branchRules = await apiReq(
    env,
    'GET',
    '/api/v2/analytics/calendar-rules',
    managerHeaders
  );
  assert.equal(branchRules.status, 200);
  const visibleRules = branchRules.json.calendar_rules as Array<Record<string, unknown>>;
  assert.ok(visibleRules.some((rule) => rule.name === 'Branch B term'));
  assert.ok(!visibleRules.some((rule) => rule.name === 'Main branch term'));
  assert.ok(visibleRules.every((rule) => rule.branch_id === 'branch_b' || rule.branch_id === '*'));

  const refreshDenied = await apiReq(
    env,
    'POST',
    '/api/v2/analytics/refresh',
    managerHeaders,
    {}
  );
  assert.equal(refreshDenied.status, 403);

  const revokeForeignKey = await apiReq(
    env,
    'POST',
    `/api/v2/analytics/api-keys/${String(mainKey.id)}/revoke`,
    { ...branchOwnerHeaders, 'Idempotency-Key': 'revoke-foreign-main-key' },
    {}
  );
  assert.equal(revokeForeignKey.status, 404);

  const revokeBranchKey = await apiReq(
    env,
    'POST',
    `/api/v2/analytics/api-keys/${String(branchKey.id)}/revoke`,
    { ...branchOwnerHeaders, 'Idempotency-Key': 'revoke-own-branch-key' },
    {}
  );
  assert.equal(revokeBranchKey.status, 200);
});
