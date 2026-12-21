import {
  FRAUD_RULE_DEFAULTS,
  buildAuditEvidencePack,
  resolveFraudThresholdPolicy,
} from '../../../src/shared/fraud/detectors.ts';
import type {
  FraudAlertRecord,
  FraudAlertStatus,
  FraudBusinessExpenseInput,
  FraudDatasetInput,
  FraudDetectedAlert,
  FraudDetectorKey,
  FraudDetectorRuleRecord,
  FraudEvidenceRecord,
  FraudJournalEntryInput,
  FraudPosAuditInput,
  FraudRuleKey,
  FraudRuleUnit,
  FraudSaleInput,
  FraudScanRunRecord,
  FraudSeverity,
  FraudShiftInput,
  FraudSkuDailyMarginInput,
  FraudStockAdjustmentInput,
  FraudSupplierInput,
  FraudSupplierInvoiceInput,
} from '../../../src/shared/fraud/types.ts';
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

const RULE_UNIT_MAP: Record<FraudRuleKey, FraudRuleUnit> = Object.fromEntries(
  FRAUD_RULE_DEFAULTS.map((r) => [r.key, r.unit])
) as Record<FraudRuleKey, FraudRuleUnit>;

const VALID_ALERT_STATUSES = new Set<FraudAlertStatus>([
  'open',
  'reviewed',
  'dismissed',
  'confirmed',
]);

const VALID_SEVERITIES = new Set<FraudSeverity>(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);

const VALID_DETECTORS = new Set<FraudDetectorKey>([
  'VOID_REFUND_SPIKE',
  'DISCOUNT_ABUSE',
  'CASH_VARIANCE_TREND',
  'UNUSUAL_STOCK_ADJUSTMENT',
  'DUPLICATE_SUPPLIER_INVOICE',
  'DUPLICATE_SUPPLIER',
  'SUSPICIOUS_BACKDATED_JOURNAL',
  'AFTER_HOURS_ACTIVITY',
  'ROUND_NUMBER_PATTERN',
  'SUDDEN_SKU_MARGIN_DROP',
]);

function requireFraudAlertBranchAccess(
  ctx: BusinessContext,
  branchId: string | null | undefined,
  requestedBranchId?: string | null
): string | null {
  const normalizedBranchId =
    branchId && branchId !== '*' && branchId !== '__consolidated__' ? branchId : null;
  if (normalizedBranchId) {
    requirePermission(ctx, 'reports.view', normalizedBranchId);
    return normalizedBranchId;
  }
  const branchScope = resolveScopeBranch(ctx, requestedBranchId);
  if (branchScope !== '__consolidated__') {
    throw new GuardError(404, 'ALERT_NOT_FOUND', 'Fraud alert not found for this business and branch.');
  }
  requirePermission(ctx, 'reports.view');
  return null;
}

async function ensureFraudSchema(
  db: Env['DB'],
  env?: RuntimeEnvironmentInput
): Promise<void> {
  await ensureModuleSchemaReady(db, env, {
    moduleName: 'fraud',
    requiredTables: ['fraud_detector_rules', 'fraud_alerts', 'fraud_scan_runs'],
    localBootstrap: async (targetDb) => {
      const ddl = [
    `CREATE TABLE IF NOT EXISTS fraud_detector_rules (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '*',
      rule_key TEXT NOT NULL CHECK (
        rule_key IN (
          'VOID_SPIKE_ZSCORE_X100', 'VOID_MIN_COUNT',
          'REFUND_SPIKE_ZSCORE_X100', 'REFUND_MIN_COUNT',
          'DISCOUNT_ABUSE_BPS', 'DISCOUNT_CASHIER_ZSCORE_X100',
          'CASH_VARIANCE_ABS_MINOR', 'CASH_VARIANCE_TREND_SHIFTS',
          'STOCK_ADJ_ZSCORE_X100', 'STOCK_ADJ_ABS_VALUE_MINOR',
          'DUP_SUPPLIER_NAME_SIM_BPS', 'JOURNAL_BACKDATE_DAYS',
          'BUSINESS_OPEN_HOUR', 'BUSINESS_CLOSE_HOUR',
          'ROUND_NUMBER_MOD_MINOR', 'ROUND_NUMBER_MIN_RATIO_BPS', 'ROUND_NUMBER_MIN_SAMPLE',
          'MARGIN_DROP_BPS', 'MARGIN_DROP_ZSCORE_X100'
        )
      ),
      value_int INTEGER NOT NULL CHECK (value_int >= 0),
      unit TEXT NOT NULL CHECK (unit IN ('bps', 'x100', 'count', 'minor', 'days', 'hour')),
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
    `CREATE INDEX IF NOT EXISTS idx_fraud_rules_lookup
      ON fraud_detector_rules (business_id, branch_id, rule_key, effective_from DESC)`,
    `CREATE TABLE IF NOT EXISTS fraud_alerts (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      detector_key TEXT NOT NULL CHECK (
        detector_key IN (
          'VOID_REFUND_SPIKE', 'DISCOUNT_ABUSE', 'CASH_VARIANCE_TREND',
          'UNUSUAL_STOCK_ADJUSTMENT', 'DUPLICATE_SUPPLIER_INVOICE', 'DUPLICATE_SUPPLIER',
          'SUSPICIOUS_BACKDATED_JOURNAL', 'AFTER_HOURS_ACTIVITY',
          'ROUND_NUMBER_PATTERN', 'SUDDEN_SKU_MARGIN_DROP'
        )
      ),
      fingerprint TEXT NOT NULL,
      severity TEXT NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
      risk_score INTEGER NOT NULL CHECK (risk_score >= 0 AND risk_score <= 100),
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      subject_type TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      subject_label TEXT NOT NULL,
      exposure_minor INTEGER NOT NULL DEFAULT 0,
      metric_value REAL NOT NULL DEFAULT 0,
      threshold_value REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'reviewed', 'dismissed', 'confirmed')),
      detected_at TEXT NOT NULL,
      window_start TEXT NOT NULL,
      window_end TEXT NOT NULL,
      reviewed_by TEXT,
      reviewed_at TEXT,
      resolution_note TEXT,
      evidence_count INTEGER NOT NULL DEFAULT 0,
      idempotency_key TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (business_id, fingerprint)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_fraud_alerts_inbox
      ON fraud_alerts (business_id, status, risk_score DESC, updated_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_fraud_alerts_detector
      ON fraud_alerts (business_id, detector_key, status, updated_at DESC)`,
    `CREATE TABLE IF NOT EXISTS fraud_alert_evidence (
      id TEXT PRIMARY KEY,
      alert_id TEXT NOT NULL,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT 'main',
      evidence_type TEXT NOT NULL,
      record_id TEXT NOT NULL,
      record_ref TEXT,
      occurred_at TEXT NOT NULL,
      actor_id TEXT,
      actor_name TEXT,
      amount_minor INTEGER NOT NULL DEFAULT 0,
      detail_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    )`,
    `CREATE INDEX IF NOT EXISTS idx_fraud_evidence_alert
      ON fraud_alert_evidence (business_id, alert_id, occurred_at DESC)`,
    `CREATE TABLE IF NOT EXISTS fraud_scan_runs (
      id TEXT PRIMARY KEY,
      business_id TEXT NOT NULL,
      branch_id TEXT NOT NULL DEFAULT '__consolidated__',
      as_of_date TEXT NOT NULL,
      lookback_days INTEGER NOT NULL DEFAULT 30,
      alerts_detected INTEGER NOT NULL DEFAULT 0,
      alerts_upserted INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL,
      run_by TEXT NOT NULL,
      idempotency_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (business_id, idempotency_key)
    )`,
    `CREATE INDEX IF NOT EXISTS idx_fraud_scan_runs_biz
      ON fraud_scan_runs (business_id, created_at DESC)`,
      ];
      for (const sql of ddl) {
        await targetDb.prepare(sql).run().catch(() => undefined);
      }
    },
  });
}

async function ensureDefaultFraudRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<FraudDetectorRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note,
              created_by, created_at, updated_at
       FROM fraud_detector_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 150`
    )
    .bind(businessId)
    .all<FraudDetectorRuleRecord>()
    .catch(() => ({ results: [] as FraudDetectorRuleRecord[] }));

  if ((existing.results || []).length > 0) {
    return existing.results;
  }

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = FRAUD_RULE_DEFAULTS.map((seed) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO fraud_detector_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `fdr_${seed.key.toLowerCase()}_${businessId}`,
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
       FROM fraud_detector_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 150`
    )
    .bind(businessId)
    .all<FraudDetectorRuleRecord>()
    .catch(() => ({ results: [] as FraudDetectorRuleRecord[] }));

  return reloaded.results || [];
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

async function deterministicAlertId(businessId: string, fingerprint: string): Promise<string> {
  const data = new TextEncoder().encode(`${businessId}::${fingerprint}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  const bytes = Array.from(new Uint8Array(digest)).slice(0, 12);
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `fa_${hex}`;
}

export const fraudDetectionModule: WorkerModule = {
  name: 'fraud',
  register(router) {
    // 1. Adjustable effective-dated detector threshold rules
    router.get('/api/v2/fraud/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureFraudSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();

      const rules = await ensureDefaultFraudRulesSeeded(
        env.DB,
        businessId,
        effectiveActorUid(ctx)
      );
      const policy = resolveFraudThresholdPolicy(rules, {
        business_id: businessId,
        branch_id: branchScope === '__consolidated__' ? 'main' : branchScope,
        as_of_date: asOfDate,
      });

      return jsonResponse({
        rules,
        policy,
        as_of_date: asOfDate,
        branch_id: branchScope,
      });
    });

    router.post('/api/v2/fraud/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureFraudSchema(env.DB, env);

      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const rawBranch = cleanText(body.branch_id, 48);
      const resolvedBranchScope = resolveScopeBranch(ctx, rawBranch);
      const branchId = resolvedBranchScope === '__consolidated__' ? '*' : resolvedBranchScope;
      requirePermission(ctx, 'branches.manage', branchId === '*' ? undefined : branchId);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const ruleKey = String(body.rule_key || '').trim() as FraudRuleKey;
      if (!(ruleKey in RULE_UNIT_MAP)) {
        throw new GuardError(
          400,
          'INVALID_RULE_KEY',
          `Unsupported fraud detector rule '${ruleKey}'.`
        );
      }

      let valueInt = Math.max(0, Math.round(Number(body.value_int ?? 0)));
      if (ruleKey === 'BUSINESS_OPEN_HOUR' || ruleKey === 'BUSINESS_CLOSE_HOUR') {
        valueInt = Math.min(23, Math.max(0, valueInt));
      }
      if (ruleKey === 'ROUND_NUMBER_MOD_MINOR') {
        valueInt = Math.max(100, valueInt);
      }

      const effectiveFrom = cleanText(body.effective_from, 10) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === 0 || body.active === false ? 0 : 1;
      const note = cleanText(body.note, 280);
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const ruleId = nextId('fdr');

      const stmt = env.DB.prepare(
        `INSERT INTO fraud_detector_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note,
          created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
          value_int = excluded.value_int,
          effective_to = excluded.effective_to,
          verification_status = excluded.verification_status,
          active = excluded.active,
          note = COALESCE(excluded.note, fraud_detector_rules.note),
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
        active,
        note,
        actor,
        nowIso,
        nowIso
      );

      await runBatches(env.DB, [stmt]);
      const rules = await ensureDefaultFraudRulesSeeded(env.DB, businessId, actor);
      const policy = resolveFraudThresholdPolicy(rules, {
        business_id: businessId,
        branch_id: branchId === '*' ? 'main' : branchId,
        as_of_date: effectiveFrom,
      });

      const responsePayload = { rules, policy };

      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'fraud_detector_rules',
          `${branchId}:${ruleKey}:${effectiveFrom}`,
          responsePayload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        eventType: 'FRAUD_RULE_UPSERT',
        entityType: 'fraud_detector_rule',
        entityId: `${branchId}:${ruleKey}`,
        actorUid: actor,
        actorRole: ctx.role,
        payload: {
          rule_key: ruleKey,
          value_int: valueInt,
          effective_from: effectiveFrom,
          verification_status: verificationStatus,
          active,
        },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });

    // 2. Bounded dataset endpoint for client Web Worker (ZERO heavy maths in Worker)
    router.get('/api/v2/fraud/inputs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      // Expected cash and variance are restricted to till.variance_view holders (blind-close rule).
      const canSeeCashVariance = evaluatePermission(ctx, 'till.variance_view', branchScope === '__consolidated__' ? undefined : branchScope).allowed;
      await ensureFraudSchema(env.DB, env);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || todayIsoDate();
      const lookbackDays = Math.max(
        7,
        Math.min(90, Math.round(Number(url.searchParams.get('lookback_days') || 30)))
      );
      const tzParam = url.searchParams.get('tz_offset');
      const tzOffsetMinutes =
        tzParam !== null && Number.isFinite(Number(tzParam))
          ? Math.max(-720, Math.min(840, Math.round(Number(tzParam))))
          : 180; // Kenya EAT (UTC+3)

      const historyFrom = addDaysIso(asOfDate, -lookbackDays);
      const marginFrom = addDaysIso(asOfDate, -(lookbackDays + 30));
      const singleBranch = branchScope === '__consolidated__' ? null : branchScope;
      const actor = effectiveActorUid(ctx);

      const rules = await ensureDefaultFraudRulesSeeded(env.DB, businessId, actor);
      const policy = resolveFraudThresholdPolicy(rules, {
        business_id: businessId,
        branch_id: singleBranch || 'main',
        as_of_date: asOfDate,
      });

      const [
        salesRes,
        posAuditRes,
        shiftsRes,
        invMovRes,
        stocktakeRes,
        apBillsRes,
        supInvRes,
        suppliersRes,
        journalsRes,
        expensesRes,
        skuDailyRes,
      ] = await Promise.all([
        (singleBranch
          ? env.DB.prepare(
              `SELECT id, COALESCE(branch_id, 'main') AS branch_id, receipt_no, sale_date,
                      COALESCE(created_at, sale_date || 'T12:00:00Z') AS created_at,
                      rcpt_ty_cd, rfd_rsn_cd, credit_note_of_receipt_id, payment_method,
                      discount_amount_minor, total_minor, profit_minor,
                      cashier_id, cashier_name, note
               FROM vendor_sales
               WHERE business_id = ? AND branch_id = ? AND deleted_at IS NULL
                 AND sale_date >= ? AND sale_date <= ?
               ORDER BY sale_date DESC, created_at DESC LIMIT 250`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT id, COALESCE(branch_id, 'main') AS branch_id, receipt_no, sale_date,
                      COALESCE(created_at, sale_date || 'T12:00:00Z') AS created_at,
                      rcpt_ty_cd, rfd_rsn_cd, credit_note_of_receipt_id, payment_method,
                      discount_amount_minor, total_minor, profit_minor,
                      cashier_id, cashier_name, note
               FROM vendor_sales
               WHERE business_id = ? AND deleted_at IS NULL
                 AND sale_date >= ? AND sale_date <= ?
               ORDER BY sale_date DESC, created_at DESC LIMIT 250`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<FraudSaleInput>()
          .catch(() => ({ results: [] as FraudSaleInput[] })),

        // pos_audit_events has tenant_id but no branch_id. Attribute events through
        // their owning register shift; branch-scoped staff must not receive unattributed
        // events or events from another branch.
        (singleBranch
          ? env.DB.prepare(
              `SELECT pae.id, rs.branch_id, pae.shift_id, pae.event_type, pae.sku_id, pae.sku_name, pae.qty,
                      CAST(ROUND(COALESCE(pae.original_amount, 0) * 100) AS INTEGER) AS original_amount_minor,
                      CAST(ROUND(COALESCE(pae.adjusted_amount, 0) * 100) AS INTEGER) AS adjusted_amount_minor,
                      CAST(ROUND(COALESCE(pae.delta_amount, 0) * 100) AS INTEGER) AS delta_amount_minor,
                      pae.receipt_no, pae.reason, pae.staff_id, pae.staff_name, pae.created_at
               FROM pos_audit_events pae
               JOIN register_shifts rs ON rs.tenant_id = pae.tenant_id AND rs.id = pae.shift_id
               WHERE pae.tenant_id = ? AND rs.branch_id = ? AND pae.created_at >= ?
               ORDER BY pae.created_at DESC LIMIT 250`
            ).bind(businessId, singleBranch, `${historyFrom}T00:00:00`)
          : env.DB.prepare(
              `SELECT pae.id, COALESCE(rs.branch_id, 'main') AS branch_id, pae.shift_id, pae.event_type, pae.sku_id, pae.sku_name, pae.qty,
                      CAST(ROUND(COALESCE(pae.original_amount, 0) * 100) AS INTEGER) AS original_amount_minor,
                      CAST(ROUND(COALESCE(pae.adjusted_amount, 0) * 100) AS INTEGER) AS adjusted_amount_minor,
                      CAST(ROUND(COALESCE(pae.delta_amount, 0) * 100) AS INTEGER) AS delta_amount_minor,
                      pae.receipt_no, pae.reason, pae.staff_id, pae.staff_name, pae.created_at
               FROM pos_audit_events pae
               LEFT JOIN register_shifts rs ON rs.tenant_id = pae.tenant_id AND rs.id = pae.shift_id
               WHERE pae.tenant_id = ? AND pae.created_at >= ?
               ORDER BY pae.created_at DESC LIMIT 250`
            ).bind(businessId, `${historyFrom}T00:00:00`)
        )
          .all<FraudPosAuditInput>()
          .catch(() => ({ results: [] as FraudPosAuditInput[] })),

        // Note: existing register_shifts uses tenant_id & REAL KES cash columns.
        (singleBranch
          ? env.DB.prepare(
              `SELECT id, COALESCE(branch_id, 'main') AS branch_id, register_name, z_report_seq,
                      status, opened_by_id, opened_by_name, closed_by_id, closed_by_name,
                      opened_at, closed_at,
                      CAST(ROUND(COALESCE(expected_cash_kes, 0) * 100) AS INTEGER) AS expected_cash_minor,
                      CAST(ROUND(COALESCE(declared_cash_kes, 0) * 100) AS INTEGER) AS declared_cash_minor,
                      CAST(ROUND(COALESCE(cash_variance_kes, 0) * 100) AS INTEGER) AS cash_variance_minor
               FROM register_shifts
               WHERE tenant_id = ? AND COALESCE(branch_id, 'main') = ? AND opened_at >= ?
               ORDER BY opened_at DESC LIMIT 120`
            ).bind(businessId, singleBranch, `${historyFrom}T00:00:00`)
          : env.DB.prepare(
              `SELECT id, COALESCE(branch_id, 'main') AS branch_id, register_name, z_report_seq,
                      status, opened_by_id, opened_by_name, closed_by_id, closed_by_name,
                      opened_at, closed_at,
                      CAST(ROUND(COALESCE(expected_cash_kes, 0) * 100) AS INTEGER) AS expected_cash_minor,
                      CAST(ROUND(COALESCE(declared_cash_kes, 0) * 100) AS INTEGER) AS declared_cash_minor,
                      CAST(ROUND(COALESCE(cash_variance_kes, 0) * 100) AS INTEGER) AS cash_variance_minor
               FROM register_shifts
               WHERE tenant_id = ? AND opened_at >= ?
               ORDER BY opened_at DESC LIMIT 120`
            ).bind(businessId, `${historyFrom}T00:00:00`)
        )
          .all<FraudShiftInput>()
          .catch(() => ({ results: [] as FraudShiftInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, sku_id, sku_id AS sku_name,
                      'inventory_movement' AS source, movement_type, movement_date,
                      qty_delta, unit_cost_minor,
                      CASE WHEN ABS(total_cost_minor) > 0 THEN ABS(total_cost_minor)
                           ELSE ABS(variance_minor) + ABS(nrv_writedown_minor) + ABS(impairment_minor)
                      END AS total_value_minor,
                      reason_code, reason_note, created_by AS actor_id, NULL AS actor_name, created_at
               FROM inventory_movements
               WHERE business_id = ? AND branch_id = ?
                 AND movement_type IN ('ADJUSTMENT', 'WRITE_DOWN_NRV', 'IMPAIRMENT')
                 AND movement_date >= ? AND movement_date <= ?
               ORDER BY movement_date DESC, created_at DESC LIMIT 200`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT id, branch_id, sku_id, sku_id AS sku_name,
                      'inventory_movement' AS source, movement_type, movement_date,
                      qty_delta, unit_cost_minor,
                      CASE WHEN ABS(total_cost_minor) > 0 THEN ABS(total_cost_minor)
                           ELSE ABS(variance_minor) + ABS(nrv_writedown_minor) + ABS(impairment_minor)
                      END AS total_value_minor,
                      reason_code, reason_note, created_by AS actor_id, NULL AS actor_name, created_at
               FROM inventory_movements
               WHERE business_id = ?
                 AND movement_type IN ('ADJUSTMENT', 'WRITE_DOWN_NRV', 'IMPAIRMENT')
                 AND movement_date >= ? AND movement_date <= ?
               ORDER BY movement_date DESC, created_at DESC LIMIT 200`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<FraudStockAdjustmentInput>()
          .catch(() => ({ results: [] as FraudStockAdjustmentInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT l.id, s.branch_id, l.sku_id, l.sku_name,
                      'stocktake_line' AS source, 'STOCKTAKE_VARIANCE' AS movement_type,
                      s.count_date AS movement_date,
                      l.variance_qty AS qty_delta, l.system_unit_cost_minor AS unit_cost_minor,
                      ABS(l.variance_minor) AS total_value_minor,
                      l.reason_code, l.reason_note,
                      l.counted_by AS actor_id, NULL AS actor_name,
                      COALESCE(l.counted_at, s.created_at) AS created_at
               FROM stocktake_lines l
               JOIN stocktake_sessions s ON s.business_id = l.business_id AND s.id = l.session_id
               WHERE l.business_id = ? AND s.branch_id = ? AND l.variance_qty != 0
                 AND s.count_date >= ? AND s.count_date <= ?
               ORDER BY s.count_date DESC LIMIT 150`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT l.id, s.branch_id, l.sku_id, l.sku_name,
                      'stocktake_line' AS source, 'STOCKTAKE_VARIANCE' AS movement_type,
                      s.count_date AS movement_date,
                      l.variance_qty AS qty_delta, l.system_unit_cost_minor AS unit_cost_minor,
                      ABS(l.variance_minor) AS total_value_minor,
                      l.reason_code, l.reason_note,
                      l.counted_by AS actor_id, NULL AS actor_name,
                      COALESCE(l.counted_at, s.created_at) AS created_at
               FROM stocktake_lines l
               JOIN stocktake_sessions s ON s.business_id = l.business_id AND s.id = l.session_id
               WHERE l.business_id = ? AND l.variance_qty != 0
                 AND s.count_date >= ? AND s.count_date <= ?
               ORDER BY s.count_date DESC LIMIT 150`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<FraudStockAdjustmentInput>()
          .catch(() => ({ results: [] as FraudStockAdjustmentInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT b.id, b.branch_id, 'ap_bill' AS source, b.supplier_id,
                      COALESCE(s.name, b.supplier_id) AS supplier_name,
                      s.kra_pin AS supplier_kra_pin,
                      b.bill_no AS invoice_no, b.bill_date AS invoice_date,
                      b.total_minor, b.status, b.created_by, b.created_at
               FROM ap_bills b
               LEFT JOIN ap_suppliers s ON s.business_id = b.business_id AND s.id = b.supplier_id
               WHERE b.business_id = ? AND b.branch_id = ? AND b.bill_date >= ? AND b.bill_date <= ?
               ORDER BY b.bill_date DESC, b.created_at DESC LIMIT 200`
            ).bind(businessId, singleBranch, marginFrom, asOfDate)
          : env.DB.prepare(
              `SELECT b.id, b.branch_id, 'ap_bill' AS source, b.supplier_id,
                      COALESCE(s.name, b.supplier_id) AS supplier_name,
                      s.kra_pin AS supplier_kra_pin,
                      b.bill_no AS invoice_no, b.bill_date AS invoice_date,
                      b.total_minor, b.status, b.created_by, b.created_at
               FROM ap_bills b
               LEFT JOIN ap_suppliers s ON s.business_id = b.business_id AND s.id = b.supplier_id
               WHERE b.business_id = ? AND b.bill_date >= ? AND b.bill_date <= ?
               ORDER BY b.bill_date DESC, b.created_at DESC LIMIT 200`
            ).bind(businessId, marginFrom, asOfDate)
        )
          .all<FraudSupplierInvoiceInput>()
          .catch(() => ({ results: [] as FraudSupplierInvoiceInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, 'supplier_invoice' AS source, NULL AS supplier_id,
                      supplier_name, supplier_kra_pin, invoice_no, invoice_date,
                      total_minor, approval_status AS status, created_by_uid AS created_by, created_at
               FROM supplier_invoices
               WHERE business_id = ? AND branch_id = ? AND invoice_date >= ? AND invoice_date <= ?
               ORDER BY invoice_date DESC, created_at DESC LIMIT 200`
            ).bind(businessId, singleBranch, marginFrom, asOfDate)
          : env.DB.prepare(
              `SELECT id, branch_id, 'supplier_invoice' AS source, NULL AS supplier_id,
                      supplier_name, supplier_kra_pin, invoice_no, invoice_date,
                      total_minor, approval_status AS status, created_by_uid AS created_by, created_at
               FROM supplier_invoices
               WHERE business_id = ? AND invoice_date >= ? AND invoice_date <= ?
               ORDER BY invoice_date DESC, created_at DESC LIMIT 200`
            ).bind(businessId, marginFrom, asOfDate)
        )
          .all<FraudSupplierInvoiceInput>()
          .catch(() => ({ results: [] as FraudSupplierInvoiceInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, name, phone, email, kra_pin,
                      mpesa_paybill, mpesa_till, mpesa_account_no, status, created_at
               FROM ap_suppliers
               WHERE business_id = ? AND branch_id = ?
               ORDER BY created_at DESC LIMIT 200`
            ).bind(businessId, singleBranch)
          : env.DB.prepare(
              `SELECT id, branch_id, name, phone, email, kra_pin,
                      mpesa_paybill, mpesa_till, mpesa_account_no, status, created_at
               FROM ap_suppliers
               WHERE business_id = ?
               ORDER BY created_at DESC LIMIT 200`
            ).bind(businessId)
        )
          .all<FraudSupplierInput>()
          .catch(() => ({ results: [] as FraudSupplierInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, COALESCE(branch_id, 'main') AS branch_id, entry_date, period_ym,
                      source_type, source_id, memo,
                      CASE WHEN COALESCE(total_debit_minor, 0) > 0 THEN total_debit_minor
                           ELSE CAST(ROUND(COALESCE(total_debit_kes, 0) * 100) AS INTEGER)
                      END AS total_debit_minor,
                      CASE WHEN COALESCE(total_credit_minor, 0) > 0 THEN total_credit_minor
                           ELSE CAST(ROUND(COALESCE(total_credit_kes, 0) * 100) AS INTEGER)
                      END AS total_credit_minor,
                      entry_kind, is_suspense, created_by, created_at
               FROM journal_entries
               WHERE business_id = ? AND COALESCE(branch_id, 'main') = ? AND created_at >= ?
               ORDER BY created_at DESC LIMIT 250`
            ).bind(businessId, singleBranch, `${historyFrom}T00:00:00`)
          : env.DB.prepare(
              `SELECT id, COALESCE(branch_id, 'main') AS branch_id, entry_date, period_ym,
                      source_type, source_id, memo,
                      CASE WHEN COALESCE(total_debit_minor, 0) > 0 THEN total_debit_minor
                           ELSE CAST(ROUND(COALESCE(total_debit_kes, 0) * 100) AS INTEGER)
                      END AS total_debit_minor,
                      CASE WHEN COALESCE(total_credit_minor, 0) > 0 THEN total_credit_minor
                           ELSE CAST(ROUND(COALESCE(total_credit_kes, 0) * 100) AS INTEGER)
                      END AS total_credit_minor,
                      entry_kind, is_suspense, created_by, created_at
               FROM journal_entries
               WHERE business_id = ? AND created_at >= ?
               ORDER BY created_at DESC LIMIT 250`
            ).bind(businessId, `${historyFrom}T00:00:00`)
        )
          .all<FraudJournalEntryInput>()
          .catch(() => ({ results: [] as FraudJournalEntryInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT id, branch_id, expense_date, title, payee_name, total_minor,
                      approval_status, submitted_by_uid, created_at
               FROM business_expenses
               WHERE business_id = ? AND branch_id = ? AND expense_date >= ? AND expense_date <= ?
               ORDER BY expense_date DESC LIMIT 200`
            ).bind(businessId, singleBranch, historyFrom, asOfDate)
          : env.DB.prepare(
              `SELECT id, branch_id, expense_date, title, payee_name, total_minor,
                      approval_status, submitted_by_uid, created_at
               FROM business_expenses
               WHERE business_id = ? AND expense_date >= ? AND expense_date <= ?
               ORDER BY expense_date DESC LIMIT 200`
            ).bind(businessId, historyFrom, asOfDate)
        )
          .all<FraudBusinessExpenseInput>()
          .catch(() => ({ results: [] as FraudBusinessExpenseInput[] })),

        (singleBranch
          ? env.DB.prepare(
              `SELECT branch_id, business_date, sku_id, sku_name, category,
                      qty_sold, revenue_minor, cogs_minor, gross_profit_minor
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND branch_id = ? AND business_date >= ? AND business_date <= ?
               ORDER BY business_date DESC LIMIT 250`
            ).bind(businessId, singleBranch, marginFrom, asOfDate)
          : env.DB.prepare(
              `SELECT branch_id, business_date, sku_id, sku_name, category,
                      qty_sold, revenue_minor, cogs_minor, gross_profit_minor
               FROM daily_sku_branch_summary
               WHERE business_id = ? AND business_date >= ? AND business_date <= ?
               ORDER BY business_date DESC LIMIT 250`
            ).bind(businessId, marginFrom, asOfDate)
        )
          .all<FraudSkuDailyMarginInput>()
          .catch(() => ({ results: [] as FraudSkuDailyMarginInput[] })),
      ]);

      const dataset: FraudDatasetInput = {
        business_id: businessId,
        branch_id: branchScope,
        as_of_date: asOfDate,
        lookback_days: lookbackDays,
        timezone_offset_minutes: tzOffsetMinutes,
        sales: salesRes.results || [],
        pos_audit_events: posAuditRes.results || [],
        shifts: canSeeCashVariance ? shiftsRes.results || [] : [],
        stock_adjustments: [
          ...(invMovRes.results || []),
          ...(stocktakeRes.results || []),
        ],
        supplier_invoices: [
          ...(apBillsRes.results || []),
          ...(supInvRes.results || []),
        ],
        suppliers: suppliersRes.results || [],
        journals: journalsRes.results || [],
        expenses: expensesRes.results || [],
        sku_daily_metrics: skuDailyRes.results || [],
      };

      return jsonResponse({
        dataset,
        rules,
        policy,
      });
    });

    // 3. Persist client-computed Fraud & Anomaly scan alerts + evidence rows
    router.post('/api/v2/fraud/runs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      await ensureFraudSchema(env.DB, env);

      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveScopeBranch(ctx, body.branch_id);
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const scopedIdempotencyKey = `${branchScope}:${idempotencyKey}`;

      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) return jsonResponse(replay, 200);
      const asOfDate = cleanText(body.as_of_date, 10) || todayIsoDate();
      const lookbackDays = Math.max(
        7,
        Math.min(90, Math.round(Number(body.lookback_days || 30)))
      );
      const incomingAlertsRaw = Array.isArray(body.alerts)
        ? (body.alerts as FraudDetectedAlert[])
        : [];
      const incomingAlerts = incomingAlertsRaw.slice(0, 100);
      const summaryInput =
        body.summary && typeof body.summary === 'object' ? body.summary : {};

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const runId = nextId('fdr_run');

      const stmts: D1Statement[] = [];
      let alertsUpserted = 0;

      // Resolve existing fingerprints in one bounded read instead of one read per alert.
      const fingerprints = [...new Set(
        incomingAlerts
          .filter((a) => a && VALID_DETECTORS.has(a.detector_key) && VALID_SEVERITIES.has(a.severity) && a.fingerprint && a.title)
          .map((a) => String(a.fingerprint).slice(0, 180))
      )];
      const existingAlertsByFingerprint = new Map<string, { branch_id: string }>();
      if (fingerprints.length > 0) {
        const fingerprintChunks: string[][] = [];
        for (let i = 0; i < fingerprints.length; i += 90) {
          fingerprintChunks.push(fingerprints.slice(i, i + 90));
        }
        const existingResults = await Promise.all(
          fingerprintChunks.map((chunk) =>
            env.DB.prepare(
              `SELECT fingerprint, branch_id
               FROM fraud_alerts
               WHERE business_id = ? AND fingerprint IN (${chunk.map(() => '?').join(', ')})`
            )
              .bind(businessId, ...chunk)
              .all<{ fingerprint: string; branch_id: string }>()
          )
        );
        for (const existingRes of existingResults) {
          for (const row of existingRes.results || []) {
            existingAlertsByFingerprint.set(row.fingerprint, { branch_id: row.branch_id });
          }
        }
      }

      for (const a of incomingAlerts) {
        if (
          !a ||
          !VALID_DETECTORS.has(a.detector_key) ||
          !VALID_SEVERITIES.has(a.severity) ||
          !a.fingerprint ||
          !a.title
        ) {
          continue;
        }
        const fingerprint = String(a.fingerprint).slice(0, 180);
        const alertId = await deterministicAlertId(businessId, fingerprint);
        let alertBranch: string;
        if (branchScope === '__consolidated__') {
          alertBranch =
            !a.branch_id || a.branch_id === '__consolidated__' || a.branch_id === '*'
              ? 'main'
              : resolveBranchId(ctx, a.branch_id);
        } else {
          if (a.branch_id === '__consolidated__' || a.branch_id === '*') {
            throw new GuardError(403, 'FORBIDDEN', 'Branch-scoped fraud runs cannot write consolidated alerts.');
          }
          alertBranch = a.branch_id ? resolveBranchId(ctx, a.branch_id) : branchScope;
          if (alertBranch !== branchScope) {
            throw new GuardError(403, 'FORBIDDEN', 'Fraud alert branch is outside the requested branch scope.');
          }
        }
        const existingAlert = existingAlertsByFingerprint.get(fingerprint);
        if (
          existingAlert &&
          branchScope !== '__consolidated__' &&
          existingAlert.branch_id !== alertBranch
        ) {
          throw new GuardError(404, 'ALERT_NOT_FOUND', 'Fraud alert not found for this business and branch.');
        }

        const riskScore = Math.max(0, Math.min(100, Math.round(Number(a.risk_score || 0))));
        const exposureMinor = Math.max(0, Math.round(Number(a.exposure_minor || 0)));
        const evidenceList = Array.isArray(a.evidence) ? a.evidence.slice(0, 30) : [];

        stmts.push(
          env.DB.prepare(
            `INSERT INTO fraud_alerts (
              id, business_id, branch_id, detector_key, fingerprint, severity, risk_score,
              title, summary, subject_type, subject_id, subject_label, exposure_minor,
              metric_value, threshold_value, status, detected_at, window_start, window_end,
              evidence_count, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, fingerprint) DO UPDATE SET
              branch_id = excluded.branch_id,
              severity = excluded.severity,
              risk_score = excluded.risk_score,
              title = excluded.title,
              summary = excluded.summary,
              exposure_minor = excluded.exposure_minor,
              metric_value = excluded.metric_value,
              threshold_value = excluded.threshold_value,
              detected_at = excluded.detected_at,
              window_start = excluded.window_start,
              window_end = excluded.window_end,
              evidence_count = excluded.evidence_count,
              idempotency_key = excluded.idempotency_key,
              updated_at = excluded.updated_at
            WHERE ? = '__consolidated__' OR fraud_alerts.branch_id = excluded.branch_id`
          ).bind(
            alertId,
            businessId,
            alertBranch,
            a.detector_key,
            fingerprint,
            a.severity,
            riskScore,
            String(a.title).slice(0, 220),
            String(a.summary || '').slice(0, 800),
            String(a.subject_type || 'record').slice(0, 60),
            String(a.subject_id || alertId).slice(0, 120),
            String(a.subject_label || a.subject_id || 'Subject').slice(0, 180),
            exposureMinor,
            Number(a.metric_value || 0),
            Number(a.threshold_value || 0),
            nowIso,
            String(a.window_start || asOfDate).slice(0, 10),
            String(a.window_end || asOfDate).slice(0, 10),
            evidenceList.length,
            idempotencyKey,
            nowIso,
            nowIso,
            branchScope
          )
        );

        stmts.push(
          env.DB.prepare(
            `DELETE FROM fraud_alert_evidence
             WHERE business_id = ? AND alert_id = ?
               AND (? = '__consolidated__' OR branch_id = ?)`
          ).bind(businessId, alertId, branchScope, alertBranch)
        );

        evidenceList.forEach((ev, idx) => {
          const evBranch =
            !ev.branch_id || ev.branch_id === '__consolidated__'
              ? alertBranch
              : resolveBranchId(ctx, ev.branch_id);
          if (branchScope !== '__consolidated__' && evBranch !== alertBranch) {
            throw new GuardError(403, 'FORBIDDEN', 'Fraud evidence branch does not match its alert branch.');
          }
          stmts.push(
            env.DB.prepare(
              `INSERT INTO fraud_alert_evidence (
                id, alert_id, business_id, branch_id, evidence_type, record_id, record_ref,
                occurred_at, actor_id, actor_name, amount_minor, detail_json, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              `${alertId}_ev_${idx + 1}`,
              alertId,
              businessId,
              evBranch,
              String(ev.evidence_type || 'record').slice(0, 64),
              String(ev.record_id || `rec_${idx + 1}`).slice(0, 120),
              ev.record_ref ? String(ev.record_ref).slice(0, 120) : null,
              String(ev.occurred_at || nowIso).slice(0, 40),
              ev.actor_id ? String(ev.actor_id).slice(0, 120) : null,
              ev.actor_name ? String(ev.actor_name).slice(0, 120) : null,
              Math.round(Number(ev.amount_minor || 0)),
              JSON.stringify(ev.detail || {}),
              nowIso
            )
          );
        });

        alertsUpserted += 1;
      }

      const runRecord: FraudScanRunRecord = {
        id: runId,
        business_id: businessId,
        branch_id: branchScope,
        as_of_date: asOfDate,
        lookback_days: lookbackDays,
        alerts_detected: incomingAlertsRaw.length,
        alerts_upserted: alertsUpserted,
        summary_json: JSON.stringify(summaryInput),
        run_by: actor,
        created_at: nowIso,
      };

      stmts.push(
        env.DB.prepare(
          `INSERT INTO fraud_scan_runs (
            id, business_id, branch_id, as_of_date, lookback_days,
            alerts_detected, alerts_upserted, summary_json, run_by,
            idempotency_key, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          runId,
          businessId,
          branchScope,
          asOfDate,
          lookbackDays,
          runRecord.alerts_detected,
          alertsUpserted,
          runRecord.summary_json,
          actor,
          idempotencyKey,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);

      const alertsRes = branchScope === '__consolidated__'
        ? await env.DB.prepare(
            `SELECT id, business_id, branch_id, detector_key, fingerprint, severity, risk_score,
                    title, summary, subject_type, subject_id, subject_label, exposure_minor,
                    metric_value, threshold_value, status, detected_at, window_start, window_end,
                    reviewed_by, reviewed_at, resolution_note, evidence_count, created_at, updated_at
             FROM fraud_alerts
             WHERE business_id = ?
             ORDER BY
               CASE status WHEN 'open' THEN 0 WHEN 'reviewed' THEN 1 WHEN 'confirmed' THEN 2 ELSE 3 END ASC,
               risk_score DESC, exposure_minor DESC, updated_at DESC
             LIMIT 100`
          ).bind(businessId).all<FraudAlertRecord>()
        : await env.DB.prepare(
            `SELECT id, business_id, branch_id, detector_key, fingerprint, severity, risk_score,
                    title, summary, subject_type, subject_id, subject_label, exposure_minor,
                    metric_value, threshold_value, status, detected_at, window_start, window_end,
                    reviewed_by, reviewed_at, resolution_note, evidence_count, created_at, updated_at
             FROM fraud_alerts
             WHERE business_id = ? AND branch_id = ?
             ORDER BY
               CASE status WHEN 'open' THEN 0 WHEN 'reviewed' THEN 1 WHEN 'confirmed' THEN 2 ELSE 3 END ASC,
               risk_score DESC, exposure_minor DESC, updated_at DESC
             LIMIT 100`
          ).bind(businessId, branchScope).all<FraudAlertRecord>();

      const responsePayload = {
        run: runRecord,
        alerts_upserted: alertsUpserted,
        alerts: alertsRes.results || [],
      };

      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'fraud_scan_runs',
          runId,
          responsePayload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchScope === '__consolidated__' ? 'main' : branchScope,
        eventType: 'FRAUD_SCAN_RECORDED',
        entityType: 'fraud_scan_run',
        entityId: runId,
        actorUid: actor,
        actorRole: ctx.role,
        payload: {
          as_of_date: asOfDate,
          lookback_days: lookbackDays,
          alerts_detected: runRecord.alerts_detected,
          alerts_upserted: alertsUpserted,
        },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 201);
    });

    // 4. Ranked Alert Inbox
    router.get('/api/v2/fraud/alerts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchParam = url.searchParams.get('branch_id');
      const branchScope = resolveScopeBranch(ctx, branchParam);
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureFraudSchema(env.DB, env);
      const singleBranch =
        branchScope && branchScope !== '__consolidated__' ? branchScope : null;

      const statusParam = cleanText(url.searchParams.get('status'), 24);
      const statusFilter =
        statusParam && VALID_ALERT_STATUSES.has(statusParam as FraudAlertStatus)
          ? (statusParam as FraudAlertStatus)
          : null;

      const severityParam = cleanText(url.searchParams.get('severity'), 16);
      const severityFilter =
        severityParam && VALID_SEVERITIES.has(severityParam as FraudSeverity)
          ? (severityParam as FraudSeverity)
          : null;

      const detectorParam = cleanText(url.searchParams.get('detector_key'), 48);
      const detectorFilter =
        detectorParam && VALID_DETECTORS.has(detectorParam as FraudDetectorKey)
          ? (detectorParam as FraudDetectorKey)
          : null;

      const limit = Math.max(1, Math.min(100, Math.round(Number(url.searchParams.get('limit') || 60))));

      const clauses: string[] = ['business_id = ?'];
      const binds: unknown[] = [businessId];
      if (singleBranch) {
        clauses.push('branch_id = ?');
        binds.push(singleBranch);
      }
      if (statusFilter) {
        clauses.push('status = ?');
        binds.push(statusFilter);
      }
      if (severityFilter) {
        clauses.push('severity = ?');
        binds.push(severityFilter);
      }
      if (detectorFilter) {
        clauses.push('detector_key = ?');
        binds.push(detectorFilter);
      }

      const [alertsRes, countsRes, runsRes] = await Promise.all([
        env.DB.prepare(
          `SELECT id, business_id, branch_id, detector_key, fingerprint, severity, risk_score,
                  title, summary, subject_type, subject_id, subject_label, exposure_minor,
                  metric_value, threshold_value, status, detected_at, window_start, window_end,
                  reviewed_by, reviewed_at, resolution_note, evidence_count, created_at, updated_at
           FROM fraud_alerts
           WHERE ${clauses.join(' AND ')}
           ORDER BY risk_score DESC, exposure_minor DESC, updated_at DESC
           LIMIT ?`
        )
          .bind(...binds, limit)
          .all<FraudAlertRecord>(),

        env.DB.prepare(
          `SELECT status, COUNT(*) AS cnt, COALESCE(SUM(exposure_minor), 0) AS exposure_minor
           FROM fraud_alerts
           WHERE business_id = ?
           GROUP BY status`
        )
          .bind(businessId)
          .all<{ status: FraudAlertStatus; cnt: number; exposure_minor: number }>(),

        env.DB.prepare(
          `SELECT id, business_id, branch_id, as_of_date, lookback_days,
                  alerts_detected, alerts_upserted, summary_json, run_by, created_at
           FROM fraud_scan_runs
           WHERE business_id = ?
           ORDER BY created_at DESC LIMIT 10`
        )
          .bind(businessId)
          .all<FraudScanRunRecord>()
          .catch(() => ({ results: [] as FraudScanRunRecord[] })),
      ]);

      const countsByStatus: Record<FraudAlertStatus, number> = {
        open: 0,
        reviewed: 0,
        dismissed: 0,
        confirmed: 0,
      };
      let openExposureMinor = 0;
      for (const row of countsRes.results || []) {
        if (row.status in countsByStatus) {
          countsByStatus[row.status] = Number(row.cnt || 0);
          if (row.status === 'open') {
            openExposureMinor = Number(row.exposure_minor || 0);
          }
        }
      }

      return jsonResponse({
        alerts: alertsRes.results || [],
        counts_by_status: countsByStatus,
        open_exposure_minor: openExposureMinor,
        recent_runs: runsRes.results || [],
      });
    });

    // 5. Alert Detail + Evidence Rows
    router.get('/api/v2/fraud/alerts/:id', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      await ensureFraudSchema(env.DB, env);

      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const alertId = cleanText(params.id, 80);
      if (!alertId) {
        throw new GuardError(400, 'INVALID_ALERT_ID', 'Alert ID is required.');
      }

      const alert = await env.DB.prepare(
        `SELECT id, business_id, branch_id, detector_key, fingerprint, severity, risk_score,
                title, summary, subject_type, subject_id, subject_label, exposure_minor,
                metric_value, threshold_value, status, detected_at, window_start, window_end,
                reviewed_by, reviewed_at, resolution_note, evidence_count, created_at, updated_at
         FROM fraud_alerts
         WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, alertId)
        .first<FraudAlertRecord>();

      if (!alert) {
        throw new GuardError(404, 'ALERT_NOT_FOUND', 'Fraud alert not found.');
      }
      requireFraudAlertBranchAccess(ctx, alert.branch_id, url.searchParams.get('branch_id'));

      const evRes = await env.DB.prepare(
        `SELECT id, alert_id, business_id, branch_id, evidence_type, record_id, record_ref,
                occurred_at, actor_id, actor_name, amount_minor, detail_json, created_at
         FROM fraud_alert_evidence
         WHERE business_id = ? AND alert_id = ?
         ORDER BY occurred_at DESC, amount_minor DESC
         LIMIT 100`
      )
        .bind(businessId, alertId)
        .all<FraudEvidenceRecord>();

      return jsonResponse({
        alert,
        evidence: evRes.results || [],
      });
    });

    // 6. Alert Status Transition (open | reviewed | dismissed | confirmed)
    router.post('/api/v2/fraud/alerts/:id/status', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      await ensureFraudSchema(env.DB, env);

      const body = await readJsonBody(request);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const alertId = cleanText(params.id, 80);
      if (!alertId) {
        throw new GuardError(400, 'INVALID_ALERT_ID', 'Alert ID is required.');
      }

      const nextStatus = String(body.status || '').trim().toLowerCase() as FraudAlertStatus;
      if (!VALID_ALERT_STATUSES.has(nextStatus)) {
        throw new GuardError(
          400,
          'INVALID_STATUS',
          "Alert status must be one of 'open', 'reviewed', 'dismissed', or 'confirmed'."
        );
      }

      const existing = await env.DB.prepare(
        `SELECT id, business_id, branch_id, status FROM fraud_alerts
         WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, alertId)
        .first<{ id: string; business_id: string; branch_id: string; status: FraudAlertStatus }>();

      if (!existing) {
        throw new GuardError(404, 'ALERT_NOT_FOUND', 'Fraud alert not found.');
      }
      requireFraudAlertBranchAccess(ctx, existing.branch_id, cleanText(body.branch_id, 48));

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay, 200);

      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const note = cleanText(body.resolution_note, 500);
      const reviewedBy = nextStatus === 'open' ? null : actor;
      const reviewedAt = nextStatus === 'open' ? null : nowIso;

      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE fraud_alerts
           SET status = ?,
               reviewed_by = ?,
               reviewed_at = ?,
               resolution_note = COALESCE(?, resolution_note),
               updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(nextStatus, reviewedBy, reviewedAt, note, nowIso, businessId, alertId),
      ]);

      const updated = await env.DB.prepare(
        `SELECT id, business_id, branch_id, detector_key, fingerprint, severity, risk_score,
                title, summary, subject_type, subject_id, subject_label, exposure_minor,
                metric_value, threshold_value, status, detected_at, window_start, window_end,
                reviewed_by, reviewed_at, resolution_note, evidence_count, created_at, updated_at
         FROM fraud_alerts
         WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, alertId)
        .first<FraudAlertRecord>();

      const responsePayload = {
        alert: updated,
        previous_status: existing.status,
      };

      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'fraud_alerts',
          alertId,
          responsePayload,
          nowIso
        ),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: existing.branch_id || 'main',
        eventType: 'FRAUD_ALERT_STATUS_UPDATED',
        entityType: 'fraud_alert',
        entityId: alertId,
        actorUid: actor,
        actorRole: ctx.role,
        payload: {
          previous_status: existing.status,
          next_status: nextStatus,
          resolution_note: note,
        },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(responsePayload, 200);
    });

    // 7. Export Audit Evidence Pack (single alert or filtered ranked alerts)
    router.get('/api/v2/fraud/evidence-pack', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveScopeBranch(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      await ensureFraudSchema(env.DB, env);
      const singleBranch = branchScope === '__consolidated__' ? null : branchScope;
      const alertIdFilter = cleanText(url.searchParams.get('alert_id'), 80);
      const statusParam = cleanText(url.searchParams.get('status'), 24);
      const statusFilter =
        statusParam && VALID_ALERT_STATUSES.has(statusParam as FraudAlertStatus)
          ? (statusParam as FraudAlertStatus)
          : null;
      const actor = effectiveActorUid(ctx);

      const rules = await ensureDefaultFraudRulesSeeded(env.DB, businessId, actor);
      const policy = resolveFraudThresholdPolicy(rules, {
        business_id: businessId,
        branch_id: singleBranch || 'main',
        as_of_date: todayIsoDate(),
      });

      const clauses: string[] = ['business_id = ?'];
      const binds: unknown[] = [businessId];
      if (alertIdFilter) {
        clauses.push('id = ?');
        binds.push(alertIdFilter);
      } else {
        if (singleBranch) {
          clauses.push('branch_id = ?');
          binds.push(singleBranch);
        }
        if (statusFilter) {
          clauses.push('status = ?');
          binds.push(statusFilter);
        }
      }

      const alertsRes = await env.DB.prepare(
        `SELECT id, business_id, branch_id, detector_key, fingerprint, severity, risk_score,
                title, summary, subject_type, subject_id, subject_label, exposure_minor,
                metric_value, threshold_value, status, detected_at, window_start, window_end,
                reviewed_by, reviewed_at, resolution_note, evidence_count, created_at, updated_at
         FROM fraud_alerts
         WHERE ${clauses.join(' AND ')}
         ORDER BY risk_score DESC, exposure_minor DESC
         LIMIT 50`
      )
        .bind(...binds)
        .all<FraudAlertRecord>();

      const alerts = alertsRes.results || [];
      if (alertIdFilter && alerts.length === 0) {
        throw new GuardError(404, 'ALERT_NOT_FOUND', 'Fraud alert not found.');
      }
      if (singleBranch && alerts.some((alert) => alert.branch_id !== singleBranch)) {
        throw new GuardError(404, 'ALERT_NOT_FOUND', 'Fraud alert not found for this business and branch.');
      }

      const alertIds = alerts.map((a) => a.id);
      const evidenceByAlert = new Map<string, FraudEvidenceRecord[]>();

      if (alertIds.length > 0) {
        const placeholders = alertIds.map(() => '?').join(', ');
        const evidenceBranchClause = singleBranch ? 'AND branch_id = ?' : '';
        const evidenceBinds = singleBranch
          ? [businessId, ...alertIds, singleBranch]
          : [businessId, ...alertIds];
        const evRes = await env.DB.prepare(
          `SELECT id, alert_id, business_id, branch_id, evidence_type, record_id, record_ref,
                  occurred_at, actor_id, actor_name, amount_minor, detail_json, created_at
           FROM fraud_alert_evidence
           WHERE business_id = ? AND alert_id IN (${placeholders}) ${evidenceBranchClause}
           ORDER BY occurred_at DESC, amount_minor DESC
           LIMIT 400`
        )
          .bind(...evidenceBinds)
          .all<FraudEvidenceRecord>();

        for (const ev of evRes.results || []) {
          const list = evidenceByAlert.get(ev.alert_id) || [];
          list.push(ev);
          evidenceByAlert.set(ev.alert_id, list);
        }
      }

      const pack = buildAuditEvidencePack({
        businessId,
        branchId: branchScope,
        exportedBy: actor,
        policy,
        alerts: alerts.map((alert) => ({
          alert,
          evidence: evidenceByAlert.get(alert.id) || [],
        })),
      });

      return jsonResponse({ pack });
    });

    router.get('/api/v2/fraud/alerts/:id/evidence-pack', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      await ensureFraudSchema(env.DB, env);

      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const alertId = cleanText(params.id, 80);
      if (!alertId) {
        throw new GuardError(400, 'INVALID_ALERT_ID', 'Alert ID is required.');
      }
      const actor = effectiveActorUid(ctx);

      const alert = await env.DB.prepare(
        `SELECT id, business_id, branch_id, detector_key, fingerprint, severity, risk_score,
                title, summary, subject_type, subject_id, subject_label, exposure_minor,
                metric_value, threshold_value, status, detected_at, window_start, window_end,
                reviewed_by, reviewed_at, resolution_note, evidence_count, created_at, updated_at
         FROM fraud_alerts
         WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, alertId)
        .first<FraudAlertRecord>();

      if (!alert) {
        throw new GuardError(404, 'ALERT_NOT_FOUND', 'Fraud alert not found.');
      }
      const alertBranchScope = requireFraudAlertBranchAccess(
        ctx,
        alert.branch_id,
        url.searchParams.get('branch_id')
      );
      const rules = await ensureDefaultFraudRulesSeeded(env.DB, businessId, actor);

      const evRes = await env.DB.prepare(
        `SELECT id, alert_id, business_id, branch_id, evidence_type, record_id, record_ref,
                occurred_at, actor_id, actor_name, amount_minor, detail_json, created_at
         FROM fraud_alert_evidence
         WHERE business_id = ? AND alert_id = ? ${alertBranchScope ? 'AND branch_id = ?' : ''}
         ORDER BY occurred_at DESC, amount_minor DESC
         LIMIT 100`
      )
        .bind(...(alertBranchScope ? [businessId, alertId, alertBranchScope] : [businessId, alertId]))
        .all<FraudEvidenceRecord>();

      const policy = resolveFraudThresholdPolicy(rules, {
        business_id: businessId,
        branch_id: alert.branch_id || 'main',
        as_of_date: todayIsoDate(),
      });

      const pack = buildAuditEvidencePack({
        businessId,
        branchId: alert.branch_id || 'main',
        exportedBy: actor,
        policy,
        alerts: [{ alert, evidence: evRes.results || [] }],
      });

      return jsonResponse({ pack });
    });
  },
};
