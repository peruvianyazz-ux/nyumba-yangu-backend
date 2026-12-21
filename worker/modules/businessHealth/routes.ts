import {
  FALLBACK_HEALTH_RULE_VALUES,
  HEALTH_RULE_UNITS,
  resolveHealthPolicyBundle,
} from '../../../src/shared/businessHealth/engine.ts';
import {
  ALL_HEALTH_PILLARS,
  MINIMUM_BENCHMARK_COHORT,
  type BenchmarkComparisonResponse,
  type BenchmarkConsentRecord,
  type BenchmarkMetricDistribution,
  type BusinessHealthAssessment,
  type HealthAccountingPeriodRow,
  type HealthArInvoiceRow,
  type HealthChallengeRecord,
  type HealthChallengeStatus,
  type HealthChallengeType,
  type HealthCompliancePackRow,
  type HealthCustomerSnapshotRow,
  type HealthDatasetPayload,
  type HealthDeviceRow,
  type HealthEtimsQueueRow,
  type HealthGlBalanceRow,
  type HealthInventoryScienceRow,
  type HealthInventorySkuRow,
  type HealthJournalRefRow,
  type HealthPillarKey,
  type HealthRuleKey,
  type HealthRuleRecord,
  type HealthShiftRow,
  type HealthSnapshotRecord,
} from '../../../src/shared/businessHealth/types.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  type BusinessContext,
} from '../_shared/guards.ts';
import { evaluatePermission } from '../../../src/shared/orgRbac/permissions.ts';
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { RuntimeEnvironmentInput } from '../../../src/shared/runtimeEnv.ts';
import { ensureModuleSchemaReady } from '../_shared/schemaReadiness.ts';
import type { WorkerModule } from '../registry.ts';

const VALID_RULE_KEYS = new Set<string>(Object.keys(HEALTH_RULE_UNITS));
const VALID_PILLARS = new Set<string>(ALL_HEALTH_PILLARS);
const VALID_CHALLENGE_TYPES = new Set<HealthChallengeType>([
  'DATA_DISPUTE',
  'MISSING_DATA',
  'WEIGHT_CHALLENGE',
  'CALCULATION_REVIEW',
]);
const VALID_CHALLENGE_STATUSES = new Set<HealthChallengeStatus>([
  'OPEN',
  'UNDER_REVIEW',
  'RESOLVED',
  'DISMISSED',
]);

async function ensureBusinessHealthSchema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'business_health',
    requiredTables: [
      'business_health_rules',
      'business_health_snapshots',
      'business_health_challenges',
      'benchmark_consent_settings',
      'benchmark_contributions',
    ],
    localBootstrap: async (targetDb) => {
      const ddl = [
    `CREATE TABLE IF NOT EXISTS business_health_rules (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '*',
      rule_key TEXT NOT NULL,
      value_int INTEGER NOT NULL CHECK (value_int >= 0),
      unit TEXT NOT NULL CHECK (unit IN ('bps', 'days', 'x100', 'hours', 'count')),
      effective_from TEXT NOT NULL,
      effective_to TEXT,
      verification_status TEXT NOT NULL DEFAULT 'NEEDS_VERIFICATION'
        CHECK (verification_status IN ('VERIFIED', 'NEEDS_VERIFICATION')),
      active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
      note TEXT,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, branch_id, rule_key, effective_from)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_biz_health_rules_lookup
      ON business_health_rules (business_id, branch_id, rule_key, effective_from DESC)`,
    `CREATE TABLE IF NOT EXISTS business_health_snapshots (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '__consolidated__',
      as_of_date TEXT NOT NULL,
      period_ym TEXT NOT NULL,
      overall_score_bps INTEGER,
      data_completeness_bps INTEGER NOT NULL DEFAULT 0,
      liquidity_score_bps INTEGER,
      profitability_score_bps INTEGER,
      solvency_score_bps INTEGER,
      efficiency_score_bps INTEGER,
      inventory_health_score_bps INTEGER,
      customer_retention_score_bps INTEGER,
      compliance_score_bps INTEGER,
      continuity_score_bps INTEGER,
      rules_verified INTEGER NOT NULL DEFAULT 0 CHECK (rules_verified IN (0, 1)),
      summary_json TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      computed_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, idempotency_key)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_biz_health_snapshots_lookup
      ON business_health_snapshots (business_id, branch_id, as_of_date DESC, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS business_health_challenges (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '__consolidated__',
      snapshot_id TEXT,
      pillar_key TEXT NOT NULL,
      indicator_key TEXT NOT NULL,
      challenge_type TEXT NOT NULL,
      reason TEXT NOT NULL,
      proposed_value_text TEXT,
      evidence_ref TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN',
      resolution_note TEXT,
      created_by TEXT NOT NULL,
      resolved_by TEXT,
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, idempotency_key)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_biz_health_challenges_lookup
      ON business_health_challenges (business_id, status, created_at DESC)`,
    `CREATE TABLE IF NOT EXISTS benchmark_consent_settings (
      business_id TEXT PRIMARY KEY,
      opted_in INTEGER NOT NULL DEFAULT 0 CHECK (opted_in IN (0, 1)),
      consent_version TEXT NOT NULL DEFAULT 'v1',
      vertical_norm TEXT NOT NULL DEFAULT 'Shopping',
      county_norm TEXT NOT NULL DEFAULT 'Unknown',
      consented_by_uid TEXT,
      consented_at TEXT,
      revoked_at TEXT,
      updated_at TEXT NOT NULL
    )`,
    `CREATE TABLE IF NOT EXISTS benchmark_contributions (
      business_id TEXT NOT NULL,
      period_ym TEXT NOT NULL,
      vertical_norm TEXT NOT NULL,
      county_norm TEXT NOT NULL,
      opted_in INTEGER NOT NULL DEFAULT 1 CHECK (opted_in IN (0, 1)),
      overall_score_bps INTEGER,
      liquidity_score_bps INTEGER,
      profitability_score_bps INTEGER,
      solvency_score_bps INTEGER,
      efficiency_score_bps INTEGER,
      inventory_health_score_bps INTEGER,
      customer_retention_score_bps INTEGER,
      compliance_score_bps INTEGER,
      continuity_score_bps INTEGER,
      current_ratio_bps INTEGER,
      gross_margin_bps INTEGER,
      net_margin_bps INTEGER,
      debt_to_equity_bps INTEGER,
      cash_conversion_days INTEGER,
      inventory_turnover_x100 INTEGER,
      repeat_customer_bps INTEGER,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (business_id, period_ym)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_benchmark_cohort_lookup
      ON benchmark_contributions (vertical_norm, county_norm, period_ym, opted_in)`,
      `CREATE INDEX IF NOT EXISTS idx_benchmark_vertical_lookup
        ON benchmark_contributions (vertical_norm, period_ym, opted_in)`,
      ];
      for (const sql of ddl) {
        await targetDb.prepare(sql).run().catch(() => undefined);
      }
    },
  });
}

function resolveScopeBranch(ctx: BusinessContext, requested: unknown): string {
  return resolveConsolidatedOrBranchScope(ctx, requested, { allowStar: true });
}

function scopeHealthIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  const op = (cleanText(operation, 64) || 'operation').replace(/[^a-zA-Z0-9:_-]/g, '_');
  const branch = (cleanText(branchId, 48) || '__consolidated__').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `health:${op}:${branch}:${rawKey}`;
}

function filterHealthRulesForBranch(rules: HealthRuleRecord[], branchId: string): HealthRuleRecord[] {
  if (branchId === '__consolidated__' || branchId === '*') return rules;
  return rules.filter((rule) => rule.branch_id === '*' || rule.branch_id === branchId);
}

function normalizeVertical(raw: string | null | undefined): string {
  const clean = String(raw || '').trim();
  return clean ? clean.slice(0, 80) : 'Shopping';
}

function normalizeCounty(raw: string | null | undefined): string {
  const clean = String(raw || '').trim();
  return clean ? clean.slice(0, 80) : 'Unknown';
}

function normalizePeriodYm(raw: string | null | undefined, fallback: string): string {
  const clean = String(raw || '').trim();
  return /^\d{4}-\d{2}$/.test(clean) ? clean : fallback;
}

function daysInPeriodYm(ym: string): number {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) return 30;
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

async function ensureDefaultHealthRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<HealthRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM business_health_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, updated_at DESC
       LIMIT 160`
    )
    .bind(businessId)
    .all<HealthRuleRecord>()
    .catch(() => ({ results: [] as HealthRuleRecord[] }));

  if ((existing.results || []).length > 0) {
    return existing.results;
  }

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = [];
  for (const key of Object.keys(HEALTH_RULE_UNITS) as HealthRuleKey[]) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO business_health_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(
          nextId('bhr'),
          businessId,
          key,
          FALLBACK_HEALTH_RULE_VALUES[key],
          HEALTH_RULE_UNITS[key],
          'Default health scoring rule (NEEDS_VERIFICATION).',
          actorUid,
          nowIso,
          nowIso
        )
    );
  }
  await runBatches(db, stmts);

  const reloaded = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM business_health_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, updated_at DESC
       LIMIT 160`
    )
    .bind(businessId)
    .all<HealthRuleRecord>()
    .catch(() => ({ results: [] as HealthRuleRecord[] }));

  return reloaded.results || [];
}

async function resolveBusinessProfileMeta(
  db: Env['DB'],
  businessId: string,
  branchId: string | null
): Promise<{
  ownerUid: string;
  vertical: string;
  county: string;
  currency: string;
  kraPin: string | null;
  entityVerification: 'VERIFIED' | 'NEEDS_VERIFICATION';
}> {
  const [bizRow, branchRow, entityRow, profileRow] = await Promise.all([
    db
      .prepare('SELECT owner_uid, business_type FROM businesses WHERE id = ? LIMIT 1')
      .bind(businessId)
      .first<{ owner_uid: string | null; business_type: string | null }>()
      .catch(() => null),
    db
      .prepare(
        branchId
          ? 'SELECT county FROM branches WHERE business_id = ? AND id = ? LIMIT 1'
          : 'SELECT county FROM branches WHERE business_id = ? AND active = 1 ORDER BY is_default DESC LIMIT 1'
      )
      .bind(...(branchId ? [businessId, branchId] : [businessId]))
      .first<{ county: string | null }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT kra_pin, verification_status, presentation_currency
         FROM legal_entities WHERE business_id = ? ORDER BY is_default DESC LIMIT 1`
      )
      .bind(businessId)
      .first<{
        kra_pin: string | null;
        verification_status: string | null;
        presentation_currency: string | null;
      }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT business_vertical, county FROM compliance_business_profiles
         WHERE business_id = ? ORDER BY updated_at DESC LIMIT 1`
      )
      .bind(businessId)
      .first<{ business_vertical: string | null; county: string | null }>()
      .catch(() => null),
  ]);

  const ownerUid = cleanText(bizRow?.owner_uid, 128) || businessId;
  const vertical = normalizeVertical(profileRow?.business_vertical || bizRow?.business_type);
  const county = normalizeCounty(branchRow?.county || profileRow?.county);
  const currency = cleanText(entityRow?.presentation_currency, 8) || 'KES';
  const kraPin = cleanText(entityRow?.kra_pin, 40);
  const entityVerification =
    entityRow?.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';

  return { ownerUid, vertical, county, currency, kraPin, entityVerification };
}

type CohortMetricSpec = {
  metric_key: BenchmarkMetricDistribution['metric_key'];
  label: string;
  unit: BenchmarkMetricDistribution['unit'];
};

const COHORT_METRIC_SPECS: readonly CohortMetricSpec[] = [
  { metric_key: 'overall_score_bps', label: 'Overall Health Score', unit: 'score_100' },
  { metric_key: 'liquidity_score_bps', label: 'Liquidity Score', unit: 'score_100' },
  { metric_key: 'profitability_score_bps', label: 'Profitability Score', unit: 'score_100' },
  { metric_key: 'solvency_score_bps', label: 'Solvency Score', unit: 'score_100' },
  { metric_key: 'efficiency_score_bps', label: 'Efficiency Score', unit: 'score_100' },
  { metric_key: 'inventory_health_score_bps', label: 'Inventory Health Score', unit: 'score_100' },
  { metric_key: 'customer_retention_score_bps', label: 'Customer Retention Score', unit: 'score_100' },
  { metric_key: 'compliance_score_bps', label: 'Compliance Score', unit: 'score_100' },
  { metric_key: 'continuity_score_bps', label: 'Continuity Score', unit: 'score_100' },
  { metric_key: 'current_ratio_bps', label: 'Current Ratio', unit: 'ratio_x' },
  { metric_key: 'gross_margin_bps', label: 'Gross Margin', unit: 'pct' },
  { metric_key: 'net_margin_bps', label: 'Net Margin', unit: 'pct' },
];

const ALLOWED_METRIC_COLUMNS = new Set<string>(
  COHORT_METRIC_SPECS.map((m) => m.metric_key)
);

async function queryCohortMetricQuantiles(
  db: Env['DB'],
  colName: BenchmarkMetricDistribution['metric_key'],
  verticalNorm: string,
  countyNorm: string,
  periodYm: string,
  yourValue: number | null
): Promise<Omit<BenchmarkMetricDistribution, 'label' | 'unit'>> {
  if (!ALLOWED_METRIC_COLUMNS.has(colName)) {
    throw new Error(`Invalid benchmark metric column: ${colName}`);
  }

  const aggRow = await db
    .prepare(
      `SELECT COUNT(*) AS cnt, AVG(${colName}) AS avg_val
       FROM benchmark_contributions
       WHERE vertical_norm = ? AND county_norm = ? AND period_ym = ?
         AND opted_in = 1 AND ${colName} IS NOT NULL`
    )
    .bind(verticalNorm, countyNorm, periodYm)
    .first<{ cnt: number; avg_val: number | null }>()
    .catch(() => null);

  const cnt = Number(aggRow?.cnt || 0);
  if (cnt < MINIMUM_BENCHMARK_COHORT) {
    return {
      metric_key: colName,
      sample_count: cnt,
      p25: null,
      p50_median: null,
      p75: null,
      mean: null,
      your_value: yourValue,
      percentile_band: 'NO_DATA',
    };
  }

  const o25 = Math.max(0, Math.floor((cnt - 1) * 0.25));
  const o50 = Math.max(0, Math.floor((cnt - 1) * 0.5));
  const o75 = Math.max(0, Math.floor((cnt - 1) * 0.75));

  const [r25, r50, r75] = await Promise.all([
    db
      .prepare(
        `SELECT ${colName} AS val FROM benchmark_contributions
         WHERE vertical_norm = ? AND county_norm = ? AND period_ym = ?
           AND opted_in = 1 AND ${colName} IS NOT NULL
         ORDER BY ${colName} ASC LIMIT 1 OFFSET ?`
      )
      .bind(verticalNorm, countyNorm, periodYm, o25)
      .first<{ val: number | null }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT ${colName} AS val FROM benchmark_contributions
         WHERE vertical_norm = ? AND county_norm = ? AND period_ym = ?
           AND opted_in = 1 AND ${colName} IS NOT NULL
         ORDER BY ${colName} ASC LIMIT 1 OFFSET ?`
      )
      .bind(verticalNorm, countyNorm, periodYm, o50)
      .first<{ val: number | null }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT ${colName} AS val FROM benchmark_contributions
         WHERE vertical_norm = ? AND county_norm = ? AND period_ym = ?
           AND opted_in = 1 AND ${colName} IS NOT NULL
         ORDER BY ${colName} ASC LIMIT 1 OFFSET ?`
      )
      .bind(verticalNorm, countyNorm, periodYm, o75)
      .first<{ val: number | null }>()
      .catch(() => null),
  ]);

  const p25 = r25?.val !== null && r25?.val !== undefined ? Math.round(Number(r25.val)) : null;
  const p50 = r50?.val !== null && r50?.val !== undefined ? Math.round(Number(r50.val)) : null;
  const p75 = r75?.val !== null && r75?.val !== undefined ? Math.round(Number(r75.val)) : null;
  const mean =
    aggRow?.avg_val !== null && aggRow?.avg_val !== undefined
      ? Math.round(Number(aggRow.avg_val))
      : null;

  let band: BenchmarkMetricDistribution['percentile_band'] = 'NO_DATA';
  if (yourValue !== null && p25 !== null && p50 !== null && p75 !== null) {
    if (yourValue >= p75) band = 'TOP_QUARTILE';
    else if (yourValue >= p50) band = 'ABOVE_MEDIAN';
    else if (yourValue >= p25) band = 'BELOW_MEDIAN';
    else band = 'BOTTOM_QUARTILE';
  }

  return {
    metric_key: colName,
    sample_count: cnt,
    p25,
    p50_median: p50,
    p75,
    mean,
    your_value: yourValue,
    percentile_band: band,
  };
}

export const businessHealthModule: WorkerModule = {
  name: 'businessHealth',
  register(router) {
    // 1. Effective-dated Rules (Weights & Thresholds)
    router.get('/api/v2/health-index/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureBusinessHealthSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const actor = effectiveActorUid(ctx);

      const allRules = await ensureDefaultHealthRulesSeeded(env.DB, businessId, actor);
      const rules = filterHealthRulesForBranch(allRules, branchScope);
      const policy = resolveHealthPolicyBundle(rules, {
        branch_id: branchScope === '__consolidated__' ? 'main' : branchScope,
        as_of_date: asOfDate,
      });

      return jsonResponse({ ok: true, rules, policy });
    });

    router.post('/api/v2/health-index/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureBusinessHealthSchema(env.DB, env);

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const rawBranch = cleanText(body.branch_id, 48);
      const branchId =
        !rawBranch || rawBranch === '*' || rawBranch === '__consolidated__'
          ? (resolveScopeBranch(ctx, rawBranch), '*')
          : resolveBranchId(ctx, rawBranch);
      requirePermission(ctx, 'ledger.post', branchId === '*' ? undefined : branchId);
      const idempotencyKey = scopeHealthIdempotencyKey('rules:upsert', branchId, rawIdempotencyKey);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const ruleKey = cleanText(body.rule_key, 64) as HealthRuleKey | null;
      if (!ruleKey || !VALID_RULE_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported business health rule_key.');
      }

      const valueInt = Math.max(0, Math.round(Number(body.value_int ?? 0)));
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const note = cleanText(body.note, 280);
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO business_health_rules (
            id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = 1,
            note = COALESCE(excluded.note, business_health_rules.note),
            updated_at = excluded.updated_at`
        ).bind(
          nextId('bhr'),
          businessId,
          branchId,
          ruleKey,
          valueInt,
          HEALTH_RULE_UNITS[ruleKey],
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          note,
          actor,
          nowIso,
          nowIso
        ),
      ]);

      const allRules = await ensureDefaultHealthRulesSeeded(env.DB, businessId, actor);
      const rules = filterHealthRulesForBranch(allRules, branchId);
      const policy = resolveHealthPolicyBundle(rules, {
        branch_id: branchId === '*' ? 'main' : branchId,
        as_of_date: effectiveFrom,
      });

      const responsePayload = { ok: true, rules, policy };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'business_health_rules',
          `${branchId}:${ruleKey}:${effectiveFrom}`,
          responsePayload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'HEALTH_RULE_UPSERT',
        entityType: 'business_health_rule',
        entityId: `${branchId}:${ruleKey}`,
        actorUid: actor,
        actorRole: ctx.role,
        payload: { rule_key: ruleKey, value_int: valueInt, verification_status: verificationStatus },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });

    // 2. Bounded Inputs for Client-Side Transparent 8-Pillar Calculation (Zero heavy maths in Worker)
    router.get('/api/v2/health-index/inputs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      // Expected cash and variance are restricted to till.variance_view holders (blind-close rule).
      const canSeeCashVariance = evaluatePermission(ctx, 'till.variance_view', branchScope === '__consolidated__' ? undefined : branchScope).allowed;
      await ensureBusinessHealthSchema(env.DB, env);
      const singleBranch = branchScope === '__consolidated__' ? null : branchScope;
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const defaultYm = periodYmFromDate(asOfDate);
      const periodYm = normalizePeriodYm(url.searchParams.get('period_ym'), defaultYm);
      const periodDays = daysInPeriodYm(periodYm);
      const actor = effectiveActorUid(ctx);

      const [allRules, profileMeta] = await Promise.all([
        ensureDefaultHealthRulesSeeded(env.DB, businessId, actor),
        resolveBusinessProfileMeta(env.DB, businessId, singleBranch),
      ]);
      const rules = filterHealthRulesForBranch(allRules, branchScope);

      const [
        glRowsRes,
        recentJournalsRes,
        salesSummaryRow,
        arInvoicesRes,
        invSkusRes,
        invScienceRes,
        customerSnapRes,
        compliancePacksRes,
        etimsQueueRes,
        vatReturnsRow,
        devicesRes,
        shiftsRes,
        periodsRes,
        staffCountRow,
      ] = await Promise.all([
        // Bounded GL rollup per account_code (period activity + cumulative through periodYm)
        (singleBranch
          ? env.DB.prepare(
              `SELECT coa.account_code,
                      coa.name AS account_name,
                      coa.account_type,
                      SUM(CASE WHEN je.period_ym = ? THEN
                        CASE WHEN COALESCE(jl.debit_minor,0) != 0 OR COALESCE(jl.credit_minor,0) != 0
                             THEN COALESCE(jl.debit_minor,0)
                             ELSE CAST(ROUND(COALESCE(jl.debit_kes,0) * 100) AS INTEGER) END
                      ELSE 0 END) AS period_debit_minor,
                      SUM(CASE WHEN je.period_ym = ? THEN
                        CASE WHEN COALESCE(jl.debit_minor,0) != 0 OR COALESCE(jl.credit_minor,0) != 0
                             THEN COALESCE(jl.credit_minor,0)
                             ELSE CAST(ROUND(COALESCE(jl.credit_kes,0) * 100) AS INTEGER) END
                      ELSE 0 END) AS period_credit_minor,
                      SUM(CASE WHEN coa.normal_side = 'CREDIT'
                        THEN (
                          CASE WHEN COALESCE(jl.debit_minor,0) != 0 OR COALESCE(jl.credit_minor,0) != 0
                               THEN COALESCE(jl.credit_minor,0) - COALESCE(jl.debit_minor,0)
                               ELSE CAST(ROUND((COALESCE(jl.credit_kes,0) - COALESCE(jl.debit_kes,0)) * 100) AS INTEGER) END
                        )
                        ELSE (
                          CASE WHEN COALESCE(jl.debit_minor,0) != 0 OR COALESCE(jl.credit_minor,0) != 0
                               THEN COALESCE(jl.debit_minor,0) - COALESCE(jl.credit_minor,0)
                               ELSE CAST(ROUND((COALESCE(jl.debit_kes,0) - COALESCE(jl.credit_kes,0)) * 100) AS INTEGER) END
                        )
                      END) AS cumulative_net_minor
               FROM journal_lines jl
               INNER JOIN journal_entries je
                 ON je.id = jl.journal_id AND je.business_id = jl.business_id
               INNER JOIN coa_accounts coa
                 ON coa.business_id = jl.business_id AND coa.account_code = jl.account_code
               WHERE jl.business_id = ? AND je.period_ym <= ? AND jl.branch_id = ?
               GROUP BY coa.account_code, coa.name, coa.account_type
               LIMIT 200`
            ).bind(periodYm, periodYm, businessId, periodYm, singleBranch)
          : env.DB.prepare(
              `SELECT coa.account_code,
                      coa.name AS account_name,
                      coa.account_type,
                      SUM(CASE WHEN je.period_ym = ? THEN
                        CASE WHEN COALESCE(jl.debit_minor,0) != 0 OR COALESCE(jl.credit_minor,0) != 0
                             THEN COALESCE(jl.debit_minor,0)
                             ELSE CAST(ROUND(COALESCE(jl.debit_kes,0) * 100) AS INTEGER) END
                      ELSE 0 END) AS period_debit_minor,
                      SUM(CASE WHEN je.period_ym = ? THEN
                        CASE WHEN COALESCE(jl.debit_minor,0) != 0 OR COALESCE(jl.credit_minor,0) != 0
                             THEN COALESCE(jl.credit_minor,0)
                             ELSE CAST(ROUND(COALESCE(jl.credit_kes,0) * 100) AS INTEGER) END
                      ELSE 0 END) AS period_credit_minor,
                      SUM(CASE WHEN coa.normal_side = 'CREDIT'
                        THEN (
                          CASE WHEN COALESCE(jl.debit_minor,0) != 0 OR COALESCE(jl.credit_minor,0) != 0
                               THEN COALESCE(jl.credit_minor,0) - COALESCE(jl.debit_minor,0)
                               ELSE CAST(ROUND((COALESCE(jl.credit_kes,0) - COALESCE(jl.debit_kes,0)) * 100) AS INTEGER) END
                        )
                        ELSE (
                          CASE WHEN COALESCE(jl.debit_minor,0) != 0 OR COALESCE(jl.credit_minor,0) != 0
                               THEN COALESCE(jl.debit_minor,0) - COALESCE(jl.credit_minor,0)
                               ELSE CAST(ROUND((COALESCE(jl.debit_kes,0) - COALESCE(jl.credit_kes,0)) * 100) AS INTEGER) END
                        )
                      END) AS cumulative_net_minor
               FROM journal_lines jl
               INNER JOIN journal_entries je
                 ON je.id = jl.journal_id AND je.business_id = jl.business_id
               INNER JOIN coa_accounts coa
                 ON coa.business_id = jl.business_id AND coa.account_code = jl.account_code
               WHERE jl.business_id = ? AND je.period_ym <= ?
               GROUP BY coa.account_code, coa.name, coa.account_type
               LIMIT 200`
            ).bind(periodYm, periodYm, businessId, periodYm)
        )
          .all<HealthGlBalanceRow>()
          .catch(() => ({ results: [] as HealthGlBalanceRow[] })),

        // Recent journal references for commentary transaction linking (bounded 30)
        env.DB.prepare(
          `SELECT je.id, je.entry_date, je.period_ym, je.source_type, je.source_id, je.memo,
                  CASE WHEN COALESCE(je.total_debit_minor, 0) != 0 THEN je.total_debit_minor
                       ELSE CAST(ROUND(COALESCE(je.total_debit_kes, 0) * 100) AS INTEGER) END AS total_debit_minor,
                  GROUP_CONCAT(DISTINCT jl.account_code) AS account_codes_csv
           FROM journal_entries je
           LEFT JOIN journal_lines jl ON jl.journal_id = je.id AND jl.business_id = je.business_id
           WHERE je.business_id = ? AND je.period_ym <= ?
           GROUP BY je.id
           ORDER BY je.entry_date DESC, je.created_at DESC
           LIMIT 30`
        )
          .bind(businessId, periodYm)
          .all<{
            id: string;
            entry_date: string;
            period_ym: string;
            source_type: string;
            source_id: string | null;
            memo: string;
            total_debit_minor: number;
            account_codes_csv: string | null;
          }>()
          .catch(() => ({ results: [] })),

        // Period operational sales summary fallback
        (singleBranch
          ? env.DB.prepare(
              `SELECT COALESCE(SUM(revenue_minor), 0) AS rev_minor,
                      COALESCE(SUM(cogs_minor), 0) AS cogs_minor,
                      COALESCE(SUM(tx_count), 0) AS tx_count
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND branch_id = ? AND SUBSTR(business_date, 1, 7) = ?`
            ).bind(businessId, singleBranch, periodYm)
          : env.DB.prepare(
              `SELECT COALESCE(SUM(revenue_minor), 0) AS rev_minor,
                      COALESCE(SUM(cogs_minor), 0) AS cogs_minor,
                      COALESCE(SUM(tx_count), 0) AS tx_count
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND SUBSTR(business_date, 1, 7) = ?`
            ).bind(businessId, periodYm)
        )
          .first<{ rev_minor: number; cogs_minor: number; tx_count: number }>()
          .catch(() => null),

        // AR invoices (bounded 200)
        (singleBranch
          ? env.DB.prepare(
              `SELECT id, invoice_no, customer_id, due_date, balance_minor, total_minor, status, journal_id
               FROM ar_invoices
               WHERE business_id = ? AND branch_id = ? AND status != 'VOID'
               ORDER BY due_date ASC LIMIT 200`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, invoice_no, customer_id, due_date, balance_minor, total_minor, status, journal_id
               FROM ar_invoices
               WHERE business_id = ? AND status != 'VOID'
               ORDER BY due_date ASC LIMIT 200`
            ).bind(businessId)
        )
          .all<HealthArInvoiceRow>()
          .catch(() => ({ results: [] as HealthArInvoiceRow[] })),

        // Inventory SKUs + stock levels (bounded 250)
        (singleBranch
          ? env.DB.prepare(
              `SELECT s.id AS sku_id, s.name,
                      COALESCE(l.qty, 0) AS qty,
                      COALESCE(NULLIF(l.reorder_level, 0), s.reorder_level, 0) AS reorder_level,
                      s.cost_price_minor, s.sell_price_minor
               FROM vendor_skus s
               LEFT JOIN vendor_stock_levels l
                 ON l.business_id = s.business_id AND l.sku_id = s.id AND l.branch_id = ? AND l.deleted_at IS NULL
               WHERE s.business_id = ? AND s.deleted_at IS NULL
               LIMIT 250`
            ).bind(singleBranch, businessId)
          : env.DB.prepare(
              `SELECT s.id AS sku_id, s.name,
                      COALESCE(SUM(l.qty), 0) AS qty,
                      MAX(COALESCE(NULLIF(l.reorder_level, 0), s.reorder_level, 0)) AS reorder_level,
                      s.cost_price_minor, s.sell_price_minor
               FROM vendor_skus s
               LEFT JOIN vendor_stock_levels l
                 ON l.business_id = s.business_id AND l.sku_id = s.id AND l.deleted_at IS NULL
               WHERE s.business_id = ? AND s.deleted_at IS NULL
               GROUP BY s.id
               LIMIT 250`
            ).bind(businessId)
        )
          .all<HealthInventorySkuRow>()
          .catch(() => ({ results: [] as HealthInventorySkuRow[] })),

        // Inventory Science snapshots (bounded 200)
        (singleBranch
          ? env.DB.prepare(
              `SELECT sku_id, sku_name, turnover_ratio_x100, dio_days,
                      dead_stock_value_minor, expiry_at_risk_value_minor, stockout_prob_bps
               FROM inventory_science_snapshots
               WHERE business_id = ? AND branch_id = ?
               ORDER BY updated_at DESC LIMIT 200`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT sku_id, sku_name, turnover_ratio_x100, dio_days,
                      dead_stock_value_minor, expiry_at_risk_value_minor, stockout_prob_bps
               FROM inventory_science_snapshots
               WHERE business_id = ?
               ORDER BY updated_at DESC LIMIT 200`
            ).bind(businessId)
        )
          .all<HealthInventoryScienceRow>()
          .catch(() => ({ results: [] as HealthInventoryScienceRow[] })),

        // Customer analytics snapshots (bounded 250)
        (singleBranch
          ? env.DB.prepare(
              `SELECT customer_key, customer_name, order_count, rebook_count,
                      lifetime_revenue_minor, last_purchase_date
               FROM customer_analytics_snapshots
               WHERE business_id = ? AND branch_id = ?
               ORDER BY lifetime_revenue_minor DESC LIMIT 250`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT customer_key, customer_name, order_count, rebook_count,
                      lifetime_revenue_minor, last_purchase_date
               FROM customer_analytics_snapshots
               WHERE business_id = ?
               ORDER BY lifetime_revenue_minor DESC LIMIT 250`
            ).bind(businessId)
        )
          .all<HealthCustomerSnapshotRow>()
          .catch(() => ({ results: [] as HealthCustomerSnapshotRow[] })),

        // Compliance packs (bounded 50)
        (singleBranch
          ? env.DB.prepare(
              `SELECT id, pack_code, authority, applicability_status, licence_status,
                      validation_passed, expiry_date, next_due_date
               FROM compliance_packs
               WHERE business_id = ? AND branch_id = ?
               LIMIT 50`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, pack_code, authority, applicability_status, licence_status,
                      validation_passed, expiry_date, next_due_date
               FROM compliance_packs
               WHERE business_id = ?
               LIMIT 50`
            ).bind(businessId)
        )
          .all<HealthCompliancePackRow>()
          .catch(() => ({ results: [] as HealthCompliancePackRow[] })),

        // eTIMS queue (bounded 150)
        env.DB.prepare(
          `SELECT id, receipt_id, invc_no, status, created, last_error
           FROM etims_queue
           WHERE uid IN (?, ?)
           ORDER BY created DESC LIMIT 150`
        )
          .bind(businessId, profileMeta.ownerUid)
          .all<HealthEtimsQueueRow>()
          .catch(() => ({ results: [] as HealthEtimsQueueRow[] })),

        // VAT returns count
        env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM vat_returns WHERE business_id = ?`
        )
          .bind(businessId)
          .first<{ cnt: number }>()
          .catch(() => null),

        // Devices (bounded 100)
        (singleBranch
          ? env.DB.prepare(
              `SELECT device_id, branch_id, label, last_seen, last_sync_at
               FROM devices
               WHERE business_id = ? AND branch_id = ?
               ORDER BY last_seen DESC LIMIT 100`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT device_id, branch_id, label, last_seen, last_sync_at
               FROM devices
               WHERE business_id = ?
               ORDER BY last_seen DESC LIMIT 100`
            ).bind(businessId)
        )
          .all<HealthDeviceRow>()
          .catch(() => ({ results: [] as HealthDeviceRow[] })),

        // Register shifts (bounded 60)
        env.DB.prepare(
          `SELECT id, register_name, status, opened_at, closed_at,
                  CAST(ROUND(COALESCE(expected_cash_kes, 0) * 100) AS INTEGER) AS expected_cash_minor,
                  CAST(ROUND(COALESCE(declared_cash_kes, 0) * 100) AS INTEGER) AS declared_cash_minor,
                  CAST(ROUND(COALESCE(cash_variance_kes, 0) * 100) AS INTEGER) AS cash_variance_minor
           FROM register_shifts
           WHERE tenant_id IN (?, ?)
           ORDER BY opened_at DESC LIMIT 60`
        )
          .bind(businessId, profileMeta.ownerUid)
          .all<HealthShiftRow>()
          .catch(() => ({ results: [] as HealthShiftRow[] })),

        // Accounting periods (bounded 24)
        env.DB.prepare(
          `SELECT period_ym, status, closed_at
           FROM accounting_periods
           WHERE business_id = ?
           ORDER BY period_ym DESC LIMIT 24`
        )
          .bind(businessId)
          .all<HealthAccountingPeriodRow>()
          .catch(() => ({ results: [] as HealthAccountingPeriodRow[] })),

        // Active staff count
        env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM shop_staff
           WHERE shop_uid IN (?, ?) AND active = 1`
        )
          .bind(businessId, profileMeta.ownerUid)
          .first<{ cnt: number }>()
          .catch(() => null),
      ]);

      const recentJournals: HealthJournalRefRow[] = (recentJournalsRes.results || []).map((j) => ({
        id: j.id,
        entry_date: j.entry_date,
        period_ym: j.period_ym,
        source_type: j.source_type,
        source_id: j.source_id,
        memo: j.memo,
        total_debit_minor: Number(j.total_debit_minor || 0),
        account_codes: String(j.account_codes_csv || '')
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean),
      }));

      const dataset: HealthDatasetPayload = {
        business_id: businessId,
        branch_id: branchScope,
        as_of_date: asOfDate,
        period_ym: periodYm,
        period_days: periodDays,
        currency: profileMeta.currency,
        business_vertical: profileMeta.vertical,
        county: profileMeta.county,
        legal_entity_kra_pin: profileMeta.kraPin,
        legal_entity_verification_status: profileMeta.entityVerification,
        gl_balances: (glRowsRes.results || []).map((r) => ({
          account_code: r.account_code,
          account_name: r.account_name,
          account_type: r.account_type,
          period_debit_minor: Math.round(Number(r.period_debit_minor || 0)),
          period_credit_minor: Math.round(Number(r.period_credit_minor || 0)),
          cumulative_net_minor: Math.round(Number(r.cumulative_net_minor || 0)),
        })),
        recent_journals: recentJournals,
        period_sales_revenue_minor: Math.round(Number(salesSummaryRow?.rev_minor || 0)),
        period_sales_cogs_minor: Math.round(Number(salesSummaryRow?.cogs_minor || 0)),
        period_sales_tx_count: Math.round(Number(salesSummaryRow?.tx_count || 0)),
        ar_invoices: arInvoicesRes.results || [],
        inventory_skus: invSkusRes.results || [],
        inventory_science: invScienceRes.results || [],
        customer_snapshots: customerSnapRes.results || [],
        compliance_packs: compliancePacksRes.results || [],
        etims_queue: etimsQueueRes.results || [],
        vat_returns_count: Math.round(Number(vatReturnsRow?.cnt || 0)),
        devices: devicesRes.results || [],
        shifts: canSeeCashVariance ? shiftsRes.results || [] : [],
        accounting_periods: periodsRes.results || [],
        active_staff_count: Math.round(Number(staffCountRow?.cnt || 0)),
        cash_variance_restricted: !canSeeCashVariance,
      };

      const policy = resolveHealthPolicyBundle(rules, {
        branch_id: singleBranch || 'main',
        as_of_date: asOfDate,
      });

      return jsonResponse({ ok: true, dataset, rules, policy });
    });

    // 3. Snapshots (Persist computed transparent score + conditionally upsert anonymised contribution if opted in)
    router.get('/api/v2/health-index/snapshots', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureBusinessHealthSchema(env.DB, env);

      const res = await env.DB.prepare(
        `SELECT id, business_id, branch_id, as_of_date, period_ym,
                overall_score_bps, data_completeness_bps,
                liquidity_score_bps, profitability_score_bps, solvency_score_bps,
                efficiency_score_bps, inventory_health_score_bps, customer_retention_score_bps,
                compliance_score_bps, continuity_score_bps, rules_verified,
                summary_json, computed_by AS created_by, created_at, updated_at
         FROM business_health_snapshots
         WHERE business_id = ? AND branch_id = ?
         ORDER BY as_of_date DESC, created_at DESC
         LIMIT 24`
      )
        .bind(businessId, branchScope)
        .all<HealthSnapshotRecord>()
        .catch(() => ({ results: [] as HealthSnapshotRecord[] }));

      return jsonResponse({ ok: true, snapshots: res.results || [] });
    });

    router.post('/api/v2/health-index/snapshots', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureBusinessHealthSchema(env.DB, env);

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const assessment = body.assessment as BusinessHealthAssessment | undefined;
      if (!assessment || !Array.isArray(assessment.pillars)) {
        throw new GuardError(400, 'INVALID_ASSESSMENT', 'Valid assessment payload is required.');
      }

      const branchId = resolveScopeBranch(ctx, assessment.branch_id || body.branch_id);
      requirePermission(ctx, 'reports.view', branchId === '__consolidated__' ? undefined : branchId);
      const idempotencyKey = scopeHealthIdempotencyKey('snapshot:create', branchId, rawIdempotencyKey);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);
      const asOfDate = cleanText(assessment.as_of_date, 10) || todayIsoDate();
      const periodYm = normalizePeriodYm(assessment.period_ym, periodYmFromDate(asOfDate));
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const snapId = nextId('bhs');

      const m = assessment.benchmark_metrics || ({} as BusinessHealthAssessment['benchmark_metrics']);
      const nullableInt = (v: unknown): number | null =>
        v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Math.round(Number(v));

      const summaryJson = JSON.stringify({
        pillars: assessment.pillars,
        missing_data_summary: assessment.missing_data_summary,
        commentary: assessment.commentary,
        unverified_rule_keys: assessment.unverified_rule_keys,
        evaluated_weight_bps: assessment.evaluated_weight_bps,
        total_configured_weight_bps: assessment.total_configured_weight_bps,
      });

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO business_health_snapshots (
            id, business_id, branch_id, as_of_date, period_ym,
            overall_score_bps, data_completeness_bps,
            liquidity_score_bps, profitability_score_bps, solvency_score_bps,
            efficiency_score_bps, inventory_health_score_bps, customer_retention_score_bps,
            compliance_score_bps, continuity_score_bps, rules_verified,
            summary_json, idempotency_key, computed_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          snapId,
          businessId,
          branchId,
          asOfDate,
          periodYm,
          nullableInt(assessment.overall_score_bps),
          Math.max(0, Math.round(Number(assessment.data_completeness_bps || 0))),
          nullableInt(m.liquidity_score_bps),
          nullableInt(m.profitability_score_bps),
          nullableInt(m.solvency_score_bps),
          nullableInt(m.efficiency_score_bps),
          nullableInt(m.inventory_health_score_bps),
          nullableInt(m.customer_retention_score_bps),
          nullableInt(m.compliance_score_bps),
          nullableInt(m.continuity_score_bps),
          assessment.rules_verified ? 1 : 0,
          summaryJson,
          idempotencyKey,
          actor,
          nowIso,
          nowIso
        ),
      ];

      // Anonymised benchmark contribution ONLY written if business explicitly opted in
      if (branchId === '__consolidated__') {
        const consent = await env.DB.prepare(
          `SELECT opted_in, vertical_norm, county_norm
           FROM benchmark_consent_settings WHERE business_id = ? LIMIT 1`
        )
          .bind(businessId)
          .first<{ opted_in: number; vertical_norm: string; county_norm: string }>()
          .catch(() => null);

        if (consent && Number(consent.opted_in) === 1) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO benchmark_contributions (
                business_id, period_ym, vertical_norm, county_norm, opted_in,
                overall_score_bps, liquidity_score_bps, profitability_score_bps,
                solvency_score_bps, efficiency_score_bps, inventory_health_score_bps,
                customer_retention_score_bps, compliance_score_bps, continuity_score_bps,
                current_ratio_bps, gross_margin_bps, net_margin_bps, debt_to_equity_bps,
                cash_conversion_days, inventory_turnover_x100, repeat_customer_bps, updated_at
              ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(business_id, period_ym) DO UPDATE SET
                vertical_norm = excluded.vertical_norm,
                county_norm = excluded.county_norm,
                opted_in = 1,
                overall_score_bps = excluded.overall_score_bps,
                liquidity_score_bps = excluded.liquidity_score_bps,
                profitability_score_bps = excluded.profitability_score_bps,
                solvency_score_bps = excluded.solvency_score_bps,
                efficiency_score_bps = excluded.efficiency_score_bps,
                inventory_health_score_bps = excluded.inventory_health_score_bps,
                customer_retention_score_bps = excluded.customer_retention_score_bps,
                compliance_score_bps = excluded.compliance_score_bps,
                continuity_score_bps = excluded.continuity_score_bps,
                current_ratio_bps = excluded.current_ratio_bps,
                gross_margin_bps = excluded.gross_margin_bps,
                net_margin_bps = excluded.net_margin_bps,
                debt_to_equity_bps = excluded.debt_to_equity_bps,
                cash_conversion_days = excluded.cash_conversion_days,
                inventory_turnover_x100 = excluded.inventory_turnover_x100,
                repeat_customer_bps = excluded.repeat_customer_bps,
                updated_at = excluded.updated_at`
            ).bind(
              businessId,
              periodYm,
              normalizeVertical(consent.vertical_norm || assessment.business_vertical),
              normalizeCounty(consent.county_norm || assessment.county),
              nullableInt(m.overall_score_bps),
              nullableInt(m.liquidity_score_bps),
              nullableInt(m.profitability_score_bps),
              nullableInt(m.solvency_score_bps),
              nullableInt(m.efficiency_score_bps),
              nullableInt(m.inventory_health_score_bps),
              nullableInt(m.customer_retention_score_bps),
              nullableInt(m.compliance_score_bps),
              nullableInt(m.continuity_score_bps),
              nullableInt(m.current_ratio_bps),
              nullableInt(m.gross_margin_bps),
              nullableInt(m.net_margin_bps),
              nullableInt(m.debt_to_equity_bps),
              nullableInt(m.cash_conversion_days),
              nullableInt(m.inventory_turnover_x100),
              nullableInt(m.repeat_customer_bps),
              nowIso
            )
          );
        }
      }

      await runBatches(env.DB, stmts);

      const saved = await env.DB.prepare(
        `SELECT * FROM business_health_snapshots WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, snapId)
        .first<HealthSnapshotRecord>();

      const payload = { ok: true, snapshot: saved, updated_at: nowIso };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'business_health_snapshots',
          snapId,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload, 200);
    });

    // 4. Challenges (Owners/Auditors challenge any indicator, weight, or missing data flag)
    router.get('/api/v2/health-index/challenges', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      await ensureBusinessHealthSchema(env.DB, env);

      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const branchFilter = branchScope === '__consolidated__' ? '' : ' AND branch_id = ?';
      const challengeQuery = env.DB.prepare(
        `SELECT id, business_id, branch_id, snapshot_id, pillar_key, indicator_key,
                challenge_type, reason, proposed_value_text, evidence_ref,
                status, resolution_note, created_by, resolved_by, created_at, updated_at
         FROM business_health_challenges
         WHERE business_id = ?${branchFilter}
         ORDER BY created_at DESC LIMIT 100`
      );
      const res = await (branchScope === '__consolidated__'
        ? challengeQuery.bind(businessId)
        : challengeQuery.bind(businessId, branchScope))
        .all<HealthChallengeRecord>()
        .catch(() => ({ results: [] as HealthChallengeRecord[] }));

      return jsonResponse({ ok: true, challenges: res.results || [] });
    });

    router.post('/api/v2/health-index/challenges', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureBusinessHealthSchema(env.DB, env);

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const branchId = resolveScopeBranch(ctx, body.branch_id);
      requirePermission(ctx, 'reports.view', branchId === '__consolidated__' ? undefined : branchId);
      const idempotencyKey = scopeHealthIdempotencyKey('challenge:create', branchId, rawIdempotencyKey);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const pillarKey = cleanText(body.pillar_key, 48) as HealthPillarKey | null;
      if (!pillarKey || !VALID_PILLARS.has(pillarKey)) {
        throw new GuardError(400, 'INVALID_PILLAR', 'Valid pillar_key is required.');
      }
      const indicatorKey = cleanText(body.indicator_key, 80);
      if (!indicatorKey) {
        throw new GuardError(400, 'INVALID_INDICATOR', 'indicator_key is required.');
      }
      const challengeType = cleanText(body.challenge_type, 40) as HealthChallengeType | null;
      if (!challengeType || !VALID_CHALLENGE_TYPES.has(challengeType)) {
        throw new GuardError(400, 'INVALID_CHALLENGE_TYPE', 'Invalid challenge_type.');
      }
      const reason = cleanText(body.reason, 800);
      if (!reason) {
        throw new GuardError(400, 'MISSING_REASON', 'Please provide a reason for challenging this score.');
      }

      const snapshotId = cleanText(body.snapshot_id, 64);
      if (snapshotId) {
        const snapshot = await env.DB.prepare(
          `SELECT branch_id FROM business_health_snapshots
           WHERE business_id = ? AND id = ? LIMIT 1`
        ).bind(businessId, snapshotId).first<{ branch_id: string }>();
        if (!snapshot) throw new GuardError(404, 'SNAPSHOT_NOT_FOUND', 'Health snapshot was not found.');
        if (snapshot.branch_id !== branchId) {
          throw new GuardError(404, 'SNAPSHOT_NOT_FOUND', 'Health snapshot was not found in this scope.');
        }
      }
      const proposedValueText = cleanText(body.proposed_value_text, 240);
      const evidenceRef = cleanText(body.evidence_ref, 240);
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const id = nextId('bhc');

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO business_health_challenges (
            id, business_id, branch_id, snapshot_id, pillar_key, indicator_key,
            challenge_type, reason, proposed_value_text, evidence_ref,
            status, resolution_note, created_by, resolved_by,
            idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', NULL, ?, NULL, ?, ?, ?)`
        ).bind(
          id,
          businessId,
          branchId,
          snapshotId,
          pillarKey,
          indicatorKey,
          challengeType,
          reason,
          proposedValueText,
          evidenceRef,
          actor,
          idempotencyKey,
          nowIso,
          nowIso
        ),
      ]);

      const created = await env.DB.prepare(
        `SELECT * FROM business_health_challenges WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, id)
        .first<HealthChallengeRecord>();

      const payload = { ok: true, challenge: created };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'business_health_challenges',
          id,
          payload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '__consolidated__' ? 'main' : branchId,
        eventType: 'HEALTH_INDICATOR_CHALLENGED',
        entityType: 'business_health_challenge',
        entityId: id,
        actorUid: actor,
        actorRole: ctx.role,
        payload: { pillar_key: pillarKey, indicator_key: indicatorKey, challenge_type: challengeType },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(payload, 200);
    });

    router.post('/api/v2/health-index/challenges/:id/resolve', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      await ensureBusinessHealthSchema(env.DB, env);

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);

      const status = cleanText(body.status, 32) as HealthChallengeStatus | null;
      if (!status || !VALID_CHALLENGE_STATUSES.has(status)) {
        throw new GuardError(400, 'INVALID_STATUS', 'Valid challenge status is required.');
      }

      const existing = await env.DB.prepare(
        `SELECT * FROM business_health_challenges WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, params.id)
        .first<HealthChallengeRecord>();
      if (!existing) {
        throw new GuardError(404, 'NOT_FOUND', 'Challenge record not found.');
      }
      requirePermission(
        ctx,
        'ledger.post',
        existing.branch_id && existing.branch_id !== '*' && existing.branch_id !== '__consolidated__'
          ? existing.branch_id
          : undefined
      );

      const idempotencyKey = scopeHealthIdempotencyKey(
        `challenge:resolve:${params.id}`,
        existing.branch_id || '__consolidated__',
        rawIdempotencyKey
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const resolutionNote = cleanText(body.resolution_note, 600);

      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE business_health_challenges
           SET status = ?, resolution_note = COALESCE(?, resolution_note),
               resolved_by = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(status, resolutionNote, actor, nowIso, businessId, params.id),
      ]);

      const updated = await env.DB.prepare(
        `SELECT * FROM business_health_challenges WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, params.id)
        .first<HealthChallengeRecord>();

      const payload = { ok: true, challenge: updated };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'business_health_challenges',
          params.id,
          payload,
          nowIso
        ),
      ]);

      return jsonResponse(payload, 200);
    });

    // 5. Anonymised Benchmark Consent (Explicit Opt-In / Opt-Out)
    router.get('/api/v2/health-index/benchmark/consent', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      resolveScopeBranch(ctx, '__consolidated__');
      requirePermission(ctx, 'reports.view');
      await ensureBusinessHealthSchema(env.DB, env);

      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const [row, profileMeta] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM benchmark_consent_settings WHERE business_id = ? LIMIT 1`
        )
          .bind(businessId)
          .first<{
            business_id: string;
            opted_in: number;
            consent_version: string;
            vertical_norm: string;
            county_norm: string;
            consented_by_uid: string | null;
            consented_at: string | null;
            revoked_at: string | null;
            updated_at: string;
          }>()
          .catch(() => null),
        resolveBusinessProfileMeta(env.DB, businessId, null),
      ]);

      const consent: BenchmarkConsentRecord = row
        ? {
            business_id: row.business_id,
            opted_in: Number(row.opted_in) === 1,
            consent_version: row.consent_version,
            vertical_norm: row.vertical_norm,
            county_norm: row.county_norm,
            consented_by_uid: row.consented_by_uid,
            consented_at: row.consented_at,
            revoked_at: row.revoked_at,
            updated_at: row.updated_at,
          }
        : {
            business_id: businessId,
            opted_in: false,
            consent_version: 'v1',
            vertical_norm: profileMeta.vertical,
            county_norm: profileMeta.county,
            consented_by_uid: null,
            consented_at: null,
            revoked_at: null,
            updated_at: new Date().toISOString(),
          };

      return jsonResponse({ ok: true, consent });
    });

    router.post('/api/v2/health-index/benchmark/consent', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      resolveScopeBranch(ctx, '__consolidated__');
      requirePermission(ctx, 'branches.manage');
      await ensureBusinessHealthSchema(env.DB, env);

      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopeHealthIdempotencyKey('benchmark-consent', '__consolidated__', rawIdempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const optedIn = Boolean(body.opted_in);
      const profileMeta = await resolveBusinessProfileMeta(env.DB, businessId, null);
      const verticalNorm = normalizeVertical(
        cleanText(body.vertical_norm, 80) || profileMeta.vertical
      );
      const countyNorm = normalizeCounty(
        cleanText(body.county_norm, 80) || profileMeta.county
      );
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO benchmark_consent_settings (
            business_id, opted_in, consent_version, vertical_norm, county_norm,
            consented_by_uid, consented_at, revoked_at, updated_at
          ) VALUES (?, ?, 'v1', ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id) DO UPDATE SET
            opted_in = excluded.opted_in,
            vertical_norm = excluded.vertical_norm,
            county_norm = excluded.county_norm,
            consented_by_uid = excluded.consented_by_uid,
            consented_at = CASE WHEN excluded.opted_in = 1 THEN excluded.consented_at ELSE benchmark_consent_settings.consented_at END,
            revoked_at = CASE WHEN excluded.opted_in = 0 THEN excluded.revoked_at ELSE NULL END,
            updated_at = excluded.updated_at`
        ).bind(
          businessId,
          optedIn ? 1 : 0,
          verticalNorm,
          countyNorm,
          actor,
          optedIn ? nowIso : null,
          optedIn ? null : nowIso,
          nowIso
        ),
      ];

      if (!optedIn) {
        // Immediate privacy cleanup on opt-out
        stmts.push(
          env.DB.prepare('DELETE FROM benchmark_contributions WHERE business_id = ?').bind(
            businessId
          )
        );
      } else {
        // If opted in and a consolidated snapshot exists, publish anonymised period summary
        const latestSnap = await env.DB.prepare(
          `SELECT * FROM business_health_snapshots
           WHERE business_id = ? AND branch_id = '__consolidated__'
           ORDER BY as_of_date DESC, created_at DESC LIMIT 1`
        )
          .bind(businessId)
          .first<HealthSnapshotRecord>()
          .catch(() => null);

        if (latestSnap) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO benchmark_contributions (
                business_id, period_ym, vertical_norm, county_norm, opted_in,
                overall_score_bps, liquidity_score_bps, profitability_score_bps,
                solvency_score_bps, efficiency_score_bps, inventory_health_score_bps,
                customer_retention_score_bps, compliance_score_bps, continuity_score_bps,
                updated_at
              ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(business_id, period_ym) DO UPDATE SET
                vertical_norm = excluded.vertical_norm,
                county_norm = excluded.county_norm,
                opted_in = 1,
                overall_score_bps = excluded.overall_score_bps,
                liquidity_score_bps = excluded.liquidity_score_bps,
                profitability_score_bps = excluded.profitability_score_bps,
                solvency_score_bps = excluded.solvency_score_bps,
                efficiency_score_bps = excluded.efficiency_score_bps,
                inventory_health_score_bps = excluded.inventory_health_score_bps,
                customer_retention_score_bps = excluded.customer_retention_score_bps,
                compliance_score_bps = excluded.compliance_score_bps,
                continuity_score_bps = excluded.continuity_score_bps,
                updated_at = excluded.updated_at`
            ).bind(
              businessId,
              latestSnap.period_ym,
              verticalNorm,
              countyNorm,
              latestSnap.overall_score_bps,
              latestSnap.liquidity_score_bps,
              latestSnap.profitability_score_bps,
              latestSnap.solvency_score_bps,
              latestSnap.efficiency_score_bps,
              latestSnap.inventory_health_score_bps,
              latestSnap.customer_retention_score_bps,
              latestSnap.compliance_score_bps,
              latestSnap.continuity_score_bps,
              nowIso
            )
          );
        }
      }

      await runBatches(env.DB, stmts);

      const consent: BenchmarkConsentRecord = {
        business_id: businessId,
        opted_in: optedIn,
        consent_version: 'v1',
        vertical_norm: verticalNorm,
        county_norm: countyNorm,
        consented_by_uid: actor,
        consented_at: optedIn ? nowIso : null,
        revoked_at: optedIn ? null : nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, consent };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'benchmark_consent_settings',
          businessId,
          payload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: 'main',
        eventType: optedIn ? 'BENCHMARK_OPT_IN' : 'BENCHMARK_OPT_OUT',
        entityType: 'benchmark_consent',
        entityId: businessId,
        actorUid: actor,
        actorRole: ctx.role,
        payload: { opted_in: optedIn, vertical_norm: verticalNorm, county_norm: countyNorm },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(payload, 200);
    });

    // 6. Anonymised Benchmarking by Vertical + County (strictly >= 10 opted-in businesses & opt-in required)
    router.get('/api/v2/health-index/benchmark', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      await ensureBusinessHealthSchema(env.DB, env);

      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const defaultYm = periodYmFromDate(todayIsoDate());
      const periodYm = normalizePeriodYm(url.searchParams.get('period_ym'), defaultYm);

      const consentRow = await env.DB.prepare(
        `SELECT opted_in, vertical_norm, county_norm
         FROM benchmark_consent_settings WHERE business_id = ? LIMIT 1`
      )
        .bind(businessId)
        .first<{ opted_in: number; vertical_norm: string; county_norm: string }>()
        .catch(() => null);

      const profileMeta = await resolveBusinessProfileMeta(env.DB, businessId, null);
      const verticalNorm = normalizeVertical(
        cleanText(url.searchParams.get('vertical_norm'), 80) ||
          consentRow?.vertical_norm ||
          profileMeta.vertical
      );
      const countyNorm = normalizeCounty(
        cleanText(url.searchParams.get('county_norm'), 80) ||
          consentRow?.county_norm ||
          profileMeta.county
      );

      if (!consentRow || Number(consentRow.opted_in) !== 1) {
        const denied: BenchmarkComparisonResponse = {
          ok: true,
          opted_in: false,
          eligible: false,
          min_cohort_required: MINIMUM_BENCHMARK_COHORT,
          contributor_count: 0,
          vertical_norm: verticalNorm,
          county_norm: countyNorm,
          period_ym: periodYm,
          privacy_notice:
            'Opt-in consent is required before viewing anonymised vertical and county peer benchmarks.',
          distributions: [],
        };
        return jsonResponse(denied, 200);
      }

      const cohortRow = await env.DB.prepare(
        `SELECT COUNT(DISTINCT business_id) AS contributor_count
         FROM benchmark_contributions
         WHERE vertical_norm = ? AND county_norm = ? AND period_ym = ? AND opted_in = 1`
      )
        .bind(verticalNorm, countyNorm, periodYm)
        .first<{ contributor_count: number }>()
        .catch(() => null);

      const contributorCount = Number(cohortRow?.contributor_count || 0);
      if (contributorCount < MINIMUM_BENCHMARK_COHORT) {
        const locked: BenchmarkComparisonResponse = {
          ok: true,
          opted_in: true,
          eligible: false,
          min_cohort_required: MINIMUM_BENCHMARK_COHORT,
          contributor_count: contributorCount,
          vertical_norm: verticalNorm,
          county_norm: countyNorm,
          period_ym: periodYm,
          privacy_notice: `Anonymised benchmarks require at least ${MINIMUM_BENCHMARK_COHORT} opted-in businesses in ${verticalNorm} (${countyNorm}) for ${periodYm}. Currently ${contributorCount} contribute; peer metrics are suppressed to protect single-business privacy.`,
          distributions: [],
        };
        return jsonResponse(locked, 200);
      }

      const ownContrib = await env.DB.prepare(
        `SELECT overall_score_bps, liquidity_score_bps, profitability_score_bps,
                solvency_score_bps, efficiency_score_bps, inventory_health_score_bps,
                customer_retention_score_bps, compliance_score_bps, continuity_score_bps,
                current_ratio_bps, gross_margin_bps, net_margin_bps
         FROM benchmark_contributions
         WHERE business_id = ? AND period_ym = ? AND opted_in = 1 LIMIT 1`
      )
        .bind(businessId, periodYm)
        .first<Record<string, number | null>>()
        .catch(() => null);

      const quantileResults = await Promise.all(
        COHORT_METRIC_SPECS.map((spec) => {
          const rawVal = ownContrib ? ownContrib[spec.metric_key] : null;
          const yourValue =
            rawVal !== null && rawVal !== undefined && Number.isFinite(Number(rawVal))
              ? Math.round(Number(rawVal))
              : null;
          return queryCohortMetricQuantiles(
            env.DB,
            spec.metric_key,
            verticalNorm,
            countyNorm,
            periodYm,
            yourValue
          ).then((q) => ({
            ...q,
            label: spec.label,
            unit: spec.unit,
          }));
        })
      );

      const response: BenchmarkComparisonResponse = {
        ok: true,
        opted_in: true,
        eligible: true,
        min_cohort_required: MINIMUM_BENCHMARK_COHORT,
        contributor_count: contributorCount,
        vertical_norm: verticalNorm,
        county_norm: countyNorm,
        period_ym: periodYm,
        privacy_notice: `Showing anonymised cohort quartiles (25th, median, 75th percentile) across ${contributorCount} opted-in ${verticalNorm} businesses in ${countyNorm} County. Individual businesses are never exposed.`,
        distributions: quantileResults,
      };

      return jsonResponse(response, 200);
    });
  },
};
