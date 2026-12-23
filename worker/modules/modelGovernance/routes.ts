import {
  MODEL_GOVERNANCE_RULE_META,
  parseDataProvenance,
  resolveEffectiveModelGovernancePolicy,
  safeJsonInputsArray,
  safeJsonObject,
  safeJsonStringArray,
} from '../../../src/shared/modelGovernance/engine.ts';
import type {
  AnalyticFigureOverrideRecord,
  AnalyticFigureProvenanceRecord,
  ModelBacktestRunRecord,
  ModelDomain,
  ModelGovernanceProfileRecord,
  ModelGovernanceRuleKey,
  ModelGovernanceRuleRecord,
} from '../../../src/shared/modelGovernance/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  type BusinessContext,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBusinessId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import type { WorkerModule } from '../registry.ts';
import {
  mapProfileDbRow,
  runMonthlyBacktestForBusiness,
} from './monthlyBacktestJob.ts';

const VALID_DOMAINS = new Set<ModelDomain>([
  'forecast',
  'risk',
  'business_health',
  'cash_flow',
  'inventory_science',
  'fraud',
  'pricing',
  'simulation',
  'erp',
]);

const VALID_RULE_KEYS = new Set<ModelGovernanceRuleKey>(
  Object.keys(MODEL_GOVERNANCE_RULE_META) as ModelGovernanceRuleKey[]
);

function assertCanWriteGovernance(ctx: BusinessContext, actionLabel: string): void {
  const role = (ctx.role || '').toLowerCase();
  if (!['admin', 'owner', 'manager', 'accountant'].includes(role)) {
    throw new GuardError(
      403,
      'FORBIDDEN',
      `Role '${ctx.role}' cannot ${actionLabel}.`
    );
  }
}

function normalizeScopeBranch(ctx: BusinessContext, requested: unknown): string {
  return resolveConsolidatedOrBranchScope(ctx, requested, { allowStar: true });
}

function scopeModelGovernanceIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  const op = (cleanText(operation, 64) || 'operation').replace(/[^a-zA-Z0-9:_-]/g, '_');
  const branch = (cleanText(branchId, 48) || '__consolidated__').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `model-governance:${op}:${branch}:${rawKey}`;
}

interface FigureProvenanceDbRow {
  id: string;
  business_id: string;
  branch_id: string;
  domain: ModelDomain;
  figure_key: string;
  figure_label: string;
  point_value_text: string;
  point_value_minor: number | null;
  unit: string;
  ci_lower_text: string | null;
  ci_upper_text: string | null;
  confidence_level_bps: number | null;
  data_provenance_json: string;
  model_id: string;
  model_version: string;
  baseline_model_id: string;
  calculation_date: string;
  training_window_start: string;
  training_window_end: string;
  validation_metrics_json: string;
  known_limitations_json: string;
  inputs_json: string;
  active_override_id: string | null;
  idempotency_key: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface OverrideDbRow {
  id: string;
  business_id: string;
  branch_id: string;
  figure_id: string | null;
  figure_key: string;
  domain: ModelDomain;
  figure_label: string;
  original_value_text: string;
  override_value_text: string;
  override_value_minor: number | null;
  reason: string;
  model_id: string | null;
  model_version: string | null;
  status: 'ACTIVE' | 'REVERTED';
  overridden_by: string;
  overridden_at: string;
  reverted_by: string | null;
  reverted_at: string | null;
  revert_reason: string | null;
  idempotency_key: string;
  created_at: string;
}

interface BacktestRunDbRow {
  id: string;
  business_id: string;
  branch_id: string;
  domain: ModelDomain;
  model_id: string;
  model_version: string;
  baseline_model_id: string;
  eval_period_ym: string;
  window_start: string;
  window_end: string;
  sample_count: number;
  live_wape_bps: number | null;
  live_mape_bps: number | null;
  baseline_wape_bps: number | null;
  baseline_mape_bps: number | null;
  coverage80_bps: number | null;
  degradation_bps: number | null;
  status: 'HEALTHY' | 'DEGRADING' | 'FALLEN_BACK' | 'INSUFFICIENT_DATA';
  auto_fallback_triggered: number;
  fallback_reason: string | null;
  metrics_detail_json: string;
  triggered_by: string;
  idempotency_key: string;
  created_at: string;
}

function mapOverrideRow(r: OverrideDbRow): AnalyticFigureOverrideRecord {
  return {
    id: r.id,
    business_id: r.business_id,
    branch_id: r.branch_id,
    figure_id: r.figure_id,
    figure_key: r.figure_key,
    domain: r.domain,
    figure_label: r.figure_label,
    original_value_text: r.original_value_text,
    override_value_text: r.override_value_text,
    override_value_minor: r.override_value_minor,
    reason: r.reason,
    model_id: r.model_id,
    model_version: r.model_version,
    status: r.status,
    overridden_by: r.overridden_by,
    overridden_at: r.overridden_at,
    reverted_by: r.reverted_by,
    reverted_at: r.reverted_at,
    revert_reason: r.revert_reason,
    idempotency_key: r.idempotency_key,
    created_at: r.created_at,
  };
}

function mapFigureRow(
  r: FigureProvenanceDbRow,
  overrideById?: Map<string, AnalyticFigureOverrideRecord>
): AnalyticFigureProvenanceRecord {
  return {
    id: r.id,
    business_id: r.business_id,
    branch_id: r.branch_id,
    domain: r.domain,
    figure_key: r.figure_key,
    figure_label: r.figure_label,
    point_value_text: r.point_value_text,
    point_value_minor: r.point_value_minor,
    unit: r.unit,
    ci_lower_text: r.ci_lower_text,
    ci_upper_text: r.ci_upper_text,
    confidence_level_bps: r.confidence_level_bps,
    data_provenance: parseDataProvenance(r.data_provenance_json),
    model_id: r.model_id,
    model_version: r.model_version,
    baseline_model_id: r.baseline_model_id,
    calculation_date: r.calculation_date,
    training_window_start: r.training_window_start,
    training_window_end: r.training_window_end,
    validation_metrics: safeJsonObject(r.validation_metrics_json),
    known_limitations: safeJsonStringArray(r.known_limitations_json),
    inputs: safeJsonInputsArray(r.inputs_json),
    active_override_id: r.active_override_id,
    active_override:
      r.active_override_id && overrideById ? overrideById.get(r.active_override_id) || null : null,
    idempotency_key: r.idempotency_key,
    created_by: r.created_by,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

function mapBacktestRunRow(r: BacktestRunDbRow): ModelBacktestRunRecord {
  return {
    id: r.id,
    business_id: r.business_id,
    branch_id: r.branch_id,
    domain: r.domain,
    model_id: r.model_id,
    model_version: r.model_version,
    baseline_model_id: r.baseline_model_id,
    eval_period_ym: r.eval_period_ym,
    window_start: r.window_start,
    window_end: r.window_end,
    sample_count: Number(r.sample_count || 0),
    live_wape_bps: r.live_wape_bps,
    live_mape_bps: r.live_mape_bps,
    baseline_wape_bps: r.baseline_wape_bps,
    baseline_mape_bps: r.baseline_mape_bps,
    coverage80_bps: r.coverage80_bps,
    degradation_bps: r.degradation_bps,
    status: r.status,
    auto_fallback_triggered: Boolean(r.auto_fallback_triggered),
    fallback_reason: r.fallback_reason,
    metrics_detail: safeJsonObject(r.metrics_detail_json),
    triggered_by: r.triggered_by,
    idempotency_key: r.idempotency_key,
    created_at: r.created_at,
  };
}

export const modelGovernanceModule: WorkerModule = {
  name: 'modelGovernance',
  register(router) {
    // 1. Overview (profiles, rules, recent figures, active overrides, recent backtest runs)
    router.get('/api/v2/model-governance/overview', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      normalizeScopeBranch(ctx, '__consolidated__');
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();

      const [rulesRes, profilesRes, figuresRes, overridesRes, runsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM model_governance_rules
           WHERE business_id IN (?, '*') AND active = 1
           ORDER BY CASE WHEN business_id = ? THEN 0 ELSE 1 END, effective_from DESC
           LIMIT 50`
        )
          .bind(businessId, businessId)
          .all<ModelGovernanceRuleRecord>(),
        env.DB.prepare(
          `SELECT * FROM model_governance_profiles
           WHERE business_id IN (?, '*')
           ORDER BY CASE WHEN business_id = ? THEN 0 ELSE 1 END, updated_at DESC
           LIMIT 50`
        )
          .bind(businessId, businessId)
          .all<Parameters<typeof mapProfileDbRow>[0]>(),
        env.DB.prepare(
          `SELECT * FROM analytic_figure_provenance
           WHERE business_id = ?
           ORDER BY updated_at DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<FigureProvenanceDbRow>(),
        env.DB.prepare(
          `SELECT * FROM analytic_figure_overrides
           WHERE business_id = ?
           ORDER BY overridden_at DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<OverrideDbRow>(),
        env.DB.prepare(
          `SELECT * FROM model_backtest_runs
           WHERE business_id = ?
           ORDER BY created_at DESC
           LIMIT 30`
        )
          .bind(businessId)
          .all<BacktestRunDbRow>(),
      ]);

      const overrides = (overridesRes.results || []).map(mapOverrideRow);
      const overrideById = new Map<string, AnalyticFigureOverrideRecord>();
      for (const o of overrides) {
        overrideById.set(o.id, o);
      }

      // Merge business profiles over global '*' defaults cleanly by domain::model_id
      const mergedProfiles = new Map<string, ModelGovernanceProfileRecord>();
      for (const row of profilesRes.results || []) {
        const mapped = mapProfileDbRow(row);
        const key = `${mapped.domain}::${mapped.model_id}`;
        if (!mergedProfiles.has(key) || mapped.business_id === businessId) {
          mergedProfiles.set(key, mapped);
        }
      }

      const rules = rulesRes.results || [];
      const policy = resolveEffectiveModelGovernancePolicy(rules, asOfDate, '*');

      return jsonResponse({
        ok: true,
        business_id: businessId,
        as_of_date: asOfDate,
        policy,
        rules,
        profiles: Array.from(mergedProfiles.values()),
        figures: (figuresRes.results || []).map((f) => mapFigureRow(f, overrideById)),
        overrides,
        backtest_runs: (runsRes.results || []).map(mapBacktestRunRow),
      });
    });

    // 2. Single figure explainability lookup for 'About this number' drawer
    router.get('/api/v2/model-governance/figure', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const figureKey = cleanText(url.searchParams.get('figure_key'), 160);
      if (!figureKey) {
        throw new GuardError(400, 'MISSING_FIGURE_KEY', 'figure_key query parameter is required.');
      }
      const branchId = normalizeScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId === '__consolidated__' ? undefined : branchId);
      const domain = cleanText(url.searchParams.get('domain'), 40) as ModelDomain | null;

      const [figRow, overridesRes, profilesRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM analytic_figure_provenance
           WHERE business_id = ? AND figure_key = ?
             AND branch_id IN (?, '__consolidated__', '*')
           ORDER BY CASE WHEN branch_id = ? THEN 0 ELSE 1 END, updated_at DESC
           LIMIT 1`
        )
          .bind(businessId, figureKey, branchId, branchId)
          .first<FigureProvenanceDbRow>(),
        env.DB.prepare(
          `SELECT * FROM analytic_figure_overrides
           WHERE business_id = ? AND figure_key = ?
             AND branch_id IN (?, '__consolidated__', '*')
           ORDER BY overridden_at DESC
           LIMIT 20`
        )
          .bind(businessId, figureKey, branchId)
          .all<OverrideDbRow>(),
        env.DB.prepare(
          `SELECT * FROM model_governance_profiles
           WHERE business_id IN (?, '*')
           ORDER BY CASE WHEN business_id = ? THEN 0 ELSE 1 END, updated_at DESC
           LIMIT 30`
        )
          .bind(businessId, businessId)
          .all<Parameters<typeof mapProfileDbRow>[0]>(),
      ]);

      const overrideHistory = (overridesRes.results || []).map(mapOverrideRow);
      const overrideById = new Map(overrideHistory.map((o) => [o.id, o]));
      const activeOverride =
        overrideHistory.find(
          (o) =>
            o.status === 'ACTIVE' &&
            (o.branch_id === branchId || o.branch_id === '__consolidated__')
        ) || null;

      const targetDomain = figRow?.domain || domain || null;
      const targetModelId = figRow?.model_id || null;
      const allProfiles = (profilesRes.results || []).map(mapProfileDbRow);
      const matchedProfile =
        allProfiles.find(
          (p) =>
            p.business_id === businessId &&
            (targetModelId ? p.model_id === targetModelId : p.domain === targetDomain)
        ) ||
        allProfiles.find((p) =>
          targetModelId ? p.model_id === targetModelId : p.domain === targetDomain
        ) ||
        null;

      return jsonResponse({
        ok: true,
        business_id: businessId,
        figure_key: figureKey,
        figure: figRow ? mapFigureRow(figRow, overrideById) : null,
        profile: matchedProfile,
        active_override: activeOverride,
        override_history: overrideHistory,
      });
    });

    // 3. Batch upsert figure provenance records from analytics/risk/score consoles (idempotent, bounded)
    router.post('/api/v2/model-governance/figures/upsert', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      assertCanWriteGovernance(ctx, 'persist analytic figure provenance');

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const rawList = Array.isArray(body.figures)
        ? body.figures
        : body.figure && typeof body.figure === 'object'
          ? [body.figure]
          : [];
      if (rawList.length === 0 || rawList.length > 50) {
        throw new GuardError(
          400,
          'INVALID_BATCH',
          'Provide between 1 and 50 figure provenance records.'
        );
      }

      const batchBranchId = normalizeScopeBranch(
        ctx,
        (rawList[0] as Record<string, unknown>).branch_id
      );
      requirePermission(ctx, 'reports.view', batchBranchId === '__consolidated__' ? undefined : batchBranchId);
      const idempotencyKey = scopeModelGovernanceIdempotencyKey(
        'figures:upsert',
        batchBranchId,
        rawIdempotencyKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      const savedKeys: string[] = [];

      for (let i = 0; i < rawList.length; i += 1) {
        const raw = rawList[i] as Record<string, unknown>;
        const domain = cleanText(raw.domain, 40) as ModelDomain | null;
        const figureKey = cleanText(raw.figure_key, 160);
        const figureLabel = cleanText(raw.figure_label, 180);
        const pointValueText = cleanText(raw.point_value_text, 160);
        const modelId = cleanText(raw.model_id, 96);
        const modelVersion = cleanText(raw.model_version, 64);
        const baselineModelId = cleanText(raw.baseline_model_id, 96) || 'moving_average_7d';
        const calcDate = cleanText(raw.calculation_date, 32) || todayIsoDate();
        const winStart = cleanText(raw.training_window_start, 32) || calcDate;
        const winEnd = cleanText(raw.training_window_end, 32) || calcDate;

        if (!domain || !VALID_DOMAINS.has(domain)) {
          throw new GuardError(400, 'INVALID_DOMAIN', `Invalid domain at index ${i}.`);
        }
        if (!figureKey || !figureLabel || !pointValueText || !modelId || !modelVersion) {
          throw new GuardError(
            400,
            'INVALID_FIGURE',
            `Missing required figure metadata at index ${i}.`
          );
        }

        const branchId = normalizeScopeBranch(ctx, raw.branch_id);
        if (branchId !== batchBranchId) {
          throw new GuardError(400, 'MIXED_BRANCH_BATCH', 'A figure provenance batch must target one branch scope.');
        }
        const pointMinor =
          typeof raw.point_value_minor === 'number' && Number.isFinite(raw.point_value_minor)
            ? Math.round(raw.point_value_minor)
            : null;
        const confBps =
          typeof raw.confidence_level_bps === 'number' && Number.isFinite(raw.confidence_level_bps)
            ? Math.max(0, Math.min(10000, Math.round(raw.confidence_level_bps)))
            : null;

        const figId = `afp_${businessId}_${branchId}_${figureKey}`
          .replace(/[^a-zA-Z0-9_-]/g, '_')
          .slice(0, 96);

        savedKeys.push(figureKey);
        stmts.push(
          env.DB.prepare(
            `INSERT INTO analytic_figure_provenance (
              id, business_id, branch_id, domain, figure_key, figure_label,
              point_value_text, point_value_minor, unit, ci_lower_text, ci_upper_text,
              confidence_level_bps, data_provenance_json, model_id, model_version,
              baseline_model_id, calculation_date, training_window_start, training_window_end,
              validation_metrics_json, known_limitations_json, inputs_json,
              active_override_id, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, figure_key) DO UPDATE SET
              domain = excluded.domain,
              figure_label = excluded.figure_label,
              point_value_text = excluded.point_value_text,
              point_value_minor = excluded.point_value_minor,
              unit = excluded.unit,
              ci_lower_text = excluded.ci_lower_text,
              ci_upper_text = excluded.ci_upper_text,
              confidence_level_bps = excluded.confidence_level_bps,
              data_provenance_json = excluded.data_provenance_json,
              model_id = excluded.model_id,
              model_version = excluded.model_version,
              baseline_model_id = excluded.baseline_model_id,
              calculation_date = excluded.calculation_date,
              training_window_start = excluded.training_window_start,
              training_window_end = excluded.training_window_end,
              validation_metrics_json = excluded.validation_metrics_json,
              known_limitations_json = excluded.known_limitations_json,
              inputs_json = excluded.inputs_json,
              idempotency_key = excluded.idempotency_key,
              updated_at = excluded.updated_at`
          ).bind(
            figId,
            businessId,
            branchId,
            domain,
            figureKey,
            figureLabel,
            pointValueText,
            pointMinor,
            cleanText(raw.unit, 24) || 'KES',
            cleanText(raw.ci_lower_text, 120),
            cleanText(raw.ci_upper_text, 120),
            confBps,
            JSON.stringify(parseDataProvenance(raw.data_provenance)),
            modelId,
            modelVersion,
            baselineModelId,
            calcDate,
            winStart,
            winEnd,
            JSON.stringify(safeJsonObject(raw.validation_metrics)),
            JSON.stringify(safeJsonStringArray(raw.known_limitations)),
            JSON.stringify(safeJsonInputsArray(raw.inputs)),
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          )
        );
      }

      const result = {
        ok: true,
        business_id: businessId,
        saved_count: savedKeys.length,
        figure_keys: savedKeys,
        updated_at: nowIso,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'analytic_figure_provenance',
          savedKeys[0] || businessId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 4. Record human override with mandatory reason (idempotent)
    router.post('/api/v2/model-governance/overrides', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      assertCanWriteGovernance(ctx, 'override analytic figures');

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const branchId = normalizeScopeBranch(ctx, body.branch_id);
      requirePermission(ctx, 'reports.view', branchId === '__consolidated__' ? undefined : branchId);
      const idempotencyKey = scopeModelGovernanceIdempotencyKey('override:create', branchId, rawIdempotencyKey);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      const domain = cleanText(body.domain, 40) as ModelDomain | null;
      const figureKey = cleanText(body.figure_key, 160);
      const figureLabel = cleanText(body.figure_label, 180) || figureKey;
      const originalValueText = cleanText(body.original_value_text, 160) || '—';
      const overrideValueText = cleanText(body.override_value_text, 160);
      const reason = cleanText(body.reason, 500);

      if (!domain || !VALID_DOMAINS.has(domain)) {
        throw new GuardError(400, 'INVALID_DOMAIN', 'Valid model domain is required.');
      }
      if (!figureKey || !overrideValueText) {
        throw new GuardError(
          400,
          'MISSING_OVERRIDE_FIELDS',
          'figure_key and override_value_text are required.'
        );
      }
      if (!reason || reason.length < 3) {
        throw new GuardError(
          400,
          'MISSING_REASON',
          'A descriptive human override reason (min 3 chars) is mandatory.'
        );
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const overrideId = nextId('aov');
      const overrideMinor =
        typeof body.override_value_minor === 'number' && Number.isFinite(body.override_value_minor)
          ? Math.round(body.override_value_minor)
          : null;

      // Ensure a provenance record exists for this figure if client only passed metadata
      const figRow = await env.DB.prepare(
        `SELECT id FROM analytic_figure_provenance
         WHERE business_id = ? AND branch_id = ? AND figure_key = ?
         LIMIT 1`
      )
        .bind(businessId, branchId, figureKey)
        .first<{ id: string }>();

      const figureId =
        figRow?.id ||
        `afp_${businessId}_${branchId}_${figureKey}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);

      const stmts: D1Statement[] = [];
      if (!figRow) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO analytic_figure_provenance (
              id, business_id, branch_id, domain, figure_key, figure_label,
              point_value_text, point_value_minor, unit, ci_lower_text, ci_upper_text,
              confidence_level_bps, data_provenance_json, model_id, model_version,
              baseline_model_id, calculation_date, training_window_start, training_window_end,
              validation_metrics_json, known_limitations_json, inputs_json,
              active_override_id, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            figureId,
            businessId,
            branchId,
            domain,
            figureKey,
            figureLabel,
            originalValueText,
            null,
            cleanText(body.unit, 24) || 'KES',
            cleanText(body.ci_lower_text, 120),
            cleanText(body.ci_upper_text, 120),
            typeof body.confidence_level_bps === 'number' ? Math.round(body.confidence_level_bps) : null,
            JSON.stringify(parseDataProvenance(body.data_provenance)),
            cleanText(body.model_id, 96) || `${domain}_engine`,
            cleanText(body.model_version, 64) || 'v1',
            cleanText(body.baseline_model_id, 96) || 'moving_average_7d',
            cleanText(body.calculation_date, 32) || todayIsoDate(),
            cleanText(body.training_window_start, 32) || todayIsoDate(),
            cleanText(body.training_window_end, 32) || todayIsoDate(),
            JSON.stringify(safeJsonObject(body.validation_metrics)),
            JSON.stringify(safeJsonStringArray(body.known_limitations)),
            JSON.stringify(safeJsonInputsArray(body.inputs)),
            overrideId,
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          )
        );
      } else {
        stmts.push(
          env.DB.prepare(
            `UPDATE analytic_figure_provenance
             SET active_override_id = ?, updated_at = ?
             WHERE id = ? AND business_id = ?`
          ).bind(overrideId, nowIso, figureId, businessId)
        );
      }

      // Mark prior ACTIVE overrides on same figure_key + branch as REVERTED (superseded)
      stmts.push(
        env.DB.prepare(
          `UPDATE analytic_figure_overrides
           SET status = 'REVERTED', reverted_by = ?, reverted_at = ?, revert_reason = 'Superseded by new override'
           WHERE business_id = ? AND branch_id = ? AND figure_key = ? AND status = 'ACTIVE'`
        ).bind(actorUid, nowIso, businessId, branchId, figureKey)
      );

      stmts.push(
        env.DB.prepare(
          `INSERT INTO analytic_figure_overrides (
            id, business_id, branch_id, figure_id, figure_key, domain, figure_label,
            original_value_text, override_value_text, override_value_minor, reason,
            model_id, model_version, status, overridden_by, overridden_at,
            reverted_by, reverted_at, revert_reason, idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, NULL, NULL, NULL, ?, ?)`
        ).bind(
          overrideId,
          businessId,
          branchId,
          figureId,
          figureKey,
          domain,
          figureLabel,
          originalValueText,
          overrideValueText,
          overrideMinor,
          reason,
          cleanText(body.model_id, 96),
          cleanText(body.model_version, 64),
          actorUid,
          nowIso,
          idempotencyKey,
          nowIso
        )
      );

      const overrideRecord: AnalyticFigureOverrideRecord = {
        id: overrideId,
        business_id: businessId,
        branch_id: branchId,
        figure_id: figureId,
        figure_key: figureKey,
        domain,
        figure_label: figureLabel || figureKey,
        original_value_text: originalValueText,
        override_value_text: overrideValueText,
        override_value_minor: overrideMinor,
        reason,
        model_id: cleanText(body.model_id, 96),
        model_version: cleanText(body.model_version, 64),
        status: 'ACTIVE',
        overridden_by: actorUid,
        overridden_at: nowIso,
        reverted_by: null,
        reverted_at: null,
        revert_reason: null,
        idempotency_key: idempotencyKey,
        created_at: nowIso,
      };

      const result = { ok: true, business_id: businessId, override: overrideRecord };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'analytic_figure_overrides',
          overrideId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 5. Revert active override (idempotent)
    router.post('/api/v2/model-governance/overrides/:id/revert', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      assertCanWriteGovernance(ctx, 'revert analytic overrides');

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const overrideId = cleanText(params.id, 96);
      if (!overrideId) {
        throw new GuardError(400, 'MISSING_ID', 'Override id is required.');
      }

      const existing = await env.DB.prepare(
        `SELECT * FROM analytic_figure_overrides
         WHERE id = ? AND business_id = ?
         LIMIT 1`
      )
        .bind(overrideId, businessId)
        .first<OverrideDbRow>();

      if (!existing) {
        throw new GuardError(404, 'NOT_FOUND', 'Override record not found.');
      }
      requirePermission(
        ctx,
        'reports.view',
        existing.branch_id && existing.branch_id !== '*' && existing.branch_id !== '__consolidated__'
          ? existing.branch_id
          : undefined
      );

      const idempotencyKey = scopeModelGovernanceIdempotencyKey(
        `override:revert:${overrideId}`,
        existing.branch_id || '__consolidated__',
        rawIdempotencyKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const revertReason = cleanText(body.reason, 300) || 'Reverted to model estimate';

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `UPDATE analytic_figure_overrides
           SET status = 'REVERTED', reverted_by = ?, reverted_at = ?, revert_reason = ?
           WHERE id = ? AND business_id = ?`
        ).bind(actorUid, nowIso, revertReason, overrideId, businessId),
        env.DB.prepare(
          `UPDATE analytic_figure_provenance
           SET active_override_id = NULL, updated_at = ?
           WHERE business_id = ? AND active_override_id = ?`
        ).bind(nowIso, businessId, overrideId),
      ];

      const result = {
        ok: true,
        business_id: businessId,
        reverted_id: overrideId,
        reverted_at: nowIso,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'analytic_figure_overrides',
          overrideId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 6. Upsert effective-dated model governance rule (idempotent)
    router.post('/api/v2/model-governance/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      assertCanWriteGovernance(ctx, 'edit model governance rules');

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const ruleKey = cleanText(body.rule_key, 48) as ModelGovernanceRuleKey | null;
      if (!ruleKey || !VALID_RULE_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported model governance rule_key.');
      }
      const valueInt = Math.trunc(Number(body.value_int));
      if (!Number.isFinite(valueInt) || valueInt < 0) {
        throw new GuardError(400, 'INVALID_VALUE', 'value_int must be a non-negative integer.');
      }
      if (ruleKey === 'AUTO_FALLBACK_ENABLED' && valueInt > 1) {
        throw new GuardError(400, 'INVALID_FLAG', 'AUTO_FALLBACK_ENABLED must be 0 or 1.');
      }

      const normalizedScope = normalizeScopeBranch(ctx, body.branch_id);
      const branchId = normalizedScope === '__consolidated__' ? '*' : normalizedScope;
      requirePermission(ctx, 'reports.view', branchId === '*' ? undefined : branchId);
      const idempotencyKey = scopeModelGovernanceIdempotencyKey('rules:upsert', branchId, rawIdempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const note = cleanText(body.note, 300);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const unit = MODEL_GOVERNANCE_RULE_META[ruleKey].unit;

      const ruleId = `mgr_${businessId}_${branchId}_${ruleKey}_${effectiveFrom}`
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 96);

      const ruleRecord: ModelGovernanceRuleRecord = {
        id: ruleId,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: valueInt,
        unit,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        active: 1,
        note,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO model_governance_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = 1,
            note = excluded.note,
            updated_at = excluded.updated_at`
        ).bind(
          ruleId,
          businessId,
          branchId,
          ruleKey,
          valueInt,
          unit,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          note,
          actorUid,
          nowIso,
          nowIso
        ),
      ];

      const result = { ok: true, business_id: businessId, rule: ruleRecord };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'model_governance_rules',
          ruleId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 7. Manual toggle between LIVE and BASELINE_FALLBACK with mandatory reason (idempotent)
    router.post('/api/v2/model-governance/fallback/toggle', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      normalizeScopeBranch(ctx, '__consolidated__');
      requirePermission(ctx, 'reports.view');
      assertCanWriteGovernance(ctx, 'switch active model mode');

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopeModelGovernanceIdempotencyKey('fallback:toggle', '__consolidated__', rawIdempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const domain = cleanText(body.domain, 40) as ModelDomain | null;
      const modelId = cleanText(body.model_id, 96);
      const modelVersion = cleanText(body.model_version, 64) || 'v1';
      const targetMode =
        body.active_model_mode === 'BASELINE_FALLBACK' ? 'BASELINE_FALLBACK' : 'LIVE';
      const reason = cleanText(body.reason, 400);

      if (!domain || !VALID_DOMAINS.has(domain) || !modelId) {
        throw new GuardError(400, 'MISSING_MODEL', 'Valid domain and model_id are required.');
      }
      if (!reason || reason.length < 3) {
        throw new GuardError(400, 'MISSING_REASON', 'Provide a reason for changing model mode.');
      }

      const existing = await env.DB.prepare(
        `SELECT * FROM model_governance_profiles
         WHERE business_id IN (?, '*') AND domain = ? AND model_id = ?
         ORDER BY CASE WHEN business_id = ? THEN 0 ELSE 1 END
         LIMIT 1`
      )
        .bind(businessId, domain, modelId, businessId)
        .first<Parameters<typeof mapProfileDbRow>[0]>();

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const profId = `mgp_${businessId}_${domain}_${modelId}_${modelVersion}`
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .slice(0, 96);

      const nextStatus = targetMode === 'BASELINE_FALLBACK' ? 'FALLEN_BACK' : 'HEALTHY';
      const baselineModelId =
        cleanText(body.baseline_model_id, 96) || existing?.baseline_model_id || 'moving_average_7d';

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO model_governance_profiles (
            id, business_id, domain, model_id, model_version, display_name,
            baseline_model_id, active_model_mode, degradation_status,
            training_window_start, training_window_end,
            data_provenance_json, validation_metrics_json, known_limitations_json,
            last_backtest_at, last_backtest_run_id, fallback_reason,
            updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, domain, model_id, model_version) DO UPDATE SET
            active_model_mode = excluded.active_model_mode,
            degradation_status = excluded.degradation_status,
            fallback_reason = excluded.fallback_reason,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          profId,
          businessId,
          domain,
          modelId,
          existing?.model_version || modelVersion,
          existing?.display_name || modelId,
          baselineModelId,
          targetMode,
          nextStatus,
          existing?.training_window_start || 'rolling_window',
          existing?.training_window_end || todayIsoDate(),
          existing?.data_provenance_json || '{"sources":["internal_store"]}',
          existing?.validation_metrics_json || '{}',
          existing?.known_limitations_json || '[]',
          existing?.last_backtest_at || null,
          existing?.last_backtest_run_id || null,
          reason,
          actorUid,
          nowIso,
          nowIso
        ),
      ];

      const result = {
        ok: true,
        business_id: businessId,
        domain,
        model_id: modelId,
        active_model_mode: targetMode,
        degradation_status: nextStatus,
        reason,
        updated_at: nowIso,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'model_governance_profiles',
          profId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 8. Run bounded backtest now or enqueue monthly job (idempotent)
    router.post('/api/v2/model-governance/backtest/run', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      assertCanWriteGovernance(ctx, 'trigger model backtest');

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const nowIso = new Date().toISOString();
      const asOfDate = cleanText(body.as_of_date, 10) || nowIso.slice(0, 10);
      const evalPeriodYm = cleanText(body.eval_period_ym, 7) || asOfDate.slice(0, 7);
      const branchId = normalizeScopeBranch(ctx, body.branch_id);
      requirePermission(ctx, 'reports.view', branchId === '__consolidated__' ? undefined : branchId);
      const idempotencyKey = scopeModelGovernanceIdempotencyKey('backtest:run', branchId, rawIdempotencyKey);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      if (body.async_job === true) {
        const bus = new D1JobBus(env.DB);
        const queued = await bus.enqueue({
          business_id: businessId,
          branch_id: branchId === '__consolidated__' ? 'main' : branchId,
          type: 'model_backtest_monthly',
          payload: { eval_period_ym: evalPeriodYm, as_of_date: asOfDate },
          idempotency_key: idempotencyKey,
        });
        return jsonResponse(
          {
            ok: true,
            queued: true,
            deduplicated: queued.deduplicated,
            job: queued.job,
          },
          202
        );
      }

      const result = await runMonthlyBacktestForBusiness(env.DB, {
        businessId,
        branchId,
        evalPeriodYm,
        asOfDate,
        triggeredBy: effectiveActorUid(ctx),
        idempotencyKey,
        nowIso,
      });

      return jsonResponse(result, 201);
    });
  },
};
