import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { applySqliteMigrations } from './helpers/sqliteMigrations.ts';
import test from 'node:test';
import {
  evaluateBoundedModelBacktest,
  mergeAboutThisNumberPayload,
  resolveEffectiveModelGovernancePolicy,
} from '../src/shared/modelGovernance/engine.ts';
import type {
  AboutThisNumberPayload,
  ModelGovernanceRuleRecord,
} from '../src/shared/modelGovernance/types.ts';
import workerApp from '../worker/index.ts';
import { runScheduledJobsBatch } from '../worker/modules/jobs/scheduled.ts';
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
            const rows = sqlite
              .prepare(st.sql)
              .all(...(st.bound as never[])) as Array<Record<string, unknown>>;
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

function seedVendorTenant(
  sqlite: DatabaseSync,
  opts: { uid: string; username: string; token: string }
) {
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  const shopName = `${opts.username} Enterprises`;
  const vendorProfile = JSON.stringify({
    shop_name: shopName,
    county: 'Nairobi',
    town: 'Westlands',
    business_type: 'retail_duka',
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
      `INSERT OR IGNORE INTO organisations (id, owner_uid, name, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`
    )
    .run(`org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO legal_entities (
        id, organisation_id, business_id, legal_name, kra_pin, registration_no,
        tax_regime, verification_status, is_default, created_at, updated_at
      ) VALUES (?, ?, ?, ?, NULL, NULL, 'vat_registered', 'NEEDS_VERIFICATION', 1, ?, ?)`
    )
    .run(`le_${opts.uid}`, `org_${opts.uid}`, opts.uid, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO businesses (
        id, owner_uid, organisation_id, legal_entity_id, business_type,
        display_name, default_branch_id, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, 'retail_duka', ?, 'main', 'active', ?, ?)`
    )
    .run(opts.uid, opts.uid, `org_${opts.uid}`, `le_${opts.uid}`, shopName, nowIso, nowIso);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO branches (
        business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at
      ) VALUES (?, 'main', ?, 'MAIN', 'Main Branch', 1, 1, ?, ?)`
    )
    .run(opts.uid, `le_${opts.uid}`, nowIso, nowIso);
}

async function apiJson(
  env: Parameters<typeof workerApp.fetch>[1],
  token: string,
  method: string,
  urlPath: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
) {
  const reqHeaders: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...extraHeaders,
  };
  await signStaffHeaders(env, reqHeaders);
  const req = new Request(`https://example.test${urlPath}`, {
    method,
    headers: reqHeaders,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const res = await workerApp.fetch(req, env);
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, json };
}

test('effective-dated model governance rules resolve with business/branch precedence and NEEDS_VERIFICATION flags', () => {
  const baseRules: ModelGovernanceRuleRecord[] = [
    {
      id: 'g1',
      business_id: '*',
      branch_id: '*',
      rule_key: 'MAX_WAPE_DEGRADATION_BPS',
      value_int: 800,
      unit: 'bps',
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note: 'Global seed',
      created_by: 'system',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'b1',
      business_id: 'biz_a',
      branch_id: '*',
      rule_key: 'MAX_WAPE_DEGRADATION_BPS',
      value_int: 600,
      unit: 'bps',
      effective_from: '2026-03-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      note: 'Business verified ceiling',
      created_by: 'owner',
      created_at: '2026-03-01T00:00:00Z',
      updated_at: '2026-03-01T00:00:00Z',
    },
    {
      id: 'br1',
      business_id: 'biz_a',
      branch_id: 'westlands',
      rule_key: 'MAX_WAPE_DEGRADATION_BPS',
      value_int: 450,
      unit: 'bps',
      effective_from: '2026-04-01',
      effective_to: '2026-04-30',
      verification_status: 'VERIFIED',
      active: 1,
      note: 'April branch audit',
      created_by: 'owner',
      created_at: '2026-04-01T00:00:00Z',
      updated_at: '2026-04-01T00:00:00Z',
    },
  ];

  // Inside April window on westlands branch -> picks branch override (450 bps)
  const aprilWest = resolveEffectiveModelGovernancePolicy(baseRules, '2026-04-15', 'westlands');
  assert.equal(aprilWest.max_wape_degradation_bps, 450);
  assert.ok(!aprilWest.unverified_rule_keys.includes('MAX_WAPE_DEGRADATION_BPS'));
  assert.ok(aprilWest.unverified_rule_keys.includes('MAX_WAPE_ABSOLUTE_BPS'));

  // After effective_to (May) on westlands branch -> falls back to business rule (600 bps)
  const mayWest = resolveEffectiveModelGovernancePolicy(baseRules, '2026-05-05', 'westlands');
  assert.equal(mayWest.max_wape_degradation_bps, 600);
});

test('evaluateBoundedModelBacktest detects insufficient data, healthy models, and auto-fallback vs alert-only degradation', () => {
  const defaultPolicy = resolveEffectiveModelGovernancePolicy([], '2026-05-01', '*');

  const sparse = evaluateBoundedModelBacktest({
    samples: [
      {
        entity_type: 'sku',
        entity_id: 'sku_1',
        branch_id: 'main',
        forecast_date: '2026-04-20',
        p10: 8,
        p50: 10,
        p90: 12,
        actual: 10,
        baseline_pred: 10,
      },
    ],
    policy: defaultPolicy,
    baselineModelId: 'moving_average_7d',
  });
  assert.equal(sparse.status, 'INSUFFICIENT_DATA');
  assert.equal(sparse.auto_fallback_triggered, false);

  const healthySamples = Array.from({ length: 6 }, (_, i) => ({
    entity_type: 'sku',
    entity_id: 'sku_1',
    branch_id: 'main',
    forecast_date: `2026-04-2${i}`,
    p10: 90,
    p50: 100,
    p90: 110,
    actual: 100 + (i % 2 === 0 ? 2 : -2),
    baseline_pred: 95,
  }));
  const healthy = evaluateBoundedModelBacktest({
    samples: healthySamples,
    policy: defaultPolicy,
    priorValidationWapeBps: 500,
    baselineModelId: 'moving_average_7d',
  });
  assert.equal(healthy.status, 'HEALTHY');
  assert.equal(healthy.auto_fallback_triggered, false);
  assert.equal(healthy.coverage80_bps, 10000);

  // Degrading live model (predicting 100 when actuals are 20, while simple baseline tracks ~20)
  const degradingSamples = Array.from({ length: 8 }, (_, i) => ({
    entity_type: 'sku',
    entity_id: 'sku_1',
    branch_id: 'main',
    forecast_date: `2026-04-1${i}`,
    p10: 80,
    p50: 100,
    p90: 120,
    actual: 20,
    baseline_pred: 21,
  }));
  const fallenBack = evaluateBoundedModelBacktest({
    samples: degradingSamples,
    policy: defaultPolicy,
    priorValidationWapeBps: 1000,
    baselineModelId: 'moving_average_7d',
  });
  assert.equal(fallenBack.status, 'FALLEN_BACK');
  assert.equal(fallenBack.auto_fallback_triggered, true);
  assert.ok(fallenBack.breached_checks.length >= 2);
  assert.ok((fallenBack.live_wape_bps ?? 0) > (fallenBack.baseline_wape_bps ?? 0));

  // Alert-only policy (auto_fallback_enabled = false) marks DEGRADING without flipping fallback flag
  const alertOnly = evaluateBoundedModelBacktest({
    samples: degradingSamples,
    policy: { ...defaultPolicy, auto_fallback_enabled: false },
    priorValidationWapeBps: 1000,
    baselineModelId: 'moving_average_7d',
  });
  assert.equal(alertOnly.status, 'DEGRADING');
  assert.equal(alertOnly.auto_fallback_triggered, false);
});

test('mergeAboutThisNumberPayload merges persisted provenance, fallback mode, and active human override', () => {
  const clientPayload: AboutThisNumberPayload = {
    figure_key: 'cf_closing_cash_90d',
    figure_label: '90-Day Closing Cash',
    domain: 'cash_flow',
    branch_id: '__consolidated__',
    point_value_text: 'KES 450,000',
    unit: 'KES',
    ci_lower_text: 'KES 310,000',
    ci_upper_text: 'KES 590,000',
    confidence_level_bps: 8000,
    data_provenance: { sources: ['erp_journals'] },
    model_id: 'ts_forecast_suite',
    model_version: 'v2.ts_ensemble',
    baseline_model_id: 'moving_average_7d',
    calculation_date: '2026-05-01',
    training_window_start: '2026-01-01',
    training_window_end: '2026-04-30',
    validation_metrics: { wape_bps: 1100 },
    known_limitations: ['Assumes steady AR collection cadence.'],
    inputs: [{ name: 'Opening Cash', value_text: 'KES 120,000', role: 'initial' }],
  };

  const merged = mergeAboutThisNumberPayload({
    clientPayload,
    profile: {
      id: 'prof_1',
      business_id: 'biz_1',
      domain: 'cash_flow',
      model_id: 'ts_forecast_suite',
      model_version: 'v2.ts_ensemble',
      display_name: 'TS Ensemble',
      baseline_model_id: 'moving_average_7d',
      active_model_mode: 'BASELINE_FALLBACK',
      degradation_status: 'FALLEN_BACK',
      training_window_start: '2026-01-01',
      training_window_end: '2026-04-30',
      data_provenance: { sources: ['erp_journals'] },
      validation_metrics: { wape_bps: 1200 },
      known_limitations: ['Assumes steady AR collection cadence.'],
      last_backtest_at: '2026-05-01T01:00:00Z',
      last_backtest_run_id: 'mbt_1',
      fallback_reason: 'WAPE exceeded baseline',
      updated_by: 'scheduler',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-05-01T01:00:00Z',
    },
    activeOverride: {
      id: 'aov_1',
      business_id: 'biz_1',
      branch_id: '__consolidated__',
      figure_id: 'afp_1',
      figure_key: 'cf_closing_cash_90d',
      domain: 'cash_flow',
      figure_label: '90-Day Closing Cash',
      original_value_text: 'KES 450,000',
      override_value_text: 'KES 390,000',
      override_value_minor: 39000000,
      reason: 'Confirmed May supplier settlement deferral.',
      model_id: 'ts_forecast_suite',
      model_version: 'v2.ts_ensemble',
      status: 'ACTIVE',
      overridden_by: 'owner_1',
      overridden_at: '2026-05-01T08:00:00Z',
      reverted_by: null,
      reverted_at: null,
      revert_reason: null,
      idempotency_key: 'idem_1',
      created_at: '2026-05-01T08:00:00Z',
    },
  });

  assert.equal(merged.active_model_mode, 'BASELINE_FALLBACK');
  assert.equal(merged.degradation_status, 'FALLEN_BACK');
  assert.equal(merged.baseline_model_id, 'moving_average_7d');
  assert.equal(merged.active_override?.override_value_text, 'KES 390,000');
  assert.equal(merged.training_window_start, '2026-01-01');
});

test('monthly scheduled job backtests live models, triggers baseline fallback automatically, and deduplicates same-month runs', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_gov_1', username: 'gov_shop', token: 'tok_gov_1' });

  // Register a business-owned live champion model that had 10% validation WAPE
  sqlite
    .prepare(
      `INSERT INTO model_registry (
        id, business_id, model_id, version, trained_on_start, trained_on_end,
        parameters_json, validation_metrics_json, status, created_by, created_at
      ) VALUES ('mdl_live_1', 'biz_gov_1', 'sarima_champion', 'v1', '2026-01-01', '2026-03-31',
        '{"order":[1,1,1]}', '{"wape_bps":1000,"mape_bps":1100}', 'ACTIVE', 'system', '2026-04-01T00:00:00Z')`
    )
    .run();

  // Seed 10 days of realized actuals (~20 units/day) vs degraded live forecasts (100 units/day)
  for (let d = 15; d <= 24; d += 1) {
    const fDate = `2026-04-${String(d).padStart(2, '0')}`;
    sqlite
      .prepare(
        `INSERT INTO daily_sku_branch_summary (
          business_id, branch_id, business_date, sku_id, sku_name, category,
          qty_sold, revenue_minor, cogs_minor, gross_profit_minor, tx_count, updated_at
        ) VALUES ('biz_gov_1', 'main', ?, 'sku_sugar_2kg', 'Sugar 2kg', 'Pantry',
          20, 400000, 320000, 80000, 10, '2026-04-25T00:00:00Z')`
      )
      .run(fDate);

    sqlite
      .prepare(
        `INSERT INTO forecasts (
          id, business_id, branch_id, entity_type, entity_id, granularity, horizon,
          forecast_date, p10, p50, p90, model_id, model_version, selected_model,
          backtest_mape, backtest_wape, stockout_days_corrected, generated_at
        ) VALUES (?, 'biz_gov_1', 'main', 'sku', 'sku_sugar_2kg', 'day', 7,
          ?, 85, 100, 120, 'sarima_champion', 'v1', 'sarima_champion',
          0.11, 0.10, 0, '2026-04-08T00:00:00Z')`
      )
      .run(`fc_d_${d}`, fDate);
  }

  // Trigger monthly scheduled batch on 1st of May 2026
  const summary1 = await runScheduledJobsBatch(env, {
    nowIso: '2026-05-01T01:00:00Z',
    maxJobs: 10,
    workerId: 'test_sched_1',
  });
  assert.ok(summary1.claimed >= 1);
  assert.equal(summary1.completed, summary1.claimed);

  const runRow = sqlite
    .prepare(
      `SELECT status, auto_fallback_triggered, sample_count, live_wape_bps, baseline_wape_bps, eval_period_ym
       FROM model_backtest_runs
       WHERE business_id = 'biz_gov_1' AND model_id = 'sarima_champion'
       LIMIT 1`
    )
    .get() as Record<string, unknown>;
  assert.ok(runRow, 'Expected monthly backtest run to be persisted');
  assert.equal(runRow.eval_period_ym, '2026-05');
  assert.equal(runRow.sample_count, 10);
  assert.equal(runRow.status, 'FALLEN_BACK');
  assert.equal(runRow.auto_fallback_triggered, 1);
  assert.ok(Number(runRow.live_wape_bps) > Number(runRow.baseline_wape_bps));

  const profileRow = sqlite
    .prepare(
      `SELECT active_model_mode, degradation_status, baseline_model_id
       FROM model_governance_profiles
       WHERE business_id = 'biz_gov_1' AND model_id = 'sarima_champion'
       LIMIT 1`
    )
    .get() as Record<string, unknown>;
  assert.equal(profileRow.active_model_mode, 'BASELINE_FALLBACK');
  assert.equal(profileRow.degradation_status, 'FALLEN_BACK');

  const liveReg = sqlite
    .prepare(`SELECT status FROM model_registry WHERE id = 'mdl_live_1'`)
    .get() as { status: string };
  assert.equal(liveReg.status, 'DEPRECATED');

  const baseReg = sqlite
    .prepare(
      `SELECT status FROM model_registry
       WHERE business_id = 'biz_gov_1' AND version = 'baseline_auto'
       LIMIT 1`
    )
    .get() as { status: string };
  assert.equal(baseReg.status, 'ACTIVE');

  // Re-running scheduled batch same day must NOT re-enqueue a duplicate monthly backtest job
  const summary2 = await runScheduledJobsBatch(env, {
    nowIso: '2026-05-01T02:00:00Z',
    maxJobs: 10,
    workerId: 'test_sched_2',
  });
  const mbtJobs = sqlite
    .prepare(
      `SELECT COUNT(*) AS cnt FROM jobs
       WHERE business_id = 'biz_gov_1' AND type = 'model_backtest_monthly'`
    )
    .get() as { cnt: number };
  assert.equal(mbtJobs.cnt, 1);
  assert.equal(summary2.claimed, 0);
});

test('model governance Worker routes enforce tenancy, RBAC, mandatory override reasons, revert, and idempotency', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  seedVendorTenant(sqlite, { uid: 'biz_alpha', username: 'alpha', token: 'tok_alpha' });
  seedVendorTenant(sqlite, { uid: 'biz_beta', username: 'beta', token: 'tok_beta' });
  seedTestStaff(sqlite, { businessId: 'biz_alpha', staffId: 'stf_mg_auditor', role: 'auditor' });
  seedTestStaff(sqlite, { businessId: 'biz_alpha', staffId: 'stf_mg_cashier', role: 'cashier' });

  // 1. Read-only / POS cashier roles cannot mutate governance records
  const auditorRes = await apiJson(
    env,
    'tok_alpha',
    'POST',
    '/api/v2/model-governance/overrides',
    {
      figure_key: 'risk_total_ecl',
      domain: 'risk',
      override_value_text: 'KES 12,000',
      reason: 'Audit attempt',
      idempotency_key: 'aud_try_1',
    },
    { 'x-staff-id': 'stf_mg_auditor' }
  );
  assert.equal(auditorRes.status, 403);

  const cashierRes = await apiJson(
    env,
    'tok_alpha',
    'POST',
    '/api/v2/model-governance/rules',
    {
      rule_key: 'MAX_WAPE_DEGRADATION_BPS',
      value_int: 700,
      idempotency_key: 'cash_try_1',
    },
    { 'x-staff-id': 'stf_mg_cashier' }
  );
  assert.equal(cashierRes.status, 403);

  // 2. Persist figure provenance & confirm idempotent replay
  const upsertBody = {
    idempotency_key: 'fig_upsert_1',
    figures: [
      {
        figure_key: 'risk_total_ecl_main',
        figure_label: 'Total Expected Credit Loss (ECL)',
        domain: 'risk',
        branch_id: 'main',
        point_value_text: 'KES 48,500.00',
        point_value_minor: 4850000,
        unit: 'KES',
        ci_lower_text: 'KES 39,000.00',
        ci_upper_text: 'KES 61,000.00',
        confidence_level_bps: 9000,
        data_provenance: { sources: ['customer_invoices', 'risk_rules'], sample_count: 14 },
        model_id: 'risk_ecl_var_v1',
        model_version: 'risk_v1',
        baseline_model_id: 'flat_writeoff_baseline_v1',
        calculation_date: '2026-05-01',
        training_window_start: '2026-02-01',
        training_window_end: '2026-05-01',
        validation_metrics: { pd_calibration_bps: 420 },
        known_limitations: ['Default PD priors remain NEEDS_VERIFICATION until local loss data matures.'],
        inputs: [
          { name: 'Exposure at Default (EAD)', value_text: 'KES 320,000.00', role: 'exposure' },
          { name: 'Loss Given Default (LGD)', value_text: '45.00%', role: 'parameter' },
        ],
      },
    ],
  };

  const up1 = await apiJson(env, 'tok_alpha', 'POST', '/api/v2/model-governance/figures/upsert', upsertBody);
  assert.equal(up1.status, 201);
  assert.equal(up1.json.saved_count, 1);

  const upReplay = await apiJson(env, 'tok_alpha', 'POST', '/api/v2/model-governance/figures/upsert', upsertBody);
  assert.equal(upReplay.status, 200);
  assert.equal(upReplay.json.saved_count, 1);

  // 3. Human override rejects empty reason
  const missingReason = await apiJson(env, 'tok_alpha', 'POST', '/api/v2/model-governance/overrides', {
    idempotency_key: 'ovr_bad_1',
    branch_id: 'main',
    domain: 'risk',
    figure_key: 'risk_total_ecl_main',
    figure_label: 'Total Expected Credit Loss (ECL)',
    original_value_text: 'KES 48,500.00',
    override_value_text: 'KES 30,000.00',
    reason: ' ',
  });
  assert.equal(missingReason.status, 400);

  // 4. Valid human override attaches to About-this-number lookup
  const ovrRes = await apiJson(env, 'tok_alpha', 'POST', '/api/v2/model-governance/overrides', {
    idempotency_key: 'ovr_ok_1',
    branch_id: 'main',
    domain: 'risk',
    figure_key: 'risk_total_ecl_main',
    figure_label: 'Total Expected Credit Loss (ECL)',
    original_value_text: 'KES 48,500.00',
    override_value_text: 'KES 30,000.00',
    override_value_minor: 3000000,
    reason: 'Debtor cleared KES 18.5k cheque on May 1 morning before settlement run.',
  });
  assert.equal(ovrRes.status, 201);
  const overrideId = (ovrRes.json.override as { id: string }).id;

  const figFetch = await apiJson(
    env,
    'tok_alpha',
    'GET',
    '/api/v2/model-governance/figure?figure_key=risk_total_ecl_main&branch_id=main'
  );
  assert.equal(figFetch.status, 200);
  assert.equal(
    (figFetch.json.active_override as { override_value_text: string }).override_value_text,
    'KES 30,000.00'
  );
  assert.equal(
    (figFetch.json.figure as { model_version: string }).model_version,
    'risk_v1'
  );

  // 5. Cross-tenant isolation: Business B cannot see Business A's figure or revert its override
  const betaForbidden = await apiJson(
    env,
    'tok_beta',
    'GET',
    '/api/v2/model-governance/figure?figure_key=risk_total_ecl_main&branch_id=main&business_id=biz_alpha'
  );
  assert.equal(betaForbidden.status, 403);

  const betaOwnFig = await apiJson(
    env,
    'tok_beta',
    'GET',
    '/api/v2/model-governance/figure?figure_key=risk_total_ecl_main&branch_id=main'
  );
  assert.equal(betaOwnFig.status, 200);
  assert.equal(betaOwnFig.json.business_id, 'biz_beta');
  assert.equal(betaOwnFig.json.figure, null);

  const betaRevert = await apiJson(
    env,
    'tok_beta',
    'POST',
    `/api/v2/model-governance/overrides/${overrideId}/revert`,
    { idempotency_key: 'beta_rev_1', reason: 'Attempt cross-tenant revert' }
  );
  assert.equal(betaRevert.status, 404);

  // 6. Business A reverts override and sees active_override cleared
  const alphaRevert = await apiJson(
    env,
    'tok_alpha',
    'POST',
    `/api/v2/model-governance/overrides/${overrideId}/revert`,
    { idempotency_key: 'alpha_rev_1', reason: 'Cheque cleared in ledger; model value matches.' }
  );
  assert.equal(alphaRevert.status, 200);

  const figAfterRevert = await apiJson(
    env,
    'tok_alpha',
    'GET',
    '/api/v2/model-governance/figure?figure_key=risk_total_ecl_main&branch_id=main'
  );
  assert.equal(figAfterRevert.json.active_override, null);

  // 7. Manual fallback toggle & effective-dated rule update appear in overview
  const toggleRes = await apiJson(
    env,
    'tok_alpha',
    'POST',
    '/api/v2/model-governance/fallback/toggle',
    {
      idempotency_key: 'tog_1',
      domain: 'forecast',
      model_id: 'ts_forecast_suite',
      model_version: 'v2.ts_ensemble',
      active_model_mode: 'BASELINE_FALLBACK',
      reason: 'Holiday demand shock makes moving average safer this week.',
    }
  );
  assert.equal(toggleRes.status, 200);
  assert.equal(toggleRes.json.active_model_mode, 'BASELINE_FALLBACK');

  const ruleRes = await apiJson(env, 'tok_alpha', 'POST', '/api/v2/model-governance/rules', {
    idempotency_key: 'rule_save_1',
    rule_key: 'MAX_WAPE_DEGRADATION_BPS',
    value_int: 650,
    branch_id: '*',
    effective_from: '2026-05-01',
    verification_status: 'VERIFIED',
    note: 'Finance committee verified threshold',
  });
  assert.equal(ruleRes.status, 201);

  const overview = await apiJson(
    env,
    'tok_alpha',
    'GET',
    '/api/v2/model-governance/overview?as_of_date=2026-05-01'
  );
  assert.equal(overview.status, 200);
  assert.equal(
    (overview.json.policy as { max_wape_degradation_bps: number }).max_wape_degradation_bps,
    650
  );
  const profiles = overview.json.profiles as Array<{ model_id: string; active_model_mode: string }>;
  assert.ok(
    profiles.some((p) => p.model_id === 'ts_forecast_suite' && p.active_model_mode === 'BASELINE_FALLBACK')
  );
});


test('model governance isolates branch provenance, overrides, rules, backtests and global mode changes', async () => {
  const { sqlite, env } = createMigratedTestEnv();
  try {
    seedVendorTenant(sqlite, { uid: 'biz_mg_branch', username: 'mgbranch', token: 'tok_mg_branch' });
    const now = new Date().toISOString();
    sqlite.prepare(`
      INSERT INTO branches (business_id, id, legal_entity_id, code, name, is_default, active, created_at, updated_at)
      VALUES (?, 'branch_b', ?, 'BR-B', 'Branch B', 0, 1, ?, ?)
    `).run('biz_mg_branch', 'le_biz_mg_branch', now, now);

    const managerId = 'stf_mg_branch_manager';
    seedTestStaff(sqlite, { businessId: 'biz_mg_branch', staffId: managerId, role: 'manager' });
    sqlite.prepare(`UPDATE role_assignments SET scope_type = 'branch', scope_id = 'main'
      WHERE business_id = ? AND staff_id = ?`).run('biz_mg_branch', managerId);

    const figureBody = (branchId: string, figureKey: string) => ({
      idempotency_key: 'shared-figure-key',
      figures: [{
        branch_id: branchId,
        figure_key: figureKey,
        figure_label: figureKey,
        domain: 'risk',
        point_value_text: 'KES 10,000',
        point_value_minor: 1000000,
        model_id: 'risk_branch_model',
        model_version: 'v1',
      }],
    });
    const mainFigure = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/figures/upsert',
      figureBody('main', 'risk_main_branch'));
    const branchBFigure = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/figures/upsert',
      figureBody('branch_b', 'risk_branch_b'));
    assert.equal(mainFigure.status, 201, JSON.stringify(mainFigure.json));
    assert.equal(branchBFigure.status, 201, JSON.stringify(branchBFigure.json));
    const figureRows = sqlite.prepare(
      'SELECT branch_id, figure_key FROM analytic_figure_provenance WHERE business_id = ? ORDER BY branch_id'
    ).all('biz_mg_branch') as Array<{ branch_id: string; figure_key: string }>;
    assert.deepEqual(figureRows.map((row) => ({ ...row })), [
      { branch_id: 'branch_b', figure_key: 'risk_branch_b' },
      { branch_id: 'main', figure_key: 'risk_main_branch' },
    ]);

    const mixedBatch = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/figures/upsert', {
      idempotency_key: 'mixed-branch-figure-batch',
      figures: [
        { ...figureBody('main', 'risk_mixed_main').figures[0] },
        { ...figureBody('branch_b', 'risk_mixed_b').figures[0] },
      ],
    });
    assert.equal(mixedBatch.status, 400);

    const overrideBody = (branchId: string, figureKey: string) => ({
      idempotency_key: 'shared-override-key',
      branch_id: branchId,
      domain: 'risk',
      figure_key: figureKey,
      override_value_text: 'KES 9,000',
      reason: 'Reviewed and approved by the branch finance controller.',
    });
    const mainOverride = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/overrides',
      overrideBody('main', 'risk_main_branch'));
    const branchBOverride = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/overrides',
      overrideBody('branch_b', 'risk_branch_b'));
    assert.equal(mainOverride.status, 201, JSON.stringify(mainOverride.json));
    assert.equal(branchBOverride.status, 201, JSON.stringify(branchBOverride.json));
    const mainOverrideId = String((mainOverride.json.override as { id: string }).id);
    const branchBOverrideId = String((branchBOverride.json.override as { id: string }).id);

    const mainFigureView = await apiJson(env, 'tok_mg_branch', 'GET',
      '/api/v2/model-governance/figure?figure_key=risk_main_branch&branch_id=main');
    assert.equal(mainFigureView.status, 200);
    const visibleHistory = mainFigureView.json.override_history as Array<{ id: string; branch_id: string }>;
    assert.ok(visibleHistory.some((row) => row.id === mainOverrideId));
    assert.ok(!visibleHistory.some((row) => row.id === branchBOverrideId));

    const mainRevert = await apiJson(env, 'tok_mg_branch', 'POST',
      `/api/v2/model-governance/overrides/${mainOverrideId}/revert`,
      { idempotency_key: 'shared-revert-key', reason: 'Main branch correction completed.' });
    const branchBRevert = await apiJson(env, 'tok_mg_branch', 'POST',
      `/api/v2/model-governance/overrides/${branchBOverrideId}/revert`,
      { idempotency_key: 'shared-revert-key', reason: 'Branch B correction completed.' });
    assert.equal(mainRevert.status, 200, JSON.stringify(mainRevert.json));
    assert.equal(branchBRevert.status, 200, JSON.stringify(branchBRevert.json));
    const overrideStatuses = sqlite.prepare(
      'SELECT id, status FROM analytic_figure_overrides WHERE business_id = ? ORDER BY id'
    ).all('biz_mg_branch') as Array<{ id: string; status: string }>;
    assert.ok(overrideStatuses.every((row) => row.status === 'REVERTED'));

    const ruleBody = (branchId: string) => ({
      idempotency_key: 'shared-rule-key',
      branch_id: branchId,
      rule_key: 'MAX_WAPE_DEGRADATION_BPS',
      value_int: branchId === 'main' ? 500 : 700,
      effective_from: '2026-12-01',
    });
    const mainRule = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/rules', ruleBody('main'));
    const branchBRule = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/rules', ruleBody('branch_b'));
    assert.equal(mainRule.status, 201, JSON.stringify(mainRule.json));
    assert.equal(branchBRule.status, 201, JSON.stringify(branchBRule.json));
    const ruleRows = sqlite.prepare(
      'SELECT branch_id, value_int FROM model_governance_rules WHERE business_id = ? AND rule_key = ? ORDER BY branch_id'
    ).all('biz_mg_branch', 'MAX_WAPE_DEGRADATION_BPS') as Array<{ branch_id: string; value_int: number }>;
    assert.deepEqual(ruleRows.map((row) => ({ ...row })), [
      { branch_id: 'branch_b', value_int: 700 },
      { branch_id: 'main', value_int: 500 },
    ]);

    const mainBacktest = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/backtest/run', {
      idempotency_key: 'shared-backtest-key', branch_id: 'main', async_job: true,
      eval_period_ym: '2026-12', as_of_date: '2026-12-17',
    });
    const branchBBacktest = await apiJson(env, 'tok_mg_branch', 'POST', '/api/v2/model-governance/backtest/run', {
      idempotency_key: 'shared-backtest-key', branch_id: 'branch_b', async_job: true,
      eval_period_ym: '2026-12', as_of_date: '2026-12-17',
    });
    assert.equal(mainBacktest.status, 202, JSON.stringify(mainBacktest.json));
    assert.equal(branchBBacktest.status, 202, JSON.stringify(branchBBacktest.json));
    assert.notEqual(
      (mainBacktest.json.job as { id: string }).id,
      (branchBBacktest.json.job as { id: string }).id
    );

    const branchManagerToggle = await apiJson(
      env,
      'tok_mg_branch',
      'POST',
      '/api/v2/model-governance/fallback/toggle',
      {
        idempotency_key: 'branch-manager-global-toggle',
        domain: 'forecast',
        model_id: 'global_forecast_model',
        active_model_mode: 'BASELINE_FALLBACK',
        reason: 'Branch manager must not change business-wide model mode.',
      },
      { 'x-staff-id': managerId }
    );
    assert.equal(branchManagerToggle.status, 403);
  } finally {
    sqlite.close();
  }
});
