import {
  JournalPostingError,
  prepareJournalPosting,
  type AccountingPeriodRecord,
  type PostingJournalInput,
} from '../../../src/shared/accounting/posting.ts';
import {
  resolveEffectiveEngineSwitch,
  resolveEffectiveOperationsRule,
  type EngineFeatureSwitchRecord,
  type OperationsEngineRuleRecord,
  type ResolvedEngineState,
  type ReusableEngineKey,
} from '../../../src/shared/engineSwitches.ts';
import {
  applyIssueToValuationState,
  applyReceiptToValuationState,
  createEmptySkuValuationState,
  InventoryValuationError,
  resolveEffectiveStandardCost,
  resolveEffectiveValuationPolicy,
  type InventoryCostLayer,
  type InventoryValuationPolicyRecord,
  type SkuValuationState,
  type StandardCostRuleRecord,
} from '../../../src/shared/inventory/valuation.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from './guards.ts';
import { buildPostingD1Statements, ensureBusinessCoa } from '../accounting/posting.ts';
import type { WorkerModule } from '../registry.ts';

export type D1Statement = ReturnType<Env['DB']['prepare']>;

export const MAX_D1_BATCH = 100;
export const IDEMPOTENCY_TTL_SEC = 86_400;

export function nextId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

export function cleanText(val: unknown, maxLen = 140): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

export function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

export function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBranchId(ctx, requested);
}

export function resolveLegalEntityId(ctx: BusinessContext, branchId: string): string {
  return ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
}

export function effectiveActorUid(ctx: BusinessContext): string {
  return ctx.staff_id || ctx.uid;
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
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

export function extractIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  return typeof body.idempotency_key === 'string'
    ? body.idempotency_key.trim().slice(0, 128)
    : '';
}

export function requireIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const key = extractIdempotencyKey(request, body);
  if (!key) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return key;
}

export async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ result_json: string }>()
    .catch(() => null);
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function buildIdempotencyStatement(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: unknown,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  return db
    .prepare(
      `INSERT INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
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

export async function runBatches(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_D1_BATCH) {
    const chunk = statements.slice(i, i + MAX_D1_BATCH);
    try {
      if (typeof db.batch === 'function') {
        await db.batch(chunk);
      } else {
        for (const stmt of chunk) {
          await stmt.run();
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('STOCK_RESERVATION_CAPACITY_EXCEEDED')) {
        throw new GuardError(
          409,
          'INSUFFICIENT_AVAILABLE_STOCK',
          'Stock availability changed while reserving. Refresh stock and retry.'
        );
      }
      throw err;
    }
  }
}

export function buildReservedQtyIncrementStatements(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    quantitiesBySku: Map<string, number>;
    nowIso: string;
    incrementRev?: boolean;
  }
): D1Statement[] {
  const entries = [...opts.quantitiesBySku.entries()].filter(
    ([skuId, qty]) => Boolean(skuId) && Number.isFinite(qty) && qty > 0
  );
  const statements: D1Statement[] = [];

  // 30 SKUs => at most 94 bind parameters, below D1/SQLite's 100-variable ceiling.
  for (let offset = 0; offset < entries.length; offset += 30) {
    const chunk = entries.slice(offset, offset + 30);
    const skuIds = chunk.map(([skuId]) => skuId);
    const caseSql = chunk.map(() => 'WHEN ? THEN ?').join(' ');
    const skuPlaceholders = skuIds.map(() => '?').join(', ');
    const revSql = opts.incrementRev ? ', rev = rev + 1' : '';
    statements.push(
      db
        .prepare(
          `UPDATE vendor_stock_levels
           SET reserved_qty = COALESCE(reserved_qty, 0) + CASE sku_id ${caseSql} ELSE 0 END${revSql},
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
             AND sku_id IN (${skuPlaceholders})`
        )
        .bind(
          ...chunk.flatMap(([skuId, qty]) => [skuId, qty]),
          opts.nowIso,
          opts.businessId,
          opts.branchId,
          opts.warehouseId,
          ...skuIds
        )
    );
  }

  return statements;
}

export function rethrowDomainError(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof InventoryValuationError || err instanceof JournalPostingError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  if (
    err &&
    typeof err === 'object' &&
    'code' in err &&
    'status' in err &&
    typeof (err as { code?: unknown }).code === 'string' &&
    typeof (err as { status?: unknown }).status === 'number'
  ) {
    const typed = err as { status: number; code: string; message?: string };
    throw new GuardError(typed.status, typed.code, typed.message || typed.code);
  }
  throw err;
}

export async function loadBusinessSwitches(
  db: Env['DB'],
  businessId: string
): Promise<EngineFeatureSwitchRecord[]> {
  const selectSql = `SELECT id, business_id, branch_id, engine_key, vertical_id, enabled,
            effective_from, effective_to, verification_status, config_json, notes,
            updated_by, created_at, updated_at
     FROM engine_feature_switches
     WHERE business_id = ?
     ORDER BY effective_from DESC
     LIMIT 60`;
  const res = await db
    .prepare(selectSql)
    .bind(businessId)
    .all<EngineFeatureSwitchRecord>()
    .catch(() => ({ results: [] as EngineFeatureSwitchRecord[] }));
  if ((res.results || []).length > 0) return res.results;

  const nowIso = new Date().toISOString();
  const defaults: Array<[string, ReusableEngineKey, string, string]> = [
    [
      `engsw_ful_${businessId}`,
      'FULFILLMENT',
      '{"picking":true,"packing":true,"delivery_notes":true,"dispatch_tracking":true}',
      'Default Phase-2 Fulfillment switch (NEEDS_VERIFICATION per vertical).',
    ],
    [
      `engsw_bom_${businessId}`,
      'BOM_PRODUCTION',
      '{"multi_revision_bom":true,"wip_journals":true,"variance_posting":true}',
      'Default Phase-2 BOM & Production switch (NEEDS_VERIFICATION per vertical).',
    ],
    [
      `engsw_prj_${businessId}`,
      'PROJECTS',
      '{"budgets":true,"milestones":true,"labour_materials":true,"profitability":true}',
      'Default Phase-2 Projects switch (NEEDS_VERIFICATION per vertical).',
    ],
  ];
  await runBatches(
    db,
    defaults.map(([id, engineKey, configJson, notes]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO engine_feature_switches (
            id, business_id, branch_id, engine_key, vertical_id, enabled,
            effective_from, effective_to, verification_status, config_json, notes, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, NULL, 1, '2024-01-01', NULL, 'NEEDS_VERIFICATION', ?, ?, ?, ?)`
        )
        .bind(id, businessId, engineKey, configJson, notes, nowIso, nowIso)
    )
  ).catch(() => undefined);

  const seeded = await db
    .prepare(selectSql)
    .bind(businessId)
    .all<EngineFeatureSwitchRecord>()
    .catch(() => ({ results: [] as EngineFeatureSwitchRecord[] }));
  return seeded.results || [];
}

export async function assertEngineEnabled(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  engineKey: ReusableEngineKey,
  asOfDate = todayIsoDate()
): Promise<ResolvedEngineState> {
  const rows = await loadBusinessSwitches(db, businessId);
  const resolved = resolveEffectiveEngineSwitch(rows, {
    business_id: businessId,
    branch_id: branchId,
    engine_key: engineKey,
    as_of_date: asOfDate,
  });
  if (!resolved.enabled) {
    throw new GuardError(
      403,
      'ENGINE_DISABLED',
      `Engine '${engineKey}' is currently switched off for this branch/vertical.`
    );
  }
  return resolved;
}

export async function loadOperationsRules(
  db: Env['DB'],
  businessId: string,
  domain: ReusableEngineKey
): Promise<OperationsEngineRuleRecord[]> {
  const selectSql = `SELECT id, business_id, branch_id, domain, rule_code, rule_value_text,
            rule_value_bps, rule_value_minor, effective_from, effective_to,
            verification_status, description, updated_by, created_at, updated_at
     FROM operations_engine_rules
     WHERE business_id = ? AND domain = ?
     ORDER BY effective_from DESC
     LIMIT 100`;
  const res = await db
    .prepare(selectSql)
    .bind(businessId, domain)
    .all<OperationsEngineRuleRecord>()
    .catch(() => ({ results: [] as OperationsEngineRuleRecord[] }));
  if ((res.results || []).length > 0) return res.results;

  const nowIso = new Date().toISOString();
  const domainDefaults: Record<
    ReusableEngineKey,
    Array<[string, string, string, number, string]>
  > = {
    FULFILLMENT: [
      [
        `oer_ful_git_${businessId}`,
        'DISPATCH_POST_GIT',
        '1',
        1,
        'Post Dr Goods-in-Transit (1320) / Cr Inventory (1300) when Delivery Note dispatches; transfer to COGS on delivery.',
      ],
      [
        `oer_ful_res_${businessId}`,
        'PICK_AUTO_RESERVE',
        '1',
        1,
        'Automatically reserve warehouse stock when creating or confirming a pick list.',
      ],
    ],
    BOM_PRODUCTION: [
      [
        `oer_bom_oh_${businessId}`,
        'OVERHEAD_ABSORPTION_RATE_BPS',
        '0',
        0,
        'Default factory overhead absorption rate in bps on direct labour (0 bps until verified).',
      ],
      [
        `oer_bom_var_${businessId}`,
        'VARIANCE_ALERT_THRESHOLD_BPS',
        '500',
        500,
        'Manufacturing cost variance alert threshold in bps (500 = 5%; verify per business policy).',
      ],
    ],
    PROJECTS: [
      [
        `oer_prj_oh_${businessId}`,
        'PROJECT_OVERHEAD_RATE_BPS',
        '0',
        0,
        'Default project overhead burden rate in bps on direct labour (0 bps until verified).',
      ],
      [
        `oer_prj_bgt_${businessId}`,
        'PROJECT_BUDGET_ALERT_BPS',
        '9000',
        9000,
        'Project budget consumption alert threshold in bps (9000 = 90%; verify per business policy).',
      ],
    ],
  };

  const rowsToSeed = domainDefaults[domain] || [];
  if (rowsToSeed.length > 0) {
    await runBatches(
      db,
      rowsToSeed.map(([id, ruleCode, valText, valBps, desc]) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO operations_engine_rules (
              id, business_id, branch_id, domain, rule_code, rule_value_text, rule_value_bps, rule_value_minor,
              effective_from, effective_to, verification_status, description, created_at, updated_at
            ) VALUES (?, ?, 'main', ?, ?, ?, ?, NULL, '2024-01-01', NULL, 'NEEDS_VERIFICATION', ?, ?, ?)`
          )
          .bind(id, businessId, domain, ruleCode, valText, valBps, desc, nowIso, nowIso)
      )
    ).catch(() => undefined);
  }

  const seeded = await db
    .prepare(selectSql)
    .bind(businessId, domain)
    .all<OperationsEngineRuleRecord>()
    .catch(() => ({ results: [] as OperationsEngineRuleRecord[] }));
  return seeded.results || [];
}

export function getEffectiveRule(
  rules: readonly OperationsEngineRuleRecord[],
  businessId: string,
  branchId: string,
  domain: ReusableEngineKey,
  ruleCode: string,
  asOfDate: string
): OperationsEngineRuleRecord | null {
  return resolveEffectiveOperationsRule(rules, {
    business_id: businessId,
    branch_id: branchId,
    domain,
    rule_code: ruleCode,
    as_of_date: asOfDate,
  });
}

const REQUIRED_OPERATIONS_COA: Array<
  [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE', 'DEBIT' | 'CREDIT', string, string, string]
> = [
  ['1120', 'Unbilled Project Revenue (Contract Asset)', 'ASSET', 'DEBIT', '1100', 'unbilled_revenue', '["core","projects","contract_asset"]'],
  ['1320', 'Goods in Transit', 'ASSET', 'DEBIT', '1200', 'inventory_transit', '["core","fulfillment","inventory_transit"]'],
  ['1345', 'Work-in-Progress (WIP) Inventory', 'ASSET', 'DEBIT', '1200', 'wip_inventory', '["core","cost_accounting","wip"]'],
  ['2250', 'Accrued Expenses & Direct Labour Payable', 'LIABILITY', 'CREDIT', '2200', 'accrual', '["core","manufacturing","accrual"]'],
  ['2320', 'Project Progress Billings & Contract Liability', 'LIABILITY', 'CREDIT', '2300', 'contract_liability', '["core","projects","progress_billing"]'],
  ['4020', 'Project & Service Revenue', 'REVENUE', 'CREDIT', '4000', 'service_revenue', '["core","projects","revenue"]'],
  ['5112', 'Standard Cost Manufacturing & Labour Variances', 'EXPENSE', 'DEBIT', '5005', 'cost_variance', '["core","cost_accounting","variance"]'],
  ['5238', 'Allocated Overhead & Cost Centre Absorption', 'EXPENSE', 'DEBIT', '5205', 'overhead_absorption', '["core","cost_accounting","overhead"]'],
];

async function loadOperationsPostingCoa(
  db: Env['DB'],
  businessId: string
): Promise<Awaited<ReturnType<typeof ensureBusinessCoa>>> {
  let coa = await ensureBusinessCoa(db, businessId);
  const existingCodes = new Set(coa.map((account) => account.account_code));
  const missingOpsCoa = REQUIRED_OPERATIONS_COA.filter(([code]) => !existingCodes.has(code));
  if (missingOpsCoa.length > 0) {
    const nowIso = new Date().toISOString();
    await runBatches(
      db,
      missingOpsCoa.map(([code, name, acctType, side, parentCode, subtype, tagsJson]) =>
        db.prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'core', ?, 1, 1, 1, ?, ?)`
        ).bind(businessId, code, name, acctType, side, side, parentCode, subtype, tagsJson, nowIso, nowIso)
      )
    ).catch(() => undefined);
    coa = await ensureBusinessCoa(db, businessId);
  }
  return coa;
}

export type BusinessJournalBuildInput = {
  journalInput: PostingJournalInput;
  idempotencyKey: string;
};

export async function buildJournalStatementsForBusiness(
  db: Env['DB'],
  businessId: string,
  journalInput: PostingJournalInput,
  idempotencyKey: string
): Promise<{ journal_id: string; statements: D1Statement[] }> {
  const { periodYmFromDate } = await import('../../../src/shared/erpAccounting.ts');
  const coa = await loadOperationsPostingCoa(db, businessId);
  const periodYm = periodYmFromDate(journalInput.entry_date);
  const [periodRow, dupRow] = await Promise.all([
    db.prepare(
      `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
       FROM accounting_periods WHERE business_id = ? AND period_ym = ? LIMIT 1`
    ).bind(businessId, periodYm).first<AccountingPeriodRecord>().catch(() => null),
    db.prepare(
      `SELECT id FROM journal_entries WHERE business_id = ? AND idempotency_key = ? LIMIT 1`
    ).bind(businessId, idempotencyKey).first<{ id: string }>().catch(() => null),
  ]);

  const validated = prepareJournalPosting({
    input: journalInput,
    idempotencyKey,
    coa,
    period: periodRow,
    duplicateKeyExists: Boolean(dupRow),
  });
  return {
    journal_id: validated.entry.id,
    statements: buildPostingD1Statements(db, validated, { recordSyncIdempotency: false }),
  };
}

/**
 * Build multiple journals for one business while sharing chart-of-accounts and
 * accounting-period reads. Idempotency keys are still checked before any
 * journal statements are returned; all tenant-scoped reads remain business-bound.
 */
export type BusinessJournalBuildResult =
  | { ok: true; journal_id: string; statements: D1Statement[] }
  | { ok: false; error: unknown };

/**
 * Prefetch shared business posting context once, then validate each journal
 * independently. This keeps per-item error isolation for batch workflows.
 * Context-read failures still throw so callers can safely fall back to the
 * original single-journal builder.
 */
export async function buildJournalStatementsForBusinessBatchSettled(
  db: Env['DB'],
  businessId: string,
  entries: BusinessJournalBuildInput[]
): Promise<BusinessJournalBuildResult[]> {
  if (entries.length === 0) return [];
  if (entries.some(({ journalInput }) => journalInput.business_id !== businessId)) {
    throw new Error('A business journal batch must not mix tenant IDs.');
  }
  const { periodYmFromDate } = await import('../../../src/shared/erpAccounting.ts');
  const coa = await loadOperationsPostingCoa(db, businessId);
  const periodYms = [...new Set(entries.map(({ journalInput }) => periodYmFromDate(journalInput.entry_date)))];
  const periods = new Map<string, AccountingPeriodRecord>();
  for (let offset = 0; offset < periodYms.length; offset += 80) {
    const chunk = periodYms.slice(offset, offset + 80);
    const placeholders = chunk.map(() => '?').join(', ');
    try {
      const rows = await db.prepare(
        `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
         FROM accounting_periods
         WHERE business_id = ? AND period_ym IN (${placeholders})`
      ).bind(businessId, ...chunk).all<AccountingPeriodRecord>();
      for (const row of rows.results || []) periods.set(row.period_ym, row);
    } catch {
      // Retain the old per-period fail-open behavior only if the bulk read fails.
      const fallbackPairs = await Promise.all(chunk.map(async (periodYm) => {
        const row = await db.prepare(
          `SELECT business_id, period_ym, status, locked_by, locked_at, lock_reason, updated_at
           FROM accounting_periods WHERE business_id = ? AND period_ym = ? LIMIT 1`
        ).bind(businessId, periodYm).first<AccountingPeriodRecord>().catch(() => null);
        return [periodYm, row] as const;
      }));
      for (const [periodYm, row] of fallbackPairs) {
        if (row) periods.set(periodYm, row);
      }
    }
  }

  const idempotencyKeys = [...new Set(entries.map(({ idempotencyKey }) => idempotencyKey))];
  const existingKeys = new Set<string>();
  for (let offset = 0; offset < idempotencyKeys.length; offset += 80) {
    const chunk = idempotencyKeys.slice(offset, offset + 80);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = await db.prepare(
      `SELECT idempotency_key FROM journal_entries
       WHERE business_id = ? AND idempotency_key IN (${placeholders})`
    ).bind(businessId, ...chunk).all<{ idempotency_key: string }>().catch(() => ({ results: [] }));
    for (const row of rows.results || []) existingKeys.add(row.idempotency_key);
  }

  return entries.map(({ journalInput, idempotencyKey }) => {
    try {
      const periodYm = periodYmFromDate(journalInput.entry_date);
      const validated = prepareJournalPosting({
        input: journalInput,
        idempotencyKey,
        coa,
        period: periods.get(periodYm) || null,
        duplicateKeyExists: existingKeys.has(idempotencyKey),
      });
      return {
        ok: true,
        journal_id: validated.entry.id,
        statements: buildPostingD1Statements(db, validated, { recordSyncIdempotency: false }),
      };
    } catch (error) {
      return { ok: false, error };
    }
  });
}

export async function buildJournalStatementsForBusinessBatch(
  db: Env['DB'],
  businessId: string,
  entries: BusinessJournalBuildInput[]
): Promise<Array<{ journal_id: string; statements: D1Statement[] }>> {
  const results = await buildJournalStatementsForBusinessBatchSettled(db, businessId, entries);
  const firstFailure = results.find((result) => !result.ok);
  if (firstFailure && !firstFailure.ok) throw firstFailure.error;
  return results.map((result) => {
    if (!result.ok) throw result.error;
    return { journal_id: result.journal_id, statements: result.statements };
  });
}

export interface LoadedSkuValuation {
  state: SkuValuationState;
  prevLayers: InventoryCostLayer[];
  skuCostMinor: number;
}

export async function loadSkuValuationState(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    skuId: string;
    asOfDate: string;
  }
): Promise<LoadedSkuValuation> {
  const [skuRow, stockRow, policyRes, stdRes, layersRes, maxSeqRow] = await Promise.all([
    db
      .prepare(
        'SELECT id, category, cost_price_minor FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1'
      )
      .bind(opts.businessId, opts.skuId)
      .first<{ id: string; category: string; cost_price_minor: number }>()
      .catch(() => null),
    db
      .prepare(
        'SELECT qty FROM vendor_stock_levels WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL LIMIT 1'
      )
      .bind(opts.businessId, opts.skuId, opts.branchId, opts.warehouseId)
      .first<{ qty: number }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT id, business_id, category, method, effective_from, effective_to,
                verification_status, reason, created_by, created_at, updated_at
         FROM inventory_valuation_policies
         WHERE business_id = ?
         ORDER BY effective_from DESC
         LIMIT 50`
      )
      .bind(opts.businessId)
      .all<InventoryValuationPolicyRecord>(),
    db
      .prepare(
        `SELECT id, business_id, sku_id, standard_cost_minor, effective_from, effective_to,
                verification_status, reason, created_by, created_at
         FROM inventory_standard_costs
         WHERE business_id = ? AND sku_id = ?
         ORDER BY effective_from DESC
         LIMIT 20`
      )
      .bind(opts.businessId, opts.skuId)
      .all<StandardCostRuleRecord>(),
    db
      .prepare(
        `SELECT id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
                lot_or_serial, batch_no, expiry_date, source_type, source_id, receipt_date,
                seq, unit_cost_minor, landed_addon_minor, original_qty, remaining_qty,
                remaining_value_minor, status, created_at, updated_at
         FROM inventory_cost_layers
         WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? AND status != 'EXHAUSTED'
         ORDER BY receipt_date ASC, seq ASC
         LIMIT 250`
      )
      .bind(opts.businessId, opts.skuId, opts.branchId, opts.warehouseId)
      .all<InventoryCostLayer>(),
    db
      .prepare(
        `SELECT COALESCE(MAX(seq), 0) AS max_seq
         FROM inventory_cost_layers
         WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
      )
      .bind(opts.businessId, opts.skuId, opts.branchId, opts.warehouseId)
      .first<{ max_seq: number }>()
      .catch(() => ({ max_seq: 0 })),
  ]);

  const category = cleanText(skuRow?.category, 64) || 'General';
  const policyResolv = resolveEffectiveValuationPolicy(policyRes.results || [], {
    business_id: opts.businessId,
    category,
    as_of_date: opts.asOfDate,
  });
  const stdRule = resolveEffectiveStandardCost(stdRes.results || [], {
    business_id: opts.businessId,
    sku_id: opts.skuId,
    as_of_date: opts.asOfDate,
  });

  const base = createEmptySkuValuationState({
    business_id: opts.businessId,
    branch_id: opts.branchId,
    warehouse_id: opts.warehouseId,
    sku_id: opts.skuId,
    category,
    method: policyResolv.method,
    standard_cost_minor: stdRule ? Number(stdRule.standard_cost_minor) : null,
  });

  const activeLayers = (layersRes.results || []).map((l) => ({
    ...l,
    seq: Number(l.seq || 1),
    unit_cost_minor: Number(l.unit_cost_minor || 0),
    landed_addon_minor: Number(l.landed_addon_minor || 0),
    original_qty: Number(l.original_qty || 0),
    remaining_qty: Number(l.remaining_qty || 0),
    remaining_value_minor: Number(l.remaining_value_minor || 0),
  }));
  base.next_seq = Number(maxSeqRow?.max_seq || 0) + 1;
  const fallbackUnitMinor = Math.max(0, Math.trunc(Number(skuRow?.cost_price_minor || 0)));

  if (activeLayers.length > 0) {
    base.layers = activeLayers.map((l) => ({ ...l }));
    base.qty_on_hand = activeLayers.reduce((s, l) => s + l.remaining_qty, 0);
    base.total_value_minor = activeLayers.reduce((s, l) => s + l.remaining_value_minor, 0);
    base.avg_unit_cost_minor =
      base.method === 'STANDARD_COST' && base.standard_cost_minor !== null
        ? base.standard_cost_minor
        : base.qty_on_hand > 0
          ? Math.round(base.total_value_minor / base.qty_on_hand)
          : fallbackUnitMinor;
  } else if (stockRow && Number(stockRow.qty || 0) > 0) {
    const qty = Number(stockRow.qty);
    const unitCost =
      base.method === 'STANDARD_COST' && base.standard_cost_minor !== null
        ? base.standard_cost_minor
        : fallbackUnitMinor;
    base.qty_on_hand = qty;
    base.avg_unit_cost_minor = unitCost;
    base.total_value_minor = Math.round(qty * unitCost);
  }

  return {
    state: base,
    prevLayers: activeLayers,
    skuCostMinor: fallbackUnitMinor,
  };
}


async function loadSkuValuationStates(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    skuIds: string[];
    asOfDate: string;
  }
): Promise<Map<string, LoadedSkuValuation>> {
  const skuIds = [...new Set(opts.skuIds.filter(Boolean))];
  const chunks: string[][] = [];
  for (let i = 0; i < skuIds.length; i += 90) chunks.push(skuIds.slice(i, i + 90));
  if (chunks.length === 0) return new Map();

  const queryChunks = async <T>(
    buildSql: (placeholders: string) => string,
    prefixValues: unknown[],
    failOpen = false
  ): Promise<T[]> => {
    const results = await Promise.all(chunks.map(async (chunk) => {
      const placeholders = chunk.map(() => '?').join(', ');
      const query = db.prepare(buildSql(placeholders)).bind(...prefixValues, ...chunk);
      if (failOpen) {
        return query.all<T>().catch(() => ({ results: [] as T[] }));
      }
      return query.all<T>();
    }));
    return results.flatMap((result) => result.results || []);
  };

  const [skuRows, stockRows, policyRes, standardRows, layerRows, maxSeqRows] = await Promise.all([
    queryChunks<{ id: string; category: string; cost_price_minor: number }>(
      (p) => `SELECT id, category, cost_price_minor FROM vendor_skus
              WHERE business_id = ? AND id IN (${p})`,
      [opts.businessId],
      true
    ),
    queryChunks<{ sku_id: string; qty: number }>(
      (p) => `SELECT sku_id, qty FROM vendor_stock_levels
              WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
                AND deleted_at IS NULL AND sku_id IN (${p})`,
      [opts.businessId, opts.branchId, opts.warehouseId],
      true
    ),
    db.prepare(
      `SELECT id, business_id, category, method, effective_from, effective_to,
              verification_status, reason, created_by, created_at, updated_at
       FROM inventory_valuation_policies
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 50`
    ).bind(opts.businessId).all<InventoryValuationPolicyRecord>(),
    queryChunks<StandardCostRuleRecord>(
      (p) => `SELECT * FROM (
                SELECT rule.*,
                       ROW_NUMBER() OVER (PARTITION BY rule.sku_id ORDER BY rule.effective_from DESC) AS row_num
                FROM inventory_standard_costs rule
                WHERE rule.business_id = ? AND rule.sku_id IN (${p})
              ) ranked
              WHERE row_num <= 20`,
      [opts.businessId]
    ),
    queryChunks<InventoryCostLayer>(
      (p) => `SELECT * FROM (
                SELECT layer.*,
                       ROW_NUMBER() OVER (
                         PARTITION BY layer.sku_id
                         ORDER BY layer.receipt_date ASC, layer.seq ASC
                       ) AS row_num
                FROM inventory_cost_layers layer
                WHERE layer.business_id = ? AND layer.branch_id = ?
                  AND layer.warehouse_id = ? AND layer.status != 'EXHAUSTED'
                  AND layer.sku_id IN (${p})
              ) ranked
              WHERE row_num <= 250
              ORDER BY sku_id, receipt_date ASC, seq ASC`,
      [opts.businessId, opts.branchId, opts.warehouseId]
    ),
    queryChunks<{ sku_id: string; max_seq: number }>(
      (p) => `SELECT sku_id, COALESCE(MAX(seq), 0) AS max_seq
              FROM inventory_cost_layers
              WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
                AND sku_id IN (${p})
              GROUP BY sku_id`,
      [opts.businessId, opts.branchId, opts.warehouseId],
      true
    ),
  ]);

  const skuById = new Map(skuRows.map((row) => [row.id, row]));
  const stockById = new Map(stockRows.map((row) => [row.sku_id, row]));
  const standardBySku = new Map<string, StandardCostRuleRecord[]>();
  for (const row of standardRows) {
    const list = standardBySku.get(row.sku_id) || [];
    list.push(row);
    standardBySku.set(row.sku_id, list);
  }
  const layersBySku = new Map<string, InventoryCostLayer[]>();
  for (const row of layerRows) {
    const list = layersBySku.get(row.sku_id) || [];
    list.push({
      ...row,
      seq: Number(row.seq || 1),
      unit_cost_minor: Number(row.unit_cost_minor || 0),
      landed_addon_minor: Number(row.landed_addon_minor || 0),
      original_qty: Number(row.original_qty || 0),
      remaining_qty: Number(row.remaining_qty || 0),
      remaining_value_minor: Number(row.remaining_value_minor || 0),
    });
    layersBySku.set(row.sku_id, list);
  }
  const maxSeqBySku = new Map(maxSeqRows.map((row) => [row.sku_id, Number(row.max_seq || 0)]));
  const policies = policyRes.results || [];
  const loaded = new Map<string, LoadedSkuValuation>();

  for (const skuId of skuIds) {
    const skuRow = skuById.get(skuId);
    const stockRow = stockById.get(skuId);
    const category = cleanText(skuRow?.category, 64) || 'General';
    const policy = resolveEffectiveValuationPolicy(policies, {
      business_id: opts.businessId,
      category,
      as_of_date: opts.asOfDate,
    });
    const standardRule = resolveEffectiveStandardCost(standardBySku.get(skuId) || [], {
      business_id: opts.businessId,
      sku_id: skuId,
      as_of_date: opts.asOfDate,
    });
    const state = createEmptySkuValuationState({
      business_id: opts.businessId,
      branch_id: opts.branchId,
      warehouse_id: opts.warehouseId,
      sku_id: skuId,
      category,
      method: policy.method,
      standard_cost_minor: standardRule ? Number(standardRule.standard_cost_minor) : null,
    });
    const activeLayers = layersBySku.get(skuId) || [];
    state.next_seq = (maxSeqBySku.get(skuId) || 0) + 1;
    const fallbackUnitMinor = Math.max(0, Math.trunc(Number(skuRow?.cost_price_minor || 0)));

    if (activeLayers.length > 0) {
      state.layers = activeLayers.map((layer) => ({ ...layer }));
      state.qty_on_hand = activeLayers.reduce((sum, layer) => sum + layer.remaining_qty, 0);
      state.total_value_minor = activeLayers.reduce((sum, layer) => sum + layer.remaining_value_minor, 0);
      state.avg_unit_cost_minor =
        state.method === 'STANDARD_COST' && state.standard_cost_minor !== null
          ? state.standard_cost_minor
          : state.qty_on_hand > 0
            ? Math.round(state.total_value_minor / state.qty_on_hand)
            : fallbackUnitMinor;
    } else if (stockRow && Number(stockRow.qty || 0) > 0) {
      const qty = Number(stockRow.qty);
      const unitCost =
        state.method === 'STANDARD_COST' && state.standard_cost_minor !== null
          ? state.standard_cost_minor
          : fallbackUnitMinor;
      state.qty_on_hand = qty;
      state.avg_unit_cost_minor = unitCost;
      state.total_value_minor = Math.round(qty * unitCost);
    }

    loaded.set(skuId, {
      state,
      prevLayers: activeLayers,
      skuCostMinor: fallbackUnitMinor,
    });
  }
  return loaded;
}

export interface SkuStockIssueBatchInput {
  skuId: string;
  qty: number;
  issueId: string;
  lotOrSerial?: string | null;
  /** Cap this issue to remaining in-memory stock for partial-consumption workflows. */
  allowPartial?: boolean;
}

export async function issueSkuStockForOperationsBatch(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    issueDate: string;
    actorUid: string;
    nowIso: string;
    issues: SkuStockIssueBatchInput[];
  }
): Promise<{
  results: Array<{
    issueId: string;
    total_cost_minor: number | null;
    unit_cost_minor: number | null;
    qty_issued: number;
    error?: unknown;
  }>;
  persist_statements: D1Statement[];
}> {
  if (opts.issues.length === 0) return { results: [], persist_statements: [] };
  const loadedBySku = await loadSkuValuationStates(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    skuIds: opts.issues.map((issue) => issue.skuId),
    asOfDate: opts.issueDate,
  });
  const results: Array<{
    issueId: string;
    total_cost_minor: number | null;
    unit_cost_minor: number | null;
    qty_issued: number;
    error?: unknown;
  }> = opts.issues.map((issue) => ({
    issueId: issue.issueId,
    total_cost_minor: null,
    unit_cost_minor: null,
    qty_issued: 0,
  }));
  const issuesBySku = new Map<string, Array<{ issue: SkuStockIssueBatchInput; index: number }>>();
  opts.issues.forEach((issue, index) => {
    const group = issuesBySku.get(issue.skuId) || [];
    group.push({ issue, index });
    issuesBySku.set(issue.skuId, group);
  });

  const persistStatements: D1Statement[] = [];
  for (const [skuId, groupedIssues] of issuesBySku) {
    const loaded = loadedBySku.get(skuId);
    if (!loaded) {
      for (const entry of groupedIssues) results[entry.index].error = new Error('SKU valuation state unavailable.');
      continue;
    }
    let state = loaded.state;
    let changed = false;
    for (const { issue, index } of groupedIssues) {
      try {
        const requestedQty = Math.max(0, Number(issue.qty || 0));
        const qtyToIssue = issue.allowPartial
          ? Math.min(requestedQty, Math.max(0, Number(state.qty_on_hand || 0)))
          : requestedQty;
        if (qtyToIssue <= 0.0001) continue;
        const applied = applyIssueToValuationState(
          state,
          {
            issue_id: issue.issueId,
            issue_date: opts.issueDate,
            qty: qtyToIssue,
            lot_or_serial: issue.lotOrSerial || null,
            created_by: opts.actorUid,
          },
          { now_iso: opts.nowIso }
        );
        state = applied.next_state;
        changed = true;
        results[index].total_cost_minor = applied.cogs_minor;
        results[index].unit_cost_minor = applied.unit_cost_minor;
        results[index].qty_issued = qtyToIssue;
      } catch (error) {
        results[index].error = error;
      }
    }
    if (changed) {
      persistStatements.push(
        ...buildValuationStatePersistStatements(db, loaded.prevLayers, state, opts.nowIso)
      );
    }
  }

  return { results, persist_statements: persistStatements };
}

export function buildValuationStatePersistStatements(
  db: Env['DB'],
  prevLayers: readonly InventoryCostLayer[],
  nextState: SkuValuationState,
  nowIso: string
): D1Statement[] {
  const stmts: D1Statement[] = [];
  const prevMap = new Map(prevLayers.map((l) => [l.id, l]));
  const nextIds = new Set(nextState.layers.map((l) => l.id));

  for (const lyr of nextState.layers) {
    const prev = prevMap.get(lyr.id);
    if (!prev) {
      const scopedLayerId = lyr.id.includes(nextState.business_id)
        ? lyr.id
        : `${lyr.id}_${nextState.business_id.slice(0, 8)}_${nextState.branch_id.slice(0, 8)}`;
      stmts.push(
        db
          .prepare(
            `INSERT INTO inventory_cost_layers (
              id, business_id, branch_id, warehouse_id, sku_id, category, layer_type,
              lot_or_serial, batch_no, expiry_date, source_type, source_id, receipt_date,
              seq, unit_cost_minor, landed_addon_minor, original_qty, remaining_qty,
              remaining_value_minor, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              remaining_qty = excluded.remaining_qty,
              remaining_value_minor = excluded.remaining_value_minor,
              status = excluded.status,
              updated_at = excluded.updated_at`
          )
          .bind(
            scopedLayerId,
            nextState.business_id,
            nextState.branch_id,
            nextState.warehouse_id,
            nextState.sku_id,
            nextState.category,
            lyr.layer_type,
            lyr.lot_or_serial ?? null,
            lyr.batch_no ?? null,
            lyr.expiry_date ?? null,
            lyr.source_type,
            lyr.source_id,
            lyr.receipt_date,
            lyr.seq,
            lyr.unit_cost_minor,
            lyr.landed_addon_minor,
            lyr.original_qty,
            lyr.remaining_qty,
            lyr.remaining_value_minor,
            lyr.status,
            lyr.created_at || nowIso,
            lyr.updated_at || nowIso
          )
      );
    } else if (
      prev.remaining_qty !== lyr.remaining_qty ||
      prev.remaining_value_minor !== lyr.remaining_value_minor ||
      prev.status !== lyr.status
    ) {
      stmts.push(
        db
          .prepare(
            `UPDATE inventory_cost_layers
             SET remaining_qty = ?, remaining_value_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(
            lyr.remaining_qty,
            lyr.remaining_value_minor,
            lyr.status,
            lyr.updated_at || nowIso,
            nextState.business_id,
            lyr.id
          )
      );
    }
  }

  for (const prev of prevLayers) {
    if (!nextIds.has(prev.id)) {
      stmts.push(
        db
          .prepare(
            `UPDATE inventory_cost_layers
             SET remaining_qty = 0, remaining_value_minor = 0, status = 'EXHAUSTED', updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(nowIso, nextState.business_id, prev.id)
      );
    }
  }

  stmts.push(
    db
      .prepare(
        `INSERT INTO vendor_stock_levels (
          business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
          safety_buffer, reorder_level, reserved_qty, rev, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 1, ?)
        ON CONFLICT(business_id, sku_id, branch_id, warehouse_id) DO UPDATE SET
          qty = excluded.qty,
          rev = rev + 1,
          updated_at = excluded.updated_at`
      )
      .bind(
        nextState.business_id,
        nextState.sku_id,
        nextState.branch_id,
        nextState.warehouse_id,
        nextState.qty_on_hand,
        nextState.qty_on_hand,
        nowIso
      )
  );

  return stmts;
}

export interface IssueSkuStockBatchOperation {
  skuId: string;
  qty: number;
  issueId: string;
  lotOrSerial?: string | null;
}

export async function issueSkuStockForOperations(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    issueDate: string;
    actorUid: string;
    nowIso: string;
    operations: IssueSkuStockBatchOperation[];
  }
): Promise<{
  results: Array<{
    sku_id: string;
    total_cost_minor: number;
    unit_cost_minor: number;
    qty_remaining: number;
  }>;
  persist_statements: D1Statement[];
}> {
  if (opts.operations.length === 0) {
    return { results: [], persist_statements: [] };
  }

  const loadedBySku = await loadSkuValuationStates(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    skuIds: opts.operations.map((operation) => operation.skuId),
    asOfDate: opts.issueDate,
  });

  const results: Array<{
    sku_id: string;
    total_cost_minor: number;
    unit_cost_minor: number;
    qty_remaining: number;
  }> = [];
  const modifiedSkuIds = new Set<string>();

  // Preserve caller order. Repeated SKU issues consume the same in-memory
  // valuation state sequentially, rather than reloading the unchanged DB state.
  for (const operation of opts.operations) {
    const loaded = loadedBySku.get(operation.skuId);
    if (!loaded) {
      throw new Error(`Unable to load valuation state for SKU ${operation.skuId}.`);
    }
    const issued = applyIssueToValuationState(
      loaded.state,
      {
        issue_id: operation.issueId,
        issue_date: opts.issueDate,
        qty: operation.qty,
        lot_or_serial: operation.lotOrSerial || null,
        created_by: opts.actorUid,
      },
      { now_iso: opts.nowIso }
    );
    loaded.state = issued.next_state;
    modifiedSkuIds.add(operation.skuId);
    results.push({
      sku_id: operation.skuId,
      total_cost_minor: issued.cogs_minor,
      unit_cost_minor: issued.unit_cost_minor,
      qty_remaining: issued.next_state.qty_on_hand,
    });
  }

  const persistStatements: D1Statement[] = [];
  for (const skuId of modifiedSkuIds) {
    const loaded = loadedBySku.get(skuId);
    if (!loaded) continue;
    persistStatements.push(
      ...buildValuationStatePersistStatements(
        db,
        loaded.prevLayers,
        loaded.state,
        opts.nowIso
      )
    );
  }

  return {
    results,
    persist_statements: persistStatements,
  };
}

export async function issueSkuStockForOperation(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    skuId: string;
    qty: number;
    issueDate: string;
    issueId: string;
    lotOrSerial?: string | null;
    actorUid: string;
    nowIso: string;
  }
): Promise<{
  total_cost_minor: number;
  unit_cost_minor: number;
  persist_statements: D1Statement[];
}> {
  const loaded = await loadSkuValuationState(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    skuId: opts.skuId,
    asOfDate: opts.issueDate,
  });

  const res = applyIssueToValuationState(
    loaded.state,
    {
      issue_id: opts.issueId,
      issue_date: opts.issueDate,
      qty: opts.qty,
      lot_or_serial: opts.lotOrSerial || null,
      created_by: opts.actorUid,
    },
    { now_iso: opts.nowIso }
  );

  const persistStmts = buildValuationStatePersistStatements(
    db,
    loaded.prevLayers,
    res.next_state,
    opts.nowIso
  );

  return {
    total_cost_minor: res.cogs_minor,
    unit_cost_minor: res.unit_cost_minor,
    persist_statements: persistStmts,
  };
}

export async function receiveSkuStockForOperation(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    skuId: string;
    qty: number;
    unitCostMinor: number;
    receiptDate: string;
    receiptId: string;
    sourceType: string;
    lotOrSerial?: string | null;
    actorUid: string;
    nowIso: string;
  }
): Promise<{
  unit_cost_after_minor: number;
  persist_statements: D1Statement[];
}> {
  const loaded = await loadSkuValuationState(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    skuId: opts.skuId,
    asOfDate: opts.receiptDate,
  });

  const res = applyReceiptToValuationState(
    loaded.state,
    {
      receipt_id: opts.receiptId,
      receipt_date: opts.receiptDate,
      qty: opts.qty,
      unit_cost_minor: opts.unitCostMinor,
      source_type: opts.sourceType,
      lot_or_serial: opts.lotOrSerial || null,
      created_by: opts.actorUid,
    },
    { now_iso: opts.nowIso }
  );

  const persistStmts = buildValuationStatePersistStatements(
    db,
    loaded.prevLayers,
    res.next_state,
    opts.nowIso
  );

  return {
    unit_cost_after_minor: res.unit_cost_after_minor,
    persist_statements: persistStmts,
  };
}

export interface SkuStockReceiptBatchInput {
  skuId: string;
  qty: number;
  unitCostMinor: number;
  receiptId: string;
  sourceType: string;
  lotOrSerial?: string | null;
}

export async function receiveSkuStockForOperationsBatch(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    receiptDate: string;
    actorUid: string;
    nowIso: string;
    receipts: SkuStockReceiptBatchInput[];
  }
): Promise<{
  results: Array<{
    receiptId: string;
    received_qty: number;
    unit_cost_after_minor: number;
  }>;
  persist_statements: D1Statement[];
}> {
  if (opts.receipts.length === 0) return { results: [], persist_statements: [] };

  const loadedBySku = await loadSkuValuationStates(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    skuIds: opts.receipts.map((receipt) => receipt.skuId),
    asOfDate: opts.receiptDate,
  });
  const results: Array<{
    receiptId: string;
    received_qty: number;
    unit_cost_after_minor: number;
  }> = opts.receipts.map((receipt) => ({
    receiptId: receipt.receiptId,
    received_qty: 0,
    unit_cost_after_minor: 0,
  }));
  const receiptsBySku = new Map<
    string,
    Array<{ receipt: SkuStockReceiptBatchInput; index: number }>
  >();
  opts.receipts.forEach((receipt, index) => {
    const group = receiptsBySku.get(receipt.skuId) || [];
    group.push({ receipt, index });
    receiptsBySku.set(receipt.skuId, group);
  });

  const persistStatements: D1Statement[] = [];
  for (const [skuId, groupedReceipts] of receiptsBySku) {
    const loaded = loadedBySku.get(skuId);
    if (!loaded) {
      throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU valuation state was not found.');
    }
    let state = loaded.state;
    for (const { receipt, index } of groupedReceipts) {
      const applied = applyReceiptToValuationState(
        state,
        {
          receipt_id: receipt.receiptId,
          receipt_date: opts.receiptDate,
          qty: receipt.qty,
          unit_cost_minor: receipt.unitCostMinor,
          source_type: receipt.sourceType,
          lot_or_serial: receipt.lotOrSerial || null,
          created_by: opts.actorUid,
        },
        { now_iso: opts.nowIso }
      );
      state = applied.next_state;
      results[index] = {
        receiptId: receipt.receiptId,
        received_qty: applied.received_qty,
        unit_cost_after_minor: applied.unit_cost_after_minor,
      };
    }
    persistStatements.push(
      ...buildValuationStatePersistStatements(db, loaded.prevLayers, state, opts.nowIso)
    );
  }

  return { results, persist_statements: persistStatements };
}

export const engineSwitchesModule: WorkerModule = {
  name: 'engine_switches',
  register(router) {
    router.get('/api/v2/engines/switches', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 16) || todayIsoDate();
      await loadBusinessSwitches(env.DB, businessId);
      const rowsRes = await env.DB.prepare(
        `SELECT id, business_id, branch_id, engine_key, vertical_id, enabled,
                effective_from, effective_to, verification_status, config_json, notes,
                updated_by, created_at, updated_at
         FROM engine_feature_switches
         WHERE business_id = ? AND (branch_id = ? OR branch_id = '*')
         ORDER BY effective_from DESC LIMIT 60`
      ).bind(businessId, branchId).all<EngineFeatureSwitchRecord>();
      const rows = rowsRes.results || [];
      const keys: ReusableEngineKey[] = ['FULFILLMENT', 'BOM_PRODUCTION', 'PROJECTS'];
      const effective: Record<ReusableEngineKey, ResolvedEngineState> = {
        FULFILLMENT: resolveEffectiveEngineSwitch(rows, {
          business_id: businessId,
          branch_id: branchId,
          engine_key: 'FULFILLMENT',
          as_of_date: asOfDate,
        }),
        BOM_PRODUCTION: resolveEffectiveEngineSwitch(rows, {
          business_id: businessId,
          branch_id: branchId,
          engine_key: 'BOM_PRODUCTION',
          as_of_date: asOfDate,
        }),
        PROJECTS: resolveEffectiveEngineSwitch(rows, {
          business_id: businessId,
          branch_id: branchId,
          engine_key: 'PROJECTS',
          as_of_date: asOfDate,
        }),
      };
      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        effective,
        rows,
      });
    });

    router.post('/api/v2/engines/switches', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const idempotencyKey = `${branchId}:engines:switches:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const engineKey = String(body.engine_key || '').trim().toUpperCase() as ReusableEngineKey;
      if (engineKey !== 'FULFILLMENT' && engineKey !== 'BOM_PRODUCTION' && engineKey !== 'PROJECTS') {
        throw new GuardError(400, 'INVALID_ENGINE_KEY', 'engine_key must be FULFILLMENT, BOM_PRODUCTION, or PROJECTS.');
      }

      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      const verticalId = cleanText(body.vertical_id, 64);
      const enabled = body.enabled === false || body.enabled === 0 ? 0 : 1;
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const configJson =
        body.config && typeof body.config === 'object'
          ? JSON.stringify(body.config)
          : cleanText(body.config_json, 2000);
      const notes = cleanText(body.notes, 240);
      const nowIso = new Date().toISOString();
      const id = nextId('engsw');

      const result = {
        ok: true,
        switch_id: id,
        business_id: businessId,
        branch_id: branchId,
        engine_key: engineKey,
        enabled: Boolean(enabled),
        effective_from: effectiveFrom,
        verification_status: verStatus,
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO engine_feature_switches (
              id, business_id, branch_id, engine_key, vertical_id, enabled,
              effective_from, effective_to, verification_status, config_json, notes,
              updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, engine_key, effective_from) DO UPDATE SET
              vertical_id = excluded.vertical_id,
              enabled = excluded.enabled,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              config_json = excluded.config_json,
              notes = excluded.notes,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            engineKey,
            verticalId,
            enabled,
            effectiveFrom,
            effectiveTo,
            verStatus,
            configJson,
            notes,
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'engine_feature_switches',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });
  },
};
