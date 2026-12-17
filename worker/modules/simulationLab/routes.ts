import {
  createFallbackDigitalTwin,
  resolveSimulationPolicyBundle,
} from '../../../src/shared/simulationLab/engine.ts';
import type {
  BusinessDigitalTwin,
  DigitalTwinBranchNode,
  MonteCarloSimulationSummary,
  SavedSimulationScenarioRecord,
  SimulationLabDatasetResponse,
  SimulationLabRuleRecord,
  SimulationRuleKey,
  SimulationRuleUnit,
  WhatIfPresetId,
  WhatIfScenarioDeltas,
  WhatIfScenarioLevers,
} from '../../../src/shared/simulationLab/types.ts';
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
import {
  buildIdempotencyStatement,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  extractIdempotencyKey,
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

const RULE_UNIT_MAP: Record<SimulationRuleKey, SimulationRuleUnit> = {
  SIM_DEFAULT_RUNS_DESKTOP: 'count',
  SIM_MAX_RUNS_MOBILE: 'count',
  SIM_DEFAULT_HORIZON_DAYS: 'days',
  SIM_VAT_EFFECTIVE_BPS: 'bps',
  SIM_CORP_TAX_EFFECTIVE_BPS: 'bps',
  SIM_EMPLOYER_STATUTORY_BPS: 'bps',
  SIM_PRICE_ELASTICITY_BPS: 'bps',
  SIM_HOLDING_COST_ANNUAL_BPS: 'bps',
  SIM_MIN_CASH_FLOOR_MINOR: 'minor',
};

const ALLOWED_PRESETS = new Set<WhatIfPresetId>([
  'price_change',
  'supplier_cost_rise',
  'sales_fall',
  'new_branch',
  'new_hires',
  'new_vehicle',
  'discount_offer',
  'custom',
]);

const DEFAULT_SEED_SIM_RULES: ReadonlyArray<{
  key: SimulationRuleKey;
  valueInt: number;
  unit: SimulationRuleUnit;
  note: string;
}> = [
  {
    key: 'SIM_DEFAULT_RUNS_DESKTOP',
    valueInt: 5000,
    unit: 'count',
    note: 'Default Monte Carlo run count on desktop/web (5,000 seeded trials).',
  },
  {
    key: 'SIM_MAX_RUNS_MOBILE',
    valueInt: 1500,
    unit: 'count',
    note: 'Maximum Monte Carlo trials on mobile / Capacitor Android devices (1,500 trials).',
  },
  {
    key: 'SIM_DEFAULT_HORIZON_DAYS',
    valueInt: 90,
    unit: 'days',
    note: 'Default simulation horizon in days (90 days = 1 quarter).',
  },
  {
    key: 'SIM_VAT_EFFECTIVE_BPS',
    valueInt: 0,
    unit: 'bps',
    note: 'Effective VAT placeholder (0 bps). Verify against registered KRA tax regime.',
  },
  {
    key: 'SIM_CORP_TAX_EFFECTIVE_BPS',
    valueInt: 0,
    unit: 'bps',
    note: 'Effective income/corporate tax rate placeholder (0 bps). Verify with tax advisor.',
  },
  {
    key: 'SIM_EMPLOYER_STATUTORY_BPS',
    valueInt: 0,
    unit: 'bps',
    note: 'Employer statutory payroll on-cost placeholder (0 bps). Verify statutory rates.',
  },
  {
    key: 'SIM_PRICE_ELASTICITY_BPS',
    valueInt: -8500,
    unit: 'bps',
    note: 'Price elasticity of demand prior (-0.85 = -8500 bps).',
  },
  {
    key: 'SIM_HOLDING_COST_ANNUAL_BPS',
    valueInt: 2400,
    unit: 'bps',
    note: 'Annualized working-capital & storage carrying cost prior (24.00% = 2400 bps).',
  },
  {
    key: 'SIM_MIN_CASH_FLOOR_MINOR',
    valueInt: 0,
    unit: 'minor',
    note: 'Minimum cash buffer floor in minor units.',
  },
];

async function ensureSimulationLabSchema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'simulation_lab',
    requiredTables: ['simulation_lab_rules', 'business_digital_twins', 'simulation_scenarios'],
    localBootstrap: async (targetDb) => {
      const ddl = [
    `CREATE TABLE IF NOT EXISTS simulation_lab_rules (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '*',
      rule_key TEXT NOT NULL CHECK (
        rule_key IN (
          'SIM_DEFAULT_RUNS_DESKTOP',
          'SIM_MAX_RUNS_MOBILE',
          'SIM_DEFAULT_HORIZON_DAYS',
          'SIM_VAT_EFFECTIVE_BPS',
          'SIM_CORP_TAX_EFFECTIVE_BPS',
          'SIM_EMPLOYER_STATUTORY_BPS',
          'SIM_PRICE_ELASTICITY_BPS',
          'SIM_HOLDING_COST_ANNUAL_BPS',
          'SIM_MIN_CASH_FLOOR_MINOR'
        )
      ),
      value_int INTEGER NOT NULL,
      unit TEXT NOT NULL CHECK (unit IN ('count', 'days', 'bps', 'minor')),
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
    `CREATE INDEX IF NOT EXISTS idx_sim_lab_rules_lookup
      ON simulation_lab_rules (business_id, branch_id, rule_key, effective_from DESC)`,
    `CREATE TABLE IF NOT EXISTS business_digital_twins (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '__consolidated__',
      name TEXT NOT NULL,
      as_of_date TEXT NOT NULL,
      twin_json TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      updated_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, branch_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_digital_twins_lookup
      ON business_digital_twins (business_id, branch_id, updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS simulation_scenarios (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '__consolidated__',
      name TEXT NOT NULL,
      scenario_preset TEXT NOT NULL CHECK (
        scenario_preset IN (
          'price_change',
          'supplier_cost_rise',
          'sales_fall',
          'new_branch',
          'new_hires',
          'new_vehicle',
          'discount_offer',
          'custom'
        )
      ),
      notes TEXT,
      seed INTEGER NOT NULL,
      run_count INTEGER NOT NULL CHECK (run_count >= 50 AND run_count <= 20000),
      horizon_days INTEGER NOT NULL CHECK (horizon_days >= 7 AND horizon_days <= 365),
      levers_json TEXT NOT NULL,
      twin_snapshot_json TEXT NOT NULL,
      baseline_summary_json TEXT NOT NULL,
      scenario_summary_json TEXT NOT NULL,
      delta_summary_json TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, idempotency_key)
    )`,
      `CREATE INDEX IF NOT EXISTS idx_sim_scenarios_lookup
        ON simulation_scenarios (business_id, branch_id, updated_at DESC)`,
      ];
      for (const sql of ddl) {
        await targetDb.prepare(sql).run().catch(() => undefined);
      }
    },
  });
}

async function ensureDefaultSimulationRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<SimulationLabRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM simulation_lab_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 150`
    )
    .bind(businessId)
    .all<SimulationLabRuleRecord>()
    .catch(() => ({ results: [] as SimulationLabRuleRecord[] }));

  if ((existing.results || []).length > 0) {
    return existing.results;
  }

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = DEFAULT_SEED_SIM_RULES.map((seed) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO simulation_lab_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `slr_${seed.key.toLowerCase()}_${businessId}`,
        businessId,
        seed.key,
        seed.valueInt,
        seed.unit,
        seed.note,
        actorUid,
        nowIso,
        nowIso
      )
  );
  await runBatches(db, stmts).catch(() => undefined);

  const reloaded = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM simulation_lab_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 150`
    )
    .bind(businessId)
    .all<SimulationLabRuleRecord>()
    .catch(() => ({ results: [] as SimulationLabRuleRecord[] }));

  return reloaded.results || [];
}

async function scopeSimulationIdempotencyKey(
  rawKey: string,
  businessId: string,
  branchScope: string,
  operation: string,
  resourceId = ''
): Promise<string> {
  const payload = `${businessId}:${branchScope}:${operation}:${resourceId}:${rawKey}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function loadSimulationRulesForScope(
  db: Env['DB'],
  businessId: string,
  actorUid: string,
  branchScope: string
): Promise<SimulationLabRuleRecord[]> {
  if (branchScope === '__consolidated__') {
    return ensureDefaultSimulationRulesSeeded(db, businessId, actorUid);
  }
  const res = await db.prepare(
    `SELECT id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
     FROM simulation_lab_rules
     WHERE business_id = ? AND branch_id IN ('*', ?)
     ORDER BY effective_from DESC, rule_key ASC
     LIMIT 150`
  ).bind(businessId, branchScope).all<SimulationLabRuleRecord>();
  return res.results || [];
}

function resolveScopeBranch(ctx: BusinessContext, requestedBranch: unknown): string {
  return resolveConsolidatedOrBranchScope(ctx, requestedBranch, { allowStar: true });
}

function addDaysIso(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function sanitizeDigitalTwin(
  input: BusinessDigitalTwin,
  businessId: string,
  branchScope: string
): BusinessDigitalTwin {
  const safeNum = (v: unknown, fallback: number, min = 0, max = 1e13): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  const safeInt = (v: unknown, fallback: number, min = 0, max = 1e13): number =>
    Math.round(safeNum(v, fallback, min, max));

  return {
    ...input,
    business_id: businessId,
    branch_id: branchScope,
    name: cleanText(input.name, 100) || 'Business Digital Twin',
    as_of_date: cleanText(input.as_of_date, 10) || todayIsoDate(),
    currency: cleanText(input.currency, 8) || 'KES',
    horizon_days: safeInt(input.horizon_days, 90, 7, 365),
    opening_cash_minor: Math.round(Number(input.opening_cash_minor ?? 0)),
    vat_effective_bps: safeInt(input.vat_effective_bps, 0, 0, 5000),
    corp_tax_effective_bps: safeInt(input.corp_tax_effective_bps, 0, 0, 5000),
    min_cash_floor_minor: Math.round(Number(input.min_cash_floor_minor ?? 0)),
    inventory: {
      sku_count: safeInt(input.inventory?.sku_count, 1, 0, 1000000),
      stock_on_hand_units: safeNum(input.inventory?.stock_on_hand_units, 0, 0, 1e9),
      stock_value_minor: safeInt(input.inventory?.stock_value_minor, 0, 0),
      avg_unit_price_minor: safeInt(input.inventory?.avg_unit_price_minor, 100, 1),
      avg_unit_cost_minor: safeInt(input.inventory?.avg_unit_cost_minor, 50, 1),
      avg_gross_margin_bps: safeInt(input.inventory?.avg_gross_margin_bps, 2500, -10000, 10000),
      daily_demand_units_mean: safeNum(input.inventory?.daily_demand_units_mean, 1, 0.05, 1e7),
      daily_demand_cv_bps: safeInt(input.inventory?.daily_demand_cv_bps, 2200, 100, 10000),
      reorder_point_units: safeNum(input.inventory?.reorder_point_units, 0, 0, 1e9),
      safety_stock_units: safeNum(input.inventory?.safety_stock_units, 0, 0, 1e9),
      holding_cost_annual_bps: safeInt(input.inventory?.holding_cost_annual_bps, 2400, 0, 10000),
      shrinkage_bps: safeInt(input.inventory?.shrinkage_bps, 150, 0, 5000),
    },
    staff: {
      headcount: safeInt(input.staff?.headcount, 1, 1, 100000),
      monthly_payroll_minor: safeInt(input.staff?.monthly_payroll_minor, 0, 0),
      employer_statutory_bps: safeInt(input.staff?.employer_statutory_bps, 0, 0, 4500),
      productivity_orders_per_staff_day: safeNum(
        input.staff?.productivity_orders_per_staff_day,
        15,
        1,
        10000
      ),
      overtime_cost_per_hour_minor: safeInt(input.staff?.overtime_cost_per_hour_minor, 0, 0),
      sales_commission_bps: safeInt(input.staff?.sales_commission_bps, 0, 0, 4000),
    },
    equipment: {
      asset_count: safeInt(input.equipment?.asset_count, 0, 0, 100000),
      total_nbv_minor: safeInt(input.equipment?.total_nbv_minor, 0, 0),
      monthly_depreciation_minor: safeInt(input.equipment?.monthly_depreciation_minor, 0, 0),
      vehicles_count: safeInt(input.equipment?.vehicles_count, 0, 0, 10000),
      monthly_vehicle_opex_minor: safeInt(input.equipment?.monthly_vehicle_opex_minor, 0, 0),
      maintenance_monthly_minor: safeInt(input.equipment?.maintenance_monthly_minor, 0, 0),
      equipment_uptime_bps: safeInt(input.equipment?.equipment_uptime_bps, 9500, 1000, 10000),
    },
    branches: {
      branch_count: safeInt(input.branches?.branch_count, 1, 1, 1000),
      monthly_rent_utilities_minor: safeInt(input.branches?.monthly_rent_utilities_minor, 0, 0),
      fixed_opex_monthly_minor: safeInt(input.branches?.fixed_opex_monthly_minor, 0, 0),
      active_branches: Array.isArray(input.branches?.active_branches)
        ? input.branches.active_branches.slice(0, 50).map((b) => ({
            branch_id: String(b.branch_id || 'main').slice(0, 48),
            name: String(b.name || 'Branch').slice(0, 80),
            daily_revenue_minor: safeInt(b.daily_revenue_minor, 0, 0),
            fixed_opex_monthly_minor: safeInt(b.fixed_opex_monthly_minor, 0, 0),
            staff_count: safeInt(b.staff_count, 1, 0, 10000),
          }))
        : [],
    },
    suppliers: {
      supplier_count: safeInt(input.suppliers?.supplier_count, 1, 0, 50000),
      top_supplier_share_bps: safeInt(input.suppliers?.top_supplier_share_bps, 3000, 0, 10000),
      mean_lead_time_days: safeNum(input.suppliers?.mean_lead_time_days, 7, 1, 90),
      lead_time_stddev_days: safeNum(input.suppliers?.lead_time_stddev_days, 2, 0.25, 45),
      supplier_payment_terms_days: safeInt(input.suppliers?.supplier_payment_terms_days, 14, 0, 180),
      ap_balance_minor: safeInt(input.suppliers?.ap_balance_minor, 0, 0),
      cost_volatility_bps: safeInt(input.suppliers?.cost_volatility_bps, 750, 0, 5000),
    },
    customers: {
      active_customer_count: safeInt(input.customers?.active_customer_count, 50, 0, 10000000),
      daily_transactions_mean: safeNum(input.customers?.daily_transactions_mean, 1, 0.05, 1e7),
      avg_basket_minor: safeInt(input.customers?.avg_basket_minor, 100, 1),
      credit_sales_share_bps: safeInt(input.customers?.credit_sales_share_bps, 1000, 0, 10000),
      ar_dso_days: safeInt(input.customers?.ar_dso_days, 14, 0, 180),
      ar_balance_minor: safeInt(input.customers?.ar_balance_minor, 0, 0),
      bad_debt_bps: safeInt(input.customers?.bad_debt_bps, 150, 0, 5000),
      repeat_rate_bps: safeInt(input.customers?.repeat_rate_bps, 6000, 0, 10000),
    },
    capacity: {
      max_daily_orders: safeInt(input.capacity?.max_daily_orders, 50, 1, 1000000),
      max_storage_units: safeInt(input.capacity?.max_storage_units, 1000, 1, 1e9),
      max_delivery_trips_per_day: safeInt(input.capacity?.max_delivery_trips_per_day, 5, 0, 100000),
      utilization_bps: safeInt(input.capacity?.utilization_bps, 5000, 0, 20000),
      capacity_bottleneck:
        input.capacity?.capacity_bottleneck === 'staff' ||
        input.capacity?.capacity_bottleneck === 'inventory' ||
        input.capacity?.capacity_bottleneck === 'equipment' ||
        input.capacity?.capacity_bottleneck === 'space'
          ? input.capacity.capacity_bottleneck
          : 'none',
    },
  };
}

export const simulationLabModule: WorkerModule = {
  name: 'simulationLab',
  register(router) {
    // 1. Effective-dated simulation policy rules
    router.get('/api/v2/simulation-lab/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureSimulationLabSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();

      const rules = await loadSimulationRulesForScope(
        env.DB, businessId, effectiveActorUid(ctx), branchScope
      );
      const policy = resolveSimulationPolicyBundle(rules, {
        business_id: businessId,
        branch_id: branchScope === '__consolidated__' ? 'main' : branchScope,
        as_of_date: asOfDate,
      });

      return jsonResponse({ rules, policy, as_of_date: asOfDate, branch_id: branchScope });
    });

    router.post('/api/v2/simulation-lab/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureSimulationLabSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const rawBranch = cleanText(body.branch_id, 48);
      const branchScope = resolveScopeBranch(ctx, rawBranch);
      const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);

      const ruleKey = String(body.rule_key || '').trim() as SimulationRuleKey;
      if (!(ruleKey in RULE_UNIT_MAP)) {
        throw new GuardError(
          400,
          'INVALID_RULE_KEY',
          `Unsupported simulation rule '${ruleKey}'.`
        );
      }

      const rawVal = Math.round(Number(body.value_int ?? 0));
      const valueInt =
        ruleKey === 'SIM_PRICE_ELASTICITY_BPS'
          ? Math.max(-30000, Math.min(0, rawVal))
          : Math.max(0, rawVal);
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const idempotencyKey = await scopeSimulationIdempotencyKey(
        rawIdempotencyKey, businessId, branchId, 'rules:upsert', `${ruleKey}:${effectiveFrom}`
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const note = cleanText(body.note, 280);
      const nowIso = new Date().toISOString();
      const ruleId = nextId('slr');
      const actor = effectiveActorUid(ctx);

      const stmt = env.DB.prepare(
        `INSERT INTO simulation_lab_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
        ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
          value_int = excluded.value_int,
          effective_to = excluded.effective_to,
          verification_status = excluded.verification_status,
          active = 1,
          note = COALESCE(excluded.note, simulation_lab_rules.note),
          updated_at = excluded.updated_at`
      ).bind(
        ruleId,
        businessId,
        branchId,
        ruleKey,
        valueInt,
        RULE_UNIT_MAP[ruleKey],
        effectiveFrom,
        effectiveTo,
        verificationStatus,
        note,
        actor,
        nowIso,
        nowIso
      );

      await runBatches(env.DB, [stmt]);
      const allRules = await ensureDefaultSimulationRulesSeeded(env.DB, businessId, actor);
      const rules = branchId === '*'
        ? allRules
        : allRules.filter((rule) => rule.branch_id === '*' || rule.branch_id === branchId);
      const policy = resolveSimulationPolicyBundle(rules, {
        business_id: businessId,
        branch_id: branchId === '*' ? 'main' : branchId,
        as_of_date: effectiveFrom,
      });

      const responsePayload = { rules, policy };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'simulation_lab_rules',
          `${branchId}:${ruleKey}:${effectiveFrom}`,
          responsePayload,
          nowIso
        ),
      ]);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'SIMULATION_RULE_UPSERT',
        entityType: 'simulation_lab_rule',
        entityId: `${branchId}:${ruleKey}`,
        actorUid: actor,
        actorRole: ctx.role,
        payload: { rule_key: ruleKey, value_int: valueInt, verification_status: verificationStatus },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });

    // 2. Bounded Digital Twin hydration + saved scenarios endpoint (ZERO heavy math in CF Worker)
    router.get('/api/v2/simulation-lab/inputs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureSimulationLabSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const resetToLive = url.searchParams.get('reset_to_live') === '1';
      const singleBranch = branchScope === '__consolidated__' ? null : branchScope;
      const historyFrom = addDaysIso(asOfDate, -90);
      const actor = effectiveActorUid(ctx);

      const rules = await loadSimulationRulesForScope(env.DB, businessId, actor, branchScope);
      const policy = resolveSimulationPolicyBundle(rules, {
        business_id: businessId,
        branch_id: singleBranch || 'main',
        as_of_date: asOfDate,
      });
      const horizonDays = Math.max(
        7,
        Math.min(
          365,
          Math.round(Number(url.searchParams.get('horizon_days') || policy.default_horizon_days))
        )
      );

      const [
        bizRow,
        entityRow,
        branchesRes,
        savedTwinRow,
        treasuryRes,
        dailySalesRes,
        dailyCashRes,
        invSnapRes,
        hrStatsRow,
        faStatsRow,
        fleetCountRow,
        arCustCountRow,
        arBalRow,
        apSupCountRow,
        apBalRow,
        opexAccountsRes,
        scenariosRes,
      ] = await Promise.all([
        env.DB.prepare(`SELECT name FROM businesses WHERE id = ? LIMIT 1`)
          .bind(businessId)
          .first<{ name: string }>()
          .catch(() => null),

        env.DB.prepare(
          `SELECT presentation_currency FROM legal_entities
           WHERE business_id = ? ORDER BY is_default DESC LIMIT 1`
        )
          .bind(businessId)
          .first<{ presentation_currency: string }>()
          .catch(() => null),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, code, name, is_default FROM branches
               WHERE business_id = ? AND id = ? AND active = 1 LIMIT 1`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, code, name, is_default FROM branches
               WHERE business_id = ? AND active = 1
               ORDER BY is_default DESC, name ASC LIMIT 50`
            ).bind(businessId)
        )
          .all<{ id: string; code: string; name: string; is_default: number }>()
          .catch(() => ({ results: [] })),

        env.DB.prepare(
          `SELECT id, name, as_of_date, twin_json, updated_at
           FROM business_digital_twins
           WHERE business_id = ? AND branch_id = ?
           LIMIT 1`
        )
          .bind(businessId, branchScope)
          .first<{
            id: string;
            name: string;
            as_of_date: string;
            twin_json: string;
            updated_at: string;
          }>()
          .catch(() => null),

        (singleBranch
          ? env.DB.prepare(
              `SELECT available_balance_minor, current_balance_minor
               FROM treasury_accounts
               WHERE business_id = ? AND branch_id = ? AND active = 1
               LIMIT 60`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT available_balance_minor, current_balance_minor
               FROM treasury_accounts
               WHERE business_id = ? AND active = 1
               LIMIT 60`
            ).bind(businessId)
        )
          .all<{ available_balance_minor: number; current_balance_minor: number }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT business_date,
                      SUM(qty_sold) AS qty_sold,
                      SUM(revenue_minor) AS revenue_minor,
                      SUM(cogs_minor) AS cogs_minor,
                      SUM(tx_count) AS tx_count
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND branch_id = ? AND business_date >= ? AND business_date <= ?
               GROUP BY business_date
               ORDER BY business_date ASC LIMIT 120`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT business_date,
                      SUM(qty_sold) AS qty_sold,
                      SUM(revenue_minor) AS revenue_minor,
                      SUM(cogs_minor) AS cogs_minor,
                      SUM(tx_count) AS tx_count
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND business_date >= ? AND business_date <= ?
               GROUP BY business_date
               ORDER BY business_date ASC LIMIT 120`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<{
            business_date: string;
            qty_sold: number;
            revenue_minor: number;
            cogs_minor: number;
            tx_count: number;
          }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT business_date,
                      (cash_in_minor + mpesa_in_minor + card_in_minor + bank_in_minor + wallet_in_minor) AS cash_in_minor,
                      credit_issued_minor,
                      (cash_out_minor + mpesa_out_minor + bank_out_minor) AS outflow_minor,
                      tx_count
               FROM daily_cash_summary
               WHERE business_id = ? AND branch_id = ? AND business_date >= ? AND business_date <= ?
               ORDER BY business_date ASC LIMIT 120`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT business_date,
                      (cash_in_minor + mpesa_in_minor + card_in_minor + bank_in_minor + wallet_in_minor) AS cash_in_minor,
                      credit_issued_minor,
                      (cash_out_minor + mpesa_out_minor + bank_out_minor) AS outflow_minor,
                      tx_count
               FROM daily_cash_summary
               WHERE business_id = ? AND business_date >= ? AND business_date <= ?
               ORDER BY business_date ASC LIMIT 120`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<{
            business_date: string;
            cash_in_minor: number;
            credit_issued_minor: number;
            outflow_minor: number;
            tx_count: number;
          }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT sku_id, qty_on_hand, unit_cost_minor, stock_value_minor,
                      mean_daily_demand, mean_lead_time_days, lead_time_stddev_days,
                      safety_stock, reorder_point, shrinkage_rate_bps, supplier_id
               FROM inventory_science_snapshots
               WHERE business_id = ? AND branch_id = ?
               ORDER BY stock_value_minor DESC LIMIT 200`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT sku_id, qty_on_hand, unit_cost_minor, stock_value_minor,
                      mean_daily_demand, mean_lead_time_days, lead_time_stddev_days,
                      safety_stock, reorder_point, shrinkage_rate_bps, supplier_id
               FROM inventory_science_snapshots
               WHERE business_id = ?
               ORDER BY stock_value_minor DESC LIMIT 200`
            ).bind(businessId)
        )
          .all<{
            sku_id: string;
            qty_on_hand: number;
            unit_cost_minor: number;
            stock_value_minor: number;
            mean_daily_demand: number;
            mean_lead_time_days: number;
            lead_time_stddev_days: number;
            safety_stock: number;
            reorder_point: number;
            shrinkage_rate_bps: number | null;
            supplier_id: string | null;
          }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT COUNT(DISTINCT e.id) AS headcount,
                      COALESCE(SUM(
                        COALESCE(c.basic_salary_minor, 0) +
                        COALESCE(c.housing_allowance_minor, 0) +
                        COALESCE(c.transport_allowance_minor, 0) +
                        COALESCE(c.other_taxable_allowance_minor, 0) +
                        COALESCE(c.non_taxable_allowance_minor, 0)
                      ), 0) AS monthly_payroll_minor
               FROM hr_employees e
               LEFT JOIN hr_contracts c
                 ON c.business_id = e.business_id AND c.employee_id = e.id AND c.status = 'ACTIVE'
               WHERE e.business_id = ? AND e.branch_id = ? AND e.status = 'ACTIVE'`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT COUNT(DISTINCT e.id) AS headcount,
                      COALESCE(SUM(
                        COALESCE(c.basic_salary_minor, 0) +
                        COALESCE(c.housing_allowance_minor, 0) +
                        COALESCE(c.transport_allowance_minor, 0) +
                        COALESCE(c.other_taxable_allowance_minor, 0) +
                        COALESCE(c.non_taxable_allowance_minor, 0)
                      ), 0) AS monthly_payroll_minor
               FROM hr_employees e
               LEFT JOIN hr_contracts c
                 ON c.business_id = e.business_id AND c.employee_id = e.id AND c.status = 'ACTIVE'
               WHERE e.business_id = ? AND e.status = 'ACTIVE'`
            ).bind(businessId)
        )
          .first<{ headcount: number; monthly_payroll_minor: number }>()
          .catch(() => null),

        (singleBranch
          ? env.DB.prepare(
              `SELECT COUNT(*) AS asset_count,
                      COALESCE(SUM(CASE WHEN carrying_amount_minor > 0 THEN carrying_amount_minor ELSE MAX(0, CAST(ROUND((cost_kes - accumulated_dep_kes) * 100) AS INTEGER)) END), 0) AS total_nbv_minor,
                      COALESCE(SUM(CASE WHEN useful_life_months > 0 THEN ROUND((CASE WHEN cost_minor > 0 THEN cost_minor ELSE CAST(ROUND(cost_kes * 100) AS INTEGER) END) * 1.0 / useful_life_months) ELSE 0 END), 0) AS monthly_dep_minor
               FROM fixed_assets
               WHERE business_id = ? AND branch_id = ? AND status = 'ACTIVE'`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT COUNT(*) AS asset_count,
                      COALESCE(SUM(CASE WHEN carrying_amount_minor > 0 THEN carrying_amount_minor ELSE MAX(0, CAST(ROUND((cost_kes - accumulated_dep_kes) * 100) AS INTEGER)) END), 0) AS total_nbv_minor,
                      COALESCE(SUM(CASE WHEN useful_life_months > 0 THEN ROUND((CASE WHEN cost_minor > 0 THEN cost_minor ELSE CAST(ROUND(cost_kes * 100) AS INTEGER) END) * 1.0 / useful_life_months) ELSE 0 END), 0) AS monthly_dep_minor
               FROM fixed_assets
               WHERE business_id = ? AND status = 'ACTIVE'`
            ).bind(businessId)
        )
          .first<{ asset_count: number; total_nbv_minor: number; monthly_dep_minor: number }>()
          .catch(() => null),

        (singleBranch
          ? env.DB.prepare(
              `SELECT COUNT(*) AS veh_count FROM fleet_vehicles
               WHERE business_id = ? AND branch_id = ? AND status = 'ACTIVE'`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT COUNT(*) AS veh_count FROM fleet_vehicles
               WHERE business_id = ? AND status = 'ACTIVE'`
            ).bind(businessId)
        )
          .first<{ veh_count: number }>()
          .catch(() => null),

        (singleBranch
          ? env.DB.prepare(
              `SELECT COUNT(*) AS cust_count, COALESCE(AVG(payment_terms_days), 14) AS avg_terms
               FROM ar_customers WHERE business_id = ? AND branch_id = ? AND status = 'ACTIVE'`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT COUNT(*) AS cust_count, COALESCE(AVG(payment_terms_days), 14) AS avg_terms
               FROM ar_customers WHERE business_id = ? AND status = 'ACTIVE'`
            ).bind(businessId)
        )
          .first<{ cust_count: number; avg_terms: number }>()
          .catch(() => null),

        (singleBranch
          ? env.DB.prepare(
              `SELECT COALESCE(SUM(balance_minor), 0) AS ar_balance_minor
               FROM ar_invoices
               WHERE business_id = ? AND branch_id = ? AND status IN ('OPEN', 'PARTIAL', 'OVERDUE')`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT COALESCE(SUM(balance_minor), 0) AS ar_balance_minor
               FROM ar_invoices
               WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL', 'OVERDUE')`
            ).bind(businessId)
        )
          .first<{ ar_balance_minor: number }>()
          .catch(() => null),

        env.DB.prepare(
          `SELECT COUNT(*) AS sup_count, COALESCE(AVG(payment_terms_days), 21) AS avg_terms
           FROM ap_suppliers WHERE business_id = ? AND status = 'ACTIVE'`
        )
          .bind(businessId)
          .first<{ sup_count: number; avg_terms: number }>()
          .catch(() => null),

        (singleBranch
          ? env.DB.prepare(
              `SELECT COALESCE(SUM(balance_minor), 0) AS ap_balance_minor
               FROM ap_bills
               WHERE business_id = ? AND branch_id = ? AND status IN ('OPEN', 'PARTIAL', 'OVERDUE')`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT COALESCE(SUM(balance_minor), 0) AS ap_balance_minor
               FROM ap_bills
               WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL', 'OVERDUE')`
            ).bind(businessId)
        )
          .first<{ ap_balance_minor: number }>()
          .catch(() => null),

        env.DB.prepare(
          `SELECT c.account_code, c.subtype,
                  COALESCE(SUM(
                    CASE
                      WHEN COALESCE(ab.net_balance_minor, 0) != 0
                      THEN ABS(ab.net_balance_minor)
                      ELSE ABS(CAST(ROUND(COALESCE(ab.net_balance, 0) * 100) AS INTEGER))
                    END
                  ), 0) AS bal_minor
           FROM coa_accounts c
           LEFT JOIN account_balances ab ON ab.business_id = c.business_id AND ab.account_code = c.account_code
           WHERE c.business_id = ? AND c.account_type = 'EXPENSE' AND c.active = 1
           GROUP BY c.account_code, c.subtype
           LIMIT 50`
        )
          .bind(businessId)
          .all<{ account_code: string; subtype: string | null; bal_minor: number }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, business_id, branch_id, name, scenario_preset, notes,
                      seed, run_count, horizon_days, levers_json, twin_snapshot_json,
                      baseline_summary_json, scenario_summary_json, delta_summary_json,
                      created_by, created_at, updated_at
               FROM simulation_scenarios
               WHERE business_id = ? AND branch_id = ?
               ORDER BY updated_at DESC LIMIT 30`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, business_id, branch_id, name, scenario_preset, notes,
                      seed, run_count, horizon_days, levers_json, twin_snapshot_json,
                      baseline_summary_json, scenario_summary_json, delta_summary_json,
                      created_by, created_at, updated_at
               FROM simulation_scenarios
               WHERE business_id = ?
               ORDER BY updated_at DESC LIMIT 40`
            ).bind(businessId)
        )
          .all<{
            id: string;
            business_id: string;
            branch_id: string;
            name: string;
            scenario_preset: WhatIfPresetId;
            notes: string | null;
            seed: number;
            run_count: number;
            horizon_days: number;
            levers_json: string;
            twin_snapshot_json: string;
            baseline_summary_json: string;
            scenario_summary_json: string;
            delta_summary_json: string;
            created_by: string;
            created_at: string;
            updated_at: string;
          }>()
          .catch(() => ({ results: [] })),
      ]);

      const rawBranches = branchesRes.results || [];
      const branchesList =
        rawBranches.length > 0
          ? rawBranches.map((b) => ({
              id: b.id,
              code: b.code,
              name: b.name,
              is_default: Boolean(b.is_default),
            }))
          : [{ id: 'main', code: 'MAIN', name: 'Main Branch', is_default: true }];

      // Assemble default fallback twin first, then hydrate with observed bounded ERP aggregates
      const liveTwin = createFallbackDigitalTwin({
        business_id: businessId,
        branch_id: branchScope,
        name: bizRow?.name ? `${bizRow.name} Digital Twin` : 'Business Digital Twin',
        as_of_date: asOfDate,
        currency: entityRow?.presentation_currency || 'KES',
        policy,
      });
      liveTwin.horizon_days = horizonDays;

      const treasuryRows = treasuryRes.results || [];
      if (treasuryRows.length > 0) {
        liveTwin.opening_cash_minor = treasuryRows.reduce(
          (acc, row) =>
            acc + Math.round(Number(row.available_balance_minor ?? row.current_balance_minor ?? 0)),
          0
        );
      }

      const salesDays = dailySalesRes.results || [];
      const cashDays = dailyCashRes.results || [];
      if (salesDays.length > 0) {
        const dayCount = salesDays.length;
        const totUnits = salesDays.reduce((s, r) => s + Math.max(0, Number(r.qty_sold || 0)), 0);
        const totRev = salesDays.reduce((s, r) => s + Math.max(0, Number(r.revenue_minor || 0)), 0);
        const totCogs = salesDays.reduce((s, r) => s + Math.max(0, Number(r.cogs_minor || 0)), 0);
        const totTx = salesDays.reduce((s, r) => s + Math.max(0, Number(r.tx_count || 0)), 0);

        const meanDailyRev = totRev / dayCount;
        const revVar =
          dayCount > 1
            ? salesDays.reduce((s, r) => {
                const d = Number(r.revenue_minor || 0) - meanDailyRev;
                return s + d * d;
              }, 0) /
              (dayCount - 1)
            : 0;
        const revStd = Math.sqrt(Math.max(0, revVar));

        if (totUnits > 0) {
          liveTwin.inventory.daily_demand_units_mean = Math.max(
            0.5,
            Math.round((totUnits / dayCount) * 100) / 100
          );
          if (totRev > 0) {
            liveTwin.inventory.avg_unit_price_minor = Math.max(100, Math.round(totRev / totUnits));
          }
          if (totCogs > 0) {
            liveTwin.inventory.avg_unit_cost_minor = Math.max(50, Math.round(totCogs / totUnits));
          }
          liveTwin.inventory.avg_gross_margin_bps =
            liveTwin.inventory.avg_unit_price_minor > 0
              ? Math.round(
                  ((liveTwin.inventory.avg_unit_price_minor -
                    liveTwin.inventory.avg_unit_cost_minor) *
                    10000) /
                    liveTwin.inventory.avg_unit_price_minor
                )
              : 3000;
        }
        if (meanDailyRev > 0 && revStd > 0) {
          liveTwin.inventory.daily_demand_cv_bps = Math.max(
            400,
            Math.min(7500, Math.round((revStd / meanDailyRev) * 10000))
          );
        }
        if (totTx > 0) {
          liveTwin.customers.daily_transactions_mean = Math.max(
            0.5,
            Math.round((totTx / dayCount) * 100) / 100
          );
          if (totRev > 0) {
            liveTwin.customers.avg_basket_minor = Math.max(100, Math.round(totRev / totTx));
          }
        }
        liveTwin.source_metrics = {
          observed_history_days: dayCount,
          historical_daily_rev_mean_minor: Math.round(meanDailyRev),
          historical_daily_rev_stddev_minor: Math.round(revStd),
          historical_daily_opex_minor:
            cashDays.length > 0
              ? Math.round(
                  cashDays.reduce((s, c) => s + Math.max(0, Number(c.outflow_minor || 0)), 0) /
                    cashDays.length
                )
              : Math.round(liveTwin.branches.fixed_opex_monthly_minor / 30),
        };
      }

      if (cashDays.length > 0) {
        const cashInTotal = cashDays.reduce((s, r) => s + Math.max(0, Number(r.cash_in_minor || 0)), 0);
        const creditTotal = cashDays.reduce((s, r) => s + Math.max(0, Number(r.credit_issued_minor || 0)), 0);
        const denom = cashInTotal + creditTotal;
        if (denom > 0) {
          liveTwin.customers.credit_sales_share_bps = Math.min(
            9500,
            Math.round((creditTotal * 10000) / denom)
          );
        }
      }

      const invRows = invSnapRes.results || [];
      if (invRows.length > 0) {
        const skuCount = invRows.length;
        const sumOnHand = invRows.reduce((s, r) => s + Math.max(0, Number(r.qty_on_hand || 0)), 0);
        const sumValue = invRows.reduce((s, r) => s + Math.max(0, Number(r.stock_value_minor || 0)), 0);
        const sumRop = invRows.reduce((s, r) => s + Math.max(0, Number(r.reorder_point || 0)), 0);
        const sumSafety = invRows.reduce((s, r) => s + Math.max(0, Number(r.safety_stock || 0)), 0);
        const leadRows = invRows.filter((r) => Number(r.mean_lead_time_days || 0) > 0);
        const avgLead =
          leadRows.length > 0
            ? leadRows.reduce((s, r) => s + Number(r.mean_lead_time_days || 0), 0) / leadRows.length
            : liveTwin.suppliers.mean_lead_time_days;
        const avgLeadStd =
          leadRows.length > 0
            ? leadRows.reduce((s, r) => s + Math.max(0.5, Number(r.lead_time_stddev_days || 1.5)), 0) /
              leadRows.length
            : liveTwin.suppliers.lead_time_stddev_days;
        const shrinkRows = invRows.filter((r) => r.shrinkage_rate_bps !== null);
        const avgShrink =
          shrinkRows.length > 0
            ? Math.round(
                shrinkRows.reduce((s, r) => s + Math.max(0, Number(r.shrinkage_rate_bps || 0)), 0) /
                  shrinkRows.length
              )
            : liveTwin.inventory.shrinkage_bps;

        liveTwin.inventory.sku_count = skuCount;
        liveTwin.inventory.stock_on_hand_units = Math.round(sumOnHand);
        liveTwin.inventory.stock_value_minor = Math.round(sumValue);
        liveTwin.inventory.reorder_point_units = Math.max(10, Math.round(sumRop));
        liveTwin.inventory.safety_stock_units = Math.max(5, Math.round(sumSafety));
        liveTwin.inventory.shrinkage_bps = Math.min(2000, avgShrink);
        liveTwin.suppliers.mean_lead_time_days = Math.max(1, Math.round(avgLead * 10) / 10);
        liveTwin.suppliers.lead_time_stddev_days = Math.max(0.5, Math.round(avgLeadStd * 10) / 10);
        liveTwin.capacity.max_storage_units = Math.max(
          Math.round(sumOnHand * 1.6),
          liveTwin.inventory.reorder_point_units * 3
        );
      }

      if (hrStatsRow && Number(hrStatsRow.headcount || 0) > 0) {
        liveTwin.staff.headcount = Math.max(1, Math.round(Number(hrStatsRow.headcount)));
        if (Number(hrStatsRow.monthly_payroll_minor || 0) > 0) {
          liveTwin.staff.monthly_payroll_minor = Math.round(Number(hrStatsRow.monthly_payroll_minor));
        }
      }

      if (faStatsRow && Number(faStatsRow.asset_count || 0) > 0) {
        liveTwin.equipment.asset_count = Math.round(Number(faStatsRow.asset_count));
        liveTwin.equipment.total_nbv_minor = Math.round(Number(faStatsRow.total_nbv_minor || 0));
        liveTwin.equipment.monthly_depreciation_minor = Math.round(
          Number(faStatsRow.monthly_dep_minor || 0)
        );
      }
      if (fleetCountRow && Number(fleetCountRow.veh_count || 0) > 0) {
        liveTwin.equipment.vehicles_count = Math.round(Number(fleetCountRow.veh_count));
        liveTwin.capacity.max_delivery_trips_per_day = Math.max(
          liveTwin.equipment.vehicles_count * 6,
          liveTwin.capacity.max_delivery_trips_per_day
        );
      }

      if (arCustCountRow && Number(arCustCountRow.cust_count || 0) > 0) {
        liveTwin.customers.active_customer_count = Math.round(Number(arCustCountRow.cust_count));
        liveTwin.customers.ar_dso_days = Math.max(
          1,
          Math.min(90, Math.round(Number(arCustCountRow.avg_terms || 14)))
        );
      }
      if (arBalRow && Number(arBalRow.ar_balance_minor || 0) > 0) {
        liveTwin.customers.ar_balance_minor = Math.round(Number(arBalRow.ar_balance_minor));
      }

      if (apSupCountRow && Number(apSupCountRow.sup_count || 0) > 0) {
        liveTwin.suppliers.supplier_count = Math.max(1, Math.round(Number(apSupCountRow.sup_count)));
        liveTwin.suppliers.supplier_payment_terms_days = Math.max(
          0,
          Math.min(120, Math.round(Number(apSupCountRow.avg_terms || 21)))
        );
      }
      if (apBalRow && Number(apBalRow.ap_balance_minor || 0) > 0) {
        liveTwin.suppliers.ap_balance_minor = Math.round(Number(apBalRow.ap_balance_minor));
      }

      const opexRows = opexAccountsRes.results || [];
      if (opexRows.length > 0) {
        const rentSum = opexRows
          .filter((r) => String(r.subtype || '').includes('rent') || r.account_code === '5220')
          .reduce((s, r) => s + Math.max(0, Number(r.bal_minor || 0)), 0);
        if (rentSum > 0) {
          liveTwin.branches.monthly_rent_utilities_minor = Math.round(rentSum);
        }
      }

      const branchStaffEach = Math.max(
        1,
        Math.round(liveTwin.staff.headcount / Math.max(1, branchesList.length))
      );
      const branchNodes: DigitalTwinBranchNode[] = (singleBranch
        ? branchesList.filter((b) => b.id === singleBranch)
        : branchesList
      ).map((b) => ({
        branch_id: b.id,
        name: b.name,
        daily_revenue_minor: Math.round(
          (liveTwin.inventory.daily_demand_units_mean * liveTwin.inventory.avg_unit_price_minor) /
            Math.max(1, singleBranch ? 1 : branchesList.length)
        ),
        fixed_opex_monthly_minor: Math.round(
          (liveTwin.branches.monthly_rent_utilities_minor +
            liveTwin.branches.fixed_opex_monthly_minor) /
            Math.max(1, singleBranch ? 1 : branchesList.length)
        ),
        staff_count: branchStaffEach,
      }));
      liveTwin.branches.branch_count = Math.max(1, branchNodes.length);
      liveTwin.branches.active_branches = branchNodes;

      // Recompute initial capacity utilization
      const staffOrders = Math.max(
        1,
        liveTwin.staff.headcount * liveTwin.staff.productivity_orders_per_staff_day
      );
      liveTwin.capacity.max_daily_orders = Math.max(
        staffOrders,
        Math.round(liveTwin.customers.daily_transactions_mean * 1.45)
      );
      liveTwin.capacity.utilization_bps = Math.min(
        12000,
        Math.round(
          (liveTwin.customers.daily_transactions_mean * 10000) /
            Math.max(1, liveTwin.capacity.max_daily_orders)
        )
      );

      let finalTwin = liveTwin;
      let hasSavedTwin = false;
      if (!resetToLive && savedTwinRow?.twin_json) {
        try {
          const parsedTwin = JSON.parse(savedTwinRow.twin_json) as BusinessDigitalTwin;
          if (parsedTwin && parsedTwin.inventory && parsedTwin.staff && parsedTwin.capacity) {
            finalTwin = sanitizeDigitalTwin(
              {
                ...parsedTwin,
                horizon_days: Number(url.searchParams.get('horizon_days') || parsedTwin.horizon_days || horizonDays),
              },
              businessId,
              branchScope
            );
            hasSavedTwin = true;
          }
        } catch {
          hasSavedTwin = false;
        }
      }

      const scenarios: SavedSimulationScenarioRecord[] = (scenariosRes.results || []).map((row) => ({
        id: row.id,
        business_id: row.business_id,
        branch_id: row.branch_id,
        name: row.name,
        scenario_preset: row.scenario_preset,
        notes: row.notes,
        seed: row.seed,
        run_count: row.run_count,
        horizon_days: row.horizon_days,
        levers: JSON.parse(row.levers_json || '{}') as WhatIfScenarioLevers,
        twin_snapshot: JSON.parse(row.twin_snapshot_json || '{}') as BusinessDigitalTwin,
        baseline_summary: JSON.parse(row.baseline_summary_json || '{}') as MonteCarloSimulationSummary,
        scenario_summary: JSON.parse(row.scenario_summary_json || '{}') as MonteCarloSimulationSummary,
        delta_summary: JSON.parse(row.delta_summary_json || '{}') as WhatIfScenarioDeltas,
        created_by: row.created_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
      }));

      const payload: SimulationLabDatasetResponse = {
        twin: finalTwin,
        has_saved_twin: hasSavedTwin,
        rules,
        policy,
        branches: branchesList,
        scenarios,
      };

      return jsonResponse(payload);
    });

    // 3. Save configurable Business Digital Twin
    router.post('/api/v2/simulation-lab/twin', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureSimulationLabSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const rawTwin = body.twin as BusinessDigitalTwin | undefined;
      if (!rawTwin || typeof rawTwin !== 'object' || !rawTwin.inventory || !rawTwin.staff) {
        throw new GuardError(
          400,
          'INVALID_DIGITAL_TWIN',
          'Valid BusinessDigitalTwin payload is required.'
        );
      }

      const branchScope = resolveScopeBranch(ctx, body.branch_id ?? rawTwin.branch_id);
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const sanitized = sanitizeDigitalTwin(rawTwin, businessId, branchScope);
      const idempotencyKey = await scopeSimulationIdempotencyKey(
        rawIdempotencyKey, businessId, branchScope, 'twin:save'
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const twinId = `twin_${businessId}_${branchScope}`;

      const responsePayload = {
        twin: sanitized,
        updated_at: nowIso,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO business_digital_twins (
            id, business_id, branch_id, name, as_of_date, twin_json,
            idempotency_key, updated_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id) DO UPDATE SET
            name = excluded.name,
            as_of_date = excluded.as_of_date,
            twin_json = excluded.twin_json,
            idempotency_key = excluded.idempotency_key,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          twinId,
          businessId,
          branchScope,
          sanitized.name,
          sanitized.as_of_date,
          JSON.stringify(sanitized),
          idempotencyKey,
          actor,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'business_digital_twins',
          twinId,
          responsePayload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchScope === '__consolidated__' ? 'main' : branchScope,
        eventType: 'DIGITAL_TWIN_SAVED',
        entityType: 'business_digital_twin',
        entityId: twinId,
        actorUid: actor,
        actorRole: ctx.role,
        payload: {
          opening_cash_minor: sanitized.opening_cash_minor,
          branch_count: sanitized.branches.branch_count,
          headcount: sanitized.staff.headcount,
        },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });

    // 4. List, save, and delete What-If Scenarios
    router.get('/api/v2/simulation-lab/scenarios', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const resolvedScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      const branchScope = resolvedScope === '__consolidated__' ? null : resolvedScope;
      requirePermission(ctx, 'reports.view', branchScope && branchScope !== '__consolidated__' ? branchScope : undefined);
      await ensureSimulationLabSchema(env.DB, env);

      const res = await (branchScope
        ? env.DB.prepare(
            `SELECT id, business_id, branch_id, name, scenario_preset, notes,
                    seed, run_count, horizon_days, levers_json, twin_snapshot_json,
                    baseline_summary_json, scenario_summary_json, delta_summary_json,
                    created_by, created_at, updated_at
             FROM simulation_scenarios
             WHERE business_id = ? AND branch_id = ?
             ORDER BY updated_at DESC LIMIT 30`
          ).bind(businessId, branchScope)
        : env.DB.prepare(
            `SELECT id, business_id, branch_id, name, scenario_preset, notes,
                    seed, run_count, horizon_days, levers_json, twin_snapshot_json,
                    baseline_summary_json, scenario_summary_json, delta_summary_json,
                    created_by, created_at, updated_at
             FROM simulation_scenarios
             WHERE business_id = ?
             ORDER BY updated_at DESC LIMIT 40`
          ).bind(businessId)
      )
        .all<{
          id: string;
          business_id: string;
          branch_id: string;
          name: string;
          scenario_preset: WhatIfPresetId;
          notes: string | null;
          seed: number;
          run_count: number;
          horizon_days: number;
          levers_json: string;
          twin_snapshot_json: string;
          baseline_summary_json: string;
          scenario_summary_json: string;
          delta_summary_json: string;
          created_by: string;
          created_at: string;
          updated_at: string;
        }>()
        .catch(() => ({ results: [] }));

      const scenarios: SavedSimulationScenarioRecord[] = (res.results || []).map((row) => ({
        id: row.id,
        business_id: row.business_id,
        branch_id: row.branch_id,
        name: row.name,
        scenario_preset: row.scenario_preset,
        notes: row.notes,
        seed: row.seed,
        run_count: row.run_count,
        horizon_days: row.horizon_days,
        levers: JSON.parse(row.levers_json || '{}') as WhatIfScenarioLevers,
        twin_snapshot: JSON.parse(row.twin_snapshot_json || '{}') as BusinessDigitalTwin,
        baseline_summary: JSON.parse(row.baseline_summary_json || '{}') as MonteCarloSimulationSummary,
        scenario_summary: JSON.parse(row.scenario_summary_json || '{}') as MonteCarloSimulationSummary,
        delta_summary: JSON.parse(row.delta_summary_json || '{}') as WhatIfScenarioDeltas,
        created_by: row.created_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
      }));

      return jsonResponse({ scenarios });
    });

    router.post('/api/v2/simulation-lab/scenarios', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureSimulationLabSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const name = cleanText(body.name, 120);
      if (!name) {
        throw new GuardError(400, 'MISSING_SCENARIO_NAME', 'Scenario name is required.');
      }

      const rawPreset = String(body.scenario_preset || 'custom').trim() as WhatIfPresetId;
      const scenarioPreset: WhatIfPresetId = ALLOWED_PRESETS.has(rawPreset)
        ? rawPreset
        : 'custom';
      const branchScope = resolveScopeBranch(ctx, body.branch_id);
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const seed = Math.trunc(Number(body.seed ?? 20260401)) || 20260401;
      const runCount = Math.max(50, Math.min(20000, Math.round(Number(body.run_count || 5000))));
      const horizonDays = Math.max(7, Math.min(365, Math.round(Number(body.horizon_days || 90))));

      const levers = body.levers as WhatIfScenarioLevers | undefined;
      const twinSnapshot = body.twin_snapshot as BusinessDigitalTwin | undefined;
      const baselineSummary = body.baseline_summary as MonteCarloSimulationSummary | undefined;
      const scenarioSummary = body.scenario_summary as MonteCarloSimulationSummary | undefined;
      const deltaSummary = body.delta_summary as WhatIfScenarioDeltas | undefined;

      if (
        !levers ||
        !twinSnapshot ||
        !baselineSummary?.profit_distribution ||
        !scenarioSummary?.profit_distribution ||
        !deltaSummary
      ) {
        throw new GuardError(
          400,
          'INVALID_SIMULATION_SCENARIO',
          'Levers, digital twin snapshot, and computed baseline/scenario distributions are required.'
        );
      }
      if (twinSnapshot.business_id !== businessId || twinSnapshot.branch_id !== branchScope) {
        throw new GuardError(
          403,
          'FORBIDDEN',
          'Simulation twin snapshots must belong to the selected business and branch scope.'
        );
      }
      const idempotencyKey = await scopeSimulationIdempotencyKey(
        rawIdempotencyKey, businessId, branchScope, 'scenarios:create'
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const scenarioId = nextId('simscen');
      const sanitizedTwin = sanitizeDigitalTwin(twinSnapshot, businessId, branchScope);

      const record: SavedSimulationScenarioRecord = {
        id: scenarioId,
        business_id: businessId,
        branch_id: branchScope,
        name,
        scenario_preset: scenarioPreset,
        notes: cleanText(body.notes, 280),
        seed,
        run_count: runCount,
        horizon_days: horizonDays,
        levers,
        twin_snapshot: sanitizedTwin,
        baseline_summary: baselineSummary,
        scenario_summary: scenarioSummary,
        delta_summary: deltaSummary,
        created_by: actor,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const responsePayload = { scenario: record };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO simulation_scenarios (
            id, business_id, branch_id, name, scenario_preset, notes,
            seed, run_count, horizon_days, levers_json, twin_snapshot_json,
            baseline_summary_json, scenario_summary_json, delta_summary_json,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          scenarioId,
          businessId,
          branchScope,
          record.name,
          record.scenario_preset,
          record.notes,
          record.seed,
          record.run_count,
          record.horizon_days,
          JSON.stringify(record.levers),
          JSON.stringify(record.twin_snapshot),
          JSON.stringify(record.baseline_summary),
          JSON.stringify(record.scenario_summary),
          JSON.stringify(record.delta_summary),
          idempotencyKey,
          actor,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'simulation_scenarios',
          scenarioId,
          responsePayload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchScope === '__consolidated__' ? 'main' : branchScope,
        eventType: 'SIMULATION_SCENARIO_SAVED',
        entityType: 'simulation_scenario',
        entityId: scenarioId,
        actorUid: actor,
        actorRole: ctx.role,
        payload: {
          name: record.name,
          scenario_preset: record.scenario_preset,
          run_count: record.run_count,
        },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 201);
    });

    router.delete('/api/v2/simulation-lab/scenarios/:id', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      await ensureSimulationLabSchema(env.DB, env);

      const businessId = ctx.business_id;
      const scenarioId = cleanText(params.id, 96);
      if (!scenarioId) {
        throw new GuardError(400, 'INVALID_SCENARIO_ID', 'Scenario id is required.');
      }

      const existing = await env.DB.prepare(
        `SELECT id, branch_id, name FROM simulation_scenarios WHERE id = ? AND business_id = ? LIMIT 1`
      )
        .bind(scenarioId, businessId)
        .first<{ id: string; branch_id: string; name: string }>()
        .catch(() => null);

      if (!existing) {
        throw new GuardError(404, 'NOT_FOUND', 'Simulation scenario not found.');
      }
      const branchScope = resolveScopeBranch(ctx, existing.branch_id);
      requirePermission(
        ctx,
        'reports.view',
        branchScope === '__consolidated__' ? undefined : branchScope
      );

      const rawIdemKey = extractIdempotencyKey(request, {});
      const idemKey = rawIdemKey
        ? await scopeSimulationIdempotencyKey(rawIdemKey, businessId, branchScope, 'scenarios:delete', scenarioId)
        : null;
      if (idemKey) {
        const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
        if (replay) return jsonResponse(replay, 200);
      }

      const nowIso = new Date().toISOString();
      const responsePayload = { ok: true, deleted_id: scenarioId };
      const stmts: D1Statement[] = [
        env.DB.prepare(
          `DELETE FROM simulation_scenarios WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(scenarioId, businessId, existing.branch_id),
      ];
      if (idemKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idemKey,
            'simulation_scenarios',
            scenarioId,
            responsePayload,
            nowIso
          )
        );
      }
      await runBatches(env.DB, stmts);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: existing.branch_id === '__consolidated__' ? 'main' : existing.branch_id,
        eventType: 'SIMULATION_SCENARIO_DELETED',
        entityType: 'simulation_scenario',
        entityId: scenarioId,
        actorUid: effectiveActorUid(ctx),
        actorRole: ctx.role,
        payload: { name: existing.name },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });
  },
};
