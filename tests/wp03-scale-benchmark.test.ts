import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestD1Database } from './helpers/testDb.ts';

const enabled = process.env.MAZE_TURSO_SCALE === '1';
const BUSINESS_COUNT = 100;
const SKUS_PER_BUSINESS = 150;
const SALES_PER_BUSINESS = 30;
const LINES_PER_SALE = 3;
const BATCH_SIZE = 100;

type Statement = ReturnType<ReturnType<typeof createTestD1Database>['db']['prepare']>;

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

test('WP03 synthetic retail scale: tenant-bounded SKU and POS line reads stay within query budget', {
  skip: !enabled,
  timeout: 240_000,
}, async () => {
  const handle = createTestD1Database({
    env: {
      MAZE_TEST_DB_PROVIDER: 'turso',
      ENVIRONMENT: 'test',
      NODE_ENV: 'test',
      TURSO_TEST_URL: process.env.TURSO_TEST_URL || 'http://127.0.0.1:8080',
    },
    adapterOptions: { recordSqlLog: false },
  });

  try {
    // The preceding parity step applies the full migration set to this same ephemeral sqld service.
    const schemaReady = await handle.db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'vendor_skus'"
    ).first<{ name: string }>();
    assert.deepEqual(schemaReady, { name: 'vendor_skus' });

    const skuStatements: Statement[] = [];
    const saleStatements: Statement[] = [];
    const lineStatements: Statement[] = [];
    const now = '2026-12-19T00:00:00.000Z';

    for (let business = 0; business < BUSINESS_COUNT; business += 1) {
      const businessId = `scale_biz_${String(business).padStart(3, '0')}`;
      for (let sku = 0; sku < SKUS_PER_BUSINESS; sku += 1) {
        skuStatements.push(handle.db.prepare(
          `INSERT INTO vendor_skus
            (business_id, id, branch_id, sku_code, name, category, unit,
             cost_price_minor, sell_price_minor, rev, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          businessId, `sku_${sku}`, sku % 3 === 0 ? 'branch_2' : 'main',
          `SKU-${sku}`, `Synthetic product ${sku}`, 'groceries', 'unit',
          5000 + sku, 7500 + sku, sku + 1, now,
        ));
      }

      for (let sale = 0; sale < SALES_PER_BUSINESS; sale += 1) {
        const saleId = `sale_${String(sale).padStart(3, '0')}`;
        saleStatements.push(handle.db.prepare(
          `INSERT INTO vendor_sales
            (business_id, id, sale_date, total_minor, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        ).bind(businessId, saleId, `2026-11-${String((sale % 30) + 1).padStart(2, '0')}`, 22500, now));

        for (let line = 0; line < LINES_PER_SALE; line += 1) {
          lineStatements.push(handle.db.prepare(
            `INSERT INTO vendor_sale_lines
              (business_id, id, sale_id, sku_id, sku_name, qty,
               unit_price_minor, total_minor, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            businessId, `line_${sale}_${line}`, saleId, `sku_${(sale * 3 + line) % SKUS_PER_BUSINESS}`,
            `Synthetic product ${(sale * 3 + line) % SKUS_PER_BUSINESS}`,
            1, 7500, 7500, now,
          ));
        }
      }
    }

    const seedStarted = performance.now();
    for (const group of [skuStatements, saleStatements, lineStatements]) {
      for (const batch of chunks(group, BATCH_SIZE)) {
        await handle.db.batch(batch);
      }
    }
    const seedMs = performance.now() - seedStarted;

    const targetBusiness = 'scale_biz_042';
    const skuPlan = await handle.db.prepare(
      'EXPLAIN QUERY PLAN SELECT id FROM vendor_skus WHERE business_id = ? AND rev > ? ORDER BY rev, id LIMIT 100'
    ).bind(targetBusiness, 0).all<{ detail: string }>();
    assert.ok(
      skuPlan.results.some((row) => /idx_vendor_skus_biz_rev/i.test(row.detail)),
      `expected indexed tenant/revision SKU plan, got: ${skuPlan.results.map((row) => row.detail).join(' | ')}`,
    );

    const linePlan = await handle.db.prepare(
      'EXPLAIN QUERY PLAN SELECT id FROM vendor_sale_lines WHERE business_id = ? AND sale_id = ?'
    ).bind(targetBusiness, 'sale_000').all<{ detail: string }>();
    assert.ok(
      linePlan.results.some((row) => /idx_vendor_sale_lines_sale/i.test(row.detail)),
      `expected indexed tenant/sale line plan, got: ${linePlan.results.map((row) => row.detail).join(' | ')}`,
    );

    handle.resetTelemetry();
    const readStarted = performance.now();
    const skus = await handle.db.prepare(
      'SELECT id, rev FROM vendor_skus WHERE business_id = ? AND rev > ? ORDER BY rev, id LIMIT 100'
    ).bind(targetBusiness, 0).all<{ id: string; rev: number }>();
    const saleIds = await handle.db.prepare(
      'SELECT id FROM vendor_sales WHERE business_id = ? ORDER BY sale_date DESC, id DESC LIMIT 10'
    ).bind(targetBusiness).all<{ id: string }>();
    const lines = await handle.db.prepare(
      `SELECT id, sale_id, sku_id, qty, total_minor
       FROM vendor_sale_lines
       WHERE business_id = ? AND sale_id IN (${saleIds.results.map(() => '?').join(',')})`
    ).bind(targetBusiness, ...saleIds.results.map((row) => row.id)).all<{
      id: string; sale_id: string; sku_id: string; qty: number; total_minor: number;
    }>();
    const readMs = performance.now() - readStarted;

    assert.equal(skus.results.length, 100);
    assert.equal(saleIds.results.length, 10);
    assert.equal(lines.results.length, 30);
    assert.ok(lines.results.every((row) => row.id.startsWith('line_')));
    const telemetry = handle.getTelemetry();
    assert.equal(telemetry.queriesExecuted, 3, 'three bounded reads should serve the measured tenant workload');
    assert.equal(telemetry.readQueries, 3);
    assert.equal(telemetry.writeQueries, 0);
    assert.equal(telemetry.selectStarQueries, 0);
    assert.equal(telemetry.failedOperations, 0);

    console.log(JSON.stringify({
      benchmark: 'wp03-synthetic-retail',
      synthetic_rows: {
        business_tenant_ids: BUSINESS_COUNT,
        vendor_skus: BUSINESS_COUNT * SKUS_PER_BUSINESS,
        vendor_sales: BUSINESS_COUNT * SALES_PER_BUSINESS,
        vendor_sale_lines: BUSINESS_COUNT * SALES_PER_BUSINESS * LINES_PER_SALE,
      },
      seed_batches: Math.ceil(skuStatements.length / BATCH_SIZE)
        + Math.ceil(saleStatements.length / BATCH_SIZE)
        + Math.ceil(lineStatements.length / BATCH_SIZE),
      seed_ms: Math.round(seedMs),
      measured_read_ms: Math.round(readMs * 100) / 100,
      measured_queries: telemetry.queriesExecuted,
      rows_returned: telemetry.rowsReturned,
      select_star_queries: telemetry.selectStarQueries,
    }));
  } finally {
    handle.close();
  }
});
