import {
  buildEclAllowanceAdjustmentJournal,
  resolveRiskPolicyBundle,
} from '../../../src/shared/risk/engine.ts';
import {
  RISK_ESTIMATE_DISCLAIMER,
  type RiskApBillInput,
  type RiskArCustomerInput,
  type RiskArInvoiceInput,
  type RiskBranchInput,
  type RiskCashSnapshotPriorInput,
  type RiskDailyCashRow,
  type RiskDailySalesRow,
  type RiskDatasetPayload,
  type RiskEngineResult,
  type RiskFxRateInput,
  type RiskGlAccountBalanceInput,
  type RiskInventorySnapshotInput,
  type RiskLeaseInput,
  type RiskPurchaseOrderInput,
  type RiskRuleKey,
  type RiskRuleRecord,
  type RiskRuleUnit,
  type RiskSnapshotRecord,
  type RiskStressScenarioRecord,
  type RiskStressShocks,
  type RiskTreasuryAccountInput,
  type StressScenarioComparison,
} from '../../../src/shared/risk/types.ts';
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
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { RuntimeEnvironmentInput } from '../../../src/shared/runtimeEnv.ts';
import { ensureModuleSchemaReady } from '../_shared/schemaReadiness.ts';
import type { WorkerModule } from '../registry.ts';

const RULE_UNIT_MAP: Record<RiskRuleKey, RiskRuleUnit> = {
  PD_PRIOR_CURRENT_BPS: 'bps',
  PD_PRIOR_0_30_BPS: 'bps',
  PD_PRIOR_31_60_BPS: 'bps',
  PD_PRIOR_61_90_BPS: 'bps',
  PD_PRIOR_90_PLUS_BPS: 'bps',
  LGD_PRIOR_CURRENT_BPS: 'bps',
  LGD_PRIOR_0_30_BPS: 'bps',
  LGD_PRIOR_31_60_BPS: 'bps',
  LGD_PRIOR_61_90_BPS: 'bps',
  LGD_PRIOR_90_PLUS_BPS: 'bps',
  VAR_CONFIDENCE_BPS: 'bps',
  CVAR_CONFIDENCE_BPS: 'bps',
  SIMULATION_TRIALS: 'count',
  MIN_CURRENT_RATIO_BPS: 'bps',
  MIN_QUICK_RATIO_BPS: 'bps',
  MAX_DEBT_TO_EQUITY_BPS: 'bps',
  SUPPLIER_HHI_WARN_BPS: 'bps',
  DEFAULT_REV_SHOCK_BPS: 'bps',
  DEFAULT_COGS_SHOCK_BPS: 'bps',
  DEFAULT_PD_SHOCK_BPS: 'bps',
  DEFAULT_LGD_SHOCK_BPS: 'bps',
  DEFAULT_FX_SHOCK_BPS: 'bps',
  DEFAULT_OUTFLOW_SURGE_BPS: 'bps',
};

const DEFAULT_SEED_RISK_RULES: ReadonlyArray<{
  key: RiskRuleKey;
  valueInt: number;
  unit: RiskRuleUnit;
  note: string;
}> = [
  { key: 'PD_PRIOR_CURRENT_BPS', valueInt: 200, unit: 'bps', note: 'Management prior PD (2.00%) for CURRENT receivables.' },
  { key: 'PD_PRIOR_0_30_BPS', valueInt: 800, unit: 'bps', note: 'Management prior PD (8.00%) for 1-30 day overdue receivables.' },
  { key: 'PD_PRIOR_31_60_BPS', valueInt: 2200, unit: 'bps', note: 'Management prior PD (22.00%) for 31-60 day overdue receivables.' },
  { key: 'PD_PRIOR_61_90_BPS', valueInt: 4500, unit: 'bps', note: 'Management prior PD (45.00%) for 61-90 day overdue receivables.' },
  { key: 'PD_PRIOR_90_PLUS_BPS', valueInt: 7500, unit: 'bps', note: 'Management prior PD (75.00%) for 90+ day overdue receivables.' },
  { key: 'LGD_PRIOR_CURRENT_BPS', valueInt: 4500, unit: 'bps', note: 'Management prior LGD (45.00%) for CURRENT unsecured receivables.' },
  { key: 'LGD_PRIOR_0_30_BPS', valueInt: 5500, unit: 'bps', note: 'Management prior LGD (55.00%) for 1-30 day overdue receivables.' },
  { key: 'LGD_PRIOR_31_60_BPS', valueInt: 6500, unit: 'bps', note: 'Management prior LGD (65.00%) for 31-60 day overdue receivables.' },
  { key: 'LGD_PRIOR_61_90_BPS', valueInt: 7500, unit: 'bps', note: 'Management prior LGD (75.00%) for 61-90 day overdue receivables.' },
  { key: 'LGD_PRIOR_90_PLUS_BPS', valueInt: 8500, unit: 'bps', note: 'Management prior LGD (85.00%) for 90+ day overdue receivables.' },
  { key: 'VAR_CONFIDENCE_BPS', valueInt: 9500, unit: 'bps', note: 'Default VaR confidence level (95.00%).' },
  { key: 'CVAR_CONFIDENCE_BPS', valueInt: 9500, unit: 'bps', note: 'Default CVaR / Expected Shortfall confidence level (95.00%).' },
  { key: 'SIMULATION_TRIALS', valueInt: 1000, unit: 'count', note: 'Monte Carlo simulation trials in client Web Worker (1000).' },
  { key: 'MIN_CURRENT_RATIO_BPS', valueInt: 15000, unit: 'bps', note: 'Internal Current Ratio liquidity guardrail (1.50x).' },
  { key: 'MIN_QUICK_RATIO_BPS', valueInt: 10000, unit: 'bps', note: 'Internal Quick Ratio liquidity guardrail (1.00x).' },
  { key: 'MAX_DEBT_TO_EQUITY_BPS', valueInt: 20000, unit: 'bps', note: 'Internal Debt-to-Equity ceiling (2.00x).' },
  { key: 'SUPPLIER_HHI_WARN_BPS', valueInt: 2500, unit: 'bps', note: 'Supplier spend concentration alert threshold (HHI >= 2500 bps).' },
  { key: 'DEFAULT_REV_SHOCK_BPS', valueInt: 2000, unit: 'bps', note: 'Default stress revenue drop (-20.00%).' },
  { key: 'DEFAULT_COGS_SHOCK_BPS', valueInt: 1200, unit: 'bps', note: 'Default stress COGS inflation (+12.00%).' },
  { key: 'DEFAULT_PD_SHOCK_BPS', valueInt: 1500, unit: 'bps', note: 'Default stress AR PD uplift (+1500 bps).' },
  { key: 'DEFAULT_LGD_SHOCK_BPS', valueInt: 1000, unit: 'bps', note: 'Default stress AR LGD uplift (+1000 bps).' },
  { key: 'DEFAULT_FX_SHOCK_BPS', valueInt: 1500, unit: 'bps', note: 'Default stress FX shock (15.00%).' },
  { key: 'DEFAULT_OUTFLOW_SURGE_BPS', valueInt: 1500, unit: 'bps', note: 'Default stress outflow surge (+15.00%).' },
];

async function ensureRiskSchema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'risk',
    requiredTables: ['risk_rules', 'risk_snapshots', 'risk_stress_scenarios'],
    localBootstrap: async (targetDb) => {
      const ddl = [
    `CREATE TABLE IF NOT EXISTS risk_rules (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '*',
      rule_key TEXT NOT NULL CHECK (
        rule_key IN (
          'PD_PRIOR_CURRENT_BPS', 'PD_PRIOR_0_30_BPS', 'PD_PRIOR_31_60_BPS',
          'PD_PRIOR_61_90_BPS', 'PD_PRIOR_90_PLUS_BPS',
          'LGD_PRIOR_CURRENT_BPS', 'LGD_PRIOR_0_30_BPS', 'LGD_PRIOR_31_60_BPS',
          'LGD_PRIOR_61_90_BPS', 'LGD_PRIOR_90_PLUS_BPS',
          'VAR_CONFIDENCE_BPS', 'CVAR_CONFIDENCE_BPS', 'SIMULATION_TRIALS',
          'MIN_CURRENT_RATIO_BPS', 'MIN_QUICK_RATIO_BPS', 'MAX_DEBT_TO_EQUITY_BPS',
          'SUPPLIER_HHI_WARN_BPS',
          'DEFAULT_REV_SHOCK_BPS', 'DEFAULT_COGS_SHOCK_BPS', 'DEFAULT_PD_SHOCK_BPS',
          'DEFAULT_LGD_SHOCK_BPS', 'DEFAULT_FX_SHOCK_BPS', 'DEFAULT_OUTFLOW_SURGE_BPS'
        )
      ),
      value_int INTEGER NOT NULL CHECK (value_int >= 0),
      unit TEXT NOT NULL CHECK (unit IN ('bps', 'count')),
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
    `CREATE INDEX IF NOT EXISTS idx_risk_rules_lookup
      ON risk_rules (business_id, branch_id, rule_key, effective_from DESC)`,
    `CREATE TABLE IF NOT EXISTS risk_snapshots (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '__consolidated__',
      as_of_date TEXT NOT NULL,
      horizon_days INTEGER NOT NULL DEFAULT 90,
      total_ead_minor INTEGER NOT NULL DEFAULT 0,
      total_ecl_minor INTEGER NOT NULL DEFAULT 0,
      cash_at_risk_30d_minor INTEGER NOT NULL DEFAULT 0,
      revenue_at_risk_30d_minor INTEGER NOT NULL DEFAULT 0,
      var_30d_95_minor INTEGER NOT NULL DEFAULT 0,
      cvar_30d_95_minor INTEGER NOT NULL DEFAULT 0,
      current_ratio_bps INTEGER,
      debt_to_equity_bps INTEGER,
      supplier_hhi_bps INTEGER NOT NULL DEFAULT 0,
      inventory_at_risk_minor INTEGER NOT NULL DEFAULT 0,
      net_fx_exposure_minor INTEGER NOT NULL DEFAULT 0,
      estimate_disclaimer TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      computed_by TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, branch_id)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_risk_snapshots_lookup
      ON risk_snapshots (business_id, branch_id, as_of_date DESC, updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS risk_stress_scenarios (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '__consolidated__',
      name TEXT NOT NULL,
      notes TEXT,
      revenue_shock_bps INTEGER NOT NULL DEFAULT 0,
      cogs_shock_bps INTEGER NOT NULL DEFAULT 0,
      ar_pd_shock_bps INTEGER NOT NULL DEFAULT 0,
      ar_lgd_shock_bps INTEGER NOT NULL DEFAULT 0,
      fx_shock_bps INTEGER NOT NULL DEFAULT 0,
      outflow_surge_bps INTEGER NOT NULL DEFAULT 0,
      supplier_disruption_bps INTEGER NOT NULL DEFAULT 0,
      baseline_summary_json TEXT NOT NULL,
      stressed_summary_json TEXT NOT NULL,
      estimate_disclaimer TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, idempotency_key)
    )`,
      `CREATE INDEX IF NOT EXISTS idx_risk_scenarios_lookup
        ON risk_stress_scenarios (business_id, branch_id, updated_at DESC)`,
      ];
      for (const sql of ddl) {
        await targetDb.prepare(sql).run().catch(() => undefined);
      }
    },
  });
}

async function ensureDefaultRiskRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<RiskRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM risk_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 150`
    )
    .bind(businessId)
    .all<RiskRuleRecord>()
    .catch(() => ({ results: [] as RiskRuleRecord[] }));

  if ((existing.results || []).length > 0) {
    return existing.results;
  }

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = DEFAULT_SEED_RISK_RULES.map((seed) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO risk_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `rkr_${seed.key.toLowerCase()}_${businessId}`,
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
       FROM risk_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 150`
    )
    .bind(businessId)
    .all<RiskRuleRecord>()
    .catch(() => ({ results: [] as RiskRuleRecord[] }));

  return reloaded.results || [];
}

async function scopeRiskIdempotencyKey(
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

async function loadRiskRulesForScope(
  db: Env['DB'],
  businessId: string,
  actorUid: string,
  branchScope: string
): Promise<RiskRuleRecord[]> {
  if (branchScope === '__consolidated__') {
    return ensureDefaultRiskRulesSeeded(db, businessId, actorUid);
  }
  const res = await db.prepare(
    `SELECT id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
     FROM risk_rules
     WHERE business_id = ? AND branch_id IN ('*', ?)
     ORDER BY effective_from DESC, rule_key ASC
     LIMIT 150`
  ).bind(businessId, branchScope).all<RiskRuleRecord>();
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

export const riskModule: WorkerModule = {
  name: 'risk',
  register(router) {
    // 1. Effective-dated risk policy rules
    router.get('/api/v2/risk/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureRiskSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();

      const rules = await loadRiskRulesForScope(
        env.DB, businessId, effectiveActorUid(ctx), branchScope
      );
      const policyBranch = branchScope === '__consolidated__' ? 'main' : branchScope;
      const policy = resolveRiskPolicyBundle(rules, {
        business_id: businessId,
        branch_id: policyBranch,
        as_of_date: asOfDate,
      });

      return jsonResponse({
        rules,
        policy,
        as_of_date: asOfDate,
        branch_id: branchScope,
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
      });
    });

    router.post('/api/v2/risk/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureRiskSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const rawBranch = cleanText(body.branch_id, 48);
      const branchScope = resolveScopeBranch(ctx, rawBranch);
      const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);

      const ruleKey = String(body.rule_key || '').trim() as RiskRuleKey;
      if (!(ruleKey in RULE_UNIT_MAP)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', `Unsupported risk rule '${ruleKey}'.`);
      }

      const valueInt = Math.max(0, Math.round(Number(body.value_int ?? 0)));
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const idempotencyKey = await scopeRiskIdempotencyKey(
        rawIdempotencyKey, businessId, branchId, 'rules:upsert', `${ruleKey}:${effectiveFrom}`
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const note = cleanText(body.note, 280);
      const nowIso = new Date().toISOString();
      const ruleId = nextId('rkr');
      const actor = effectiveActorUid(ctx);

      const stmt = env.DB.prepare(
        `INSERT INTO risk_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
        ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
          value_int = excluded.value_int,
          effective_to = excluded.effective_to,
          verification_status = excluded.verification_status,
          active = 1,
          note = COALESCE(excluded.note, risk_rules.note),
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
      const allRules = await ensureDefaultRiskRulesSeeded(env.DB, businessId, actor);
      const rules = branchId === '*'
        ? allRules
        : allRules.filter((rule) => rule.branch_id === '*' || rule.branch_id === branchId);
      const policy = resolveRiskPolicyBundle(rules, {
        business_id: businessId,
        branch_id: branchId === '*' ? 'main' : branchId,
        as_of_date: effectiveFrom,
      });

      const responsePayload = {
        rules,
        policy,
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
      };

      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'risk_rules',
          `${branchId}:${ruleKey}:${effectiveFrom}`,
          responsePayload,
          nowIso
        ),
      ]);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'RISK_RULE_UPSERT',
        entityType: 'risk_rule',
        entityId: `${branchId}:${ruleKey}`,
        actorUid: actor,
        actorRole: ctx.role,
        payload: { rule_key: ruleKey, value_int: valueInt, verification_status: verificationStatus },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });

    // 2. Bounded dataset endpoint for client Web Worker (ZERO heavy maths in Worker)
    router.get('/api/v2/risk/inputs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureRiskSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const horizonDays = Math.max(
        30,
        Math.min(180, Math.round(Number(url.searchParams.get('horizon_days') || 90)))
      );
      const historyFrom = addDaysIso(asOfDate, -90);
      const singleBranch = branchScope === '__consolidated__' ? null : branchScope;
      const actor = effectiveActorUid(ctx);

      const rules = await loadRiskRulesForScope(env.DB, businessId, actor, branchScope);
      const policy = resolveRiskPolicyBundle(rules, {
        business_id: businessId,
        branch_id: singleBranch || 'main',
        as_of_date: asOfDate,
      });

      const [
        entityRow,
        branchesRes,
        arCustomersRes,
        arInvoicesRes,
        apBillsRes,
        poRes,
        glRes,
        dailyCashRes,
        dailySalesRes,
        treasuryRes,
        fxRes,
        invSnapRes,
        leasesRes,
        cfSnapRow,
      ] = await Promise.all([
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

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, name, credit_limit_minor, payment_terms_days, status
               FROM ar_customers
               WHERE business_id = ? AND branch_id = ?
               ORDER BY updated_at DESC LIMIT 250`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, name, credit_limit_minor, payment_terms_days, status
               FROM ar_customers
               WHERE business_id = ?
               ORDER BY updated_at DESC LIMIT 250`
            ).bind(businessId)
        )
          .all<RiskArCustomerInput>()
          .catch(() => ({ results: [] as RiskArCustomerInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, customer_id, invoice_no, invoice_date, due_date,
                      currency, fx_rate, total_minor, paid_minor, credited_minor,
                      written_off_minor, balance_minor, status
               FROM ar_invoices
               WHERE business_id = ? AND branch_id = ? AND status != 'VOID'
               ORDER BY invoice_date DESC LIMIT 250`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, customer_id, invoice_no, invoice_date, due_date,
                      currency, fx_rate, total_minor, paid_minor, credited_minor,
                      written_off_minor, balance_minor, status
               FROM ar_invoices
               WHERE business_id = ? AND status != 'VOID'
               ORDER BY invoice_date DESC LIMIT 250`
            ).bind(businessId)
        )
          .all<RiskArInvoiceInput>()
          .catch(() => ({ results: [] as RiskArInvoiceInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT b.id, b.branch_id, b.supplier_id, s.name AS supplier_name,
                      b.bill_date, b.due_date, b.currency, b.fx_rate,
                      b.total_minor, b.balance_minor, b.status
               FROM ap_bills b
               LEFT JOIN ap_suppliers s ON s.business_id = b.business_id AND s.id = b.supplier_id
               WHERE b.business_id = ? AND b.branch_id = ? AND b.status != 'VOID'
               ORDER BY b.bill_date DESC LIMIT 250`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT b.id, b.branch_id, b.supplier_id, s.name AS supplier_name,
                      b.bill_date, b.due_date, b.currency, b.fx_rate,
                      b.total_minor, b.balance_minor, b.status
               FROM ap_bills b
               LEFT JOIN ap_suppliers s ON s.business_id = b.business_id AND s.id = b.supplier_id
               WHERE b.business_id = ? AND b.status != 'VOID'
               ORDER BY b.bill_date DESC LIMIT 250`
            ).bind(businessId)
        )
          .all<RiskApBillInput>()
          .catch(() => ({ results: [] as RiskApBillInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, supplier_id, supplier_name, po_date,
                      total_minor, billed_value_minor, status
               FROM purchase_orders
               WHERE business_id = ? AND branch_id = ? AND status != 'CANCELLED'
               ORDER BY po_date DESC LIMIT 200`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, supplier_id, supplier_name, po_date,
                      total_minor, billed_value_minor, status
               FROM purchase_orders
               WHERE business_id = ? AND status != 'CANCELLED'
               ORDER BY po_date DESC LIMIT 200`
            ).bind(businessId)
        )
          .all<RiskPurchaseOrderInput>()
          .catch(() => ({ results: [] as RiskPurchaseOrderInput[] })),

        env.DB.prepare(
          `SELECT c.account_code, c.name, c.account_type, c.normal_side,
                  COALESCE(c.subtype, 'general') AS subtype,
                  COALESCE(SUM(
                    CASE
                      WHEN COALESCE(ab.net_balance_minor, 0) != 0 OR COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0
                      THEN COALESCE(ab.net_balance_minor, 0)
                      ELSE CAST(ROUND(COALESCE(ab.net_balance, 0) * 100) AS INTEGER)
                    END
                  ), 0) AS net_balance_minor,
                  COALESCE(SUM(
                    CASE
                      WHEN COALESCE(ab.debit_total_minor, 0) != 0
                      THEN ab.debit_total_minor
                      ELSE CAST(ROUND(COALESCE(ab.debit_total, 0) * 100) AS INTEGER)
                    END
                  ), 0) AS debit_total_minor,
                  COALESCE(SUM(
                    CASE
                      WHEN COALESCE(ab.credit_total_minor, 0) != 0
                      THEN ab.credit_total_minor
                      ELSE CAST(ROUND(COALESCE(ab.credit_total, 0) * 100) AS INTEGER)
                    END
                  ), 0) AS credit_total_minor
           FROM coa_accounts c
           LEFT JOIN account_balances ab ON ab.business_id = c.business_id AND ab.account_code = c.account_code
           WHERE c.business_id = ? AND c.active = 1
           GROUP BY c.account_code, c.name, c.account_type, c.normal_side, c.subtype
           LIMIT 250`
        )
          .bind(businessId)
          .all<RiskGlAccountBalanceInput>()
          .catch(() => ({ results: [] as RiskGlAccountBalanceInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT branch_id, business_date,
                      (cash_in_minor + mpesa_in_minor + card_in_minor + bank_in_minor + wallet_in_minor) AS inflow_minor,
                      (cash_out_minor + mpesa_out_minor + bank_out_minor) AS outflow_minor,
                      net_cash_flow_minor
               FROM daily_cash_summary
               WHERE business_id = ? AND branch_id = ? AND business_date >= ? AND business_date <= ?
               ORDER BY business_date ASC LIMIT 200`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT branch_id, business_date,
                      (cash_in_minor + mpesa_in_minor + card_in_minor + bank_in_minor + wallet_in_minor) AS inflow_minor,
                      (cash_out_minor + mpesa_out_minor + bank_out_minor) AS outflow_minor,
                      net_cash_flow_minor
               FROM daily_cash_summary
               WHERE business_id = ? AND business_date >= ? AND business_date <= ?
               ORDER BY business_date ASC LIMIT 250`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<RiskDailyCashRow>()
          .catch(() => ({ results: [] as RiskDailyCashRow[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT branch_id, business_date,
                      SUM(revenue_minor) AS revenue_minor,
                      SUM(cogs_minor) AS cogs_minor,
                      SUM(gross_profit_minor) AS gross_profit_minor
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND branch_id = ? AND business_date >= ? AND business_date <= ?
               GROUP BY branch_id, business_date
               ORDER BY business_date ASC LIMIT 200`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT branch_id, business_date,
                      SUM(revenue_minor) AS revenue_minor,
                      SUM(cogs_minor) AS cogs_minor,
                      SUM(gross_profit_minor) AS gross_profit_minor
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND business_date >= ? AND business_date <= ?
               GROUP BY branch_id, business_date
               ORDER BY business_date ASC LIMIT 250`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<RiskDailySalesRow>()
          .catch(() => ({ results: [] as RiskDailySalesRow[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, account_code, account_name, account_kind,
                      currency, current_balance_minor, available_balance_minor
               FROM treasury_accounts
               WHERE business_id = ? AND branch_id = ? AND active = 1
               LIMIT 60`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, account_code, account_name, account_kind,
                      currency, current_balance_minor, available_balance_minor
               FROM treasury_accounts
               WHERE business_id = ? AND active = 1
               LIMIT 100`
            ).bind(businessId)
        )
          .all<RiskTreasuryAccountInput>()
          .catch(() => ({ results: [] as RiskTreasuryAccountInput[] })),

        env.DB.prepare(
          `SELECT base_currency, quote_currency, rate_micros, rate_type,
                  effective_from, verification_status
           FROM fx_rates
           WHERE business_id = ? AND effective_from <= ?
           ORDER BY effective_from DESC LIMIT 100`
        )
          .bind(businessId, asOfDate)
          .all<RiskFxRateInput>()
          .catch(() => ({ results: [] as RiskFxRateInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT sku_id, sku_name, branch_id, qty_on_hand, unit_cost_minor,
                      stock_value_minor, stockout_prob_bps, excess_prob_bps,
                      dead_stock_risk_tier, dead_stock_value_minor, expiry_risk_tier,
                      expiry_at_risk_value_minor, shrinkage_loss_minor,
                      mean_daily_demand, supplier_id, supplier_name
               FROM inventory_science_snapshots
               WHERE business_id = ? AND branch_id = ?
               ORDER BY stock_value_minor DESC LIMIT 250`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT sku_id, sku_name, branch_id, qty_on_hand, unit_cost_minor,
                      stock_value_minor, stockout_prob_bps, excess_prob_bps,
                      dead_stock_risk_tier, dead_stock_value_minor, expiry_risk_tier,
                      expiry_at_risk_value_minor, shrinkage_loss_minor,
                      mean_daily_demand, supplier_id, supplier_name
               FROM inventory_science_snapshots
               WHERE business_id = ?
               ORDER BY stock_value_minor DESC LIMIT 250`
            ).bind(businessId)
        )
          .all<RiskInventorySnapshotInput>()
          .catch(() => ({ results: [] as RiskInventorySnapshotInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, lessor_name, liability_balance_minor,
                      payment_minor, discount_rate_bps, status
               FROM fixed_asset_leases
               WHERE business_id = ? AND branch_id = ? AND status = 'ACTIVE'
               LIMIT 100`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, lessor_name, liability_balance_minor,
                      payment_minor, discount_rate_bps, status
               FROM fixed_asset_leases
               WHERE business_id = ? AND status = 'ACTIVE'
               LIMIT 150`
            ).bind(businessId)
        )
          .all<RiskLeaseInput>()
          .catch(() => ({ results: [] as RiskLeaseInput[] })),

        env.DB.prepare(
          `SELECT starting_cash_minor, recommended_min_reserve_minor,
                  shortfall_prob_30d_bps, shortfall_prob_90d_bps, worst_closing_90d_minor
           FROM cash_flow_snapshots
           WHERE business_id = ? AND branch_id = ?
           ORDER BY as_of_date DESC, updated_at DESC LIMIT 1`
        )
          .bind(businessId, branchScope)
          .first<RiskCashSnapshotPriorInput>()
          .catch(() => null),
      ]);

      let branches: RiskBranchInput[] = (branchesRes.results || []).map((b) => ({
        id: b.id,
        code: b.code,
        name: b.name,
        is_default: Boolean(b.is_default),
      }));
      if (branches.length === 0) {
        branches = [{ id: 'main', code: 'MAIN', name: 'Main Branch', is_default: true }];
      }

      const glBalances = glRes.results || [];
      const eclBalanceRow = glBalances.find((r) => r.account_code === '1150');
      const currentEclAllowanceMinor = eclBalanceRow
        ? Math.max(0, Math.round(Number(eclBalanceRow.net_balance_minor || 0)))
        : 0;

      const dataset: RiskDatasetPayload = {
        business_id: businessId,
        branch_id: branchScope,
        as_of_date: asOfDate,
        horizon_days: horizonDays,
        presentation_currency: entityRow?.presentation_currency || 'KES',
        policy,
        branches,
        ar_customers: arCustomersRes.results || [],
        ar_invoices: arInvoicesRes.results || [],
        ap_bills: apBillsRes.results || [],
        purchase_orders: poRes.results || [],
        gl_balances: glBalances,
        daily_cash: dailyCashRes.results || [],
        daily_sales: dailySalesRes.results || [],
        treasury_accounts: treasuryRes.results || [],
        fx_rates: fxRes.results || [],
        inventory_snapshots: invSnapRes.results || [],
        active_leases: leasesRes.results || [],
        prior_cash_snapshot: cfSnapRow || null,
        current_ecl_allowance_minor: currentEclAllowanceMinor,
      };

      return jsonResponse({
        dataset,
        rules,
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
      });
    });

    // 3. Precomputed Risk Snapshots (list & persist)
    router.get('/api/v2/risk/snapshots', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const resolvedScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      const branchScope = resolvedScope === '__consolidated__' ? null : resolvedScope;
      requirePermission(ctx, 'reports.view', branchScope && branchScope !== '__consolidated__' ? branchScope : undefined);
      await ensureRiskSchema(env.DB, env);

      const res = await (branchScope
        ? env.DB.prepare(
            `SELECT id, business_id, branch_id, as_of_date, horizon_days,
                    total_ead_minor, total_ecl_minor, cash_at_risk_30d_minor,
                    revenue_at_risk_30d_minor, var_30d_95_minor, cvar_30d_95_minor,
                    current_ratio_bps, debt_to_equity_bps, supplier_hhi_bps,
                    inventory_at_risk_minor, net_fx_exposure_minor,
                    estimate_disclaimer, summary_json, computed_by, updated_at
             FROM risk_snapshots
             WHERE business_id = ? AND branch_id = ?
             ORDER BY as_of_date DESC, updated_at DESC LIMIT 12`
          ).bind(businessId, branchScope)
        : env.DB.prepare(
            `SELECT id, business_id, branch_id, as_of_date, horizon_days,
                    total_ead_minor, total_ecl_minor, cash_at_risk_30d_minor,
                    revenue_at_risk_30d_minor, var_30d_95_minor, cvar_30d_95_minor,
                    current_ratio_bps, debt_to_equity_bps, supplier_hhi_bps,
                    inventory_at_risk_minor, net_fx_exposure_minor,
                    estimate_disclaimer, summary_json, computed_by, updated_at
             FROM risk_snapshots
             WHERE business_id = ?
             ORDER BY as_of_date DESC, updated_at DESC LIMIT 24`
          ).bind(businessId)
      )
        .all<{
          id: string;
          business_id: string;
          branch_id: string;
          as_of_date: string;
          horizon_days: number;
          total_ead_minor: number;
          total_ecl_minor: number;
          cash_at_risk_30d_minor: number;
          revenue_at_risk_30d_minor: number;
          var_30d_95_minor: number;
          cvar_30d_95_minor: number;
          current_ratio_bps: number | null;
          debt_to_equity_bps: number | null;
          supplier_hhi_bps: number;
          inventory_at_risk_minor: number;
          net_fx_exposure_minor: number;
          estimate_disclaimer: string;
          summary_json: string;
          computed_by: string;
          updated_at: string;
        }>()
        .catch(() => ({ results: [] }));

      const snapshots: RiskSnapshotRecord[] = (res.results || []).map((row) => ({
        id: row.id,
        business_id: row.business_id,
        branch_id: row.branch_id,
        as_of_date: row.as_of_date,
        horizon_days: row.horizon_days,
        total_ead_minor: row.total_ead_minor,
        total_ecl_minor: row.total_ecl_minor,
        cash_at_risk_30d_minor: row.cash_at_risk_30d_minor,
        revenue_at_risk_30d_minor: row.revenue_at_risk_30d_minor,
        var_30d_95_minor: row.var_30d_95_minor,
        cvar_30d_95_minor: row.cvar_30d_95_minor,
        current_ratio_bps: row.current_ratio_bps,
        debt_to_equity_bps: row.debt_to_equity_bps,
        supplier_hhi_bps: row.supplier_hhi_bps,
        inventory_at_risk_minor: row.inventory_at_risk_minor,
        net_fx_exposure_minor: row.net_fx_exposure_minor,
        estimate_disclaimer: row.estimate_disclaimer || RISK_ESTIMATE_DISCLAIMER,
        summary: JSON.parse(row.summary_json || '{}') as RiskEngineResult,
        computed_by: row.computed_by,
        updated_at: row.updated_at,
      }));

      return jsonResponse({ snapshots, estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER });
    });

    router.post('/api/v2/risk/snapshots', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureRiskSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const resultInput = body.result as RiskEngineResult | undefined;
      if (!resultInput || typeof resultInput !== 'object' || !resultInput.ecl || !resultInput.var_cvar) {
        throw new GuardError(400, 'INVALID_RISK_SNAPSHOT', 'Valid computed RiskEngineResult payload is required.');
      }

      const branchScope = resolveScopeBranch(ctx, resultInput.branch_id);
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const asOfDate = cleanText(resultInput.as_of_date, 10) || todayIsoDate();
      const idempotencyKey = await scopeRiskIdempotencyKey(
        rawIdempotencyKey, businessId, branchScope, 'snapshots:save', asOfDate
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);
      const horizonDays = Math.max(30, Math.min(180, Math.round(Number(resultInput.horizon_days || 90))));
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const snapId = `rksnap_${businessId}_${branchScope}`;

      const sanitizedResult: RiskEngineResult = {
        ...resultInput,
        business_id: businessId,
        branch_id: branchScope,
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
      };

      const totalEad = Math.round(sanitizedResult.ecl.total_ead_minor || 0);
      const totalEcl = Math.round(sanitizedResult.ecl.total_el_minor || 0);
      const car30 = Math.round(sanitizedResult.liquidity?.cash_at_risk_30d_95_minor || 0);
      const rar30 = Math.round(sanitizedResult.revenue_earnings?.revenue_at_risk_30d_95_minor || 0);
      const var30 = Math.round(sanitizedResult.var_cvar.sim_30d_var_95_minor || 0);
      const cvar30 = Math.round(sanitizedResult.var_cvar.sim_30d_cvar_95_minor || 0);
      const curRatio =
        sanitizedResult.liquidity?.current_ratio_bps !== null &&
        sanitizedResult.liquidity?.current_ratio_bps !== undefined
          ? Math.round(sanitizedResult.liquidity.current_ratio_bps)
          : null;
      const dteRatio =
        sanitizedResult.solvency?.debt_to_equity_bps !== null &&
        sanitizedResult.solvency?.debt_to_equity_bps !== undefined
          ? Math.round(sanitizedResult.solvency.debt_to_equity_bps)
          : null;
      const supHhi = Math.round(sanitizedResult.supplier_concentration?.hhi_bps || 0);
      const invRisk = Math.round(sanitizedResult.inventory_risk?.total_inventory_value_at_risk_minor || 0);
      const netFx = Math.round(sanitizedResult.fx_exposure?.total_net_fx_exposure_minor || 0);

      const snapshotRecord: RiskSnapshotRecord = {
        id: snapId,
        business_id: businessId,
        branch_id: branchScope,
        as_of_date: asOfDate,
        horizon_days: horizonDays,
        total_ead_minor: totalEad,
        total_ecl_minor: totalEcl,
        cash_at_risk_30d_minor: car30,
        revenue_at_risk_30d_minor: rar30,
        var_30d_95_minor: var30,
        cvar_30d_95_minor: cvar30,
        current_ratio_bps: curRatio,
        debt_to_equity_bps: dteRatio,
        supplier_hhi_bps: supHhi,
        inventory_at_risk_minor: invRisk,
        net_fx_exposure_minor: netFx,
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
        summary: sanitizedResult,
        computed_by: actor,
        updated_at: nowIso,
      };

      const responsePayload = {
        snapshot: snapshotRecord,
        updated_at: nowIso,
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO risk_snapshots (
            id, business_id, branch_id, as_of_date, horizon_days,
            total_ead_minor, total_ecl_minor, cash_at_risk_30d_minor,
            revenue_at_risk_30d_minor, var_30d_95_minor, cvar_30d_95_minor,
            current_ratio_bps, debt_to_equity_bps, supplier_hhi_bps,
            inventory_at_risk_minor, net_fx_exposure_minor,
            estimate_disclaimer, summary_json, computed_by, idempotency_key,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id) DO UPDATE SET
            as_of_date = excluded.as_of_date,
            horizon_days = excluded.horizon_days,
            total_ead_minor = excluded.total_ead_minor,
            total_ecl_minor = excluded.total_ecl_minor,
            cash_at_risk_30d_minor = excluded.cash_at_risk_30d_minor,
            revenue_at_risk_30d_minor = excluded.revenue_at_risk_30d_minor,
            var_30d_95_minor = excluded.var_30d_95_minor,
            cvar_30d_95_minor = excluded.cvar_30d_95_minor,
            current_ratio_bps = excluded.current_ratio_bps,
            debt_to_equity_bps = excluded.debt_to_equity_bps,
            supplier_hhi_bps = excluded.supplier_hhi_bps,
            inventory_at_risk_minor = excluded.inventory_at_risk_minor,
            net_fx_exposure_minor = excluded.net_fx_exposure_minor,
            estimate_disclaimer = excluded.estimate_disclaimer,
            summary_json = excluded.summary_json,
            computed_by = excluded.computed_by,
            idempotency_key = excluded.idempotency_key,
            updated_at = excluded.updated_at`
        ).bind(
          snapId,
          businessId,
          branchScope,
          asOfDate,
          horizonDays,
          totalEad,
          totalEcl,
          car30,
          rar30,
          var30,
          cvar30,
          curRatio,
          dteRatio,
          supHhi,
          invRisk,
          netFx,
          RISK_ESTIMATE_DISCLAIMER,
          JSON.stringify(sanitizedResult),
          actor,
          idempotencyKey,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'risk_snapshots',
          snapId,
          responsePayload,
          nowIso
        ),
      ]);

      return jsonResponse(responsePayload, 200);
    });

    // 4. Saved editable stress-test scenarios
    router.get('/api/v2/risk/scenarios', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = url.searchParams.get('branch_id')
        ? resolveScopeBranch(ctx, url.searchParams.get('branch_id'))
        : (resolveScopeBranch(ctx, null), null);
      requirePermission(ctx, 'reports.view', branchScope && branchScope !== '__consolidated__' ? branchScope : undefined);
      await ensureRiskSchema(env.DB, env);

      const res = await (branchScope
        ? env.DB.prepare(
            `SELECT id, business_id, branch_id, name, notes,
                    revenue_shock_bps, cogs_shock_bps, ar_pd_shock_bps,
                    ar_lgd_shock_bps, fx_shock_bps, outflow_surge_bps,
                    supplier_disruption_bps, baseline_summary_json, stressed_summary_json,
                    estimate_disclaimer, created_by, created_at, updated_at
             FROM risk_stress_scenarios
             WHERE business_id = ? AND branch_id = ?
             ORDER BY updated_at DESC LIMIT 30`
          ).bind(businessId, branchScope)
        : env.DB.prepare(
            `SELECT id, business_id, branch_id, name, notes,
                    revenue_shock_bps, cogs_shock_bps, ar_pd_shock_bps,
                    ar_lgd_shock_bps, fx_shock_bps, outflow_surge_bps,
                    supplier_disruption_bps, baseline_summary_json, stressed_summary_json,
                    estimate_disclaimer, created_by, created_at, updated_at
             FROM risk_stress_scenarios
             WHERE business_id = ?
             ORDER BY updated_at DESC LIMIT 40`
          ).bind(businessId)
      )
        .all<{
          id: string;
          business_id: string;
          branch_id: string;
          name: string;
          notes: string | null;
          revenue_shock_bps: number;
          cogs_shock_bps: number;
          ar_pd_shock_bps: number;
          ar_lgd_shock_bps: number;
          fx_shock_bps: number;
          outflow_surge_bps: number;
          supplier_disruption_bps: number;
          baseline_summary_json: string;
          stressed_summary_json: string;
          estimate_disclaimer: string;
          created_by: string;
          created_at: string;
          updated_at: string;
        }>()
        .catch(() => ({ results: [] }));

      const scenarios: RiskStressScenarioRecord[] = (res.results || []).map((row) => ({
        id: row.id,
        business_id: row.business_id,
        branch_id: row.branch_id,
        name: row.name,
        notes: row.notes,
        shocks: {
          revenue_shock_bps: row.revenue_shock_bps,
          cogs_shock_bps: row.cogs_shock_bps,
          ar_pd_shock_bps: row.ar_pd_shock_bps,
          ar_lgd_shock_bps: row.ar_lgd_shock_bps,
          fx_shock_bps: row.fx_shock_bps,
          outflow_surge_bps: row.outflow_surge_bps,
          supplier_disruption_bps: row.supplier_disruption_bps,
        },
        comparison: JSON.parse(row.stressed_summary_json || '{}') as StressScenarioComparison,
        estimate_disclaimer: row.estimate_disclaimer || RISK_ESTIMATE_DISCLAIMER,
        created_by: row.created_by,
        created_at: row.created_at,
        updated_at: row.updated_at,
      }));

      return jsonResponse({ scenarios, estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER });
    });

    router.post('/api/v2/risk/scenarios', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureRiskSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const branchScope = resolveScopeBranch(ctx, body.branch_id);
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const name = cleanText(body.name, 120);
      if (!name) {
        throw new GuardError(400, 'MISSING_SCENARIO_NAME', 'Scenario name is required.');
      }
      const shocks = body.shocks as RiskStressShocks | undefined;
      const comparison = body.comparison as StressScenarioComparison | undefined;
      if (!shocks || !comparison || !comparison.stressed) {
        throw new GuardError(400, 'INVALID_SCENARIO', 'Shocks and computed comparison payload are required.');
      }
      const idempotencyKey = await scopeRiskIdempotencyKey(
        rawIdempotencyKey, businessId, branchScope, 'scenarios:create'
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const scenarioId = nextId('rkscen');

      const record: RiskStressScenarioRecord = {
        id: scenarioId,
        business_id: businessId,
        branch_id: branchScope,
        name,
        notes: cleanText(body.notes, 280),
        shocks: {
          revenue_shock_bps: Math.max(0, Math.round(Number(shocks.revenue_shock_bps || 0))),
          cogs_shock_bps: Math.max(0, Math.round(Number(shocks.cogs_shock_bps || 0))),
          ar_pd_shock_bps: Math.max(0, Math.round(Number(shocks.ar_pd_shock_bps || 0))),
          ar_lgd_shock_bps: Math.max(0, Math.round(Number(shocks.ar_lgd_shock_bps || 0))),
          fx_shock_bps: Math.max(0, Math.round(Number(shocks.fx_shock_bps || 0))),
          outflow_surge_bps: Math.max(0, Math.round(Number(shocks.outflow_surge_bps || 0))),
          supplier_disruption_bps: Math.max(0, Math.round(Number(shocks.supplier_disruption_bps || 0))),
        },
        comparison: {
          ...comparison,
          estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
        },
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
        created_by: actor,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const responsePayload = {
        scenario: record,
        estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO risk_stress_scenarios (
            id, business_id, branch_id, name, notes,
            revenue_shock_bps, cogs_shock_bps, ar_pd_shock_bps, ar_lgd_shock_bps,
            fx_shock_bps, outflow_surge_bps, supplier_disruption_bps,
            baseline_summary_json, stressed_summary_json, estimate_disclaimer,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          scenarioId,
          businessId,
          branchScope,
          record.name,
          record.notes,
          record.shocks.revenue_shock_bps,
          record.shocks.cogs_shock_bps,
          record.shocks.ar_pd_shock_bps,
          record.shocks.ar_lgd_shock_bps,
          record.shocks.fx_shock_bps,
          record.shocks.outflow_surge_bps,
          record.shocks.supplier_disruption_bps,
          JSON.stringify(record.comparison.baseline),
          JSON.stringify(record.comparison),
          RISK_ESTIMATE_DISCLAIMER,
          idempotencyKey,
          actor,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'risk_stress_scenarios',
          scenarioId,
          responsePayload,
          nowIso
        ),
      ]);

      return jsonResponse(responsePayload, 201);
    });

    // 5. Optional internal management ECL allowance journal posting via erpAccounting engine
    router.post('/api/v2/risk/ecl-provision', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        await ensureRiskSchema(env.DB, env);

        const body = await readJsonBody(request);
        const rawIdempotencyKey = requireIdempotencyKey(request, body);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'ledger.post', branchId);

        const legalEntityId = resolveLegalEntityId(ctx, branchId);
        const entryDate = cleanText(body.entry_date, 10) || todayIsoDate();
        const deltaMinor = Math.round(Number(body.delta_minor || 0));
        if (!Number.isFinite(deltaMinor) || deltaMinor === 0) {
          throw new GuardError(400, 'INVALID_ECL_DELTA', 'delta_minor must be a non-zero integer.');
        }
        const idempotencyKey = await scopeRiskIdempotencyKey(
          rawIdempotencyKey, businessId, branchId, 'ecl-provision:post'
        );
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const actor = effectiveActorUid(ctx);
        const nowIso = new Date().toISOString();
        const expenseCode = cleanText(body.expense_account_code, 16) || '5250';
        const allowanceCode = cleanText(body.allowance_account_code, 16) || '1150';
        const journalId = nextId('jrn_ecl');

        // Build & validate balanced journal entry through src/shared/erpAccounting.ts
        const balanced = buildEclAllowanceAdjustmentJournal({
          id: journalId,
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          entry_date: entryDate,
          delta_minor: deltaMinor,
          expense_account_code: expenseCode,
          allowance_account_code: allowanceCode,
          created_by: actor,
        });

        const built = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          {
            id: balanced.id,
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: branchId,
            entry_date: balanced.entry_date,
            source_type: balanced.source_type,
            source_id: balanced.source_id || `ecl_mgmt_${entryDate}`,
            memo: balanced.memo,
            created_by: actor,
            lines: (balanced.lines || []).map((l) => ({
              account_code: l.account_code,
              debit_minor: Math.round(l.debit_kes * 100),
              credit_minor: Math.round(l.credit_kes * 100),
              branch_id: branchId,
              line_memo: l.line_memo,
            })),
          },
          idempotencyKey
        );

        const result = {
          ok: true,
          journal_id: built.journal_id,
          delta_minor: deltaMinor,
          entry_date: balanced.entry_date,
          estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER,
        };

        await runBatches(env.DB, [
          ...built.statements,
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'journal_entries',
            built.journal_id,
            result,
            nowIso
          ),
        ]);

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          eventType: 'RISK_ECL_MANAGEMENT_PROVISION_POST',
          entityType: 'journal_entry',
          entityId: built.journal_id,
          actorUid: actor,
          actorRole: ctx.role,
          payload: { delta_minor: deltaMinor, estimate_disclaimer: RISK_ESTIMATE_DISCLAIMER },
          createdAt: nowIso,
        }).catch(() => undefined);

        return jsonResponse(result, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });
  },
};
