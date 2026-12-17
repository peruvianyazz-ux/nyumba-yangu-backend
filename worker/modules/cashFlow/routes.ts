import {
  addIsoDays,
  buildCashFlowCommitmentSettlementJournal,
  resolveCashFlowPolicyBundle,
} from '../../../src/shared/cashFlow/engine.ts';
import type {
  CashFlowApOpenBillInput,
  CashFlowArHistoryRowInput,
  CashFlowArOpenInvoiceInput,
  CashFlowBranchInputInfo,
  CashFlowCadence,
  CashFlowCommitmentCategory,
  CashFlowCommitmentRecord,
  CashFlowDailyCashHistoryRow,
  CashFlowDatasetPayload,
  CashFlowForecastIntervalInput,
  CashFlowForecastResult,
  CashFlowLeaseObligationInput,
  CashFlowLiquidityScheduleItemInput,
  CashFlowPayrollProjectionInput,
  CashFlowPlannedPoInput,
  CashFlowRefundHistorySummary,
  CashFlowRuleKey,
  CashFlowRuleRecord,
  CashFlowRuleUnit,
  CashFlowSnapshotRecord,
  CashFlowTaxObligationInput,
  LearnedCollectionRateBucket,
} from '../../../src/shared/cashFlow/types.ts';
import type { Env } from '../../index.ts';
import { postJournal } from '../accounting/posting.ts';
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

const RULE_UNIT_MAP: Record<CashFlowRuleKey, CashFlowRuleUnit> = {
  PAYROLL_PAY_DAY: 'day_of_month',
  TAX_REMITTANCE_DAY: 'day_of_month',
  STATUTORY_REMITTANCE_DAY: 'day_of_month',
  RESERVE_COVERAGE_DAYS: 'days',
  TARGET_SHORTFALL_TOLERANCE_BPS: 'bps',
  MIN_CASH_THRESHOLD_MINOR: 'minor',
  AR_PRIOR_CURRENT_BPS: 'bps',
  AR_PRIOR_0_30_BPS: 'bps',
  AR_PRIOR_31_60_BPS: 'bps',
  AR_PRIOR_61_90_BPS: 'bps',
  AR_PRIOR_90_PLUS_BPS: 'bps',
  BEST_CASE_UPLIFT_BPS: 'bps',
  WORST_CASE_STRESS_BPS: 'bps',
};

const DEFAULT_SEED_CASH_FLOW_RULES: ReadonlyArray<{
  key: CashFlowRuleKey;
  valueInt: number;
  unit: CashFlowRuleUnit;
  note: string;
}> = [
  {
    key: 'PAYROLL_PAY_DAY',
    valueInt: 28,
    unit: 'day_of_month',
    note: 'Default monthly payroll disbursement day of month (28th). Verify business payroll cycle.',
  },
  {
    key: 'TAX_REMITTANCE_DAY',
    valueInt: 20,
    unit: 'day_of_month',
    note: 'Default VAT/tax remittance day of following month (20th). Verify KRA tax obligations.',
  },
  {
    key: 'STATUTORY_REMITTANCE_DAY',
    valueInt: 9,
    unit: 'day_of_month',
    note: 'Default PAYE/NSSF/SHIF/Housing Levy remittance day (9th). Verify statutory deadlines.',
  },
  {
    key: 'RESERVE_COVERAGE_DAYS',
    valueInt: 30,
    unit: 'days',
    note: 'Target minimum operating cash buffer in days of outflows (30 days).',
  },
  {
    key: 'TARGET_SHORTFALL_TOLERANCE_BPS',
    valueInt: 500,
    unit: 'bps',
    note: 'Max acceptable 90-day liquidity shortfall risk (5.00% = 500 bps -> 95% reserve confidence).',
  },
  {
    key: 'MIN_CASH_THRESHOLD_MINOR',
    valueInt: 0,
    unit: 'minor',
    note: 'Minimum hard cash floor (0 minor = zero-cash breach). Set per branch or consolidated.',
  },
  {
    key: 'AR_PRIOR_CURRENT_BPS',
    valueInt: 9200,
    unit: 'bps',
    note: 'Prior collection rate for not-yet-due receivables (92.00%) blended with history.',
  },
  {
    key: 'AR_PRIOR_0_30_BPS',
    valueInt: 7800,
    unit: 'bps',
    note: 'Prior collection rate for 1-30 day overdue receivables (78.00%) blended with history.',
  },
  {
    key: 'AR_PRIOR_31_60_BPS',
    valueInt: 5500,
    unit: 'bps',
    note: 'Prior collection rate for 31-60 day overdue receivables (55.00%) blended with history.',
  },
  {
    key: 'AR_PRIOR_61_90_BPS',
    valueInt: 3000,
    unit: 'bps',
    note: 'Prior collection rate for 61-90 day overdue receivables (30.00%) blended with history.',
  },
  {
    key: 'AR_PRIOR_90_PLUS_BPS',
    valueInt: 1200,
    unit: 'bps',
    note: 'Prior collection rate for 90+ day overdue receivables (12.00%) blended with history.',
  },
  {
    key: 'BEST_CASE_UPLIFT_BPS',
    valueInt: 1500,
    unit: 'bps',
    note: 'Best-case cash inflow uplift scenario (+15.00% = 1500 bps).',
  },
  {
    key: 'WORST_CASE_STRESS_BPS',
    valueInt: 2000,
    unit: 'bps',
    note: 'Worst-case cash inflow stress & collection haircut (-20.00% = 2000 bps).',
  },
];

const VALID_COMMITMENT_CATEGORIES = new Set<CashFlowCommitmentCategory>([
  'RENT',
  'PAYROLL',
  'TAX',
  'LOAN_REPAYMENT',
  'UTILITIES',
  'PLANNED_PURCHASE',
  'SUPPLIER_PAYMENT',
  'REFUND',
  'OTHER_INFLOW',
  'OTHER_OUTFLOW',
]);

const VALID_CADENCES = new Set<CashFlowCadence>([
  'ONE_OFF',
  'WEEKLY',
  'BIWEEKLY',
  'MONTHLY',
  'QUARTERLY',
]);

async function ensureCashFlowSchema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'cash_flow',
    requiredTables: ['cash_flow_rules', 'cash_flow_commitments', 'cash_flow_snapshots'],
    localBootstrap: async (targetDb) => {
      const ddl = [
    `CREATE TABLE IF NOT EXISTS cash_flow_rules (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '*',
      rule_key TEXT NOT NULL CHECK (
        rule_key IN (
          'PAYROLL_PAY_DAY',
          'TAX_REMITTANCE_DAY',
          'STATUTORY_REMITTANCE_DAY',
          'RESERVE_COVERAGE_DAYS',
          'TARGET_SHORTFALL_TOLERANCE_BPS',
          'MIN_CASH_THRESHOLD_MINOR',
          'AR_PRIOR_CURRENT_BPS',
          'AR_PRIOR_0_30_BPS',
          'AR_PRIOR_31_60_BPS',
          'AR_PRIOR_61_90_BPS',
          'AR_PRIOR_90_PLUS_BPS',
          'BEST_CASE_UPLIFT_BPS',
          'WORST_CASE_STRESS_BPS'
        )
      ),
      value_int INTEGER NOT NULL CHECK (value_int >= 0),
      unit TEXT NOT NULL CHECK (unit IN ('minor', 'bps', 'days', 'day_of_month')),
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
    `CREATE INDEX IF NOT EXISTS idx_cash_flow_rules_lookup
      ON cash_flow_rules (business_id, branch_id, rule_key, effective_from DESC)`,
    `CREATE TABLE IF NOT EXISTS cash_flow_commitments (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      direction TEXT NOT NULL DEFAULT 'OUTFLOW' CHECK (direction IN ('INFLOW', 'OUTFLOW')),
      category TEXT NOT NULL CHECK (
        category IN (
          'RENT',
          'PAYROLL',
          'TAX',
          'LOAN_REPAYMENT',
          'UTILITIES',
          'PLANNED_PURCHASE',
          'SUPPLIER_PAYMENT',
          'REFUND',
          'OTHER_INFLOW',
          'OTHER_OUTFLOW'
        )
      ),
      title TEXT NOT NULL,
      counterparty_name TEXT,
      amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
      currency TEXT NOT NULL DEFAULT 'KES',
      cadence TEXT NOT NULL DEFAULT 'MONTHLY' CHECK (
        cadence IN ('ONE_OFF', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY')
      ),
      start_date TEXT NOT NULL,
      end_date TEXT,
      due_day_of_month INTEGER CHECK (due_day_of_month IS NULL OR (due_day_of_month >= 1 AND due_day_of_month <= 31)),
      expense_or_liability_account_code TEXT,
      cash_account_code TEXT DEFAULT '1020',
      probability_bps INTEGER NOT NULL DEFAULT 10000 CHECK (probability_bps >= 0 AND probability_bps <= 10000),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'SETTLED', 'CANCELLED')),
      last_settled_date TEXT,
      last_journal_id TEXT,
      notes TEXT,
      idempotency_key TEXT NOT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, idempotency_key)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_cash_flow_commitments_lookup
      ON cash_flow_commitments (business_id, branch_id, status, category, start_date)`,
    `CREATE TABLE IF NOT EXISTS cash_flow_snapshots (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '__consolidated__',
      as_of_date TEXT NOT NULL,
      horizon_days INTEGER NOT NULL DEFAULT 90,
      starting_cash_minor INTEGER NOT NULL DEFAULT 0,
      recommended_min_reserve_minor INTEGER NOT NULL DEFAULT 0,
      reserve_gap_minor INTEGER NOT NULL DEFAULT 0,
      shortfall_prob_30d_bps INTEGER NOT NULL DEFAULT 0,
      shortfall_prob_60d_bps INTEGER NOT NULL DEFAULT 0,
      shortfall_prob_90d_bps INTEGER NOT NULL DEFAULT 0,
      estimated_shortage_date_base TEXT,
      estimated_shortage_date_worst TEXT,
      estimated_shortage_date_expected TEXT,
      base_closing_30d_minor INTEGER NOT NULL DEFAULT 0,
      base_closing_60d_minor INTEGER NOT NULL DEFAULT 0,
      base_closing_90d_minor INTEGER NOT NULL DEFAULT 0,
      best_closing_90d_minor INTEGER NOT NULL DEFAULT 0,
      worst_closing_90d_minor INTEGER NOT NULL DEFAULT 0,
      learned_collection_rates_json TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      daily_series_json TEXT NOT NULL,
      computed_by TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, branch_id)
    )`,
      `CREATE INDEX IF NOT EXISTS idx_cf_snapshots_lookup
        ON cash_flow_snapshots (business_id, branch_id, as_of_date DESC, updated_at DESC)`,
      ];
      for (const sql of ddl) {
        await targetDb.prepare(sql).run().catch(() => undefined);
      }
    },
  });
}

async function ensureDefaultCashFlowRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<CashFlowRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM cash_flow_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<CashFlowRuleRecord>()
    .catch(() => ({ results: [] as CashFlowRuleRecord[] }));

  if ((existing.results || []).length > 0) {
    return existing.results;
  }

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = DEFAULT_SEED_CASH_FLOW_RULES.map((seed) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO cash_flow_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `cf_${seed.key.toLowerCase()}_${businessId}`,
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
       FROM cash_flow_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<CashFlowRuleRecord>()
    .catch(() => ({ results: [] as CashFlowRuleRecord[] }));

  return reloaded.results || [];
}

function resolveScopeBranch(ctx: BusinessContext, requestedBranch: unknown): string {
  return resolveConsolidatedOrBranchScope(ctx, requestedBranch, { allowStar: true });
}

async function scopeCashFlowIdempotencyKey(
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

async function loadCashFlowRulesForScope(
  db: Env['DB'],
  businessId: string,
  actorUid: string,
  branchScope: string
): Promise<CashFlowRuleRecord[]> {
  if (branchScope === '__consolidated__') {
    return ensureDefaultCashFlowRulesSeeded(db, businessId, actorUid);
  }
  const res = await db.prepare(
    `SELECT id, business_id, branch_id, rule_key, value_int, unit,
            effective_from, effective_to, verification_status, active, note,
            created_by, created_at, updated_at
     FROM cash_flow_rules
     WHERE business_id = ? AND branch_id IN ('*', ?)
     ORDER BY effective_from DESC, rule_key ASC
     LIMIT 100`
  ).bind(businessId, branchScope).all<CashFlowRuleRecord>();
  return res.results || [];
}

export const cashFlowModule: WorkerModule = {
  name: 'cashFlow',
  register(router) {
    // 1. Effective-dated cash-flow rules
    router.get('/api/v2/cash-flow/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureCashFlowSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();

      const rules = await loadCashFlowRulesForScope(
        env.DB,
        businessId,
        effectiveActorUid(ctx),
        branchScope
      );
      const policyBranch = branchScope === '__consolidated__' ? 'main' : branchScope;
      const policy = resolveCashFlowPolicyBundle(rules, {
        business_id: businessId,
        branch_id: policyBranch,
        as_of_date: asOfDate,
      });

      return jsonResponse({
        rules,
        policy,
        as_of_date: asOfDate,
        branch_id: branchScope,
      });
    });

    router.post('/api/v2/cash-flow/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureCashFlowSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const rawBranch = cleanText(body.branch_id, 48);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, rawBranch, { allowStar: true });
      const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);

      const ruleKey = String(body.rule_key || '').trim() as CashFlowRuleKey;
      if (!(ruleKey in RULE_UNIT_MAP)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', `Unsupported cash-flow rule '${ruleKey}'.`);
      }

      const valueInt = Math.max(0, Math.round(Number(body.value_int ?? 0)));
      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const idempotencyKey = await scopeCashFlowIdempotencyKey(
        rawIdempotencyKey, businessId, branchId, 'rules:upsert', `${ruleKey}:${effectiveFrom}`
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const note = cleanText(body.note, 280);
      const nowIso = new Date().toISOString();
      const ruleId = nextId('cfr');
      const actor = effectiveActorUid(ctx);

      const ruleStmt = env.DB.prepare(
        `INSERT INTO cash_flow_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
        ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
          value_int = excluded.value_int,
          effective_to = excluded.effective_to,
          verification_status = excluded.verification_status,
          active = 1,
          note = COALESCE(excluded.note, cash_flow_rules.note),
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

      await runBatches(env.DB, [ruleStmt]);
      const allRules = await ensureDefaultCashFlowRulesSeeded(env.DB, businessId, actor);
      const rules = branchId === '*'
        ? allRules
        : allRules.filter((rule) => rule.branch_id === '*' || rule.branch_id === branchId);
      const policy = resolveCashFlowPolicyBundle(rules, {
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
          'cash_flow_rules',
          `${branchId}:${ruleKey}:${effectiveFrom}`,
          responsePayload,
          nowIso
        ),
      ]);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'CASH_FLOW_RULE_UPSERT',
        entityType: 'cash_flow_rule',
        entityId: `${branchId}:${ruleKey}`,
        actorUid: actor,
        actorRole: ctx.role,
        payload: { rule_key: ruleKey, value_int: valueInt, verification_status: verificationStatus },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });

    // 2. Bounded dataset endpoint for client Web Worker (ZERO heavy math in Worker)
    router.get('/api/v2/cash-flow/inputs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureCashFlowSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const horizonDays = Math.max(
        30,
        Math.min(180, Math.round(Number(url.searchParams.get('horizon_days') || 90)))
      );
      const historyFrom = addIsoDays(asOfDate, -90);
      const horizonEnd = addIsoDays(asOfDate, horizonDays);
      const singleBranch = branchScope === '__consolidated__' ? null : branchScope;
      const actor = effectiveActorUid(ctx);

      const rules = await loadCashFlowRulesForScope(env.DB, businessId, actor, branchScope);
      const policy = resolveCashFlowPolicyBundle(rules, {
        business_id: businessId,
        branch_id: singleBranch || 'main',
        as_of_date: asOfDate,
      });

      const [
        entityRow,
        branchesRes,
        treasuryAcctRes,
        coaCashRow,
        dailyCashRes,
        forecastsRes,
        arOpenRes,
        arHistRes,
        apOpenRes,
        plannedPosRes,
        payrollRes,
        vatReturnsRes,
        leaseRes,
        liquidityRes,
        commitmentsRes,
        refundSalesRes,
        refundNotesRes,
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
               WHERE business_id = ? AND id = ? AND active = 1
               LIMIT 1`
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
              `SELECT branch_id, SUM(current_balance_minor) AS balance_minor
               FROM treasury_accounts
               WHERE business_id = ? AND branch_id = ? AND active = 1
               GROUP BY branch_id
               LIMIT 1`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT branch_id, SUM(current_balance_minor) AS balance_minor
               FROM treasury_accounts
               WHERE business_id = ? AND active = 1
               GROUP BY branch_id
               LIMIT 50`
            ).bind(businessId)
        )
          .all<{ branch_id: string; balance_minor: number }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? Promise.resolve(null)
          : env.DB.prepare(
              `SELECT SUM(
                CASE
                  WHEN COALESCE(net_balance_minor, 0) != 0 THEN net_balance_minor
                  ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
                END
              ) AS cash_minor
               FROM account_balances
               WHERE business_id = ? AND account_code IN ('1010', '1020', '1030')`
            )
              .bind(businessId)
              .first<{ cash_minor: number | null }>()
              .catch(() => null)),

        (singleBranch
          ? env.DB.prepare(
              `SELECT branch_id, business_date, cash_in_minor, mpesa_in_minor, card_in_minor,
                      bank_in_minor, wallet_in_minor, cash_out_minor, mpesa_out_minor, bank_out_minor
               FROM daily_cash_summary
               WHERE business_id = ? AND branch_id = ? AND business_date >= ? AND business_date <= ?
               ORDER BY business_date ASC LIMIT 200`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT branch_id, business_date, cash_in_minor, mpesa_in_minor, card_in_minor,
                      bank_in_minor, wallet_in_minor, cash_out_minor, mpesa_out_minor, bank_out_minor
               FROM daily_cash_summary
               WHERE business_id = ? AND business_date >= ? AND business_date <= ?
               ORDER BY business_date ASC LIMIT 250`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<CashFlowDailyCashHistoryRow>()
          .catch(() => ({ results: [] as CashFlowDailyCashHistoryRow[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT branch_id, forecast_date,
                      CAST(ROUND(p10 * 100) AS INTEGER) AS p10_minor,
                      CAST(ROUND(p50 * 100) AS INTEGER) AS p50_minor,
                      CAST(ROUND(p90 * 100) AS INTEGER) AS p90_minor
               FROM forecasts
               WHERE business_id = ? AND branch_id = ?
                 AND entity_type IN ('cash_branch', 'branch')
                 AND granularity = 'day'
                 AND forecast_date > ? AND forecast_date <= ?
               ORDER BY forecast_date ASC LIMIT 200`
            ).bind(businessId, singleBranch, asOfDate, horizonEnd)
          : env.DB.prepare(
              `SELECT branch_id, forecast_date,
                      CAST(ROUND(p10 * 100) AS INTEGER) AS p10_minor,
                      CAST(ROUND(p50 * 100) AS INTEGER) AS p50_minor,
                      CAST(ROUND(p90 * 100) AS INTEGER) AS p90_minor
               FROM forecasts
               WHERE business_id = ?
                 AND entity_type IN ('cash_branch', 'branch')
                 AND granularity = 'day'
                 AND forecast_date > ? AND forecast_date <= ?
               ORDER BY forecast_date ASC LIMIT 250`
            ).bind(businessId, asOfDate, horizonEnd)
        )
          .all<CashFlowForecastIntervalInput>()
          .catch(() => ({ results: [] as CashFlowForecastIntervalInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, customer_id, invoice_no, invoice_date, due_date,
                      total_minor, balance_minor, currency, fx_rate, source_kind
               FROM ar_invoices
               WHERE business_id = ? AND branch_id = ? AND status IN ('OPEN', 'PARTIAL') AND balance_minor > 0
               ORDER BY due_date ASC LIMIT 250`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, customer_id, invoice_no, invoice_date, due_date,
                      total_minor, balance_minor, currency, fx_rate, source_kind
               FROM ar_invoices
               WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL') AND balance_minor > 0
               ORDER BY due_date ASC LIMIT 250`
            ).bind(businessId)
        )
          .all<CashFlowArOpenInvoiceInput>()
          .catch(() => ({ results: [] as CashFlowArOpenInvoiceInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT i.id, i.branch_id, i.invoice_date, i.due_date, i.total_minor,
                      i.paid_minor, i.balance_minor, i.status, MAX(r.receipt_date) AS last_payment_date
               FROM ar_invoices i
               LEFT JOIN ar_receipt_allocations a ON a.business_id = i.business_id AND a.invoice_id = i.id
               LEFT JOIN ar_receipts r ON r.business_id = a.business_id AND r.id = a.receipt_id AND r.status = 'POSTED'
               WHERE i.business_id = ? AND i.branch_id = ? AND i.status != 'VOID'
               GROUP BY i.id
               ORDER BY i.invoice_date DESC LIMIT 250`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT i.id, i.branch_id, i.invoice_date, i.due_date, i.total_minor,
                      i.paid_minor, i.balance_minor, i.status, MAX(r.receipt_date) AS last_payment_date
               FROM ar_invoices i
               LEFT JOIN ar_receipt_allocations a ON a.business_id = i.business_id AND a.invoice_id = i.id
               LEFT JOIN ar_receipts r ON r.business_id = a.business_id AND r.id = a.receipt_id AND r.status = 'POSTED'
               WHERE i.business_id = ? AND i.status != 'VOID'
               GROUP BY i.id
               ORDER BY i.invoice_date DESC LIMIT 250`
            ).bind(businessId)
        )
          .all<CashFlowArHistoryRowInput>()
          .catch(() => ({ results: [] as CashFlowArHistoryRowInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, supplier_id, bill_no, due_date, discount_due_date,
                      discount_bps, max_discount_minor, balance_minor, currency, fx_rate
               FROM ap_bills
               WHERE business_id = ? AND branch_id = ? AND status IN ('OPEN', 'PARTIAL') AND balance_minor > 0
               ORDER BY due_date ASC LIMIT 250`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, supplier_id, bill_no, due_date, discount_due_date,
                      discount_bps, max_discount_minor, balance_minor, currency, fx_rate
               FROM ap_bills
               WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL') AND balance_minor > 0
               ORDER BY due_date ASC LIMIT 250`
            ).bind(businessId)
        )
          .all<CashFlowApOpenBillInput>()
          .catch(() => ({ results: [] as CashFlowApOpenBillInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, po_no, supplier_name,
                      COALESCE(expected_delivery_date, po_date) AS expected_date,
                      MAX(0, total_minor - billed_value_minor) AS remaining_minor,
                      status
               FROM purchase_orders
               WHERE business_id = ? AND branch_id = ?
                 AND status IN ('APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED')
                 AND (total_minor - billed_value_minor) > 0
               ORDER BY expected_date ASC LIMIT 200`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, po_no, supplier_name,
                      COALESCE(expected_delivery_date, po_date) AS expected_date,
                      MAX(0, total_minor - billed_value_minor) AS remaining_minor,
                      status
               FROM purchase_orders
               WHERE business_id = ?
                 AND status IN ('APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED')
                 AND (total_minor - billed_value_minor) > 0
               ORDER BY expected_date ASC LIMIT 200`
            ).bind(businessId)
        )
          .all<CashFlowPlannedPoInput>()
          .catch(() => ({ results: [] as CashFlowPlannedPoInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, period_ym, pay_date, status,
                      total_net_pay_minor AS net_pay_minor,
                      (total_paye_minor + total_nssf_employee_minor + total_nssf_employer_minor +
                       total_shif_minor + total_housing_levy_employee_minor +
                       total_housing_levy_employer_minor + total_nita_minor) AS statutory_minor
               FROM payroll_runs
               WHERE business_id = ? AND branch_id = ? AND status != 'REVERSED'
               ORDER BY pay_date DESC LIMIT 24`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, period_ym, pay_date, status,
                      total_net_pay_minor AS net_pay_minor,
                      (total_paye_minor + total_nssf_employee_minor + total_nssf_employer_minor +
                       total_shif_minor + total_housing_levy_employee_minor +
                       total_housing_levy_employer_minor + total_nita_minor) AS statutory_minor
               FROM payroll_runs
               WHERE business_id = ? AND status != 'REVERSED'
               ORDER BY pay_date DESC LIMIT 50`
            ).bind(businessId)
        )
          .all<{
            id: string;
            branch_id: string;
            period_ym: string;
            pay_date: string;
            status: string;
            net_pay_minor: number;
            statutory_minor: number;
          }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, period_ym, end_date, status,
                      net_vat_payable_minor, turnover_tax_minor, excise_total_minor,
                      wht_total_minor, corp_tax_estimate_minor
               FROM vat_returns
               WHERE business_id = ? AND branch_id = ? AND status IN ('DRAFT', 'REVIEWED', 'FILED')
               ORDER BY end_date DESC LIMIT 24`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, period_ym, end_date, status,
                      net_vat_payable_minor, turnover_tax_minor, excise_total_minor,
                      wht_total_minor, corp_tax_estimate_minor
               FROM vat_returns
               WHERE business_id = ? AND status IN ('DRAFT', 'REVIEWED', 'FILED')
               ORDER BY end_date DESC LIMIT 36`
            ).bind(businessId)
        )
          .all<{
            id: string;
            branch_id: string;
            period_ym: string;
            end_date: string;
            status: string;
            net_vat_payable_minor: number;
            turnover_tax_minor: number;
            excise_total_minor: number;
            wht_total_minor: number;
            corp_tax_estimate_minor: number;
          }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT s.id, l.branch_id, l.lessor_name, s.due_date, s.payment_minor
               FROM fixed_asset_lease_schedule_lines s
               JOIN fixed_asset_leases l ON l.id = s.lease_id AND l.business_id = s.business_id
               WHERE s.business_id = ? AND l.branch_id = ? AND l.status = 'ACTIVE'
                 AND s.status = 'PENDING' AND s.due_date <= ?
               ORDER BY s.due_date ASC LIMIT 120`
            ).bind(businessId, singleBranch, horizonEnd)
          : env.DB.prepare(
              `SELECT s.id, l.branch_id, l.lessor_name, s.due_date, s.payment_minor
               FROM fixed_asset_lease_schedule_lines s
               JOIN fixed_asset_leases l ON l.id = s.lease_id AND l.business_id = s.business_id
               WHERE s.business_id = ? AND l.status = 'ACTIVE'
                 AND s.status = 'PENDING' AND s.due_date <= ?
               ORDER BY s.due_date ASC LIMIT 180`
            ).bind(businessId, horizonEnd)
        )
          .all<CashFlowLeaseObligationInput>()
          .catch(() => ({ results: [] as CashFlowLeaseObligationInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, direction, category, counterparty_name, due_date, functional_amount_minor
               FROM treasury_liquidity_items
               WHERE business_id = ? AND branch_id = ? AND status = 'PLANNED' AND due_date <= ?
               ORDER BY due_date ASC LIMIT 150`
            ).bind(businessId, singleBranch, horizonEnd)
          : env.DB.prepare(
              `SELECT id, branch_id, direction, category, counterparty_name, due_date, functional_amount_minor
               FROM treasury_liquidity_items
               WHERE business_id = ? AND status = 'PLANNED' AND due_date <= ?
               ORDER BY due_date ASC LIMIT 200`
            ).bind(businessId, horizonEnd)
        )
          .all<CashFlowLiquidityScheduleItemInput>()
          .catch(() => ({ results: [] as CashFlowLiquidityScheduleItemInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, business_id, branch_id, direction, category, title, counterparty_name,
                      amount_minor, currency, cadence, start_date, end_date, due_day_of_month,
                      expense_or_liability_account_code, cash_account_code, probability_bps,
                      status, last_settled_date, last_journal_id, notes, created_at, updated_at
               FROM cash_flow_commitments
               WHERE business_id = ? AND (branch_id = ? OR branch_id = '*') AND status = 'ACTIVE'
               ORDER BY start_date ASC LIMIT 200`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, business_id, branch_id, direction, category, title, counterparty_name,
                      amount_minor, currency, cadence, start_date, end_date, due_day_of_month,
                      expense_or_liability_account_code, cash_account_code, probability_bps,
                      status, last_settled_date, last_journal_id, notes, created_at, updated_at
               FROM cash_flow_commitments
               WHERE business_id = ? AND status = 'ACTIVE'
               ORDER BY start_date ASC LIMIT 250`
            ).bind(businessId)
        )
          .all<CashFlowCommitmentRecord>()
          .catch(() => ({ results: [] as CashFlowCommitmentRecord[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT branch_id,
                      SUM(CASE WHEN revenue_minor > 0 THEN revenue_minor ELSE 0 END) AS gross_sales_minor,
                      COUNT(DISTINCT business_date) AS sample_days
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND branch_id = ? AND business_date >= ? AND business_date <= ?
               GROUP BY branch_id LIMIT 50`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT branch_id,
                      SUM(CASE WHEN revenue_minor > 0 THEN revenue_minor ELSE 0 END) AS gross_sales_minor,
                      COUNT(DISTINCT business_date) AS sample_days
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND business_date >= ? AND business_date <= ?
               GROUP BY branch_id LIMIT 50`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<{ branch_id: string; gross_sales_minor: number; sample_days: number }>()
          .catch(() => ({ results: [] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT branch_id, SUM(total_minor) AS refunds_minor
               FROM ar_notes
               WHERE business_id = ? AND branch_id = ? AND note_type = 'CREDIT_NOTE'
                 AND status = 'POSTED' AND note_date >= ? AND note_date <= ?
               GROUP BY branch_id LIMIT 50`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT branch_id, SUM(total_minor) AS refunds_minor
               FROM ar_notes
               WHERE business_id = ? AND note_type = 'CREDIT_NOTE'
                 AND status = 'POSTED' AND note_date >= ? AND note_date <= ?
               GROUP BY branch_id LIMIT 50`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<{ branch_id: string; refunds_minor: number }>()
          .catch(() => ({ results: [] })),
      ]);

      // Build branch list with opening cash balances
      const treasuryByBranch = new Map<string, number>();
      for (const t of treasuryAcctRes.results || []) {
        const bId = (t.branch_id || 'main').trim() || 'main';
        treasuryByBranch.set(bId, (treasuryByBranch.get(bId) || 0) + Math.round(Number(t.balance_minor || 0)));
      }
      const fallbackCoaCashMinor = Math.round(Number(coaCashRow?.cash_minor || 0));

      let branches: CashFlowBranchInputInfo[] = (branchesRes.results || []).map((b) => ({
        id: b.id,
        code: b.code,
        name: b.name,
        is_default: Boolean(b.is_default),
        opening_cash_minor: treasuryByBranch.get(b.id) ?? 0,
      }));
      if (branches.length === 0) {
        branches = [
          {
            id: 'main',
            code: 'MAIN',
            name: 'Main Branch',
            is_default: true,
            opening_cash_minor: treasuryByBranch.get('main') ?? fallbackCoaCashMinor,
          },
        ];
      } else if (treasuryByBranch.size === 0 && fallbackCoaCashMinor !== 0) {
        const defaultIdx = Math.max(0, branches.findIndex((b) => b.is_default));
        branches[defaultIdx] = {
          ...branches[defaultIdx],
          opening_cash_minor: fallbackCoaCashMinor,
        };
      }

      if (singleBranch && !branches.some((b) => b.id === singleBranch)) {
        branches.push({
          id: singleBranch,
          code: singleBranch.toUpperCase().slice(0, 8),
          name: singleBranch,
          is_default: false,
          opening_cash_minor: treasuryByBranch.get(singleBranch) ?? 0,
        });
      }

      // Normalize payroll items
      const payrollItems: CashFlowPayrollProjectionInput[] = (payrollRes.results || []).map((pr) => ({
        id: pr.id,
        branch_id: pr.branch_id || 'main',
        period_ym: pr.period_ym,
        pay_date: pr.pay_date,
        net_pay_minor: Math.max(0, Math.round(Number(pr.net_pay_minor || 0))),
        statutory_minor: Math.max(0, Math.round(Number(pr.statutory_minor || 0))),
        is_paid: pr.status === 'PAID',
      }));

      // Normalize unpaid tax return obligations -> due on tax_remittance_day of month following period_ym
      const taxObligations: CashFlowTaxObligationInput[] = [];
      for (const vr of vatReturnsRes.results || []) {
        const baseMonth = `${vr.period_ym}-01`;
        const parts = baseMonth.split('-').map(Number);
        const dt = new Date(Date.UTC(parts[0], parts[1], Math.min(28, policy.tax_remittance_day)));
        const dueDate = dt.toISOString().slice(0, 10);
        if (dueDate > horizonEnd) continue;

        const vatAmt = Math.max(0, Math.round(Number(vr.net_vat_payable_minor || 0)));
        const totAmt = Math.max(0, Math.round(Number(vr.turnover_tax_minor || 0)));
        const exciseAmt = Math.max(0, Math.round(Number(vr.excise_total_minor || 0)));
        const whtAmt = Math.max(0, Math.round(Number(vr.wht_total_minor || 0)));
        const corpAmt = Math.max(0, Math.round(Number(vr.corp_tax_estimate_minor || 0)));

        const totalTax = vatAmt + totAmt + exciseAmt + whtAmt + corpAmt;
        if (totalTax > 0) {
          taxObligations.push({
            id: vr.id,
            branch_id: vr.branch_id || 'main',
            label: `Tax Return ${vr.period_ym}`,
            due_date: dueDate,
            amount_minor: totalTax,
            tax_family: vatAmt > 0 ? 'VAT' : totAmt > 0 ? 'TOT' : whtAmt > 0 ? 'WHT' : 'CORP_TAX',
          });
        }
      }

      // Normalize refund history
      const refundMap = new Map<string, number>();
      for (const rn of refundNotesRes.results || []) {
        const bId = rn.branch_id || 'main';
        refundMap.set(bId, (refundMap.get(bId) || 0) + Math.max(0, Math.round(Number(rn.refunds_minor || 0))));
      }
      const refundHistory: CashFlowRefundHistorySummary[] = (refundSalesRes.results || []).map((rs) => ({
        branch_id: rs.branch_id || 'main',
        gross_sales_minor: Math.max(0, Math.round(Number(rs.gross_sales_minor || 0))),
        refunds_minor: refundMap.get(rs.branch_id || 'main') || 0,
        sample_days: Math.max(0, Math.round(Number(rs.sample_days || 0))),
      }));

      const dataset: CashFlowDatasetPayload = {
        business_id: businessId,
        branch_id: branchScope,
        as_of_date: asOfDate,
        horizon_days: horizonDays,
        presentation_currency: entityRow?.presentation_currency || 'KES',
        policy,
        branches,
        daily_cash_history: dailyCashRes.results || [],
        sales_forecasts: forecastsRes.results || [],
        ar_open_invoices: arOpenRes.results || [],
        ar_history: arHistRes.results || [],
        ap_open_bills: apOpenRes.results || [],
        planned_pos: plannedPosRes.results || [],
        payroll_items: payrollItems,
        tax_obligations: taxObligations,
        lease_obligations: leaseRes.results || [],
        liquidity_items: liquidityRes.results || [],
        commitments: commitmentsRes.results || [],
        refund_history: refundHistory,
      };

      return jsonResponse({ dataset, rules });
    });

    // 3. Snapshots list & save
    router.get('/api/v2/cash-flow/snapshots', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const rawBranch = url.searchParams.get('branch_id');
      const resolvedScope = resolveScopeBranch(ctx, rawBranch);
      const branchScope = resolvedScope === '__consolidated__' ? null : resolvedScope;
      requirePermission(
        ctx,
        'reports.view',
        branchScope && branchScope !== '__consolidated__' ? branchScope : undefined
      );
      await ensureCashFlowSchema(env.DB, env);

      const res = await (branchScope
        ? env.DB.prepare(
            `SELECT id, business_id, branch_id, as_of_date, horizon_days,
                    starting_cash_minor, recommended_min_reserve_minor, reserve_gap_minor,
                    shortfall_prob_30d_bps, shortfall_prob_60d_bps, shortfall_prob_90d_bps,
                    estimated_shortage_date_base, estimated_shortage_date_worst, estimated_shortage_date_expected,
                    base_closing_30d_minor, base_closing_60d_minor, base_closing_90d_minor,
                    best_closing_90d_minor, worst_closing_90d_minor,
                    learned_collection_rates_json, summary_json, daily_series_json,
                    computed_by, updated_at
             FROM cash_flow_snapshots
             WHERE business_id = ? AND branch_id = ?
             ORDER BY as_of_date DESC, updated_at DESC
             LIMIT 12`
          ).bind(businessId, branchScope)
        : env.DB.prepare(
            `SELECT id, business_id, branch_id, as_of_date, horizon_days,
                    starting_cash_minor, recommended_min_reserve_minor, reserve_gap_minor,
                    shortfall_prob_30d_bps, shortfall_prob_60d_bps, shortfall_prob_90d_bps,
                    estimated_shortage_date_base, estimated_shortage_date_worst, estimated_shortage_date_expected,
                    base_closing_30d_minor, base_closing_60d_minor, base_closing_90d_minor,
                    best_closing_90d_minor, worst_closing_90d_minor,
                    learned_collection_rates_json, summary_json, daily_series_json,
                    computed_by, updated_at
             FROM cash_flow_snapshots
             WHERE business_id = ?
             ORDER BY as_of_date DESC, updated_at DESC
             LIMIT 24`
          ).bind(businessId)
      )
        .all<{
          id: string;
          business_id: string;
          branch_id: string;
          as_of_date: string;
          horizon_days: number;
          starting_cash_minor: number;
          recommended_min_reserve_minor: number;
          reserve_gap_minor: number;
          shortfall_prob_30d_bps: number;
          shortfall_prob_60d_bps: number;
          shortfall_prob_90d_bps: number;
          estimated_shortage_date_base: string | null;
          estimated_shortage_date_worst: string | null;
          estimated_shortage_date_expected: string | null;
          base_closing_30d_minor: number;
          base_closing_60d_minor: number;
          base_closing_90d_minor: number;
          best_closing_90d_minor: number;
          worst_closing_90d_minor: number;
          learned_collection_rates_json: string;
          summary_json: string;
          daily_series_json: string;
          computed_by: string;
          updated_at: string;
        }>()
        .catch(() => ({ results: [] }));

      const snapshots: CashFlowSnapshotRecord[] = (res.results || []).map((row) => ({
        id: row.id,
        business_id: row.business_id,
        branch_id: row.branch_id,
        as_of_date: row.as_of_date,
        horizon_days: row.horizon_days,
        starting_cash_minor: row.starting_cash_minor,
        recommended_min_reserve_minor: row.recommended_min_reserve_minor,
        reserve_gap_minor: row.reserve_gap_minor,
        shortfall_prob_30d_bps: row.shortfall_prob_30d_bps,
        shortfall_prob_60d_bps: row.shortfall_prob_60d_bps,
        shortfall_prob_90d_bps: row.shortfall_prob_90d_bps,
        estimated_shortage_date_base: row.estimated_shortage_date_base,
        estimated_shortage_date_worst: row.estimated_shortage_date_worst,
        estimated_shortage_date_expected: row.estimated_shortage_date_expected,
        base_closing_30d_minor: row.base_closing_30d_minor,
        base_closing_60d_minor: row.base_closing_60d_minor,
        base_closing_90d_minor: row.base_closing_90d_minor,
        best_closing_90d_minor: row.best_closing_90d_minor,
        worst_closing_90d_minor: row.worst_closing_90d_minor,
        learned_collection_rates: JSON.parse(row.learned_collection_rates_json || '[]') as LearnedCollectionRateBucket[],
        summary: JSON.parse(row.summary_json || '{}'),
        daily_series: JSON.parse(row.daily_series_json || '[]'),
        computed_by: row.computed_by,
        updated_at: row.updated_at,
      }));

      return jsonResponse({ snapshots });
    });

    router.post('/api/v2/cash-flow/snapshots', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureCashFlowSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const forecast = body.forecast as CashFlowForecastResult | undefined;
      if (!forecast || typeof forecast !== 'object') {
        throw new GuardError(400, 'INVALID_SNAPSHOT', 'forecast payload is required.');
      }

      const businessId = resolveBusinessId(ctx, forecast.business_id || body.business_id);
      const branchScope = resolveScopeBranch(ctx, forecast.branch_id);
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);

      const asOfDate = cleanText(forecast.as_of_date, 10) || todayIsoDate();
      const idempotencyKey = await scopeCashFlowIdempotencyKey(
        rawIdempotencyKey, businessId, branchScope, 'snapshots:save', asOfDate
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);
      const horizonDays = Math.max(30, Math.min(180, Math.round(Number(forecast.horizon_days || 90))));
      const h30 = forecast.horizons?.find((h) => h.horizon_days === 30);
      const h60 = forecast.horizons?.find((h) => h.horizon_days === 60);
      const h90 = forecast.horizons?.find((h) => h.horizon_days === 90);

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const snapId = `cfs_${businessId}_${branchScope}_${asOfDate}`;
      const { daily_series, learned_collection_rates, ...summaryRest } = forecast;

      const snapshot: CashFlowSnapshotRecord = {
        id: snapId,
        business_id: businessId,
        branch_id: branchScope,
        as_of_date: asOfDate,
        horizon_days: horizonDays,
        starting_cash_minor: Math.round(Number(forecast.starting_cash_minor || 0)),
        recommended_min_reserve_minor: Math.round(Number(forecast.recommended_min_reserve_minor || 0)),
        reserve_gap_minor: Math.round(Number(forecast.reserve_gap_minor || 0)),
        shortfall_prob_30d_bps: Math.round(Number(forecast.shortfall_prob_30d_bps || 0)),
        shortfall_prob_60d_bps: Math.round(Number(forecast.shortfall_prob_60d_bps || 0)),
        shortfall_prob_90d_bps: Math.round(Number(forecast.shortfall_prob_90d_bps || 0)),
        estimated_shortage_date_base: forecast.estimated_shortage_date_base || null,
        estimated_shortage_date_worst: forecast.estimated_shortage_date_worst || null,
        estimated_shortage_date_expected: forecast.estimated_shortage_date_expected || null,
        base_closing_30d_minor: Math.round(Number(h30?.base_closing_cash_minor ?? forecast.starting_cash_minor ?? 0)),
        base_closing_60d_minor: Math.round(Number(h60?.base_closing_cash_minor ?? forecast.starting_cash_minor ?? 0)),
        base_closing_90d_minor: Math.round(Number(h90?.base_closing_cash_minor ?? forecast.starting_cash_minor ?? 0)),
        best_closing_90d_minor: Math.round(Number(h90?.best_closing_cash_minor ?? forecast.starting_cash_minor ?? 0)),
        worst_closing_90d_minor: Math.round(Number(h90?.worst_closing_cash_minor ?? forecast.starting_cash_minor ?? 0)),
        learned_collection_rates: learned_collection_rates || [],
        summary: summaryRest,
        daily_series: (daily_series || []).slice(0, 180),
        computed_by: actor,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO cash_flow_snapshots (
            id, business_id, branch_id, as_of_date, horizon_days,
            starting_cash_minor, recommended_min_reserve_minor, reserve_gap_minor,
            shortfall_prob_30d_bps, shortfall_prob_60d_bps, shortfall_prob_90d_bps,
            estimated_shortage_date_base, estimated_shortage_date_worst, estimated_shortage_date_expected,
            base_closing_30d_minor, base_closing_60d_minor, base_closing_90d_minor,
            best_closing_90d_minor, worst_closing_90d_minor,
            learned_collection_rates_json, summary_json, daily_series_json,
            computed_by, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id) DO UPDATE SET
            as_of_date = excluded.as_of_date,
            horizon_days = excluded.horizon_days,
            starting_cash_minor = excluded.starting_cash_minor,
            recommended_min_reserve_minor = excluded.recommended_min_reserve_minor,
            reserve_gap_minor = excluded.reserve_gap_minor,
            shortfall_prob_30d_bps = excluded.shortfall_prob_30d_bps,
            shortfall_prob_60d_bps = excluded.shortfall_prob_60d_bps,
            shortfall_prob_90d_bps = excluded.shortfall_prob_90d_bps,
            estimated_shortage_date_base = excluded.estimated_shortage_date_base,
            estimated_shortage_date_worst = excluded.estimated_shortage_date_worst,
            estimated_shortage_date_expected = excluded.estimated_shortage_date_expected,
            base_closing_30d_minor = excluded.base_closing_30d_minor,
            base_closing_60d_minor = excluded.base_closing_60d_minor,
            base_closing_90d_minor = excluded.base_closing_90d_minor,
            best_closing_90d_minor = excluded.best_closing_90d_minor,
            worst_closing_90d_minor = excluded.worst_closing_90d_minor,
            learned_collection_rates_json = excluded.learned_collection_rates_json,
            summary_json = excluded.summary_json,
            daily_series_json = excluded.daily_series_json,
            computed_by = excluded.computed_by,
            idempotency_key = excluded.idempotency_key,
            updated_at = excluded.updated_at`
        ).bind(
          snapshot.id,
          snapshot.business_id,
          snapshot.branch_id,
          snapshot.as_of_date,
          snapshot.horizon_days,
          snapshot.starting_cash_minor,
          snapshot.recommended_min_reserve_minor,
          snapshot.reserve_gap_minor,
          snapshot.shortfall_prob_30d_bps,
          snapshot.shortfall_prob_60d_bps,
          snapshot.shortfall_prob_90d_bps,
          snapshot.estimated_shortage_date_base,
          snapshot.estimated_shortage_date_worst,
          snapshot.estimated_shortage_date_expected,
          snapshot.base_closing_30d_minor,
          snapshot.base_closing_60d_minor,
          snapshot.base_closing_90d_minor,
          snapshot.best_closing_90d_minor,
          snapshot.worst_closing_90d_minor,
          JSON.stringify(snapshot.learned_collection_rates),
          JSON.stringify(snapshot.summary),
          JSON.stringify(snapshot.daily_series),
          actor,
          idempotencyKey,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'cash_flow_snapshots',
          snapId,
          { snapshot, updated_at: nowIso },
          nowIso
        ),
      ];

      await runBatches(env.DB, stmts);
      return jsonResponse({ snapshot, updated_at: nowIso }, 200);
    });

    // 4. Cash-flow commitments CRUD (Rent, Loan Repayments, Utilities, Planned Purchases, Payroll, Tax, Refunds)
    router.get('/api/v2/cash-flow/commitments', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureCashFlowSchema(env.DB, env);
      const singleBranch = branchScope === '__consolidated__' ? null : branchScope;

      const res = await (singleBranch
        ? env.DB.prepare(
            `SELECT id, business_id, branch_id, direction, category, title, counterparty_name,
                    amount_minor, currency, cadence, start_date, end_date, due_day_of_month,
                    expense_or_liability_account_code, cash_account_code, probability_bps,
                    status, last_settled_date, last_journal_id, notes, created_at, updated_at
             FROM cash_flow_commitments
             WHERE business_id = ? AND (branch_id = ? OR branch_id = '*')
             ORDER BY status ASC, start_date ASC LIMIT 200`
          ).bind(businessId, singleBranch)
        : env.DB.prepare(
            `SELECT id, business_id, branch_id, direction, category, title, counterparty_name,
                    amount_minor, currency, cadence, start_date, end_date, due_day_of_month,
                    expense_or_liability_account_code, cash_account_code, probability_bps,
                    status, last_settled_date, last_journal_id, notes, created_at, updated_at
             FROM cash_flow_commitments
             WHERE business_id = ?
             ORDER BY status ASC, start_date ASC LIMIT 250`
          ).bind(businessId)
      )
        .all<CashFlowCommitmentRecord>()
        .catch(() => ({ results: [] as CashFlowCommitmentRecord[] }));

      return jsonResponse({ commitments: res.results || [] });
    });

    router.post('/api/v2/cash-flow/commitments', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureCashFlowSchema(env.DB, env);

      const body = await readJsonBody(request);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const rawBranch = cleanText(body.branch_id, 48);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, rawBranch, { allowStar: true });
      const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
      requirePermission(ctx, 'ledger.post', branchId === '*' ? undefined : branchId);

      const category = String(body.category || '').trim() as CashFlowCommitmentCategory;
      if (!VALID_COMMITMENT_CATEGORIES.has(category)) {
        throw new GuardError(400, 'INVALID_CATEGORY', `Invalid cash-flow category '${category}'.`);
      }

      const direction = body.direction === 'INFLOW' || category === 'OTHER_INFLOW' ? 'INFLOW' : 'OUTFLOW';
      const title = cleanText(body.title, 120);
      if (!title) {
        throw new GuardError(400, 'MISSING_TITLE', 'Commitment title is required.');
      }

      const amountMinor = Math.round(Number(body.amount_minor ?? 0));
      if (!Number.isFinite(amountMinor) || amountMinor < 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be a non-negative integer.');
      }

      const cadence = (cleanText(body.cadence, 24) || 'MONTHLY') as CashFlowCadence;
      if (!VALID_CADENCES.has(cadence)) {
        throw new GuardError(400, 'INVALID_CADENCE', `Invalid cadence '${cadence}'.`);
      }

      const startDate = cleanText(body.start_date, 10) || todayIsoDate();
      const endDate = cleanText(body.end_date, 10);
      const dueDayOfMonth =
        body.due_day_of_month !== undefined && body.due_day_of_month !== null
          ? Math.max(1, Math.min(31, Math.round(Number(body.due_day_of_month))))
          : null;
      const probabilityBps =
        body.probability_bps !== undefined
          ? Math.max(0, Math.min(10000, Math.round(Number(body.probability_bps))))
          : 10000;
      const status = (
        body.status === 'PAUSED' || body.status === 'SETTLED' || body.status === 'CANCELLED'
          ? body.status
          : 'ACTIVE'
      ) as CashFlowCommitmentRecord['status'];

      const requestedCommitmentId = cleanText(body.id, 64);
      const commitmentId = requestedCommitmentId || nextId('cfc');
      if (requestedCommitmentId) {
        const existing = await env.DB.prepare(
          `SELECT business_id, branch_id FROM cash_flow_commitments
           WHERE id = ? LIMIT 1`
        )
          .bind(requestedCommitmentId)
          .first<{ business_id: string; branch_id: string }>();
        if (existing && existing.business_id !== businessId) {
          throw new GuardError(404, 'NOT_FOUND', 'Cash-flow commitment not found.');
        }
        if (existing && branchId !== '*' && existing.branch_id !== branchId) {
          throw new GuardError(
            403,
            'FORBIDDEN',
            'A branch-scoped actor may only update commitments owned by that branch.'
          );
        }
      }
      const idempotencyKey = await scopeCashFlowIdempotencyKey(
        rawIdempotencyKey,
        businessId,
        branchId,
        'commitments:upsert',
        requestedCommitmentId || ''
      );
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const counterpartyName = cleanText(body.counterparty_name, 120);
      const currency = (cleanText(body.currency, 8) || 'KES').toUpperCase();
      const expAcct = cleanText(body.expense_or_liability_account_code, 24);
      const cashAcct = cleanText(body.cash_account_code, 24) || '1020';
      const notes = cleanText(body.notes, 280);

      await env.DB.prepare(
        `INSERT INTO cash_flow_commitments (
          id, business_id, branch_id, direction, category, title, counterparty_name,
          amount_minor, currency, cadence, start_date, end_date, due_day_of_month,
          expense_or_liability_account_code, cash_account_code, probability_bps,
          status, notes, idempotency_key, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          branch_id = excluded.branch_id,
          direction = excluded.direction,
          category = excluded.category,
          title = excluded.title,
          counterparty_name = excluded.counterparty_name,
          amount_minor = excluded.amount_minor,
          currency = excluded.currency,
          cadence = excluded.cadence,
          start_date = excluded.start_date,
          end_date = excluded.end_date,
          due_day_of_month = excluded.due_day_of_month,
          expense_or_liability_account_code = excluded.expense_or_liability_account_code,
          cash_account_code = excluded.cash_account_code,
          probability_bps = excluded.probability_bps,
          status = excluded.status,
          notes = excluded.notes,
          updated_at = excluded.updated_at
        WHERE cash_flow_commitments.business_id = excluded.business_id
          AND (cash_flow_commitments.branch_id = excluded.branch_id OR excluded.branch_id = '*')`
      )
        .bind(
          commitmentId,
          businessId,
          branchId,
          direction,
          category,
          title,
          counterpartyName,
          amountMinor,
          currency,
          cadence,
          startDate,
          endDate,
          dueDayOfMonth,
          expAcct,
          cashAcct,
          probabilityBps,
          status,
          notes,
          idempotencyKey,
          actor,
          nowIso,
          nowIso
        )
        .run();

      const saved = await env.DB.prepare(
        `SELECT id, business_id, branch_id, direction, category, title, counterparty_name,
                amount_minor, currency, cadence, start_date, end_date, due_day_of_month,
                expense_or_liability_account_code, cash_account_code, probability_bps,
                status, last_settled_date, last_journal_id, notes, created_at, updated_at
         FROM cash_flow_commitments
         WHERE id = ? AND business_id = ? AND branch_id = ? LIMIT 1`
      )
        .bind(commitmentId, businessId, branchId)
        .first<CashFlowCommitmentRecord>();

      if (!saved) {
        throw new GuardError(
          branchId === '*' ? 404 : 403,
          branchId === '*' ? 'NOT_FOUND' : 'FORBIDDEN',
          'Cash-flow commitment is not available in the selected scope.'
        );
      }
      const responsePayload = { commitment: saved };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'cash_flow_commitments',
          commitmentId,
          responsePayload,
          nowIso
        ),
      ]);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'CASH_FLOW_COMMITMENT_SAVE',
        entityType: 'cash_flow_commitment',
        entityId: commitmentId,
        actorUid: actor,
        actorRole: ctx.role,
        payload: { category, title, amountMinor, currency, cadence },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });

    // 5. Optional commitment settlement posting a balanced journal through src/shared/erpAccounting.ts + postJournal
    router.post('/api/v2/cash-flow/commitments/:id/settle', async ({ request, env, params }) => {
      try {
        const ctx = await requireBusiness(request, env);
        await ensureCashFlowSchema(env.DB, env);

        const body = await readJsonBody(request);
        const rawIdempotencyKey = requireIdempotencyKey(request, body);
        const businessId = resolveBusinessId(ctx, body.business_id);

        const commitment = await env.DB.prepare(
          `SELECT id, business_id, branch_id, direction, category, title, counterparty_name,
                  amount_minor, currency, cadence, start_date, end_date, due_day_of_month,
                  expense_or_liability_account_code, cash_account_code, probability_bps,
                  status, last_settled_date, last_journal_id, notes, created_at, updated_at
           FROM cash_flow_commitments
           WHERE id = ? AND business_id = ? LIMIT 1`
        )
          .bind(params.id, businessId)
          .first<CashFlowCommitmentRecord>();

        if (!commitment) {
          throw new GuardError(404, 'NOT_FOUND', 'Cash-flow commitment not found.');
        }

        const actorScope = resolveScopeBranch(ctx, null);
        if (commitment.branch_id === '*' && actorScope !== '__consolidated__') {
          throw new GuardError(
            403,
            'FORBIDDEN',
            'A consolidated commitment can only be settled by a consolidated-scope actor.'
          );
        }
        const branchId =
          commitment.branch_id === '*'
            ? resolveBranchId(ctx, undefined)
            : resolveBranchId(ctx, commitment.branch_id);
        requirePermission(ctx, 'ledger.post', branchId);
        const idempotencyKey = await scopeCashFlowIdempotencyKey(
          rawIdempotencyKey, businessId, branchId, 'commitments:settle', commitment.id
        );
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);
        const legalEntityId = resolveLegalEntityId(ctx, branchId);
        const entryDate = cleanText(body.entry_date, 10) || todayIsoDate();
        const amountMinor = Math.round(
          Number(body.amount_minor ?? commitment.amount_minor ?? 0)
        );
        if (amountMinor <= 0) {
          throw new GuardError(400, 'INVALID_AMOUNT', 'Settlement amount_minor must be positive.');
        }

        const journalId = nextId('jrn');
        const actor = effectiveActorUid(ctx);
        const journalInput = buildCashFlowCommitmentSettlementJournal({
          journalId,
          businessId,
          legalEntityId,
          branchId,
          entryDate,
          commitment,
          amountMinor,
          idempotencyKey,
          actorUid: actor,
        });

        const nowIso = new Date().toISOString();
        const nextStatus =
          body.mark_settled || commitment.cadence === 'ONE_OFF' ? 'SETTLED' : commitment.status;

        const updateCommitmentStmt = env.DB.prepare(
          `UPDATE cash_flow_commitments
           SET status = ?, last_settled_date = ?, last_journal_id = ?, updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(nextStatus, entryDate, journalId, nowIso, commitment.id, businessId, commitment.branch_id);

        await postJournal(env.DB, journalInput, idempotencyKey, {
          extraStatements: [updateCommitmentStmt],
        });

        const updatedCommitment: CashFlowCommitmentRecord = {
          ...commitment,
          status: nextStatus,
          last_settled_date: entryDate,
          last_journal_id: journalId,
          updated_at: nowIso,
        };
        const responsePayload = {
          commitment: updatedCommitment,
          journal_id: journalId,
        };

        await runBatches(env.DB, [
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'cash_flow_commitments',
            commitment.id,
            responsePayload,
            nowIso
          ),
        ]);

        return jsonResponse(responsePayload, 200);
      } catch (err) {
        rethrowDomainError(err);
      }
    });
  },
};
