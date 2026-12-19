import {
  allocateCuttingPlan,
  buildContractorPaymentJournalInput,
  buildCuttingWastageJournalInput,
  buildProjectCogsRecognitionJournalInput,
  buildProjectInvoiceJournalInput,
  buildProjectMaterialIssueJournalInput,
  buildSupplierComparisonGroups,
  checkContractorCredit,
  computeBoqLineEstimates,
  computeDimensionalLinePricingMinor,
  computeProgressClaimAmounts,
  computeProjectMaterialProfitability,
  normalizeSupplierQuotePriceMinor,
  resolveEffectiveHwPolicyRule,
  resolveEffectiveHwTaxRule,
  type CutRequestItem,
} from '../../../src/shared/hardware/engine.ts';
import type {
  CuttingDimensionMode,
  HardwareBoqLineRecord,
  HardwareBoqRecord,
  HardwareContractorRecord,
  HardwareCuttingJobRecord,
  HardwareDeliveryRecord,
  HardwareDimensionalItemRecord,
  HardwareDimensionType,
  HardwarePolicyRuleRecord,
  HardwareProgressClaimRecord,
  HardwareProjectInvoiceRecord,
  HardwareProjectMaterialIssueRecord,
  HardwareQuotationLineRecord,
  HardwareQuotationRecord,
  HardwareRuleKey,
  HardwareStockPieceRecord,
  HardwareStockReservationRecord,
  HardwareSupplierQuoteRecord,
  HardwareTaxRuleRecord,
} from '../../../src/shared/hardware/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import { ensureBusinessCoa } from '../accounting/posting.ts';
import {
  buildIdempotencyStatement,
  buildReservedQtyIncrementStatements,
  buildJournalStatementsForBusiness,
  cleanText,
  effectiveActorUid,
  issueSkuStockForOperation,
  issueSkuStockForOperationsBatch,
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
import type { WorkerModule } from '../registry.ts';

const VALID_RULE_KEYS = new Set<HardwareRuleKey>([
  'DEFAULT_WASTAGE_BPS',
  'TIMBER_CUTTING_WASTAGE_BPS',
  'STEEL_CUTTING_WASTAGE_BPS',
  'KERF_WIDTH_MM',
  'MIN_REUSABLE_OFFCUT_MM',
  'MIN_REUSABLE_OFFCUT_SQCM',
  'RESERVATION_EXPIRY_DAYS',
  'DEFAULT_RETENTION_BPS',
  'DEFAULT_CONTRACTOR_TERMS_DAYS',
  'DEFAULT_TAX_CODE',
]);

const VALID_DIMENSIONS = new Set<HardwareDimensionType>([
  'UNIT',
  'LENGTH',
  'AREA',
  'VOLUME',
  'WEIGHT',
]);

function cleanIsoDate(val: unknown, fallback: string): string {
  const s = cleanText(val, 16) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function addDaysIso(dateStr: string, days: number): string {
  const base = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return dateStr;
  base.setUTCDate(base.getUTCDate() + Math.trunc(days));
  return base.toISOString().slice(0, 10);
}

function cleanInt(val: unknown, fallback = 0): number {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

function cleanTagsJson(raw: unknown): string {
  if (Array.isArray(raw)) {
    const clean = Array.from(
      new Set(
        raw
          .map((t) => String(t || '').trim().slice(0, 32))
          .filter(Boolean)
      )
    ).slice(0, 10);
    return JSON.stringify(clean);
  }
  if (typeof raw === 'string') {
    const clean = Array.from(
      new Set(
        raw
          .split(',')
          .map((t) => t.trim().slice(0, 32))
          .filter(Boolean)
      )
    ).slice(0, 10);
    return JSON.stringify(clean);
  }
  return '[]';
}

function genDocNo(prefix: string): string {
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

async function ensureHardwareCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((c) => c.account_code));
  const required: Array<
    [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE', 'DEBIT' | 'CREDIT', string, string]
  > = [
    ['1100', 'Accounts Receivable (Deni)', 'ASSET', 'DEBIT', '1105', 'receivable'],
    ['1125', 'Contractor Retention Receivable', 'ASSET', 'DEBIT', '1105', 'retention_receivable'],
    ['1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['1345', 'Project Work-In-Progress (WIP)', 'ASSET', 'DEBIT', '1200', 'wip'],
    ['2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', '2095', 'tax_liability'],
    ['2320', 'Project Progress Billings & Contract Liability', 'LIABILITY', 'CREDIT', '2295', 'contract_liability'],
    ['4010', 'Sales & Merchandise Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['4020', 'Project Supply & Progress Billing Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['5010', 'Cost of Goods Sold (COGS)', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
    ['5105', 'Cutting Offcut Waste, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
    ['5225', 'Yard Offloading & Hardware Delivery Expense', 'EXPENSE', 'DEBIT', '5220', 'operating_opex'],
  ];
  const missing = required.filter(([code]) => !existing.has(code));
  if (missing.length === 0) return;
  const nowIso = new Date().toISOString();
  await runBatches(
    db,
    missing.map(([code, name, acctType, side, parentCode, subtype]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'hardware', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureHardwareDefaultsSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<void> {
  const existingPolicy = await db
    .prepare("SELECT id FROM hw_policy_rules WHERE business_id = ? AND branch_id = '*' LIMIT 1")
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  const existingTax = await db
    .prepare("SELECT id FROM hw_tax_rules WHERE business_id = ? AND branch_id = '*' LIMIT 1")
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (existingPolicy && existingTax) return;

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = [];

  if (!existingPolicy) {
  const rules: Array<[string, HardwareRuleKey, number, string | null, string, string]> = [
    ['waste', 'DEFAULT_WASTAGE_BPS', 500, null, 'bps', 'Default 5.00% BOQ wastage allowance; verify per trade'],
    ['timber', 'TIMBER_CUTTING_WASTAGE_BPS', 700, null, 'bps', 'Default 7.00% timber cutting wastage allowance'],
    ['steel', 'STEEL_CUTTING_WASTAGE_BPS', 300, null, 'bps', 'Default 3.00% steel/rebar cutting wastage allowance'],
    ['kerf', 'KERF_WIDTH_MM', 3, null, 'mm', 'Default 3mm blade kerf loss per cut'],
    ['off1d', 'MIN_REUSABLE_OFFCUT_MM', 300, null, 'mm', 'Minimum 300mm remnant length eligible for offcut reuse'],
    ['off2d', 'MIN_REUSABLE_OFFCUT_SQCM', 900, null, 'sqcm', 'Minimum 900 sqcm sheet remnant eligible for offcut reuse'],
    ['res', 'RESERVATION_EXPIRY_DAYS', 7, null, 'days', 'Default 7-day stock reservation hold on quoted jobs'],
    ['ret', 'DEFAULT_RETENTION_BPS', 0, null, 'bps', 'Placeholder 0 bps contract retention; verify contract terms'],
    ['terms', 'DEFAULT_CONTRACTOR_TERMS_DAYS', 30, null, 'days', 'Default 30-day contractor credit payment terms'],
  ];

  for (const [suffix, key, valInt, valText, unit, notes] of rules) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO hw_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(`hwp_${suffix}_${businessId}`, businessId, key, valInt, valText, unit, notes, actorUid, nowIso, nowIso)
    );
  }
  }

  if (!existingTax) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO hw_tax_rules (
          id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive,
          output_account_code, effective_from, effective_to, verification_status, active,
          notes, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'STD', 'Standard Hardware Supply Tax (Placeholder — Verify)', 0, 0, '2100', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `hwt_std_${businessId}`,
        businessId,
        'Placeholder 0 bps tax rate. Verify applicable statutory rate before invoicing.',
        actorUid,
        nowIso,
        nowIso
      ),
    db
      .prepare(
        `INSERT OR IGNORE INTO hw_tax_rules (
          id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive,
          output_account_code, effective_from, effective_to, verification_status, active,
          notes, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'ZERO', 'Zero-Rated / Non-VAT Supply (Placeholder — Verify)', 0, 0, '2100', '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `hwt_zero_${businessId}`,
        businessId,
        'Placeholder 0 bps zero-rated schedule.',
        actorUid,
        nowIso,
        nowIso
      )
    );
  }

  await runBatches(db, stmts);
}

type HardwareReplayTable =
  | 'hw_policy_rules'
  | 'hw_tax_rules'
  | 'hw_dimensional_items'
  | 'hw_stock_pieces'
  | 'hw_cutting_jobs'
  | 'hw_contractors'
  | 'hw_boqs'
  | 'hw_quotations'
  | 'hw_stock_reservations'
  | 'hw_deliveries'
  | 'hw_supplier_quotes'
  | 'hw_project_invoices'
  | 'hw_progress_claims'
  | 'hw_project_material_issues';

function scopedHardwareIdempotencyKey(branchId: string, requestKey: string, operation: string): string {
  return `${branchId}:${operation}:${requestKey}`;
}

function requireHardwareBranchPermission(
  ctx: Parameters<typeof requirePermission>[0],
  permission: Parameters<typeof requirePermission>[1],
  branchId: string
): void {
  if (branchId === '*') {
    if (resolveConsolidatedOrBranchScope(ctx, null) !== '__consolidated__') {
      throw new GuardError(403, 'CONSOLIDATED_ACCESS_REQUIRED', 'Global Hardware rules require consolidated business access.');
    }
    requirePermission(ctx, permission);
    return;
  }
  requirePermission(ctx, permission, branchId);
}

function resolveHardwareResourceBranch(
  ctx: Parameters<typeof requirePermission>[0],
  requestedBranchId: unknown,
  storedBranchId: string
): string {
  if (storedBranchId === '*') {
    if (resolveConsolidatedOrBranchScope(ctx, null) !== '__consolidated__') {
      throw new GuardError(403, 'CONSOLIDATED_ACCESS_REQUIRED', 'Global Hardware resources require consolidated business access.');
    }
    if (requestedBranchId != null && String(requestedBranchId).trim() && String(requestedBranchId).trim() !== '*') {
      throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware resource not found in the requested branch.');
    }
    return '*';
  }
  const resourceBranchId = resolveBranchId(ctx, storedBranchId);
  if (requestedBranchId != null && String(requestedBranchId).trim()) {
    if (String(requestedBranchId).trim() === '*') {
      throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware resource not found in the requested branch.');
    }
    const requested = resolveBranchId(ctx, requestedBranchId);
    if (requested !== resourceBranchId) {
      throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware resource not found in the requested branch.');
    }
  }
  return resourceBranchId;
}

async function assertHardwareProjectBranch(
  db: Env['DB'],
  businessId: string,
  projectId: string,
  branchId: string,
  requireFound = false
): Promise<void> {
  const project = await db
    .prepare('SELECT branch_id FROM projects WHERE business_id = ? AND id = ? LIMIT 1')
    .bind(businessId, projectId)
    .first<{ branch_id: string }>();
  const boqProjects = await db
    .prepare('SELECT branch_id FROM hw_boqs WHERE business_id = ? AND project_id = ?')
    .bind(businessId, projectId)
    .all<{ branch_id: string }>();
  const quotationProjects = await db
    .prepare('SELECT branch_id FROM hw_quotations WHERE business_id = ? AND project_id = ?')
    .bind(businessId, projectId)
    .all<{ branch_id: string }>();
  const branches = [
    project?.branch_id,
    ...(boqProjects.results || []).map((row) => row.branch_id),
    ...(quotationProjects.results || []).map((row) => row.branch_id),
  ].filter(Boolean);
  if (branches.some((storedBranchId) => storedBranchId !== branchId)) {
    throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Project not found in this branch.');
  }
  if (requireFound && branches.length === 0) {
    throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Project not found in this branch.');
  }
}

type HardwareBranchResourceTable =
  | 'hw_contractors'
  | 'hw_boqs'
  | 'hw_quotations'
  | 'hw_project_invoices'
  | 'hw_deliveries'
  | 'hw_supplier_quotes'
  | 'hw_dimensional_items'
  | 'hw_stock_pieces'
  | 'hw_policy_rules'
  | 'hw_tax_rules'
  | 'ap_suppliers';

async function assertHardwareResourceBranch(
  db: Env['DB'],
  businessId: string,
  table: HardwareBranchResourceTable,
  id: string,
  branchId: string
): Promise<void> {
  const resource = await db
    .prepare(`SELECT branch_id FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, id)
    .first<{ branch_id: string }>();
  if (!resource || resource.branch_id !== branchId) {
    throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware resource not found in this branch.');
  }
}

async function assertHardwareSkuBranchIfExists(
  db: Env['DB'],
  businessId: string,
  skuId: string,
  branchId: string
): Promise<void> {
  const rows = await db
    .prepare('SELECT branch_id FROM hw_dimensional_items WHERE business_id = ? AND sku_id = ?')
    .bind(businessId, skuId)
    .all<{ branch_id: string }>();
  const found = rows.results || [];
  if (found.length > 0 && !found.some((row) => row.branch_id === branchId)) {
    throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found in this branch.');
  }
}


function chunkHardwareKeys(values: string[], size = 90): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
}

async function loadHardwareSkuBranches(
  db: Env['DB'],
  businessId: string,
  skuIds: string[]
): Promise<Map<string, Set<string>>> {
  const uniqueIds = [...new Set(skuIds.filter(Boolean))];
  const chunks = chunkHardwareKeys(uniqueIds);
  const results = await Promise.all(chunks.map(async (chunk) => {
    const placeholders = chunk.map(() => '?').join(', ');
    return db.prepare(
      `SELECT sku_id, branch_id FROM hw_dimensional_items
       WHERE business_id = ? AND sku_id IN (${placeholders})`
    ).bind(businessId, ...chunk).all<{ sku_id: string; branch_id: string }>();
  }));
  const bySku = new Map<string, Set<string>>();
  for (const result of results) {
    for (const row of result.results || []) {
      const branches = bySku.get(row.sku_id) || new Set<string>();
      branches.add(row.branch_id);
      bySku.set(row.sku_id, branches);
    }
  }
  return bySku;
}

async function loadHardwareResourceBranches(
  db: Env['DB'],
  businessId: string,
  table: HardwareBranchResourceTable,
  ids: string[]
): Promise<Map<string, string>> {
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  const branchById = new Map<string, string>();
  const chunks = chunkHardwareKeys(uniqueIds);
  const results = await Promise.all(chunks.map(async (chunk) => {
    const placeholders = chunk.map(() => '?').join(', ');
    return db.prepare(
      `SELECT id, branch_id FROM ${table}
       WHERE business_id = ? AND id IN (${placeholders})`
    ).bind(businessId, ...chunk).all<{ id: string; branch_id: string }>();
  }));
  for (const result of results) {
    for (const row of result.results || []) branchById.set(row.id, row.branch_id);
  }
  return branchById;
}

async function loadHardwareStockRows(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  warehouseId: string,
  skuIds: string[]
): Promise<Map<string, { qty: number; reserved_qty: number }>> {
  const uniqueIds = [...new Set(skuIds.filter(Boolean))];
  const chunks = chunkHardwareKeys(uniqueIds);
  const results = await Promise.all(chunks.map(async (chunk) => {
    const placeholders = chunk.map(() => '?').join(', ');
    return db.prepare(
      `SELECT sku_id, qty, reserved_qty FROM vendor_stock_levels
       WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
         AND sku_id IN (${placeholders})`
    ).bind(businessId, branchId, warehouseId, ...chunk)
      .all<{ sku_id: string; qty: number; reserved_qty: number }>()
      .catch(() => ({ results: [] as Array<{ sku_id: string; qty: number; reserved_qty: number }> }));
  }));
  const bySku = new Map<string, { qty: number; reserved_qty: number }>();
  for (const result of results) {
    for (const row of result.results || []) bySku.set(row.sku_id, row);
  }
  return bySku;
}

async function checkHardwareBranchReplay(
  db: Env['DB'],
  businessId: string,
  requestKey: string,
  expectedTable: HardwareReplayTable,
  branchId: string,
  operation: string
): Promise<Record<string, unknown> | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  const scopedKey = scopedHardwareIdempotencyKey(branchId, requestKey, operation);
  const lookup = async (key: string) =>
    db
      .prepare(
        `SELECT table_name, row_key, result_json
         FROM sync_idempotency
         WHERE business_id = ? AND idempotency_key = ? AND expires_at > ?
         LIMIT 1`
      )
      .bind(businessId, key, nowSec)
      .first<{ table_name: string; row_key: string; result_json: string }>()
      .catch(() => null);
  let row = await lookup(scopedKey);
  if (!row && scopedKey !== requestKey) row = await lookup(requestKey);
  if (!row) return null;
  if (row.table_name !== expectedTable) {
    throw new GuardError(409, 'IDEMPOTENCY_KEY_REUSED', 'This Hardware idempotency key was already used for another operation.');
  }
  const resource = await db
    .prepare(`SELECT branch_id FROM ${expectedTable} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, row.row_key)
    .first<{ branch_id: string }>()
    .catch(() => null);
  if (!resource || resource.branch_id !== branchId) {
    throw new GuardError(403, 'FORBIDDEN', 'Hardware idempotency key belongs to another branch or missing resource.');
  }
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    throw new GuardError(409, 'IDEMPOTENCY_REPLAY_INVALID', 'Stored Hardware idempotency result is invalid.');
  }
}

export const hardwareModule: WorkerModule = {
  name: 'hardware',
  register(router) {
    // 1. Bootstrap full workspace (bounded queries)
    router.get('/api/v2/hardware/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOfDate = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());
      const actorUid = effectiveActorUid(ctx);

      await ensureHardwareDefaultsSeeded(env.DB, businessId, actorUid);

      const [
        policyRes,
        taxRes,
        itemsRes,
        piecesRes,
        cutJobsRes,
        contractorsRes,
        boqsRes,
        boqLinesRes,
        quotesRes,
        quoteLinesRes,
        reservationsRes,
        deliveriesRes,
        supplierQuotesRes,
        invoicesRes,
        claimsRes,
        matIssuesRes,
      ] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM hw_policy_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') ORDER BY rule_key ASC, effective_from DESC LIMIT 50`
        )
          .bind(businessId, branchId)
          .all<HardwarePolicyRuleRecord>(),
        env.DB.prepare(
          `SELECT * FROM hw_tax_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') ORDER BY tax_code ASC, effective_from DESC LIMIT 30`
        )
          .bind(businessId, branchId)
          .all<HardwareTaxRuleRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_dimensional_items WHERE business_id = ? AND branch_id = ? ORDER BY updated_at DESC LIMIT 120'
        )
          .bind(businessId, branchId)
          .all<HardwareDimensionalItemRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_stock_pieces WHERE business_id = ? AND branch_id = ? ORDER BY status ASC, is_offcut DESC, updated_at DESC LIMIT 120'
        )
          .bind(businessId, branchId)
          .all<HardwareStockPieceRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_cutting_jobs WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 60'
        )
          .bind(businessId, branchId)
          .all<HardwareCuttingJobRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_contractors WHERE business_id = ? AND branch_id = ? ORDER BY company_name ASC LIMIT 100'
        )
          .bind(businessId, branchId)
          .all<HardwareContractorRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_boqs WHERE business_id = ? AND branch_id = ? ORDER BY updated_at DESC LIMIT 60'
        )
          .bind(businessId, branchId)
          .all<HardwareBoqRecord>(),
        env.DB.prepare(
          'SELECT l.* FROM hw_boq_lines l INNER JOIN hw_boqs b ON b.business_id = l.business_id AND b.id = l.boq_id WHERE l.business_id = ? AND b.branch_id = ? ORDER BY line_no ASC LIMIT 300'
        )
          .bind(businessId, branchId)
          .all<HardwareBoqLineRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_quotations WHERE business_id = ? AND branch_id = ? ORDER BY quote_date DESC, created_at DESC LIMIT 60'
        )
          .bind(businessId, branchId)
          .all<HardwareQuotationRecord>(),
        env.DB.prepare(
          'SELECT l.* FROM hw_quotation_lines l INNER JOIN hw_quotations q ON q.business_id = l.business_id AND q.id = l.quotation_id WHERE l.business_id = ? AND q.branch_id = ? ORDER BY line_no ASC LIMIT 300'
        )
          .bind(businessId, branchId)
          .all<HardwareQuotationLineRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_stock_reservations WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 120'
        )
          .bind(businessId, branchId)
          .all<HardwareStockReservationRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_deliveries WHERE business_id = ? AND branch_id = ? ORDER BY scheduled_date DESC, created_at DESC LIMIT 80'
        )
          .bind(businessId, branchId)
          .all<HardwareDeliveryRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_supplier_quotes WHERE business_id = ? AND branch_id = ? ORDER BY normalized_base_price_minor ASC LIMIT 120'
        )
          .bind(businessId, branchId)
          .all<HardwareSupplierQuoteRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_project_invoices WHERE business_id = ? AND branch_id = ? ORDER BY invoice_date DESC, created_at DESC LIMIT 80'
        )
          .bind(businessId, branchId)
          .all<HardwareProjectInvoiceRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_progress_claims WHERE business_id = ? AND branch_id = ? ORDER BY claim_date DESC, created_at DESC LIMIT 80'
        )
          .bind(businessId, branchId)
          .all<HardwareProgressClaimRecord>(),
        env.DB.prepare(
          'SELECT * FROM hw_project_material_issues WHERE business_id = ? AND branch_id = ? ORDER BY issue_date DESC, created_at DESC LIMIT 120'
        )
          .bind(businessId, branchId)
          .all<HardwareProjectMaterialIssueRecord>(),
      ]);

      const boqLinesByBoq = new Map<string, HardwareBoqLineRecord[]>();
      for (const line of boqLinesRes.results || []) {
        const arr = boqLinesByBoq.get(line.boq_id) || [];
        arr.push(line);
        boqLinesByBoq.set(line.boq_id, arr);
      }
      const boqs = (boqsRes.results || []).map((b) => ({
        ...b,
        lines: boqLinesByBoq.get(b.id) || [],
      }));

      const quoteLinesByQuote = new Map<string, HardwareQuotationLineRecord[]>();
      for (const line of quoteLinesRes.results || []) {
        const arr = quoteLinesByQuote.get(line.quotation_id) || [];
        arr.push(line);
        quoteLinesByQuote.set(line.quotation_id, arr);
      }
      const quotations = (quotesRes.results || []).map((q) => ({
        ...q,
        lines: quoteLinesByQuote.get(q.id) || [],
      }));

      const stockPieces = piecesRes.results || [];
      const cuttingJobs = cutJobsRes.results || [];
      const contractors = contractorsRes.results || [];
      const reservations = reservationsRes.results || [];
      const deliveries = deliveriesRes.results || [];
      const supplierQuotes = supplierQuotesRes.results || [];
      const invoices = invoicesRes.results || [];
      const claims = claimsRes.results || [];
      const materialIssues = matIssuesRes.results || [];

      const supplierComparisons = buildSupplierComparisonGroups(supplierQuotes);
      const projectProfitability = computeProjectMaterialProfitability({
        boqs,
        quotations,
        cuttingJobs,
        deliveries,
        invoices,
        claims,
        materialIssues,
      });

      const reusableOffcuts = stockPieces.filter(
        (p) => p.status === 'AVAILABLE' && Number(p.is_offcut) === 1
      );

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        policy_rules: policyRes.results || [],
        tax_rules: taxRes.results || [],
        dimensional_items: itemsRes.results || [],
        stock_pieces: stockPieces,
        cutting_jobs: cuttingJobs,
        contractors,
        boqs,
        quotations,
        reservations,
        deliveries,
        supplier_quotes: supplierQuotes,
        supplier_comparisons: supplierComparisons,
        invoices,
        progress_claims: claims,
        material_issues: materialIssues,
        project_profitability: projectProfitability,
        summary: {
          active_contractors: contractors.filter((c) => c.status === 'ACTIVE').length,
          open_contractor_ar_minor: contractors.reduce(
            (s, c) => s + Math.max(0, Number(c.credit_used_minor || 0)),
            0
          ),
          active_quotes_count: quotations.filter(
            (q) => q.status !== 'CONVERTED' && q.status !== 'CANCELLED' && q.status !== 'EXPIRED'
          ).length,
          reserved_stock_items_count: reservations.filter((r) => r.status === 'ACTIVE').length,
          scheduled_deliveries_count: deliveries.filter(
            (d) => d.status === 'SCHEDULED' || d.status === 'LOADING' || d.status === 'IN_TRANSIT'
          ).length,
          reusable_offcuts_count: reusableOffcuts.length,
          reusable_offcuts_value_minor: reusableOffcuts.reduce(
            (s, p) => s + Math.max(0, Number(p.remaining_value_minor || 0)),
            0
          ),
          total_project_invoiced_minor: projectProfitability.reduce(
            (s, p) => s + p.invoiced_total_minor,
            0
          ),
          total_project_material_cost_minor: projectProfitability.reduce(
            (s, p) => s + p.total_material_and_direct_cost_minor,
            0
          ),
          total_project_gross_profit_minor: projectProfitability.reduce(
            (s, p) => s + p.gross_profit_minor,
            0
          ),
        },
      });
    });

    // 2. Policy Rules Upsert
    router.post('/api/v2/hardware/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId =
        String(body.branch_id || '*').trim() === '*'
          ? '*'
          : resolveBranchId(ctx, body.branch_id);
      requireHardwareBranchPermission(ctx, 'branches.manage', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'policy-rule-upsert');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_policy_rules', branchId, 'policy-rule-upsert');
      if (replay) return jsonResponse(replay);

      const ruleKey = String(body.rule_key || '').trim().toUpperCase() as HardwareRuleKey;
      if (!VALID_RULE_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported hardware policy rule_key.');
      }

      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existing = await env.DB.prepare('SELECT branch_id FROM hw_policy_rules WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, requestedId).first<{ branch_id: string }>();
        if (existing && existing.branch_id !== branchId) {
          throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware resource not found in this branch.');
        }
      }
      const id = requestedId || nextId('hwp');
      const nowIso = new Date().toISOString();
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = cleanText(body.effective_to, 16);
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const valInt = cleanInt(body.value_int, 0);
      const valText = cleanText(body.value_text, 64);
      const unit = cleanText(body.unit, 24) || 'bps';
      const active = body.active === 0 || body.active === false ? 0 : 1;
      const result = { ok: true, id, rule_key: ruleKey, verification_status: verStatus };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hw_policy_rules (
              id, business_id, branch_id, rule_key, value_int, value_text, unit,
              effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              value_int = excluded.value_int,
              value_text = excluded.value_text,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            ruleKey,
            valInt,
            valText,
            unit,
            effectiveFrom,
            effectiveTo,
            verStatus,
            active,
            cleanText(body.notes, 240),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_policy_rules', id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 3. Tax Rules Upsert
    router.post('/api/v2/hardware/tax-rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId =
        String(body.branch_id || '*').trim() === '*'
          ? '*'
          : resolveBranchId(ctx, body.branch_id);
      requireHardwareBranchPermission(ctx, 'branches.manage', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'tax-rule-upsert');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_tax_rules', branchId, 'tax-rule-upsert');
      if (replay) return jsonResponse(replay);

      const taxCode = (cleanText(body.tax_code, 24) || 'STD').toUpperCase();
      const label = cleanText(body.label, 120);
      if (!label) throw new GuardError(400, 'MISSING_LABEL', 'Tax rule label is required.');
      const rateBps = Math.max(0, Math.min(10000, cleanInt(body.rate_bps, 0)));
      const taxInclusive = body.tax_inclusive === 1 || body.tax_inclusive === true ? 1 : 0;
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existing = await env.DB.prepare('SELECT branch_id FROM hw_tax_rules WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, requestedId).first<{ branch_id: string }>();
        if (existing && existing.branch_id !== branchId) {
          throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware resource not found in this branch.');
        }
      }
      const id = requestedId || nextId('hwt');
      const nowIso = new Date().toISOString();
      const result = { ok: true, id, tax_code: taxCode, rate_bps: rateBps, verification_status: verStatus };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hw_tax_rules (
              id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive,
              output_account_code, effective_from, effective_to, verification_status, active,
              notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              label = excluded.label,
              rate_bps = excluded.rate_bps,
              tax_inclusive = excluded.tax_inclusive,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            taxCode,
            label,
            rateBps,
            taxInclusive,
            cleanText(body.output_account_code, 16) || '2100',
            cleanIsoDate(body.effective_from, todayIsoDate()),
            cleanText(body.effective_to, 16),
            verStatus,
            cleanText(body.notes, 240),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_tax_rules', id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 4. Dimensional Item Specs Upsert
    router.post('/api/v2/hardware/items', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'dimensional-item-upsert');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_dimensional_items', branchId, 'dimensional-item-upsert');
      if (replay) return jsonResponse(replay);

      const itemName = cleanText(body.item_name, 140);
      if (!itemName) throw new GuardError(400, 'MISSING_ITEM_NAME', 'item_name is required.');
      const dimType = String(body.dimension_type || 'UNIT').trim().toUpperCase() as HardwareDimensionType;
      if (!VALID_DIMENSIONS.has(dimType)) {
        throw new GuardError(400, 'INVALID_DIMENSION', 'dimension_type must be UNIT, LENGTH, AREA, VOLUME, or WEIGHT.');
      }

      const skuId = cleanText(body.sku_id, 64) || nextId('hwsku');
      const existingItem = await env.DB
        .prepare('SELECT id FROM hw_dimensional_items WHERE business_id = ? AND branch_id = ? AND sku_id = ? LIMIT 1')
        .bind(businessId, branchId, skuId)
        .first<{ id: string }>();
      const requestedId = cleanText(body.id, 64);
      if (!existingItem && requestedId) {
        const existingById = await env.DB.prepare('SELECT branch_id, sku_id FROM hw_dimensional_items WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, requestedId).first<{ branch_id: string; sku_id: string }>();
        if (existingById && existingById.branch_id !== branchId) {
          throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware item not found in this branch.');
        }
        if (existingById && existingById.sku_id !== skuId) {
          throw new GuardError(409, 'ITEM_ID_REUSED', 'Hardware item id is already assigned to another SKU.');
        }
      }
      const id = existingItem?.id || requestedId || nextId('hwdim');
      const nowIso = new Date().toISOString();
      const result = { ok: true, id, sku_id: skuId, dimension_type: dimType };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hw_dimensional_items (
              id, business_id, branch_id, sku_id, sku_code, item_name, category,
              dimension_type, pricing_unit, base_unit, unit_price_minor, unit_cost_minor,
              standard_length_mm, standard_width_mm, standard_thickness_mm,
              bag_weight_g, density_kg_per_m3_x1000, cuttable,
              min_reusable_offcut_mm, min_reusable_offcut_sqcm, default_wastage_bps,
              tax_code, active, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, sku_id) DO UPDATE SET
              item_name = excluded.item_name,
              category = excluded.category,
              dimension_type = excluded.dimension_type,
              pricing_unit = excluded.pricing_unit,
              base_unit = excluded.base_unit,
              unit_price_minor = excluded.unit_price_minor,
              unit_cost_minor = excluded.unit_cost_minor,
              standard_length_mm = excluded.standard_length_mm,
              standard_width_mm = excluded.standard_width_mm,
              standard_thickness_mm = excluded.standard_thickness_mm,
              bag_weight_g = excluded.bag_weight_g,
              density_kg_per_m3_x1000 = excluded.density_kg_per_m3_x1000,
              cuttable = excluded.cuttable,
              min_reusable_offcut_mm = excluded.min_reusable_offcut_mm,
              min_reusable_offcut_sqcm = excluded.min_reusable_offcut_sqcm,
              default_wastage_bps = excluded.default_wastage_bps,
              tax_code = excluded.tax_code,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            skuId,
            cleanText(body.sku_code, 40),
            itemName,
            cleanText(body.category, 64) || 'General Hardware',
            dimType,
            cleanText(body.pricing_unit, 24) || 'piece',
            cleanText(body.base_unit, 24) || cleanText(body.pricing_unit, 24) || 'piece',
            Math.max(0, cleanInt(body.unit_price_minor, 0)),
            Math.max(0, cleanInt(body.unit_cost_minor, 0)),
            Math.max(0, cleanInt(body.standard_length_mm, 0)),
            Math.max(0, cleanInt(body.standard_width_mm, 0)),
            Math.max(0, cleanInt(body.standard_thickness_mm, 0)),
            Math.max(0, cleanInt(body.bag_weight_g, 0)),
            Math.max(0, cleanInt(body.density_kg_per_m3_x1000, 0)),
            body.cuttable === 1 || body.cuttable === true ? 1 : 0,
            Math.max(0, cleanInt(body.min_reusable_offcut_mm, 300)),
            Math.max(0, cleanInt(body.min_reusable_offcut_sqcm, 900)),
            Math.max(0, Math.min(5000, cleanInt(body.default_wastage_bps, 500))),
            (cleanText(body.tax_code, 24) || 'STD').toUpperCase(),
            cleanText(body.notes, 240),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_dimensional_items', id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 5. Add Parent Stock Piece or Offcut to Cutting Pool
    router.post('/api/v2/hardware/stock-pieces', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const parentPieceId = cleanText(body.parent_piece_id, 64);
      if (parentPieceId) {
        const parent = await env.DB.prepare('SELECT branch_id FROM hw_stock_pieces WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, parentPieceId).first<{ branch_id: string }>();
        if (!parent || parent.branch_id !== branchId) throw new GuardError(404, 'PARENT_PIECE_NOT_FOUND', 'Parent stock piece not found in this branch.');
      }
      const reservedProjectId = cleanText(body.reserved_project_id, 64);
      if (reservedProjectId) {
        await assertHardwareProjectBranch(env.DB, businessId, reservedProjectId, branchId, true);
      }
      const skuRows = await env.DB.prepare('SELECT branch_id FROM hw_dimensional_items WHERE business_id = ? AND sku_id = ?')
        .bind(businessId, cleanText(body.sku_id, 64)).all<{ branch_id: string }>();
      if ((skuRows.results || []).length > 0 && !(skuRows.results || []).some((row) => row.branch_id === branchId)) {
        throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found in this branch.');
      }
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'stock-piece-create');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_stock_pieces', branchId, 'stock-piece-create');
      if (replay) return jsonResponse(replay);

      const skuId = cleanText(body.sku_id, 64);
      const itemName = cleanText(body.item_name, 140);
      if (!skuId || !itemName) {
        throw new GuardError(400, 'MISSING_SKU', 'sku_id and item_name are required.');
      }
      const mode: CuttingDimensionMode =
        body.dimension_mode === '2D_SHEET' ? '2D_SHEET' : '1D_LENGTH';
      const lengthMm = Math.max(1, cleanInt(body.length_mm, 0));
      const widthMm = mode === '2D_SHEET' ? Math.max(1, cleanInt(body.width_mm, 0)) : 0;
      const qtyCount = Math.max(1, Math.min(40, cleanInt(body.qty, 1)));
      const unitCostMinor = Math.max(0, cleanInt(body.unit_cost_minor, 0));
      const areaSqcm = mode === '2D_SHEET' ? Math.round((lengthMm * widthMm) / 100) : 0;
      const isOffcut = body.is_offcut === 1 || body.is_offcut === true ? 1 : 0;
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const createdIds: string[] = [];
      const stmts: D1Statement[] = [];

      for (let i = 0; i < qtyCount; i += 1) {
        const pieceId = nextId('hwpc');
        const pieceCode =
          qtyCount === 1 && cleanText(body.piece_code, 40)
            ? String(body.piece_code).trim().slice(0, 40)
            : `${isOffcut ? 'OFF' : 'STK'}-${genDocNo('PC')}`;
        createdIds.push(pieceId);
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO hw_stock_pieces (
                id, business_id, branch_id, warehouse_id, sku_id, item_name, piece_code,
                dimension_mode, original_length_mm, original_width_mm,
                remaining_length_mm, remaining_width_mm, remaining_area_sqcm,
                unit_cost_minor, remaining_value_minor, is_offcut, parent_piece_id,
                reserved_project_id, location_bin, status, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AVAILABLE', ?, ?, ?)`
            )
            .bind(
              pieceId,
              businessId,
              branchId,
              cleanText(body.warehouse_id, 40) || 'main',
              skuId,
              itemName,
              pieceCode,
              mode,
              lengthMm,
              widthMm,
              lengthMm,
              widthMm,
              areaSqcm,
              unitCostMinor,
              unitCostMinor,
              isOffcut,
              parentPieceId,
              reservedProjectId,
              cleanText(body.location_bin, 48),
              actor,
              nowIso,
              nowIso
            )
        );
      }

      const result = { ok: true, piece_ids: createdIds, count: createdIds.length };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'hw_stock_pieces',
          createdIds[0],
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 6. Execute Cutting & Offcut Allocation Job (posts wastage journal if scrap > 0)
    router.post('/api/v2/hardware/cutting-jobs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const projectId = cleanText(body.project_id, 64);
      if (projectId) {
        await assertHardwareProjectBranch(env.DB, businessId, projectId, branchId, true);
      }
      const quotationId = cleanText(body.quotation_id, 64);
      if (quotationId) {
        const quotation = await env.DB.prepare('SELECT branch_id FROM hw_quotations WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, quotationId).first<{ branch_id: string }>();
        if (!quotation || quotation.branch_id !== branchId) throw new GuardError(404, 'QUOTATION_NOT_FOUND', 'Quotation not found in this branch.');
      }
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'cutting-job-create');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_cutting_jobs', branchId, 'cutting-job-create');
      if (replay) return jsonResponse(replay);

      const skuId = cleanText(body.sku_id, 64);
      const itemName = cleanText(body.item_name, 140) || 'Cut Stock';
      if (!skuId) throw new GuardError(400, 'MISSING_SKU', 'sku_id is required for cutting job.');
      const mode: CuttingDimensionMode =
        body.dimension_mode === '2D_SHEET' ? '2D_SHEET' : '1D_LENGTH';

      const rawCuts = Array.isArray(body.cuts) ? body.cuts : [];
      const requests: CutRequestItem[] = rawCuts.map((c) => {
        const obj = c as Record<string, unknown>;
        return {
          length_mm: Math.max(1, cleanInt(obj.length_mm, 0)),
          width_mm: mode === '2D_SHEET' ? Math.max(1, cleanInt(obj.width_mm, 0)) : 0,
          qty: Math.max(1, Math.min(200, cleanInt(obj.qty, 1))),
        };
      });
      if (requests.length === 0) {
        throw new GuardError(400, 'EMPTY_CUTS', 'At least one cut request is required.');
      }

      const jobDate = cleanIsoDate(body.entry_date, todayIsoDate());
      const actor = effectiveActorUid(ctx);
      await Promise.all([
        ensureHardwareCoaAccounts(env.DB, businessId),
        ensureHardwareDefaultsSeeded(env.DB, businessId, actor),
      ]);

      const [piecesRes, rulesRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM hw_stock_pieces
           WHERE business_id = ? AND branch_id = ? AND sku_id = ? AND status = 'AVAILABLE' AND dimension_mode = ?
           ORDER BY is_offcut DESC, remaining_length_mm ASC
           LIMIT 100`
        )
          .bind(businessId, branchId, skuId, mode)
          .all<HardwareStockPieceRecord>(),
        env.DB.prepare(
          `SELECT * FROM hw_policy_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') AND active = 1 LIMIT 50`
        )
          .bind(businessId, branchId)
          .all<HardwarePolicyRuleRecord>(),
      ]);

      const rules = rulesRes.results || [];
      const kerfRule = resolveEffectiveHwPolicyRule(rules, {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'KERF_WIDTH_MM',
        as_of_date: jobDate,
      });
      const minMmRule = resolveEffectiveHwPolicyRule(rules, {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'MIN_REUSABLE_OFFCUT_MM',
        as_of_date: jobDate,
      });
      const minSqcmRule = resolveEffectiveHwPolicyRule(rules, {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'MIN_REUSABLE_OFFCUT_SQCM',
        as_of_date: jobDate,
      });

      const kerfMm =
        body.kerf_mm !== undefined ? Math.max(0, cleanInt(body.kerf_mm, 3)) : (kerfRule?.value_int ?? 3);
      const minReusableMm = minMmRule?.value_int ?? 300;
      const minReusableSqcm = minSqcmRule?.value_int ?? 900;

      const pieces = piecesRes.results || [];
      if (pieces.length === 0) {
        throw new GuardError(
          400,
          'NO_STOCK_PIECES',
          'No available stock pieces or offcuts found for this SKU to cut from.'
        );
      }

      const plan = allocateCuttingPlan({
        dimensionMode: mode,
        pieces,
        requests,
        kerfMm,
        minReusableMm,
        minReusableSqcm,
      });

      if (plan.allocations.length === 0) {
        throw new GuardError(
          400,
          'CUTS_DO_NOT_FIT',
          'None of the requested cuts fit into the available stock pieces.'
        );
      }

      const jobId = nextId('hwcut');
      const jobNo = genDocNo('CUT');
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      if (plan.wastage_value_minor > 0) {
        try {
          const jInput = buildCuttingWastageJournalInput({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            job_id: jobId,
            job_no: jobNo,
            entry_date: jobDate,
            wastage_value_minor: plan.wastage_value_minor,
            project_id: projectId,
            actor_uid: actor,
          });
          if (jInput) {
            const jRes = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              jInput,
              `hwcut:${idempotencyKey}`
            );
            journalId = jRes.journal_id;
            stmts.push(...jRes.statements);
          }
        } catch (err) {
          rethrowDomainError(err);
        }
      }

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO hw_cutting_jobs (
              id, business_id, branch_id, job_no, sku_id, item_name, project_id, quotation_id,
              dimension_mode, kerf_mm, total_cuts_count, total_cut_value_minor,
              offcuts_created_count, offcut_recovered_minor, wastage_value_minor,
              wastage_pct_bps, journal_id, status, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'COMPLETED', ?, ?, ?, ?)`
          )
          .bind(
            jobId,
            businessId,
            branchId,
            jobNo,
            skuId,
            itemName,
            projectId,
            quotationId,
            mode,
            kerfMm,
            plan.total_cuts_count,
            plan.total_cut_value_minor,
            plan.offcuts_created_count,
            plan.offcut_recovered_minor,
            plan.wastage_value_minor,
            plan.wastage_pct_bps,
            journalId,
            cleanText(body.notes, 240),
            idempotencyKey,
            actor,
            nowIso
          )
      );

      for (const alloc of plan.allocations) {
        // Update source stock piece (marks consumed/scrapped or converts remaining into reusable offcut)
        const markOffcut = alloc.is_reusable_remnant ? 1 : 0;
        stmts.push(
          env.DB
            .prepare(
              `UPDATE hw_stock_pieces
               SET remaining_length_mm = ?,
                   remaining_width_mm = ?,
                   remaining_area_sqcm = ?,
                   remaining_value_minor = ?,
                   is_offcut = CASE WHEN ? = 1 THEN 1 ELSE is_offcut END,
                   status = ?,
                   updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(
              alloc.remnant_length_mm,
              alloc.remnant_width_mm,
              alloc.remnant_area_sqcm,
              alloc.remnant_value_minor,
              markOffcut,
              alloc.new_piece_status,
              nowIso,
              businessId,
              branchId,
              alloc.source_piece_id
            ),
          env.DB
            .prepare(
              `INSERT INTO hw_cutting_allocations (
                id, business_id, cutting_job_id, source_piece_id, source_piece_code,
                was_existing_offcut, cut_length_mm, cut_width_mm, cut_qty, kerf_loss_mm,
                remnant_piece_id, remnant_length_mm, remnant_area_sqcm,
                remnant_value_minor, scrap_value_minor, cut_cost_minor, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('hwca'),
              businessId,
              jobId,
              alloc.source_piece_id,
              alloc.source_piece_code,
              alloc.was_existing_offcut ? 1 : 0,
              alloc.cut_length_mm,
              alloc.cut_width_mm,
              alloc.cut_qty,
              alloc.kerf_loss_mm,
              alloc.is_reusable_remnant ? alloc.source_piece_id : null,
              alloc.remnant_length_mm,
              alloc.remnant_area_sqcm,
              alloc.remnant_value_minor,
              alloc.scrap_value_minor,
              alloc.cut_cost_minor,
              nowIso
            )
        );
      }

      const result = {
        ok: true,
        job_id: jobId,
        job_no: jobNo,
        journal_id: journalId,
        plan,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_cutting_jobs', jobId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 7. Create / Update Contractor Account with Credit & Project Tags
    router.post('/api/v2/hardware/contractors', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'contractor-upsert');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_contractors', branchId, 'contractor-upsert');
      if (replay) return jsonResponse(replay);

      const companyName = cleanText(body.company_name, 140);
      if (!companyName) {
        throw new GuardError(400, 'MISSING_COMPANY_NAME', 'company_name is required.');
      }

      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existing = await env.DB.prepare('SELECT branch_id FROM hw_contractors WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, requestedId).first<{ branch_id: string }>();
        if (existing && existing.branch_id !== branchId) {
          throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware resource not found in this branch.');
        }
      }
      const arCustomerId = cleanText(body.ar_customer_id, 64);
      if (arCustomerId) {
        const arCustomer = await env.DB.prepare('SELECT branch_id FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, arCustomerId).first<{ branch_id: string }>();
        if (!arCustomer || arCustomer.branch_id !== branchId) {
          throw new GuardError(404, 'AR_CUSTOMER_NOT_FOUND', 'Accounts receivable customer not found in this branch.');
        }
      }
      const id = requestedId || nextId('hwcon');
      const contractorCode = cleanText(body.contractor_code, 32) || genDocNo('CTR');
      const creditLimitMinor = Math.max(0, cleanInt(body.credit_limit_minor, 0));
      const paymentTermsDays = Math.max(0, Math.min(365, cleanInt(body.payment_terms_days, 30)));
      const creditEnforced = body.credit_enforced === 0 || body.credit_enforced === false ? 0 : 1;
      const status =
        body.status === 'ON_HOLD' || body.status === 'BLOCKED' ? body.status : 'ACTIVE';
      const tagsJson = cleanTagsJson(body.project_tags);
      const nowIso = new Date().toISOString();
      const result = {
        ok: true,
        id,
        contractor_code: contractorCode,
        company_name: companyName,
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hw_contractors (
              id, business_id, branch_id, ar_customer_id, contractor_code, company_name,
              contact_name, phone, email, kra_pin, nca_reg_no, credit_limit_minor,
              credit_used_minor, payment_terms_days, credit_enforced, project_tags_json,
              status, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              company_name = excluded.company_name,
              contact_name = excluded.contact_name,
              phone = excluded.phone,
              email = excluded.email,
              kra_pin = excluded.kra_pin,
              nca_reg_no = excluded.nca_reg_no,
              credit_limit_minor = excluded.credit_limit_minor,
              payment_terms_days = excluded.payment_terms_days,
              credit_enforced = excluded.credit_enforced,
              project_tags_json = excluded.project_tags_json,
              status = excluded.status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            arCustomerId,
            contractorCode,
            companyName,
            cleanText(body.contact_name, 100),
            cleanText(body.phone, 40),
            cleanText(body.email, 120),
            cleanText(body.kra_pin, 24),
            cleanText(body.nca_reg_no, 40),
            creditLimitMinor,
            paymentTermsDays,
            creditEnforced,
            tagsJson,
            status,
            cleanText(body.notes, 240),
            idempotencyKey,
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_contractors', id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 8. Contractor Credit Settlement Payment (posts AR_RECEIPT)
    router.post('/api/v2/hardware/contractors/:id/payments', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const contractor = await env.DB
        .prepare('SELECT * FROM hw_contractors WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<HardwareContractorRecord>();
      if (!contractor) throw new GuardError(404, 'CONTRACTOR_NOT_FOUND', 'Contractor not found.');
      const branchId = resolveHardwareResourceBranch(ctx, body.branch_id, contractor.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'contractor-payment');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_contractors', branchId, 'contractor-payment');
      if (replay) return jsonResponse(replay);

      const amountMinor = Math.max(0, cleanInt(body.amount_minor, 0));
      if (amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'Payment amount must be greater than zero.');
      }

      const payMethod =
        body.payment_method === 'cash' || body.payment_method === 'bank'
          ? body.payment_method
          : 'mpesa';
      const payDate = cleanIsoDate(body.entry_date, todayIsoDate());
      const paymentId = nextId('hwpay');
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      await ensureHardwareCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      try {
        const jInput = buildContractorPaymentJournalInput({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          branch_id: branchId,
          payment_id: paymentId,
          contractor_name: contractor.company_name,
          entry_date: payDate,
          payment_method: payMethod,
          amount_minor: amountMinor,
          actor_uid: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `hwpay:${idempotencyKey}`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      // Apply FIFO across open invoices for this contractor
      const openInvRes = await env.DB
        .prepare(
          `SELECT * FROM hw_project_invoices
           WHERE business_id = ? AND branch_id = ? AND contractor_id = ? AND status IN ('OPEN', 'PARTIAL')
           ORDER BY invoice_date ASC, created_at ASC LIMIT 40`
        )
        .bind(businessId, branchId, contractor.id)
        .all<HardwareProjectInvoiceRecord>();

      let remaining = amountMinor;
      for (const inv of openInvRes.results || []) {
        if (remaining <= 0) break;
        const apply = Math.min(remaining, Math.max(0, inv.balance_minor));
        if (apply <= 0) continue;
        const newPaid = inv.paid_minor + apply;
        const newBal = Math.max(0, inv.balance_minor - apply);
        const newStatus = newBal === 0 ? 'PAID' : 'PARTIAL';
        stmts.push(
          env.DB
            .prepare(
              `UPDATE hw_project_invoices
               SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(newPaid, newBal, newStatus, nowIso, businessId, branchId, inv.id)
        );
        remaining -= apply;
      }

      const nextUsed = Math.max(0, contractor.credit_used_minor - amountMinor);
      stmts.push(
        env.DB
          .prepare(
            `UPDATE hw_contractors
             SET credit_used_minor = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(nextUsed, nowIso, businessId, branchId, contractor.id)
      );

      const result = {
        ok: true,
        payment_id: paymentId,
        contractor_id: contractor.id,
        amount_minor: amountMinor,
        credit_used_after_minor: nextUsed,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_contractors', contractor.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 9. Create Bill of Quantities (BOQ) with Material Estimates & Wastage Allowances
    router.post('/api/v2/hardware/boqs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const projectId = cleanText(body.project_id, 64) || nextId('hwprj');
      if (cleanText(body.project_id, 64)) {
        await assertHardwareProjectBranch(env.DB, businessId, projectId, branchId, false);
      }
      const contractorId = cleanText(body.contractor_id, 64);
      if (contractorId) await assertHardwareResourceBranch(env.DB, businessId, 'hw_contractors', contractorId, branchId);
      const projectName = cleanText(body.project_name, 140);
      if (!projectName) {
        throw new GuardError(400, 'MISSING_PROJECT_NAME', 'project_name is required for BOQ.');
      }
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length === 0) {
        throw new GuardError(400, 'EMPTY_BOQ_LINES', 'At least one BOQ material line is required.');
      }
      // Validate every client-supplied parent reference before an idempotent replay can return a prior result.
      const boqValidationLines = rawLines.slice(0, 100).map((rawLine) => {
        const line = rawLine as Record<string, unknown>;
        return {
          skuId: cleanText(line.sku_id, 64),
          preferredSupplierId: cleanText(line.preferred_supplier_id, 64),
        };
      });
      const [skuBranchesById, supplierBranchesById] = await Promise.all([
        loadHardwareSkuBranches(
          env.DB,
          businessId,
          boqValidationLines.map((line) => line.skuId).filter((id): id is string => Boolean(id))
        ),
        loadHardwareResourceBranches(
          env.DB,
          businessId,
          'hw_supplier_quotes',
          boqValidationLines.map((line) => line.preferredSupplierId).filter((id): id is string => Boolean(id))
        ),
      ]);
      for (const line of boqValidationLines) {
        if (line.skuId) {
          const branches = skuBranchesById.get(line.skuId);
          if (branches?.size && !branches.has(branchId)) {
            throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found in this branch.');
          }
        }
        if (line.preferredSupplierId) {
          if (supplierBranchesById.get(line.preferredSupplierId) !== branchId) {
            throw new GuardError(404, 'HARDWARE_RESOURCE_NOT_FOUND', 'Hardware resource not found in this branch.');
          }
        }
      }
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'boq-create');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_boqs', branchId, 'boq-create');
      if (replay) return jsonResponse(replay);

      const actor = effectiveActorUid(ctx);
      await ensureHardwareDefaultsSeeded(env.DB, businessId, actor);
      const rulesRes = await env.DB
        .prepare("SELECT * FROM hw_policy_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') AND active = 1 LIMIT 50")
        .bind(businessId, branchId)
        .all<HardwarePolicyRuleRecord>();
      const defaultWasteRule = resolveEffectiveHwPolicyRule(rulesRes.results || [], {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'DEFAULT_WASTAGE_BPS',
        as_of_date: todayIsoDate(),
      });
      const defaultWasteBps = defaultWasteRule?.value_int ?? 500;

      const boqId = nextId('hwboq');
      const boqNo = cleanText(body.boq_no, 40) || genDocNo('BOQ');
      const nowIso = new Date().toISOString();
      let estMatCost = 0;
      let estWastage = 0;
      let estSellTotal = 0;
      const stmts: D1Statement[] = [];

      for (let i = 0; i < Math.min(100, rawLines.length); i += 1) {
        const line = rawLines[i] as Record<string, unknown>;
        const skuId = cleanText(line.sku_id, 64);
        const preferredSupplierId = cleanText(line.preferred_supplier_id, 64);
        const itemName = cleanText(line.item_name, 140) || `Material Line ${i + 1}`;
        const dimType = VALID_DIMENSIONS.has(
          String(line.dimension_type || 'UNIT').toUpperCase() as HardwareDimensionType
        )
          ? (String(line.dimension_type).toUpperCase() as HardwareDimensionType)
          : 'UNIT';
        const netMilli = Math.max(1, cleanInt(line.net_qty_milli ?? Number(line.net_qty || 1) * 1000, 1000));
        const wasteBps =
          line.wastage_bps !== undefined && line.wastage_bps !== null
            ? Math.max(0, Math.min(5000, cleanInt(line.wastage_bps, defaultWasteBps)))
            : defaultWasteBps;
        const unitCost = Math.max(0, cleanInt(line.unit_cost_minor, 0));
        const unitPrice = Math.max(0, cleanInt(line.unit_price_minor, 0));
        const calc = computeBoqLineEstimates({
          netQtyMilli: netMilli,
          wastageBps: wasteBps,
          unitCostMinor: unitCost,
          unitPriceMinor: unitPrice,
        });

        estMatCost += calc.estimatedCostMinor;
        estWastage += calc.estimatedWastageMinor;
        estSellTotal += calc.estimatedTotalMinor;

        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO hw_boq_lines (
                id, business_id, boq_id, line_no, section_name, sku_id, item_name,
                dimension_type, unit, net_qty_milli, wastage_bps, gross_qty_milli,
                unit_cost_minor, unit_price_minor, estimated_cost_minor,
                estimated_wastage_minor, estimated_total_minor, issued_qty_milli,
                actual_cost_minor, preferred_supplier_id, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`
            )
            .bind(
              nextId('hwbl'),
              businessId,
              boqId,
              i + 1,
              cleanText(line.section_name, 64) || 'General Works',
              skuId,
              itemName,
              dimType,
              cleanText(line.unit, 24) || 'piece',
              netMilli,
              wasteBps,
              calc.grossQtyMilli,
              unitCost,
              unitPrice,
              calc.estimatedCostMinor,
              calc.estimatedWastageMinor,
              calc.estimatedTotalMinor,
              preferredSupplierId,
              cleanText(line.notes, 200),
              nowIso
            )
        );
      }

      const status = body.status === 'APPROVED' ? 'APPROVED' : 'DRAFT';
      stmts.unshift(
        env.DB
          .prepare(
            `INSERT INTO hw_boqs (
              id, business_id, branch_id, boq_no, project_id, project_name,
              contractor_id, contractor_name, site_location, project_tags_json,
              status, estimated_material_cost_minor, estimated_wastage_minor,
              estimated_sell_total_minor, actual_material_cost_minor, notes,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
          )
          .bind(
            boqId,
            businessId,
            branchId,
            boqNo,
            projectId,
            projectName,
            contractorId,
            cleanText(body.contractor_name, 120),
            cleanText(body.site_location, 160),
            cleanTagsJson(body.project_tags),
            status,
            estMatCost,
            estWastage,
            estSellTotal,
            cleanText(body.notes, 240),
            idempotencyKey,
            actor,
            nowIso,
            nowIso
          )
      );

      const result = {
        ok: true,
        boq_id: boqId,
        boq_no: boqNo,
        project_id: projectId,
        estimated_material_cost_minor: estMatCost,
        estimated_wastage_minor: estWastage,
        estimated_sell_total_minor: estSellTotal,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_boqs', boqId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // Helper: create quotation with optional stock reservation
    async function createQuotationInternal(opts: {
      db: Env['DB'];
      businessId: string;
      branchId: string;
      warehouseId: string;
      actor: string;
      idempotencyKey: string;
      projectId: string | null;
      projectName: string | null;
      boqId: string | null;
      contractorId: string | null;
      contractorName: string | null;
      tagsJson: string;
      quoteDate: string;
      validUntil: string;
      taxCode: string;
      reserveStock: boolean;
      notes: string | null;
      lines: Array<{
        sku_id: string | null;
        item_name: string;
        dimension_type: HardwareDimensionType;
        unit: string;
        qty_milli: number;
        unit_price_minor: number;
        unit_cost_minor: number;
        wastage_bps: number;
      }>;
    }) {
      await ensureHardwareDefaultsSeeded(opts.db, opts.businessId, opts.actor);
      const [taxRulesRes, policyRulesRes] = await Promise.all([
        opts.db
          .prepare("SELECT * FROM hw_tax_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') AND active = 1 LIMIT 30")
          .bind(opts.businessId, opts.branchId)
          .all<HardwareTaxRuleRecord>(),
        opts.db
          .prepare("SELECT * FROM hw_policy_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') AND active = 1 LIMIT 50")
          .bind(opts.businessId, opts.branchId)
          .all<HardwarePolicyRuleRecord>(),
      ]);

      const taxRule = resolveEffectiveHwTaxRule(taxRulesRes.results || [], {
        business_id: opts.businessId,
        branch_id: opts.branchId,
        tax_code: opts.taxCode,
        as_of_date: opts.quoteDate,
      });
      const rateBps = taxRule?.rate_bps ?? 0;
      const taxInc = Number(taxRule?.tax_inclusive ?? 0) === 1;
      const resDaysRule = resolveEffectiveHwPolicyRule(policyRulesRes.results || [], {
        business_id: opts.businessId,
        branch_id: opts.branchId,
        rule_key: 'RESERVATION_EXPIRY_DAYS',
        as_of_date: opts.quoteDate,
      });
      const resExpiresAt = addDaysIso(opts.quoteDate, resDaysRule?.value_int ?? 7);

      const quoteId = nextId('hwqt');
      const quoteNo = genDocNo('QTE');
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      const reservationRows: Array<{
        id: string;
        skuId: string;
        itemName: string;
        qtyMilli: number;
      }> = [];
      const reservedQtyBySku = new Map<string, number>();
      let subtotalMinor = 0;
      let taxMinor = 0;
      let totalMinor = 0;
      let reservedLines = 0;

      const stockSkuIds = opts.reserveStock
        ? [...new Set(opts.lines.map((line) => line.sku_id).filter((skuId): skuId is string => Boolean(skuId)))]
        : [];
      const stockBySku = opts.reserveStock
        ? await loadHardwareStockRows(opts.db, opts.businessId, opts.branchId, opts.warehouseId, stockSkuIds)
        : new Map<string, { qty: number; reserved_qty: number }>();
      const requestedBySku = new Map<string, { qty: number; itemName: string }>();
      for (const line of opts.lines) {
        if (!opts.reserveStock || !line.sku_id) continue;
        const current = requestedBySku.get(line.sku_id);
        requestedBySku.set(line.sku_id, {
          qty: (current?.qty || 0) + line.qty_milli / 1000,
          itemName: current?.itemName || line.item_name,
        });
      }
      for (const [skuId, requested] of requestedBySku) {
        const stockRow = stockBySku.get(skuId);
        if (!stockRow) continue;
        const available = Math.max(0, Number(stockRow.qty || 0) - Number(stockRow.reserved_qty || 0));
        if (available + 1e-6 < requested.qty) {
          throw new GuardError(
            400,
            'INSUFFICIENT_AVAILABLE_STOCK',
            `Insufficient unreserved stock for ${requested.itemName} (available ${available.toFixed(2)}, requested ${requested.qty.toFixed(2)}).`
          );
        }
        reservedQtyBySku.set(skuId, requested.qty);
      }

      for (let i = 0; i < opts.lines.length; i += 1) {
        const l = opts.lines[i];
        const grossMinor = Math.round((l.qty_milli * l.unit_price_minor) / 1000);
        let lineSub = grossMinor;
        let lineTax = 0;
        let lineTot = grossMinor;
        if (rateBps > 0) {
          if (taxInc) {
            lineSub = Math.round((grossMinor * 10000) / (10000 + rateBps));
            lineTax = grossMinor - lineSub;
          } else {
            lineTax = Math.round((grossMinor * rateBps) / 10000);
            lineTot = lineSub + lineTax;
          }
        }
        subtotalMinor += lineSub;
        taxMinor += lineTax;
        totalMinor += lineTot;

        let reservedQtyMilli = 0;
        if (opts.reserveStock && l.sku_id) {
          reservedQtyMilli = l.qty_milli;
          reservedLines += 1;
          reservationRows.push({
            id: nextId('hwres'),
            skuId: l.sku_id,
            itemName: l.item_name,
            qtyMilli: l.qty_milli,
          });
        }

        stmts.push(
          opts.db
            .prepare(
              `INSERT INTO hw_quotation_lines (
                id, business_id, quotation_id, line_no, sku_id, item_name,
                dimension_type, unit, qty_milli, base_qty_milli, unit_price_minor,
                unit_cost_minor, wastage_bps, line_subtotal_minor, line_tax_minor,
                line_total_minor, reserved_qty_milli, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('hwql'),
              opts.businessId,
              quoteId,
              i + 1,
              l.sku_id,
              l.item_name,
              l.dimension_type,
              l.unit,
              l.qty_milli,
              l.qty_milli,
              l.unit_price_minor,
              l.unit_cost_minor,
              l.wastage_bps,
              lineSub,
              lineTax,
              lineTot,
              reservedQtyMilli,
              nowIso
            )
        );
      }

      const status = reservedLines > 0 ? 'RESERVED' : 'SENT';
      stmts.unshift(
        opts.db
          .prepare(
            `INSERT INTO hw_quotations (
              id, business_id, branch_id, warehouse_id, quote_no, project_id, project_name,
              boq_id, contractor_id, contractor_name, project_tags_json, quote_date,
              valid_until, tax_code, tax_rate_bps, tax_inclusive, subtotal_minor,
              tax_minor, total_minor, stock_reserved, reservation_expires_at, status,
              notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            quoteId,
            opts.businessId,
            opts.branchId,
            opts.warehouseId,
            quoteNo,
            opts.projectId,
            opts.projectName,
            opts.boqId,
            opts.contractorId,
            opts.contractorName,
            opts.tagsJson,
            opts.quoteDate,
            opts.validUntil,
            opts.taxCode,
            rateBps,
            taxInc ? 1 : 0,
            subtotalMinor,
            taxMinor,
            totalMinor,
            reservedLines > 0 ? 1 : 0,
            reservedLines > 0 ? resExpiresAt : null,
            status,
            opts.notes,
            opts.idempotencyKey,
            opts.actor,
            nowIso,
            nowIso
          )
      );

      const reservationStmts: D1Statement[] = [];
      for (let offset = 0; offset < reservationRows.length; offset += 7) {
        const chunk = reservationRows.slice(offset, offset + 7);
        const valuesSql = chunk
          .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)")
          .join(', ');
        reservationStmts.push(
          opts.db
            .prepare(
              `INSERT INTO hw_stock_reservations (
                id, business_id, branch_id, warehouse_id, quotation_id, project_id,
                sku_id, item_name, qty_reserved_milli, status, expires_at, created_by, created_at, updated_at
              ) VALUES ${valuesSql}`
            )
            .bind(
              ...chunk.flatMap((row) => [
                row.id,
                opts.businessId,
                opts.branchId,
                opts.warehouseId,
                quoteId,
                opts.projectId,
                row.skuId,
                row.itemName,
                row.qtyMilli,
                resExpiresAt,
                opts.actor,
                nowIso,
                nowIso,
              ])
            )
        );
      }
      reservationStmts.push(
        ...buildReservedQtyIncrementStatements(opts.db, {
          businessId: opts.businessId,
          branchId: opts.branchId,
          warehouseId: opts.warehouseId,
          quantitiesBySku: reservedQtyBySku,
          nowIso,
          incrementRev: true,
        })
      );
      if (reservationStmts.length > 0) {
        stmts.splice(1, 0, ...reservationStmts);
      }

      if (opts.boqId) {
        stmts.push(
          opts.db
            .prepare("UPDATE hw_boqs SET status = 'QUOTED', updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?")
            .bind(nowIso, opts.businessId, opts.branchId, opts.boqId)
        );
      }

      const result = {
        ok: true,
        quotation_id: quoteId,
        quote_no: quoteNo,
        status,
        subtotal_minor: subtotalMinor,
        tax_minor: taxMinor,
        total_minor: totalMinor,
        stock_reserved: reservedLines > 0,
        reserved_lines: reservedLines,
      };
      stmts.push(
        buildIdempotencyStatement(opts.db, opts.businessId, opts.idempotencyKey, 'hw_quotations', quoteId, result, nowIso)
      );
      await runBatches(opts.db, stmts);
      return result;
    }

    // 10. Generate Quotation directly from BOQ
    router.post('/api/v2/hardware/boqs/:id/create-quotation', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const boq = await env.DB.prepare('SELECT * FROM hw_boqs WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<HardwareBoqRecord>();
      if (!boq) throw new GuardError(404, 'BOQ_NOT_FOUND', 'BOQ not found.');
      const branchId = resolveHardwareResourceBranch(ctx, body.branch_id, boq.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'boq-create-quotation');
      if (boq.project_id) {
        await assertHardwareProjectBranch(env.DB, businessId, boq.project_id, branchId, true);
      }
      if (boq.contractor_id) {
        await assertHardwareResourceBranch(env.DB, businessId, 'hw_contractors', boq.contractor_id, branchId);
      }
      const linesRes = await env.DB.prepare('SELECT * FROM hw_boq_lines WHERE business_id = ? AND boq_id = ? ORDER BY line_no ASC LIMIT 100')
        .bind(businessId, params.id)
        .all<HardwareBoqLineRecord>();
      const lines = linesRes.results || [];
      if (lines.length === 0) throw new GuardError(400, 'EMPTY_BOQ', 'BOQ has no lines.');
      const lineSkuBranches = await loadHardwareSkuBranches(
        env.DB,
        businessId,
        lines.map((line) => line.sku_id).filter((id): id is string => Boolean(id))
      );
      for (const line of lines) {
        if (!line.sku_id) continue;
        const branches = lineSkuBranches.get(line.sku_id);
        if (branches?.size && !branches.has(branchId)) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found in this branch.');
        }
      }
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_quotations', branchId, 'boq-create-quotation');
      if (replay) return jsonResponse(replay);

      const quoteDate = cleanIsoDate(body.quote_date, todayIsoDate());
      const res = await createQuotationInternal({
        db: env.DB,
        businessId,
        branchId,
        warehouseId: cleanText(body.warehouse_id, 40) || 'main',
        actor: effectiveActorUid(ctx),
        idempotencyKey,
        projectId: boq.project_id ?? boq.id,
        projectName: boq.project_name,
        boqId: boq.id,
        contractorId: boq.contractor_id ?? null,
        contractorName: boq.contractor_name ?? null,
        tagsJson: boq.project_tags_json,
        quoteDate,
        validUntil: cleanIsoDate(body.valid_until, addDaysIso(quoteDate, 14)),
        taxCode: (cleanText(body.tax_code, 24) || 'STD').toUpperCase(),
        reserveStock: body.reserve_stock === true || body.reserve_stock === 1,
        notes: cleanText(body.notes, 240) || `Generated from BOQ ${boq.boq_no}`,
        lines: lines.map((l) => ({
          sku_id: l.sku_id ?? null,
          item_name: l.item_name,
          dimension_type: l.dimension_type,
          unit: l.unit,
          qty_milli: l.gross_qty_milli,
          unit_price_minor: l.unit_price_minor,
          unit_cost_minor: l.unit_cost_minor,
          wastage_bps: l.wastage_bps,
        })),
      });
      return jsonResponse(res, 201);
    });

    // 11. Create Quotation (supports dimensional conversion per line)
    router.post('/api/v2/hardware/quotations', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const boqId = cleanText(body.boq_id, 64);
      const boqRecord = boqId
        ? await env.DB.prepare('SELECT * FROM hw_boqs WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, boqId).first<HardwareBoqRecord>()
        : null;
      if (boqId && !boqRecord) throw new GuardError(404, 'BOQ_NOT_FOUND', 'BOQ not found in this branch.');
      const suppliedProjectId = cleanText(body.project_id, 64);
      const projectId = suppliedProjectId || boqRecord?.project_id || nextId('hwprj');
      if (suppliedProjectId) {
        await assertHardwareProjectBranch(env.DB, businessId, projectId, branchId, false);
      }
      if (boqRecord && boqRecord.project_id !== projectId) {
        throw new GuardError(404, 'BOQ_NOT_FOUND', 'BOQ does not belong to this project.');
      }
      const suppliedContractorId = cleanText(body.contractor_id, 64);
      const contractorId = suppliedContractorId || boqRecord?.contractor_id || null;
      if (contractorId) await assertHardwareResourceBranch(env.DB, businessId, 'hw_contractors', contractorId, branchId);
      if (boqRecord?.contractor_id && contractorId !== boqRecord.contractor_id) {
        throw new GuardError(404, 'CONTRACTOR_NOT_FOUND', 'Contractor does not match the selected BOQ.');
      }
      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      const requestedSkuIds = [...new Set(rawLines.slice(0, 80)
        .map((raw) => cleanText((raw as Record<string, unknown>).sku_id, 64))
        .filter((skuId): skuId is string => Boolean(skuId)))];
      const skuBranches = await loadHardwareSkuBranches(env.DB, businessId, requestedSkuIds);
      for (const skuId of requestedSkuIds) {
        const branches = skuBranches.get(skuId);
        if (branches && !branches.has(branchId)) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found in this branch.');
        }
      }
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'quotation-create');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_quotations', branchId, 'quotation-create');
      if (replay) return jsonResponse(replay);

      if (rawLines.length === 0) {
        throw new GuardError(400, 'EMPTY_LINES', 'At least one quotation line is required.');
      }

      const dimItemsRes = await env.DB
        .prepare('SELECT * FROM hw_dimensional_items WHERE business_id = ? AND branch_id = ? LIMIT 120')
        .bind(businessId, branchId)
        .all<HardwareDimensionalItemRecord>();
      const dimBySku = new Map((dimItemsRes.results || []).map((d) => [d.sku_id, d]));

      const quoteDate = cleanIsoDate(body.quote_date, todayIsoDate());
      const builtLines = rawLines.slice(0, 80).map((raw, idx) => {
        const l = raw as Record<string, unknown>;
        const skuId = cleanText(l.sku_id, 64);
        const dimItem = skuId ? dimBySku.get(skuId) : undefined;
        const inputQty = Math.max(0.001, Number(l.qty ?? (Number(l.qty_milli || 1000) / 1000)));
        const inputUnit = cleanText(l.unit, 24) || dimItem?.pricing_unit || 'piece';
        const wasteBps = Math.max(0, Math.min(5000, cleanInt(l.wastage_bps, dimItem?.default_wastage_bps ?? 0)));

        if (dimItem) {
          const itemWithOverride = {
            ...dimItem,
            unit_price_minor:
              l.unit_price_minor !== undefined ? Math.max(0, cleanInt(l.unit_price_minor, dimItem.unit_price_minor)) : dimItem.unit_price_minor,
            unit_cost_minor:
              l.unit_cost_minor !== undefined ? Math.max(0, cleanInt(l.unit_cost_minor, dimItem.unit_cost_minor)) : dimItem.unit_cost_minor,
          };
          let pricing;
          try {
            pricing = computeDimensionalLinePricingMinor({
              qty: inputQty,
              inputUnit,
              item: itemWithOverride,
              wastageBps: wasteBps,
            });
          } catch (err) {
            throw new GuardError(400, 'UNIT_CONVERSION_ERROR', err instanceof Error ? err.message : 'Invalid unit conversion');
          }
          return {
            sku_id: skuId,
            item_name: cleanText(l.item_name, 140) || dimItem.item_name,
            dimension_type: dimItem.dimension_type,
            unit: dimItem.pricing_unit,
            qty_milli: Math.max(1, pricing.grossPricingQtyMilli),
            unit_price_minor: itemWithOverride.unit_price_minor,
            unit_cost_minor: itemWithOverride.unit_cost_minor,
            wastage_bps: wasteBps,
          };
        }

        const grossMilli = Math.max(1, Math.round(inputQty * 1000 * ((10000 + wasteBps) / 10000)));
        return {
          sku_id: skuId,
          item_name: cleanText(l.item_name, 140) || `Item ${idx + 1}`,
          dimension_type: 'UNIT' as HardwareDimensionType,
          unit: inputUnit,
          qty_milli: grossMilli,
          unit_price_minor: Math.max(0, cleanInt(l.unit_price_minor, 0)),
          unit_cost_minor: Math.max(0, cleanInt(l.unit_cost_minor, 0)),
          wastage_bps: wasteBps,
        };
      });

      const res = await createQuotationInternal({
        db: env.DB,
        businessId,
        branchId,
        warehouseId: cleanText(body.warehouse_id, 40) || 'main',
        actor: effectiveActorUid(ctx),
        idempotencyKey,
        projectId,
        projectName: cleanText(body.project_name, 140) || 'Hardware Supply Quote',
        boqId,
        contractorId,
        contractorName: cleanText(body.contractor_name, 120),
        tagsJson: cleanTagsJson(body.project_tags),
        quoteDate,
        validUntil: cleanIsoDate(body.valid_until, addDaysIso(quoteDate, 14)),
        taxCode: (cleanText(body.tax_code, 24) || 'STD').toUpperCase(),
        reserveStock: body.reserve_stock === true || body.reserve_stock === 1,
        notes: cleanText(body.notes, 240),
        lines: builtLines,
      });

      return jsonResponse(res, 201);
    });

    // 12. Reserve Stock for Quoted Job
    router.post('/api/v2/hardware/quotations/:id/reserve', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const quote = await env.DB.prepare('SELECT * FROM hw_quotations WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<HardwareQuotationRecord>();
      if (!quote) throw new GuardError(404, 'QUOTATION_NOT_FOUND', 'Quotation not found.');
      const branchId = resolveHardwareResourceBranch(ctx, body.branch_id, quote.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'quotation-reserve');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_quotations', branchId, 'quotation-reserve');
      if (replay) return jsonResponse(replay);
      const [linesRes, rulesRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM hw_quotation_lines WHERE business_id = ? AND quotation_id = ? LIMIT 100')
          .bind(businessId, quote.id)
          .all<HardwareQuotationLineRecord>(),
        env.DB.prepare("SELECT * FROM hw_policy_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') AND active = 1 LIMIT 50")
          .bind(businessId, branchId)
          .all<HardwarePolicyRuleRecord>(),
      ]);
      if (quote.status === 'CONVERTED' || quote.status === 'CANCELLED') {
        throw new GuardError(400, 'INVALID_QUOTE_STATUS', `Cannot reserve stock for ${quote.status} quotation.`);
      }
      if (Number(quote.stock_reserved) === 1) {
        return jsonResponse({ ok: true, quotation_id: quote.id, already_reserved: true });
      }

      const resDaysRule = resolveEffectiveHwPolicyRule(rulesRes.results || [], {
        business_id: businessId,
        branch_id: quote.branch_id,
        rule_key: 'RESERVATION_EXPIRY_DAYS',
        as_of_date: todayIsoDate(),
      });
      const expiresAt = addDaysIso(todayIsoDate(), resDaysRule?.value_int ?? 7);
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      const reservationRows: Array<{
        id: string;
        lineId: string;
        skuId: string;
        itemName: string;
        qtyMilli: number;
      }> = [];
      const reservedQtyBySku = new Map<string, number>();
      let reservedCount = 0;

      const quoteLines = linesRes.results || [];
      const stockSkuIds = [...new Set(quoteLines
        .map((line) => line.sku_id)
        .filter((skuId): skuId is string => Boolean(skuId)))];
      const stockBySku = await loadHardwareStockRows(
        env.DB, businessId, quote.branch_id, quote.warehouse_id, stockSkuIds
      );
      const requestedBySku = new Map<string, { qty: number; itemName: string }>();
      for (const line of quoteLines) {
        if (!line.sku_id) continue;
        const current = requestedBySku.get(line.sku_id);
        requestedBySku.set(line.sku_id, {
          qty: (current?.qty || 0) + line.qty_milli / 1000,
          itemName: current?.itemName || line.item_name,
        });
      }
      for (const [skuId, requested] of requestedBySku) {
        const stockRow = stockBySku.get(skuId);
        if (!stockRow) continue;
        const available = Math.max(0, Number(stockRow.qty || 0) - Number(stockRow.reserved_qty || 0));
        if (available + 1e-6 < requested.qty) {
          throw new GuardError(
            400,
            'INSUFFICIENT_AVAILABLE_STOCK',
            `Insufficient unreserved stock for ${requested.itemName} (available ${available.toFixed(2)}, requested ${requested.qty.toFixed(2)}).`
          );
        }
        reservedQtyBySku.set(skuId, requested.qty);
      }

      for (const l of quoteLines) {
        if (!l.sku_id) continue;
        reservedCount += 1;
        reservationRows.push({
          id: nextId('hwres'),
          lineId: l.id,
          skuId: l.sku_id,
          itemName: l.item_name,
          qtyMilli: l.qty_milli,
        });
      }

      const reservationStmts: D1Statement[] = [];
      for (let offset = 0; offset < reservationRows.length; offset += 7) {
        const chunk = reservationRows.slice(offset, offset + 7);
        const valuesSql = chunk
          .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)")
          .join(', ');
        reservationStmts.push(
          env.DB
            .prepare(
              `INSERT INTO hw_stock_reservations (
                id, business_id, branch_id, warehouse_id, quotation_id, project_id,
                sku_id, item_name, qty_reserved_milli, status, expires_at, created_by, created_at, updated_at
              ) VALUES ${valuesSql}`
            )
            .bind(
              ...chunk.flatMap((row) => [
                row.id,
                businessId,
                quote.branch_id,
                quote.warehouse_id,
                quote.id,
                quote.project_id ?? null,
                row.skuId,
                row.itemName,
                row.qtyMilli,
                expiresAt,
                actor,
                nowIso,
                nowIso,
              ])
            )
        );
      }
      reservationStmts.push(
        ...buildReservedQtyIncrementStatements(env.DB, {
          businessId,
          branchId: quote.branch_id,
          warehouseId: quote.warehouse_id,
          quantitiesBySku: reservedQtyBySku,
          nowIso,
          incrementRev: true,
        })
      );
      for (let offset = 0; offset < reservationRows.length; offset += 30) {
        const chunk = reservationRows.slice(offset, offset + 30);
        const caseSql = chunk.map(() => 'WHEN ? THEN ?').join(' ');
        const idPlaceholders = chunk.map(() => '?').join(', ');
        reservationStmts.push(
          env.DB
            .prepare(
              `UPDATE hw_quotation_lines
               SET reserved_qty_milli = CASE id ${caseSql} ELSE reserved_qty_milli END
               WHERE business_id = ? AND quotation_id = ? AND id IN (${idPlaceholders})`
            )
            .bind(
              ...chunk.flatMap((row) => [row.lineId, row.qtyMilli]),
              businessId,
              quote.id,
              ...chunk.map((row) => row.lineId)
            )
        );
      }
      if (reservationStmts.length > 0) stmts.unshift(...reservationStmts);

      stmts.push(
        env.DB
          .prepare(
            `UPDATE hw_quotations
             SET stock_reserved = 1, reservation_expires_at = ?, status = 'RESERVED', updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(expiresAt, nowIso, businessId, branchId, quote.id)
      );

      const result = {
        ok: true,
        quotation_id: quote.id,
        reserved_lines: reservedCount,
        reservation_expires_at: expiresAt,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_quotations', quote.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 13. Release Stock Reservations on Quoted Job
    router.post('/api/v2/hardware/quotations/:id/release', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const quote = await env.DB.prepare('SELECT * FROM hw_quotations WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<HardwareQuotationRecord>();
      if (!quote) throw new GuardError(404, 'QUOTATION_NOT_FOUND', 'Quotation not found.');
      const branchId = resolveHardwareResourceBranch(ctx, body.branch_id, quote.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'quotation-release');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_quotations', branchId, 'quotation-release');
      if (replay) return jsonResponse(replay);
      const resRows = await env.DB.prepare(
        "SELECT * FROM hw_stock_reservations WHERE business_id = ? AND branch_id = ? AND quotation_id = ? AND status = 'ACTIVE' LIMIT 100"
      )
        .bind(businessId, branchId, quote.id)
        .all<HardwareStockReservationRecord>();
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];

      for (const r of resRows.results || []) {
        const qty = r.qty_reserved_milli / 1000;
        stmts.push(
          env.DB
            .prepare(
              `UPDATE vendor_stock_levels
               SET reserved_qty = MAX(0, COALESCE(reserved_qty, 0) - ?), rev = rev + 1, updated_at = ?
               WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
            )
            .bind(qty, nowIso, businessId, r.sku_id, r.branch_id, r.warehouse_id),
          env.DB
            .prepare(
              `UPDATE hw_stock_reservations
               SET status = 'RELEASED', released_at = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(nowIso, nowIso, businessId, branchId, r.id)
        );
      }

      stmts.push(
        env.DB
          .prepare(
            `UPDATE hw_quotations
             SET stock_reserved = 0, status = CASE WHEN status = 'RESERVED' THEN 'SENT' ELSE status END, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(nowIso, businessId, branchId, quote.id),
        env.DB
          .prepare('UPDATE hw_quotation_lines SET reserved_qty_milli = 0 WHERE business_id = ? AND quotation_id = ?')
          .bind(businessId, quote.id)
      );

      const result = {
        ok: true,
        quotation_id: quote.id,
        released_count: (resRows.results || []).length,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_quotations', quote.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 14. Convert Quotation -> Project Invoice (releases reservations, checks contractor credit, deducts stock, posts journals)
    router.post('/api/v2/hardware/quotations/:id/convert-to-invoice', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const quote = await env.DB.prepare('SELECT * FROM hw_quotations WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<HardwareQuotationRecord>();
      if (!quote) throw new GuardError(404, 'QUOTATION_NOT_FOUND', 'Quotation not found.');
      const branchId = resolveHardwareResourceBranch(ctx, body.branch_id, quote.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'quotation-convert-invoice');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_project_invoices', branchId, 'quotation-convert-invoice');
      if (replay) return jsonResponse(replay);
      const [linesRes, resRows] = await Promise.all([
        env.DB.prepare('SELECT * FROM hw_quotation_lines WHERE business_id = ? AND quotation_id = ? ORDER BY line_no ASC LIMIT 100')
          .bind(businessId, quote.id)
          .all<HardwareQuotationLineRecord>(),
        env.DB.prepare(
          "SELECT * FROM hw_stock_reservations WHERE business_id = ? AND branch_id = ? AND quotation_id = ? AND status = 'ACTIVE' LIMIT 100"
        )
          .bind(businessId, branchId, quote.id)
          .all<HardwareStockReservationRecord>(),
      ]);
      if (quote.status === 'CONVERTED') {
        return jsonResponse({
          ok: true,
          already_converted: true,
          invoice_id: quote.converted_invoice_id,
        });
      }
      if (quote.status === 'CANCELLED') {
        throw new GuardError(400, 'INVALID_QUOTE', 'Cancelled quotation cannot be converted.');
      }

      const payMethod =
        body.payment_method === 'cash' ||
        body.payment_method === 'mpesa' ||
        body.payment_method === 'bank'
          ? body.payment_method
          : 'credit';

      let contractor: HardwareContractorRecord | null = null;
      if (quote.contractor_id) {
        contractor = await env.DB
          .prepare('SELECT * FROM hw_contractors WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, quote.contractor_id)
          .first<HardwareContractorRecord>();
        if (!contractor) throw new GuardError(404, 'CONTRACTOR_NOT_FOUND', 'Contractor not found in this branch.');
      }

      if (payMethod === 'credit' && contractor) {
        const creditChk = checkContractorCredit(contractor, quote.total_minor);
        if (!creditChk.allowed) {
          throw new GuardError(400, 'CONTRACTOR_CREDIT_LIMIT_EXCEEDED', creditChk.reason || 'Credit limit exceeded.');
        }
      }

      const invoiceDate = cleanIsoDate(body.invoice_date, todayIsoDate());
      const dueDate = addDaysIso(invoiceDate, contractor?.payment_terms_days ?? 30);
      const invoiceId = nextId('hwinv');
      const invoiceNo = genDocNo('INV');
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const legalEntityId = resolveLegalEntityId(ctx, quote.branch_id);

      await ensureHardwareCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];

      // Release reservations & optionally issue physical stock
      for (const r of resRows.results || []) {
        const qty = r.qty_reserved_milli / 1000;
        stmts.push(
          env.DB
            .prepare(
              `UPDATE vendor_stock_levels
               SET reserved_qty = MAX(0, COALESCE(reserved_qty, 0) - ?), rev = rev + 1, updated_at = ?
               WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ?`
            )
            .bind(qty, nowIso, businessId, r.sku_id, r.branch_id, r.warehouse_id),
          env.DB
            .prepare(
              `UPDATE hw_stock_reservations
               SET status = 'CONSUMED', released_at = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(nowIso, nowIso, businessId, branchId, r.id)
        );
      }

      let totalMaterialCostMinor = 0;
      const issueStock = body.issue_stock !== false;
      const invoiceLines = linesRes.results || [];
      const stockSkuIds = issueStock
        ? [...new Set(invoiceLines
          .map((line) => line.sku_id)
          .filter((skuId): skuId is string => Boolean(skuId)))]
        : [];
      const stockBySku = issueStock
        ? await loadHardwareStockRows(env.DB, businessId, quote.branch_id, quote.warehouse_id, stockSkuIds)
        : new Map<string, { qty: number; reserved_qty: number }>();
      const issueCandidates = invoiceLines.filter((line) => {
        if (!issueStock || !line.sku_id) return false;
        const stockRow = stockBySku.get(line.sku_id);
        return Boolean(stockRow && Number(stockRow.qty || 0) >= line.qty_milli / 1000);
      });
      const issueResultsById = new Map<string, {
        total_cost_minor: number | null;
        unit_cost_minor: number | null;
        error?: unknown;
      }>();
      if (issueCandidates.length > 0) {
        try {
          const batchIssues = await issueSkuStockForOperationsBatch(env.DB, {
            businessId,
            branchId: quote.branch_id,
            warehouseId: quote.warehouse_id,
            issueDate: invoiceDate,
            actorUid: actor,
            nowIso,
            issues: issueCandidates.map((line) => ({
              skuId: line.sku_id!,
              qty: line.qty_milli / 1000,
              issueId: `${invoiceId}_${line.id}`,
            })),
          });
          stmts.push(...batchIssues.persist_statements);
          for (const result of batchIssues.results) issueResultsById.set(result.issueId, result);
        } catch {
          // Fall back to the quote line unit cost if the valuation batch cannot be loaded.
        }
      }

      for (const l of invoiceLines) {
        let lineCostMinor = Math.round((l.qty_milli * l.unit_cost_minor) / 1000);
        if (issueStock && l.sku_id) {
          const issued = issueResultsById.get(`${invoiceId}_${l.id}`);
          if (issued && !issued.error && Number(issued.total_cost_minor || 0) > 0) {
            lineCostMinor = Number(issued.total_cost_minor);
          }
        }
        totalMaterialCostMinor += lineCostMinor;
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO hw_project_invoice_lines (
                id, business_id, invoice_id, line_no, sku_id, item_name, unit,
                qty_milli, unit_price_minor, unit_cost_minor, line_subtotal_minor,
                line_tax_minor, line_total_minor, line_cost_minor, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('hwinvl'),
              businessId,
              invoiceId,
              l.line_no,
              l.sku_id ?? null,
              l.item_name,
              l.unit,
              l.qty_milli,
              l.unit_price_minor,
              l.unit_cost_minor,
              l.line_subtotal_minor,
              l.line_tax_minor,
              l.line_total_minor,
              lineCostMinor,
              nowIso
            )
        );
      }

      let revJournalId: string | null = null;
      let cogsJournalId: string | null = null;

      try {
        if (quote.total_minor > 0) {
          const revInput = buildProjectInvoiceJournalInput({
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: quote.branch_id,
            invoice_id: invoiceId,
            invoice_no: invoiceNo,
            entry_date: invoiceDate,
            payment_method: payMethod,
            subtotal_minor: quote.subtotal_minor,
            tax_minor: quote.tax_minor,
            retention_minor: 0,
            actor_uid: actor,
          });
          const revRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            revInput,
            `hwinv_rev:${idempotencyKey}`
          );
          revJournalId = revRes.journal_id;
          stmts.push(...revRes.statements);
        }

        if (totalMaterialCostMinor > 0) {
          const cogsInput = buildProjectCogsRecognitionJournalInput({
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: quote.branch_id,
            invoice_id: invoiceId,
            invoice_no: invoiceNo,
            entry_date: invoiceDate,
            cost_minor: totalMaterialCostMinor,
            credit_wip: false,
            actor_uid: actor,
          });
          if (cogsInput) {
            const cogsRes = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              cogsInput,
              `hwinv_cogs:${idempotencyKey}`
            );
            cogsJournalId = cogsRes.journal_id;
            stmts.push(...cogsRes.statements);
          }
        }
      } catch (err) {
        rethrowDomainError(err);
      }

      const paidMinor = payMethod === 'credit' ? 0 : quote.total_minor;
      const balMinor = payMethod === 'credit' ? quote.total_minor : 0;
      const invStatus = balMinor === 0 ? 'PAID' : 'OPEN';

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO hw_project_invoices (
              id, business_id, legal_entity_id, branch_id, invoice_no, invoice_date, due_date,
              billing_kind, project_id, project_name, contractor_id, contractor_name,
              quotation_id, boq_id, project_tags_json, payment_method, progress_pct_bps,
              retention_bps, retention_minor, tax_code, tax_rate_bps, subtotal_minor,
              tax_minor, total_minor, net_receivable_minor, paid_minor, balance_minor,
              material_cost_minor, status, journal_id, cogs_journal_id, notes,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'QUOTATION_CONVERSION', ?, ?, ?, ?, ?, ?, ?, ?, 10000, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            invoiceId,
            businessId,
            legalEntityId,
            quote.branch_id,
            invoiceNo,
            invoiceDate,
            dueDate,
            quote.project_id ?? null,
            quote.project_name ?? null,
            quote.contractor_id ?? null,
            quote.contractor_name ?? null,
            quote.id,
            quote.boq_id ?? null,
            quote.project_tags_json,
            payMethod,
            quote.tax_code,
            quote.tax_rate_bps,
            quote.subtotal_minor,
            quote.tax_minor,
            quote.total_minor,
            quote.total_minor,
            paidMinor,
            balMinor,
            totalMaterialCostMinor,
            invStatus,
            revJournalId,
            cogsJournalId,
            `Converted from quotation ${quote.quote_no}`,
            idempotencyKey,
            actor,
            nowIso,
            nowIso
          ),
        env.DB
          .prepare(
            `UPDATE hw_quotations
             SET status = 'CONVERTED', converted_invoice_id = ?, stock_reserved = 0, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(invoiceId, nowIso, businessId, branchId, quote.id)
      );

      if (payMethod === 'credit' && contractor) {
        stmts.push(
          env.DB
            .prepare(
              'UPDATE hw_contractors SET credit_used_minor = credit_used_minor + ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?'
            )
            .bind(quote.total_minor, nowIso, businessId, branchId, contractor.id)
        );
      }

      const result = {
        ok: true,
        invoice_id: invoiceId,
        invoice_no: invoiceNo,
        total_minor: quote.total_minor,
        material_cost_minor: totalMaterialCostMinor,
        journal_id: revJournalId,
        cogs_journal_id: cogsJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_project_invoices', invoiceId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 15. Schedule Site Delivery
    router.post('/api/v2/hardware/deliveries', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const projectId = cleanText(body.project_id, 64);
      if (projectId) await assertHardwareProjectBranch(env.DB, businessId, projectId, branchId, false);
      const contractorId = cleanText(body.contractor_id, 64);
      if (contractorId) await assertHardwareResourceBranch(env.DB, businessId, 'hw_contractors', contractorId, branchId);
      const quotationId = cleanText(body.quotation_id, 64);
      const quotation = quotationId
        ? await env.DB.prepare('SELECT project_id, contractor_id FROM hw_quotations WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, quotationId).first<{ project_id: string; contractor_id: string | null }>()
        : null;
      if (quotationId && !quotation) throw new GuardError(404, 'QUOTATION_NOT_FOUND', 'Quotation not found in this branch.');
      if (quotation?.project_id) await assertHardwareProjectBranch(env.DB, businessId, quotation.project_id, branchId, false);
      if (quotation?.contractor_id) await assertHardwareResourceBranch(env.DB, businessId, 'hw_contractors', quotation.contractor_id, branchId);
      if (quotation && projectId && quotation.project_id && quotation.project_id !== projectId) {
        throw new GuardError(404, 'QUOTATION_NOT_FOUND', 'Quotation does not belong to this project.');
      }
      if (quotation && contractorId && quotation.contractor_id && quotation.contractor_id !== contractorId) {
        throw new GuardError(404, 'QUOTATION_NOT_FOUND', 'Quotation does not belong to this contractor.');
      }
      const invoiceId = cleanText(body.invoice_id, 64);
      const invoice = invoiceId
        ? await env.DB.prepare('SELECT project_id, contractor_id, quotation_id FROM hw_project_invoices WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, invoiceId).first<{ project_id: string | null; contractor_id: string | null; quotation_id: string | null }>()
        : null;
      if (invoiceId && !invoice) throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Invoice not found in this branch.');
      if (invoice?.project_id) await assertHardwareProjectBranch(env.DB, businessId, invoice.project_id, branchId, false);
      if (invoice?.contractor_id) await assertHardwareResourceBranch(env.DB, businessId, 'hw_contractors', invoice.contractor_id, branchId);
      if (invoice?.quotation_id) await assertHardwareResourceBranch(env.DB, businessId, 'hw_quotations', invoice.quotation_id, branchId);
      if (invoice && projectId && invoice.project_id && invoice.project_id !== projectId) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Invoice does not belong to this project.');
      }
      if (invoice && contractorId && invoice.contractor_id && invoice.contractor_id !== contractorId) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Invoice does not belong to this contractor.');
      }
      if (quotation && invoice && quotation.project_id && invoice.project_id && quotation.project_id !== invoice.project_id) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Quotation and invoice do not belong to the same project.');
      }
      if (quotation && invoice && quotation.contractor_id && invoice.contractor_id && quotation.contractor_id !== invoice.contractor_id) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Quotation and invoice do not belong to the same contractor.');
      }
      if (quotationId && invoice && invoice.quotation_id && invoice.quotation_id !== quotationId) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Invoice was not generated from the selected quotation.');
      }
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'delivery-create');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_deliveries', branchId, 'delivery-create');
      if (replay) return jsonResponse(replay);

      const siteAddress = cleanText(body.site_address, 180);
      if (!siteAddress) {
        throw new GuardError(400, 'MISSING_ADDRESS', 'site_address is required to schedule delivery.');
      }

      const deliveryId = nextId('hwdel');
      const deliveryNo = genDocNo('DEL');
      const nowIso = new Date().toISOString();
      const timeWindow =
        body.time_window === 'AFTERNOON' ||
        body.time_window === 'FULL_DAY' ||
        body.time_window === 'EXPRESS'
          ? body.time_window
          : 'MORNING';

      const result = {
        ok: true,
        id: deliveryId,
        delivery_no: deliveryNo,
        status: 'SCHEDULED',
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hw_deliveries (
              id, business_id, branch_id, delivery_no, project_id, project_name,
              contractor_id, contractor_name, quotation_id, invoice_id, scheduled_date,
              time_window, site_address, site_contact_name, site_contact_phone,
              vehicle_reg, driver_name, driver_phone, delivery_fee_minor,
              delivery_cost_minor, items_json, status, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?, ?, ?)`
          )
          .bind(
            deliveryId,
            businessId,
            branchId,
            deliveryNo,
            projectId,
            cleanText(body.project_name, 140),
            contractorId,
            cleanText(body.contractor_name, 120),
            quotationId,
            invoiceId,
            cleanIsoDate(body.scheduled_date, todayIsoDate()),
            timeWindow,
            siteAddress,
            cleanText(body.site_contact_name, 100),
            cleanText(body.site_contact_phone, 40),
            cleanText(body.vehicle_reg, 32),
            cleanText(body.driver_name, 100),
            cleanText(body.driver_phone, 40),
            Math.max(0, cleanInt(body.delivery_fee_minor, 0)),
            Math.max(0, cleanInt(body.delivery_cost_minor, 0)),
            JSON.stringify(Array.isArray(body.items) ? body.items.slice(0, 40) : []),
            cleanText(body.notes, 240),
            idempotencyKey,
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_deliveries', deliveryId, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 16. Update Delivery Dispatch / POD Status
    router.post('/api/v2/hardware/deliveries/:id/status', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const existing = await env.DB
        .prepare('SELECT * FROM hw_deliveries WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<HardwareDeliveryRecord>();
      if (!existing) throw new GuardError(404, 'DELIVERY_NOT_FOUND', 'Delivery schedule not found.');
      const branchId = resolveHardwareResourceBranch(ctx, body.branch_id, existing.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'delivery-status');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_deliveries', branchId, 'delivery-status');
      if (replay) return jsonResponse(replay);

      const nextStatus = String(body.status || '').trim().toUpperCase();
      if (!['LOADING', 'IN_TRANSIT', 'DELIVERED', 'PARTIAL', 'CANCELLED'].includes(nextStatus)) {
        throw new GuardError(400, 'INVALID_STATUS', 'Unsupported delivery status.');
      }

      const nowIso = new Date().toISOString();
      const dispatchedAt =
        nextStatus === 'IN_TRANSIT' && !existing.dispatched_at ? nowIso : existing.dispatched_at ?? null;
      const deliveredAt =
        nextStatus === 'DELIVERED' || nextStatus === 'PARTIAL' ? nowIso : existing.delivered_at ?? null;

      const result = { ok: true, id: existing.id, status: nextStatus };
      await runBatches(env.DB, [
        env.DB
          .prepare(
            `UPDATE hw_deliveries
             SET status = ?,
                 vehicle_reg = COALESCE(?, vehicle_reg),
                 driver_name = COALESCE(?, driver_name),
                 dispatched_at = ?,
                 delivered_at = ?,
                 signed_by = COALESCE(?, signed_by),
                 updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(
            nextStatus,
            cleanText(body.vehicle_reg, 32),
            cleanText(body.driver_name, 100),
            dispatchedAt,
            deliveredAt,
            cleanText(body.signed_by, 100),
            nowIso,
            businessId,
            branchId,
            existing.id
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_deliveries', existing.id, result, nowIso),
      ]);
      return jsonResponse(result);
    });

    // 17. Record Supplier Price Quote & Compare Normalized Base Cost
    router.post('/api/v2/hardware/supplier-quotes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const skuId = cleanText(body.sku_id, 64);
      if (skuId) await assertHardwareSkuBranchIfExists(env.DB, businessId, skuId, branchId);
      const supplierId = cleanText(body.supplier_id, 64);
      if (supplierId) await assertHardwareResourceBranch(env.DB, businessId, 'ap_suppliers', supplierId, branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'supplier-quote-create');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_supplier_quotes', branchId, 'supplier-quote-create');
      if (replay) return jsonResponse(replay);

      const itemName = cleanText(body.item_name, 140);
      const supplierName = cleanText(body.supplier_name, 120);
      if (!itemName || !supplierName) {
        throw new GuardError(400, 'MISSING_FIELDS', 'item_name and supplier_name are required.');
      }

      const quotedPriceMinor = Math.max(0, cleanInt(body.quoted_price_minor, 0));
      const convToBaseMilli = Math.max(1, cleanInt(body.conversion_to_base_milli, 1000));
      const normalizedMinor = normalizeSupplierQuotePriceMinor({
        quotedPriceMinor,
        conversionToBaseMilli: convToBaseMilli,
      });

      const id = nextId('hwsq');
      const nowIso = new Date().toISOString();
      const dimType = VALID_DIMENSIONS.has(
        String(body.dimension_type || 'UNIT').toUpperCase() as HardwareDimensionType
      )
        ? (String(body.dimension_type).toUpperCase() as HardwareDimensionType)
        : 'UNIT';

      const result = {
        ok: true,
        id,
        normalized_base_price_minor: normalizedMinor,
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hw_supplier_quotes (
              id, business_id, branch_id, sku_id, item_name, dimension_type, base_unit,
              supplier_id, supplier_name, supplier_phone, quoted_unit, quoted_price_minor,
              conversion_to_base_milli, normalized_base_price_minor, min_order_qty_milli,
              lead_time_days, delivery_included, valid_from, valid_until, is_preferred,
              notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            businessId,
            branchId,
            skuId,
            itemName,
            dimType,
            cleanText(body.base_unit, 24) || 'piece',
            supplierId,
            supplierName,
            cleanText(body.supplier_phone, 40),
            cleanText(body.quoted_unit, 24) || 'piece',
            quotedPriceMinor,
            convToBaseMilli,
            normalizedMinor,
            Math.max(1, cleanInt(body.min_order_qty_milli, 1000)),
            Math.max(0, cleanInt(body.lead_time_days, 1)),
            body.delivery_included === 1 || body.delivery_included === true ? 1 : 0,
            cleanIsoDate(body.valid_from, todayIsoDate()),
            cleanText(body.valid_until, 16),
            body.is_preferred === 1 || body.is_preferred === true ? 1 : 0,
            cleanText(body.notes, 240),
            idempotencyKey,
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_supplier_quotes', id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 18. Issue Materials to Project (updates BOQ actuals, deducts stock, posts WIP journal)
    router.post('/api/v2/hardware/projects/:id/issue-materials', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const projectId = params.id;
      await assertHardwareProjectBranch(env.DB, businessId, projectId, branchId, true);
      let boqId = cleanText(body.boq_id, 64);
      if (boqId) {
        await assertHardwareResourceBranch(env.DB, businessId, 'hw_boqs', boqId, branchId);
        const boq = await env.DB.prepare('SELECT project_id FROM hw_boqs WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, boqId).first<{ project_id: string }>();
        if (boq && boq.project_id !== projectId) throw new GuardError(404, 'BOQ_NOT_FOUND', 'BOQ does not belong to this project.');
      }
      const boqLineId = cleanText(body.boq_line_id, 64);
      if (boqLineId) {
        const line = await env.DB.prepare(
          'SELECT l.boq_id, b.branch_id, b.project_id FROM hw_boq_lines l INNER JOIN hw_boqs b ON b.business_id = l.business_id AND b.id = l.boq_id WHERE l.business_id = ? AND l.id = ? LIMIT 1'
        ).bind(businessId, boqLineId).first<{ boq_id: string; branch_id: string; project_id: string }>();
        if (!line || line.branch_id !== branchId || line.project_id !== projectId || (boqId && line.boq_id !== boqId)) {
          throw new GuardError(404, 'BOQ_LINE_NOT_FOUND', 'BOQ line not found in this branch/project.');
        }
        if (!boqId) boqId = line.boq_id;
      }
      const deliveryId = cleanText(body.delivery_id, 64);
      if (deliveryId) {
        const delivery = await env.DB.prepare('SELECT project_id FROM hw_deliveries WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, deliveryId).first<{ project_id: string | null }>();
        if (!delivery || (delivery.project_id && delivery.project_id !== projectId)) {
          throw new GuardError(404, 'DELIVERY_NOT_FOUND', 'Delivery not found for this project and branch.');
        }
      }
      const skuId = cleanText(body.sku_id, 64);
      if (skuId) await assertHardwareSkuBranchIfExists(env.DB, businessId, skuId, branchId);
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'project-material-issue');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_project_material_issues', branchId, 'project-material-issue');
      if (replay) return jsonResponse(replay);
      const itemName = cleanText(body.item_name, 140);
      if (!itemName) throw new GuardError(400, 'MISSING_ITEM_NAME', 'item_name is required.');

      const qtyMilli = Math.max(1, cleanInt(body.qty_milli ?? Number(body.qty || 1) * 1000, 1000));
      let unitCostMinor = Math.max(0, cleanInt(body.unit_cost_minor, 0));
      let totalCostMinor = Math.round((qtyMilli * unitCostMinor) / 1000);
      const warehouseId = cleanText(body.warehouse_id, 40) || 'main';
      const issueDate = cleanIsoDate(body.issue_date, todayIsoDate());
      const issueId = nextId('hwiss');
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);

      await ensureHardwareCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];

      if (skuId) {
        const stockRow = await env.DB
          .prepare(
            'SELECT qty FROM vendor_stock_levels WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? LIMIT 1'
          )
          .bind(businessId, skuId, branchId, warehouseId)
          .first<{ qty: number }>()
          .catch(() => null);
        if (stockRow && Number(stockRow.qty || 0) >= qtyMilli / 1000) {
          try {
            const issued = await issueSkuStockForOperation(env.DB, {
              businessId,
              branchId,
              warehouseId,
              skuId,
              qty: qtyMilli / 1000,
              issueDate,
              issueId,
              actorUid: actor,
              nowIso,
            });
            stmts.push(...issued.persist_statements);
            if (issued.total_cost_minor > 0) {
              totalCostMinor = issued.total_cost_minor;
              unitCostMinor = issued.unit_cost_minor;
            }
          } catch {
            // Fall back to supplied unitCostMinor
          }
        }
      }

      if (totalCostMinor <= 0) {
        throw new GuardError(400, 'ZERO_COST', 'Material issue total_cost_minor must be > 0.');
      }

      let journalId: string | null = null;
      try {
        const jInput = buildProjectMaterialIssueJournalInput({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          branch_id: branchId,
          issue_id: issueId,
          project_id: projectId,
          item_name: itemName,
          entry_date: issueDate,
          cost_minor: totalCostMinor,
          actor_uid: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `hwiss:${idempotencyKey}`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO hw_project_material_issues (
              id, business_id, branch_id, warehouse_id, project_id, boq_id, boq_line_id,
              sku_id, item_name, unit, qty_milli, unit_cost_minor, total_cost_minor,
              issue_date, delivery_id, journal_id, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            issueId,
            businessId,
            branchId,
            warehouseId,
            projectId,
            boqId,
            boqLineId,
            skuId,
            itemName,
            cleanText(body.unit, 24) || 'piece',
            qtyMilli,
            unitCostMinor,
            totalCostMinor,
            issueDate,
            deliveryId,
            journalId,
            cleanText(body.notes, 240),
            idempotencyKey,
            actor,
            nowIso
          )
      );

      if (boqLineId) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE hw_boq_lines
               SET issued_qty_milli = issued_qty_milli + ?, actual_cost_minor = actual_cost_minor + ?
               WHERE business_id = ? AND id = ?
                 AND boq_id IN (SELECT id FROM hw_boqs WHERE business_id = ? AND branch_id = ?)`
            )
            .bind(qtyMilli, totalCostMinor, businessId, boqLineId, businessId, branchId)
        );
      }
      if (boqId) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE hw_boqs
               SET actual_material_cost_minor = actual_material_cost_minor + ?,
                   status = CASE WHEN status IN ('DRAFT','APPROVED','QUOTED') THEN 'IN_PROGRESS' ELSE status END,
                   updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(totalCostMinor, nowIso, businessId, branchId, boqId)
        );
      }

      const result = {
        ok: true,
        issue_id: issueId,
        project_id: projectId,
        total_cost_minor: totalCostMinor,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_project_material_issues', issueId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 19. Project Progress Billing Claim -> Generates Progress Invoice & Balanced Journal
    router.post('/api/v2/hardware/progress-claims', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const projectId = cleanText(body.project_id, 64);
      if (projectId) await assertHardwareProjectBranch(env.DB, businessId, projectId, branchId, true);
      const contractorId = cleanText(body.contractor_id, 64);
      if (contractorId) await assertHardwareResourceBranch(env.DB, businessId, 'hw_contractors', contractorId, branchId);
      const boqId = cleanText(body.boq_id, 64);
      if (boqId) {
        await assertHardwareResourceBranch(env.DB, businessId, 'hw_boqs', boqId, branchId);
        const boq = await env.DB.prepare('SELECT project_id FROM hw_boqs WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, boqId).first<{ project_id: string }>();
        if (boq && boq.project_id !== projectId) {
          throw new GuardError(404, 'BOQ_NOT_FOUND', 'BOQ does not belong to this project.');
        }
      }
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'progress-claim-create');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_progress_claims', branchId, 'progress-claim-create');
      if (replay) return jsonResponse(replay);

      const projectName = cleanText(body.project_name, 140);
      const milestoneTitle = cleanText(body.milestone_title, 140);
      if (!projectId || !projectName || !milestoneTitle) {
        throw new GuardError(400, 'MISSING_FIELDS', 'project_id, project_name, and milestone_title are required.');
      }

      const claimDate = cleanIsoDate(body.claim_date, todayIsoDate());
      const contractValMinor = Math.max(1, cleanInt(body.contract_value_minor, 0));
      const cumulativeBps = Math.max(1, Math.min(10000, cleanInt(body.cumulative_pct_bps, 0)));
      const taxCode = (cleanText(body.tax_code, 24) || 'STD').toUpperCase();
      const actor = effectiveActorUid(ctx);

      await Promise.all([
        ensureHardwareCoaAccounts(env.DB, businessId),
        ensureHardwareDefaultsSeeded(env.DB, businessId, actor),
      ]);

      const [prevClaimsRes, taxRulesRes, policyRulesRes, contractor] = await Promise.all([
        env.DB.prepare(
          'SELECT cumulative_pct_bps, current_claim_minor FROM hw_progress_claims WHERE business_id = ? AND branch_id = ? AND project_id = ? ORDER BY cumulative_pct_bps DESC LIMIT 50'
        )
          .bind(businessId, branchId, projectId)
          .all<{ cumulative_pct_bps: number; current_claim_minor: number }>(),
        env.DB.prepare("SELECT * FROM hw_tax_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') AND active = 1 LIMIT 30")
          .bind(businessId, branchId)
          .all<HardwareTaxRuleRecord>(),
        env.DB.prepare("SELECT * FROM hw_policy_rules WHERE business_id = ? AND branch_id IN (?, '*', 'main') AND active = 1 LIMIT 50")
          .bind(businessId, branchId)
          .all<HardwarePolicyRuleRecord>(),
        contractorId
          ? env.DB
              .prepare('SELECT * FROM hw_contractors WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
              .bind(businessId, branchId, contractorId)
              .first<HardwareContractorRecord>()
          : Promise.resolve(null),
      ]);

      const prevClaims = prevClaimsRes.results || [];
      const prevCumBps = prevClaims.reduce((max, c) => Math.max(max, c.cumulative_pct_bps), 0);
      const prevBilledMinor = prevClaims.reduce((s, c) => s + Math.max(0, c.current_claim_minor), 0);

      const taxRule = resolveEffectiveHwTaxRule(taxRulesRes.results || [], {
        business_id: businessId,
        branch_id: branchId,
        tax_code: taxCode,
        as_of_date: claimDate,
      });
      const retRule = resolveEffectiveHwPolicyRule(policyRulesRes.results || [], {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'DEFAULT_RETENTION_BPS',
        as_of_date: claimDate,
      });

      const retentionBps =
        body.retention_bps !== undefined && body.retention_bps !== null
          ? Math.max(0, Math.min(3000, cleanInt(body.retention_bps, 0)))
          : (retRule?.value_int ?? 0);

      let calc;
      try {
        calc = computeProgressClaimAmounts({
          contractValueMinor: contractValMinor,
          previousCumulativeBps: prevCumBps,
          previousBilledMinor: prevBilledMinor,
          cumulativePctBps: cumulativeBps,
          retentionBps,
          taxRateBps: taxRule?.rate_bps ?? 0,
        });
      } catch (err) {
        throw new GuardError(400, 'INVALID_PROGRESS_CLAIM', err instanceof Error ? err.message : 'Invalid progress claim');
      }

      const payMethod =
        body.payment_method === 'cash' ||
        body.payment_method === 'mpesa' ||
        body.payment_method === 'bank'
          ? body.payment_method
          : 'credit';

      if (payMethod === 'credit' && contractor) {
        const creditChk = checkContractorCredit(contractor, calc.netPayableMinor);
        if (!creditChk.allowed) {
          throw new GuardError(400, 'CONTRACTOR_CREDIT_LIMIT_EXCEEDED', creditChk.reason || 'Credit limit exceeded.');
        }
      }

      const claimId = nextId('hwclm');
      const claimNo = genDocNo('CLM');
      const invoiceId = nextId('hwinv');
      const invoiceNo = genDocNo('PINV');
      const dueDate = addDaysIso(claimDate, contractor?.payment_terms_days ?? 30);
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      try {
        const jInput = buildProjectInvoiceJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          invoice_id: invoiceId,
          invoice_no: invoiceNo,
          entry_date: claimDate,
          payment_method: payMethod,
          subtotal_minor: calc.currentClaimMinor,
          tax_minor: calc.taxMinor,
          retention_minor: calc.retentionMinor,
          output_vat_account_code: taxRule?.output_account_code || '2100',
          revenue_account_code: '4020',
          actor_uid: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `hwclm:${idempotencyKey}`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      const totalGross = calc.currentClaimMinor + calc.taxMinor;
      const paidMinor = payMethod === 'credit' ? 0 : calc.netPayableMinor;
      const balMinor = payMethod === 'credit' ? calc.netPayableMinor : 0;

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO hw_project_invoices (
              id, business_id, legal_entity_id, branch_id, invoice_no, invoice_date, due_date,
              billing_kind, project_id, project_name, contractor_id, contractor_name,
              boq_id, project_tags_json, payment_method, progress_pct_bps,
              retention_bps, retention_minor, tax_code, tax_rate_bps, subtotal_minor,
              tax_minor, total_minor, net_receivable_minor, paid_minor, balance_minor,
              material_cost_minor, status, journal_id, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PROGRESS_CLAIM', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            invoiceId,
            businessId,
            legalEntityId,
            branchId,
            invoiceNo,
            claimDate,
            dueDate,
            projectId,
            projectName,
            contractorId,
            cleanText(body.contractor_name, 120) || contractor?.company_name || null,
            boqId,
            cleanTagsJson(body.project_tags),
            payMethod,
            cumulativeBps,
            retentionBps,
            calc.retentionMinor,
            taxCode,
            taxRule?.rate_bps ?? 0,
            calc.currentClaimMinor,
            calc.taxMinor,
            totalGross,
            calc.netPayableMinor,
            paidMinor,
            balMinor,
            balMinor === 0 ? 'PAID' : 'OPEN',
            journalId,
            `Progress Claim ${claimNo}: ${milestoneTitle}`,
            `${idempotencyKey}:inv`,
            actor,
            nowIso,
            nowIso
          ),
        env.DB
          .prepare(
            `INSERT INTO hw_progress_claims (
              id, business_id, branch_id, claim_no, project_id, project_name,
              contractor_id, contractor_name, boq_id, milestone_title, claim_date,
              contract_value_minor, previous_cumulative_bps, cumulative_pct_bps,
              gross_cumulative_minor, previous_billed_minor, current_claim_minor,
              retention_bps, retention_minor, tax_code, tax_rate_bps, tax_minor,
              net_payable_minor, invoice_id, journal_id, status, notes,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            claimId,
            businessId,
            branchId,
            claimNo,
            projectId,
            projectName,
            contractorId,
            cleanText(body.contractor_name, 120) || contractor?.company_name || null,
            boqId,
            milestoneTitle,
            claimDate,
            contractValMinor,
            prevCumBps,
            cumulativeBps,
            calc.grossCumulativeMinor,
            prevBilledMinor,
            calc.currentClaimMinor,
            retentionBps,
            calc.retentionMinor,
            taxCode,
            taxRule?.rate_bps ?? 0,
            calc.taxMinor,
            calc.netPayableMinor,
            invoiceId,
            journalId,
            balMinor === 0 ? 'PAID' : 'INVOICED',
            cleanText(body.notes, 240),
            idempotencyKey,
            actor,
            nowIso
          )
      );

      if (payMethod === 'credit' && contractor) {
        stmts.push(
          env.DB
            .prepare(
              'UPDATE hw_contractors SET credit_used_minor = credit_used_minor + ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?'
            )
            .bind(calc.netPayableMinor, nowIso, businessId, branchId, contractor.id)
        );
      }

      const result = {
        ok: true,
        claim_id: claimId,
        claim_no: claimNo,
        invoice_id: invoiceId,
        invoice_no: invoiceNo,
        current_claim_minor: calc.currentClaimMinor,
        retention_minor: calc.retentionMinor,
        tax_minor: calc.taxMinor,
        net_payable_minor: calc.netPayableMinor,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_progress_claims', claimId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 20. Record Payment Against a Project Invoice
    router.post('/api/v2/hardware/invoices/:id/record-payment', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const inv = await env.DB
        .prepare('SELECT * FROM hw_project_invoices WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<HardwareProjectInvoiceRecord>();
      if (!inv) throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Project invoice not found.');
      const branchId = resolveHardwareResourceBranch(ctx, body.branch_id, inv.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      if (inv.contractor_id) {
        await assertHardwareResourceBranch(env.DB, businessId, 'hw_contractors', inv.contractor_id, branchId);
      }
      const requestKey = requireIdempotencyKey(request, body);
      const idempotencyKey = scopedHardwareIdempotencyKey(branchId, requestKey, 'invoice-record-payment');
      const replay = await checkHardwareBranchReplay(env.DB, businessId, requestKey, 'hw_project_invoices', branchId, 'invoice-record-payment');
      if (replay) return jsonResponse(replay);
      if (inv.status === 'PAID' || inv.status === 'VOID') {
        throw new GuardError(400, 'INVALID_INVOICE_STATUS', `Invoice ${inv.invoice_no} is already ${inv.status}.`);
      }

      const amountMinor = Math.min(
        Math.max(0, inv.balance_minor),
        Math.max(0, cleanInt(body.amount_minor, inv.balance_minor))
      );
      if (amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'Payment amount must be greater than zero.');
      }

      const payMethod =
        body.payment_method === 'cash' || body.payment_method === 'bank'
          ? body.payment_method
          : 'mpesa';
      const payDate = cleanIsoDate(body.entry_date, todayIsoDate());
      const paymentId = nextId('hwip');
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      await ensureHardwareCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      try {
        const jInput = buildContractorPaymentJournalInput({
          business_id: businessId,
          legal_entity_id: inv.legal_entity_id,
          branch_id: inv.branch_id,
          payment_id: paymentId,
          contractor_name: inv.contractor_name || inv.project_name || inv.invoice_no,
          entry_date: payDate,
          payment_method: payMethod,
          amount_minor: amountMinor,
          actor_uid: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `hwip:${idempotencyKey}`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        rethrowDomainError(err);
      }

      const nextPaid = inv.paid_minor + amountMinor;
      const nextBal = Math.max(0, inv.balance_minor - amountMinor);
      const nextStatus = nextBal === 0 ? 'PAID' : 'PARTIAL';

      stmts.push(
        env.DB
          .prepare(
            `UPDATE hw_project_invoices
             SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(nextPaid, nextBal, nextStatus, nowIso, businessId, branchId, inv.id)
      );

      if (inv.contractor_id) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE hw_contractors
               SET credit_used_minor = MAX(0, credit_used_minor - ?), updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(amountMinor, nowIso, businessId, branchId, inv.contractor_id)
        );
      }

      const result = {
        ok: true,
        payment_id: paymentId,
        invoice_id: inv.id,
        paid_minor: nextPaid,
        balance_minor: nextBal,
        status: nextStatus,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'hw_project_invoices', inv.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });
  },
};
