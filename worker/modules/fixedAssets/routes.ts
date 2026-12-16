import {
  makeJournalId,
  prepareJournalPosting,
} from '../../../src/shared/accounting/posting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  buildAssetAcquisitionJournalInput,
  buildAssetDepreciationJournalInput,
  buildAssetDisposalJournalInput,
  buildAssetImpairmentJournalInput,
  buildAssetRevaluationJournalInput,
  buildDeferredTaxPlaceholderJournalInput,
  buildLeasePeriodPostingInputs,
  buildLeaseRecognitionJournalInput,
  computeAssetCarryingAmountMinor,
  computeDeferredTaxPlaceholder,
  computeMonthlyDepreciationMinor,
  generateLeaseAmortisationSchedule,
  generateProjectedDepreciationSchedule,
  periodEndIsoDate,
  resolveEffectiveFixedAssetRule,
  type DepreciationMethod,
  type FixedAssetCategoryRow,
  type FixedAssetEntityRow,
  type FixedAssetLocationRow,
  type FixedAssetRuleRow,
  type FixedAssetSettingsRow,
  type LeaseEntityRow,
  type LeaseFrequency,
  type LeaseScheduleLineGenerated,
} from '../../../src/shared/fixedAssets/fixedAssetEngine.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import {
  buildPostingD1Statements,
  ensureBusinessCoa,
  postJournal,
} from '../accounting/posting.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new GuardError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  throw new GuardError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function assertBranchBelongsToBusiness(
  ctx: BusinessContext,
  branchId: unknown
): string {
  return resolveTenantBranchId(ctx, branchId);
}

function requireConsolidatedScope(ctx: BusinessContext): void {
  if (resolveConsolidatedOrBranchScope(ctx, undefined) !== '__consolidated__') {
    throw new GuardError(403, 'FORBIDDEN', 'This fixed-asset operation requires consolidated business access.');
  }
}

function branchScopedIdempotencyKey(branchId: string, key: string): string {
  return `${branchId}:${key.slice(0, 79)}`.slice(0, 128);
}

function requireIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const b =
    typeof body.idempotency_key === 'string'
      ? body.idempotency_key.trim().slice(0, 128)
      : '';
  if (!b) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return b;
}

function rethrowAssetError(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err && typeof err === 'object' && 'status' in err && 'code' in err && 'message' in err) {
    const e = err as { status: number; code: string; message: string };
    throw new GuardError(e.status || 400, e.code || 'FIXED_ASSET_ERROR', e.message);
  }
  throw err;
}

async function execBatches(db: Env['DB'], stmts: D1Statement[]): Promise<void> {
  if (stmts.length === 0) return;
  for (let i = 0; i < stmts.length; i += 100) {
    const chunk = stmts.slice(i, i + 100);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

function makeEntityId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function parseMinor(rawMinor: unknown, rawKes?: unknown): number {
  if (rawMinor !== undefined && rawMinor !== null && rawMinor !== '') {
    const n = Number(rawMinor);
    if (!Number.isFinite(n)) return 0;
    return Math.trunc(n);
  }
  if (rawKes !== undefined && rawKes !== null && rawKes !== '') {
    const k = Number(rawKes);
    if (!Number.isFinite(k)) return 0;
    return Math.round(k * 100);
  }
  return 0;
}

async function checkSyncIdempotency(
  db: Env['DB'],
  businessId: string,
  tableName: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare(
      `SELECT result_json FROM sync_idempotency
       WHERE business_id = ? AND idempotency_key = ? AND table_name = ?
       LIMIT 1`
    )
    .bind(businessId, idempotencyKey, tableName)
    .first<{ result_json: string | null }>()
    .catch(() => null);
  if (!row) return null;
  if (row.result_json) {
    try {
      return JSON.parse(row.result_json) as Record<string, unknown>;
    } catch {
      return { deduplicated: true };
    }
  }
  return { deduplicated: true };
}

function buildSyncIdempotencyStmt(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: Record<string, unknown>,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + 86_400;
  return db
    .prepare(
      `INSERT OR IGNORE INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)`
    )
    .bind(
      businessId,
      idempotencyKey,
      tableName,
      rowKey,
      JSON.stringify(result),
      nowIso,
      expiresAt
    );
}

async function ensureSettingsAndRules(
  db: Env['DB'],
  businessId: string,
  nowIso: string
): Promise<{ settings: FixedAssetSettingsRow; rules: FixedAssetRuleRow[] }> {
  const [settingsRow, rulesRes] = await Promise.all([
    db
      .prepare(
        `SELECT business_id, deferred_tax_enabled, revaluation_model_enabled, auto_monthly_dep_job
         FROM fixed_asset_settings WHERE business_id = ? LIMIT 1`
      )
      .bind(businessId)
      .first<FixedAssetSettingsRow>()
      .catch(() => null),
    db
      .prepare(
        `SELECT id, business_id, rule_code, rule_name, numeric_value,
                effective_from, effective_to, verification_status, active, note
         FROM fixed_asset_rules
         WHERE business_id = ? AND active = 1
         ORDER BY effective_from DESC
         LIMIT 50`
      )
      .bind(businessId)
      .all<FixedAssetRuleRow>()
      .catch(() => ({ results: [] as FixedAssetRuleRow[] })),
  ]);

  let settings = settingsRow;
  if (!settings) {
    settings = {
      business_id: businessId,
      deferred_tax_enabled: 0,
      revaluation_model_enabled: 1,
      auto_monthly_dep_job: 0,
    };
    await db
      .prepare(
        `INSERT OR IGNORE INTO fixed_asset_settings (
          business_id, deferred_tax_enabled, revaluation_model_enabled, auto_monthly_dep_job, updated_by, updated_at
        ) VALUES (?, 0, 1, 0, 'system', ?)`
      )
      .bind(businessId, nowIso)
      .run()
      .catch(() => undefined);
  }

  let rules = rulesRes.results || [];
  if (rules.length === 0) {
    const defaults: Array<[string, string, string, string]> = [
      [
        `far_dtax_${businessId}`,
        'DEFERRED_TAX_RATE_BPS',
        'Corporate Income Tax Rate for Deferred Tax (bps; verify statutory rate)',
        'Placeholder (0 bps). Verify and set statutory tax rate in basis points before enabling deferred tax posting.',
      ],
      [
        `far_capallow_${businessId}`,
        'CAPITAL_ALLOWANCE_DEFAULT_BPS',
        'Default Annual Tax Wear-and-Tear / Capital Allowance Rate (bps; verify Income Tax Act schedule)',
        'Placeholder (0 bps). Verify applicable Kenyan capital allowance / investment deduction rate by asset class.',
      ],
      [
        `far_ibr_${businessId}`,
        'LEASE_DEFAULT_IBR_BPS',
        'Default Incremental Borrowing Rate for IFRS 16 Leases (annual bps)',
        'Placeholder (0 bps). Set entity incremental borrowing rate in basis points per lease or policy.',
      ],
    ];
    const stmts = defaults.map(([id, code, name, note]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO fixed_asset_rules (
            id, business_id, rule_code, rule_name, numeric_value,
            effective_from, effective_to, verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, 0, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?)`
        )
        .bind(id, businessId, code, name, note, nowIso)
    );
    await execBatches(db, stmts);
    rules = defaults.map(([id, rule_code, rule_name, note]) => ({
      id,
      business_id: businessId,
      rule_code,
      rule_name,
      numeric_value: 0,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      note,
    }));
  }

  return { settings, rules };
}

function normalizeAssetRow(raw: Record<string, unknown>): FixedAssetEntityRow {
  const costMinor =
    Number(raw.cost_minor || 0) || Math.round(Number(raw.cost_kes || 0) * 100);
  const salvageMinor =
    Number(raw.salvage_value_minor || 0) ||
    Math.round(Number(raw.salvage_value_kes || 0) * 100);
  const accumDepMinor =
    Number(raw.accumulated_dep_minor || 0) ||
    Math.round(Number(raw.accumulated_dep_kes || 0) * 100);
  const netRevalMinor = Math.trunc(Number(raw.net_revaluation_minor || 0));
  const revalReserveMinor = Math.trunc(Number(raw.revaluation_reserve_minor || 0));
  const impMinor = Math.trunc(Number(raw.impairment_loss_minor || 0));
  const computedCarrying = computeAssetCarryingAmountMinor({
    cost_minor: costMinor,
    net_revaluation_minor: netRevalMinor,
    accumulated_dep_minor: accumDepMinor,
    impairment_loss_minor: impMinor,
  });

  return {
    id: String(raw.id),
    business_id: String(raw.business_id),
    branch_id: String(raw.branch_id || 'main'),
    asset_code: (raw.asset_code as string | null) ?? null,
    serial_no: (raw.serial_no as string | null) ?? null,
    name: String(raw.name),
    asset_category: String(raw.asset_category || 'General PPE'),
    category_id: (raw.category_id as string | null) ?? null,
    location_id: (raw.location_id as string | null) ?? null,
    purchase_date: String(raw.purchase_date),
    in_service_date: String(raw.in_service_date || raw.purchase_date),
    depreciation_method: (String(raw.depreciation_method || 'STRAIGHT_LINE') as DepreciationMethod),
    reducing_balance_rate_bps: Math.trunc(Number(raw.reducing_balance_rate_bps || 0)),
    total_estimated_units: Math.trunc(Number(raw.total_estimated_units || 0)),
    units_produced_total: Math.trunc(Number(raw.units_produced_total || 0)),
    cost_minor: costMinor,
    salvage_value_minor: salvageMinor,
    useful_life_months: Math.max(1, Math.trunc(Number(raw.useful_life_months || 36))),
    accumulated_dep_minor: accumDepMinor,
    net_revaluation_minor: netRevalMinor,
    revaluation_reserve_minor: revalReserveMinor,
    impairment_loss_minor: impMinor,
    carrying_amount_minor:
      Number(raw.status) === 0 || String(raw.status) === 'DISPOSED'
        ? 0
        : computedCarrying,
    tax_wdv_minor:
      raw.tax_wdv_minor !== undefined && raw.tax_wdv_minor !== null
        ? Math.max(0, Math.trunc(Number(raw.tax_wdv_minor)))
        : computedCarrying,
    last_depreciated_ym: (raw.last_depreciated_ym as string | null) ?? null,
    status: (String(raw.status || 'ACTIVE') as FixedAssetEntityRow['status']),
    asset_account_code: String(raw.asset_account_code || '1500'),
    accum_dep_account_code: String(raw.accum_dep_account_code || '1510'),
    dep_expense_account_code: String(raw.dep_expense_account_code || '5240'),
    disposal_date: (raw.disposal_date as string | null) ?? null,
    disposal_proceeds_minor: Math.trunc(Number(raw.disposal_proceeds_minor || 0)),
    disposal_gain_loss_minor: Math.trunc(Number(raw.disposal_gain_loss_minor || 0)),
  };
}

export async function runFixedAssetMonthlyDepreciation(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId?: string;
    periodYm: string;
    unitsByAsset?: Record<string, number>;
    triggeredBy?: string;
    actorUid?: string;
    idempotencyKey: string;
    nowIso?: string;
  }
): Promise<{
  run_id: string;
  period_ym: string;
  posted_count: number;
  skipped_count: number;
  total_depreciation_minor: number;
  lines: Array<{
    asset_id: string;
    asset_name: string;
    method: string;
    depreciation_minor: number;
    closing_nbv_minor: number;
    journal_id: string;
  }>;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const periodYm = opts.periodYm;
  if (!/^\d{4}-\d{2}$/.test(periodYm)) {
    throw new GuardError(400, 'INVALID_PERIOD', 'period_ym must be YYYY-MM.');
  }

  const runBranchId = opts.branchId || 'main';
  const runIdempotencyKey = opts.idempotencyKey;
  const dup = await db
    .prepare(
      `SELECT id, asset_count, total_depreciation_minor
       FROM fixed_asset_depreciation_runs
       WHERE business_id = ? AND branch_id = ? AND idempotency_key = ?
       LIMIT 1`
    )
    .bind(opts.businessId, runBranchId, runIdempotencyKey)
    .first<{ id: string; asset_count: number; total_depreciation_minor: number }>()
    .catch(() => null);

  if (dup) {
    return {
      run_id: dup.id,
      period_ym: periodYm,
      posted_count: dup.asset_count,
      skipped_count: 0,
      total_depreciation_minor: dup.total_depreciation_minor,
      lines: [],
    };
  }

  const [coa, assetRes, existingLinesRes, { rules }, periodRow] = await Promise.all([
    ensureBusinessCoa(db, opts.businessId),
    db
      .prepare(
        `SELECT * FROM fixed_assets
         WHERE business_id = ? AND branch_id = ? AND status IN ('ACTIVE', 'IMPAIRED')
         ORDER BY purchase_date ASC
         LIMIT 50`
      )
      .bind(opts.businessId, runBranchId)
      .all<Record<string, unknown>>(),
    db
      .prepare(
        `SELECT l.asset_id FROM fixed_asset_depreciation_lines l
         INNER JOIN fixed_assets a ON a.id = l.asset_id AND a.business_id = l.business_id
         WHERE l.business_id = ? AND l.period_ym = ? AND a.branch_id = ?
         LIMIT 200`
      )
      .bind(opts.businessId, periodYm, runBranchId)
      .all<{ asset_id: string }>()
      .catch(() => ({ results: [] as { asset_id: string }[] })),
    ensureSettingsAndRules(db, opts.businessId, nowIso),
    db
      .prepare(
        `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
         FROM accounting_periods
         WHERE business_id = ? AND period_ym = ?
         LIMIT 1`
      )
      .bind(opts.businessId, periodYm)
      .first<any>()
      .catch(() => null),
  ]);

  const alreadyDepreciated = new Set(
    (existingLinesRes.results || []).map((r) => r.asset_id)
  );
  const entryDate = periodEndIsoDate(periodYm);
  const capitalAllowanceRule = resolveEffectiveFixedAssetRule(
    rules,
    'CAPITAL_ALLOWANCE_DEFAULT_BPS',
    entryDate
  );
  const taxAllowBps = capitalAllowanceRule
    ? Math.max(0, Math.trunc(Number(capitalAllowanceRule.numeric_value || 0)))
    : 0;

  const runId = makeEntityId('fadep');
  const stmts: D1Statement[] = [];
  const postedLines: Array<{
    asset_id: string;
    asset_name: string;
    method: string;
    depreciation_minor: number;
    closing_nbv_minor: number;
    journal_id: string;
  }> = [];

  let totalDepMinor = 0;
  let skippedCount = 0;

  for (const raw of assetRes.results || []) {
    const asset = normalizeAssetRow(raw);
    if (alreadyDepreciated.has(asset.id) || asset.last_depreciated_ym === periodYm) {
      skippedCount += 1;
      continue;
    }

    const periodUnits =
      opts.unitsByAsset && typeof opts.unitsByAsset[asset.id] === 'number'
        ? Math.max(0, Math.trunc(opts.unitsByAsset[asset.id]))
        : 0;

    let step;
    try {
      step = computeMonthlyDepreciationMinor({
        asset,
        periodYm,
        periodUnits,
      });
    } catch {
      skippedCount += 1;
      continue;
    }

    if (step.depreciation_minor <= 0) {
      skippedCount += 1;
      continue;
    }

    const journalId = makeJournalId('j_fa_dep');
    const jInput = buildAssetDepreciationJournalInput({
      journalId,
      business_id: opts.businessId,
      branch_id: asset.branch_id,
      asset_id: asset.id,
      asset_name: asset.name,
      period_ym: periodYm,
      entry_date: entryDate,
      depreciation_minor: step.depreciation_minor,
      dep_expense_account_code: asset.dep_expense_account_code,
      accum_dep_account_code: asset.accum_dep_account_code,
      created_by: opts.actorUid || 'system:dep',
      created_at: nowIso,
    });

    const validated = prepareJournalPosting({
      input: jInput,
      idempotencyKey: `fadep:${asset.id}:${periodYm}`,
      coa,
      period: periodRow,
      allowAdjustingInSoftLock: true,
    });

    stmts.push(...buildPostingD1Statements(db, validated));

    const newAccumMinor = asset.accumulated_dep_minor + step.depreciation_minor;
    const newUnitsTotal = asset.units_produced_total + step.units_used;
    const newStatus = step.fully_depreciated ? 'FULLY_DEPRECIATED' : asset.status;
    // Update tax WDV placeholder if effective-dated capital allowance rate > 0
    const monthlyTaxDep =
      taxAllowBps > 0 ? Math.min(asset.tax_wdv_minor, Math.round((asset.tax_wdv_minor * taxAllowBps) / (10_000 * 12))) : 0;
    const newTaxWdv = Math.max(0, asset.tax_wdv_minor - monthlyTaxDep);

    stmts.push(
      db
        .prepare(
          `UPDATE fixed_assets
           SET accumulated_dep_minor = ?,
               accumulated_dep_kes = ?,
               units_produced_total = ?,
               carrying_amount_minor = ?,
               tax_wdv_minor = ?,
               last_depreciated_ym = ?,
               status = ?,
               updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        )
        .bind(
          newAccumMinor,
          newAccumMinor / 100,
          newUnitsTotal,
          step.closing_nbv_minor,
          newTaxWdv,
          periodYm,
          newStatus,
          nowIso,
          asset.id,
          opts.businessId,
          runBranchId
        )
    );

    const lineId = makeEntityId('fadl');
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO fixed_asset_depreciation_lines (
            id, business_id, run_id, asset_id, period_ym, method, units_used,
            opening_nbv_minor, depreciation_minor, closing_nbv_minor, journal_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          lineId,
          opts.businessId,
          runId,
          asset.id,
          periodYm,
          asset.depreciation_method,
          step.units_used,
          step.opening_nbv_minor,
          step.depreciation_minor,
          step.closing_nbv_minor,
          journalId,
          nowIso
        )
    );

    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO fixed_asset_events (
            id, business_id, branch_id, asset_id, event_type, event_date, period_ym,
            amount_minor, carrying_before_minor, carrying_after_minor, gain_loss_minor,
            reserve_delta_minor, recoverable_amount_minor, journal_id, notes,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, 'DEPRECIATION', ?, ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?, ?, ?)`
        )
        .bind(
          makeEntityId('faev'),
          opts.businessId,
          asset.branch_id,
          asset.id,
          entryDate,
          periodYm,
          step.depreciation_minor,
          step.opening_nbv_minor,
          step.closing_nbv_minor,
          journalId,
          `Monthly ${asset.depreciation_method} depreciation (${periodYm})`,
          `ev_dep:${asset.id}:${periodYm}`,
          opts.actorUid || 'system:dep',
          nowIso
        )
    );

    totalDepMinor += step.depreciation_minor;
    postedLines.push({
      asset_id: asset.id,
      asset_name: asset.name,
      method: asset.depreciation_method,
      depreciation_minor: step.depreciation_minor,
      closing_nbv_minor: step.closing_nbv_minor,
      journal_id: journalId,
    });
  }

  stmts.unshift(
    db
      .prepare(
        `INSERT INTO fixed_asset_depreciation_runs (
          id, business_id, branch_id, period_ym, run_date, asset_count,
          total_depreciation_minor, triggered_by, idempotency_key, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        runId,
        opts.businessId,
        runBranchId,
        periodYm,
        entryDate,
        postedLines.length,
        totalDepMinor,
        opts.triggeredBy || 'manual',
        runIdempotencyKey,
        opts.actorUid || 'system:dep',
        nowIso
      )
  );

  await execBatches(db, stmts);

  return {
    run_id: runId,
    period_ym: periodYm,
    posted_count: postedLines.length,
    skipped_count: skippedCount,
    total_depreciation_minor: totalDepMinor,
    lines: postedLines,
  };
}

export const fixedAssetsModule: WorkerModule = {
  name: 'fixed_assets',
  register(router) {
    // 1. Overview (assets, categories, locations, leases, runs, events, settings, rules, deferred tax snapshots)
    router.get('/api/v2/fixed-assets/overview', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'reports.view', branchId || undefined);
      const periodYm =
        (url.searchParams.get('period_ym') || '').trim().slice(0, 7) ||
        new Date().toISOString().slice(0, 7);
      const nowIso = new Date().toISOString();

      const [
        { settings, rules },
        catRes,
        locRes,
        assetRes,
        leaseRes,
        leaseSchedRes,
        runsRes,
        eventsRes,
        dtaxRes,
      ] = await Promise.all([
        ensureSettingsAndRules(env.DB, businessId, nowIso),
        env.DB.prepare(
          `SELECT * FROM fixed_asset_categories
           WHERE business_id = ? AND active = 1
           ORDER BY name ASC
           LIMIT 100`
        )
          .bind(businessId)
          .all<FixedAssetCategoryRow>()
          .catch(() => ({ results: [] as FixedAssetCategoryRow[] })),
        env.DB.prepare(
          `SELECT * FROM fixed_asset_locations
           WHERE business_id = ? AND active = 1 AND (? IS NULL OR branch_id = ?)
           ORDER BY branch_id ASC, name ASC
           LIMIT 100`
        )
          .bind(businessId, branchId, branchId)
          .all<FixedAssetLocationRow>()
          .catch(() => ({ results: [] as FixedAssetLocationRow[] })),
        env.DB.prepare(
          `SELECT * FROM fixed_assets
           WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
           ORDER BY purchase_date DESC, created_at DESC
           LIMIT 200`
        )
          .bind(businessId, branchId, branchId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT * FROM fixed_asset_leases
           WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
           ORDER BY start_date DESC, created_at DESC
           LIMIT 100`
        )
          .bind(businessId, branchId, branchId)
          .all<LeaseEntityRow>()
          .catch(() => ({ results: [] as LeaseEntityRow[] })),
        env.DB.prepare(
          `SELECT lsl.* FROM fixed_asset_lease_schedule_lines lsl
           INNER JOIN fixed_asset_leases l ON l.id = lsl.lease_id AND l.business_id = lsl.business_id
           WHERE lsl.business_id = ? AND (? IS NULL OR l.branch_id = ?)
           ORDER BY lsl.lease_id ASC, lsl.seq ASC
           LIMIT 250`
        )
          .bind(businessId, branchId, branchId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM fixed_asset_depreciation_runs
           WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
           ORDER BY period_ym DESC, created_at DESC
           LIMIT 24`
        )
          .bind(businessId, branchId, branchId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM fixed_asset_events
           WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
           ORDER BY event_date DESC, created_at DESC
           LIMIT 50`
        )
          .bind(businessId, branchId, branchId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM deferred_tax_snapshots
           WHERE business_id = ? AND ? IS NULL
           ORDER BY period_ym DESC, created_at DESC
           LIMIT 12`
        )
          .bind(businessId, branchId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
      ]);

      const assets = (assetRes.results || []).map(normalizeAssetRow);
      const leases = leaseRes.results || [];
      const deferredTaxPreview = computeDeferredTaxPlaceholder({
        enabled: Boolean(settings.deferred_tax_enabled),
        period_ym: periodYm,
        as_of_date: periodEndIsoDate(periodYm),
        assets,
        leases,
        rules,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        settings: {
          business_id: settings.business_id,
          deferred_tax_enabled: Boolean(settings.deferred_tax_enabled),
          revaluation_model_enabled: Boolean(settings.revaluation_model_enabled),
          auto_monthly_dep_job: Boolean(settings.auto_monthly_dep_job),
        },
        rules,
        categories: catRes.results || [],
        locations: locRes.results || [],
        assets,
        leases,
        lease_schedule_lines: leaseSchedRes.results || [],
        depreciation_runs: runsRes.results || [],
        recent_events: eventsRes.results || [],
        deferred_tax_preview: deferredTaxPreview,
        deferred_tax_snapshots: dtaxRes.results || [],
      });
    });

    // 2. Categories upsert
    router.post('/api/v2/fixed-assets/categories', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireConsolidatedScope(ctx);
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const prior = await checkSyncIdempotency(env.DB, businessId, 'fixed_asset_categories', idempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });

      const code = String(body.code || '').trim().toUpperCase().slice(0, 24);
      const name = String(body.name || '').trim().slice(0, 80);
      if (!code || !name) {
        throw new GuardError(400, 'INVALID_CATEGORY', 'code and name are required.');
      }

      const defaultMethod = String(body.default_method || 'STRAIGHT_LINE').toUpperCase() as DepreciationMethod;
      if (!['STRAIGHT_LINE', 'REDUCING_BALANCE', 'UNITS_OF_PRODUCTION', 'NONE'].includes(defaultMethod)) {
        throw new GuardError(400, 'INVALID_METHOD', 'Unsupported depreciation method.');
      }
      const lifeMonths = Math.max(0, Math.trunc(Number(body.default_life_months ?? 48)));
      const rbBps = Math.max(0, Math.trunc(Number(body.default_rb_rate_bps ?? 0)));
      const taxBps = Math.max(0, Math.trunc(Number(body.tax_allowance_rate_bps ?? 0)));
      const verification =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const id = String(body.id || makeEntityId('facat')).slice(0, 64);
      const existingId = await env.DB.prepare('SELECT business_id FROM fixed_asset_categories WHERE id = ? LIMIT 1')
        .bind(id).first<{ business_id: string }>();
      if (existingId && existingId.business_id !== businessId) {
        throw new GuardError(409, 'ID_CONFLICT', 'Category ID is already used by another business.');
      }

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO fixed_asset_categories (
            id, business_id, code, name, default_method, default_life_months,
            default_rb_rate_bps, tax_allowance_rate_bps, asset_account_code,
            accum_dep_account_code, dep_expense_account_code, verification_status,
            active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(business_id, code) DO UPDATE SET
            name = excluded.name,
            default_method = excluded.default_method,
            default_life_months = excluded.default_life_months,
            default_rb_rate_bps = excluded.default_rb_rate_bps,
            tax_allowance_rate_bps = excluded.tax_allowance_rate_bps,
            asset_account_code = excluded.asset_account_code,
            accum_dep_account_code = excluded.accum_dep_account_code,
            dep_expense_account_code = excluded.dep_expense_account_code,
            verification_status = excluded.verification_status,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          businessId,
          code,
          name,
          defaultMethod,
          lifeMonths,
          rbBps,
          taxBps,
          String(body.asset_account_code || '1500').trim().slice(0, 16),
          String(body.accum_dep_account_code || '1510').trim().slice(0, 16),
          String(body.dep_expense_account_code || '5240').trim().slice(0, 16),
          verification,
          nowIso,
          nowIso
        ),
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'fixed_asset_categories',
          code,
          { category_code: code, name },
          nowIso
        ),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, category_code: code, name });
    });

    // 3. Locations upsert
    router.post('/api/v2/fixed-assets/locations', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = branchScopedIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const prior = await checkSyncIdempotency(env.DB, businessId, 'fixed_asset_locations', idempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });

      const code = String(body.code || '').trim().toUpperCase().slice(0, 24);
      const name = String(body.name || '').trim().slice(0, 80);
      if (!code || !name) {
        throw new GuardError(400, 'INVALID_LOCATION', 'code and name are required.');
      }
      const custodian =
        typeof body.custodian === 'string' && body.custodian.trim()
          ? body.custodian.trim().slice(0, 80)
          : null;
      const nowIso = new Date().toISOString();
      const id = String(body.id || makeEntityId('faloc')).slice(0, 64);
      const [existingId, existingCode] = await Promise.all([
        env.DB.prepare('SELECT business_id FROM fixed_asset_locations WHERE id = ? LIMIT 1')
          .bind(id).first<{ business_id: string }>(),
        env.DB.prepare('SELECT branch_id FROM fixed_asset_locations WHERE business_id = ? AND code = ? LIMIT 1')
          .bind(businessId, code).first<{ branch_id: string }>(),
      ]);
      if (existingId && existingId.business_id !== businessId) {
        throw new GuardError(409, 'ID_CONFLICT', 'Location ID is already used by another business.');
      }
      if (existingCode && existingCode.branch_id !== branchId) {
        throw new GuardError(409, 'LOCATION_BRANCH_CONFLICT', 'An existing location cannot be reassigned to another branch.');
      }

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO fixed_asset_locations (
            id, business_id, branch_id, code, name, custodian, active, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(business_id, code) DO UPDATE SET
            branch_id = excluded.branch_id,
            name = excluded.name,
            custodian = excluded.custodian,
            updated_at = excluded.updated_at`
        ).bind(id, businessId, branchId, code, name, custodian, nowIso, nowIso),
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'fixed_asset_locations',
          code,
          { location_code: code, name, branch_id: branchId },
          nowIso
        ),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        location_code: code,
        branch_id: branchId,
        name,
      });
    });

    // 4. Settings & Effective-dated Rules
    router.post('/api/v2/fixed-assets/settings', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireConsolidatedScope(ctx);
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);
      const nowIso = new Date().toISOString();

      const { settings } = await ensureSettingsAndRules(env.DB, businessId, nowIso);
      const deferredTaxEnabled =
        body.deferred_tax_enabled !== undefined
          ? body.deferred_tax_enabled
            ? 1
            : 0
          : Number(settings.deferred_tax_enabled ? 1 : 0);
      const revalEnabled =
        body.revaluation_model_enabled !== undefined
          ? body.revaluation_model_enabled
            ? 1
            : 0
          : Number(settings.revaluation_model_enabled ? 1 : 0);
      const autoJob =
        body.auto_monthly_dep_job !== undefined
          ? body.auto_monthly_dep_job
            ? 1
            : 0
          : Number(settings.auto_monthly_dep_job ? 1 : 0);

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO fixed_asset_settings (
            business_id, deferred_tax_enabled, revaluation_model_enabled, auto_monthly_dep_job, updated_by, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id) DO UPDATE SET
            deferred_tax_enabled = excluded.deferred_tax_enabled,
            revaluation_model_enabled = excluded.revaluation_model_enabled,
            auto_monthly_dep_job = excluded.auto_monthly_dep_job,
            updated_by = excluded.updated_by,
            updated_at = excluded.updated_at`
        ).bind(
          businessId,
          deferredTaxEnabled,
          revalEnabled,
          autoJob,
          ctx.staff_id || ctx.uid,
          nowIso
        ),
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'fixed_asset_settings',
          businessId,
          { deferred_tax_enabled: Boolean(deferredTaxEnabled) },
          nowIso
        ),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        settings: {
          business_id: businessId,
          deferred_tax_enabled: Boolean(deferredTaxEnabled),
          revaluation_model_enabled: Boolean(revalEnabled),
          auto_monthly_dep_job: Boolean(autoJob),
        },
      });
    });

    router.post('/api/v2/fixed-assets/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireConsolidatedScope(ctx);
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);
      const nowIso = new Date().toISOString();

      const ruleCode = String(body.rule_code || '').trim().toUpperCase().slice(0, 48);
      const ruleName = String(body.rule_name || ruleCode).trim().slice(0, 120);
      const effectiveFrom = String(body.effective_from || nowIso.slice(0, 10)).slice(0, 10);
      if (!ruleCode || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveFrom)) {
        throw new GuardError(400, 'INVALID_RULE', 'rule_code and effective_from (YYYY-MM-DD) are required.');
      }

      const id = String(body.id || makeEntityId('farule')).slice(0, 64);
      const existingId = await env.DB.prepare('SELECT business_id FROM fixed_asset_rules WHERE id = ? LIMIT 1')
        .bind(id).first<{ business_id: string }>();
      if (existingId && existingId.business_id !== businessId) {
        throw new GuardError(409, 'ID_CONFLICT', 'Rule ID is already used by another business.');
      }
      const numericVal = Math.max(0, Math.trunc(Number(body.numeric_value ?? 0)));
      const effectiveTo =
        typeof body.effective_to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_to)
          ? body.effective_to
          : null;
      const verification =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null;

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO fixed_asset_rules (
            id, business_id, rule_code, rule_name, numeric_value,
            effective_from, effective_to, verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            rule_name = excluded.rule_name,
            numeric_value = excluded.numeric_value,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            note = excluded.note,
            updated_at = excluded.updated_at
          WHERE fixed_asset_rules.business_id = excluded.business_id`
        ).bind(
          id,
          businessId,
          ruleCode,
          ruleName,
          numericVal,
          effectiveFrom,
          effectiveTo,
          verification,
          note,
          nowIso
        ),
        buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'fixed_asset_rules',
          id,
          { id, rule_code: ruleCode, numeric_value: numericVal },
          nowIso
        ),
      ]);

      return jsonResponse({ ok: true, id, rule_code: ruleCode, numeric_value: numericVal });
    });

    // 5. Capitalize Fixed Asset (posts acquisition journal + stores minor & legacy _kes)
    router.post('/api/v2/fixed-assets/assets', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = branchScopedIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const prior = await checkSyncIdempotency(env.DB, businessId, 'fixed_assets', idempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });

      const name = String(body.name || '').trim().slice(0, 120);
      const purchaseDate = String(body.purchase_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const inServiceDate = String(body.in_service_date || purchaseDate).slice(0, 10);
      const costMinor = parseMinor(body.cost_minor, body.cost_kes);
      const salvageMinor = Math.max(0, parseMinor(body.salvage_value_minor, body.salvage_value_kes));
      const lifeMonths = Math.max(1, Math.trunc(Number(body.useful_life_months || 48)));
      const method = String(body.depreciation_method || 'STRAIGHT_LINE').toUpperCase() as DepreciationMethod;
      const rbBps = Math.max(0, Math.trunc(Number(body.reducing_balance_rate_bps || 0)));
      const totalEstUnits = Math.max(0, Math.trunc(Number(body.total_estimated_units || 0)));
      const taxWdvMinor =
        body.tax_wdv_minor !== undefined || body.tax_wdv_kes !== undefined
          ? Math.max(0, parseMinor(body.tax_wdv_minor, body.tax_wdv_kes))
          : costMinor;

      if (!name || costMinor <= 0) {
        throw new GuardError(400, 'INVALID_ASSET', 'name and positive cost_minor/cost_kes are required.');
      }
      if (!['STRAIGHT_LINE', 'REDUCING_BALANCE', 'UNITS_OF_PRODUCTION', 'NONE'].includes(method)) {
        throw new GuardError(400, 'INVALID_METHOD', 'Unsupported depreciation_method.');
      }
      if (method === 'REDUCING_BALANCE' && rbBps <= 0) {
        throw new GuardError(400, 'INVALID_RATE', 'reducing_balance_rate_bps > 0 is required for reducing-balance.');
      }
      if (method === 'UNITS_OF_PRODUCTION' && totalEstUnits <= 0) {
        throw new GuardError(400, 'INVALID_UNITS', 'total_estimated_units > 0 is required for units-of-production.');
      }

      const assetId = makeEntityId('fa');
      const assetCode =
        typeof body.asset_code === 'string' && body.asset_code.trim()
          ? body.asset_code.trim().toUpperCase().slice(0, 32)
          : `FA-${assetId.slice(-6).toUpperCase()}`;
      const serialNo =
        typeof body.serial_no === 'string' && body.serial_no.trim()
          ? body.serial_no.trim().slice(0, 64)
          : null;
      const categoryId =
        typeof body.category_id === 'string' && body.category_id.trim()
          ? body.category_id.trim().slice(0, 64)
          : null;
      const locationId =
        typeof body.location_id === 'string' && body.location_id.trim()
          ? body.location_id.trim().slice(0, 64)
          : null;
      if (categoryId) {
        const category = await env.DB.prepare('SELECT id FROM fixed_asset_categories WHERE business_id = ? AND id = ? AND active = 1 LIMIT 1')
          .bind(businessId, categoryId).first<{ id: string }>();
        if (!category) throw new GuardError(404, 'CATEGORY_NOT_FOUND', 'Fixed asset category not found for this business.');
      }
      if (locationId) {
        const location = await env.DB.prepare('SELECT id FROM fixed_asset_locations WHERE business_id = ? AND id = ? AND branch_id = ? AND active = 1 LIMIT 1')
          .bind(businessId, locationId, branchId).first<{ id: string }>();
        if (!location) throw new GuardError(404, 'LOCATION_NOT_FOUND', 'Fixed asset location not found in this branch.');
      }
      const assetCategory = String(body.asset_category || 'General PPE').trim().slice(0, 64);
      const assetAcct = String(body.asset_account_code || '1500').trim().slice(0, 16);
      const accumAcct = String(body.accum_dep_account_code || '1510').trim().slice(0, 16);
      const depExpAcct = String(body.dep_expense_account_code || '5240').trim().slice(0, 16);
      const fundingAcct = String(body.funding_account || body.funding_account_code || '1030').trim().slice(0, 16);
      const nowIso = new Date().toISOString();
      const actor = ctx.staff_id || ctx.uid;

      try {
        const journalInput = buildAssetAcquisitionJournalInput({
          business_id: businessId,
          branch_id: branchId,
          asset_id: assetId,
          asset_name: name,
          purchase_date: purchaseDate,
          cost_minor: costMinor,
          asset_account_code: assetAcct,
          funding_account_code: fundingAcct,
          created_by: actor,
          created_at: nowIso,
        });

        const assetStmt = env.DB.prepare(
          `INSERT INTO fixed_assets (
            id, business_id, branch_id, asset_code, serial_no, name, asset_category,
            category_id, location_id, purchase_date, in_service_date,
            depreciation_method, reducing_balance_rate_bps, total_estimated_units,
            units_produced_total, cost_kes, salvage_value_kes, useful_life_months,
            accumulated_dep_kes, cost_minor, salvage_value_minor, accumulated_dep_minor,
            net_revaluation_minor, revaluation_reserve_minor, impairment_loss_minor,
            carrying_amount_minor, tax_wdv_minor, asset_account_code, accum_dep_account_code,
            dep_expense_account_code, acquisition_journal_id, idempotency_key,
            last_depreciated_ym, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, NULL, 'ACTIVE', ?, ?)`
        ).bind(
          assetId,
          businessId,
          branchId,
          assetCode,
          serialNo,
          name,
          assetCategory,
          categoryId,
          locationId,
          purchaseDate,
          inServiceDate,
          method,
          rbBps,
          totalEstUnits,
          costMinor / 100,
          salvageMinor / 100,
          lifeMonths,
          costMinor,
          salvageMinor,
          costMinor,
          taxWdvMinor,
          assetAcct,
          accumAcct,
          depExpAcct,
          journalInput.id!,
          idempotencyKey,
          nowIso,
          nowIso
        );

        const eventStmt = env.DB.prepare(
          `INSERT INTO fixed_asset_events (
            id, business_id, branch_id, asset_id, event_type, event_date, period_ym,
            amount_minor, carrying_before_minor, carrying_after_minor, gain_loss_minor,
            reserve_delta_minor, recoverable_amount_minor, journal_id, notes,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, 'ACQUISITION', ?, ?, ?, 0, ?, 0, 0, NULL, ?, ?, ?, ?, ?)`
        ).bind(
          makeEntityId('faev'),
          businessId,
          branchId,
          assetId,
          purchaseDate,
          periodYmFromDate(purchaseDate),
          costMinor,
          costMinor,
          journalInput.id!,
          `Capitalized via ${fundingAcct}`,
          `ev_acq:${idempotencyKey}`,
          actor,
          nowIso
        );

        const idemStmt = buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'fixed_assets',
          assetId,
          { asset_id: assetId, asset_code: assetCode, journal_id: journalInput.id },
          nowIso
        );

        const posted = await postJournal(env.DB, journalInput, `fa_acq:${idempotencyKey}`, {
          extraStatements: [assetStmt, eventStmt, idemStmt],
        });

        return jsonResponse(
          {
            ok: true,
            asset_id: assetId,
            asset_code: assetCode,
            journal_id: posted.entry.id,
          },
          201
        );
      } catch (err) {
        rethrowAssetError(err);
      }
    });

    // 6. Revaluation entry
    router.post('/api/v2/fixed-assets/assets/:id/revalue', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const assetId = params.id;

      const raw = await env.DB.prepare(
        `SELECT * FROM fixed_assets WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, assetId)
        .first<Record<string, unknown>>();
      if (!raw) throw new GuardError(404, 'ASSET_NOT_FOUND', 'Fixed asset not found.');
      const asset = normalizeAssetRow(raw);
      requirePermission(ctx, 'ledger.post', asset.branch_id);
      const scopedIdempotencyKey = branchScopedIdempotencyKey(asset.branch_id, idempotencyKey);
      const prior = await checkSyncIdempotency(env.DB, businessId, 'fixed_asset_reval', scopedIdempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });


      const revalDate = String(body.reval_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const fairValueMinor = parseMinor(body.fair_value_minor, body.fair_value_kes);
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 160) : 'Fair value assessment';
      const nowIso = new Date().toISOString();
      const actor = ctx.staff_id || ctx.uid;

      try {
        const { calc, journal } = buildAssetRevaluationJournalInput({
          asset,
          reval_date: revalDate,
          fair_value_minor: fairValueMinor,
          reason,
          created_by: actor,
          created_at: nowIso,
        });

        const updateStmt = env.DB.prepare(
          `UPDATE fixed_assets
           SET net_revaluation_minor = ?,
               revaluation_reserve_minor = ?,
               impairment_loss_minor = ?,
               carrying_amount_minor = ?,
               updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(
          calc.new_net_revaluation_minor,
          calc.new_revaluation_reserve_minor,
          calc.new_impairment_loss_minor,
          calc.fair_value_minor,
          nowIso,
          asset.id,
          businessId,
          asset.branch_id
        );

        const evStmt = env.DB.prepare(
          `INSERT INTO fixed_asset_events (
            id, business_id, branch_id, asset_id, event_type, event_date, period_ym,
            amount_minor, carrying_before_minor, carrying_after_minor, gain_loss_minor,
            reserve_delta_minor, recoverable_amount_minor, journal_id, notes,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, 'REVALUATION', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
        ).bind(
          makeEntityId('faev'),
          businessId,
          asset.branch_id,
          asset.id,
          revalDate,
          periodYmFromDate(revalDate),
          calc.delta_minor,
          calc.carrying_before_minor,
          calc.fair_value_minor,
          calc.impairment_reversal_minor - calc.pnl_loss_minor,
          calc.reserve_delta_minor,
          journal ? journal.id! : null,
          reason,
          `ev_rev:${scopedIdempotencyKey}`,
          actor,
          nowIso
        );

        const resultPayload = {
          asset_id: asset.id,
          carrying_before_minor: calc.carrying_before_minor,
          carrying_after_minor: calc.fair_value_minor,
          delta_minor: calc.delta_minor,
          reserve_delta_minor: calc.reserve_delta_minor,
          journal_id: journal ? journal.id! : null,
        };
        const idemStmt = buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'fixed_asset_reval',
          asset.id,
          resultPayload,
          nowIso
        );

        if (journal) {
          await postJournal(env.DB, journal, `fa_rev:${scopedIdempotencyKey}`, {
            allowAdjustingInSoftLock: true,
            extraStatements: [updateStmt, evStmt, idemStmt],
          });
        } else {
          await execBatches(env.DB, [updateStmt, evStmt, idemStmt]);
        }

        return jsonResponse({ ok: true, ...resultPayload });
      } catch (err) {
        rethrowAssetError(err);
      }
    });

    // 7. Impairment test
    router.post('/api/v2/fixed-assets/assets/:id/impair', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const assetId = params.id;

      const raw = await env.DB.prepare(
        `SELECT * FROM fixed_assets WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, assetId)
        .first<Record<string, unknown>>();
      if (!raw) throw new GuardError(404, 'ASSET_NOT_FOUND', 'Fixed asset not found.');
      const asset = normalizeAssetRow(raw);
      requirePermission(ctx, 'ledger.post', asset.branch_id);
      const scopedIdempotencyKey = branchScopedIdempotencyKey(asset.branch_id, idempotencyKey);
      const prior = await checkSyncIdempotency(env.DB, businessId, 'fixed_asset_impair', scopedIdempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });

      const testDate = String(body.test_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const fvlcdMinor = parseMinor(body.fair_value_less_costs_minor, body.fair_value_less_costs_kes);
      const viuMinor = parseMinor(body.value_in_use_minor, body.value_in_use_kes);
      const directRecov = parseMinor(body.recoverable_amount_minor, body.recoverable_amount_kes);
      const recoverableMinor =
        body.recoverable_amount_minor !== undefined || body.recoverable_amount_kes !== undefined
          ? directRecov
          : Math.max(fvlcdMinor, viuMinor);
      const allowReversal = Boolean(body.allow_reversal);
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 160) : '';
      const nowIso = new Date().toISOString();
      const actor = ctx.staff_id || ctx.uid;

      try {
        const { calc, journal } = buildAssetImpairmentJournalInput({
          asset,
          test_date: testDate,
          recoverable_amount_minor: recoverableMinor,
          allow_reversal: allowReversal,
          notes,
          created_by: actor,
          created_at: nowIso,
        });

        const newStatus =
          calc.outcome === 'IMPAIRED'
            ? 'IMPAIRED'
            : calc.outcome === 'REVERSED' && calc.new_impairment_loss_minor === 0
            ? 'ACTIVE'
            : asset.status;

        const updateStmt = env.DB.prepare(
          `UPDATE fixed_assets
           SET impairment_loss_minor = ?,
               revaluation_reserve_minor = ?,
               carrying_amount_minor = ?,
               status = ?,
               updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(
          calc.new_impairment_loss_minor,
          calc.new_revaluation_reserve_minor,
          calc.carrying_after_minor,
          newStatus,
          nowIso,
          asset.id,
          businessId,
          asset.branch_id
        );

        const evType = calc.outcome === 'REVERSED' ? 'IMPAIRMENT_REVERSAL' : 'IMPAIRMENT';
        const evStmt = env.DB.prepare(
          `INSERT INTO fixed_asset_events (
            id, business_id, branch_id, asset_id, event_type, event_date, period_ym,
            amount_minor, carrying_before_minor, carrying_after_minor, gain_loss_minor,
            reserve_delta_minor, recoverable_amount_minor, journal_id, notes,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          makeEntityId('faev'),
          businessId,
          asset.branch_id,
          asset.id,
          evType,
          testDate,
          periodYmFromDate(testDate),
          Math.abs(calc.impairment_loss_delta_minor),
          calc.carrying_before_minor,
          calc.carrying_after_minor,
          calc.pnl_impact_minor,
          -calc.reserve_absorbed_minor,
          calc.recoverable_amount_minor,
          journal ? journal.id! : null,
          notes || `Impairment test (${calc.outcome})`,
          `ev_imp:${scopedIdempotencyKey}`,
          actor,
          nowIso
        );

        const resultPayload = {
          asset_id: asset.id,
          outcome: calc.outcome,
          carrying_before_minor: calc.carrying_before_minor,
          carrying_after_minor: calc.carrying_after_minor,
          recoverable_amount_minor: calc.recoverable_amount_minor,
          impairment_loss_delta_minor: calc.impairment_loss_delta_minor,
          journal_id: journal ? journal.id! : null,
        };
        const idemStmt = buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'fixed_asset_impair',
          asset.id,
          resultPayload,
          nowIso
        );

        if (journal) {
          await postJournal(env.DB, journal, `fa_imp:${scopedIdempotencyKey}`, {
            allowAdjustingInSoftLock: true,
            extraStatements: [updateStmt, evStmt, idemStmt],
          });
        } else {
          await execBatches(env.DB, [evStmt, idemStmt]);
        }

        return jsonResponse({ ok: true, ...resultPayload });
      } catch (err) {
        rethrowAssetError(err);
      }
    });

    // 8. Disposal with gain or loss
    router.post('/api/v2/fixed-assets/assets/:id/dispose', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const assetId = params.id;

      const raw = await env.DB.prepare(
        `SELECT * FROM fixed_assets WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, assetId)
        .first<Record<string, unknown>>();
      if (!raw) throw new GuardError(404, 'ASSET_NOT_FOUND', 'Fixed asset not found.');
      const asset = normalizeAssetRow(raw);
      requirePermission(ctx, 'ledger.post', asset.branch_id);
      const scopedIdempotencyKey = branchScopedIdempotencyKey(asset.branch_id, idempotencyKey);
      const prior = await checkSyncIdempotency(env.DB, businessId, 'fixed_asset_disposal', scopedIdempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });

      const disposalDate = String(body.disposal_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const proceedsMinor = Math.max(0, parseMinor(body.proceeds_minor, body.proceeds_kes));
      const proceedsAcct = String(body.proceeds_account_code || '1030').trim().slice(0, 16);
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 160) : '';
      const nowIso = new Date().toISOString();
      const actor = ctx.staff_id || ctx.uid;

      try {
        const { calc, journal } = buildAssetDisposalJournalInput({
          asset,
          disposal_date: disposalDate,
          proceeds_minor: proceedsMinor,
          proceeds_account_code: proceedsAcct,
          notes,
          created_by: actor,
          created_at: nowIso,
        });

        const updateStmt = env.DB.prepare(
          `UPDATE fixed_assets
           SET status = 'DISPOSED',
               carrying_amount_minor = 0,
               revaluation_reserve_minor = 0,
               disposal_date = ?,
               disposal_proceeds_minor = ?,
               disposal_gain_loss_minor = ?,
               disposal_journal_id = ?,
               updated_at = ?
           WHERE id = ? AND business_id = ? AND branch_id = ?`
        ).bind(
          disposalDate,
          calc.proceeds_minor,
          calc.gain_loss_minor,
          journal.id!,
          nowIso,
          asset.id,
          businessId,
          asset.branch_id
        );

        const evStmt = env.DB.prepare(
          `INSERT INTO fixed_asset_events (
            id, business_id, branch_id, asset_id, event_type, event_date, period_ym,
            amount_minor, carrying_before_minor, carrying_after_minor, gain_loss_minor,
            reserve_delta_minor, recoverable_amount_minor, journal_id, notes,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, 'DISPOSAL', ?, ?, ?, ?, 0, ?, ?, NULL, ?, ?, ?, ?, ?)`
        ).bind(
          makeEntityId('faev'),
          businessId,
          asset.branch_id,
          asset.id,
          disposalDate,
          periodYmFromDate(disposalDate),
          calc.proceeds_minor,
          calc.carrying_amount_minor,
          calc.gain_loss_minor,
          -calc.reserve_release_minor,
          journal.id!,
          notes || `Disposed for ${calc.proceeds_minor} minor`,
          `ev_disp:${scopedIdempotencyKey}`,
          actor,
          nowIso
        );

        const resultPayload = {
          asset_id: asset.id,
          proceeds_minor: calc.proceeds_minor,
          carrying_amount_minor: calc.carrying_amount_minor,
          gain_loss_minor: calc.gain_loss_minor,
          journal_id: journal.id!,
        };
        const idemStmt = buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          scopedIdempotencyKey,
          'fixed_asset_disposal',
          asset.id,
          resultPayload,
          nowIso
        );

        await postJournal(env.DB, journal, `fa_disp:${scopedIdempotencyKey}`, {
          extraStatements: [updateStmt, evStmt, idemStmt],
        });

        return jsonResponse({ ok: true, ...resultPayload });
      } catch (err) {
        rethrowAssetError(err);
      }
    });

    // 9. Run or Enqueue Monthly Depreciation Job
    router.post('/api/v2/fixed-assets/depreciation/run', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = branchScopedIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const periodYm =
        typeof body.period_ym === 'string' && /^\d{4}-\d{2}$/.test(body.period_ym.trim())
          ? body.period_ym.trim()
          : new Date().toISOString().slice(0, 7);
      const unitsByAsset =
        body.units_by_asset && typeof body.units_by_asset === 'object'
          ? (body.units_by_asset as Record<string, number>)
          : undefined;
      const mode = body.mode === 'enqueue' ? 'enqueue' : 'immediate';

      if (mode === 'enqueue') {
        const bus = new D1JobBus(env.DB);
        const enq = await bus.enqueue({
          business_id: businessId,
          branch_id: branchId,
          type: 'fixed_asset_depreciation',
          payload: { period_ym: periodYm, units_by_asset: unitsByAsset || {} },
          idempotency_key: idempotencyKey,
        });
        return jsonResponse({ ok: true, mode: 'enqueue', job: enq.job, deduplicated: enq.deduplicated });
      }

      try {
        const res = await runFixedAssetMonthlyDepreciation(env.DB, {
          businessId,
          branchId,
          periodYm,
          unitsByAsset,
          triggeredBy: 'manual',
          actorUid: ctx.staff_id || ctx.uid,
          idempotencyKey,
        });
        return jsonResponse({ ok: true, mode: 'immediate', ...res });
      } catch (err) {
        rethrowAssetError(err);
      }
    });

    // 10. Create IFRS 16 Lease & Amortisation Schedule
    router.post('/api/v2/fixed-assets/leases', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = branchScopedIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const prior = await checkSyncIdempotency(env.DB, businessId, 'fixed_asset_leases', idempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });

      const nowIso = new Date().toISOString();
      const lessorName = String(body.lessor_name || '').trim().slice(0, 100);
      const assetDesc = String(body.asset_description || '').trim().slice(0, 140);
      const startDate = String(body.start_date || nowIso.slice(0, 10)).slice(0, 10);
      const termMonths = Math.max(1, Math.min(360, Math.trunc(Number(body.term_months || 12))));
      const frequency: LeaseFrequency =
        body.payment_frequency === 'quarterly' ? 'quarterly' : 'monthly';
      const paymentMinor = parseMinor(body.payment_minor, body.payment_kes);
      const directCostsMinor = Math.max(
        0,
        parseMinor(body.initial_direct_costs_minor, body.initial_direct_costs_kes)
      );

      if (!lessorName || !assetDesc || paymentMinor <= 0) {
        throw new GuardError(
          400,
          'INVALID_LEASE',
          'lessor_name, asset_description, and positive payment_minor/payment_kes are required.'
        );
      }

      const { rules } = await ensureSettingsAndRules(env.DB, businessId, nowIso);
      const ibrRule = resolveEffectiveFixedAssetRule(rules, 'LEASE_DEFAULT_IBR_BPS', startDate);
      const discountRateBps =
        body.discount_rate_bps !== undefined && body.discount_rate_bps !== null
          ? Math.max(0, Math.trunc(Number(body.discount_rate_bps)))
          : ibrRule
          ? Math.max(0, Math.trunc(Number(ibrRule.numeric_value || 0)))
          : 0;

      const leaseId = makeEntityId('false');
      const leaseCode =
        typeof body.lease_code === 'string' && body.lease_code.trim()
          ? body.lease_code.trim().toUpperCase().slice(0, 24)
          : `LSE-${leaseId.slice(-6).toUpperCase()}`;
      const locationId = typeof body.location_id === 'string' && body.location_id.trim()
        ? body.location_id.trim().slice(0, 64)
        : null;
      if (locationId) {
        const location = await env.DB.prepare('SELECT id FROM fixed_asset_locations WHERE business_id = ? AND id = ? AND branch_id = ? AND active = 1 LIMIT 1')
          .bind(businessId, locationId, branchId).first<{ id: string }>();
        if (!location) throw new GuardError(404, 'LOCATION_NOT_FOUND', 'Lease location not found in this branch.');
      }
      const actor = ctx.staff_id || ctx.uid;
      const verification =
        body.discount_rate_bps !== undefined || ibrRule?.verification_status === 'VERIFIED'
          ? 'VERIFIED'
          : 'NEEDS_VERIFICATION';

      try {
        const { recognition, lines } = generateLeaseAmortisationSchedule({
          start_date: startDate,
          term_months: termMonths,
          payment_frequency: frequency,
          payment_minor: paymentMinor,
          discount_rate_bps: discountRateBps,
          initial_direct_costs_minor: directCostsMinor,
        });

        const recJournal = buildLeaseRecognitionJournalInput({
          business_id: businessId,
          branch_id: branchId,
          lease_id: leaseId,
          lease_code: leaseCode,
          asset_description: assetDesc,
          start_date: startDate,
          initial_rou_minor: recognition.initial_rou_minor,
          initial_liability_minor: recognition.initial_liability_minor,
          initial_direct_costs_minor: directCostsMinor,
          direct_costs_account_code: String(body.direct_costs_account_code || '1030').trim(),
          created_by: actor,
          created_at: nowIso,
        });

        const leaseStmt = env.DB.prepare(
          `INSERT INTO fixed_asset_leases (
            id, business_id, branch_id, location_id, lease_code, lessor_name, asset_description,
            start_date, term_months, payment_frequency, payment_minor, discount_rate_bps,
            initial_direct_costs_minor, initial_rou_minor, initial_liability_minor,
            rou_accum_dep_minor, liability_balance_minor, status, origin_journal_id,
            verification_status, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`
        ).bind(
          leaseId,
          businessId,
          branchId,
          locationId,
          leaseCode,
          lessorName,
          assetDesc,
          startDate,
          termMonths,
          frequency,
          paymentMinor,
          discountRateBps,
          directCostsMinor,
          recognition.initial_rou_minor,
          recognition.initial_liability_minor,
          recognition.initial_liability_minor,
          recJournal.id!,
          verification,
          idempotencyKey,
          actor,
          nowIso,
          nowIso
        );

        const lineStmts = lines.map((ln) =>
          env.DB.prepare(
            `INSERT INTO fixed_asset_lease_schedule_lines (
              id, business_id, lease_id, seq, period_ym, due_date,
              opening_liability_minor, payment_minor, interest_minor, principal_minor,
              closing_liability_minor, rou_dep_minor, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`
          ).bind(
            makeEntityId('flsl'),
            businessId,
            leaseId,
            ln.seq,
            ln.period_ym,
            ln.due_date,
            ln.opening_liability_minor,
            ln.payment_minor,
            ln.interest_minor,
            ln.principal_minor,
            ln.closing_liability_minor,
            ln.rou_dep_minor
          )
        );

        const resultPayload = {
          lease_id: leaseId,
          lease_code: leaseCode,
          initial_rou_minor: recognition.initial_rou_minor,
          initial_liability_minor: recognition.initial_liability_minor,
          periods_count: lines.length,
          origin_journal_id: recJournal.id!,
        };
        const idemStmt = buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'fixed_asset_leases',
          leaseId,
          resultPayload,
          nowIso
        );

        await postJournal(env.DB, recJournal, `lse_rec:${idempotencyKey}`, {
          extraStatements: [leaseStmt, ...lineStmts, idemStmt],
        });

        return jsonResponse({ ok: true, ...resultPayload }, 201);
      } catch (err) {
        rethrowAssetError(err);
      }
    });

    // 11. Post Lease Schedule Period (Interest/Principal Payment + ROU Depreciation)
    router.post('/api/v2/fixed-assets/leases/:id/post-period', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const leaseId = params.id;

      const lease = await env.DB.prepare(
        `SELECT * FROM fixed_asset_leases WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, leaseId)
        .first<LeaseEntityRow>();

      if (!lease) throw new GuardError(404, 'LEASE_NOT_FOUND', 'Lease not found.');
      requirePermission(ctx, 'ledger.post', lease.branch_id);
      const scopedIdempotencyKey = branchScopedIdempotencyKey(lease.branch_id, idempotencyKey);
      const prior = await checkSyncIdempotency(env.DB, businessId, 'fixed_asset_lease_post', scopedIdempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });

      const nextLine = body.line_id
        ? await env.DB.prepare(
            `SELECT * FROM fixed_asset_lease_schedule_lines
             WHERE business_id = ? AND lease_id = ? AND id = ?
             LIMIT 1`
          )
            .bind(businessId, leaseId, String(body.line_id))
            .first<LeaseScheduleLineGenerated & { id: string; status: string }>()
        : await env.DB.prepare(
            `SELECT * FROM fixed_asset_lease_schedule_lines
             WHERE business_id = ? AND lease_id = ? AND status = 'PENDING'
             ORDER BY seq ASC
             LIMIT 1`
          )
            .bind(businessId, leaseId)
            .first<LeaseScheduleLineGenerated & { id: string; status: string }>();
      if (!nextLine) throw new GuardError(404, 'SCHEDULE_COMPLETE', 'No pending lease schedule line found.');
      if (nextLine.status === 'POSTED') {
        throw new GuardError(409, 'ALREADY_POSTED', 'Lease period is already posted.');
      }

      const nowIso = new Date().toISOString();
      const actor = ctx.staff_id || ctx.uid;
      const cashAcct = String(body.cash_account_code || '1030').trim().slice(0, 16);

      try {
        const { paymentJournal, rouDepJournal } = buildLeasePeriodPostingInputs({
          business_id: businessId,
          branch_id: lease.branch_id,
          lease_id: lease.id,
          lease_code: lease.lease_code,
          line: nextLine,
          cash_account_code: cashAcct,
          created_by: actor,
          created_at: nowIso,
        });

        const [coa, periodRow] = await Promise.all([
          ensureBusinessCoa(env.DB, businessId),
          env.DB.prepare(
            `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
             FROM accounting_periods
             WHERE business_id = ? AND period_ym = ?
             LIMIT 1`
          )
            .bind(businessId, nextLine.period_ym)
            .first<any>()
            .catch(() => null),
        ]);

        const payValidated = prepareJournalPosting({
          input: paymentJournal,
          idempotencyKey: `lse_pay:${lease.id}:${nextLine.id}`,
          coa,
          period: periodRow,
        });

        const stmts: D1Statement[] = [...buildPostingD1Statements(env.DB, payValidated)];
        let depJournalId: string | null = null;
        if (rouDepJournal) {
          const depValidated = prepareJournalPosting({
            input: rouDepJournal,
            idempotencyKey: `lse_dep:${lease.id}:${nextLine.id}`,
            coa,
            period: periodRow,
            allowAdjustingInSoftLock: true,
          });
          depJournalId = depValidated.entry.id;
          stmts.push(...buildPostingD1Statements(env.DB, depValidated));
        }

        const newRouAccum = lease.rou_accum_dep_minor + nextLine.rou_dep_minor;
        const newLiabBal = nextLine.closing_liability_minor;
        const newStatus = newLiabBal <= 0 ? 'COMPLETED' : lease.status;

        stmts.push(
          env.DB.prepare(
            `UPDATE fixed_asset_lease_schedule_lines
             SET status = 'POSTED', payment_journal_id = ?, dep_journal_id = ?, posted_at = ?
             WHERE id = ? AND business_id = ? AND lease_id = ?`
          ).bind(payValidated.entry.id, depJournalId, nowIso, nextLine.id, businessId, lease.id),
          env.DB.prepare(
            `UPDATE fixed_asset_leases
             SET rou_accum_dep_minor = ?, liability_balance_minor = ?, status = ?, updated_at = ?
             WHERE id = ? AND business_id = ? AND branch_id = ?`
          ).bind(newRouAccum, newLiabBal, newStatus, nowIso, lease.id, businessId, lease.branch_id)
        );

        const resultPayload = {
          lease_id: lease.id,
          line_id: nextLine.id,
          seq: nextLine.seq,
          payment_journal_id: payValidated.entry.id,
          dep_journal_id: depJournalId,
          closing_liability_minor: newLiabBal,
        };
        stmts.push(
          buildSyncIdempotencyStmt(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'fixed_asset_lease_post',
            nextLine.id,
            resultPayload,
            nowIso
          )
        );

        await execBatches(env.DB, stmts);
        return jsonResponse({ ok: true, ...resultPayload });
      } catch (err) {
        rethrowAssetError(err);
      }
    });

    // 12. Compute & Record Deferred Tax Placeholder (behind setting)
    router.post('/api/v2/fixed-assets/deferred-tax/compute', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireConsolidatedScope(ctx);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const prior = await checkSyncIdempotency(env.DB, businessId, 'deferred_tax_snapshots', idempotencyKey);
      if (prior) return jsonResponse({ ok: true, deduplicated: true, ...prior });

      const nowIso = new Date().toISOString();
      const periodYm =
        typeof body.period_ym === 'string' && /^\d{4}-\d{2}$/.test(body.period_ym.trim())
          ? body.period_ym.trim()
          : nowIso.slice(0, 7);
      const asOfDate = periodEndIsoDate(periodYm);

      const [{ settings, rules }, assetRes, leaseRes, lastSnap] = await Promise.all([
        ensureSettingsAndRules(env.DB, businessId, nowIso),
        env.DB.prepare(`SELECT * FROM fixed_assets WHERE business_id = ? AND status != 'DISPOSED' LIMIT 200`)
          .bind(businessId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(`SELECT * FROM fixed_asset_leases WHERE business_id = ? AND status = 'ACTIVE' LIMIT 100`)
          .bind(businessId)
          .all<LeaseEntityRow>()
          .catch(() => ({ results: [] as LeaseEntityRow[] })),
        env.DB.prepare(
          `SELECT dtl_minor, dta_minor FROM deferred_tax_snapshots
           WHERE business_id = ? AND journal_id IS NOT NULL
           ORDER BY created_at DESC LIMIT 1`
        )
          .bind(businessId)
          .first<{ dtl_minor: number; dta_minor: number }>()
          .catch(() => null),
      ]);

      if (!settings.deferred_tax_enabled) {
        throw new GuardError(
          409,
          'DEFERRED_TAX_DISABLED',
          'Deferred tax placeholders are disabled in Fixed Asset Settings.'
        );
      }

      const assets = (assetRes.results || []).map(normalizeAssetRow);
      const leases = leaseRes.results || [];
      const calc = computeDeferredTaxPlaceholder({
        enabled: true,
        period_ym: periodYm,
        as_of_date: asOfDate,
        assets,
        leases,
        rules,
      });

      const snapId = makeEntityId('dts');
      const shouldPostJournal =
        Boolean(body.post_journal) &&
        calc.tax_rate_bps > 0 &&
        calc.verification_status === 'VERIFIED';

      if (Boolean(body.post_journal) && !shouldPostJournal) {
        throw new GuardError(
          400,
          'TAX_RULE_UNVERIFIED',
          'Cannot post deferred tax journal while DEFERRED_TAX_RATE_BPS is 0 or NEEDS_VERIFICATION.'
        );
      }

      try {
        const journalInput = shouldPostJournal
          ? buildDeferredTaxPlaceholderJournalInput({
              business_id: businessId,
              branch_id: branchId,
              snapshot_id: snapId,
              as_of_date: asOfDate,
              target_dtl_minor: calc.dtl_minor,
              target_dta_minor: calc.dta_minor,
              prior_dtl_minor: lastSnap?.dtl_minor || 0,
              prior_dta_minor: lastSnap?.dta_minor || 0,
              created_by: ctx.staff_id || ctx.uid,
              created_at: nowIso,
            })
          : null;

        const snapStmt = env.DB.prepare(
          `INSERT INTO deferred_tax_snapshots (
            id, business_id, period_ym, as_of_date, total_accounting_nbv_minor,
            total_tax_wdv_minor, total_rou_net_minor, taxable_temp_diff_minor,
            deductible_temp_diff_minor, tax_rate_bps, dtl_minor, dta_minor,
            verification_status, journal_id, breakdown_json, idempotency_key,
            created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          snapId,
          businessId,
          periodYm,
          asOfDate,
          calc.total_accounting_nbv_minor,
          calc.total_tax_wdv_minor,
          calc.total_rou_net_minor,
          calc.taxable_temp_diff_minor,
          calc.deductible_temp_diff_minor,
          calc.tax_rate_bps,
          calc.dtl_minor,
          calc.dta_minor,
          calc.verification_status,
          journalInput ? journalInput.id! : null,
          JSON.stringify(calc.items),
          idempotencyKey,
          ctx.staff_id || ctx.uid,
          nowIso
        );

        const resultPayload = {
          snapshot_id: snapId,
          period_ym: periodYm,
          dtl_minor: calc.dtl_minor,
          dta_minor: calc.dta_minor,
          tax_rate_bps: calc.tax_rate_bps,
          journal_id: journalInput ? journalInput.id! : null,
        };
        const idemStmt = buildSyncIdempotencyStmt(
          env.DB,
          businessId,
          idempotencyKey,
          'deferred_tax_snapshots',
          snapId,
          resultPayload,
          nowIso
        );

        if (journalInput) {
          await postJournal(env.DB, journalInput, `dtax:${idempotencyKey}`, {
            allowAdjustingInSoftLock: true,
            extraStatements: [snapStmt, idemStmt],
          });
        } else {
          await execBatches(env.DB, [snapStmt, idemStmt]);
        }

        return jsonResponse({ ok: true, calculation: calc, ...resultPayload });
      } catch (err) {
        rethrowAssetError(err);
      }
    });

    // 13. Asset Register Report & Depreciation Schedule Export Data
    router.get('/api/v2/fixed-assets/reports/register', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'reports.view', branchId || undefined);
      const periodYm =
        (url.searchParams.get('period_ym') || '').trim().slice(0, 7) ||
        new Date().toISOString().slice(0, 7);
      const horizon = Math.max(1, Math.min(36, Math.trunc(Number(url.searchParams.get('horizon_months') || 12))));

      const [assetRes, locRes, catRes, histRes, leaseRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM fixed_assets WHERE business_id = ? AND (? IS NULL OR branch_id = ?) ORDER BY asset_category ASC, name ASC LIMIT 200`
        )
          .bind(businessId, branchId, branchId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(`SELECT id, code, name, branch_id FROM fixed_asset_locations WHERE business_id = ? AND (? IS NULL OR branch_id = ?) LIMIT 100`)
          .bind(businessId, branchId, branchId)
          .all<{ id: string; code: string; name: string; branch_id: string }>()
          .catch(() => ({ results: [] as { id: string; code: string; name: string; branch_id: string }[] })),
        env.DB.prepare(`SELECT id, code, name FROM fixed_asset_categories WHERE business_id = ? LIMIT 100`)
          .bind(businessId)
          .all<{ id: string; code: string; name: string }>()
          .catch(() => ({ results: [] as { id: string; code: string; name: string }[] })),
        env.DB.prepare(
          `SELECT l.asset_id, l.period_ym, l.method, l.units_used, l.opening_nbv_minor,
                  l.depreciation_minor, l.closing_nbv_minor, l.journal_id
           FROM fixed_asset_depreciation_lines l
           INNER JOIN fixed_assets a ON a.id = l.asset_id AND a.business_id = l.business_id
           WHERE l.business_id = ? AND (? IS NULL OR a.branch_id = ?)
           ORDER BY l.period_ym DESC, l.asset_id ASC
           LIMIT 300`
        )
          .bind(businessId, branchId, branchId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(`SELECT * FROM fixed_asset_leases WHERE business_id = ? AND (? IS NULL OR branch_id = ?) LIMIT 100`)
          .bind(businessId, branchId, branchId)
          .all<LeaseEntityRow>()
          .catch(() => ({ results: [] as LeaseEntityRow[] })),
      ]);

      const locById = new Map((locRes.results || []).map((l) => [l.id, l]));
      const catById = new Map((catRes.results || []).map((c) => [c.id, c]));

      const registerRows = (assetRes.results || []).map((raw) => {
        const asset = normalizeAssetRow(raw);
        const loc = asset.location_id ? locById.get(asset.location_id) : undefined;
        const cat = asset.category_id ? catById.get(asset.category_id) : undefined;
        return {
          ...asset,
          category_label: cat ? `${cat.code} - ${cat.name}` : asset.asset_category,
          location_label: loc ? `${loc.code} - ${loc.name}` : asset.branch_id,
        };
      });

      const projectedSchedule: Array<{
        asset_id: string;
        asset_code: string;
        asset_name: string;
        method: DepreciationMethod;
        period_ym: string;
        opening_nbv_minor: number;
        depreciation_minor: number;
        closing_nbv_minor: number;
      }> = [];

      for (const asset of registerRows.slice(0, 100)) {
        if (asset.status === 'DISPOSED' || asset.status === 'FULLY_DEPRECIATED') continue;
        const proj = generateProjectedDepreciationSchedule({
          asset,
          startPeriodYm: periodYm,
          horizonMonths: horizon,
        });
        for (const p of proj) {
          projectedSchedule.push({
            asset_id: asset.id,
            asset_code: asset.asset_code || asset.id,
            asset_name: asset.name,
            method: asset.depreciation_method,
            ...p,
          });
        }
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        horizon_months: horizon,
        register: registerRows,
        posted_depreciation_history: histRes.results || [],
        projected_depreciation_schedule: projectedSchedule,
        leases: leaseRes.results || [],
      });
    });
  },
};
