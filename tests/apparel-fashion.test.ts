import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  aggregateMultiLocationVariantStock,
  assertCanDecideStockAdjustment,
  buildCustomOrderCompletionJournal,
  buildCustomOrderDepositJournal,
  buildFashionRepairJournal,
  buildFashionStockAdjustmentJournal,
  buildReservationDepositJournal,
  computeSizeLevelSellThroughReport,
  evaluateHighValueAdjustmentControl,
  expandBulkGridVariants,
  resolveActiveMarkdownPriceMinor,
} from '../src/shared/apparelFashion/engine.ts';
import type { FashionMarkdownScheduleRecord } from '../src/shared/apparelFashion/types.ts';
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

function createMemoryR2Bucket() {
  const objects = new Map<string, { body: Uint8Array; httpMetadata?: Record<string, string> }>();
  return {
    objects,
    async put(key: string, value: ArrayBuffer | ArrayBufferView | string, opts?: { httpMetadata?: Record<string, string> }) {
      const bytes =
        typeof value === 'string'
          ? new TextEncoder().encode(value)
          : value instanceof ArrayBuffer
            ? new Uint8Array(value)
            : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
      objects.set(key, { body: bytes, httpMetadata: opts?.httpMetadata });
      return { key, size: bytes.byteLength };
    },
    async get(key: string) {
      const found = objects.get(key);
      if (!found) return null;
      return {
        key,
        body: new Blob([found.body.slice().buffer]).stream(),
        size: found.body.byteLength,
        httpMetadata: found.httpMetadata || {},
        async arrayBuffer() {
          return found.body.slice().buffer;
        },
      };
    },
    async delete(key: string) {
      objects.delete(key);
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
  const r2 = createMemoryR2Bucket();
  const env = { DB: db, VAULT_R2: r2 } as unknown as Parameters<typeof workerApp.fetch>[1];
  return { sqlite, db, r2, env };
}

function seedFashionTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string; businessType?: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Atelier`;
  const bizType = opts.businessType || 'Fashion';
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: bizType,
    tax_regime: 'vat_registered',
    branch_ids: ['main', 'br_karen'],
  });
  const paidUntil = new Date(Date.now() + 90 * 86_400_000).toISOString();
  const statePayload = JSON.stringify({
    skus: [
      {
        id: 'sku_blazer_01',
        sku_code: 'BLZ-01',
        item_name: 'Linen Blazer',
        category: bizType,
        cost_price: 4500,
        sell_price: 8500,
        units_remaining: 20,
      },
      {
        id: 'sku_ring_01',
        sku_code: 'RNG-18K',
        item_name: '18K Tanzanite Solitaire Ring',
        category: 'Fashion',
        cost_price: 95000,
        sell_price: 165000,
        units_remaining: 2,
      },
    ],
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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `ent_${opts.uid}`, bizType, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
       VALUES (?, 'main', ?, 'MAIN', 'Westlands Flagship', 1, 1, ?, ?),
              (?, 'br_karen', ?, 'KRN', 'Karen Boutique', 0, 1, ?, ?)`
    )
    .run(
      opts.uid,
      `ent_${opts.uid}`,
      nowIso,
      nowIso,
      opts.uid,
      `ent_${opts.uid}`,
      nowIso,
      nowIso
    );
}

async function apiCall(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: 'GET' | 'POST',
  pathname: string,
  body?: unknown,
  idemKey?: string
) {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = idemKey || `idem_${crypto.randomUUID()}`;
  }
  const res = await workerApp.fetch(
    new Request(`https://maze.local${pathname}`, {
      method,
      headers,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
    }),
    env
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

test('pure engine: 2D size x colour expansion, multi-location stock, markdown priority & sell-through', () => {
  const expandedMain = expandBulkGridVariants({
    business_id: 'biz_1',
    branch_id: 'main',
    sku_id: 'sku_dress',
    sku_code: 'DRS-LINEN',
    style: 'Resort Maxi',
    season: 'SS26',
    collection_id: 'col_ss26',
    cells: [
      { size: 'S', colour: 'Ivory', qty: 4, price_override_minor: 650_000 },
      { size: 'M', colour: 'Ivory', qty: 8, price_override_minor: 650_000 },
      { size: 'M', colour: 'Emerald', qty: 3, price_override_minor: 650_000 },
    ],
  });
  assert.equal(expandedMain.length, 3);
  assert.equal(expandedMain[0]?.variant_code, 'DRS-LINEN-S-IVORY');

  const expandedBranch = expandBulkGridVariants({
    business_id: 'biz_1',
    branch_id: 'br_karen',
    sku_id: 'sku_dress',
    sku_code: 'DRS-LINEN',
    style: 'Resort Maxi',
    season: 'SS26',
    collection_id: 'col_ss26',
    cells: [{ size: 'M', colour: 'Ivory', qty: 5, reorder_level: 2 }],
  });
  expandedBranch[0].reserved_qty = 2;

  const multi = aggregateMultiLocationVariantStock([...expandedMain, ...expandedBranch]);
  const mIvory = multi.find((r) => r.size === 'M' && r.colour === 'Ivory');
  assert.ok(mIvory);
  assert.equal(mIvory.total_on_hand, 13);
  assert.equal(mIvory.total_reserved, 2);
  assert.equal(mIvory.total_available, 11);
  assert.equal(mIvory.branches.length, 2);

  // Markdown resolution: VARIANT beats COLLECTION beats CATEGORY
  const schedules: FashionMarkdownScheduleRecord[] = [
    {
      id: 'md_col',
      business_id: 'biz_1',
      branch_id: '*',
      rule_name: 'SS26 Mid-Season 20%',
      scope_type: 'COLLECTION',
      collection_id: 'col_ss26',
      markdown_type: 'PERCENT_BPS',
      discount_bps: 2000,
      effective_from: '2026-03-01',
      effective_to: '2026-04-30',
      status: 'ACTIVE',
      applied_count: 0,
      created_at: '2026-03-01T00:00:00Z',
      updated_at: '2026-03-01T00:00:00Z',
    },
    {
      id: 'md_var',
      business_id: 'biz_1',
      branch_id: 'main',
      rule_name: 'Size S Ivory Special',
      scope_type: 'VARIANT',
      sku_id: 'sku_dress',
      variant_id: expandedMain[0].id,
      markdown_type: 'FIXED_PRICE_MINOR',
      discount_bps: 0,
      promo_price_minor: 450_000,
      effective_from: '2026-03-05',
      effective_to: '2026-03-31',
      status: 'ACTIVE',
      applied_count: 0,
      created_at: '2026-03-05T00:00:00Z',
      updated_at: '2026-03-05T00:00:00Z',
    },
  ];

  const varPromo = resolveActiveMarkdownPriceMinor({
    base_price_minor: 650_000,
    schedules,
    sku_id: 'sku_dress',
    variant_id: expandedMain[0].id,
    collection_id: 'col_ss26',
    branch_id: 'main',
    as_of_date: '2026-03-10',
  });
  assert.equal(varPromo.effective_price_minor, 450_000);
  assert.equal(varPromo.discount_minor, 200_000);
  assert.equal(varPromo.applied_schedule?.id, 'md_var');

  // Size-level sell-through report
  const report = computeSizeLevelSellThroughReport({
    as_of_date: '2026-03-10',
    variants: [...expandedMain, ...expandedBranch],
    collections: [
      {
        id: 'col_ss26',
        business_id: 'biz_1',
        branch_id: 'main',
        collection_code: 'SS26',
        name: 'Safari Linen',
        season_name: 'SS26',
        year: 2026,
        target_sell_through_bps: 7500,
        status: 'ACTIVE',
        created_at: '2026-03-01T00:00:00Z',
        updated_at: '2026-03-01T00:00:00Z',
      },
    ],
    sales_lines: [
      {
        sku_id: 'sku_dress',
        variant_id: expandedMain[1].id,
        size: 'M',
        colour: 'Ivory',
        qty: 7,
        revenue_minor: 4_550_000,
      },
    ],
  });
  assert.equal(report.total_sold_qty, 7);
  assert.equal(report.total_on_hand_qty, 20);
  const sizeM = report.by_size.find((b) => b.key === 'M');
  assert.ok(sizeM);
  assert.equal(sizeM.sold_qty, 7);
  assert.equal(sizeM.on_hand_qty, 16);
});

test('pure engine: balanced GL journals & high-value approval segregation of duties', () => {
  const assertBalanced = (lines: Array<{ debit_minor?: number; credit_minor?: number }>) => {
    const dr = lines.reduce((s, l) => s + Number(l.debit_minor || 0), 0);
    const cr = lines.reduce((s, l) => s + Number(l.credit_minor || 0), 0);
    assert.ok(dr > 0);
    assert.equal(dr, cr);
  };

  const j1 = buildCustomOrderDepositJournal({
    business_id: 'biz_1',
    entry_date: '2026-03-10',
    order: {
      id: 'fco_1',
      order_no: 'CUS-001',
      customer_name: 'Amina Wanjiku',
      deposit_paid_minor: 1_500_000,
      payment_method: 'mpesa',
    },
  });
  assertBalanced(j1.lines);
  assert.equal(j1.lines[0].account_code, '1020');
  assert.equal(j1.lines[1].account_code, '2320');

  const j2 = buildCustomOrderCompletionJournal({
    business_id: 'biz_1',
    entry_date: '2026-03-20',
    order: {
      id: 'fco_1',
      order_no: 'CUS-001',
      customer_name: 'Amina Wanjiku',
      quoted_total_minor: 3_500_000,
      deposit_paid_minor: 1_500_000,
      payment_method: 'mpesa',
    },
    final_payment_method: 'bank',
  });
  assertBalanced(j2.lines);

  const j3 = buildFashionRepairJournal({
    business_id: 'biz_1',
    entry_date: '2026-03-21',
    repair: {
      id: 'frep_1',
      repair_no: 'JRP-001',
      customer_name: 'Brian Ochieng',
      parts_cost_minor: 80_000,
      labour_charge_minor: 250_000,
      tax_minor: 52_800,
      total_charge_minor: 330_000,
      payment_method: 'cash',
    },
  });
  assertBalanced(j3.lines);

  const j4 = buildReservationDepositJournal({
    business_id: 'biz_1',
    entry_date: '2026-03-22',
    reservation: {
      id: 'fres_1',
      reservation_no: 'HOLD-001',
      customer_name: 'Faith Muthoni',
      deposit_minor: 500_000,
      payment_method: 'mpesa',
    },
  });
  assertBalanced(j4.lines);

  const j5 = buildFashionStockAdjustmentJournal({
    business_id: 'biz_1',
    entry_date: '2026-03-23',
    adjustment: {
      id: 'fadj_1',
      adjustment_no: 'ADJ-001',
      item_name: '18K Solitaire Ring',
      qty_delta: -1,
      total_value_minor: 9_500_000,
      reason_code: 'SHRINKAGE',
    },
  });
  assert.ok(j5);
  assertBalanced(j5.lines);

  const ctrl = evaluateHighValueAdjustmentControl({
    qty_delta: -1,
    unit_value_minor: 9_500_000,
    is_high_value_spec: true,
    threshold_minor: 2_500_000,
  });
  assert.equal(ctrl.requires_approval, true);
  assert.equal(ctrl.initial_status, 'PENDING_APPROVAL');

  assert.throws(
    () =>
      assertCanDecideStockAdjustment({
        adjustment: { status: 'PENDING_APPROVAL', requested_by: 'user_a' },
        approver_uid: 'user_a',
      }),
    /SELF_APPROVAL_BLOCKED|cannot approve/i
  );
});

test('worker integration: apparel size grid, R2 cert upload, specs, bespoke orders, repairs, reservations, high-value control & tenancy isolation', async () => {
  const { sqlite, r2, env } = createMigratedTestEnv();
  const tokA = 'tok_fashion_a_111';
  const tokB = 'tok_fashion_b_222';
  seedFashionTenant(sqlite, { uid: 'biz_fash_a', username: 'atelier_a', token: tokA });
  seedFashionTenant(sqlite, { uid: 'biz_fash_b', username: 'atelier_b', token: tokB });

  // 1. Bootstrap seeds NEEDS_VERIFICATION policy rows
  const boot = await apiCall(env, tokA, 'GET', '/api/v2/apparel-fashion/bootstrap');
  assert.equal(boot.status, 200);
  const policies = boot.data.policies as Array<{ verification_status: string }>;
  assert.ok(policies.length >= 4);
  assert.ok(policies.every((p) => p.verification_status === 'NEEDS_VERIFICATION'));

  // 2. Create Collection + 2D Size x Colour Bulk Grid across two branches
  const colRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/collections', {
    collection_code: 'SS26',
    name: 'Nairobi Resort 2026',
    season_name: 'Spring / Summer 2026',
    year: 2026,
    status: 'ACTIVE',
  });
  assert.equal(colRes.status, 201);
  const collectionId = (colRes.data.collection as { id: string }).id;

  const gridMain = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/variants/bulk-grid', {
    branch_id: 'main',
    sku_id: 'sku_blazer_01',
    sku_code: 'BLZ-01',
    collection_id: collectionId,
    style: 'Double-Breasted',
    season: 'SS26',
    cells: [
      { size: 'M', colour: 'Charcoal', qty: 6, price_override_minor: 850_000, reorder_level: 2 },
      { size: 'L', colour: 'Charcoal', qty: 4, price_override_minor: 850_000, reorder_level: 2 },
    ],
  });
  assert.equal(gridMain.status, 201);
  const mainVariants = gridMain.data.variants as Array<{ id: string }>;
  assert.equal(mainVariants.length, 2);

  const gridKaren = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/variants/bulk-grid', {
    branch_id: 'br_karen',
    sku_id: 'sku_blazer_01',
    sku_code: 'BLZ-01',
    collection_id: collectionId,
    cells: [{ size: 'M', colour: 'Charcoal', qty: 3, price_override_minor: 850_000 }],
  });
  assert.equal(gridKaren.status, 201);

  // 3. Markdown schedule creation
  const mdRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/markdowns', {
    rule_name: 'Resort End-of-Season 15%',
    scope_type: 'COLLECTION',
    collection_id: collectionId,
    markdown_type: 'PERCENT_BPS',
    discount_bps: 1500,
    effective_from: '2026-01-01',
    effective_to: '2026-12-31',
    status: 'ACTIVE',
  });
  assert.equal(mdRes.status, 201);

  // 4. R2 Document Upload (GIA Certificate PDF) + Jewellery Spec + Insurance Valuation
  const pdfStub = Buffer.from('%PDF-1.4 GIA Certificate 246810').toString('base64');
  const uploadRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/documents/upload', {
    filename: 'GIA-246810.pdf',
    linked_entity: 'jewellery_cert',
    data_url: `data:application/pdf;base64,${pdfStub}`,
  });
  assert.equal(uploadRes.status, 201);
  assert.equal(uploadRes.data.storage_backend, 'r2');
  assert.ok(r2.objects.size >= 1);
  const docRecord = uploadRes.data.document as { id: string; r2_key: string };

  const specRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/specs', {
    sku_id: 'sku_ring_01',
    material_type: '18K Yellow Gold & Tanzanite',
    metal_type: '18K Gold',
    metal_purity_karat: '750 / 18K',
    precious_metal_weight_g: 6.45,
    gemstone_type: 'Tanzanite',
    gemstone_carat: 2.1,
    gemstone_cut_clarity: 'Oval / VVS1',
    hallmark_no: 'HM-KNY-2026-09',
    certificate_no: 'GIA-246810',
    certificate_issuer: 'GIA',
    certificate_doc_id: docRecord.id,
    certificate_r2_key: docRecord.r2_key,
    appraised_value_minor: 16_500_000,
    is_high_value: true,
  });
  assert.equal(specRes.status, 201);

  const valRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/valuations', {
    sku_id: 'sku_ring_01',
    serial_or_cert_no: 'GIA-246810',
    valuation_date: '2026-03-01',
    appraised_value_minor: 16_500_000,
    insured_value_minor: 18_000_000,
    appraiser_name: 'Nairobi Gemological Lab',
    insurer_name: 'Jubilee Jewel Block',
    policy_no: 'POL-JWL-881',
    policy_expiry_date: '2027-03-01',
    valuation_doc_id: docRecord.id,
    r2_key: docRecord.r2_key,
  });
  assert.equal(valRes.status, 201);

  // 5. Custom order with measurements + deposit -> GL journal verified
  const cusRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/custom-orders', {
    customer_name: 'Wanjiku Kamau',
    customer_phone: '0712345678',
    garment_or_piece_type: 'Bespoke Bridal Ring Setting',
    measurements_json: { ring_size: 'M', band_width_mm: '2.2' },
    quoted_total_minor: 4_500_000,
    deposit_paid_minor: 2_000_000,
    payment_method: 'mpesa',
    due_date: '2026-04-15',
  });
  assert.equal(cusRes.status, 201);
  const customOrderId = (cusRes.data.custom_order as { id: string }).id;

  const settleRes = await apiCall(
    env,
    tokA,
    'POST',
    `/api/v2/apparel-fashion/custom-orders/${customOrderId}/settle`,
    { payment_method: 'bank' }
  );
  assert.equal(settleRes.status, 200);

  // 6. Repair order & Reservation hold + release
  const repRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/repairs', {
    customer_name: 'Kevin Mwangi',
    item_description: '18K Chain Clasp & Rhodium Polish',
    service_type: 'Clasp Replacement + Polish',
    metal_weight_in_g: 14.2,
    parts_cost_minor: 120_000,
    labour_charge_minor: 350_000,
    total_charge_minor: 470_000,
    payment_method: 'mpesa',
  });
  assert.equal(repRes.status, 201);
  const repairId = (repRes.data.repair as { id: string }).id;

  const repDone = await apiCall(
    env,
    tokA,
    'POST',
    `/api/v2/apparel-fashion/repairs/${repairId}/complete`,
    { metal_weight_out_g: 14.15, payment_method: 'mpesa' }
  );
  assert.equal(repDone.status, 200);

  const resvRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/reservations', {
    branch_id: 'main',
    customer_name: 'Grace Njeri',
    sku_id: 'sku_blazer_01',
    variant_id: mainVariants[0].id,
    item_name: 'Linen Blazer M/Charcoal',
    qty: 2,
    reserved_price_minor: 850_000,
    deposit_minor: 300_000,
    payment_method: 'mpesa',
    expires_at: '2026-04-30',
  });
  assert.equal(resvRes.status, 201);
  const resvId = (resvRes.data.reservation as { id: string }).id;

  const cancelResv = await apiCall(
    env,
    tokA,
    'POST',
    `/api/v2/apparel-fashion/reservations/${resvId}/status`,
    { status: 'CANCELLED' }
  );
  assert.equal(cancelResv.status, 200);

  // 7. High-value stock adjustment requires supervisor approval & blocks self-approval
  const adjRes = await apiCall(env, tokA, 'POST', '/api/v2/apparel-fashion/stock-adjustments', {
    sku_id: 'sku_ring_01',
    item_name: '18K Tanzanite Solitaire Ring',
    qty_delta: -1,
    unit_value_minor: 16_500_000,
    reason_code: 'AUDIT_COUNT',
  });
  assert.equal(adjRes.status, 201);
  const adjRecord = adjRes.data.adjustment as { id: string; status: string; requires_approval: boolean };
  assert.equal(adjRecord.requires_approval, true);
  assert.equal(adjRecord.status, 'PENDING_APPROVAL');

  const selfApprove = await apiCall(
    env,
    tokA,
    'POST',
    `/api/v2/apparel-fashion/stock-adjustments/${adjRecord.id}/decide`,
    { decision: 'APPROVE' }
  );
  assert.equal(selfApprove.status, 403);

  // 8. Tenancy isolation & multi-location aggregation verification
  const bootA = await apiCall(env, tokA, 'GET', '/api/v2/apparel-fashion/bootstrap');
  assert.equal(bootA.status, 200);
  const multiA = bootA.data.multi_location as Array<{ variant_code: string; branches: unknown[] }>;
  assert.ok(multiA.some((m) => m.branches.length === 2));

  const bootB = await apiCall(env, tokB, 'GET', '/api/v2/apparel-fashion/bootstrap');
  assert.equal(bootB.status, 200);
  assert.equal((bootB.data.collections as unknown[]).length, 0);
  assert.equal((bootB.data.jewellery_specs as unknown[]).length, 0);
  assert.equal((bootB.data.stock_adjustments as unknown[]).length, 0);
});
