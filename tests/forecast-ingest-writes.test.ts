import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import workerApp from '../worker/index.ts';
import {
  ingestForecastsAndModel,
  MAX_FORECAST_INGEST_BATCH,
} from '../worker/modules/analytics/aggregateJob.ts';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import { createSqliteD1Adapter } from './helpers/testDb.ts';

function createDb() {
  const sqlite = new DatabaseSync(':memory:');
  applySqliteMigrations(sqlite);
  return {
    sqlite,
    db: createSqliteD1Adapter(sqlite),
    env: { DB: createSqliteD1Adapter(sqlite) } as unknown as Parameters<typeof workerApp.fetch>[1],
  };
}

function forecast(entityId: string, horizon: number, day: number, generatedAt: string) {
  return {
    entity_type: 'sku',
    entity_id: entityId,
    branch_id: 'main',
    granularity: 'day',
    horizon,
    forecast_date: `2026-12-${String(day).padStart(2, '0')}`,
    p10: 1,
    p50: 2,
    p90: 3,
    model_id: 'synthetic-forecast',
    model_version: '1',
    generated_at: generatedAt,
  };
}

async function ingest(
  db: ReturnType<typeof createSqliteD1Adapter>,
  businessId: string,
  forecastsRaw: unknown[],
  nowIso = '2026-12-20T00:00:00.000Z'
) {
  return ingestForecastsAndModel(db as never, {
    businessId,
    defaultBranchId: 'main',
    actorUid: 'synthetic-actor',
    forecastsRaw,
    nowIso,
  });
}

function rowCount(sqlite: DatabaseSync, businessId: string) {
  return Number(
    sqlite.prepare('SELECT COUNT(*) AS count FROM forecasts WHERE business_id = ?')
      .get(businessId)?.count || 0
  );
}

test('500-SKU nightly ingest stores only the longest horizon across 250-row batches and is idempotent', async () => {
  const { sqlite, db } = createDb();
  const businessId = 'synthetic_forecast_business';
  const nowIso = '2026-12-20T00:00:00.000Z';
  const allRows = Array.from({ length: 500 }, (_, skuIndex) =>
    [7, 30, 90].flatMap((horizon) =>
      [20, 21, 22].map((day) => forecast(`sku_${skuIndex}`, horizon, day, nowIso))
    )
  ).flat();

  assert.equal(MAX_FORECAST_INGEST_BATCH, 250);
  assert.equal(allRows.length, 4500);
  for (let offset = 0; offset < allRows.length; offset += MAX_FORECAST_INGEST_BATCH) {
    await ingest(db, businessId, allRows.slice(offset, offset + MAX_FORECAST_INGEST_BATCH), nowIso);
  }

  // The previous multi-horizon write path would retain all 4,500 rows.
  assert.equal(4500, 500 * 3 * 3);
  assert.equal(rowCount(sqlite, businessId), 1500);
  assert.equal(
    Number(sqlite.prepare(
      'SELECT COUNT(DISTINCT entity_id) AS count FROM forecasts WHERE business_id = ? AND horizon = 90'
    ).get(businessId)?.count || 0),
    500
  );

  const longestRows = allRows.filter((row) => row.horizon === 90);
  for (let offset = 0; offset < longestRows.length; offset += MAX_FORECAST_INGEST_BATCH) {
    await ingest(db, businessId, longestRows.slice(offset, offset + MAX_FORECAST_INGEST_BATCH), nowIso);
  }
  assert.equal(rowCount(sqlite, businessId), 1500);
});

test('forecast horizon upgrades and cleanup stay isolated by business_id for a shared entity id', async () => {
  const { sqlite, db } = createDb();
  const nowIso = '2026-12-20T00:00:00.000Z';
  await ingest(db, 'synthetic_business_a', [forecast('shared_sku', 90, 20, nowIso)], nowIso);
  await ingest(db, 'synthetic_business_b', [forecast('shared_sku', 7, 20, nowIso)], nowIso);
  await ingest(db, 'synthetic_business_a', [forecast('shared_sku', 30, 21, nowIso)], nowIso);

  const a = sqlite.prepare(
    'SELECT horizon FROM forecasts WHERE business_id = ? AND entity_id = ?'
  ).all('synthetic_business_a', 'shared_sku') as Array<{ horizon: number }>;
  const b = sqlite.prepare(
    'SELECT horizon FROM forecasts WHERE business_id = ? AND entity_id = ?'
  ).all('synthetic_business_b', 'shared_sku') as Array<{ horizon: number }>;
  assert.deepEqual(a.map((row) => row.horizon), [90]);
  assert.deepEqual(b.map((row) => row.horizon), [7]);

  const staleDate = '2026-12-01T00:00:00.000Z';
  sqlite.prepare(
    `INSERT INTO forecasts (
      id, business_id, branch_id, entity_type, entity_id, granularity, horizon,
      forecast_date, p10, p50, p90, model_id, model_version, generated_at
    ) VALUES (?, ?, 'main', 'sku', ?, 'day', 7, '2026-12-01', 1, 2, 3, 'synthetic-forecast', '1', ?)`
  ).run('stale_a', 'synthetic_business_a', 'stale_sku', staleDate);
  sqlite.prepare(
    `INSERT INTO forecasts (
      id, business_id, branch_id, entity_type, entity_id, granularity, horizon,
      forecast_date, p10, p50, p90, model_id, model_version, generated_at
    ) VALUES (?, ?, 'main', 'sku', ?, 'day', 7, '2026-12-01', 1, 2, 3, 'synthetic-forecast', '1', ?)`
  ).run('stale_b', 'synthetic_business_b', 'stale_sku', staleDate);

  await ingest(db, 'synthetic_business_a', [forecast('fresh_sku', 30, 22, nowIso)], nowIso);
  assert.equal(
    Number(sqlite.prepare('SELECT COUNT(*) AS count FROM forecasts WHERE business_id = ? AND id = ?')
      .get('synthetic_business_a', 'stale_a')?.count || 0),
    0
  );
  assert.equal(
    Number(sqlite.prepare('SELECT COUNT(*) AS count FROM forecasts WHERE business_id = ? AND id = ?')
      .get('synthetic_business_b', 'stale_b')?.count || 0),
    1
  );
});

test('forecast read returns the first requested number of longest-horizon dates with the requested horizon', async () => {
  const { db, env } = createDb();
  const businessId = 'synthetic_read_business';
  const nowIso = '2026-12-20T00:00:00.000Z';
  await ingest(
    db,
    businessId,
    [20, 21, 22].map((day) => forecast('slice_sku', 90, day, nowIso)),
    nowIso
  );
  const token = 'mza_synthetic_forecast_read';
  db.prepare(
    `INSERT INTO analytics_api_keys (
      id, business_id, branch_id, name, key_prefix, key_hash, scopes_json,
      active, created_by, created_at
    ) VALUES (?, ?, 'main', 'synthetic read', 'mza_synthe', ?, '["analytics:read"]', 1, 'synthetic-actor', ?)`
  ).run(
    'synthetic_forecast_api_key',
    businessId,
    createHash('sha256').update(token).digest('hex'),
    nowIso
  );

  const response = await workerApp.fetch(
    new Request('https://maze.local/api/v2/analytics/forecasts?granularity=day&horizon=2', {
      headers: { Authorization: `Bearer ${token}` },
    }),
    env
  );
  assert.equal(response.status, 200);
  const payload = await response.json() as {
    ok: boolean;
    business_id: string;
    forecasts: Array<Record<string, unknown>>;
    models: unknown[];
  };
  assert.equal(payload.ok, true);
  assert.equal(payload.business_id, businessId);
  assert.deepEqual(payload.forecasts.map((row) => row.forecast_date), [
    '2026-12-20',
    '2026-12-21',
  ]);
  assert.deepEqual(payload.forecasts.map((row) => row.horizon), [2, 2]);
  assert.equal('models' in payload, true);
  assert.equal(payload.forecasts.length, 2);
});
