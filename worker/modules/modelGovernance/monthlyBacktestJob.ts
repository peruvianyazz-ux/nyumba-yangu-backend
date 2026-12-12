import {
  evaluateBoundedModelBacktest,
  parseDataProvenance,
  resolveEffectiveModelGovernancePolicy,
  safeJsonObject,
  safeJsonStringArray,
} from '../../../src/shared/modelGovernance/engine.ts';
import type {
  BacktestSamplePair,
  DegradationStatus,
  ModelBacktestRunRecord,
  ModelDomain,
  ModelGovernancePolicyBundle,
  ModelGovernanceProfileRecord,
  ModelGovernanceRuleRecord,
} from '../../../src/shared/modelGovernance/types.ts';
import type { JobRecord } from '../../../src/shared/jobs/types.ts';
import type { Env } from '../../index.ts';
import {
  buildIdempotencyStatement,
  nextId,
  runBatches,
  type D1Statement,
} from '../_shared/operationsCommon.ts';

function addDaysIso(isoDate: string, deltaDays: number): string {
  const ms = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

interface ForecastEvalRow {
  id: string;
  business_id: string;
  branch_id: string;
  entity_type: string;
  entity_id: string;
  granularity: string;
  horizon: number;
  forecast_date: string;
  p10: number;
  p50: number;
  p90: number;
  model_id: string;
  model_version: string;
  selected_model: string | null;
  backtest_mape: number | null;
  backtest_wape: number | null;
}

interface ProfileDbRow {
  id: string;
  business_id: string;
  domain: ModelDomain;
  model_id: string;
  model_version: string;
  display_name: string;
  baseline_model_id: string;
  active_model_mode: 'LIVE' | 'BASELINE_FALLBACK';
  degradation_status: DegradationStatus;
  training_window_start: string;
  training_window_end: string;
  data_provenance_json: string;
  validation_metrics_json: string;
  known_limitations_json: string;
  last_backtest_at: string | null;
  last_backtest_run_id: string | null;
  fallback_reason: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export function mapProfileDbRow(r: ProfileDbRow): ModelGovernanceProfileRecord {
  return {
    id: r.id,
    business_id: r.business_id,
    domain: r.domain,
    model_id: r.model_id,
    model_version: r.model_version,
    display_name: r.display_name,
    baseline_model_id: r.baseline_model_id,
    active_model_mode: r.active_model_mode,
    degradation_status: r.degradation_status,
    training_window_start: r.training_window_start,
    training_window_end: r.training_window_end,
    data_provenance: parseDataProvenance(r.data_provenance_json),
    validation_metrics: safeJsonObject(r.validation_metrics_json),
    known_limitations: safeJsonStringArray(r.known_limitations_json),
    last_backtest_at: r.last_backtest_at,
    last_backtest_run_id: r.last_backtest_run_id,
    fallback_reason: r.fallback_reason,
    updated_by: r.updated_by,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export async function runMonthlyBacktestForBusiness(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId?: string | null;
    evalPeriodYm?: string | null;
    asOfDate?: string | null;
    triggeredBy: string;
    idempotencyKey?: string;
    nowIso?: string;
  }
): Promise<{
  ok: true;
  business_id: string;
  eval_period_ym: string;
  window_start: string;
  window_end: string;
  policy: ModelGovernancePolicyBundle;
  runs: ModelBacktestRunRecord[];
  fallbacks_triggered: number;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const asOfDate = (opts.asOfDate || nowIso.slice(0, 10)).slice(0, 10);
  const evalPeriodYm = (opts.evalPeriodYm || asOfDate.slice(0, 7)).slice(0, 7);
  const scopeBranch = (opts.branchId || '__consolidated__').trim() || '__consolidated__';

  const [rulesRes, profilesRes, modelRegistryRes] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM model_governance_rules
         WHERE business_id IN (?, '*') AND active = 1
         ORDER BY effective_from DESC
         LIMIT 50`
      )
      .bind(opts.businessId)
      .all<ModelGovernanceRuleRecord>()
      .catch(() => ({ results: [] as ModelGovernanceRuleRecord[] })),
    db
      .prepare(
        `SELECT * FROM model_governance_profiles
         WHERE business_id IN (?, '*')
         ORDER BY CASE WHEN business_id = ? THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 40`
      )
      .bind(opts.businessId, opts.businessId)
      .all<ProfileDbRow>()
      .catch(() => ({ results: [] as ProfileDbRow[] })),
    db
      .prepare(
        `SELECT id, business_id, model_id, version, trained_on_start, trained_on_end,
                validation_metrics_json, status, created_at
         FROM model_registry
         WHERE business_id IN (?, '*')
         ORDER BY created_at DESC
         LIMIT 20`
      )
      .bind(opts.businessId)
      .all<{
        id: string;
        business_id: string;
        model_id: string;
        version: string;
        trained_on_start: string;
        trained_on_end: string;
        validation_metrics_json: string;
        status: 'SHADOW' | 'ACTIVE' | 'DEPRECATED';
        created_at: string;
      }>()
      .catch(() => ({ results: [] })),
  ]);

  const policy = resolveEffectiveModelGovernancePolicy(
    rulesRes.results || [],
    asOfDate,
    scopeBranch === '__consolidated__' ? '*' : scopeBranch
  );

  const windowEnd = asOfDate;
  const windowStart = addDaysIso(windowEnd, -policy.backtest_lookback_days);

  // Bounded reads of matured forecasts and realized daily rollups inside the evaluation window.
  const [forecastsRes, skuActualsRes, catActualsRes, cashActualsRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, business_id, branch_id, entity_type, entity_id, granularity, horizon,
                forecast_date, p10, p50, p90, model_id, model_version, selected_model,
                backtest_mape, backtest_wape
         FROM forecasts
         WHERE business_id = ?
           AND forecast_date BETWEEN ? AND ?
         ORDER BY forecast_date DESC
         LIMIT 60`
      )
      .bind(opts.businessId, windowStart, windowEnd)
      .all<ForecastEvalRow>()
      .catch(() => ({ results: [] as ForecastEvalRow[] })),
    db
      .prepare(
        `SELECT branch_id, business_date, sku_id, qty_sold, revenue_minor
         FROM daily_sku_branch_summary
         WHERE business_id = ?
           AND business_date BETWEEN ? AND ?
         ORDER BY business_date ASC
         LIMIT 120`
      )
      .bind(opts.businessId, windowStart, windowEnd)
      .all<{
        branch_id: string;
        business_date: string;
        sku_id: string;
        qty_sold: number;
        revenue_minor: number;
      }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT branch_id, business_date, category, qty_sold, revenue_minor
         FROM daily_category_summary
         WHERE business_id = ?
           AND business_date BETWEEN ? AND ?
         ORDER BY business_date ASC
         LIMIT 120`
      )
      .bind(opts.businessId, windowStart, windowEnd)
      .all<{
        branch_id: string;
        business_date: string;
        category: string;
        qty_sold: number;
        revenue_minor: number;
      }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT branch_id, business_date, net_cash_flow_minor,
                (cash_in_minor + mpesa_in_minor + card_in_minor + bank_in_minor + wallet_in_minor) AS inflow_minor
         FROM daily_cash_summary
         WHERE business_id = ?
           AND business_date BETWEEN ? AND ?
         ORDER BY business_date ASC
         LIMIT 120`
      )
      .bind(opts.businessId, windowStart, windowEnd)
      .all<{
        branch_id: string;
        business_date: string;
        net_cash_flow_minor: number;
        inflow_minor: number;
      }>()
      .catch(() => ({ results: [] })),
  ]);

  // Index actuals by entity + date and accumulate trailing means for simple baseline
  const actualMap = new Map<string, number>();
  const entityHistory = new Map<string, number[]>();
  const pushActual = (keyPrefix: string, date: string, value: number) => {
    actualMap.set(`${keyPrefix}::${date}`, value);
    const list = entityHistory.get(keyPrefix) || [];
    list.push(value);
    entityHistory.set(keyPrefix, list);
  };

  const branchRevenueMap = new Map<string, number>();
  const bizRevenueMap = new Map<string, number>();

  for (const r of skuActualsRes.results || []) {
    pushActual(`sku::${r.branch_id}::${r.sku_id}`, r.business_date, Number(r.qty_sold) || 0);
  }
  for (const r of catActualsRes.results || []) {
    const rev = Number(r.revenue_minor) || 0;
    pushActual(`category::${r.branch_id}::${r.category}`, r.business_date, Number(r.qty_sold) || 0);
    const brKey = `${r.branch_id}::${r.business_date}`;
    branchRevenueMap.set(brKey, (branchRevenueMap.get(brKey) || 0) + rev);
    bizRevenueMap.set(r.business_date, (bizRevenueMap.get(r.business_date) || 0) + rev);
  }
  for (const [k, rev] of branchRevenueMap.entries()) {
    const [br, dt] = k.split('::');
    pushActual(`branch::${br}::${br}`, dt, rev);
  }
  for (const [dt, rev] of bizRevenueMap.entries()) {
    pushActual(`business::main::business`, dt, rev);
  }
  for (const r of cashActualsRes.results || []) {
    pushActual(
      `cash_branch::${r.branch_id}::${r.branch_id}`,
      r.business_date,
      Number(r.net_cash_flow_minor) || 0
    );
  }

  const trailingBaselineFor = (keyPrefix: string, fallback: number): number => {
    const hist = entityHistory.get(keyPrefix);
    if (!hist || hist.length === 0) return fallback;
    const slice = hist.slice(-7);
    const sum = slice.reduce((acc, v) => acc + v, 0);
    return sum / slice.length;
  };

  // Merge profiles so business-specific overrides '*'
  const profileMap = new Map<string, ModelGovernanceProfileRecord>();
  for (const row of profilesRes.results || []) {
    const mapped = mapProfileDbRow(row);
    const key = `${mapped.domain}::${mapped.model_id}`;
    if (!profileMap.has(key) || mapped.business_id === opts.businessId) {
      profileMap.set(key, mapped);
    }
  }

  const forecastDefaultProfile =
    profileMap.get('forecast::ts_forecast_suite') ||
    Array.from(profileMap.values()).find((p) => p.domain === 'forecast') ||
    null;

  // Group matured forecasts by (model_id, model_version)
  const samplesByModel = new Map<
    string,
    { modelId: string; modelVersion: string; samples: BacktestSamplePair[] }
  >();

  for (const f of forecastsRes.results || []) {
    const keyPrefix = `${f.entity_type}::${f.branch_id}::${f.entity_id}`;
    const exactActual = actualMap.get(`${keyPrefix}::${f.forecast_date}`);
    if (exactActual === undefined) continue;
    const basePred = trailingBaselineFor(keyPrefix, Number(f.p50) || 0);
    const mKey = `${f.model_id}::${f.model_version}`;
    const bucket = samplesByModel.get(mKey) || {
      modelId: f.model_id,
      modelVersion: f.model_version,
      samples: [],
    };
    bucket.samples.push({
      entity_type: f.entity_type,
      entity_id: f.entity_id,
      branch_id: f.branch_id,
      forecast_date: f.forecast_date,
      p10: Number(f.p10),
      p50: Number(f.p50),
      p90: Number(f.p90),
      actual: exactActual,
      baseline_pred: basePred,
    });
    samplesByModel.set(mKey, bucket);
  }

  const stmts: D1Statement[] = [];
  const runs: ModelBacktestRunRecord[] = [];
  let fallbacksTriggered = 0;

  const modelEntries = Array.from(samplesByModel.values());
  if (modelEntries.length === 0) {
    // Ensure at least one bounded monthly audit run is logged for the primary forecast model
    const baseProfile = forecastDefaultProfile;
    const mId = baseProfile?.model_id || 'ts_forecast_suite';
    const mVer = baseProfile?.model_version || 'v2.ts_ensemble';
    const bId = baseProfile?.baseline_model_id || 'moving_average_7d';
    const runId = nextId('mbt');
    const idem = `mbt_empty:${evalPeriodYm}:${mId}:${mVer}:${Date.now().toString(36)}`;
    const runRec: ModelBacktestRunRecord = {
      id: runId,
      business_id: opts.businessId,
      branch_id: scopeBranch,
      domain: 'forecast',
      model_id: mId,
      model_version: mVer,
      baseline_model_id: bId,
      eval_period_ym: evalPeriodYm,
      window_start: windowStart,
      window_end: windowEnd,
      sample_count: 0,
      live_wape_bps: null,
      live_mape_bps: null,
      baseline_wape_bps: null,
      baseline_mape_bps: null,
      coverage80_bps: null,
      degradation_bps: null,
      status: 'INSUFFICIENT_DATA',
      auto_fallback_triggered: false,
      fallback_reason: null,
      metrics_detail: { note: 'No matured forecast-vs-actual pairs found in evaluation window.' },
      triggered_by: opts.triggeredBy,
      idempotency_key: opts.idempotencyKey ? `${opts.idempotencyKey}:0` : idem,
      created_at: nowIso,
    };
    runs.push(runRec);
    stmts.push(
      db
        .prepare(
          `INSERT INTO model_backtest_runs (
            id, business_id, branch_id, domain, model_id, model_version, baseline_model_id,
            eval_period_ym, window_start, window_end, sample_count,
            live_wape_bps, live_mape_bps, baseline_wape_bps, baseline_mape_bps,
            coverage80_bps, degradation_bps, status, auto_fallback_triggered,
            fallback_reason, metrics_detail_json, triggered_by, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          runRec.id,
          runRec.business_id,
          runRec.branch_id,
          runRec.domain,
          runRec.model_id,
          runRec.model_version,
          runRec.baseline_model_id,
          runRec.eval_period_ym,
          runRec.window_start,
          runRec.window_end,
          runRec.sample_count,
          runRec.live_wape_bps,
          runRec.live_mape_bps,
          runRec.baseline_wape_bps,
          runRec.baseline_mape_bps,
          runRec.coverage80_bps,
          runRec.degradation_bps,
          runRec.status,
          0,
          runRec.fallback_reason,
          JSON.stringify(runRec.metrics_detail),
          runRec.triggered_by,
          runRec.idempotency_key,
          runRec.created_at
        )
    );
  } else {
    for (let idx = 0; idx < modelEntries.length; idx += 1) {
      const entry = modelEntries[idx];
      const matchedProfile =
        profileMap.get(`forecast::${entry.modelId}`) || forecastDefaultProfile;
      const matchedRegistry = (modelRegistryRes.results || []).find(
        (m) => m.model_id === entry.modelId && m.version === entry.modelVersion
      );
      const valMetrics = matchedRegistry
        ? safeJsonObject(matchedRegistry.validation_metrics_json)
        : matchedProfile?.validation_metrics || {};

      const priorValWapeRaw =
        typeof valMetrics.wape_bps === 'number'
          ? valMetrics.wape_bps
          : typeof valMetrics.wape === 'number'
            ? valMetrics.wape * 100
            : typeof valMetrics.target_wape_bps === 'number'
              ? valMetrics.target_wape_bps
              : null;
      const priorValMapeRaw =
        typeof valMetrics.mape_bps === 'number'
          ? valMetrics.mape_bps
          : typeof valMetrics.mape === 'number'
            ? valMetrics.mape * 100
            : null;

      const baselineModelId = matchedProfile?.baseline_model_id || 'moving_average_7d';
      const evalRes = evaluateBoundedModelBacktest({
        samples: entry.samples,
        policy,
        priorValidationWapeBps: priorValWapeRaw,
        priorValidationMapeBps: priorValMapeRaw,
        baselineModelId,
      });

      const runId = nextId('mbt');
      const runIdem = opts.idempotencyKey
        ? `${opts.idempotencyKey}:${idx}`
        : `mbt:${evalPeriodYm}:${entry.modelId}:${entry.modelVersion}:${idx}`;

      const runRec: ModelBacktestRunRecord = {
        id: runId,
        business_id: opts.businessId,
        branch_id: scopeBranch,
        domain: 'forecast',
        model_id: entry.modelId,
        model_version: entry.modelVersion,
        baseline_model_id: baselineModelId,
        eval_period_ym: evalPeriodYm,
        window_start: windowStart,
        window_end: windowEnd,
        sample_count: evalRes.sample_count,
        live_wape_bps: evalRes.live_wape_bps,
        live_mape_bps: evalRes.live_mape_bps,
        baseline_wape_bps: evalRes.baseline_wape_bps,
        baseline_mape_bps: evalRes.baseline_mape_bps,
        coverage80_bps: evalRes.coverage80_bps,
        degradation_bps: evalRes.degradation_bps,
        status: evalRes.status,
        auto_fallback_triggered: evalRes.auto_fallback_triggered,
        fallback_reason: evalRes.fallback_reason,
        metrics_detail: {
          breached_checks: evalRes.breached_checks,
          prior_validation_wape_bps: priorValWapeRaw,
          prior_validation_mape_bps: priorValMapeRaw,
        },
        triggered_by: opts.triggeredBy,
        idempotency_key: runIdem,
        created_at: nowIso,
      };
      runs.push(runRec);

      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO model_backtest_runs (
              id, business_id, branch_id, domain, model_id, model_version, baseline_model_id,
              eval_period_ym, window_start, window_end, sample_count,
              live_wape_bps, live_mape_bps, baseline_wape_bps, baseline_mape_bps,
              coverage80_bps, degradation_bps, status, auto_fallback_triggered,
              fallback_reason, metrics_detail_json, triggered_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            runRec.id,
            runRec.business_id,
            runRec.branch_id,
            runRec.domain,
            runRec.model_id,
            runRec.model_version,
            runRec.baseline_model_id,
            runRec.eval_period_ym,
            runRec.window_start,
            runRec.window_end,
            runRec.sample_count,
            runRec.live_wape_bps,
            runRec.live_mape_bps,
            runRec.baseline_wape_bps,
            runRec.baseline_mape_bps,
            runRec.coverage80_bps,
            runRec.degradation_bps,
            runRec.status,
            runRec.auto_fallback_triggered ? 1 : 0,
            runRec.fallback_reason,
            JSON.stringify(runRec.metrics_detail),
            runRec.triggered_by,
            runRec.idempotency_key,
            runRec.created_at
          )
      );

      // Persist governance profile state for this business & model
      const nextMode = evalRes.auto_fallback_triggered
        ? 'BASELINE_FALLBACK'
        : matchedProfile?.active_model_mode || 'LIVE';
      const profId = `mgp_${opts.businessId}_forecast_${entry.modelId}_${entry.modelVersion}`
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 96);

      const updatedMetrics = {
        ...valMetrics,
        last_backtest_wape_bps: evalRes.live_wape_bps,
        last_backtest_mape_bps: evalRes.live_mape_bps,
        last_baseline_wape_bps: evalRes.baseline_wape_bps,
        last_coverage80_bps: evalRes.coverage80_bps,
        last_sample_count: evalRes.sample_count,
      };

      stmts.push(
        db
          .prepare(
            `INSERT INTO model_governance_profiles (
              id, business_id, domain, model_id, model_version, display_name,
              baseline_model_id, active_model_mode, degradation_status,
              training_window_start, training_window_end,
              data_provenance_json, validation_metrics_json, known_limitations_json,
              last_backtest_at, last_backtest_run_id, fallback_reason,
              updated_by, created_at, updated_at
            ) VALUES (?, ?, 'forecast', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, domain, model_id, model_version) DO UPDATE SET
              active_model_mode = CASE
                WHEN excluded.degradation_status = 'FALLEN_BACK' THEN 'BASELINE_FALLBACK'
                ELSE model_governance_profiles.active_model_mode
              END,
              degradation_status = excluded.degradation_status,
              validation_metrics_json = excluded.validation_metrics_json,
              last_backtest_at = excluded.last_backtest_at,
              last_backtest_run_id = excluded.last_backtest_run_id,
              fallback_reason = COALESCE(excluded.fallback_reason, model_governance_profiles.fallback_reason),
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`
          )
          .bind(
            profId,
            opts.businessId,
            entry.modelId,
            entry.modelVersion,
            matchedProfile?.display_name || `Forecast Model (${entry.modelId})`,
            baselineModelId,
            nextMode,
            evalRes.status,
            matchedRegistry?.trained_on_start || windowStart,
            matchedRegistry?.trained_on_end || windowEnd,
            JSON.stringify(
              matchedProfile?.data_provenance || {
                sources: ['forecasts', 'daily_sku_branch_summary', 'daily_category_summary'],
                sample_count: evalRes.sample_count,
                date_range: `${windowStart}..${windowEnd}`,
              }
            ),
            JSON.stringify(updatedMetrics),
            JSON.stringify(
              matchedProfile?.known_limitations || [
                'Requires at least MIN_BACKTEST_SAMPLES matured observations before flagging accuracy drift.',
              ]
            ),
            nowIso,
            runId,
            evalRes.fallback_reason,
            opts.triggeredBy,
            nowIso,
            nowIso
          )
      );

      if (evalRes.auto_fallback_triggered) {
        fallbacksTriggered += 1;
        // Deprecate business-owned degraded live model in model_registry & register baseline as ACTIVE
        if (matchedRegistry && matchedRegistry.business_id === opts.businessId) {
          stmts.push(
            db
              .prepare(
                `UPDATE model_registry
                 SET status = 'DEPRECATED'
                 WHERE id = ? AND business_id = ?`
              )
              .bind(matchedRegistry.id, opts.businessId)
          );
        }
        const baseModelPk = `mdl_${opts.businessId}_${baselineModelId}_baseline`
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 96);
        stmts.push(
          db
            .prepare(
              `INSERT INTO model_registry (
                id, business_id, model_id, version, trained_on_start, trained_on_end,
                parameters_json, validation_metrics_json, status, created_by, created_at
              ) VALUES (?, ?, ?, 'baseline_auto', ?, ?, ?, ?, 'ACTIVE', ?, ?)
              ON CONFLICT(business_id, model_id, version) DO UPDATE SET
                trained_on_start = excluded.trained_on_start,
                trained_on_end = excluded.trained_on_end,
                validation_metrics_json = excluded.validation_metrics_json,
                status = 'ACTIVE'`
            )
            .bind(
              baseModelPk,
              opts.businessId,
              baselineModelId,
              windowStart,
              windowEnd,
              JSON.stringify({
                fallback_from_model_id: entry.modelId,
                fallback_from_version: entry.modelVersion,
                reason: evalRes.fallback_reason,
              }),
              JSON.stringify({
                baseline_wape_bps: evalRes.baseline_wape_bps,
                baseline_mape_bps: evalRes.baseline_mape_bps,
                fallback_run_id: runId,
              }),
              opts.triggeredBy,
              nowIso
            )
        );
      }
    }
  }

  const responsePayload = {
    ok: true as const,
    business_id: opts.businessId,
    eval_period_ym: evalPeriodYm,
    window_start: windowStart,
    window_end: windowEnd,
    policy,
    runs,
    fallbacks_triggered: fallbacksTriggered,
  };

  if (opts.idempotencyKey) {
    stmts.push(
      buildIdempotencyStatement(
        db,
        opts.businessId,
        opts.idempotencyKey,
        'model_backtest_runs',
        runs[0]?.id || evalPeriodYm,
        responsePayload,
        nowIso
      )
    );
  }

  if (stmts.length > 0) {
    await runBatches(db, stmts);
  }

  return responsePayload;
}

export async function processMonthlyModelBacktestJob(
  env: Env,
  job: JobRecord,
  payload: Record<string, unknown>,
  nowIso: string
): Promise<{ output: Record<string, unknown> }> {
  const evalPeriodYm =
    typeof payload.eval_period_ym === 'string' && /^\d{4}-\d{2}$/.test(payload.eval_period_ym)
      ? payload.eval_period_ym
      : nowIso.slice(0, 7);
  const asOfDate =
    typeof payload.as_of_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.as_of_date)
      ? payload.as_of_date
      : nowIso.slice(0, 10);

  const res = await runMonthlyBacktestForBusiness(env.DB, {
    businessId: job.business_id,
    branchId: job.branch_id || '__consolidated__',
    evalPeriodYm,
    asOfDate,
    triggeredBy: 'job:model_backtest_monthly',
    nowIso,
  });

  return {
    output: {
      handler: 'model_backtest_monthly',
      business_id: job.business_id,
      eval_period_ym: res.eval_period_ym,
      runs_count: res.runs.length,
      fallbacks_triggered: res.fallbacks_triggered,
      statuses: res.runs.map((r) => ({
        model_id: r.model_id,
        model_version: r.model_version,
        status: r.status,
        auto_fallback_triggered: r.auto_fallback_triggered,
      })),
      processed_at: nowIso,
    },
  };
}

export async function enqueueMonthlyModelBacktestJobs(
  db: Env['DB'],
  nowIso: string,
  forceMonthly?: boolean
): Promise<D1Statement[]> {
  const todayDate = nowIso.slice(0, 10);
  const dayOfMonth = Number(todayDate.slice(8, 10) || '1');
  if (!forceMonthly && dayOfMonth !== 1) {
    return [];
  }

  const periodYm = todayDate.slice(0, 7);
  const idemKey = `monthly_backtest:${periodYm}`;

  const bizRes = await db
    .prepare(
      `SELECT b.id AS business_id, b.default_branch_id
       FROM businesses b
       WHERE UPPER(COALESCE(b.status, 'active')) = 'ACTIVE'
         AND NOT EXISTS (
           SELECT 1 FROM jobs j
           WHERE j.business_id = b.id
             AND j.type = 'model_backtest_monthly'
             AND j.idempotency_key = ?
         )
       LIMIT 10`
    )
    .bind(idemKey)
    .all<{ business_id: string; default_branch_id: string }>()
    .catch(() => ({ results: [] as Array<{ business_id: string; default_branch_id: string }> }));

  const stmts: D1Statement[] = [];
  for (const biz of bizRes.results || []) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO jobs (
            id, business_id, branch_id, type, payload, status, attempts, max_attempts,
            next_run_at, idempotency_key, last_error, created_at, updated_at
          ) VALUES (?, ?, ?, 'model_backtest_monthly', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
        )
        .bind(
          `job_mbt_${biz.business_id}_${periodYm}`.slice(0, 96),
          biz.business_id,
          biz.default_branch_id || 'main',
          JSON.stringify({
            eval_period_ym: periodYm,
            as_of_date: todayDate,
          }),
          nowIso,
          idemKey,
          nowIso,
          nowIso
        )
    );
  }
  return stmts;
}
