import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import type { Env } from '../worker/index.ts';
import { loadSkuValuationStates } from '../worker/modules/_shared/skuValuationBatch.ts';
import { issueSkuStockForOperations, issueSkuStockForOperationsBatch } from '../worker/modules/_shared/operationsCommon.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';

test('bulk SKU valuation loader uses a fixed six-read set-based plan and preserves per-SKU state', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const nowIso = '2026-12-19T00:00:00.000Z';

  sqlite.prepare(
    `INSERT INTO vendor_skus (
      business_id, id, branch_id, sku_code, name, category, unit,
      cost_price_minor, sell_price_minor, tax_ty_cd, updated_at
    ) VALUES
      ('biz_valuation_batch', 'sku_layered', 'main', 'LAYERED', 'Layered SKU', 'Pantry', 'unit', 900, 1500, 'NONE', ?),
      ('biz_valuation_batch', 'sku_legacy', 'main', 'LEGACY', 'Legacy SKU', 'General', 'unit', 2000, 2500, 'NONE', ?)`
  ).run(nowIso, nowIso);

  sqlite.prepare(
    `INSERT INTO vendor_stock_levels (
      business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, reorder_level, updated_at
    ) VALUES
      ('biz_valuation_batch', 'sku_layered', 'main', 'default', 10, 10, 1, ?),
      ('biz_valuation_batch', 'sku_legacy', 'main', 'default', 5, 5, 1, ?)`
  ).run(nowIso, nowIso);

  sqlite.prepare(
    `INSERT INTO inventory_valuation_policies (
      id, business_id, category, method, effective_from, verification_status,
      created_at, updated_at
    ) VALUES ('policy_pantry', 'biz_valuation_batch', 'Pantry', 'FIFO', '2026-01-01', 'VERIFIED', ?, ?)`
  ).run(nowIso, nowIso);

  sqlite.prepare(
    `INSERT INTO inventory_cost_layers (
      id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
      receipt_date, seq, source_type, source_id, unit_cost_minor,
      original_qty, remaining_qty, remaining_value_minor, status, created_at, updated_at
    ) VALUES (
      'layer_sku_layered', 'biz_valuation_batch', 'main', 'default', 'sku_layered',
      'Pantry', 'FIFO', '2026-12-01', 1, 'OPENING_BALANCE', 'opening_layered',
      1200, 10, 10, 12000, 'ACTIVE', ?, ?
    )`
  ).run(nowIso, nowIso);

  const adapter = createSqliteD1Adapter(sqlite);
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      queries.push(sql);
      return adapter.prepare(sql);
    },
  } as unknown as Env['DB'];

  try {
    const loaded = await loadSkuValuationStates(db, {
      businessId: 'biz_valuation_batch',
      branchId: 'main',
      warehouseId: 'default',
      skuIds: ['sku_layered', 'sku_legacy', 'sku_layered'],
      asOfDate: '2026-12-19',
    });

    assert.equal(queries.length, 6, 'one set-based query for each valuation dataset');
    assert.equal(loaded.size, 2, 'duplicate SKU IDs are deduplicated');
    assert.equal(loaded.get('sku_layered')?.state.method, 'FIFO');
    assert.equal(loaded.get('sku_layered')?.state.qty_on_hand, 10);
    assert.equal(loaded.get('sku_layered')?.state.avg_unit_cost_minor, 1200);
    assert.equal(loaded.get('sku_layered')?.state.next_seq, 2);
    assert.equal(loaded.get('sku_legacy')?.state.qty_on_hand, 5);
    assert.equal(loaded.get('sku_legacy')?.state.avg_unit_cost_minor, 2000);
  } finally {
    sqlite.close();
  }
});

test('bulk SKU valuation loader rejects missing SKUs with the existing domain error', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const adapter = createSqliteD1Adapter(sqlite);
  try {
    await assert.rejects(
      () => loadSkuValuationStates(adapter as unknown as Env['DB'], {
        businessId: 'biz_missing_valuation',
        branchId: 'main',
        warehouseId: 'default',
        skuIds: ['missing_sku'],
        asOfDate: '2026-12-19',
        requireSku: true,
      }),
      (error: unknown) =>
        error instanceof Error &&
        'code' in error &&
        (error as { code: string }).code === 'SKU_NOT_FOUND'
    );
  } finally {
    sqlite.close();
  }
});


test('batch SKU issue loads valuation datasets once and applies repeated SKU issues sequentially', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const nowIso = '2026-12-19T00:00:00.000Z';

  sqlite.prepare(
    `INSERT INTO vendor_skus (
      business_id, id, branch_id, sku_code, name, category, unit,
      cost_price_minor, sell_price_minor, tax_ty_cd, updated_at
    ) VALUES (
      'biz_issue_batch', 'sku_layered', 'main', 'LAYERED', 'Layered SKU', 'Pantry',
      'unit', 900, 1500, 'NONE', ?
    )`
  ).run(nowIso);
  sqlite.prepare(
    `INSERT INTO vendor_stock_levels (
      business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, reorder_level, updated_at
    ) VALUES ('biz_issue_batch', 'sku_layered', 'main', 'default', 10, 10, 1, ?)`
  ).run(nowIso);
  sqlite.prepare(
    `INSERT INTO inventory_valuation_policies (
      id, business_id, category, method, effective_from, verification_status,
      created_at, updated_at
    ) VALUES ('policy_pantry_issue', 'biz_issue_batch', 'Pantry', 'FIFO', '2026-01-01', 'VERIFIED', ?, ?)`
  ).run(nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO inventory_cost_layers (
      id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
      receipt_date, seq, source_type, source_id, unit_cost_minor,
      original_qty, remaining_qty, remaining_value_minor, status, created_at, updated_at
    ) VALUES (
      'layer_issue_batch', 'biz_issue_batch', 'main', 'default', 'sku_layered',
      'Pantry', 'FIFO', '2026-12-01', 1, 'OPENING_BALANCE', 'opening_issue',
      1200, 10, 10, 12000, 'ACTIVE', ?, ?
    )`
  ).run(nowIso, nowIso);

  const adapter = createSqliteD1Adapter(sqlite);
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      queries.push(sql);
      return adapter.prepare(sql);
    },
  } as unknown as Env['DB'];

  try {
    const result = await issueSkuStockForOperations(db, {
      businessId: 'biz_issue_batch',
      branchId: 'main',
      warehouseId: 'default',
      issueDate: '2026-12-19',
      actorUid: 'staff_issue_batch',
      nowIso,
      operations: [
        { skuId: 'sku_layered', qty: 4, issueId: 'issue_1' },
        { skuId: 'sku_layered', qty: 4, issueId: 'issue_2' },
      ],
    });

    assert.equal(queries.filter((sql) => /^\s*SELECT\b/i.test(sql)).length, 6);
    assert.deepEqual(
      result.results.map((row) => [row.total_cost_minor, row.unit_cost_minor, row.qty_remaining]),
      [[4800, 1200, 6], [4800, 1200, 2]]
    );
    assert.equal(result.persist_statements.length, 2, 'one final layer update and one stock-level upsert for the SKU');
  } finally {
    sqlite.close();
  }
});



test('manufacturing production material issue uses one shared valuation batch', () => {
  const manufacturing = readFileSync('worker/modules/manufacturing/routes.ts', 'utf8');
  assert.ok(manufacturing.includes('issueSkuStockForOperations(env.DB'));
  assert.ok(manufacturing.includes('operations: issuePlans.map'));
  assert.ok(!manufacturing.includes('issueSkuStockForOperation(env.DB'));
});

test('high-volume commerce and fulfillment stock issue paths use the shared batch operation', () => {
  const commerce = readFileSync('worker/modules/commerce/routes.ts', 'utf8');
  const fulfillment = readFileSync('worker/modules/fulfillment/routes.ts', 'utf8');

  assert.ok(commerce.includes('const issueBatch = await issueSkuStockForOperations(env.DB'));
  assert.ok(commerce.includes('operations: validatedLines.map'));
  assert.ok(fulfillment.includes('const issueBatch = await issueSkuStockForOperations(env.DB'));
  assert.ok(fulfillment.includes('operations: dnLines.map'));
});


test('commerce van load uses one shared valuation batch', () => {
  const vanRoutes = readFileSync('worker/modules/commerce/vanRoutes.ts', 'utf8');
  assert.ok(vanRoutes.includes('issueSkuStockForOperations(env.DB'));
  assert.ok(vanRoutes.includes('operations: validatedLines.map'));
  assert.ok(!vanRoutes.includes('issueSkuStockForOperation(env.DB'));
});


test('commerce exchange lines use one shared ordered valuation batch', () => {
  const commerce = readFileSync('worker/modules/commerce/routes.ts', 'utf8');
  const start = commerce.indexOf('const validatedExchangeLines = rawExchangeLines.map');
  const end = commerce.indexOf('const journalInput = buildCommerceReturnExchangeJournalInput', start);
  assert.ok(start >= 0 && end > start, 'exchange batch remains within the return/exchange handler');
  const exchangePath = commerce.slice(start, end);
  assert.ok(exchangePath.includes('issueSkuStockForOperations(env.DB'));
  assert.ok(exchangePath.includes('operations: validatedExchangeLines.map'));
  assert.ok(exchangePath.includes('exchangeIssueBatch.results[i]'));
  assert.ok(!exchangePath.includes('issueSkuStockForOperation(env.DB'));
});


test('partial batch SKU issues cap repeated SKU demand sequentially without over-issuing stock', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  const nowIso = '2026-12-19T00:00:00.000Z';
  sqlite.prepare(
    `INSERT INTO vendor_skus (
      business_id, id, branch_id, sku_code, name, category, unit,
      cost_price_minor, sell_price_minor, tax_ty_cd, updated_at
    ) VALUES (
      'biz_partial_batch', 'sku_partial', 'main', 'PARTIAL', 'Partial SKU', 'Pantry',
      'unit', 900, 1500, 'NONE', ?
    )`
  ).run(nowIso);
  sqlite.prepare(
    `INSERT INTO vendor_stock_levels (
      business_id, sku_id, branch_id, warehouse_id, qty, initial_qty, reorder_level, updated_at
    ) VALUES ('biz_partial_batch', 'sku_partial', 'main', 'default', 10, 10, 1, ?)`
  ).run(nowIso);
  sqlite.prepare(
    `INSERT INTO inventory_valuation_policies (
      id, business_id, category, method, effective_from, verification_status,
      created_at, updated_at
    ) VALUES ('policy_partial', 'biz_partial_batch', 'Pantry', 'FIFO', '2026-01-01', 'VERIFIED', ?, ?)`
  ).run(nowIso, nowIso);
  sqlite.prepare(
    `INSERT INTO inventory_cost_layers (
      id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
      receipt_date, seq, source_type, source_id, unit_cost_minor,
      original_qty, remaining_qty, remaining_value_minor, status, created_at, updated_at
    ) VALUES (
      'layer_partial', 'biz_partial_batch', 'main', 'default', 'sku_partial',
      'Pantry', 'FIFO', '2026-12-01', 1, 'OPENING_BALANCE', 'opening_partial',
      1200, 10, 10, 12000, 'ACTIVE', ?, ?
    )`
  ).run(nowIso, nowIso);

  const adapter = createSqliteD1Adapter(sqlite);
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      queries.push(sql);
      return adapter.prepare(sql);
    },
  } as unknown as Env['DB'];

  try {
    const result = await issueSkuStockForOperationsBatch(db, {
      businessId: 'biz_partial_batch',
      branchId: 'main',
      warehouseId: 'default',
      issueDate: '2026-12-19',
      actorUid: 'staff_partial_batch',
      nowIso,
      issues: [
        { skuId: 'sku_partial', qty: 8, issueId: 'partial_1', allowPartial: true },
        { skuId: 'sku_partial', qty: 8, issueId: 'partial_2', allowPartial: true },
      ],
    });
    assert.equal(queries.filter((sql) => /^\s*SELECT\b/i.test(sql)).length, 6);
    assert.deepEqual(
      result.results.map((row) => [row.qty_issued, row.total_cost_minor, row.unit_cost_minor, row.error]),
      [[8, 9600, 1200, undefined], [2, 2400, 1200, undefined]]
    );
    assert.equal(result.persist_statements.length, 2);
  } finally {
    sqlite.close();
  }
});

test('food and salon consumption use one shared partial valuation batch per operation', () => {
  const food = readFileSync('worker/modules/food/routes.ts', 'utf8');
  const salon = readFileSync('worker/modules/salon/routes.ts', 'utf8');
  const foodStart = food.indexOf('async function executeAutomaticIngredientDeduction');
  const foodEnd = food.indexOf('export const foodModule', foodStart);
  const foodPath = food.slice(foodStart, foodEnd);
  assert.ok(foodPath.includes('issueSkuStockForOperationsBatch(db'));
  assert.ok(foodPath.includes('allowPartial: true'));
  assert.ok(!foodPath.includes('issueSkuStockForOperation(db'));

  const salonStart = salon.indexOf('// Deduct backbar consumables for all services + any extra consumables');
  const salonEnd = salon.indexOf('// Apply held deposits', salonStart);
  const salonPath = salon.slice(salonStart, salonEnd);
  assert.ok(salonPath.includes('issueSkuStockForOperationsBatch(env.DB'));
  assert.ok(salonPath.includes('allowPartial: true'));
  assert.ok(!salonPath.includes('issueSkuStockForOperation(env.DB'));
});
