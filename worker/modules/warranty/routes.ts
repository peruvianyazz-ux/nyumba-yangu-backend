import type { ProvisionRow } from '../../../src/lib/accountingCloseApi.ts';
import type { AccountingCloseRuleRow } from '../../../src/shared/accountingClose/closeEngine.ts';
import type { PostingJournalInput } from '../../../src/shared/accounting/posting.ts';
import type { JournalEntryRecord } from '../../../src/shared/types.ts';
import {
  buildRefurbGradingJournalEntry,
  buildRepairCostJournalEntry,
  buildRepairRevenueJournalEntry,
  buildSupplierClaimSettlementJournalEntry,
  buildSupplierClaimSubmissionJournalEntry,
  buildWarrantyProvisionPostingPlan,
  buildWarrantyReplacementJournalEntry,
  computeRefurbGradingMetrics,
  computeRepairOrderTotals,
  computeWarrantyExpiryDate,
  computeWarrantyReports,
  evaluateWarrantyStatus,
  resolveEffectiveWarrantyRule,
  validateSerialAndImeis,
  type RepairLineComputationInput,
} from '../../../src/shared/warranty/engine.ts';
import type {
  AccessoryCompatibilityLinkRecord,
  AccessoryCompatibilityType,
  ExtendedSerialUnitRecord,
  RefurbConditionGrade,
  RefurbishedGradingRecord,
  RepairLineType,
  RepairOrderLineRecord,
  RepairOrderRecord,
  RepairOrderStatus,
  SupplierClaimSettlementMethod,
  SupplierWarrantyClaimRecord,
  WarrantyPolicyRuleKey,
  WarrantyPolicyRuleRecord,
  WarrantyRegistrationRecord,
  WarrantyReplacementRecord,
  WarrantyStatus,
} from '../../../src/shared/warranty/types.ts';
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
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  issueSkuStockForOperations,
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

const WARRANTY_RESOURCE_TABLES = new Set([
  'item_serial_units',
  'warranty_registrations',
  'accessory_compatibility_links',
  'repair_orders',
  'refurbished_gradings',
  'warranty_replacements',
  'supplier_warranty_claims',
  'provisions',
  'ap_suppliers',
]);

function warrantyIdempotencyKey(branchId: string, key: string): string {
  return `${branchId}:${key}`;
}

async function loadWarrantyResource(
  db: Env['DB'],
  businessId: string,
  table: string,
  id: string
): Promise<Record<string, unknown>> {
  if (!WARRANTY_RESOURCE_TABLES.has(table)) {
    throw new GuardError(500, 'INVALID_RESOURCE_TABLE', 'Unsupported warranty resource table.');
  }
  const row = await db
    .prepare(`SELECT * FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, id)
    .first<Record<string, unknown>>();
  if (!row) throw new GuardError(404, 'RESOURCE_NOT_FOUND', 'Related warranty resource not found.');
  return row;
}

async function assertWarrantyResourceBranch(
  db: Env['DB'],
  businessId: string,
  table: string,
  id: string,
  branchId: string
): Promise<Record<string, unknown>> {
  const row = await loadWarrantyResource(db, businessId, table, id);
  const resourceBranch = String(row.branch_id || 'main');
  if (resourceBranch !== branchId) {
    throw new GuardError(404, 'RESOURCE_NOT_FOUND', 'Related warranty resource not found in this branch.');
  }
  return row;
}

async function assertWarrantySkusBranchIfExist(
  db: Env['DB'],
  businessId: string,
  skuIds: Array<string | null>,
  branchId: string
): Promise<void> {
  const orderedIds = skuIds.filter((id): id is string => Boolean(id));
  const uniqueIds = [...new Set(orderedIds)];
  const rowsById = new Map<string, { branch_id: string | null }>();
  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const chunk = uniqueIds.slice(offset, offset + 80);
    const result = await db.prepare(
      `SELECT id, branch_id FROM vendor_skus
       WHERE business_id = ? AND id IN (${chunk.map(() => '?').join(', ')})`
    ).bind(businessId, ...chunk).all<{ id: string; branch_id: string | null }>();
    for (const row of result.results || []) rowsById.set(row.id, row);
  }

  // Preserve the prior linked-SKU then line-order validation behavior.
  for (const skuId of orderedIds) {
    const row = rowsById.get(skuId);
    if (row && String(row.branch_id || 'main') !== branchId) {
      throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found in this branch.');
    }
  }
}

async function assertWarrantySkuBranchIfExists(
  db: Env['DB'],
  businessId: string,
  skuId: string | null,
  branchId: string
): Promise<void> {
  return assertWarrantySkusBranchIfExist(db, businessId, [skuId], branchId);
}

async function assertWarrantySupplierBranchIfExists(
  db: Env['DB'],
  businessId: string,
  supplierId: string | null,
  branchId: string
): Promise<void> {
  if (!supplierId) return;
  const row = await db
    .prepare('SELECT branch_id FROM ap_suppliers WHERE business_id = ? AND id = ? LIMIT 1')
    .bind(businessId, supplierId)
    .first<{ branch_id: string | null }>();
  if (row && String(row.branch_id || 'main') !== branchId) {
    throw new GuardError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found in this branch.');
  }
}

const VALID_RULE_KEYS = new Set<WarrantyPolicyRuleKey>([
  'DEFAULT_WARRANTY_MONTHS',
  'EXPECTED_CLAIM_RATE_BPS',
  'AVG_WARRANTY_CLAIM_COST_MINOR',
  'PROVISION_PROBABILITY_BPS',
  'REPAIR_TAX_RATE_BPS',
  'REFURB_GRADE_A_VALUE_BPS',
  'REFURB_GRADE_B_VALUE_BPS',
  'REFURB_GRADE_C_VALUE_BPS',
  'WARRANTY_CLAIM_WINDOW_DAYS',
]);

const VALID_ACCESSORY_TYPES = new Set<AccessoryCompatibilityType>([
  'RECOMMENDED',
  'REQUIRED',
  'SPARE_PART',
  'CABLE_ADAPTER',
  'BATTERY_CHARGER',
  'CASE_PROTECTION',
]);

const VALID_REPAIR_STATUSES = new Set<RepairOrderStatus>([
  'INTAKE',
  'DIAGNOSED',
  'AWAITING_PARTS',
  'IN_REPAIR',
  'QA_READY',
  'COMPLETED',
  'CANCELLED',
]);

const VALID_REPAIR_LINE_TYPES = new Set<RepairLineType>([
  'PART',
  'LABOUR',
  'DIAGNOSTIC',
  'OTHER',
]);

const VALID_REFURB_GRADES = new Set<RefurbConditionGrade>([
  'GRADE_A',
  'GRADE_B',
  'GRADE_C',
  'SALVAGE',
]);

function cleanIsoDate(val: unknown, fallback: string): string {
  const s = cleanText(val, 16) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function cleanInt(val: unknown, fallback = 0): number {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

function genDocNo(prefix: string): string {
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

type ProvisionDbRow = ProvisionRow & {
  legal_entity_id?: string | null;
  branch_id?: string | null;
};

function toPostingInput(entry: JournalEntryRecord): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id || 'main',
    entry_date: entry.entry_date,
    source_type: entry.source_type,
    source_id: entry.source_id || entry.id,
    memo: entry.memo,
    currency: entry.currency || 'KES',
    fx_rate: entry.fx_rate || 1,
    entry_kind: 'STANDARD',
    created_by: entry.created_by,
    created_at: entry.created_at,
    lines: (entry.lines || []).map((ln) => ({
      account_code: ln.account_code,
      debit_minor: Math.round(Number(ln.debit_kes || 0) * 100),
      credit_minor: Math.round(Number(ln.credit_kes || 0) * 100),
      debit_kes: ln.debit_kes,
      credit_kes: ln.credit_kes,
      line_memo: ln.line_memo,
      dimension_tag: ln.dimension_tag,
    })),
  };
}

async function ensureWarrantyCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((c) => c.account_code));
  const required: Array<
    [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE', 'DEBIT' | 'CREDIT', string, string]
  > = [
    ['1100', 'Accounts Receivable (Deni)', 'ASSET', 'DEBIT', '1105', 'receivable'],
    ['1140', 'Supplier Warranty Claims Receivable', 'ASSET', 'DEBIT', '1105', 'warranty_claim_receivable'],
    ['1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['2010', 'Accounts Payable (Suppliers)', 'LIABILITY', 'CREDIT', '2005', 'payable'],
    ['2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', '2095', 'tax_liability'],
    ['2210', 'Accrued Technician Labour & Wages Clearing', 'LIABILITY', 'CREDIT', '2200', 'payroll_liability'],
    ['2450', 'Provisions & Contingencies Liability', 'LIABILITY', 'CREDIT', '2400', 'provisions'],
    ['4010', 'Sales & Merchandise Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['4020', 'Service, Repair & Labour Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['5010', 'Cost of Goods Sold (COGS)', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
    ['5105', 'Refurbished Write-Down, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
    ['5230', 'Warranty, Repair & Operating Expense', 'EXPENSE', 'DEBIT', '5220', 'operating_opex'],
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
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'warranty', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureWarrantyDefaultsSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<void> {
  const existing = await db
    .prepare('SELECT id FROM warranty_policy_rules WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (existing) return;

  const nowIso = new Date().toISOString();
  const seeds: Array<[string, WarrantyPolicyRuleKey, number, string, string]> = [
    ['wpr_months', 'DEFAULT_WARRANTY_MONTHS', 12, 'months', 'Default product warranty duration in months (NEEDS_VERIFICATION).'],
    ['wpr_claim_rate', 'EXPECTED_CLAIM_RATE_BPS', 0, 'bps', 'Expected warranty claim probability in bps (0 = unverified; verify per product mix).'],
    ['wpr_avg_cost', 'AVG_WARRANTY_CLAIM_COST_MINOR', 0, 'minor', 'Expected average cost per warranty claim in minor units (0 = derive from historical completed warranty repairs until verified).'],
    ['wpr_prov_prob', 'PROVISION_PROBABILITY_BPS', 7500, 'bps', 'Default obligation probability bps for Prompt 13 provision recognition (NEEDS_VERIFICATION).'],
    ['wpr_tax', 'REPAIR_TAX_RATE_BPS', 0, 'bps', 'Effective-dated tax rate on billable repairs in bps (0 until verified for VAT regime).'],
    ['wpr_ref_a', 'REFURB_GRADE_A_VALUE_BPS', 8500, 'bps', 'Grade A refurbished valuation ratio vs original cost (NEEDS_VERIFICATION).'],
    ['wpr_ref_b', 'REFURB_GRADE_B_VALUE_BPS', 6500, 'bps', 'Grade B refurbished valuation ratio vs original cost (NEEDS_VERIFICATION).'],
    ['wpr_ref_c', 'REFURB_GRADE_C_VALUE_BPS', 4500, 'bps', 'Grade C refurbished valuation ratio vs original cost (NEEDS_VERIFICATION).'],
    ['wpr_claim_win', 'WARRANTY_CLAIM_WINDOW_DAYS', 365, 'days', 'Supplier RMA claim submission window in days (NEEDS_VERIFICATION).'],
  ];

  await runBatches(
    db,
    seeds.map(([suffix, key, val, unit, notes]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO warranty_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, NULL, ?, '2024-01-01', NULL, 'NEEDS_VERIFICATION', ?, ?, ?, ?)`
        )
        .bind(`${suffix}_${businessId}`, businessId, key, val, unit, notes, actorUid, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function fetchWarrantyRules(
  db: Env['DB'],
  businessId: string,
  branchId: string
): Promise<WarrantyPolicyRuleRecord[]> {
  const branchFilter = branchId === '__consolidated__' ? '' : " AND branch_id IN ('*', ?)";
  const values = branchId === '__consolidated__' ? [businessId] : [businessId, branchId];
  const res = await db
    .prepare(
      `SELECT * FROM warranty_policy_rules
       WHERE business_id = ?${branchFilter}
       ORDER BY effective_from DESC, updated_at DESC
       LIMIT 60`
    )
    .bind(...values)
    .all<WarrantyPolicyRuleRecord>()
    .catch(() => ({ results: [] as WarrantyPolicyRuleRecord[] }));
  return res.results || [];
}

async function fetchCloseRules(
  db: Env['DB'],
  businessId: string
): Promise<AccountingCloseRuleRow[]> {
  const res = await db
    .prepare(
      `SELECT * FROM accounting_close_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 40`
    )
    .bind(businessId)
    .all<AccountingCloseRuleRow>()
    .catch(() => ({ results: [] as AccountingCloseRuleRow[] }));
  return res.results || [];
}

function mapSerialRow(row: Record<string, unknown>): ExtendedSerialUnitRecord {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    warehouse_id: String(row.warehouse_id || 'main'),
    sku_id: String(row.sku_id),
    variant_id: row.variant_id ? String(row.variant_id) : null,
    batch_id: row.batch_id ? String(row.batch_id) : null,
    serial_no: String(row.serial_no),
    imei_1: row.imei_1 ? String(row.imei_1) : null,
    imei_2: row.imei_2 ? String(row.imei_2) : null,
    asset_tag: row.asset_tag ? String(row.asset_tag) : null,
    condition_grade: row.condition_grade ? String(row.condition_grade) : null,
    warranty_months:
      row.warranty_months !== null && row.warranty_months !== undefined
        ? Number(row.warranty_months)
        : null,
    status: String(row.status || 'IN_STOCK') as ExtendedSerialUnitRecord['status'],
    sale_id: row.sale_id ? String(row.sale_id) : null,
    rental_contract_id: row.rental_contract_id ? String(row.rental_contract_id) : null,
    notes: row.notes ? String(row.notes) : null,
    item_name: row.item_name ? String(row.item_name) : null,
    restock_id: row.restock_id ? String(row.restock_id) : null,
    receipt_date: row.receipt_date ? String(row.receipt_date) : null,
    supplier_id: row.supplier_id ? String(row.supplier_id) : null,
    supplier_name: row.supplier_name ? String(row.supplier_name) : null,
    unit_cost_minor: Number(row.unit_cost_minor || 0),
    sale_date: row.sale_date ? String(row.sale_date) : null,
    receipt_no: row.receipt_no ? String(row.receipt_no) : null,
    customer_id: row.customer_id ? String(row.customer_id) : null,
    customer_name: row.customer_name ? String(row.customer_name) : null,
    customer_phone: row.customer_phone ? String(row.customer_phone) : null,
    refurb_grade: row.refurb_grade ? (String(row.refurb_grade) as RefurbConditionGrade) : null,
    refurb_cost_minor: Number(row.refurb_cost_minor || 0),
    resale_price_minor: Number(row.resale_price_minor || 0),
    replacement_for_serial_id: row.replacement_for_serial_id
      ? String(row.replacement_for_serial_id)
      : null,
    created_at: row.created_at ? String(row.created_at) : undefined,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapWarrantyRow(
  row: Record<string, unknown>,
  asOfDate: string
): WarrantyRegistrationRecord {
  const base: WarrantyRegistrationRecord = {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    serial_unit_id: String(row.serial_unit_id),
    serial_no: String(row.serial_no),
    imei_1: row.imei_1 ? String(row.imei_1) : null,
    imei_2: row.imei_2 ? String(row.imei_2) : null,
    sku_id: String(row.sku_id),
    item_name: String(row.item_name),
    sale_id: row.sale_id ? String(row.sale_id) : null,
    receipt_no: row.receipt_no ? String(row.receipt_no) : null,
    customer_id: row.customer_id ? String(row.customer_id) : null,
    customer_name: String(row.customer_name || 'Walk-in Customer'),
    customer_phone: row.customer_phone ? String(row.customer_phone) : null,
    purchase_date: String(row.purchase_date),
    warranty_start_date: String(row.warranty_start_date),
    warranty_months: Number(row.warranty_months || 0),
    warranty_expiry_date: String(row.warranty_expiry_date),
    coverage_terms: row.coverage_terms ? String(row.coverage_terms) : null,
    status: String(row.status || 'ACTIVE') as WarrantyStatus,
    provision_id: row.provision_id ? String(row.provision_id) : null,
    notes: row.notes ? String(row.notes) : null,
    idempotency_key: String(row.idempotency_key || ''),
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
  const evalRes = evaluateWarrantyStatus(base, asOfDate);
  base.effective_status = evalRes.effective_status;
  base.days_remaining = evalRes.days_remaining;
  return base;
}

async function fetchWarrantyDataset(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  asOfDate: string
) {
  const branchFilter = branchId === '__consolidated__' ? '' : ' AND branch_id = ?';
  const bindBranch = branchId === '__consolidated__' ? [businessId] : [businessId, branchId];
  const lineBranchFilter = branchId === '__consolidated__' ? '' : ' AND r.branch_id = ?';
  const [
    rules,
    serialsRes,
    warrantiesRes,
    accessoriesRes,
    repairsRes,
    repairLinesRes,
    refurbRes,
    replacementsRes,
    claimsRes,
    provisionsRes,
  ] = await Promise.all([
    fetchWarrantyRules(db, businessId, branchId),
    db
      .prepare(
        `SELECT * FROM item_serial_units
         WHERE business_id = ?${branchFilter}
         ORDER BY updated_at DESC
         LIMIT 100`
      )
      .bind(...bindBranch)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT * FROM warranty_registrations
         WHERE business_id = ?${branchFilter}
         ORDER BY warranty_expiry_date ASC, updated_at DESC
         LIMIT 100`
      )
      .bind(...bindBranch)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT * FROM accessory_compatibility_links
         WHERE business_id = ? AND active = 1${branchFilter}
         ORDER BY primary_sku_name ASC, accessory_sku_name ASC
         LIMIT 100`
      )
      .bind(...bindBranch)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT * FROM repair_orders
         WHERE business_id = ?${branchFilter}
         ORDER BY opened_date DESC, updated_at DESC
         LIMIT 100`
      )
      .bind(...bindBranch)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT l.* FROM repair_order_lines l
         INNER JOIN repair_orders r ON r.business_id = l.business_id AND r.id = l.repair_order_id
         WHERE l.business_id = ?${lineBranchFilter}
         ORDER BY l.created_at ASC
         LIMIT 250`
      )
      .bind(...bindBranch)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT * FROM refurbished_gradings
         WHERE business_id = ?${branchFilter}
         ORDER BY grading_date DESC, created_at DESC
         LIMIT 100`
      )
      .bind(...bindBranch)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT * FROM warranty_replacements
         WHERE business_id = ?${branchFilter}
         ORDER BY replacement_date DESC, created_at DESC
         LIMIT 100`
      )
      .bind(...bindBranch)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT * FROM supplier_warranty_claims
         WHERE business_id = ?${branchFilter}
         ORDER BY claim_date DESC, updated_at DESC
         LIMIT 100`
      )
      .bind(...bindBranch)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(
        `SELECT * FROM provisions
         WHERE business_id = ?${branchFilter} AND (LOWER(category) LIKE '%warranty%' OR LOWER(title) LIKE '%warranty%')
         ORDER BY updated_at DESC
         LIMIT 50`
      )
      .bind(...bindBranch)
      .all<ProvisionDbRow>()
      .catch(() => ({ results: [] as ProvisionDbRow[] })),
  ]);

  const serialUnits = (serialsRes.results || []).map(mapSerialRow);
  const warranties = (warrantiesRes.results || []).map((r) => mapWarrantyRow(r, asOfDate));
  const accessoryLinks: AccessoryCompatibilityLinkRecord[] = (accessoriesRes.results || []).map((r) => ({
    id: String(r.id),
    business_id: String(r.business_id),
    branch_id: String(r.branch_id || 'main'),
    primary_sku_id: String(r.primary_sku_id),
    primary_sku_name: String(r.primary_sku_name),
    accessory_sku_id: String(r.accessory_sku_id),
    accessory_sku_name: String(r.accessory_sku_name),
    compatibility_type: String(r.compatibility_type || 'RECOMMENDED') as AccessoryCompatibilityType,
    notes: r.notes ? String(r.notes) : null,
    active: Number(r.active ?? 1) === 1,
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
  }));

  const linesByOrder = new Map<string, RepairOrderLineRecord[]>();
  for (const raw of repairLinesRes.results || []) {
    const orderId = String(raw.repair_order_id);
    const list = linesByOrder.get(orderId) || [];
    list.push({
      id: String(raw.id),
      business_id: String(raw.business_id),
      repair_order_id: orderId,
      line_type: String(raw.line_type || 'PART') as RepairLineType,
      sku_id: raw.sku_id ? String(raw.sku_id) : null,
      description: String(raw.description || ''),
      qty: Number(raw.qty || 1),
      unit_cost_minor: Number(raw.unit_cost_minor || 0),
      unit_price_minor: Number(raw.unit_price_minor || 0),
      line_cost_minor: Number(raw.line_cost_minor || 0),
      line_charge_minor: Number(raw.line_charge_minor || 0),
      deduct_stock: Number(raw.deduct_stock || 0) === 1,
      created_at: String(raw.created_at || ''),
    });
    linesByOrder.set(orderId, list);
  }

  const repairOrders: RepairOrderRecord[] = (repairsRes.results || []).map((r) => ({
    id: String(r.id),
    business_id: String(r.business_id),
    branch_id: String(r.branch_id || 'main'),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    ticket_no: String(r.ticket_no),
    serial_unit_id: r.serial_unit_id ? String(r.serial_unit_id) : null,
    serial_no: r.serial_no ? String(r.serial_no) : null,
    imei_1: r.imei_1 ? String(r.imei_1) : null,
    sku_id: r.sku_id ? String(r.sku_id) : null,
    item_name: String(r.item_name || ''),
    customer_id: r.customer_id ? String(r.customer_id) : null,
    customer_name: String(r.customer_name || ''),
    customer_phone: r.customer_phone ? String(r.customer_phone) : null,
    warranty_registration_id: r.warranty_registration_id ? String(r.warranty_registration_id) : null,
    is_warranty_covered: Number(r.is_warranty_covered || 0) === 1,
    provision_id: r.provision_id ? String(r.provision_id) : null,
    fault_description: String(r.fault_description || ''),
    diagnosis_notes: r.diagnosis_notes ? String(r.diagnosis_notes) : null,
    technician_name: r.technician_name ? String(r.technician_name) : null,
    status: String(r.status || 'INTAKE') as RepairOrderStatus,
    opened_date: String(r.opened_date || asOfDate),
    completed_date: r.completed_date ? String(r.completed_date) : null,
    parts_cost_minor: Number(r.parts_cost_minor || 0),
    labour_cost_minor: Number(r.labour_cost_minor || 0),
    parts_charge_minor: Number(r.parts_charge_minor || 0),
    labour_charge_minor: Number(r.labour_charge_minor || 0),
    tax_rate_bps: Number(r.tax_rate_bps || 0),
    tax_minor: Number(r.tax_minor || 0),
    total_charge_minor: Number(r.total_charge_minor || 0),
    payment_method: String(r.payment_method || 'cash'),
    cost_journal_id: r.cost_journal_id ? String(r.cost_journal_id) : null,
    revenue_journal_id: r.revenue_journal_id ? String(r.revenue_journal_id) : null,
    provision_movement_id: r.provision_movement_id ? String(r.provision_movement_id) : null,
    idempotency_key: String(r.idempotency_key || ''),
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
    lines: linesByOrder.get(String(r.id)) || [],
  }));

  const refurbGradings: RefurbishedGradingRecord[] = (refurbRes.results || []).map((r) => ({
    id: String(r.id),
    business_id: String(r.business_id),
    branch_id: String(r.branch_id || 'main'),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    serial_unit_id: String(r.serial_unit_id),
    serial_no: String(r.serial_no),
    sku_id: String(r.sku_id),
    item_name: String(r.item_name),
    repair_order_id: r.repair_order_id ? String(r.repair_order_id) : null,
    condition_grade: String(r.condition_grade) as RefurbConditionGrade,
    grading_date: String(r.grading_date),
    inspector_name: r.inspector_name ? String(r.inspector_name) : null,
    checklist_notes: r.checklist_notes ? String(r.checklist_notes) : null,
    original_cost_minor: Number(r.original_cost_minor || 0),
    refurb_cost_minor: Number(r.refurb_cost_minor || 0),
    assessed_value_minor: Number(r.assessed_value_minor || 0),
    resale_price_minor: Number(r.resale_price_minor || 0),
    write_down_minor: Number(r.write_down_minor || 0),
    journal_id: r.journal_id ? String(r.journal_id) : null,
    idempotency_key: String(r.idempotency_key || ''),
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: String(r.created_at || ''),
  }));

  const replacements: WarrantyReplacementRecord[] = (replacementsRes.results || []).map((r) => ({
    id: String(r.id),
    business_id: String(r.business_id),
    branch_id: String(r.branch_id || 'main'),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    warranty_registration_id: r.warranty_registration_id ? String(r.warranty_registration_id) : null,
    repair_order_id: r.repair_order_id ? String(r.repair_order_id) : null,
    original_serial_unit_id: String(r.original_serial_unit_id),
    original_serial_no: String(r.original_serial_no),
    replacement_serial_unit_id: String(r.replacement_serial_unit_id),
    replacement_serial_no: String(r.replacement_serial_no),
    sku_id: String(r.sku_id),
    item_name: String(r.item_name),
    replacement_date: String(r.replacement_date),
    replacement_reason: String(r.replacement_reason || ''),
    replacement_cost_minor: Number(r.replacement_cost_minor || 0),
    defective_disposition: String(r.defective_disposition || 'RETURNED') as WarrantyReplacementRecord['defective_disposition'],
    provision_id: r.provision_id ? String(r.provision_id) : null,
    provision_movement_id: r.provision_movement_id ? String(r.provision_movement_id) : null,
    journal_id: r.journal_id ? String(r.journal_id) : null,
    idempotency_key: String(r.idempotency_key || ''),
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: String(r.created_at || ''),
  }));

  const supplierClaims: SupplierWarrantyClaimRecord[] = (claimsRes.results || []).map((r) => ({
    id: String(r.id),
    business_id: String(r.business_id),
    branch_id: String(r.branch_id || 'main'),
    legal_entity_id: r.legal_entity_id ? String(r.legal_entity_id) : null,
    rma_no: String(r.rma_no),
    supplier_id: r.supplier_id ? String(r.supplier_id) : null,
    supplier_name: String(r.supplier_name),
    serial_unit_id: r.serial_unit_id ? String(r.serial_unit_id) : null,
    serial_no: r.serial_no ? String(r.serial_no) : null,
    sku_id: r.sku_id ? String(r.sku_id) : null,
    item_name: String(r.item_name),
    warranty_registration_id: r.warranty_registration_id ? String(r.warranty_registration_id) : null,
    repair_order_id: r.repair_order_id ? String(r.repair_order_id) : null,
    claim_date: String(r.claim_date),
    defect_summary: String(r.defect_summary || ''),
    expected_recovery_minor: Number(r.expected_recovery_minor || 0),
    approved_recovery_minor: Number(r.approved_recovery_minor || 0),
    recovered_minor: Number(r.recovered_minor || 0),
    written_off_minor: Number(r.written_off_minor || 0),
    settlement_method: r.settlement_method
      ? (String(r.settlement_method) as SupplierClaimSettlementMethod)
      : null,
    settlement_account_code: r.settlement_account_code ? String(r.settlement_account_code) : null,
    settled_date: r.settled_date ? String(r.settled_date) : null,
    status: String(r.status || 'SUBMITTED') as SupplierWarrantyClaimRecord['status'],
    submit_journal_id: r.submit_journal_id ? String(r.submit_journal_id) : null,
    settlement_journal_id: r.settlement_journal_id ? String(r.settlement_journal_id) : null,
    notes: r.notes ? String(r.notes) : null,
    idempotency_key: String(r.idempotency_key || ''),
    created_by: r.created_by ? String(r.created_by) : null,
    created_at: String(r.created_at || ''),
    updated_at: String(r.updated_at || ''),
  }));

  const provisions = provisionsRes.results || [];
  const activeProvisions = provisions.filter((p) => p.status === 'ACTIVE' && Number(p.remaining_minor || 0) > 0);
  const activeRemainingMinor = activeProvisions.reduce(
    (sum, p) => sum + Math.max(0, Math.trunc(Number(p.remaining_minor || 0))),
    0
  );

  const reports = computeWarrantyReports({
    asOfDate,
    branchId,
    serialUnits,
    warranties,
    repairOrders,
    replacements,
    supplierClaims,
    rules,
    activeWarrantyProvisionRemainingMinor: activeRemainingMinor,
    activeWarrantyProvisionsCount: activeProvisions.length,
  });

  return {
    rules,
    serialUnits,
    warranties,
    accessoryLinks,
    repairOrders,
    refurbGradings,
    replacements,
    supplierClaims,
    provisions,
    reports,
  };
}

async function applyPrompt13ProvisionUtilisation(opts: {
  db: Env['DB'];
  businessId: string;
  branchId: string;
  legalEntityId: string;
  provisionId: string | null;
  amountMinor: number;
  counterpartAccountCode: string;
  movementDate: string;
  memo: string;
  actorUid: string;
  nowIso: string;
  idempotencyKey: string;
}): Promise<{
  utilised_minor: number;
  provision_id: string | null;
  movement_id: string | null;
  journal_id: string | null;
  statements: D1Statement[];
}> {
  const targetAmount = Math.max(0, Math.trunc(opts.amountMinor || 0));
  if (targetAmount <= 0) {
    return {
      utilised_minor: 0,
      provision_id: null,
      movement_id: null,
      journal_id: null,
      statements: [],
    };
  }

  const provRow = opts.provisionId
    ? await opts.db
        .prepare(
          `SELECT * FROM provisions
           WHERE business_id = ? AND branch_id = ? AND id = ? AND status = 'ACTIVE' AND remaining_minor > 0
           LIMIT 1`
        )
        .bind(opts.businessId, opts.branchId, opts.provisionId)
        .first<ProvisionDbRow>()
        .catch(() => null)
    : await opts.db
        .prepare(
          `SELECT * FROM provisions
           WHERE business_id = ? AND branch_id = ? AND status = 'ACTIVE' AND remaining_minor > 0
             AND (LOWER(category) LIKE '%warranty%' OR LOWER(title) LIKE '%warranty%')
           ORDER BY effective_date ASC, updated_at ASC
           LIMIT 1`
        )
        .bind(opts.businessId, opts.branchId)
        .first<ProvisionDbRow>()
        .catch(() => null);

  if (!provRow || Number(provRow.remaining_minor || 0) <= 0) {
    return {
      utilised_minor: 0,
      provision_id: null,
      movement_id: null,
      journal_id: null,
      statements: [],
    };
  }

  const utiliseMinor = Math.min(targetAmount, Math.trunc(Number(provRow.remaining_minor || 0)));
  if (utiliseMinor <= 0) {
    return {
      utilised_minor: 0,
      provision_id: null,
      movement_id: null,
      journal_id: null,
      statements: [],
    };
  }

  const movementId = nextId('pmov');
  const plan = buildWarrantyProvisionPostingPlan({
    mode: 'UTILISE',
    provisionId: provRow.id,
    movementId,
    business_id: opts.businessId,
    legal_entity_id: provRow.legal_entity_id || opts.legalEntityId,
    branch_id: provRow.branch_id || opts.branchId,
    title: provRow.title,
    probability_bps: provRow.probability_bps,
    amount_minor: utiliseMinor,
    remaining_minor: Number(provRow.remaining_minor || 0),
    movement_date: opts.movementDate,
    counterpart_account_code: opts.counterpartAccountCode,
    memo: opts.memo,
    created_by: opts.actorUid,
    created_at: opts.nowIso,
  });

  if (!plan.journalInput) {
    return {
      utilised_minor: 0,
      provision_id: null,
      movement_id: null,
      journal_id: null,
      statements: [],
    };
  }

  const posted = await buildJournalStatementsForBusiness(
    opts.db,
    opts.businessId,
    plan.journalInput,
    opts.idempotencyKey
  );

  const newRemaining = Math.trunc(Number(provRow.remaining_minor || 0)) - utiliseMinor;
  const nextStatus = newRemaining === 0 ? 'UTILISED' : 'ACTIVE';

  const stmts: D1Statement[] = [
    ...posted.statements,
    opts.db
      .prepare(
        `UPDATE provisions
         SET utilised_minor = utilised_minor + ?,
             remaining_minor = remaining_minor - ?,
             status = ?,
             updated_at = ?
         WHERE business_id = ? AND branch_id = ? AND id = ? AND remaining_minor >= ?`
      )
      .bind(utiliseMinor, utiliseMinor, nextStatus, opts.nowIso, opts.businessId, opts.branchId, provRow.id, utiliseMinor),
    opts.db
      .prepare(
        `INSERT INTO provision_movements (
          id, business_id, provision_id, movement_type, amount_minor,
          counterpart_account_code, movement_date, journal_id, idempotency_key,
          memo, created_by, created_at
        ) VALUES (?, ?, ?, 'UTILISE', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        movementId,
        opts.businessId,
        provRow.id,
        utiliseMinor,
        opts.counterpartAccountCode,
        opts.movementDate,
        posted.journal_id,
        opts.idempotencyKey,
        opts.memo.slice(0, 180),
        opts.actorUid,
        opts.nowIso
      ),
  ];

  return {
    utilised_minor: utiliseMinor,
    provision_id: provRow.id,
    movement_id: movementId,
    journal_id: posted.journal_id,
    statements: stmts,
  };
}

export const warrantyModule: WorkerModule = {
  name: 'warranty',
  register(router) {
    // 1. Bootstrap & Reports
    router.get('/api/v2/warranty/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOfDate = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());
      const actorUid = effectiveActorUid(ctx);

      await Promise.all([
        ensureWarrantyCoaAccounts(env.DB, businessId),
        ensureWarrantyDefaultsSeeded(env.DB, businessId, actorUid),
      ]);

      const ds = await fetchWarrantyDataset(env.DB, businessId, branchId, asOfDate);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        rules: ds.rules,
        serial_units: ds.serialUnits,
        warranties: ds.warranties,
        accessory_links: ds.accessoryLinks,
        repair_orders: ds.repairOrders,
        refurb_gradings: ds.refurbGradings,
        replacements: ds.replacements,
        supplier_claims: ds.supplierClaims,
        provisions: ds.provisions,
        reports: ds.reports,
      });
    });

    router.get('/api/v2/warranty/reports', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOfDate = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());
      await ensureWarrantyDefaultsSeeded(env.DB, businessId, effectiveActorUid(ctx));
      const ds = await fetchWarrantyDataset(env.DB, businessId, branchId, asOfDate);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        reports: ds.reports,
      });
    });

    // 2. Effective-dated policy rules
    router.post('/api/v2/warranty/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const resolvedScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
      const branchId = resolvedScope === '__consolidated__' ? '*' : resolvedScope;
      requirePermission(ctx, 'ledger.post', branchId === '*' ? undefined : branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const ruleKey = String(body.rule_key || '').trim() as WarrantyPolicyRuleKey;
      if (!VALID_RULE_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', `Unsupported warranty rule_key '${ruleKey}'.`);
      }
      const valueInt = Math.max(0, cleanInt(body.value_int, 0));
      const valueText = cleanText(body.value_text, 64);
      const unit = cleanText(body.unit, 24) || 'bps';
      const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());
      const effectiveTo = body.effective_to ? cleanIsoDate(body.effective_to, '') || null : null;
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const notes = cleanText(body.notes, 240);
      const ruleId = cleanText(body.id, 64) || nextId('wpr');
      const existingRule = await env.DB
        .prepare('SELECT branch_id FROM warranty_policy_rules WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, ruleId)
        .first<{ branch_id: string | null }>();
      if (existingRule && String(existingRule.branch_id || 'main') !== branchId) {
        throw new GuardError(404, 'RULE_NOT_FOUND', 'Warranty policy rule not found in this scope.');
      }
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO warranty_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            branch_id = excluded.branch_id,
            value_int = excluded.value_int,
            value_text = excluded.value_text,
            unit = excluded.unit,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            notes = excluded.notes,
            updated_at = excluded.updated_at
          WHERE warranty_policy_rules.branch_id = excluded.branch_id`
        ).bind(
          ruleId,
          businessId,
          branchId,
          ruleKey,
          valueInt,
          valueText,
          unit,
          effectiveFrom,
          effectiveTo,
          verificationStatus,
          notes,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'warranty_policy_rules',
          ruleId,
          { rule_id: ruleId },
          nowIso
        ),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, rule_id: ruleId }, 201);
    });

    // 3. Serial & IMEI Capture at Receipt or Sale (+ optional auto warranty registration on sale)
    router.post('/api/v2/warranty/serials/capture', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const captureMode = String(body.capture_mode || 'RECEIPT').trim().toUpperCase();
      if (!['RECEIPT', 'SALE'].includes(captureMode)) {
        throw new GuardError(400, 'INVALID_CAPTURE_MODE', 'capture_mode must be RECEIPT or SALE.');
      }
      requirePermission(ctx, captureMode === 'SALE' ? 'sales.create' : 'inventory.adjust', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const validation = validateSerialAndImeis({
        serial_no: String(body.serial_no || ''),
        imei_1: typeof body.imei_1 === 'string' ? body.imei_1 : null,
        imei_2: typeof body.imei_2 === 'string' ? body.imei_2 : null,
      });
      if (!validation.ok) {
        throw new GuardError(400, 'INVALID_SERIAL_OR_IMEI', validation.error || 'Invalid serial or IMEI.');
      }

      const skuId = cleanText(body.sku_id, 64);
      const itemName = cleanText(body.item_name, 140) || skuId || '';
      if (!skuId) {
        throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
      }
      await assertWarrantySkuBranchIfExists(env.DB, businessId, skuId, branchId);
      const supplierId = cleanText(body.supplier_id, 64);
      await assertWarrantySupplierBranchIfExists(env.DB, businessId, supplierId, branchId);

      const nowIso = new Date().toISOString();
      const today = todayIsoDate();
      const actorUid = effectiveActorUid(ctx);

      const existingUnitsRes = await env.DB
        .prepare(
          `SELECT * FROM item_serial_units
           WHERE business_id = ? AND (serial_no = ? OR (? IS NOT NULL AND imei_1 = ?))
           ORDER BY updated_at DESC
           LIMIT 20`
        )
        .bind(businessId, validation.serial_no, validation.imei_1, validation.imei_1)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] }));
      const existingUnits = existingUnitsRes.results || [];
      if (existingUnits.some((row) => String(row.branch_id || 'main') !== branchId)) {
        throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Serial unit not found in this branch.');
      }
      const existingUnit = existingUnits[0] || null;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      await ensureWarrantyDefaultsSeeded(env.DB, businessId, actorUid);
      const rules = await fetchWarrantyRules(env.DB, businessId, branchId);
      const defaultMonths =
        resolveEffectiveWarrantyRule(rules, 'DEFAULT_WARRANTY_MONTHS', today, branchId)?.value_int ?? 12;
      const warrantyMonths =
        body.warranty_months !== undefined && body.warranty_months !== null && body.warranty_months !== ''
          ? Math.max(0, cleanInt(body.warranty_months, defaultMonths))
          : defaultMonths;

      const stmts: D1Statement[] = [];
      let serialUnitId = existingUnit ? String(existingUnit.id) : nextId('ser');
      let warrantyRegId: string | null = null;
      let warrantyExpiryDate: string | null = null;

      if (captureMode === 'RECEIPT') {
        const receiptDate = cleanIsoDate(body.receipt_date, today);
        const unitCostMinor = Math.max(0, cleanInt(body.unit_cost_minor, 0));
        const supplierName = cleanText(body.supplier_name, 120);
        const restockId = cleanText(body.restock_id, 64);
        const notes = cleanText(body.notes, 200);

        if (existingUnit) {
          stmts.push(
            env.DB.prepare(
              `UPDATE item_serial_units
               SET branch_id = ?, sku_id = ?, item_name = ?, imei_1 = COALESCE(?, imei_1),
                   imei_2 = COALESCE(?, imei_2), warranty_months = ?, status = 'IN_STOCK',
                   restock_id = COALESCE(?, restock_id), receipt_date = ?,
                   supplier_id = COALESCE(?, supplier_id), supplier_name = COALESCE(?, supplier_name),
                   unit_cost_minor = CASE WHEN ? > 0 THEN ? ELSE unit_cost_minor END,
                   notes = COALESCE(?, notes), updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(
              branchId,
              skuId,
              itemName,
              validation.imei_1,
              validation.imei_2,
              warrantyMonths,
              restockId,
              receiptDate,
              supplierId,
              supplierName,
              unitCostMinor,
              unitCostMinor,
              notes,
              nowIso,
              businessId,
              branchId,
              serialUnitId
            )
          );
        } else {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO item_serial_units (
                id, business_id, branch_id, warehouse_id, sku_id, item_name,
                serial_no, imei_1, imei_2, condition_grade, warranty_months,
                status, restock_id, receipt_date, supplier_id, supplier_name,
                unit_cost_minor, notes, created_at, updated_at
              ) VALUES (?, ?, ?, 'main', ?, ?, ?, ?, ?, 'NEW', ?, 'IN_STOCK', ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              serialUnitId,
              businessId,
              branchId,
              skuId,
              itemName,
              validation.serial_no,
              validation.imei_1,
              validation.imei_2,
              warrantyMonths,
              restockId,
              receiptDate,
              supplierId,
              supplierName,
              unitCostMinor,
              notes,
              nowIso,
              nowIso
            )
          );
        }
      } else {
        // SALE capture
        const saleDate = cleanIsoDate(body.sale_date, today);
        const saleId = cleanText(body.sale_id, 64) || nextId('sale');
        const receiptNo = cleanText(body.receipt_no, 64) || genDocNo('RCPT');
        const customerId = cleanText(body.customer_id, 64);
        const customerName = cleanText(body.customer_name, 120) || 'Walk-in Customer';
        const customerPhone = cleanText(body.customer_phone, 40);
        const unitCostMinor = Math.max(0, cleanInt(body.unit_cost_minor, Number(existingUnit?.unit_cost_minor || 0)));

        if (existingUnit) {
          const curStatus = String(existingUnit.status || 'IN_STOCK');
          if (curStatus === 'SOLD' && existingUnit.sale_id !== saleId) {
            throw new GuardError(
              409,
              'SERIAL_ALREADY_SOLD',
              `Serial '${validation.serial_no}' is already marked SOLD on sale ${existingUnit.sale_id}.`
            );
          }
          if (curStatus === 'WRITTEN_OFF') {
            throw new GuardError(
              409,
              'SERIAL_WRITTEN_OFF',
              `Serial '${validation.serial_no}' was written off and cannot be sold.`
            );
          }
          stmts.push(
            env.DB.prepare(
              `UPDATE item_serial_units
               SET status = 'SOLD', sale_id = ?, receipt_no = ?, sale_date = ?,
                   customer_id = ?, customer_name = ?, customer_phone = ?,
                   imei_1 = COALESCE(?, imei_1), imei_2 = COALESCE(?, imei_2),
                   warranty_months = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(
              saleId,
              receiptNo,
              saleDate,
              customerId,
              customerName,
              customerPhone,
              validation.imei_1,
              validation.imei_2,
              warrantyMonths,
              nowIso,
              businessId,
              branchId,
              serialUnitId
            )
          );
        } else {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO item_serial_units (
                id, business_id, branch_id, warehouse_id, sku_id, item_name,
                serial_no, imei_1, imei_2, condition_grade, warranty_months,
                status, sale_id, receipt_no, sale_date, customer_id, customer_name, customer_phone,
                unit_cost_minor, created_at, updated_at
              ) VALUES (?, ?, ?, 'main', ?, ?, ?, ?, ?, 'NEW', ?, 'SOLD', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              serialUnitId,
              businessId,
              branchId,
              skuId,
              itemName,
              validation.serial_no,
              validation.imei_1,
              validation.imei_2,
              warrantyMonths,
              saleId,
              receiptNo,
              saleDate,
              customerId,
              customerName,
              customerPhone,
              unitCostMinor,
              nowIso,
              nowIso
            )
          );
        }

        const shouldRegisterWarranty = body.register_warranty !== false && warrantyMonths > 0;
        if (shouldRegisterWarranty) {
          warrantyRegId = nextId('wreg');
          warrantyExpiryDate = computeWarrantyExpiryDate(saleDate, warrantyMonths);
          const coverageTerms =
            cleanText(body.coverage_terms, 240) ||
            `${warrantyMonths}-month standard manufacturer/dealer warranty`;
          stmts.push(
            env.DB.prepare(
              `INSERT INTO warranty_registrations (
                id, business_id, branch_id, serial_unit_id, serial_no, imei_1, imei_2,
                sku_id, item_name, sale_id, receipt_no, customer_id, customer_name, customer_phone,
                purchase_date, warranty_start_date, warranty_months, warranty_expiry_date,
                coverage_terms, status, idempotency_key, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?)`
            ).bind(
              warrantyRegId,
              businessId,
              branchId,
              serialUnitId,
              validation.serial_no,
              validation.imei_1,
              validation.imei_2,
              skuId,
              itemName,
              saleId,
              receiptNo,
              customerId,
              customerName,
              customerPhone,
              saleDate,
              saleDate,
              warrantyMonths,
              warrantyExpiryDate,
              coverageTerms,
              `${idempotencyKey}:wreg`,
              actorUid,
              nowIso,
              nowIso
            )
          );
        }
      }

      const resultPayload = {
        serial_unit_id: serialUnitId,
        serial_no: validation.serial_no,
        capture_mode: captureMode,
        warranty_registration_id: warrantyRegId,
        warranty_expiry_date: warrantyExpiryDate,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'item_serial_units',
          serialUnitId,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);

      const compatRes = await env.DB
        .prepare(
          `SELECT * FROM accessory_compatibility_links
           WHERE business_id = ? AND branch_id = ? AND primary_sku_id = ? AND active = 1
           LIMIT 20`
        )
        .bind(businessId, branchId, skuId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] }));

      return jsonResponse(
        {
          ok: true,
          business_id: businessId,
          ...resultPayload,
          compatible_accessories: compatRes.results || [],
        },
        201
      );
    });

    // 4. Manual Warranty Registration / Status Update
    router.post('/api/v2/warranty/registrations', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const today = todayIsoDate();

      if (typeof body.warranty_id === 'string' && body.warranty_id.trim() && body.status) {
        const wId = body.warranty_id.trim();
        await assertWarrantyResourceBranch(env.DB, businessId, 'warranty_registrations', wId, branchId);
        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });
        const nextStatus = String(body.status).trim().toUpperCase() as WarrantyStatus;
        if (!['ACTIVE', 'EXPIRED', 'CLAIMED', 'REPLACED', 'VOIDED'].includes(nextStatus)) {
          throw new GuardError(400, 'INVALID_STATUS', `Invalid warranty status '${nextStatus}'.`);
        }
        await runBatches(env.DB, [
          env.DB.prepare(
            `UPDATE warranty_registrations SET status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nextStatus, nowIso, businessId, branchId, wId),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'warranty_registrations',
            wId,
            { warranty_registration_id: wId, status: nextStatus },
            nowIso
          ),
        ]);
        return jsonResponse({ ok: true, warranty_registration_id: wId, status: nextStatus });
      }

      const serialUnitIdInput = cleanText(body.serial_unit_id, 64);
      const serialNoInput = cleanText(body.serial_no, 80);
      const serialRow = serialUnitIdInput
        ? await env.DB
            .prepare('SELECT * FROM item_serial_units WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, serialUnitIdInput)
            .first<Record<string, unknown>>()
        : serialNoInput
        ? await env.DB
            .prepare('SELECT * FROM item_serial_units WHERE business_id = ? AND serial_no = ? LIMIT 1')
            .bind(businessId, serialNoInput)
            .first<Record<string, unknown>>()
        : null;

      if (!serialRow || String(serialRow.branch_id || 'main') !== branchId) {
        throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Serial unit not found in this branch for warranty registration.');
      }
      await assertWarrantySkuBranchIfExists(env.DB, businessId, String(serialRow.sku_id || ''), branchId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      await ensureWarrantyDefaultsSeeded(env.DB, businessId, actorUid);
      const rules = await fetchWarrantyRules(env.DB, businessId, branchId);
      const startDate = cleanIsoDate(body.warranty_start_date || body.purchase_date, today);
      const purchaseDate = cleanIsoDate(body.purchase_date, startDate);
      const defaultMonths =
        resolveEffectiveWarrantyRule(rules, 'DEFAULT_WARRANTY_MONTHS', startDate, branchId)?.value_int ?? 12;
      const warrantyMonths = Math.max(
        1,
        cleanInt(body.warranty_months, Number(serialRow.warranty_months || defaultMonths))
      );
      const expiryDate = computeWarrantyExpiryDate(startDate, warrantyMonths);
      const regId = nextId('wreg');
      const customerName =
        cleanText(body.customer_name, 120) ||
        (serialRow.customer_name ? String(serialRow.customer_name) : 'Customer');
      const customerPhone =
        cleanText(body.customer_phone, 40) ||
        (serialRow.customer_phone ? String(serialRow.customer_phone) : null);

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO warranty_registrations (
            id, business_id, branch_id, serial_unit_id, serial_no, imei_1, imei_2,
            sku_id, item_name, sale_id, receipt_no, customer_id, customer_name, customer_phone,
            purchase_date, warranty_start_date, warranty_months, warranty_expiry_date,
            coverage_terms, status, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
        ).bind(
          regId,
          businessId,
          branchId,
          String(serialRow.id),
          String(serialRow.serial_no),
          serialRow.imei_1 ? String(serialRow.imei_1) : null,
          serialRow.imei_2 ? String(serialRow.imei_2) : null,
          String(serialRow.sku_id),
          String(serialRow.item_name || serialRow.sku_id),
          cleanText(body.sale_id, 64) || (serialRow.sale_id ? String(serialRow.sale_id) : null),
          cleanText(body.receipt_no, 64) || (serialRow.receipt_no ? String(serialRow.receipt_no) : null),
          cleanText(body.customer_id, 64) || (serialRow.customer_id ? String(serialRow.customer_id) : null),
          customerName,
          customerPhone,
          purchaseDate,
          startDate,
          warrantyMonths,
          expiryDate,
          cleanText(body.coverage_terms, 240) || `${warrantyMonths}-month warranty`,
          cleanText(body.notes, 200),
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'warranty_registrations',
          regId,
          { warranty_registration_id: regId, warranty_expiry_date: expiryDate },
          nowIso
        ),
      ]);

      return jsonResponse(
        {
          ok: true,
          business_id: businessId,
          warranty_registration_id: regId,
          warranty_expiry_date: expiryDate,
        },
        201
      );
    });

    // 5. Accessory Compatibility Links
    router.get('/api/v2/warranty/accessories', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const skuId = cleanText(url.searchParams.get('sku_id'), 64);

      const res = skuId
        ? await env.DB
            .prepare(
              `SELECT * FROM accessory_compatibility_links
               WHERE business_id = ? AND branch_id = ? AND primary_sku_id = ? AND active = 1
               ORDER BY compatibility_type ASC, accessory_sku_name ASC
               LIMIT 50`
            )
            .bind(businessId, branchId, skuId)
            .all<Record<string, unknown>>()
        : await env.DB
            .prepare(
              `SELECT * FROM accessory_compatibility_links
               WHERE business_id = ? AND branch_id = ? AND active = 1
               ORDER BY primary_sku_name ASC, accessory_sku_name ASC
               LIMIT 100`
            )
            .bind(businessId, branchId)
            .all<Record<string, unknown>>();

      return jsonResponse({ ok: true, business_id: businessId, links: res.results || [] });
    });

    router.post('/api/v2/warranty/accessories', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const primarySkuId = cleanText(body.primary_sku_id, 64);
      const primarySkuName = cleanText(body.primary_sku_name, 140) || primarySkuId || '';
      const accessorySkuId = cleanText(body.accessory_sku_id, 64);
      const accessorySkuName = cleanText(body.accessory_sku_name, 140) || accessorySkuId || '';
      if (!primarySkuId || !accessorySkuId || primarySkuId === accessorySkuId) {
        throw new GuardError(
          400,
          'INVALID_ACCESSORY_LINK',
          'Distinct primary_sku_id and accessory_sku_id are required.'
        );
      }
      await assertWarrantySkuBranchIfExists(env.DB, businessId, primarySkuId, branchId);
      await assertWarrantySkuBranchIfExists(env.DB, businessId, accessorySkuId, branchId);
      const existingLink = await env.DB
        .prepare('SELECT branch_id FROM accessory_compatibility_links WHERE business_id = ? AND primary_sku_id = ? AND accessory_sku_id = ? LIMIT 1')
        .bind(businessId, primarySkuId, accessorySkuId)
        .first<{ branch_id: string | null }>();
      if (existingLink && String(existingLink.branch_id || 'main') !== branchId) {
        throw new GuardError(404, 'ACCESSORY_LINK_NOT_FOUND', 'Accessory compatibility link not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const compatType = String(body.compatibility_type || 'RECOMMENDED').trim().toUpperCase() as AccessoryCompatibilityType;
      if (!VALID_ACCESSORY_TYPES.has(compatType)) {
        throw new GuardError(400, 'INVALID_COMPAT_TYPE', `Invalid compatibility_type '${compatType}'.`);
      }

      const linkId = nextId('acc');
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const notes = cleanText(body.notes, 200);

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO accessory_compatibility_links (
            id, business_id, branch_id, primary_sku_id, primary_sku_name,
            accessory_sku_id, accessory_sku_name, compatibility_type, notes,
            active, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(business_id, primary_sku_id, accessory_sku_id) DO UPDATE SET
            primary_sku_name = excluded.primary_sku_name,
            accessory_sku_name = excluded.accessory_sku_name,
            compatibility_type = excluded.compatibility_type,
            notes = excluded.notes,
            active = 1,
            updated_at = excluded.updated_at
          WHERE accessory_compatibility_links.branch_id = excluded.branch_id`
        ).bind(
          linkId,
          businessId,
          branchId,
          primarySkuId,
          primarySkuName,
          accessorySkuId,
          accessorySkuName,
          compatType,
          notes,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'accessory_compatibility_links',
          linkId,
          { link_id: linkId },
          nowIso
        ),
      ]);

      return jsonResponse({ ok: true, business_id: businessId, link_id: linkId }, 201);
    });

    router.post('/api/v2/warranty/accessories/remove', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const linkId = cleanText(body.id, 64);
      if (!linkId) {
        throw new GuardError(400, 'MISSING_ID', 'Accessory link id is required.');
      }
      const existing = await loadWarrantyResource(env.DB, businessId, 'accessory_compatibility_links', linkId);
      const branchId = resolveBranchId(ctx, existing.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const nowIso = new Date().toISOString();
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE accessory_compatibility_links SET active = 0, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(nowIso, businessId, branchId, linkId),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'accessory_compatibility_links',
          linkId,
          { removed_id: linkId },
          nowIso
        ),
      ]);
      return jsonResponse({ ok: true, removed_id: linkId });
    });

    // 6. Repair & Service Orders (create + add lines + status transitions + accounting/Prompt 13 provision)
    router.post('/api/v2/warranty/repairs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const openedDate = cleanIsoDate(body.opened_date, todayIsoDate());

      const serialUnitId = cleanText(body.serial_unit_id, 64);
      const serialRow = serialUnitId
        ? await env.DB
            .prepare('SELECT * FROM item_serial_units WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, serialUnitId)
            .first<Record<string, unknown>>()
            .catch(() => null)
        : null;

      const warrantyId = cleanText(body.warranty_registration_id, 64);
      const warrantyRow = warrantyId
        ? await env.DB
            .prepare('SELECT * FROM warranty_registrations WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
            .bind(businessId, branchId, warrantyId)
            .first<Record<string, unknown>>()
            .catch(() => null)
        : serialUnitId
        ? await env.DB
            .prepare(
              `SELECT * FROM warranty_registrations
               WHERE business_id = ? AND branch_id = ? AND serial_unit_id = ? AND status IN ('ACTIVE', 'CLAIMED')
               ORDER BY warranty_expiry_date DESC LIMIT 1`
            )
            .bind(businessId, branchId, serialUnitId)
            .first<Record<string, unknown>>()
            .catch(() => null)
        : null;

      if (serialUnitId && (!serialRow || String(serialRow.branch_id || 'main') !== branchId)) {
        throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Serial unit not found in this branch.');
      }
      if (warrantyId && (!warrantyRow || String(warrantyRow.branch_id || 'main') !== branchId)) {
        throw new GuardError(404, 'WARRANTY_NOT_FOUND', 'Warranty registration not found in this branch.');
      }
      if (warrantyRow?.serial_unit_id) {
        await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', String(warrantyRow.serial_unit_id), branchId);
      }
      if (serialRow && warrantyRow && String(warrantyRow.serial_unit_id) !== String(serialRow.id)) {
        throw new GuardError(404, 'WARRANTY_NOT_FOUND', 'Warranty registration does not belong to the selected serial unit.');
      }
      const linkedSkuId = cleanText(body.sku_id, 64) || (serialRow?.sku_id ? String(serialRow.sku_id) : null);
      const repairLineSkuIds = (Array.isArray(body.lines) ? body.lines as Array<Record<string, unknown>> : [])
        .map((line) => cleanText(line.sku_id, 64));
      await assertWarrantySkusBranchIfExist(
        env.DB,
        businessId,
        [linkedSkuId, ...repairLineSkuIds],
        branchId
      );
      const provisionId = cleanText(body.provision_id, 64) || (warrantyRow?.provision_id ? String(warrantyRow.provision_id) : null);
      if (provisionId) await assertWarrantyResourceBranch(env.DB, businessId, 'provisions', provisionId, branchId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });
      await Promise.all([
        ensureWarrantyCoaAccounts(env.DB, businessId),
        ensureWarrantyDefaultsSeeded(env.DB, businessId, actorUid),
      ]);

      let isWarrantyCovered = Boolean(body.is_warranty_covered);
      if (warrantyRow && body.is_warranty_covered === undefined) {
        const evalRes = evaluateWarrantyStatus(
          {
            status: String(warrantyRow.status) as WarrantyStatus,
            warranty_expiry_date: String(warrantyRow.warranty_expiry_date),
          },
          openedDate
        );
        isWarrantyCovered = evalRes.is_covered;
      }

      const itemName =
        cleanText(body.item_name, 140) ||
        (serialRow?.item_name ? String(serialRow.item_name) : '') ||
        (warrantyRow?.item_name ? String(warrantyRow.item_name) : '');
      const customerName =
        cleanText(body.customer_name, 120) ||
        (warrantyRow?.customer_name ? String(warrantyRow.customer_name) : '') ||
        (serialRow?.customer_name ? String(serialRow.customer_name) : 'Walk-in Customer');
      const faultDescription = cleanText(body.fault_description, 300);
      if (!itemName || !faultDescription) {
        throw new GuardError(
          400,
          'MISSING_REPAIR_FIELDS',
          'item_name and fault_description are required.'
        );
      }

      const rules = await fetchWarrantyRules(env.DB, businessId, branchId);
      const taxRateBps =
        body.tax_rate_bps !== undefined && body.tax_rate_bps !== null
          ? Math.max(0, cleanInt(body.tax_rate_bps, 0))
          : resolveEffectiveWarrantyRule(rules, 'REPAIR_TAX_RATE_BPS', openedDate, branchId)
              ?.value_int ?? 0;

      const rawLines = Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : [];
      const lineInputs: Array<{
        line_type: RepairLineType;
        sku_id: string | null;
        description: string;
        qty: number;
        unit_cost_minor: number;
        unit_price_minor: number;
        deduct_stock: boolean;
      }> = rawLines.map((ln) => {
        const lType = String(ln.line_type || 'PART').trim().toUpperCase() as RepairLineType;
        return {
          line_type: VALID_REPAIR_LINE_TYPES.has(lType) ? lType : 'PART',
          sku_id: cleanText(ln.sku_id, 64),
          description: cleanText(ln.description, 160) || 'Service / Part',
          qty: Math.max(0.001, Number(ln.qty || 1)),
          unit_cost_minor: Math.max(0, cleanInt(ln.unit_cost_minor, 0)),
          unit_price_minor: Math.max(0, cleanInt(ln.unit_price_minor, 0)),
          deduct_stock: Boolean(ln.deduct_stock ?? (lType === 'PART')),
        };
      });

      const totals = computeRepairOrderTotals({
        lines: lineInputs as RepairLineComputationInput[],
        is_warranty_covered: isWarrantyCovered,
        tax_rate_bps: taxRateBps,
      });

      const orderId = nextId('rep');
      const ticketNo = cleanText(body.ticket_no, 40) || genDocNo('RMA');
      const initialStatusRaw = String(body.status || 'INTAKE').trim().toUpperCase() as RepairOrderStatus;
      const status: RepairOrderStatus =
        VALID_REPAIR_STATUSES.has(initialStatusRaw) && initialStatusRaw !== 'COMPLETED'
          ? initialStatusRaw
          : 'INTAKE';

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO repair_orders (
            id, business_id, branch_id, legal_entity_id, ticket_no,
            serial_unit_id, serial_no, imei_1, sku_id, item_name,
            customer_id, customer_name, customer_phone, warranty_registration_id,
            is_warranty_covered, provision_id, fault_description, diagnosis_notes,
            technician_name, status, opened_date,
            parts_cost_minor, labour_cost_minor, parts_charge_minor, labour_charge_minor,
            tax_rate_bps, tax_minor, total_charge_minor, payment_method,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          orderId,
          businessId,
          branchId,
          legalEntityId,
          ticketNo,
          serialRow ? String(serialRow.id) : serialUnitId,
          cleanText(body.serial_no, 80) || (serialRow?.serial_no ? String(serialRow.serial_no) : null),
          cleanText(body.imei_1, 32) || (serialRow?.imei_1 ? String(serialRow.imei_1) : null),
          cleanText(body.sku_id, 64) || (serialRow?.sku_id ? String(serialRow.sku_id) : null),
          itemName,
          cleanText(body.customer_id, 64) || (warrantyRow?.customer_id ? String(warrantyRow.customer_id) : null),
          customerName,
          cleanText(body.customer_phone, 40) ||
            (warrantyRow?.customer_phone ? String(warrantyRow.customer_phone) : null),
          warrantyRow ? String(warrantyRow.id) : warrantyId,
          isWarrantyCovered ? 1 : 0,
          cleanText(body.provision_id, 64) || (warrantyRow?.provision_id ? String(warrantyRow.provision_id) : null),
          faultDescription,
          cleanText(body.diagnosis_notes, 300),
          cleanText(body.technician_name, 80),
          status,
          openedDate,
          totals.parts_cost_minor,
          totals.labour_cost_minor,
          totals.parts_charge_minor,
          totals.labour_charge_minor,
          taxRateBps,
          totals.tax_minor,
          totals.total_charge_minor,
          cleanText(body.payment_method, 24) || 'cash',
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
      ];

      lineInputs.forEach((ln, idx) => {
        const comp = totals.computed_lines[idx];
        stmts.push(
          env.DB.prepare(
            `INSERT INTO repair_order_lines (
              id, business_id, repair_order_id, line_type, sku_id, description,
              qty, unit_cost_minor, unit_price_minor, line_cost_minor, line_charge_minor,
              deduct_stock, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            nextId('rl'),
            businessId,
            orderId,
            ln.line_type,
            ln.sku_id,
            ln.description,
            ln.qty,
            ln.unit_cost_minor,
            ln.unit_price_minor,
            comp.line_cost_minor,
            comp.line_charge_minor,
            ln.deduct_stock ? 1 : 0,
            nowIso
          )
        );
      });

      if (serialRow) {
        stmts.push(
          env.DB.prepare(
            `UPDATE item_serial_units SET status = 'MAINTENANCE', updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nowIso, businessId, branchId, String(serialRow.id))
        );
      }

      if (warrantyRow && isWarrantyCovered) {
        stmts.push(
          env.DB.prepare(
            `UPDATE warranty_registrations SET status = 'CLAIMED', updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ? AND status = 'ACTIVE'`
          ).bind(nowIso, businessId, branchId, String(warrantyRow.id))
        );
      }

      const resultPayload = {
        repair_order_id: orderId,
        ticket_no: ticketNo,
        status,
        is_warranty_covered: isWarrantyCovered,
        total_charge_minor: totals.total_charge_minor,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'repair_orders',
          orderId,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    router.post('/api/v2/warranty/repairs/:id/status', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const repairId = String(params.id || '').trim();
      const requestKey = requireIdempotencyKey(request, body);

      const existing = await env.DB
        .prepare('SELECT * FROM repair_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, repairId)
        .first<Record<string, unknown>>();
      if (!existing) {
        throw new GuardError(404, 'REPAIR_ORDER_NOT_FOUND', `Repair order ${repairId} not found.`);
      }

      const branchId = resolveBranchId(ctx, existing.branch_id);
      const legalEntityId = String(existing.legal_entity_id || resolveLegalEntityId(ctx, branchId));
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requestKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });
      if (existing.serial_unit_id) {
        await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', String(existing.serial_unit_id), branchId);
      }
      if (existing.warranty_registration_id) {
        const warranty = await assertWarrantyResourceBranch(env.DB, businessId, 'warranty_registrations', String(existing.warranty_registration_id), branchId);
        if (existing.serial_unit_id && String(warranty.serial_unit_id) !== String(existing.serial_unit_id)) {
          throw new GuardError(404, 'WARRANTY_NOT_FOUND', 'Repair warranty does not belong to its serial unit.');
        }
        if (warranty.serial_unit_id) await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', String(warranty.serial_unit_id), branchId);
      }
      const existingProvisionId = cleanText(existing.provision_id, 64) || cleanText(body.provision_id, 64);
      if (existingProvisionId) await assertWarrantyResourceBranch(env.DB, businessId, 'provisions', existingProvisionId, branchId);

      const nextStatus = String(body.status || existing.status).trim().toUpperCase() as RepairOrderStatus;
      if (!VALID_REPAIR_STATUSES.has(nextStatus)) {
        throw new GuardError(400, 'INVALID_STATUS', `Invalid repair order status '${nextStatus}'.`);
      }
      if (String(existing.status) === 'COMPLETED' && nextStatus === 'COMPLETED') {
        throw new GuardError(409, 'ALREADY_COMPLETED', `Repair order ${existing.ticket_no} is already completed.`);
      }

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const actionDate = cleanIsoDate(body.completed_date, todayIsoDate());

      await Promise.all([
        ensureWarrantyCoaAccounts(env.DB, businessId),
        ensureWarrantyDefaultsSeeded(env.DB, businessId, actorUid),
      ]);

      const existingLinesRes = await env.DB
        .prepare('SELECT * FROM repair_order_lines WHERE business_id = ? AND repair_order_id = ? LIMIT 100')
        .bind(businessId, repairId)
        .all<Record<string, unknown>>();

      const allLineInputs: Array<{
        isNew: boolean;
        line_type: RepairLineType;
        sku_id: string | null;
        description: string;
        qty: number;
        unit_cost_minor: number;
        unit_price_minor: number;
        deduct_stock: boolean;
      }> = (existingLinesRes.results || []).map((r) => ({
        isNew: false,
        line_type: String(r.line_type || 'PART') as RepairLineType,
        sku_id: r.sku_id ? String(r.sku_id) : null,
        description: String(r.description || ''),
        qty: Number(r.qty || 1),
        unit_cost_minor: Number(r.unit_cost_minor || 0),
        unit_price_minor: Number(r.unit_price_minor || 0),
        deduct_stock: Number(r.deduct_stock || 0) === 1,
      }));

      const addLines = Array.isArray(body.add_lines)
        ? (body.add_lines as Array<Record<string, unknown>>)
        : [];
      for (const ln of addLines) {
        const lType = String(ln.line_type || 'PART').trim().toUpperCase() as RepairLineType;
        allLineInputs.push({
          isNew: true,
          line_type: VALID_REPAIR_LINE_TYPES.has(lType) ? lType : 'PART',
          sku_id: cleanText(ln.sku_id, 64),
          description: cleanText(ln.description, 160) || 'Service / Part',
          qty: Math.max(0.001, Number(ln.qty || 1)),
          unit_cost_minor: Math.max(0, cleanInt(ln.unit_cost_minor, 0)),
          unit_price_minor: Math.max(0, cleanInt(ln.unit_price_minor, 0)),
          deduct_stock: Boolean(ln.deduct_stock ?? (lType === 'PART')),
        });
      }

      const warrantySkuIds = [...new Set(
        allLineInputs.map((line) => line.sku_id).filter((skuId): skuId is string => Boolean(skuId))
      )];
      const existingWarrantySkuIds = new Set<string>();
      for (let offset = 0; offset < warrantySkuIds.length; offset += 80) {
        const skuChunk = warrantySkuIds.slice(offset, offset + 80);
        const skuRows = await env.DB
          .prepare(
            `SELECT id, branch_id FROM vendor_skus
             WHERE business_id = ? AND id IN (${skuChunk.map(() => '?').join(', ')})`
          )
          .bind(businessId, ...skuChunk)
          .all<{ id: string; branch_id: string | null }>();
        for (const row of skuRows.results || []) {
          if (String(row.branch_id || 'main') !== branchId) {
            throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found in this branch.');
          }
          existingWarrantySkuIds.add(row.id);
        }
      }

      const isWarrantyCovered =
        body.is_warranty_covered !== undefined
          ? Boolean(body.is_warranty_covered)
          : Number(existing.is_warranty_covered || 0) === 1;
      const taxRateBps = Number(existing.tax_rate_bps || 0);
      const totals = computeRepairOrderTotals({
        lines: allLineInputs,
        is_warranty_covered: isWarrantyCovered,
        tax_rate_bps: taxRateBps,
      });

      const stmts: D1Statement[] = [];
      allLineInputs.forEach((ln, idx) => {
        if (!ln.isNew) return;
        const comp = totals.computed_lines[idx];
        stmts.push(
          env.DB.prepare(
            `INSERT INTO repair_order_lines (
              id, business_id, repair_order_id, line_type, sku_id, description,
              qty, unit_cost_minor, unit_price_minor, line_cost_minor, line_charge_minor,
              deduct_stock, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            nextId('rl'),
            businessId,
            repairId,
            ln.line_type,
            ln.sku_id,
            ln.description,
            ln.qty,
            ln.unit_cost_minor,
            ln.unit_price_minor,
            comp.line_cost_minor,
            comp.line_charge_minor,
            ln.deduct_stock ? 1 : 0,
            nowIso
          )
        );
      });

      let costJournalId: string | null = existing.cost_journal_id
        ? String(existing.cost_journal_id)
        : null;
      let revenueJournalId: string | null = existing.revenue_journal_id
        ? String(existing.revenue_journal_id)
        : null;
      let provisionIdUsed: string | null = existing.provision_id
        ? String(existing.provision_id)
        : cleanText(body.provision_id, 64);
      let provisionMovementId: string | null = existing.provision_movement_id
        ? String(existing.provision_movement_id)
        : null;

      const paymentMethod = cleanText(body.payment_method, 24) || String(existing.payment_method || 'cash');

      if (nextStatus === 'COMPLETED') {
        // Deduct tracked repair parts through one ordered valuation batch.
        const trackedPartLines = allLineInputs.filter(
          (line) =>
            line.line_type === 'PART' &&
            line.deduct_stock &&
            line.sku_id &&
            line.qty > 0 &&
            existingWarrantySkuIds.has(line.sku_id)
        );
        if (trackedPartLines.length > 0) {
          try {
            const issueBatch = await issueSkuStockForOperations(env.DB, {
              businessId,
              branchId,
              warehouseId: 'default',
              issueDate: actionDate,
              actorUid,
              nowIso,
              operations: trackedPartLines.map((line) => ({
                skuId: line.sku_id!,
                qty: line.qty,
                issueId: `${repairId}:${line.sku_id}`,
                lotOrSerial: existing.serial_no ? String(existing.serial_no) : null,
              })),
            });
            stmts.push(...issueBatch.persist_statements);
          } catch (err) {
            rethrowDomainError(err);
          }
        }

        let remainingPartsCost = totals.parts_cost_minor;
        let remainingLabourCost = totals.labour_cost_minor;

        if (isWarrantyCovered && remainingPartsCost + remainingLabourCost > 0) {
          // Post warranty repair cost through Prompt 13 provisions if active warranty provision exists
          if (remainingPartsCost > 0) {
            const partUtil = await applyPrompt13ProvisionUtilisation({
              db: env.DB,
              businessId,
              branchId,
              legalEntityId,
              provisionId: provisionIdUsed,
              amountMinor: remainingPartsCost,
              counterpartAccountCode: '1300',
              movementDate: actionDate,
              memo: `Warranty repair parts (${existing.ticket_no})`,
              actorUid,
              nowIso,
              idempotencyKey: `${idempotencyKey}:prov_parts`,
            });
            if (partUtil.utilised_minor > 0) {
              stmts.push(...partUtil.statements);
              remainingPartsCost -= partUtil.utilised_minor;
              provisionIdUsed = partUtil.provision_id;
              provisionMovementId = partUtil.movement_id;
              costJournalId = costJournalId || partUtil.journal_id;
            }
          }

          if (remainingLabourCost > 0) {
            const labourUtil = await applyPrompt13ProvisionUtilisation({
              db: env.DB,
              businessId,
              branchId,
              legalEntityId,
              provisionId: provisionIdUsed,
              amountMinor: remainingLabourCost,
              counterpartAccountCode: '2210',
              movementDate: actionDate,
              memo: `Warranty repair labour (${existing.ticket_no})`,
              actorUid,
              nowIso,
              idempotencyKey: `${idempotencyKey}:prov_labour`,
            });
            if (labourUtil.utilised_minor > 0) {
              stmts.push(...labourUtil.statements);
              remainingLabourCost -= labourUtil.utilised_minor;
              provisionIdUsed = labourUtil.provision_id;
              provisionMovementId = provisionMovementId || labourUtil.movement_id;
              costJournalId = costJournalId || labourUtil.journal_id;
            }
          }
        }

        if (remainingPartsCost > 0 || remainingLabourCost > 0) {
          const costEntry = buildRepairCostJournalEntry({
            journalId: nextId('j_repc'),
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: branchId,
            entry_date: actionDate,
            repair_order_id: repairId,
            ticket_no: String(existing.ticket_no),
            is_warranty_covered: isWarrantyCovered,
            parts_cost_minor: remainingPartsCost,
            labour_cost_minor: remainingLabourCost,
            created_by: actorUid,
            created_at: nowIso,
          });
          if (costEntry) {
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              toPostingInput(costEntry),
              `${idempotencyKey}:cost`
            );
            costJournalId = posted.journal_id;
            stmts.push(...posted.statements);
          }
        }

        if (!isWarrantyCovered && totals.total_charge_minor > 0) {
          const revEntry = buildRepairRevenueJournalEntry({
            journalId: nextId('j_repr'),
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: branchId,
            entry_date: actionDate,
            repair_order_id: repairId,
            ticket_no: String(existing.ticket_no),
            payment_method: paymentMethod,
            parts_charge_minor: totals.parts_charge_minor,
            labour_charge_minor: totals.labour_charge_minor,
            tax_minor: totals.tax_minor,
            created_by: actorUid,
            created_at: nowIso,
          });
          if (revEntry) {
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              toPostingInput(revEntry),
              `${idempotencyKey}:rev`
            );
            revenueJournalId = posted.journal_id;
            stmts.push(...posted.statements);
          }
        }
      }

      stmts.push(
        env.DB.prepare(
          `UPDATE repair_orders
           SET status = ?,
               diagnosis_notes = COALESCE(?, diagnosis_notes),
               technician_name = COALESCE(?, technician_name),
               is_warranty_covered = ?,
               provision_id = ?,
               parts_cost_minor = ?,
               labour_cost_minor = ?,
               parts_charge_minor = ?,
               labour_charge_minor = ?,
               tax_minor = ?,
               total_charge_minor = ?,
               payment_method = ?,
               completed_date = CASE WHEN ? = 'COMPLETED' THEN ? ELSE completed_date END,
               cost_journal_id = COALESCE(?, cost_journal_id),
               revenue_journal_id = COALESCE(?, revenue_journal_id),
               provision_movement_id = COALESCE(?, provision_movement_id),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          nextStatus,
          cleanText(body.diagnosis_notes, 300),
          cleanText(body.technician_name, 80),
          isWarrantyCovered ? 1 : 0,
          provisionIdUsed,
          totals.parts_cost_minor,
          totals.labour_cost_minor,
          totals.parts_charge_minor,
          totals.labour_charge_minor,
          totals.tax_minor,
          totals.total_charge_minor,
          paymentMethod,
          nextStatus,
          actionDate,
          costJournalId,
          revenueJournalId,
          provisionMovementId,
          nowIso,
          businessId,
          branchId,
          repairId
        )
      );

      if (existing.serial_unit_id && (nextStatus === 'COMPLETED' || nextStatus === 'CANCELLED')) {
        const restoreStatus = existing.sale_id ? 'SOLD' : 'RETURNED';
        stmts.push(
          env.DB.prepare(
            `UPDATE item_serial_units
             SET status = CASE WHEN sale_id IS NOT NULL THEN 'SOLD' ELSE ? END, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ? AND status = 'MAINTENANCE'`
          ).bind(restoreStatus, nowIso, businessId, branchId, String(existing.serial_unit_id))
        );
      }

      const resultPayload = {
        repair_order_id: repairId,
        status: nextStatus,
        cost_journal_id: costJournalId,
        revenue_journal_id: revenueJournalId,
        provision_id: provisionIdUsed,
        provision_movement_id: provisionMovementId,
        total_charge_minor: totals.total_charge_minor,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'repair_orders',
          repairId,
          resultPayload,
          nowIso
        )
      );

      try {
        await runBatches(env.DB, stmts);
      } catch (err) {
        rethrowDomainError(err);
      }

      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload });
    });

    // 7. Refurbished Stock Grading
    router.post('/api/v2/warranty/refurbish', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const serialUnitId = cleanText(body.serial_unit_id, 64);
      const grade = String(body.condition_grade || 'GRADE_B').trim().toUpperCase() as RefurbConditionGrade;
      if (!serialUnitId || !VALID_REFURB_GRADES.has(grade)) {
        throw new GuardError(400, 'INVALID_REFURB_INPUT', 'Valid serial_unit_id and condition_grade are required.');
      }

      const serialRow = await env.DB
        .prepare('SELECT * FROM item_serial_units WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, serialUnitId)
        .first<Record<string, unknown>>();
      if (!serialRow || String(serialRow.branch_id || 'main') !== branchId) {
        throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Serial unit not found in this branch.');
      }
      await assertWarrantySkuBranchIfExists(env.DB, businessId, String(serialRow.sku_id || ''), branchId);
      const repairOrderId = cleanText(body.repair_order_id, 64);
      if (repairOrderId) {
        const repairOrder = await assertWarrantyResourceBranch(env.DB, businessId, 'repair_orders', repairOrderId, branchId);
        if (repairOrder.serial_unit_id && String(repairOrder.serial_unit_id) !== serialUnitId) {
          throw new GuardError(404, 'REPAIR_ORDER_NOT_FOUND', 'Repair order does not belong to this serial unit.');
        }
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const gradingDate = cleanIsoDate(body.grading_date, todayIsoDate());

      await Promise.all([
        ensureWarrantyCoaAccounts(env.DB, businessId),
        ensureWarrantyDefaultsSeeded(env.DB, businessId, actorUid),
      ]);
      const rules = await fetchWarrantyRules(env.DB, businessId, branchId);

      const originalCostMinor = Math.max(
        0,
        cleanInt(body.original_cost_minor, Number(serialRow.unit_cost_minor || 0))
      );
      const refurbCostMinor = Math.max(0, cleanInt(body.refurb_cost_minor, 0));
      const metrics = computeRefurbGradingMetrics({
        condition_grade: grade,
        original_cost_minor: originalCostMinor,
        refurb_cost_minor: refurbCostMinor,
        assessed_value_minor:
          body.assessed_value_minor !== undefined && body.assessed_value_minor !== null
            ? cleanInt(body.assessed_value_minor, 0)
            : null,
        resale_price_minor:
          body.resale_price_minor !== undefined && body.resale_price_minor !== null
            ? cleanInt(body.resale_price_minor, 0)
            : null,
        rules,
        asOfDate: gradingDate,
        branchId,
      });

      const gradingId = nextId('rfb');
      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      if (metrics.write_down_minor > 0) {
        const entry = buildRefurbGradingJournalEntry({
          journalId: nextId('j_rfb'),
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          entry_date: gradingDate,
          grading_id: gradingId,
          serial_no: String(serialRow.serial_no),
          condition_grade: grade,
          write_down_minor: metrics.write_down_minor,
          created_by: actorUid,
          created_at: nowIso,
        });
        if (entry) {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            toPostingInput(entry),
            `${idempotencyKey}:j`
          );
          journalId = posted.journal_id;
          stmts.push(...posted.statements);
        }
      }

      const nextSerialStatus = grade === 'SALVAGE' ? 'WRITTEN_OFF' : 'IN_STOCK';
      stmts.push(
        env.DB.prepare(
          `INSERT INTO refurbished_gradings (
            id, business_id, branch_id, legal_entity_id, serial_unit_id, serial_no,
            sku_id, item_name, repair_order_id, condition_grade, grading_date,
            inspector_name, checklist_notes, original_cost_minor, refurb_cost_minor,
            assessed_value_minor, resale_price_minor, write_down_minor, journal_id,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          gradingId,
          businessId,
          branchId,
          legalEntityId,
          serialUnitId,
          String(serialRow.serial_no),
          String(serialRow.sku_id),
          String(serialRow.item_name || serialRow.sku_id),
          repairOrderId,
          grade,
          gradingDate,
          cleanText(body.inspector_name, 80),
          cleanText(body.checklist_notes, 240),
          originalCostMinor,
          refurbCostMinor,
          metrics.assessed_value_minor,
          metrics.resale_price_minor,
          metrics.write_down_minor,
          journalId,
          idempotencyKey,
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE item_serial_units
           SET condition_grade = ?, refurb_grade = ?, refurb_cost_minor = ?,
               unit_cost_minor = ?, resale_price_minor = ?, status = ?,
               sale_id = CASE WHEN ? = 'IN_STOCK' THEN NULL ELSE sale_id END,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          grade,
          grade,
          refurbCostMinor,
          metrics.assessed_value_minor,
          metrics.resale_price_minor,
          nextSerialStatus,
          nextSerialStatus,
          nowIso,
          businessId,
          branchId,
          serialUnitId
        )
      );

      const resultPayload = {
        grading_id: gradingId,
        condition_grade: grade,
        assessed_value_minor: metrics.assessed_value_minor,
        resale_price_minor: metrics.resale_price_minor,
        write_down_minor: metrics.write_down_minor,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'refurbished_gradings',
          gradingId,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    // 8. Warranty / Repair Replacement Tracking
    router.post('/api/v2/warranty/replacements', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const origId = cleanText(body.original_serial_unit_id, 64);
      const repId = cleanText(body.replacement_serial_unit_id, 64);
      if (!origId || !repId || origId === repId) {
        throw new GuardError(
          400,
          'INVALID_REPLACEMENT',
          'Distinct original_serial_unit_id and replacement_serial_unit_id are required.'
        );
      }

      const [origRow, repRow] = await Promise.all([
        env.DB
          .prepare('SELECT * FROM item_serial_units WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, origId)
          .first<Record<string, unknown>>(),
        env.DB
          .prepare('SELECT * FROM item_serial_units WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, repId)
          .first<Record<string, unknown>>(),
      ]);

      if (
        !origRow || !repRow ||
        String(origRow.branch_id || 'main') !== branchId ||
        String(repRow.branch_id || 'main') !== branchId
      ) {
        throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Original or replacement serial unit not found in this branch.');
      }
      await assertWarrantySkuBranchIfExists(env.DB, businessId, String(origRow.sku_id || ''), branchId);
      await assertWarrantySkuBranchIfExists(env.DB, businessId, String(repRow.sku_id || ''), branchId);
      const warrantyId = cleanText(body.warranty_registration_id, 64);
      const repairOrderId = cleanText(body.repair_order_id, 64);
      let provisionId = cleanText(body.provision_id, 64);
      if (warrantyId) {
        const warranty = await assertWarrantyResourceBranch(env.DB, businessId, 'warranty_registrations', warrantyId, branchId);
        if (String(warranty.serial_unit_id) !== origId) {
          throw new GuardError(404, 'WARRANTY_NOT_FOUND', 'Warranty registration does not belong to the original serial unit.');
        }
      }
      if (repairOrderId) {
        const repair = await assertWarrantyResourceBranch(env.DB, businessId, 'repair_orders', repairOrderId, branchId);
        if (repair.serial_unit_id && String(repair.serial_unit_id) !== origId) {
          throw new GuardError(404, 'REPAIR_ORDER_NOT_FOUND', 'Repair order does not belong to the original serial unit.');
        }
      }
      if (provisionId) await assertWarrantyResourceBranch(env.DB, businessId, 'provisions', provisionId, branchId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });
      if (String(repRow.status) !== 'IN_STOCK') {
        throw new GuardError(
          409,
          'REPLACEMENT_NOT_IN_STOCK',
          `Replacement serial ${repRow.serial_no} must be IN_STOCK (currently ${repRow.status}).`
        );
      }

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const replacementDate = cleanIsoDate(body.replacement_date, todayIsoDate());
      const dispositionRaw = String(body.defective_disposition || 'RETURNED').trim().toUpperCase();
      const disposition: 'RETURNED' | 'MAINTENANCE' | 'WRITTEN_OFF' = ['RETURNED', 'MAINTENANCE', 'WRITTEN_OFF'].includes(dispositionRaw)
        ? (dispositionRaw as 'RETURNED' | 'MAINTENANCE' | 'WRITTEN_OFF')
        : 'RETURNED';
      const replacementReason = cleanText(body.replacement_reason, 240) || 'Warranty hardware swap-out';
      const replacementCostMinor = Math.max(
        0,
        cleanInt(body.replacement_cost_minor, Number(repRow.unit_cost_minor || 0))
      );
      await ensureWarrantyCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];
      let provisionMovementId: string | null = null;
      let journalId: string | null = null;

      if (replacementCostMinor > 0) {
        const util = await applyPrompt13ProvisionUtilisation({
          db: env.DB,
          businessId,
          branchId,
          legalEntityId,
          provisionId,
          amountMinor: replacementCostMinor,
          counterpartAccountCode: '1300',
          movementDate: replacementDate,
          memo: `Warranty replacement ${origRow.serial_no} -> ${repRow.serial_no}`,
          actorUid,
          nowIso,
          idempotencyKey: `${idempotencyKey}:prov`,
        });

        stmts.push(...util.statements);
        provisionId = util.provision_id || provisionId;
        provisionMovementId = util.movement_id;
        journalId = util.journal_id;

        const remainder = replacementCostMinor - util.utilised_minor;
        if (remainder > 0) {
          const entry = buildWarrantyReplacementJournalEntry({
            journalId: nextId('j_wrep'),
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: branchId,
            entry_date: replacementDate,
            replacement_id: idempotencyKey,
            original_serial_no: String(origRow.serial_no),
            replacement_serial_no: String(repRow.serial_no),
            replacement_cost_minor: remainder,
            created_by: actorUid,
            created_at: nowIso,
          });
          if (entry) {
            const posted = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              toPostingInput(entry),
              `${idempotencyKey}:j`
            );
            journalId = journalId || posted.journal_id;
            stmts.push(...posted.statements);
          }
        }
      }

      const replacementRecordId = nextId('wrep');
      stmts.push(
        env.DB.prepare(
          `INSERT INTO warranty_replacements (
            id, business_id, branch_id, legal_entity_id, warranty_registration_id,
            repair_order_id, original_serial_unit_id, original_serial_no,
            replacement_serial_unit_id, replacement_serial_no, sku_id, item_name,
            replacement_date, replacement_reason, replacement_cost_minor,
            defective_disposition, provision_id, provision_movement_id, journal_id,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          replacementRecordId,
          businessId,
          branchId,
          legalEntityId,
          warrantyId,
          repairOrderId,
          origId,
          String(origRow.serial_no),
          repId,
          String(repRow.serial_no),
          String(repRow.sku_id),
          String(repRow.item_name || repRow.sku_id),
          replacementDate,
          replacementReason,
          replacementCostMinor,
          disposition,
          provisionId,
          provisionMovementId,
          journalId,
          idempotencyKey,
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE item_serial_units SET status = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(disposition, nowIso, businessId, branchId, origId),
        env.DB.prepare(
          `UPDATE item_serial_units
           SET status = 'SOLD',
               sale_id = ?,
               receipt_no = ?,
               sale_date = ?,
               customer_id = ?,
               customer_name = ?,
               customer_phone = ?,
               replacement_for_serial_id = ?,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          origRow.sale_id || null,
          origRow.receipt_no || null,
          replacementDate,
          origRow.customer_id || null,
          origRow.customer_name || null,
          origRow.customer_phone || null,
          origId,
          nowIso,
          businessId,
          branchId,
          repId
        )
      );

      if (warrantyId) {
        stmts.push(
          env.DB.prepare(
            `UPDATE warranty_registrations
             SET status = 'REPLACED', serial_unit_id = ?, serial_no = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(repId, String(repRow.serial_no), nowIso, businessId, branchId, warrantyId)
        );
      }

      const resultPayload = {
        replacement_id: replacementRecordId,
        original_serial_unit_id: origId,
        replacement_serial_unit_id: repId,
        provision_id: provisionId,
        provision_movement_id: provisionMovementId,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'warranty_replacements',
          replacementRecordId,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    // 9. Supplier Warranty Claims & Expected Recoveries
    router.post('/api/v2/warranty/supplier-claims', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));

      const supplierName = cleanText(body.supplier_name, 120);
      const itemName = cleanText(body.item_name, 140);
      const defectSummary = cleanText(body.defect_summary, 300);
      if (!supplierName || !itemName || !defectSummary) {
        throw new GuardError(
          400,
          'MISSING_CLAIM_FIELDS',
          'supplier_name, item_name, and defect_summary are required.'
        );
      }

      const serialUnitId = cleanText(body.serial_unit_id, 64);
      const warrantyId = cleanText(body.warranty_registration_id, 64);
      const repairOrderId = cleanText(body.repair_order_id, 64);
      const skuId = cleanText(body.sku_id, 64);
      const supplierId = cleanText(body.supplier_id, 64);
      if (serialUnitId) {
        await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', serialUnitId, branchId);
      } else {
        const serialNo = cleanText(body.serial_no, 80);
        if (serialNo) {
          const serial = await env.DB.prepare('SELECT branch_id FROM item_serial_units WHERE business_id = ? AND serial_no = ? LIMIT 1')
            .bind(businessId, serialNo).first<{ branch_id: string | null }>();
          if (serial && String(serial.branch_id || 'main') !== branchId) {
            throw new GuardError(404, 'SERIAL_NOT_FOUND', 'Serial unit not found in this branch.');
          }
        }
      }
      if (warrantyId) {
        const warranty = await assertWarrantyResourceBranch(env.DB, businessId, 'warranty_registrations', warrantyId, branchId);
        if (warranty.serial_unit_id) await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', String(warranty.serial_unit_id), branchId);
        if (serialUnitId && String(warranty.serial_unit_id) !== serialUnitId) {
          throw new GuardError(404, 'WARRANTY_NOT_FOUND', 'Warranty registration does not belong to the selected serial unit.');
        }
      }
      if (repairOrderId) {
        const repair = await assertWarrantyResourceBranch(env.DB, businessId, 'repair_orders', repairOrderId, branchId);
        if (repair.serial_unit_id) await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', String(repair.serial_unit_id), branchId);
        if (serialUnitId && repair.serial_unit_id && String(repair.serial_unit_id) !== serialUnitId) {
          throw new GuardError(404, 'REPAIR_ORDER_NOT_FOUND', 'Repair order does not belong to the selected serial unit.');
        }
      }
      await assertWarrantySkuBranchIfExists(env.DB, businessId, skuId, branchId);
      await assertWarrantySupplierBranchIfExists(env.DB, businessId, supplierId, branchId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const claimDate = cleanIsoDate(body.claim_date, todayIsoDate());
      const expectedMinor = Math.max(0, cleanInt(body.expected_recovery_minor, 0));
      const recognizeReceivable = body.recognize_receivable !== false && expectedMinor > 0;
      const claimId = nextId('sclaim');
      const rmaNo = cleanText(body.rma_no, 48) || genDocNo('SRMA');
      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      await ensureWarrantyCoaAccounts(env.DB, businessId);
      const stmts: D1Statement[] = [];
      let submitJournalId: string | null = null;

      if (recognizeReceivable) {
        const entry = buildSupplierClaimSubmissionJournalEntry({
          journalId: nextId('j_sc'),
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          entry_date: claimDate,
          claim_id: claimId,
          rma_no: rmaNo,
          supplier_name: supplierName,
          expected_recovery_minor: expectedMinor,
          created_by: actorUid,
          created_at: nowIso,
        });
        if (entry) {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            toPostingInput(entry),
            `${idempotencyKey}:sub`
          );
          submitJournalId = posted.journal_id;
          stmts.push(...posted.statements);
        }
      }

      stmts.push(
        env.DB.prepare(
          `INSERT INTO supplier_warranty_claims (
            id, business_id, branch_id, legal_entity_id, rma_no, supplier_id, supplier_name,
            serial_unit_id, serial_no, sku_id, item_name, warranty_registration_id, repair_order_id,
            claim_date, defect_summary, expected_recovery_minor, status, submit_journal_id,
            notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', ?, ?, ?, ?, ?, ?)`
        ).bind(
          claimId,
          businessId,
          branchId,
          legalEntityId,
          rmaNo,
          supplierId,
          supplierName,
          serialUnitId,
          cleanText(body.serial_no, 80),
          skuId,
          itemName,
          warrantyId,
          repairOrderId,
          claimDate,
          defectSummary,
          expectedMinor,
          submitJournalId,
          cleanText(body.notes, 240),
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        )
      );

      const resultPayload = {
        claim_id: claimId,
        rma_no: rmaNo,
        expected_recovery_minor: expectedMinor,
        submit_journal_id: submitJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'supplier_warranty_claims',
          claimId,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
    });

    router.post('/api/v2/warranty/supplier-claims/:id/settle', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const claimId = String(params.id || '').trim();
      const requestKey = requireIdempotencyKey(request, body);

      const claim = await env.DB
        .prepare('SELECT * FROM supplier_warranty_claims WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, claimId)
        .first<Record<string, unknown>>();
      if (!claim) {
        throw new GuardError(404, 'CLAIM_NOT_FOUND', `Supplier warranty claim ${claimId} not found.`);
      }
      const curStatus = String(claim.status);
      if (curStatus === 'SETTLED' || curStatus === 'WRITTEN_OFF') {
        throw new GuardError(409, 'CLAIM_CLOSED', `Claim ${claim.rma_no} is already ${curStatus}.`);
      }

      const branchId = resolveBranchId(ctx, claim.branch_id);
      const legalEntityId = String(claim.legal_entity_id || resolveLegalEntityId(ctx, branchId));
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requestKey);
      if (claim.serial_unit_id) await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', String(claim.serial_unit_id), branchId);
      if (claim.warranty_registration_id) {
        const warranty = await assertWarrantyResourceBranch(env.DB, businessId, 'warranty_registrations', String(claim.warranty_registration_id), branchId);
        if (warranty.serial_unit_id) await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', String(warranty.serial_unit_id), branchId);
        if (claim.serial_unit_id && String(warranty.serial_unit_id) !== String(claim.serial_unit_id)) {
          throw new GuardError(404, 'WARRANTY_NOT_FOUND', 'Claim warranty does not belong to its serial unit.');
        }
      }
      if (claim.repair_order_id) {
        const repair = await assertWarrantyResourceBranch(env.DB, businessId, 'repair_orders', String(claim.repair_order_id), branchId);
        if (repair.serial_unit_id) await assertWarrantyResourceBranch(env.DB, businessId, 'item_serial_units', String(repair.serial_unit_id), branchId);
        if (claim.serial_unit_id && repair.serial_unit_id && String(repair.serial_unit_id) !== String(claim.serial_unit_id)) {
          throw new GuardError(404, 'REPAIR_ORDER_NOT_FOUND', 'Claim repair order does not belong to its serial unit.');
        }
      }
      if (claim.supplier_id) await assertWarrantySupplierBranchIfExists(env.DB, businessId, String(claim.supplier_id), branchId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const method = String(body.settlement_method || 'CREDIT_NOTE').trim().toUpperCase() as SupplierClaimSettlementMethod;
      if (!['CREDIT_NOTE', 'CASH_REFUND', 'REPLACEMENT_UNIT'].includes(method)) {
        throw new GuardError(400, 'INVALID_METHOD', 'settlement_method must be CREDIT_NOTE, CASH_REFUND, or REPLACEMENT_UNIT.');
      }

      const recoveredNowMinor = Math.max(0, cleanInt(body.recovered_minor, 0));
      const writeOffNowMinor = Math.max(0, cleanInt(body.written_off_minor, 0));
      if (recoveredNowMinor === 0 && writeOffNowMinor === 0) {
        throw new GuardError(400, 'ZERO_SETTLEMENT', 'recovered_minor or written_off_minor must be positive.');
      }

      const expectedTotal = Number(claim.expected_recovery_minor || 0);
      const prevRecovered = Number(claim.recovered_minor || 0);
      const prevWrittenOff = Number(claim.written_off_minor || 0);
      const outstanding = Math.max(0, expectedTotal - prevRecovered - prevWrittenOff);

      const settledDate = cleanIsoDate(body.settled_date, todayIsoDate());
      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const settlementAccountCode = cleanText(body.settlement_account_code, 16) || undefined;

      await ensureWarrantyCoaAccounts(env.DB, businessId);
      const entry = buildSupplierClaimSettlementJournalEntry({
        journalId: nextId('j_scs'),
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        entry_date: settledDate,
        claim_id: claimId,
        rma_no: String(claim.rma_no),
        settlement_method: method,
        settlement_account_code: settlementAccountCode,
        recovered_minor: recoveredNowMinor,
        expected_outstanding_minor: outstanding,
        written_off_minor: writeOffNowMinor,
        had_receivable_recognized: Boolean(claim.submit_journal_id),
        created_by: actorUid,
        created_at: nowIso,
      });

      const stmts: D1Statement[] = [];
      let settlementJournalId: string | null = null;
      if (entry) {
        const posted = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          toPostingInput(entry),
          `${idempotencyKey}:settle`
        );
        settlementJournalId = posted.journal_id;
        stmts.push(...posted.statements);
      }

      const totalRecovered = prevRecovered + recoveredNowMinor;
      const totalWrittenOff = prevWrittenOff + writeOffNowMinor;
      const remainingExpected = Math.max(0, expectedTotal - totalRecovered - totalWrittenOff);
      const nextStatus =
        totalRecovered === 0 && totalWrittenOff > 0
          ? 'WRITTEN_OFF'
          : remainingExpected === 0 || Boolean(body.close_claim)
          ? 'SETTLED'
          : 'PARTIAL_RECOVERY';

      stmts.push(
        env.DB.prepare(
          `UPDATE supplier_warranty_claims
           SET recovered_minor = ?,
               written_off_minor = ?,
               approved_recovery_minor = MAX(approved_recovery_minor, ?),
               settlement_method = ?,
               settlement_account_code = ?,
               settled_date = ?,
               status = ?,
               settlement_journal_id = COALESCE(?, settlement_journal_id),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          totalRecovered,
          totalWrittenOff,
          totalRecovered,
          method,
          settlementAccountCode || null,
          settledDate,
          nextStatus,
          settlementJournalId,
          nowIso,
          businessId,
          branchId,
          claimId
        )
      );

      const resultPayload = {
        claim_id: claimId,
        status: nextStatus,
        recovered_minor: totalRecovered,
        written_off_minor: totalWrittenOff,
        settlement_journal_id: settlementJournalId,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'supplier_warranty_claims',
          claimId,
          resultPayload,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse({ ok: true, business_id: businessId, ...resultPayload });
    });

    // 10. Post / Sync Warranty Provisions directly through Prompt 13 Provisions Feature
    router.post('/api/v2/warranty/provisions/sync', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = warrantyIdempotencyKey(branchId, requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const effectiveDate = cleanIsoDate(body.effective_date, todayIsoDate());

      await Promise.all([
        ensureWarrantyCoaAccounts(env.DB, businessId),
        ensureWarrantyDefaultsSeeded(env.DB, businessId, actorUid),
      ]);

      const [ds, closeRules] = await Promise.all([
        fetchWarrantyDataset(env.DB, businessId, branchId, effectiveDate),
        fetchCloseRules(env.DB, businessId),
      ]);

      const probRule = resolveEffectiveWarrantyRule(
        ds.rules,
        'PROVISION_PROBABILITY_BPS',
        effectiveDate,
        branchId
      );
      const probabilityBps = Math.max(
        0,
        Math.min(10_000, cleanInt(body.probability_bps, probRule?.value_int ?? 7500))
      );

      const deltaFromReport = ds.reports.warranty_liability_estimate.suggested_provision_adjustment_minor;
      const requestedMinor =
        body.amount_minor !== undefined && body.amount_minor !== null && body.amount_minor !== ''
          ? Math.trunc(Number(body.amount_minor))
          : deltaFromReport;

      if (requestedMinor === 0) {
        throw new GuardError(
          400,
          'NO_PROVISION_DELTA',
          'Estimated warranty liability already matches current active provisions (0 delta).'
        );
      }

      const stmts: D1Statement[] = [];

      if (requestedMinor > 0) {
        // CREATE a new Prompt 13 provision entry
        const provisionId = nextId('prov');
        const movementId = nextId('pmov');
        const title =
          cleanText(body.title, 120) ||
          `Warranty Liability Provision (${effectiveDate})`;
        const plan = buildWarrantyProvisionPostingPlan({
          mode: 'CREATE',
          provisionId,
          movementId,
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          title,
          probability_bps: probabilityBps,
          amount_minor: requestedMinor,
          movement_date: effectiveDate,
          memo: `Warranty liability provision: ${title}`,
          closeRules,
          created_by: actorUid,
          created_at: nowIso,
        });

        let journalId: string | null = null;
        if (plan.journalInput) {
          const posted = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            plan.journalInput,
            `${idempotencyKey}:create`
          );
          journalId = posted.journal_id;
          stmts.push(...posted.statements);
        }

        const status = plan.recognized_on_balance_sheet ? 'ACTIVE' : 'DISCLOSED_ONLY';
        const initialMinor = plan.recognized_on_balance_sheet ? requestedMinor : 0;

        stmts.push(
          env.DB.prepare(
            `INSERT INTO provisions (
              id, business_id, legal_entity_id, branch_id, kind, title, category,
              probability_bps, provision_account_code, expense_account_code,
              initial_minor, utilised_minor, released_minor, remaining_minor,
              effective_date, status, create_journal_id, notes, verification_status,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'PROVISION', ?, 'Warranty', ?, '2450', '5230', ?, 0, 0, ?, ?, ?, ?, ?, 'NEEDS_VERIFICATION', ?, ?, ?, ?)`
          ).bind(
            provisionId,
            businessId,
            legalEntityId,
            branchId,
            title,
            probabilityBps,
            requestedMinor,
            initialMinor,
            effectiveDate,
            status,
            journalId,
            `Synced from Warranty Liability Estimate (${ds.reports.warranty_liability_estimate.active_warranties_count} active warranties)`,
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `INSERT INTO provision_movements (
              id, business_id, provision_id, movement_type, amount_minor,
              counterpart_account_code, movement_date, journal_id, idempotency_key,
              memo, created_by, created_at
            ) VALUES (?, ?, ?, 'CREATE', ?, '5230', ?, ?, ?, ?, ?, ?)`
          ).bind(
            movementId,
            businessId,
            provisionId,
            requestedMinor,
            effectiveDate,
            journalId,
            idempotencyKey,
            plan.recognized_on_balance_sheet
              ? 'Recognized Warranty Provision (2450)'
              : 'Disclosed Only (Warranty)',
            actorUid,
            nowIso
          )
        );

        const resultPayload = {
          action: 'CREATE',
          provision_id: provisionId,
          status,
          recognized_on_balance_sheet: plan.recognized_on_balance_sheet,
          amount_minor: requestedMinor,
          journal_id: journalId,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'provisions',
            provisionId,
            resultPayload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse({ ok: true, business_id: businessId, ...resultPayload }, 201);
      } else {
        // RELEASE excess warranty provision via Prompt 13
        const releaseTarget = Math.abs(requestedMinor);
        const activeProv = ds.provisions.find(
          (p) => p.status === 'ACTIVE' && Number(p.remaining_minor || 0) > 0
        );
        if (!activeProv) {
          throw new GuardError(
            409,
            'NO_ACTIVE_PROVISION',
            'No active warranty provision available to release.'
          );
        }
        const releaseAmt = Math.min(releaseTarget, Math.trunc(Number(activeProv.remaining_minor || 0)));
        const movementId = nextId('pmov');
        const plan = buildWarrantyProvisionPostingPlan({
          mode: 'RELEASE',
          provisionId: activeProv.id,
          movementId,
          business_id: businessId,
          legal_entity_id: activeProv.legal_entity_id || legalEntityId,
          branch_id: activeProv.branch_id || branchId,
          title: activeProv.title,
          probability_bps: activeProv.probability_bps,
          amount_minor: releaseAmt,
          remaining_minor: Number(activeProv.remaining_minor || 0),
          movement_date: effectiveDate,
          counterpart_account_code: activeProv.expense_account_code || '5230',
          memo: `Release excess warranty provision (${effectiveDate})`,
          created_by: actorUid,
          created_at: nowIso,
        });
        const posted = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          plan.journalInput!,
          `${idempotencyKey}:release`
        );
        const newRem = Math.trunc(Number(activeProv.remaining_minor || 0)) - releaseAmt;
        const nextStatus = newRem === 0 ? 'RELEASED' : 'ACTIVE';

        stmts.push(
          ...posted.statements,
          env.DB.prepare(
            `UPDATE provisions
             SET released_minor = released_minor + ?,
                 remaining_minor = remaining_minor - ?,
                 status = ?,
                 updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ? AND remaining_minor >= ?`
          ).bind(releaseAmt, releaseAmt, nextStatus, nowIso, businessId, branchId, activeProv.id, releaseAmt),
          env.DB.prepare(
            `INSERT INTO provision_movements (
              id, business_id, provision_id, movement_type, amount_minor,
              counterpart_account_code, movement_date, journal_id, idempotency_key,
              memo, created_by, created_at
            ) VALUES (?, ?, ?, 'RELEASE', ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            movementId,
            businessId,
            activeProv.id,
            releaseAmt,
            activeProv.expense_account_code || '5230',
            effectiveDate,
            posted.journal_id,
            idempotencyKey,
            'Excess warranty provision released via Warranty Liability Estimate',
            actorUid,
            nowIso
          )
        );

        const resultPayload = {
          action: 'RELEASE',
          provision_id: activeProv.id,
          status: nextStatus,
          amount_minor: releaseAmt,
          journal_id: posted.journal_id,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'provisions',
            activeProv.id,
            resultPayload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse({ ok: true, business_id: businessId, ...resultPayload });
      }
    });
  },
};
