import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import workerApp from '../worker/index.ts';

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function createSqliteD1Adapter(sqlite: DatabaseSync) {
  const queryLog: string[] = [];
  const wrapStmt = (sql: string, bound: unknown[] = []) => ({
    sql,
    bound,
    bind(...values: unknown[]) {
      return wrapStmt(sql, values);
    },
    async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
      queryLog.push(sql);
      const row = sqlite.prepare(sql).get(...(bound as never[])) as Record<string, unknown> | undefined;
      if (!row) return null;
      if (colName) return (row[colName] ?? null) as T;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
      queryLog.push(sql);
      const rows = sqlite.prepare(sql).all(...(bound as never[])) as Array<Record<string, unknown>>;
      return { results: rows.map((r) => ({ ...r }) as T) };
    },
    async run(): Promise<{ success: boolean; meta?: { changes?: number } }> {
      const info = sqlite.prepare(sql).run(...(bound as never[])) as { changes?: number };
      return { success: true, meta: { changes: Number(info?.changes ?? 0) } };
    },
  });

  return {
    prepare(sql: string) {
      return wrapStmt(sql, []);
    },
    async batch(statements: Array<ReturnType<typeof wrapStmt>>) {
      const results: Array<{ success: boolean; results?: unknown[]; meta?: { changes?: number } }> = [];
      for (const statement of statements) queryLog.push(statement.sql);
      sqlite.exec('BEGIN');
      try {
        for (const st of statements) {
          const isSelect = /^\s*(SELECT|WITH|PRAGMA)\b/i.test(st.sql);
          const hasReturning = /\bRETURNING\b/i.test(st.sql);
          if (isSelect || hasReturning) {
            const rows = sqlite.prepare(st.sql).all(...(st.bound as never[])) as Array<Record<string, unknown>>;
            results.push({ success: true, results: rows.map((r) => ({ ...r })) });
          } else {
            const info = sqlite.prepare(st.sql).run(...(st.bound as never[])) as { changes?: number };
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
    getQueryLog() {
      return [...queryLog];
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
  const shopName = `${opts.username} Enterprise`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Industrial Area',
    business_type: 'Building & Construction',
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
       VALUES (?, ?, ?, ?, 'Building & Construction', ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `ent_${opts.uid}`, nowIso, nowIso);
}

function seedSkuWithStock(
  sqlite: DatabaseSync,
  opts: {
    business_id: string;
    sku_id: string;
    sku_code: string;
    name: string;
    qty: number;
    cost_minor: number;
  }
) {
  const nowIso = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO vendor_skus (
        business_id, id, branch_id, sku_code, name, category, unit,
        cost_price_minor, sell_price_minor, reorder_level, published, rev, updated_at
      ) VALUES (?, ?, 'main', ?, ?, 'Materials', 'unit', ?, ?, 5, 1, 1, ?)`
    )
    .run(opts.business_id, opts.sku_id, opts.sku_code, opts.name, opts.cost_minor, opts.cost_minor * 2, nowIso);

  sqlite
    .prepare(
      `INSERT INTO vendor_stock_levels (
        business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
        safety_buffer, reorder_level, reserved_qty, rev, updated_at
      ) VALUES (?, ?, 'main', 'default', ?, ?, 0, 5, 0, 1, ?)`
    )
    .run(opts.business_id, opts.sku_id, opts.qty, opts.qty, nowIso);
}

async function callApi(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  urlPath: string,
  body?: unknown,
  idemKey?: string
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = idemKey || `ik_${crypto.randomUUID()}`;
  }
  const req = new Request(`https://example.test${urlPath}`, {
    method,
    headers,
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });
  const res = await workerApp.fetch(req, env);
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

test('E2E: Phase-2 switches, Fulfillment Pick->Pack->DN->Dispatch->POD, BOM->Production WIP->FG+Variances, Projects & Tenancy', async () => {
  const { sqlite, db, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_alpha', username: 'alpha', token: 'tok_alpha' });
  seedVendorTenant(sqlite, { uid: 'biz_beta', username: 'beta', token: 'tok_beta' });

  seedSkuWithStock(sqlite, {
    business_id: 'biz_alpha',
    sku_id: 'sku_steel',
    sku_code: 'STL-12',
    name: 'Steel Rod 12mm',
    qty: 100,
    cost_minor: 50_000, // KES 500
  });
  seedSkuWithStock(sqlite, {
    business_id: 'biz_alpha',
    sku_id: 'sku_gate',
    sku_code: 'GATE-STD',
    name: 'Fabricated Gate',
    qty: 0,
    cost_minor: 0,
  });

  // 1. Check seeded effective-dated rules are marked NEEDS_VERIFICATION
  const fulRules = await callApi(env, 'tok_alpha', 'GET', '/api/v2/fulfillment/rules');
  assert.equal(fulRules.status, 200);
  const ruleRows = (fulRules.data.rules || []) as Array<{ verification_status: string }>;
  assert.ok(ruleRows.length >= 2);
  assert.ok(ruleRows.every((r) => r.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Test Phase-2 engine switching: disable FULFILLMENT, verify write is blocked, re-enable
  const swOff = await callApi(env, 'tok_alpha', 'POST', '/api/v2/engines/switches', {
    engine_key: 'FULFILLMENT',
    enabled: false,
    vertical_id: 'Building & Construction',
  });
  assert.equal(swOff.status, 201);

  const blockedPick = await callApi(env, 'tok_alpha', 'POST', '/api/v2/fulfillment/pick-lists', {
    customer_name: 'Karanja Builders',
    lines: [{ sku_id: 'sku_steel', sku_code: 'STL-12', sku_name: 'Steel Rod 12mm', requested_qty: 5 }],
  });
  assert.equal(blockedPick.status, 403);
  assert.equal((blockedPick.data.error as { code: string }).code, 'ENGINE_DISABLED');

  const swOn = await callApi(env, 'tok_alpha', 'POST', '/api/v2/engines/switches', {
    engine_key: 'FULFILLMENT',
    enabled: true,
    verification_status: 'VERIFIED',
  });
  assert.equal(swOn.status, 201);

  // 3. Fulfillment Flow: Pick (with idempotency replay) -> Confirm -> Pack -> DN -> Dispatch (GIT) -> Deliver (COGS)
  const pickPayload = {
    customer_name: 'Karanja Builders',
    lines: [{ sku_id: 'sku_steel', sku_code: 'STL-12', sku_name: 'Steel Rod 12mm', requested_qty: 10 }],
  };
  const pick1 = await callApi(env, 'tok_alpha', 'POST', '/api/v2/fulfillment/pick-lists', pickPayload, 'idem_pick_1');
  assert.equal(pick1.status, 201);
  const pickId = (pick1.data.pick_list as { id: string }).id;

  const pickReplay = await callApi(env, 'tok_alpha', 'POST', '/api/v2/fulfillment/pick-lists', pickPayload, 'idem_pick_1');
  assert.equal(pickReplay.status, 200);
  assert.equal((pickReplay.data.pick_list as { id: string }).id, pickId);

  const pickListGet = await callApi(env, 'tok_alpha', 'GET', '/api/v2/fulfillment/pick-lists');
  const pickLineId = ((pickListGet.data.pick_lists as Array<{ lines: Array<{ id: string }> }>)[0].lines[0]).id;

  const confirmPick = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/fulfillment/pick-lists/${pickId}/confirm`,
    { lines: [{ line_id: pickLineId, picked_qty: 10 }] }
  );
  assert.equal(confirmPick.status, 200);
  assert.equal(confirmPick.data.status, 'PICKED');

  const packRes = await callApi(env, 'tok_alpha', 'POST', '/api/v2/fulfillment/pack-lists', {
    pick_list_id: pickId,
    package_count: 2,
  });
  assert.equal(packRes.status, 201);
  const packId = (packRes.data.pack_list as { id: string }).id;

  const dnRes = await callApi(env, 'tok_alpha', 'POST', '/api/v2/fulfillment/delivery-notes', {
    pick_list_id: pickId,
    pack_list_id: packId,
    recipient_name: 'Karanja Builders Site',
    delivery_address: 'Kiambu Rd',
  });
  assert.equal(dnRes.status, 201);
  const dnId = (dnRes.data.delivery_note as { id: string }).id;

  const dispRes = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/fulfillment/delivery-notes/${dnId}/dispatch`,
    { driver_name: 'Kamau', vehicle_reg: 'KDD 400B' }
  );
  assert.equal(dispRes.status, 200, JSON.stringify(dispRes.data));
  assert.equal(dispRes.data.total_cost_minor, 500_000);
  assert.ok(dispRes.data.dispatch_journal_id);

  // Tenancy check: biz_beta cannot dispatch/track biz_alpha's DN
  const crossTenantTrack = await callApi(
    env,
    'tok_beta',
    'POST',
    `/api/v2/fulfillment/delivery-notes/${dnId}/track`,
    { event_type: 'DELIVERED', signed_by: 'Hacker' }
  );
  assert.equal(crossTenantTrack.status, 404);

  const dlvRes = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/fulfillment/delivery-notes/${dnId}/track`,
    { event_type: 'DELIVERED', location_name: 'Kiambu Site', signed_by: 'Foreman Otieno' }
  );
  assert.equal(dlvRes.status, 200);
  assert.equal(dlvRes.data.status, 'DELIVERED');
  assert.ok(dlvRes.data.delivery_journal_id);

  // 3b. Return a two-line delivery with the same SKU; receipt valuation must accumulate both lines.
  const returnPick = await callApi(env, 'tok_alpha', 'POST', '/api/v2/fulfillment/pick-lists', {
    customer_name: 'Karanja Builders Return',
    lines: [
      { sku_id: 'sku_steel', sku_code: 'STL-12', sku_name: 'Steel Rod 12mm', requested_qty: 2 },
      { sku_id: 'sku_steel', sku_code: 'STL-12', sku_name: 'Steel Rod 12mm', requested_qty: 3 },
    ],
  }, 'idem_pick_return_batch');
  assert.equal(returnPick.status, 201);
  const returnPickId = (returnPick.data.pick_list as { id: string }).id;
  const returnPickGet = await callApi(env, 'tok_alpha', 'GET', '/api/v2/fulfillment/pick-lists');
  const returnPickRecord = (
    (returnPickGet.data.pick_lists as Array<{ id: string; lines: Array<{ id: string; requested_qty: number }> }>)
  ).find((pick) => pick.id === returnPickId);
  assert.ok(returnPickRecord);
  const returnConfirm = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/fulfillment/pick-lists/${returnPickId}/confirm`,
    {
      lines: returnPickRecord!.lines.map((line) => ({
        line_id: line.id,
        picked_qty: line.requested_qty,
      })),
    }
  );
  assert.equal(returnConfirm.status, 200);
  const returnPack = await callApi(env, 'tok_alpha', 'POST', '/api/v2/fulfillment/pack-lists', {
    pick_list_id: returnPickId,
    package_count: 1,
  });
  assert.equal(returnPack.status, 201);
  const returnPackId = (returnPack.data.pack_list as { id: string }).id;
  const returnDn = await callApi(env, 'tok_alpha', 'POST', '/api/v2/fulfillment/delivery-notes', {
    pick_list_id: returnPickId,
    pack_list_id: returnPackId,
    recipient_name: 'Karanja Builders Return',
    delivery_address: 'Kiambu Rd',
  });
  assert.equal(returnDn.status, 201);
  const returnDnId = (returnDn.data.delivery_note as { id: string }).id;
  const returnDispatch = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/fulfillment/delivery-notes/${returnDnId}/dispatch`,
    { driver_name: 'Kamau', vehicle_reg: 'KDD 400B' }
  );
  assert.equal(returnDispatch.status, 200);
  const stockBeforeReturn = Number(
    (sqlite.prepare(
      `SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_alpha' AND sku_id = 'sku_steel'`
    ).get() as { qty: number }).qty
  );
  const returnReadStart = db.getQueryLog().length;
  const returnTrack = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/fulfillment/delivery-notes/${returnDnId}/track`,
    { event_type: 'RETURNED', location_name: 'Kiambu Depot' }
  );
  assert.equal(returnTrack.status, 200, JSON.stringify(returnTrack.data));
  const returnReadSql = db.getQueryLog().slice(returnReadStart);
  assert.equal(
    returnReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus\s+WHERE business_id = \? AND id IN \(/i.test(sql)).length,
    1,
    'return valuation should prefetch the distinct SKU set once'
  );
  assert.equal(
    returnReadSql.filter((sql) => /SELECT id, category, cost_price_minor FROM vendor_skus WHERE business_id = \? AND id = \? LIMIT 1/i.test(sql)).length,
    0,
    'return valuation must not read SKU metadata once per returned line'
  );
  const stockAfterReturn = Number(
    (sqlite.prepare(
      `SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_alpha' AND sku_id = 'sku_steel'`
    ).get() as { qty: number }).qty
  );
  assert.equal(stockAfterReturn, stockBeforeReturn + 5, 'both returned lines for the same SKU must be received');

  // 4. BOM & Production Order Flow: Raw (1300) -> WIP (1345) -> FG (1300) + Cost Variances (5112)
  const bomRes = await callApi(env, 'tok_alpha', 'POST', '/api/v2/manufacturing/boms', {
    name: 'Fabricated Gate BOM',
    finished_sku_id: 'sku_gate',
    finished_sku_code: 'GATE-STD',
    finished_sku_name: 'Fabricated Gate',
    output_qty: 1,
    components: [
      {
        material_sku_id: 'sku_steel',
        material_sku_code: 'STL-12',
        material_sku_name: 'Steel Rod 12mm',
        qty_per_batch_milli: 2000, // 2 rods per gate
        std_unit_cost_minor: 50_000,
      },
    ],
    operations: [
      {
        operation_name: 'Welding',
        std_hours_milli: 2000, // 2 hrs
        labour_rate_minor_per_hr: 50_000, // 500 KES/hr -> std labour 1000 KES/unit
      },
    ],
  });
  assert.equal(bomRes.status, 201);
  const bomId = (bomRes.data.bom as { id: string }).id;

  const poRes = await callApi(env, 'tok_alpha', 'POST', '/api/v2/manufacturing/production-orders', {
    bom_id: bomId,
    planned_qty: 5, // 10 rods required
  });
  assert.equal(poRes.status, 201);
  const proId = (poRes.data.production_order as { id: string }).id;

  const issRes = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/manufacturing/production-orders/${proId}/issue-materials`,
    {}
  );
  assert.equal(issRes.status, 200);
  assert.equal(issRes.data.issued_cost_minor, 500_000); // 10 rods * 50,000

  const labRes = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/manufacturing/production-orders/${proId}/record-labour`,
    {
      staff_name: 'Welder Team',
      operation_name: 'Welding',
      actual_hours_milli: 11_000, // 11 hrs vs 10 std hrs -> unfavourable variance
      actual_rate_minor: 50_000,
    }
  );
  assert.equal(labRes.status, 201);
  assert.equal(labRes.data.labour_cost_minor, 550_000);

  const completionQueryStart = db.getQueryLog().length;
  const compRes = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/manufacturing/production-orders/${proId}/complete`,
    { produced_qty: 5, post_variance: true }
  );
  assert.equal(compRes.status, 200);
  const completionQueries = db.getQueryLog().slice(completionQueryStart);
  const completionPeriodReads = completionQueries.filter((sql) =>
    /FROM accounting_periods\\s+WHERE business_id = \\? AND period_ym IN/i.test(sql)
  );
  const completionDuplicateBatchReads = completionQueries.filter((sql) =>
    /SELECT idempotency_key FROM journal_entries\\s+WHERE business_id = \\? AND idempotency_key IN/i.test(sql)
  );
  const completionDuplicateSingleReads = completionQueries.filter((sql) =>
    /SELECT id FROM journal_entries\\s+WHERE business_id = \\? AND idempotency_key = \\?/i.test(sql)
  );
  assert.equal(completionPeriodReads.length, 1, 'completion and variance journals should share one period read');
  assert.equal(completionDuplicateBatchReads.length, 1, 'completion and variance keys should be checked together');
  assert.equal(completionDuplicateSingleReads.length, 0, 'completion should not issue per-journal duplicate reads');
  assert.equal(compRes.data.status, 'COMPLETED');
  assert.equal(compRes.data.finished_goods_value_minor, 1_000_000); // 500k mat + 500k std lab
  assert.equal((compRes.data.variances as { total_variance_minor: number }).total_variance_minor, 50_000);
  assert.ok(compRes.data.variance_journal_id);

  // Verify stock updated: sku_steel started 100, -10 fulfilled, -10 manufacturing = 80; sku_gate = 5
  const steelRow = sqlite
    .prepare(`SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_alpha' AND sku_id = 'sku_steel'`)
    .get() as { qty: number };
  assert.equal(steelRow.qty, 80);
  const gateRow = sqlite
    .prepare(`SELECT qty FROM vendor_stock_levels WHERE business_id = 'biz_alpha' AND sku_id = 'sku_gate'`)
    .get() as { qty: number };
  assert.equal(gateRow.qty, 5);

  // 5. Projects Flow: Budgets, Milestones + Billing, Material & Labour Costs, Profitability & WIP->COGS
  const prjRes = await callApi(env, 'tok_alpha', 'POST', '/api/v2/projects', {
    name: 'Perimeter Gate Install',
    customer_name: 'Savannah Estates',
    contract_revenue_minor: 2_000_000,
    budget_material_minor: 500_000,
    budget_labour_minor: 400_000,
    milestones: [{ title: 'Handover & Commissioning', billing_amount_minor: 1_200_000 }],
  });
  assert.equal(prjRes.status, 201);
  const prjId = (prjRes.data.project as { id: string }).id;

  const prjList = await callApi(env, 'tok_alpha', 'GET', '/api/v2/projects');
  const milestoneId = (
    (prjList.data.projects as Array<{ milestones: Array<{ id: string }> }>)[0].milestones[0]
  ).id;

  const billMs = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/projects/${prjId}/milestones/${milestoneId}/bill`,
    {}
  );
  assert.equal(billMs.status, 200);
  assert.equal(billMs.data.billed_amount_minor, 1_200_000);

  const prjMat = await callApi(env, 'tok_alpha', 'POST', `/api/v2/projects/${prjId}/costs`, {
    entry_type: 'MATERIAL',
    sku_id: 'sku_steel',
    qty_milli: 4000, // 4 rods
    description: 'Site anchor steel',
  });
  assert.equal(prjMat.status, 201);
  assert.equal(prjMat.data.amount_minor, 200_000);

  const prjLab = await callApi(env, 'tok_alpha', 'POST', `/api/v2/projects/${prjId}/costs`, {
    entry_type: 'LABOUR',
    hours_milli: 10_000,
    unit_cost_minor: 30_000,
    description: 'Site crew installation',
  });
  assert.equal(prjLab.status, 201);
  assert.equal(prjLab.data.amount_minor, 300_000);

  const prjProf = await callApi(env, 'tok_alpha', 'GET', `/api/v2/projects/${prjId}/profitability`);
  assert.equal(prjProf.status, 200);
  const summary = prjProf.data.profitability as Record<string, unknown>;
  assert.equal(summary.actual_total_cost_minor, 500_000);
  assert.equal(summary.billed_revenue_minor, 1_200_000);
  assert.equal(summary.gross_profit_billed_minor, 700_000);

  const cogsRes = await callApi(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/projects/${prjId}/recognize-cogs`,
    { close_project: true }
  );
  assert.equal(cogsRes.status, 200);
  assert.equal(cogsRes.data.recognized_cogs_minor, 500_000);
  assert.equal(cogsRes.data.status, 'COMPLETED');

  // 6. Verify ALL posted journals for biz_alpha are strictly balanced in integer minor units
  const unbalanced = sqlite
    .prepare(
      `SELECT id FROM journal_entries
       WHERE business_id = 'biz_alpha' AND total_debit_minor != total_credit_minor`
    )
    .all();
  assert.equal(unbalanced.length, 0);

  const glCheck = await callApi(env, 'tok_alpha', 'POST', '/api/v2/accounting/integrity/check', {});
  assert.equal(glCheck.status, 200, JSON.stringify(glCheck.data));

  // Duplicate SKU lines must consume one request-scoped availability balance.
  seedSkuWithStock(sqlite, {
    business_id: 'biz_alpha',
    sku_id: 'sku_duplicate_pick',
    sku_code: 'DUP-PICK',
    name: 'Duplicate Pick Test SKU',
    qty: 100,
    cost_minor: 1_000,
  });
  const duplicatePick = await callApi(
    env,
    'tok_alpha',
    'POST',
    '/api/v2/fulfillment/pick-lists',
    {
      customer_name: 'Duplicate Demand Test',
      lines: [
        { sku_id: 'sku_duplicate_pick', requested_qty: 60 },
        { sku_id: 'sku_duplicate_pick', requested_qty: 50 },
      ],
    },
    'idem_duplicate_pick_lines'
  );
  assert.equal(duplicatePick.status, 201, JSON.stringify(duplicatePick.data));
  const duplicatePickId = (duplicatePick.data.pick_list as { id: string }).id;
  const duplicateReservations = sqlite.prepare(
    `SELECT COUNT(*) AS count FROM stock_reservations
     WHERE business_id = 'biz_alpha' AND reference_id = ? AND status = 'ACTIVE'`
  ).get(duplicatePickId) as { count: number };
  assert.equal(duplicateReservations.count, 1);
  const duplicateStock = sqlite.prepare(
    `SELECT qty, reserved_qty FROM vendor_stock_levels
     WHERE business_id = 'biz_alpha' AND sku_id = 'sku_duplicate_pick'
       AND branch_id = 'main' AND warehouse_id = 'default'`
  ).get() as { qty: number; reserved_qty: number };
  assert.equal(duplicateStock.qty, 100);
  assert.equal(duplicateStock.reserved_qty, 60);

  assert.equal(glCheck.data.status, 'OK');
});


test('fulfillment pick-list stock reservation prefetches distinct SKUs and updates availability in order', () => {
  const source = readFileSync(new URL('../worker/modules/fulfillment/routes.ts', import.meta.url), 'utf8');
  const start = source.indexOf("router.post('/api/v2/fulfillment/pick-lists'");
  const end = source.indexOf("router.post('/api/v2/fulfillment/pick-lists/:id/confirm'", start);
  const handler = source.slice(start, end);
  assert.ok(handler.includes('loadPickListStockRows'));
  assert.ok(handler.includes('normalizedLines.map((line) => line.skuId)'));
  assert.ok(handler.includes('stockBySku.set(skuId'));
  assert.ok(!handler.includes('SELECT qty, reserved_qty FROM vendor_stock_levels'));
});
