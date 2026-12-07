import {
  CONSIGNMENT_OUT_ASSET_CODE,
  CONSIGNOR_PAYABLE_CODE,
  GOODS_IN_TRANSIT_CODE,
  INVENTORY_GAIN_RECOVERY_CODE,
  INVENTORY_IMPAIRMENT_EXPENSE_CODE,
  INVENTORY_WRITEDOWN_EXPENSE_CODE,
  isValidIsoDate,
  LANDED_COST_CLEARING_CODE,
  makeJournalId,
  OWNER_CAPITAL_CODE,
  PURCHASE_PRICE_VARIANCE_CODE,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import {
  buildBalancedJournalEntry,
  computeWeightedAverageCost,
} from '../erpAccounting.ts';
import { kesToMinor, minorToKes } from '../migration/normalizeVendorState.ts';
import type { ErpCurrencyCode, JournalEntryRecord } from '../types.ts';

export type InventoryValuationMethod =
  | 'WEIGHTED_AVERAGE'
  | 'FIFO'
  | 'MOVING_AVERAGE'
  | 'SPECIFIC_IDENTIFICATION'
  | 'STANDARD_COST';

export const DEFAULT_INVENTORY_VALUATION_METHOD: InventoryValuationMethod =
  'WEIGHTED_AVERAGE';

export const INVENTORY_VALUATION_METHODS: readonly InventoryValuationMethod[] = [
  'WEIGHTED_AVERAGE',
  'FIFO',
  'MOVING_AVERAGE',
  'SPECIFIC_IDENTIFICATION',
  'STANDARD_COST',
] as const;

export type LandedCostBasis = 'VALUE' | 'QTY' | 'WEIGHT' | 'EQUAL';

export type StockAdjustmentReasonCode =
  | 'CYCLE_COUNT_GAIN'
  | 'CYCLE_COUNT_LOSS'
  | 'DAMAGE'
  | 'SPOILAGE_EXPIRY'
  | 'THEFT_SHRINKAGE'
  | 'OPENING_BALANCE'
  | 'REVALUATION'
  | 'OTHER';

export const STOCK_ADJUSTMENT_REASON_CODES: readonly StockAdjustmentReasonCode[] = [
  'CYCLE_COUNT_GAIN',
  'CYCLE_COUNT_LOSS',
  'DAMAGE',
  'SPOILAGE_EXPIRY',
  'THEFT_SHRINKAGE',
  'OPENING_BALANCE',
  'REVALUATION',
  'OTHER',
] as const;

export type InventoryValuationErrorCode =
  | 'INVALID_VALUATION_METHOD'
  | 'INVALID_DATE'
  | 'INVALID_QUANTITY'
  | 'INVALID_AMOUNT'
  | 'INSUFFICIENT_STOCK'
  | 'LOT_NOT_FOUND'
  | 'MISSING_LOT_OR_SERIAL'
  | 'MISSING_STANDARD_COST'
  | 'MISSING_REASON'
  | 'INVALID_ALLOCATION'
  | 'UNBALANCED_JOURNAL';

export class InventoryValuationError extends Error {
  readonly code: InventoryValuationErrorCode;
  readonly status: number;

  constructor(code: InventoryValuationErrorCode, message: string, status = 400) {
    super(message);
    this.name = 'InventoryValuationError';
    this.code = code;
    this.status = status;
  }
}

export interface InventoryValuationPolicyRecord {
  id: string;
  business_id: string;
  category: string; // '*' for business-wide default, or category name
  method: InventoryValuationMethod;
  effective_from: string; // YYYY-MM-DD
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  reason?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InventoryPolicyAuditRecord {
  id: string;
  business_id: string;
  policy_id: string;
  category: string;
  previous_method: InventoryValuationMethod | null;
  new_method: InventoryValuationMethod;
  effective_from: string;
  effective_to?: string | null;
  reason: string;
  changed_by: string;
  changed_at: string;
}

export interface StandardCostRuleRecord {
  id: string;
  business_id: string;
  sku_id: string;
  standard_cost_minor: number;
  effective_from: string; // YYYY-MM-DD
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  reason?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface InventoryCostLayer {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  category: string;
  layer_type: 'FIFO' | 'SPECIFIC_ID' | 'POOL';
  lot_or_serial?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  source_type: string;
  source_id: string;
  receipt_date: string; // YYYY-MM-DD
  seq: number;
  unit_cost_minor: number;
  landed_addon_minor: number;
  original_qty: number;
  remaining_qty: number;
  remaining_value_minor: number;
  status: 'ACTIVE' | 'EXHAUSTED' | 'IMPAIRED';
  created_at: string;
  updated_at: string;
}

export interface SkuValuationState {
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  category: string;
  method: InventoryValuationMethod;
  qty_on_hand: number;
  total_value_minor: number;
  avg_unit_cost_minor: number;
  standard_cost_minor: number | null;
  layers: InventoryCostLayer[];
  next_seq: number;
}

export interface ValuationReceiptInput {
  receipt_id: string;
  receipt_date: string;
  qty: number;
  unit_cost_minor: number;
  landed_addon_minor?: number;
  total_actual_minor?: number;
  lot_or_serial?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  source_type?: string;
  credit_account_code?: string; // e.g. '2010' AP or '1010'/'1020'/'1030' Cash/M-Pesa/Bank
  inventory_account_code?: string; // defaults to '1300'
  ppv_account_code?: string; // defaults to '5110'
  input_vat_minor?: number;
  input_vat_account_code?: string; // defaults to '1350'
  memo?: string;
  created_by?: string;
}

export interface ValuationIssueInput {
  issue_id: string;
  issue_date: string;
  qty: number;
  lot_or_serial?: string | null;
  layer_id?: string | null;
  cogs_account_code?: string; // defaults to '5010'
  inventory_account_code?: string; // defaults to '1300'
  memo?: string;
  created_by?: string;
}

export interface ConsumedLayerDetail {
  layer_id: string;
  lot_or_serial?: string | null;
  qty_consumed: number;
  unit_cost_minor: number;
  value_consumed_minor: number;
  remaining_qty_after: number;
  remaining_value_after_minor: number;
}

export interface ReceiptValuationResult {
  next_state: SkuValuationState;
  received_qty: number;
  actual_total_minor: number;
  inventory_posted_minor: number;
  ppv_minor: number; // >0 unfavorable (Dr 5110), <0 favorable (Cr 5110)
  unit_cost_after_minor: number;
  created_layer: InventoryCostLayer;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
}

export interface IssueValuationResult {
  next_state: SkuValuationState;
  issued_qty: number;
  cogs_minor: number;
  unit_cost_minor: number;
  consumed_layers: ConsumedLayerDetail[];
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
}

export interface LandedCostLineInput {
  line_id: string;
  sku_id: string;
  layer_id?: string;
  qty: number;
  base_value_minor: number;
  weight_kg?: number;
  is_standard_cost?: boolean;
  standard_cost_minor?: number;
}

export interface LandedCostAllocatedLine extends LandedCostLineInput {
  allocated_freight_minor: number;
  allocated_customs_minor: number;
  allocated_handling_minor: number;
  allocated_total_minor: number;
  new_total_value_minor: number;
  new_unit_cost_minor: number;
  ppv_minor: number;
}

export interface LandedCostAllocationResult {
  basis: LandedCostBasis;
  freight_minor: number;
  customs_minor: number;
  handling_minor: number;
  total_landed_minor: number;
  lines: LandedCostAllocatedLine[];
  inventory_capitalized_minor: number;
  ppv_total_minor: number;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
}

export interface NrvWriteDownResult {
  next_state: SkuValuationState;
  carrying_before_minor: number;
  nrv_total_minor: number;
  write_down_minor: number;
  carrying_after_minor: number;
  journal_input: PostingJournalInput | null;
  journal_entry: JournalEntryRecord | null;
}

export interface ImpairmentResult {
  next_state: SkuValuationState;
  carrying_before_minor: number;
  recoverable_amount_minor: number;
  impairment_minor: number;
  carrying_after_minor: number;
  journal_input: PostingJournalInput | null;
  journal_entry: JournalEntryRecord | null;
}

export interface StockAdjustmentResult {
  next_state: SkuValuationState;
  qty_delta: number;
  adjustment_minor: number;
  reason_code: StockAdjustmentReasonCode;
  reason_note: string;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
}

function asIntMinor(val: number, label = 'amount_minor'): number {
  const n = Number(val);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      `${label} must be a finite integer in minor units.`
    );
  }
  return n;
}

function asPositiveQty(val: number, label = 'qty'): number {
  const q = Number(val);
  if (!Number.isFinite(q) || q <= 0) {
    throw new InventoryValuationError('INVALID_QUANTITY', `${label} must be > 0.`);
  }
  return Math.round(q * 1_000_000) / 1_000_000;
}

function roundQty(val: number): number {
  return Math.round(Number(val || 0) * 1_000_000) / 1_000_000;
}

export function assertBalancedViaErpEngine(
  input: PostingJournalInput
): JournalEntryRecord {
  const cleanLines = input.lines.map((l) => ({
    account_code: l.account_code,
    debit_kes: minorToKes(l.debit_minor || 0),
    credit_kes: minorToKes(l.credit_minor || 0),
    line_memo: l.line_memo,
    dimension_tag: l.dimension_tag,
  }));
  const sumDebitMinor = input.lines.reduce(
    (s, l) => s + Math.trunc(Number(l.debit_minor || 0)),
    0
  );
  const sumCreditMinor = input.lines.reduce(
    (s, l) => s + Math.trunc(Number(l.credit_minor || 0)),
    0
  );
  if (sumDebitMinor <= 0 || sumDebitMinor !== sumCreditMinor) {
    throw new InventoryValuationError(
      'UNBALANCED_JOURNAL',
      `Unbalanced inventory journal: debits (${sumDebitMinor}) != credits (${sumCreditMinor}) minor units.`
    );
  }

  return buildBalancedJournalEntry({
    id:
      input.id ||
      `inv_${String(input.source_type || 'ADJ').toLowerCase()}_${input.source_id}`,
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    currency: input.currency || 'KES',
    fx_rate: input.fx_rate || 1,
    created_by: input.created_by,
    created_at: input.created_at,
    lines: cleanLines,
  });
}

export function isValidValuationMethod(
  method: string
): method is InventoryValuationMethod {
  return (INVENTORY_VALUATION_METHODS as readonly string[]).includes(method);
}

/**
 * Effective-dated valuation policy lookup.
 * Precedence: exact category policy on as_of_date -> business-wide ('*') policy -> WEIGHTED_AVERAGE default.
 */
export function resolveEffectiveValuationPolicy(
  policies: readonly InventoryValuationPolicyRecord[],
  opts: {
    business_id: string;
    category?: string | null;
    as_of_date: string;
  }
): {
  method: InventoryValuationMethod;
  scope: 'CATEGORY' | 'BUSINESS' | 'SYSTEM_DEFAULT';
  policy: InventoryValuationPolicyRecord | null;
} {
  const dateKey = String(opts.as_of_date || '').slice(0, 10);
  if (!isValidIsoDate(dateKey)) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `Invalid as_of_date '${opts.as_of_date}'. Expected YYYY-MM-DD.`
    );
  }

  const targetCategory = String(opts.category || '').trim().toLowerCase();
  const isActiveOnDate = (p: InventoryValuationPolicyRecord): boolean => {
    if (p.business_id !== opts.business_id) return false;
    if (p.effective_from > dateKey) return false;
    if (p.effective_to && dateKey > p.effective_to) return false;
    return true;
  };

  if (targetCategory && targetCategory !== '*') {
    const categoryMatches = policies
      .filter(
        (p) =>
          isActiveOnDate(p) && p.category.trim().toLowerCase() === targetCategory
      )
      .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
    if (categoryMatches.length > 0) {
      return {
        method: categoryMatches[0].method,
        scope: 'CATEGORY',
        policy: categoryMatches[0],
      };
    }
  }

  const businessMatches = policies
    .filter((p) => isActiveOnDate(p) && p.category.trim() === '*')
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  if (businessMatches.length > 0) {
    return {
      method: businessMatches[0].method,
      scope: 'BUSINESS',
      policy: businessMatches[0],
    };
  }

  return {
    method: DEFAULT_INVENTORY_VALUATION_METHOD,
    scope: 'SYSTEM_DEFAULT',
    policy: null,
  };
}

/**
 * Produces an effective-dated policy record and an immutable policy-change audit record.
 */
export function buildValuationPolicyChange(opts: {
  policy_id?: string;
  audit_id?: string;
  business_id: string;
  category?: string | null;
  new_method: InventoryValuationMethod;
  effective_from: string;
  effective_to?: string | null;
  verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
  existing_policies?: readonly InventoryValuationPolicyRecord[];
  reason: string;
  changed_by: string;
  now_iso?: string;
}): {
  policy: InventoryValuationPolicyRecord;
  audit: InventoryPolicyAuditRecord;
} {
  if (!isValidValuationMethod(opts.new_method)) {
    throw new InventoryValuationError(
      'INVALID_VALUATION_METHOD',
      `Unsupported inventory valuation method '${opts.new_method}'.`
    );
  }
  const effectiveFrom = String(opts.effective_from || '').slice(0, 10);
  if (!isValidIsoDate(effectiveFrom)) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `Invalid effective_from '${opts.effective_from}'.`
    );
  }
  const effectiveTo = opts.effective_to
    ? String(opts.effective_to).slice(0, 10)
    : null;
  if (effectiveTo && (!isValidIsoDate(effectiveTo) || effectiveTo < effectiveFrom)) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `effective_to '${effectiveTo}' must be >= effective_from '${effectiveFrom}'.`
    );
  }
  const reason = String(opts.reason || '').trim();
  if (!reason) {
    throw new InventoryValuationError(
      'MISSING_REASON',
      'A reason is required when changing an inventory valuation policy.'
    );
  }

  const category = String(opts.category || '*').trim() || '*';
  const nowIso = opts.now_iso || new Date().toISOString();
  const prevResolved = resolveEffectiveValuationPolicy(
    opts.existing_policies || [],
    {
      business_id: opts.business_id,
      category,
      as_of_date: effectiveFrom,
    }
  );
  const policyId = opts.policy_id || makeJournalId('ivp');
  const auditId = opts.audit_id || makeJournalId('ivpa');

  return {
    policy: {
      id: policyId,
      business_id: opts.business_id,
      category,
      method: opts.new_method,
      effective_from: effectiveFrom,
      effective_to: effectiveTo,
      verification_status: opts.verification_status || 'NEEDS_VERIFICATION',
      reason: reason.slice(0, 240),
      created_by: opts.changed_by,
      created_at: nowIso,
      updated_at: nowIso,
    },
    audit: {
      id: auditId,
      business_id: opts.business_id,
      policy_id: policyId,
      category,
      previous_method: prevResolved.policy ? prevResolved.policy.method : null,
      new_method: opts.new_method,
      effective_from: effectiveFrom,
      effective_to: effectiveTo,
      reason: reason.slice(0, 240),
      changed_by: opts.changed_by,
      changed_at: nowIso,
    },
  };
}

export function resolveEffectiveStandardCost(
  rules: readonly StandardCostRuleRecord[],
  opts: {
    business_id: string;
    sku_id: string;
    as_of_date: string;
  }
): StandardCostRuleRecord | null {
  const dateKey = String(opts.as_of_date || '').slice(0, 10);
  if (!isValidIsoDate(dateKey)) return null;
  const matches = rules
    .filter((r) => {
      if (r.business_id !== opts.business_id) return false;
      if (r.sku_id !== opts.sku_id) return false;
      if (r.effective_from > dateKey) return false;
      if (r.effective_to && dateKey > r.effective_to) return false;
      return true;
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return matches[0] ?? null;
}

export function createEmptySkuValuationState(opts: {
  business_id: string;
  branch_id?: string;
  warehouse_id?: string;
  sku_id: string;
  category?: string;
  method?: InventoryValuationMethod;
  standard_cost_minor?: number | null;
}): SkuValuationState {
  return {
    business_id: opts.business_id,
    branch_id: (opts.branch_id || 'main').trim() || 'main',
    warehouse_id: (opts.warehouse_id || 'default').trim() || 'default',
    sku_id: opts.sku_id,
    category: (opts.category || 'General').trim() || 'General',
    method: opts.method || DEFAULT_INVENTORY_VALUATION_METHOD,
    qty_on_hand: 0,
    total_value_minor: 0,
    avg_unit_cost_minor: 0,
    standard_cost_minor:
      opts.standard_cost_minor !== undefined && opts.standard_cost_minor !== null
        ? asIntMinor(opts.standard_cost_minor, 'standard_cost_minor')
        : null,
    layers: [],
    next_seq: 1,
  };
}

function cloneState(state: SkuValuationState): SkuValuationState {
  return {
    ...state,
    layers: state.layers.map((l) => ({ ...l })),
  };
}

/**
 * Remainder-safe integer allocation across non-negative weights.
 * Guarantees sum(allocations) === totalMinor.
 */
export function allocateIntegerByWeights(
  totalMinor: number,
  weights: readonly number[]
): number[] {
  const total = asIntMinor(totalMinor, 'totalMinor');
  if (weights.length === 0) {
    throw new InventoryValuationError(
      'INVALID_ALLOCATION',
      'At least one line is required for integer allocation.'
    );
  }
  if (total === 0) return weights.map(() => 0);

  const sign = total < 0 ? -1 : 1;
  const absTotal = Math.abs(total);
  const cleanWeights = weights.map((w) => Math.max(0, Number(w || 0)));
  const weightSum = cleanWeights.reduce((s, w) => s + w, 0);

  const effectiveWeights =
    weightSum > 0 ? cleanWeights : cleanWeights.map(() => 1);
  const effectiveSum =
    weightSum > 0 ? weightSum : cleanWeights.length;

  const exactShares = effectiveWeights.map(
    (w) => (absTotal * w) / effectiveSum
  );
  const floors = exactShares.map((s) => Math.floor(s));
  let remainder = absTotal - floors.reduce((s, f) => s + f, 0);

  const indexedRemainders = exactShares
    .map((s, idx) => ({ idx, frac: s - floors[idx] }))
    .sort((a, b) => b.frac - a.frac || a.idx - b.idx);

  for (let i = 0; i < indexedRemainders.length && remainder > 0; i += 1) {
    floors[indexedRemainders[i].idx] += 1;
    remainder -= 1;
  }

  return floors.map((f) => sign * f);
}

export function computePurchasePriceVariance(opts: {
  qty: number;
  actual_total_minor: number;
  standard_unit_cost_minor: number;
}): {
  standard_total_minor: number;
  actual_total_minor: number;
  variance_minor: number;
  favorable: boolean;
} {
  const qty = asPositiveQty(opts.qty);
  const actualTotal = asIntMinor(opts.actual_total_minor, 'actual_total_minor');
  const stdUnit = asIntMinor(opts.standard_unit_cost_minor, 'standard_unit_cost_minor');
  if (stdUnit < 0 || actualTotal < 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'Standard cost and actual cost must be non-negative.'
    );
  }
  const standardTotal = Math.round(qty * stdUnit);
  const varianceMinor = actualTotal - standardTotal;
  return {
    standard_total_minor: standardTotal,
    actual_total_minor: actualTotal,
    variance_minor: varianceMinor,
    favorable: varianceMinor < 0,
  };
}

/**
 * Applies a stock receipt to the SKU valuation state and generates a balanced journal.
 * - WEIGHTED_AVERAGE preserves existing computeWeightedAverageCost (KES round2) behaviour as default.
 * - MOVING_AVERAGE uses exact minor-unit pool averaging.
 * - FIFO creates an ordered receipt layer.
 * - SPECIFIC_IDENTIFICATION creates a lot/serial-tagged layer (lot_or_serial required).
 * - STANDARD_COST books inventory at standard_cost_minor and posts variance to PPV (5110).
 */
export function applyReceiptToValuationState(
  state: SkuValuationState,
  receipt: ValuationReceiptInput,
  opts?: {
    journal_id?: string;
    legal_entity_id?: string;
    currency?: ErpCurrencyCode;
    fx_rate?: number;
    now_iso?: string;
  }
): ReceiptValuationResult {
  const qty = asPositiveQty(receipt.qty, 'receipt.qty');
  if (!isValidIsoDate(String(receipt.receipt_date || '').slice(0, 10))) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `Invalid receipt_date '${receipt.receipt_date}'.`
    );
  }
  const entryDate = String(receipt.receipt_date).slice(0, 10);
  const unitCostMinor = asIntMinor(receipt.unit_cost_minor, 'unit_cost_minor');
  const landedAddonMinor = asIntMinor(
    receipt.landed_addon_minor ?? 0,
    'landed_addon_minor'
  );
  const inputVatMinor = asIntMinor(
    receipt.input_vat_minor ?? 0,
    'input_vat_minor'
  );
  if (unitCostMinor < 0 || landedAddonMinor < 0 || inputVatMinor < 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'Receipt cost, landed addon, and input VAT must be non-negative.'
    );
  }

  const actualTotalMinor =
    receipt.total_actual_minor !== undefined
      ? asIntMinor(receipt.total_actual_minor, 'total_actual_minor')
      : Math.round(qty * unitCostMinor) + landedAddonMinor;
  if (actualTotalMinor <= 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'Receipt total_actual_minor must be > 0 to post a journal.'
    );
  }

  const effectiveUnitMinor = Math.round(actualTotalMinor / qty);
  const next = cloneState(state);
  const nowIso = opts?.now_iso || new Date().toISOString();
  const invCode = (receipt.inventory_account_code || '1300').trim();
  const creditCode = (receipt.credit_account_code || '2010').trim();
  const ppvCode = (receipt.ppv_account_code || PURCHASE_PRICE_VARIANCE_CODE).trim();
  const vatCode = (receipt.input_vat_account_code || '1350').trim();

  if (next.method === 'SPECIFIC_IDENTIFICATION') {
    const lot = String(receipt.lot_or_serial || receipt.batch_no || '').trim();
    if (!lot) {
      throw new InventoryValuationError(
        'MISSING_LOT_OR_SERIAL',
        'SPECIFIC_IDENTIFICATION receipts require lot_or_serial (or batch_no).'
      );
    }
  }

  let ppvMinor = 0;
  let inventoryPostedMinor = actualTotalMinor;

  if (next.method === 'STANDARD_COST') {
    if (next.standard_cost_minor === null || next.standard_cost_minor < 0) {
      throw new InventoryValuationError(
        'MISSING_STANDARD_COST',
        `SKU '${next.sku_id}' has no effective standard_cost_minor for STANDARD_COST valuation.`
      );
    }
    const ppv = computePurchasePriceVariance({
      qty,
      actual_total_minor: actualTotalMinor,
      standard_unit_cost_minor: next.standard_cost_minor,
    });
    inventoryPostedMinor = ppv.standard_total_minor;
    ppvMinor = ppv.variance_minor;
  }

  const layerType: InventoryCostLayer['layer_type'] =
    next.method === 'FIFO'
      ? 'FIFO'
      : next.method === 'SPECIFIC_IDENTIFICATION'
        ? 'SPECIFIC_ID'
        : 'POOL';

  const layerUnitMinor =
    next.method === 'STANDARD_COST'
      ? (next.standard_cost_minor ?? effectiveUnitMinor)
      : effectiveUnitMinor;

  const createdLayer: InventoryCostLayer = {
    id: `lyr_${next.sku_id}_${next.next_seq}`,
    business_id: next.business_id,
    branch_id: next.branch_id,
    warehouse_id: next.warehouse_id,
    sku_id: next.sku_id,
    category: next.category,
    layer_type: layerType,
    lot_or_serial: receipt.lot_or_serial?.trim() || null,
    batch_no: receipt.batch_no?.trim() || null,
    expiry_date: receipt.expiry_date?.trim() || null,
    source_type: receipt.source_type || 'RECEIPT',
    source_id: receipt.receipt_id,
    receipt_date: entryDate,
    seq: next.next_seq,
    unit_cost_minor: layerUnitMinor,
    landed_addon_minor: landedAddonMinor,
    original_qty: qty,
    remaining_qty: qty,
    remaining_value_minor: inventoryPostedMinor,
    status: 'ACTIVE',
    created_at: nowIso,
    updated_at: nowIso,
  };

  next.next_seq += 1;

  if (next.method === 'WEIGHTED_AVERAGE') {
    // Preserve existing computeWeightedAverageCost (KES round2) behaviour as default
    const nextWacKes = computeWeightedAverageCost(
      next.qty_on_hand,
      minorToKes(next.avg_unit_cost_minor),
      qty,
      minorToKes(effectiveUnitMinor)
    );
    next.qty_on_hand = roundQty(next.qty_on_hand + qty);
    next.total_value_minor += inventoryPostedMinor;
    next.avg_unit_cost_minor = kesToMinor(nextWacKes);
    next.layers = [
      {
        ...createdLayer,
        id: next.layers[0]?.id || createdLayer.id,
        unit_cost_minor: next.avg_unit_cost_minor,
        original_qty: next.qty_on_hand,
        remaining_qty: next.qty_on_hand,
        remaining_value_minor: next.total_value_minor,
      },
    ];
  } else if (next.method === 'MOVING_AVERAGE') {
    next.qty_on_hand = roundQty(next.qty_on_hand + qty);
    next.total_value_minor += inventoryPostedMinor;
    next.avg_unit_cost_minor =
      next.qty_on_hand > 0 ? Math.round(next.total_value_minor / next.qty_on_hand) : 0;
    next.layers = [
      {
        ...createdLayer,
        id: next.layers[0]?.id || createdLayer.id,
        unit_cost_minor: next.avg_unit_cost_minor,
        original_qty: next.qty_on_hand,
        remaining_qty: next.qty_on_hand,
        remaining_value_minor: next.total_value_minor,
      },
    ];
  } else if (next.method === 'STANDARD_COST') {
    next.qty_on_hand = roundQty(next.qty_on_hand + qty);
    next.total_value_minor += inventoryPostedMinor;
    next.avg_unit_cost_minor = next.standard_cost_minor ?? 0;
    next.layers = [
      {
        ...createdLayer,
        id: next.layers[0]?.id || createdLayer.id,
        unit_cost_minor: next.avg_unit_cost_minor,
        original_qty: next.qty_on_hand,
        remaining_qty: next.qty_on_hand,
        remaining_value_minor: next.total_value_minor,
      },
    ];
  } else {
    // FIFO or SPECIFIC_IDENTIFICATION
    next.layers.push(createdLayer);
    next.qty_on_hand = roundQty(next.qty_on_hand + qty);
    next.total_value_minor += inventoryPostedMinor;
    next.avg_unit_cost_minor =
      next.qty_on_hand > 0 ? Math.round(next.total_value_minor / next.qty_on_hand) : 0;
  }

  // Build balanced journal lines
  const lines: PostingLineInput[] = [];
  if (inventoryPostedMinor > 0) {
    lines.push({
      account_code: invCode,
      branch_id: next.branch_id,
      debit_minor: inventoryPostedMinor,
      credit_minor: 0,
      line_memo: `${next.method} receipt ${next.sku_id} x${qty}`.slice(0, 140),
      dimension_tag: `sku:${next.sku_id}`,
    });
  }
  if (ppvMinor > 0) {
    lines.push({
      account_code: ppvCode,
      branch_id: next.branch_id,
      debit_minor: ppvMinor,
      credit_minor: 0,
      line_memo: `Unfavorable PPV ${next.sku_id}`.slice(0, 140),
      dimension_tag: `sku:${next.sku_id}`,
    });
  } else if (ppvMinor < 0) {
    lines.push({
      account_code: ppvCode,
      branch_id: next.branch_id,
      debit_minor: 0,
      credit_minor: Math.abs(ppvMinor),
      line_memo: `Favorable PPV ${next.sku_id}`.slice(0, 140),
      dimension_tag: `sku:${next.sku_id}`,
    });
  }
  if (inputVatMinor > 0) {
    lines.push({
      account_code: vatCode,
      branch_id: next.branch_id,
      debit_minor: inputVatMinor,
      credit_minor: 0,
      line_memo: `Input VAT ${receipt.receipt_id}`.slice(0, 140),
      dimension_tag: `sku:${next.sku_id}`,
    });
  }

  const totalPayableCredit = actualTotalMinor + inputVatMinor;
  lines.push({
    account_code: creditCode,
    branch_id: next.branch_id,
    debit_minor: 0,
    credit_minor: totalPayableCredit,
    line_memo: `Stock receipt ${receipt.receipt_id}`.slice(0, 140),
    dimension_tag: `sku:${next.sku_id}`,
  });

  const journalInput: PostingJournalInput = {
    id: opts?.journal_id || makeJournalId('j_inv_rcpt'),
    business_id: next.business_id,
    legal_entity_id: opts?.legal_entity_id,
    branch_id: next.branch_id,
    entry_date: entryDate,
    source_type: 'INVENTORY_RECEIPT',
    source_id: receipt.receipt_id,
    memo:
      receipt.memo ||
      `Inventory Receipt (${next.method}) · ${next.sku_id} x${qty}`,
    currency: opts?.currency || 'KES',
    fx_rate: opts?.fx_rate || 1,
    created_by: receipt.created_by,
    created_at: nowIso,
    lines,
  };
  const journalEntry = assertBalancedViaErpEngine(journalInput);

  return {
    next_state: next,
    received_qty: qty,
    actual_total_minor: actualTotalMinor,
    inventory_posted_minor: inventoryPostedMinor,
    ppv_minor: ppvMinor,
    unit_cost_after_minor: next.avg_unit_cost_minor,
    created_layer: createdLayer,
    journal_input: journalInput,
    journal_entry: journalEntry,
  };
}

/**
 * Applies a stock issue / sale COGS recognition under the SKU's active valuation method
 * and generates a balanced COGS / Inventory journal.
 */
export function applyIssueToValuationState(
  state: SkuValuationState,
  issue: ValuationIssueInput,
  opts?: {
    journal_id?: string;
    legal_entity_id?: string;
    currency?: ErpCurrencyCode;
    fx_rate?: number;
    now_iso?: string;
  }
): IssueValuationResult {
  const qty = asPositiveQty(issue.qty, 'issue.qty');
  if (!isValidIsoDate(String(issue.issue_date || '').slice(0, 10))) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `Invalid issue_date '${issue.issue_date}'.`
    );
  }
  const entryDate = String(issue.issue_date).slice(0, 10);
  const next = cloneState(state);

  if (next.qty_on_hand + 1e-9 < qty) {
    throw new InventoryValuationError(
      'INSUFFICIENT_STOCK',
      `Insufficient stock for SKU '${next.sku_id}': on hand ${next.qty_on_hand}, requested ${qty}.`
    );
  }

  const nowIso = opts?.now_iso || new Date().toISOString();
  const cogsCode = (issue.cogs_account_code || '5010').trim();
  const invCode = (issue.inventory_account_code || '1300').trim();
  const consumedLayers: ConsumedLayerDetail[] = [];
  let cogsMinor = 0;

  if (next.method === 'FIFO') {
    const ordered = [...next.layers]
      .filter((l) => l.remaining_qty > 0 && l.status !== 'EXHAUSTED')
      .sort(
        (a, b) =>
          a.receipt_date.localeCompare(b.receipt_date) || a.seq - b.seq
      );
    let remainingToIssue = qty;
    for (const layer of ordered) {
      if (remainingToIssue <= 1e-9) break;
      const takeQty = Math.min(layer.remaining_qty, remainingToIssue);
      const takeValueMinor =
        Math.abs(takeQty - layer.remaining_qty) <= 1e-9
          ? layer.remaining_value_minor
          : Math.min(
              layer.remaining_value_minor,
              Math.round(
                (takeQty / layer.remaining_qty) * layer.remaining_value_minor
              )
            );
      layer.remaining_qty = roundQty(layer.remaining_qty - takeQty);
      layer.remaining_value_minor = Math.max(
        0,
        layer.remaining_value_minor - takeValueMinor
      );
      layer.status = layer.remaining_qty <= 1e-9 ? 'EXHAUSTED' : layer.status;
      layer.updated_at = nowIso;

      cogsMinor += takeValueMinor;
      consumedLayers.push({
        layer_id: layer.id,
        lot_or_serial: layer.lot_or_serial,
        qty_consumed: takeQty,
        unit_cost_minor: Math.round(takeValueMinor / takeQty),
        value_consumed_minor: takeValueMinor,
        remaining_qty_after: layer.remaining_qty,
        remaining_value_after_minor: layer.remaining_value_minor,
      });
      remainingToIssue = roundQty(remainingToIssue - takeQty);
    }
    if (remainingToIssue > 1e-6) {
      throw new InventoryValuationError(
        'INSUFFICIENT_STOCK',
        `FIFO layers exhausted for SKU '${next.sku_id}'; short by ${remainingToIssue}.`
      );
    }
    next.qty_on_hand = roundQty(next.qty_on_hand - qty);
    next.total_value_minor = Math.max(0, next.total_value_minor - cogsMinor);
    next.avg_unit_cost_minor =
      next.qty_on_hand > 0 ? Math.round(next.total_value_minor / next.qty_on_hand) : 0;
  } else if (next.method === 'SPECIFIC_IDENTIFICATION') {
    const targetLot = String(issue.lot_or_serial || '').trim();
    const targetLayerId = String(issue.layer_id || '').trim();
    if (!targetLot && !targetLayerId) {
      throw new InventoryValuationError(
        'MISSING_LOT_OR_SERIAL',
        'SPECIFIC_IDENTIFICATION issue requires lot_or_serial or layer_id.'
      );
    }
    const matching = next.layers.filter(
      (l) =>
        l.remaining_qty > 0 &&
        ((targetLayerId && l.id === targetLayerId) ||
          (targetLot && (l.lot_or_serial === targetLot || l.batch_no === targetLot)))
    );
    if (matching.length === 0) {
      throw new InventoryValuationError(
        'LOT_NOT_FOUND',
        `Lot/serial '${targetLot || targetLayerId}' not found with active stock for SKU '${next.sku_id}'.`
      );
    }
    const availableInLot = matching.reduce((s, l) => s + l.remaining_qty, 0);
    if (availableInLot + 1e-9 < qty) {
      throw new InventoryValuationError(
        'INSUFFICIENT_STOCK',
        `Lot '${targetLot || targetLayerId}' only has ${availableInLot} remaining (requested ${qty}).`
      );
    }
    let remainingToIssue = qty;
    for (const layer of matching) {
      if (remainingToIssue <= 1e-9) break;
      const takeQty = Math.min(layer.remaining_qty, remainingToIssue);
      const takeValueMinor =
        Math.abs(takeQty - layer.remaining_qty) <= 1e-9
          ? layer.remaining_value_minor
          : Math.min(
              layer.remaining_value_minor,
              Math.round(
                (takeQty / layer.remaining_qty) * layer.remaining_value_minor
              )
            );
      layer.remaining_qty = roundQty(layer.remaining_qty - takeQty);
      layer.remaining_value_minor = Math.max(
        0,
        layer.remaining_value_minor - takeValueMinor
      );
      layer.status = layer.remaining_qty <= 1e-9 ? 'EXHAUSTED' : layer.status;
      layer.updated_at = nowIso;
      cogsMinor += takeValueMinor;
      consumedLayers.push({
        layer_id: layer.id,
        lot_or_serial: layer.lot_or_serial,
        qty_consumed: takeQty,
        unit_cost_minor: Math.round(takeValueMinor / takeQty),
        value_consumed_minor: takeValueMinor,
        remaining_qty_after: layer.remaining_qty,
        remaining_value_after_minor: layer.remaining_value_minor,
      });
      remainingToIssue = roundQty(remainingToIssue - takeQty);
    }
    next.qty_on_hand = roundQty(next.qty_on_hand - qty);
    next.total_value_minor = Math.max(0, next.total_value_minor - cogsMinor);
    next.avg_unit_cost_minor =
      next.qty_on_hand > 0 ? Math.round(next.total_value_minor / next.qty_on_hand) : 0;
  } else {
    // WEIGHTED_AVERAGE, MOVING_AVERAGE, or STANDARD_COST
    const isFullDepletion = Math.abs(qty - next.qty_on_hand) <= 1e-9;
    const baseUnitMinor =
      next.method === 'STANDARD_COST'
        ? (next.standard_cost_minor ?? next.avg_unit_cost_minor)
        : next.method === 'MOVING_AVERAGE'
          ? (next.qty_on_hand > 0
              ? Math.round(next.total_value_minor / next.qty_on_hand)
              : 0)
          : next.avg_unit_cost_minor;

    cogsMinor = isFullDepletion
      ? next.total_value_minor
      : Math.min(next.total_value_minor, Math.round(qty * baseUnitMinor));

    next.qty_on_hand = roundQty(next.qty_on_hand - qty);
    next.total_value_minor = Math.max(0, next.total_value_minor - cogsMinor);
    if (next.qty_on_hand <= 1e-9) {
      next.qty_on_hand = 0;
      next.total_value_minor = 0;
      if (next.method !== 'STANDARD_COST') {
        next.avg_unit_cost_minor = 0;
      }
    } else if (next.method === 'MOVING_AVERAGE') {
      next.avg_unit_cost_minor = Math.round(
        next.total_value_minor / next.qty_on_hand
      );
    }

    const poolLayer = next.layers[0];
    if (poolLayer) {
      poolLayer.remaining_qty = next.qty_on_hand;
      poolLayer.remaining_value_minor = next.total_value_minor;
      poolLayer.unit_cost_minor = next.avg_unit_cost_minor;
      poolLayer.status = next.qty_on_hand <= 0 ? 'EXHAUSTED' : 'ACTIVE';
      poolLayer.updated_at = nowIso;
    }

    consumedLayers.push({
      layer_id: poolLayer?.id || `pool_${next.sku_id}`,
      lot_or_serial: null,
      qty_consumed: qty,
      unit_cost_minor: Math.round(cogsMinor / qty),
      value_consumed_minor: cogsMinor,
      remaining_qty_after: next.qty_on_hand,
      remaining_value_after_minor: next.total_value_minor,
    });
  }

  const lines: PostingLineInput[] = [
    {
      account_code: cogsCode,
      branch_id: next.branch_id,
      debit_minor: cogsMinor,
      credit_minor: 0,
      line_memo: `COGS (${next.method}) ${next.sku_id} x${qty}`.slice(0, 140),
      dimension_tag: `sku:${next.sku_id}`,
    },
    {
      account_code: invCode,
      branch_id: next.branch_id,
      debit_minor: 0,
      credit_minor: cogsMinor,
      line_memo: `Inventory relief ${next.sku_id} x${qty}`.slice(0, 140),
      dimension_tag: `sku:${next.sku_id}`,
    },
  ];

  const journalInput: PostingJournalInput = {
    id: opts?.journal_id || makeJournalId('j_inv_iss'),
    business_id: next.business_id,
    legal_entity_id: opts?.legal_entity_id,
    branch_id: next.branch_id,
    entry_date: entryDate,
    source_type: 'INVENTORY_ISSUE',
    source_id: issue.issue_id,
    memo: issue.memo || `Inventory Issue (${next.method}) · ${next.sku_id} x${qty}`,
    currency: opts?.currency || 'KES',
    fx_rate: opts?.fx_rate || 1,
    created_by: issue.created_by,
    created_at: nowIso,
    lines,
  };
  const journalEntry = assertBalancedViaErpEngine(journalInput);

  return {
    next_state: next,
    issued_qty: qty,
    cogs_minor: cogsMinor,
    unit_cost_minor: Math.round(cogsMinor / qty),
    consumed_layers: consumedLayers,
    journal_input: journalInput,
    journal_entry: journalEntry,
  };
}

/**
 * Allocates freight, customs, and handling across receipt lines using integer minor units
 * (remainder-safe) and builds the balanced landed-cost capitalization journal.
 */
export function allocateLandedCosts(opts: {
  allocation_id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  allocation_date: string;
  basis: LandedCostBasis;
  freight_minor: number;
  customs_minor: number;
  handling_minor: number;
  lines: readonly LandedCostLineInput[];
  inventory_account_code?: string;
  credit_account_code?: string; // defaults to 2260 Landed Cost Clearing
  ppv_account_code?: string; // defaults to 5110 PPV
  memo?: string;
  created_by?: string;
  journal_id?: string;
  now_iso?: string;
}): LandedCostAllocationResult {
  if (!isValidIsoDate(String(opts.allocation_date || '').slice(0, 10))) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `Invalid allocation_date '${opts.allocation_date}'.`
    );
  }
  const freight = asIntMinor(opts.freight_minor, 'freight_minor');
  const customs = asIntMinor(opts.customs_minor, 'customs_minor');
  const handling = asIntMinor(opts.handling_minor, 'handling_minor');
  if (freight < 0 || customs < 0 || handling < 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'Landed cost components (freight, customs, handling) must be non-negative.'
    );
  }
  const totalLandedMinor = freight + customs + handling;
  if (totalLandedMinor <= 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'Total landed cost (freight + customs + handling) must be > 0.'
    );
  }
  if (!opts.lines || opts.lines.length === 0) {
    throw new InventoryValuationError(
      'INVALID_ALLOCATION',
      'At least one receipt line is required for landed cost allocation.'
    );
  }

  const weights = opts.lines.map((ln) => {
    const qty = asPositiveQty(ln.qty, `line(${ln.line_id}).qty`);
    if (opts.basis === 'QTY') return qty;
    if (opts.basis === 'WEIGHT') return Math.max(0, Number(ln.weight_kg || 0));
    if (opts.basis === 'EQUAL') return 1;
    return Math.max(0, asIntMinor(ln.base_value_minor, 'base_value_minor'));
  });

  const freightAllocs = allocateIntegerByWeights(freight, weights);
  const customsAllocs = allocateIntegerByWeights(customs, weights);
  const handlingAllocs = allocateIntegerByWeights(handling, weights);

  let inventoryCapitalizedMinor = 0;
  let ppvTotalMinor = 0;

  const allocatedLines: LandedCostAllocatedLine[] = opts.lines.map((ln, idx) => {
    const qty = asPositiveQty(ln.qty);
    const baseVal = asIntMinor(ln.base_value_minor, 'base_value_minor');
    const f = freightAllocs[idx];
    const c = customsAllocs[idx];
    const h = handlingAllocs[idx];
    const allocTotal = f + c + h;
    const isStd = Boolean(ln.is_standard_cost);
    const ppv = isStd ? allocTotal : 0;
    if (isStd) {
      ppvTotalMinor += ppv;
    } else {
      inventoryCapitalizedMinor += allocTotal;
    }
    const newTotal = isStd ? baseVal : baseVal + allocTotal;
    return {
      ...ln,
      allocated_freight_minor: f,
      allocated_customs_minor: c,
      allocated_handling_minor: h,
      allocated_total_minor: allocTotal,
      new_total_value_minor: newTotal,
      new_unit_cost_minor: Math.round(newTotal / qty),
      ppv_minor: ppv,
    };
  });

  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const nowIso = opts.now_iso || new Date().toISOString();
  const invCode = (opts.inventory_account_code || '1300').trim();
  const creditCode = (opts.credit_account_code || LANDED_COST_CLEARING_CODE).trim();
  const ppvCode = (opts.ppv_account_code || PURCHASE_PRICE_VARIANCE_CODE).trim();

  const jLines: PostingLineInput[] = [];
  if (inventoryCapitalizedMinor > 0) {
    jLines.push({
      account_code: invCode,
      branch_id: branchId,
      debit_minor: inventoryCapitalizedMinor,
      credit_minor: 0,
      line_memo: `Landed cost (${opts.basis}) capitalized to inventory`.slice(0, 140),
    });
  }
  if (ppvTotalMinor > 0) {
    jLines.push({
      account_code: ppvCode,
      branch_id: branchId,
      debit_minor: ppvTotalMinor,
      credit_minor: 0,
      line_memo: `Landed cost PPV (standard-cost SKUs)`.slice(0, 140),
    });
  }
  jLines.push({
    account_code: creditCode,
    branch_id: branchId,
    debit_minor: 0,
    credit_minor: totalLandedMinor,
    line_memo: `Freight (${freight}) + Customs (${customs}) + Handling (${handling})`.slice(0, 140),
  });

  const journalInput: PostingJournalInput = {
    id: opts.journal_id || makeJournalId('j_inv_land'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: branchId,
    entry_date: String(opts.allocation_date).slice(0, 10),
    source_type: 'INVENTORY_LANDED_COST',
    source_id: opts.allocation_id,
    memo:
      opts.memo ||
      `Landed Cost Allocation (${opts.basis}, ${allocatedLines.length} lines)`,
    created_by: opts.created_by,
    created_at: nowIso,
    lines: jLines,
  };
  const journalEntry = assertBalancedViaErpEngine(journalInput);

  return {
    basis: opts.basis,
    freight_minor: freight,
    customs_minor: customs,
    handling_minor: handling,
    total_landed_minor: totalLandedMinor,
    lines: allocatedLines,
    inventory_capitalized_minor: inventoryCapitalizedMinor,
    ppv_total_minor: ppvTotalMinor,
    journal_input: journalInput,
    journal_entry: journalEntry,
  };
}

/**
 * Applies a landed cost add-on directly to a SKU's valuation state (e.g. post-receipt freight/customs).
 */
export function applyLandedAddonToValuationState(
  state: SkuValuationState,
  opts: {
    addon_minor: number;
    layer_id?: string | null;
    now_iso?: string;
  }
): SkuValuationState {
  const addonMinor = asIntMinor(opts.addon_minor, 'addon_minor');
  if (addonMinor <= 0) return cloneState(state);
  const next = cloneState(state);
  if (next.method === 'STANDARD_COST') {
    // Standard cost carrying value stays at standard_cost_minor * qty; landed addon is absorbed in PPV.
    return next;
  }
  const nowIso = opts.now_iso || new Date().toISOString();
  if (next.method === 'FIFO' || next.method === 'SPECIFIC_IDENTIFICATION') {
    const activeLayers = opts.layer_id
      ? next.layers.filter((l) => l.id === opts.layer_id && l.remaining_qty > 0)
      : next.layers.filter((l) => l.remaining_qty > 0);
    if (activeLayers.length > 0) {
      const weights = activeLayers.map((l) => l.remaining_qty);
      const shares = allocateIntegerByWeights(addonMinor, weights);
      activeLayers.forEach((l, i) => {
        l.landed_addon_minor += shares[i];
        l.remaining_value_minor += shares[i];
        l.unit_cost_minor =
          l.remaining_qty > 0
            ? Math.round(l.remaining_value_minor / l.remaining_qty)
            : l.unit_cost_minor;
        l.updated_at = nowIso;
      });
    }
  } else {
    const pool = next.layers[0];
    if (pool) {
      pool.landed_addon_minor += addonMinor;
      pool.remaining_value_minor += addonMinor;
      pool.updated_at = nowIso;
    }
  }

  next.total_value_minor += addonMinor;
  if (next.method === 'WEIGHTED_AVERAGE' && next.qty_on_hand > 0) {
    const unitKes = minorToKes(Math.round(next.total_value_minor / next.qty_on_hand));
    next.avg_unit_cost_minor = kesToMinor(unitKes);
  } else {
    next.avg_unit_cost_minor =
      next.qty_on_hand > 0 ? Math.round(next.total_value_minor / next.qty_on_hand) : 0;
  }
  return next;
}

/**
 * Standalone Purchase Price Variance (PPV) journal builder (e.g. supplier invoice differs from PO/standard).
 */
export function buildPurchasePriceVarianceJournalInput(opts: {
  journal_id?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  ppv_id: string;
  sku_id: string;
  qty: number;
  standard_unit_cost_minor: number;
  actual_total_minor: number;
  ppv_account_code?: string;
  counterpart_account_code?: string; // e.g. '2010' AP or '1300' Inventory
  memo?: string;
  created_by?: string;
  created_at?: string;
}): {
  ppv_minor: number;
  journal_input: PostingJournalInput | null;
  journal_entry: JournalEntryRecord | null;
} {
  const { variance_minor } = computePurchasePriceVariance({
    qty: opts.qty,
    actual_total_minor: opts.actual_total_minor,
    standard_unit_cost_minor: opts.standard_unit_cost_minor,
  });
  if (variance_minor === 0) {
    return { ppv_minor: 0, journal_input: null, journal_entry: null };
  }
  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const ppvCode = (opts.ppv_account_code || PURCHASE_PRICE_VARIANCE_CODE).trim();
  const counterpartCode = (opts.counterpart_account_code || '2010').trim();
  const absVar = Math.abs(variance_minor);

  const lines: PostingLineInput[] =
    variance_minor > 0
      ? [
          {
            account_code: ppvCode,
            branch_id: branchId,
            debit_minor: absVar,
            credit_minor: 0,
            line_memo: `Unfavorable PPV ${opts.sku_id}`.slice(0, 140),
            dimension_tag: `sku:${opts.sku_id}`,
          },
          {
            account_code: counterpartCode,
            branch_id: branchId,
            debit_minor: 0,
            credit_minor: absVar,
            line_memo: `PPV settlement ${opts.sku_id}`.slice(0, 140),
            dimension_tag: `sku:${opts.sku_id}`,
          },
        ]
      : [
          {
            account_code: counterpartCode,
            branch_id: branchId,
            debit_minor: absVar,
            credit_minor: 0,
            line_memo: `Favorable PPV settlement ${opts.sku_id}`.slice(0, 140),
            dimension_tag: `sku:${opts.sku_id}`,
          },
          {
            account_code: ppvCode,
            branch_id: branchId,
            debit_minor: 0,
            credit_minor: absVar,
            line_memo: `Favorable PPV ${opts.sku_id}`.slice(0, 140),
            dimension_tag: `sku:${opts.sku_id}`,
          },
        ];

  const journalInput: PostingJournalInput = {
    id: opts.journal_id || makeJournalId('j_inv_ppv'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: branchId,
    entry_date: String(opts.entry_date).slice(0, 10),
    source_type: 'INVENTORY_PPV',
    source_id: opts.ppv_id,
    memo: opts.memo || `Purchase Price Variance · ${opts.sku_id}`,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  };
  return {
    ppv_minor: variance_minor,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Write-down to Net Realisable Value (IAS 2 lower of cost and NRV).
 */
export function applyNrvWriteDownToState(
  state: SkuValuationState,
  opts: {
    writedown_id: string;
    entry_date: string;
    estimated_selling_price_per_unit_minor: number;
    estimated_costs_to_sell_per_unit_minor?: number;
    reason_note?: string;
    expense_account_code?: string;
    inventory_account_code?: string;
    journal_id?: string;
    legal_entity_id?: string;
    created_by?: string;
    now_iso?: string;
  }
): NrvWriteDownResult {
  if (!isValidIsoDate(String(opts.entry_date || '').slice(0, 10))) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `Invalid entry_date '${opts.entry_date}'.`
    );
  }
  const sellMinor = asIntMinor(
    opts.estimated_selling_price_per_unit_minor,
    'estimated_selling_price_per_unit_minor'
  );
  const costToSellMinor = asIntMinor(
    opts.estimated_costs_to_sell_per_unit_minor ?? 0,
    'estimated_costs_to_sell_per_unit_minor'
  );
  if (sellMinor < 0 || costToSellMinor < 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'NRV selling price and selling costs must be non-negative.'
    );
  }

  const next = cloneState(state);
  const carryingBefore = next.total_value_minor;
  const nrvPerUnit = Math.max(0, sellMinor - costToSellMinor);
  const nrvTotal = Math.max(0, Math.round(next.qty_on_hand * nrvPerUnit));
  const writeDownMinor = Math.max(0, carryingBefore - nrvTotal);

  if (writeDownMinor === 0 || carryingBefore === 0) {
    return {
      next_state: next,
      carrying_before_minor: carryingBefore,
      nrv_total_minor: nrvTotal,
      write_down_minor: 0,
      carrying_after_minor: carryingBefore,
      journal_input: null,
      journal_entry: null,
    };
  }

  const nowIso = opts.now_iso || new Date().toISOString();
  const activeLayers = next.layers.filter((l) => l.remaining_qty > 0 && l.remaining_value_minor > 0);
  if (activeLayers.length > 0) {
    const reductions = allocateIntegerByWeights(
      writeDownMinor,
      activeLayers.map((l) => l.remaining_value_minor)
    );
    activeLayers.forEach((l, i) => {
      l.remaining_value_minor = Math.max(0, l.remaining_value_minor - reductions[i]);
      l.unit_cost_minor =
        l.remaining_qty > 0 ? Math.round(l.remaining_value_minor / l.remaining_qty) : 0;
      l.updated_at = nowIso;
    });
  }

  next.total_value_minor = carryingBefore - writeDownMinor;
  next.avg_unit_cost_minor =
    next.qty_on_hand > 0 ? Math.round(next.total_value_minor / next.qty_on_hand) : 0;

  const expCode = (opts.expense_account_code || INVENTORY_WRITEDOWN_EXPENSE_CODE).trim();
  const invCode = (opts.inventory_account_code || '1300').trim();
  const journalInput: PostingJournalInput = {
    id: opts.journal_id || makeJournalId('j_inv_nrv'),
    business_id: next.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: next.branch_id,
    entry_date: String(opts.entry_date).slice(0, 10),
    source_type: 'INVENTORY_WRITEDOWN',
    source_id: opts.writedown_id,
    memo:
      opts.reason_note ||
      `NRV Write-Down ${next.sku_id} (${carryingBefore} -> ${next.total_value_minor} minor)`,
    created_by: opts.created_by,
    created_at: nowIso,
    lines: [
      {
        account_code: expCode,
        branch_id: next.branch_id,
        debit_minor: writeDownMinor,
        credit_minor: 0,
        line_memo: `NRV write-down ${next.sku_id}`.slice(0, 140),
        dimension_tag: `sku:${next.sku_id}`,
      },
      {
        account_code: invCode,
        branch_id: next.branch_id,
        debit_minor: 0,
        credit_minor: writeDownMinor,
        line_memo: `Reduce inventory carrying to NRV ${next.sku_id}`.slice(0, 140),
        dimension_tag: `sku:${next.sku_id}`,
      },
    ],
  };

  return {
    next_state: next,
    carrying_before_minor: carryingBefore,
    nrv_total_minor: nrvTotal,
    write_down_minor: writeDownMinor,
    carrying_after_minor: next.total_value_minor,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Inventory impairment (damage, obsolescence, regulatory recall/expiry) reducing targeted layer or pool
 * down to recoverable_amount_minor.
 */
export function applyImpairmentToState(
  state: SkuValuationState,
  opts: {
    impairment_id: string;
    entry_date: string;
    recoverable_amount_minor: number;
    lot_or_serial?: string | null;
    layer_id?: string | null;
    reason: string;
    expense_account_code?: string;
    inventory_account_code?: string;
    journal_id?: string;
    legal_entity_id?: string;
    created_by?: string;
    now_iso?: string;
  }
): ImpairmentResult {
  if (!isValidIsoDate(String(opts.entry_date || '').slice(0, 10))) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `Invalid entry_date '${opts.entry_date}'.`
    );
  }
  const reason = String(opts.reason || '').trim();
  if (!reason) {
    throw new InventoryValuationError(
      'MISSING_REASON',
      'A reason is required for inventory impairment.'
    );
  }
  const recoverable = asIntMinor(
    opts.recoverable_amount_minor,
    'recoverable_amount_minor'
  );
  if (recoverable < 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'recoverable_amount_minor must be >= 0.'
    );
  }

  const next = cloneState(state);
  const targetLayerId = String(opts.layer_id || '').trim();
  const targetLot = String(opts.lot_or_serial || '').trim();
  const targetLayers =
    targetLayerId || targetLot
      ? next.layers.filter(
          (l) =>
            l.remaining_qty > 0 &&
            ((targetLayerId && l.id === targetLayerId) ||
              (targetLot && (l.lot_or_serial === targetLot || l.batch_no === targetLot)))
        )
      : next.layers.filter((l) => l.remaining_qty > 0);

  if ((targetLayerId || targetLot) && targetLayers.length === 0) {
    throw new InventoryValuationError(
      'LOT_NOT_FOUND',
      `Target lot/layer '${targetLot || targetLayerId}' not found for impairment.`
    );
  }

  const carryingTargeted = targetLayers.length > 0
    ? targetLayers.reduce((s, l) => s + l.remaining_value_minor, 0)
    : next.total_value_minor;
  const impairmentMinor = Math.max(0, carryingTargeted - recoverable);

  if (impairmentMinor === 0 || carryingTargeted === 0) {
    return {
      next_state: next,
      carrying_before_minor: next.total_value_minor,
      recoverable_amount_minor: recoverable,
      impairment_minor: 0,
      carrying_after_minor: next.total_value_minor,
      journal_input: null,
      journal_entry: null,
    };
  }

  const nowIso = opts.now_iso || new Date().toISOString();
  const carryingBeforeTotal = next.total_value_minor;
  if (targetLayers.length > 0) {
    const reductions = allocateIntegerByWeights(
      impairmentMinor,
      targetLayers.map((l) => l.remaining_value_minor)
    );
    targetLayers.forEach((l, i) => {
      l.remaining_value_minor = Math.max(0, l.remaining_value_minor - reductions[i]);
      l.unit_cost_minor =
        l.remaining_qty > 0 ? Math.round(l.remaining_value_minor / l.remaining_qty) : 0;
      l.status = 'IMPAIRED';
      l.updated_at = nowIso;
    });
  }

  next.total_value_minor = Math.max(0, carryingBeforeTotal - impairmentMinor);
  next.avg_unit_cost_minor =
    next.qty_on_hand > 0 ? Math.round(next.total_value_minor / next.qty_on_hand) : 0;

  const expCode = (opts.expense_account_code || INVENTORY_IMPAIRMENT_EXPENSE_CODE).trim();
  const invCode = (opts.inventory_account_code || '1300').trim();
  const journalInput: PostingJournalInput = {
    id: opts.journal_id || makeJournalId('j_inv_imp'),
    business_id: next.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: next.branch_id,
    entry_date: String(opts.entry_date).slice(0, 10),
    source_type: 'INVENTORY_IMPAIRMENT',
    source_id: opts.impairment_id,
    memo: `Impairment · ${next.sku_id}: ${reason}`.slice(0, 200),
    created_by: opts.created_by,
    created_at: nowIso,
    lines: [
      {
        account_code: expCode,
        branch_id: next.branch_id,
        debit_minor: impairmentMinor,
        credit_minor: 0,
        line_memo: `Inventory impairment (${reason})`.slice(0, 140),
        dimension_tag: `sku:${next.sku_id}`,
      },
      {
        account_code: invCode,
        branch_id: next.branch_id,
        debit_minor: 0,
        credit_minor: impairmentMinor,
        line_memo: `Impairment credit ${next.sku_id}`.slice(0, 140),
        dimension_tag: `sku:${next.sku_id}`,
      },
    ],
  };

  return {
    next_state: next,
    carrying_before_minor: carryingBeforeTotal,
    recoverable_amount_minor: recoverable,
    impairment_minor: impairmentMinor,
    carrying_after_minor: next.total_value_minor,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Goods in Transit: Dispatch (Dr 1320 Goods in Transit, Cr AP/Cash/Bank).
 */
export function buildGoodsInTransitDispatchJournalInput(opts: {
  journal_id?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  git_id: string;
  shipment_ref: string;
  sku_id: string;
  dispatch_date: string;
  qty: number;
  unit_cost_minor: number;
  freight_minor?: number;
  customs_minor?: number;
  handling_minor?: number;
  git_account_code?: string;
  credit_account_code?: string; // defaults to '2010' AP
  created_by?: string;
  created_at?: string;
}): {
  total_transit_minor: number;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
} {
  const qty = asPositiveQty(opts.qty);
  const unitCost = asIntMinor(opts.unit_cost_minor, 'unit_cost_minor');
  const freight = asIntMinor(opts.freight_minor ?? 0, 'freight_minor');
  const customs = asIntMinor(opts.customs_minor ?? 0, 'customs_minor');
  const handling = asIntMinor(opts.handling_minor ?? 0, 'handling_minor');
  if (unitCost < 0 || freight < 0 || customs < 0 || handling < 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'GIT unit cost and landed components must be non-negative.'
    );
  }
  const totalTransitMinor = Math.round(qty * unitCost) + freight + customs + handling;
  if (totalTransitMinor <= 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'GIT total_transit_minor must be > 0.'
    );
  }
  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const gitCode = (opts.git_account_code || GOODS_IN_TRANSIT_CODE).trim();
  const creditCode = (opts.credit_account_code || '2010').trim();

  const journalInput: PostingJournalInput = {
    id: opts.journal_id || makeJournalId('j_inv_gitd'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: branchId,
    entry_date: String(opts.dispatch_date).slice(0, 10),
    source_type: 'INVENTORY_GIT',
    source_id: opts.git_id,
    memo: `Goods in Transit Dispatch ${opts.shipment_ref} · ${opts.sku_id} x${qty}`.slice(0, 200),
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: gitCode,
        branch_id: branchId,
        debit_minor: totalTransitMinor,
        credit_minor: 0,
        line_memo: `GIT ${opts.shipment_ref} (${opts.sku_id})`.slice(0, 140),
        dimension_tag: `sku:${opts.sku_id}`,
      },
      {
        account_code: creditCode,
        branch_id: branchId,
        debit_minor: 0,
        credit_minor: totalTransitMinor,
        line_memo: `Supplier / carrier liability ${opts.shipment_ref}`.slice(0, 140),
        dimension_tag: `sku:${opts.sku_id}`,
      },
    ],
  };
  return {
    total_transit_minor: totalTransitMinor,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Goods in Transit: Receive into warehouse valuation state (Cr 1320 GIT, Dr 1300 Inventory + optional shortage/PPV).
 */
export function buildGoodsInTransitReceiveJournalInput(opts: {
  journal_id?: string;
  state: SkuValuationState;
  git_id: string;
  shipment_ref: string;
  receive_date: string;
  qty_received: number;
  qty_short?: number;
  transit_unit_cost_minor: number;
  lot_or_serial?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  git_account_code?: string;
  inventory_account_code?: string;
  shortage_account_code?: string; // defaults to '5105'
  ppv_account_code?: string;
  legal_entity_id?: string;
  created_by?: string;
  now_iso?: string;
}): {
  next_state: SkuValuationState;
  received_value_minor: number;
  shortage_loss_minor: number;
  ppv_minor: number;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
} {
  const qtyReceived = asPositiveQty(opts.qty_received, 'qty_received');
  const qtyShort = Math.max(0, roundQty(opts.qty_short ?? 0));
  const transitUnitCost = asIntMinor(
    opts.transit_unit_cost_minor,
    'transit_unit_cost_minor'
  );
  const receivedTransitMinor = Math.round(qtyReceived * transitUnitCost);
  const shortageLossMinor = Math.round(qtyShort * transitUnitCost);
  const totalClearedGitMinor = receivedTransitMinor + shortageLossMinor;

  const receiptRes = applyReceiptToValuationState(
    opts.state,
    {
      receipt_id: `${opts.git_id}:recv`,
      receipt_date: opts.receive_date,
      qty: qtyReceived,
      unit_cost_minor: transitUnitCost,
      total_actual_minor: receivedTransitMinor,
      lot_or_serial: opts.lot_or_serial,
      batch_no: opts.batch_no,
      expiry_date: opts.expiry_date,
      source_type: 'GIT_RECEIVE',
      credit_account_code: opts.git_account_code || GOODS_IN_TRANSIT_CODE,
      inventory_account_code: opts.inventory_account_code || '1300',
      ppv_account_code: opts.ppv_account_code || PURCHASE_PRICE_VARIANCE_CODE,
      created_by: opts.created_by,
    },
    {
      journal_id: opts.journal_id,
      legal_entity_id: opts.legal_entity_id,
      now_iso: opts.now_iso,
    }
  );

  const branchId = receiptRes.next_state.branch_id;
  const gitCode = (opts.git_account_code || GOODS_IN_TRANSIT_CODE).trim();
  const invCode = (opts.inventory_account_code || '1300').trim();
  const shortageCode = (opts.shortage_account_code || '5105').trim();
  const ppvCode = (opts.ppv_account_code || PURCHASE_PRICE_VARIANCE_CODE).trim();

  const lines: PostingLineInput[] = [];
  if (receiptRes.inventory_posted_minor > 0) {
    lines.push({
      account_code: invCode,
      branch_id: branchId,
      debit_minor: receiptRes.inventory_posted_minor,
      credit_minor: 0,
      line_memo: `GIT received ${opts.shipment_ref}`.slice(0, 140),
      dimension_tag: `sku:${opts.state.sku_id}`,
    });
  }
  if (shortageLossMinor > 0) {
    lines.push({
      account_code: shortageCode,
      branch_id: branchId,
      debit_minor: shortageLossMinor,
      credit_minor: 0,
      line_memo: `GIT shortage loss ${opts.shipment_ref} (x${qtyShort})`.slice(0, 140),
      dimension_tag: `sku:${opts.state.sku_id}`,
    });
  }
  if (receiptRes.ppv_minor > 0) {
    lines.push({
      account_code: ppvCode,
      branch_id: branchId,
      debit_minor: receiptRes.ppv_minor,
      credit_minor: 0,
      line_memo: `GIT receipt PPV ${opts.state.sku_id}`.slice(0, 140),
      dimension_tag: `sku:${opts.state.sku_id}`,
    });
  } else if (receiptRes.ppv_minor < 0) {
    lines.push({
      account_code: ppvCode,
      branch_id: branchId,
      debit_minor: 0,
      credit_minor: Math.abs(receiptRes.ppv_minor),
      line_memo: `GIT receipt favorable PPV ${opts.state.sku_id}`.slice(0, 140),
      dimension_tag: `sku:${opts.state.sku_id}`,
    });
  }
  lines.push({
    account_code: gitCode,
    branch_id: branchId,
    debit_minor: 0,
    credit_minor: totalClearedGitMinor,
    line_memo: `Clear Goods in Transit ${opts.shipment_ref}`.slice(0, 140),
    dimension_tag: `sku:${opts.state.sku_id}`,
  });

  const journalInput: PostingJournalInput = {
    id: opts.journal_id || makeJournalId('j_inv_gitr'),
    business_id: opts.state.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: branchId,
    entry_date: String(opts.receive_date).slice(0, 10),
    source_type: 'INVENTORY_GIT',
    source_id: opts.git_id,
    memo: `Goods in Transit Receive ${opts.shipment_ref} · ${opts.state.sku_id} x${qtyReceived}`.slice(0, 200),
    created_by: opts.created_by,
    created_at: opts.now_iso,
    lines,
  };

  return {
    next_state: receiptRes.next_state,
    received_value_minor: receiptRes.inventory_posted_minor,
    shortage_loss_minor: shortageLossMinor,
    ppv_minor: receiptRes.ppv_minor,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Consignment Out: Dispatch business-owned stock to a consignee/agent.
 * Moves carrying value from Inventory Asset (1300) to Consignment Stock Outbound (1330).
 */
export function buildConsignmentOutDispatchJournalInput(opts: {
  journal_id?: string;
  state: SkuValuationState;
  consignment_id: string;
  lot_ref: string;
  dispatch_date: string;
  qty: number;
  lot_or_serial?: string | null;
  inventory_account_code?: string;
  consignment_asset_code?: string;
  legal_entity_id?: string;
  created_by?: string;
  now_iso?: string;
}): {
  next_state: SkuValuationState;
  transferred_value_minor: number;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
} {
  const issueRes = applyIssueToValuationState(
    opts.state,
    {
      issue_id: `${opts.consignment_id}:out`,
      issue_date: opts.dispatch_date,
      qty: opts.qty,
      lot_or_serial: opts.lot_or_serial,
      cogs_account_code: opts.consignment_asset_code || CONSIGNMENT_OUT_ASSET_CODE,
      inventory_account_code: opts.inventory_account_code || '1300',
      memo: `Consignment Out Dispatch ${opts.lot_ref} · ${opts.state.sku_id} x${opts.qty}`,
      created_by: opts.created_by,
    },
    {
      journal_id: opts.journal_id || makeJournalId('j_inv_coutd'),
      legal_entity_id: opts.legal_entity_id,
      now_iso: opts.now_iso,
    }
  );
  const journalInput: PostingJournalInput = {
    ...issueRes.journal_input,
    source_type: 'INVENTORY_CONSIGNMENT',
    source_id: opts.consignment_id,
  };
  return {
    next_state: issueRes.next_state,
    transferred_value_minor: issueRes.cogs_minor,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Consignment Out: Consignee sells stock -> relieve 1330 Consignment Stock Outbound to 5010 COGS.
 */
export function buildConsignmentOutSaleJournalInput(opts: {
  journal_id?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  consignment_id: string;
  lot_ref: string;
  sale_date: string;
  sku_id: string;
  qty: number;
  unit_cost_minor: number;
  total_cost_minor?: number;
  cogs_account_code?: string;
  consignment_asset_code?: string;
  created_by?: string;
  created_at?: string;
}): {
  cogs_minor: number;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
} {
  const qty = asPositiveQty(opts.qty);
  const cogsMinor =
    opts.total_cost_minor !== undefined
      ? asIntMinor(opts.total_cost_minor, 'total_cost_minor')
      : Math.round(qty * asIntMinor(opts.unit_cost_minor, 'unit_cost_minor'));
  if (cogsMinor <= 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'Consignment out sale cogsMinor must be > 0.'
    );
  }
  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const cogsCode = (opts.cogs_account_code || '5010').trim();
  const consCode = (opts.consignment_asset_code || CONSIGNMENT_OUT_ASSET_CODE).trim();

  const journalInput: PostingJournalInput = {
    id: opts.journal_id || makeJournalId('j_inv_couts'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: branchId,
    entry_date: String(opts.sale_date).slice(0, 10),
    source_type: 'INVENTORY_CONSIGNMENT',
    source_id: opts.consignment_id,
    memo: `Consignment Out Sale COGS ${opts.lot_ref} · ${opts.sku_id} x${qty}`.slice(0, 200),
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: cogsCode,
        branch_id: branchId,
        debit_minor: cogsMinor,
        credit_minor: 0,
        line_memo: `COGS on consignment sale ${opts.lot_ref}`.slice(0, 140),
        dimension_tag: `sku:${opts.sku_id}`,
      },
      {
        account_code: consCode,
        branch_id: branchId,
        debit_minor: 0,
        credit_minor: cogsMinor,
        line_memo: `Relieve consignment stock ${opts.lot_ref}`.slice(0, 140),
        dimension_tag: `sku:${opts.sku_id}`,
      },
    ],
  };
  return {
    cogs_minor: cogsMinor,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Consignment Out: Unsold stock returned by consignee back into warehouse inventory (Dr 1300, Cr 1330).
 */
export function buildConsignmentOutReturnJournalInput(opts: {
  journal_id?: string;
  state: SkuValuationState;
  consignment_id: string;
  lot_ref: string;
  return_date: string;
  qty: number;
  unit_cost_minor: number;
  lot_or_serial?: string | null;
  inventory_account_code?: string;
  consignment_asset_code?: string;
  legal_entity_id?: string;
  created_by?: string;
  now_iso?: string;
}): {
  next_state: SkuValuationState;
  returned_value_minor: number;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
} {
  const receiptRes = applyReceiptToValuationState(
    opts.state,
    {
      receipt_id: `${opts.consignment_id}:ret`,
      receipt_date: opts.return_date,
      qty: opts.qty,
      unit_cost_minor: opts.unit_cost_minor,
      lot_or_serial: opts.lot_or_serial || opts.lot_ref,
      source_type: 'CONSIGNMENT_OUT_RETURN',
      inventory_account_code: opts.inventory_account_code || '1300',
      credit_account_code: opts.consignment_asset_code || CONSIGNMENT_OUT_ASSET_CODE,
      memo: `Consignment Out Return ${opts.lot_ref} · ${opts.state.sku_id} x${opts.qty}`,
      created_by: opts.created_by,
    },
    {
      journal_id: opts.journal_id || makeJournalId('j_inv_coutr'),
      legal_entity_id: opts.legal_entity_id,
      now_iso: opts.now_iso,
    }
  );
  const journalInput: PostingJournalInput = {
    ...receiptRes.journal_input,
    source_type: 'INVENTORY_CONSIGNMENT',
    source_id: opts.consignment_id,
  };
  return {
    next_state: receiptRes.next_state,
    returned_value_minor: receiptRes.inventory_posted_minor,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Consignment In Sale: Consignment stock held on behalf of a third-party consignor is sold.
 * Under IAS 2, consignment-in stock is NOT recognized in 1300 Inventory Asset upon receipt;
 * at point of sale, COGS (5010) and Consignor Payable (2020) are recognized for agreed remittance.
 */
export function buildConsignmentInSaleJournalInput(opts: {
  journal_id?: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  consignment_id: string;
  lot_ref: string;
  sale_date: string;
  sku_id: string;
  qty: number;
  agreed_remit_unit_minor: number;
  cogs_account_code?: string;
  consignor_payable_code?: string;
  created_by?: string;
  created_at?: string;
}): {
  remit_total_minor: number;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
} {
  const qty = asPositiveQty(opts.qty);
  const unitRemit = asIntMinor(
    opts.agreed_remit_unit_minor,
    'agreed_remit_unit_minor'
  );
  const remitTotal = Math.round(qty * unitRemit);
  if (remitTotal <= 0) {
    throw new InventoryValuationError(
      'INVALID_AMOUNT',
      'Consignment in remittance total must be > 0.'
    );
  }
  const branchId = (opts.branch_id || 'main').trim() || 'main';
  const cogsCode = (opts.cogs_account_code || '5010').trim();
  const payableCode = (opts.consignor_payable_code || CONSIGNOR_PAYABLE_CODE).trim();

  const journalInput: PostingJournalInput = {
    id: opts.journal_id || makeJournalId('j_inv_cins'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: branchId,
    entry_date: String(opts.sale_date).slice(0, 10),
    source_type: 'INVENTORY_CONSIGNMENT',
    source_id: opts.consignment_id,
    memo: `Consignment In Sale Remittance ${opts.lot_ref} · ${opts.sku_id} x${qty}`.slice(0, 200),
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: cogsCode,
        branch_id: branchId,
        debit_minor: remitTotal,
        credit_minor: 0,
        line_memo: `Consignment COGS due to consignor ${opts.lot_ref}`.slice(0, 140),
        dimension_tag: `sku:${opts.sku_id}`,
      },
      {
        account_code: payableCode,
        branch_id: branchId,
        debit_minor: 0,
        credit_minor: remitTotal,
        line_memo: `Consignor payable ${opts.lot_ref}`.slice(0, 140),
        dimension_tag: `sku:${opts.sku_id}`,
      },
    ],
  };

  return {
    remit_total_minor: remitTotal,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

/**
 * Stock adjustments (gains, losses, damage, expiry, theft, opening balance) with mandatory reason.
 */
export function applyStockAdjustmentToState(
  state: SkuValuationState,
  opts: {
    adjustment_id: string;
    entry_date: string;
    qty_delta: number;
    unit_cost_minor?: number; // required for positive adjustment when state has 0 avg cost
    lot_or_serial?: string | null;
    layer_id?: string | null;
    reason_code: StockAdjustmentReasonCode;
    reason_note: string;
    inventory_account_code?: string;
    gain_account_code?: string;
    loss_account_code?: string;
    journal_id?: string;
    legal_entity_id?: string;
    created_by?: string;
    now_iso?: string;
  }
): StockAdjustmentResult {
  if (!isValidIsoDate(String(opts.entry_date || '').slice(0, 10))) {
    throw new InventoryValuationError(
      'INVALID_DATE',
      `Invalid entry_date '${opts.entry_date}'.`
    );
  }
  const qtyDelta = roundQty(Number(opts.qty_delta || 0));
  if (!Number.isFinite(qtyDelta) || qtyDelta === 0) {
    throw new InventoryValuationError(
      'INVALID_QUANTITY',
      'Stock adjustment qty_delta must be non-zero.'
    );
  }
  if (!(STOCK_ADJUSTMENT_REASON_CODES as readonly string[]).includes(opts.reason_code)) {
    throw new InventoryValuationError(
      'MISSING_REASON',
      `Invalid stock adjustment reason_code '${opts.reason_code}'.`
    );
  }
  const reasonNote = String(opts.reason_note || '').trim();
  if (!reasonNote) {
    throw new InventoryValuationError(
      'MISSING_REASON',
      'A non-empty reason_note is required for every stock adjustment.'
    );
  }

  const invCode = (opts.inventory_account_code || '1300').trim();
  const nowIso = opts.now_iso || new Date().toISOString();

  if (qtyDelta > 0) {
    const unitCost =
      opts.unit_cost_minor !== undefined
        ? asIntMinor(opts.unit_cost_minor, 'unit_cost_minor')
        : state.standard_cost_minor ?? state.avg_unit_cost_minor;
    if (unitCost <= 0) {
      throw new InventoryValuationError(
        'INVALID_AMOUNT',
        'Positive stock adjustment requires unit_cost_minor > 0.'
      );
    }
    const gainCode =
      opts.gain_account_code ||
      (opts.reason_code === 'OPENING_BALANCE'
        ? OWNER_CAPITAL_CODE
        : INVENTORY_GAIN_RECOVERY_CODE);

    const rcpt = applyReceiptToValuationState(
      state,
      {
        receipt_id: opts.adjustment_id,
        receipt_date: opts.entry_date,
        qty: qtyDelta,
        unit_cost_minor: unitCost,
        lot_or_serial: opts.lot_or_serial,
        source_type: `ADJUSTMENT:${opts.reason_code}`,
        inventory_account_code: invCode,
        credit_account_code: gainCode,
        memo: `Stock Adjustment +${qtyDelta} [${opts.reason_code}]: ${reasonNote}`,
        created_by: opts.created_by,
      },
      {
        journal_id: opts.journal_id || makeJournalId('j_inv_adj'),
        legal_entity_id: opts.legal_entity_id,
        now_iso: nowIso,
      }
    );

    const journalInput: PostingJournalInput = {
      ...rcpt.journal_input,
      source_type: 'INVENTORY_ADJUSTMENT',
      source_id: opts.adjustment_id,
    };
    return {
      next_state: rcpt.next_state,
      qty_delta: qtyDelta,
      adjustment_minor: rcpt.inventory_posted_minor,
      reason_code: opts.reason_code,
      reason_note: reasonNote,
      journal_input: journalInput,
      journal_entry: assertBalancedViaErpEngine(journalInput),
    };
  }

  // Negative adjustment
  const absQty = Math.abs(qtyDelta);
  const lossCode =
    opts.loss_account_code ||
    (opts.reason_code === 'DAMAGE'
      ? INVENTORY_IMPAIRMENT_EXPENSE_CODE
      : '5105');

  const iss = applyIssueToValuationState(
    state,
    {
      issue_id: opts.adjustment_id,
      issue_date: opts.entry_date,
      qty: absQty,
      lot_or_serial: opts.lot_or_serial,
      layer_id: opts.layer_id,
      cogs_account_code: lossCode,
      inventory_account_code: invCode,
      memo: `Stock Adjustment -${absQty} [${opts.reason_code}]: ${reasonNote}`,
      created_by: opts.created_by,
    },
    {
      journal_id: opts.journal_id || makeJournalId('j_inv_adj'),
      legal_entity_id: opts.legal_entity_id,
      now_iso: nowIso,
    }
  );

  const journalInput: PostingJournalInput = {
    ...iss.journal_input,
    source_type: 'INVENTORY_ADJUSTMENT',
    source_id: opts.adjustment_id,
  };
  return {
    next_state: iss.next_state,
    qty_delta: qtyDelta,
    adjustment_minor: iss.cogs_minor,
    reason_code: opts.reason_code,
    reason_note: reasonNote,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

export type ValuationSimulationEvent =
  | {
      kind: 'RECEIPT';
      id: string;
      date: string;
      qty: number;
      unit_cost_minor: number;
      landed_addon_minor?: number;
      lot_or_serial?: string;
    }
  | {
      kind: 'ISSUE';
      id: string;
      date: string;
      qty: number;
      lot_or_serial?: string;
    }
  | {
      kind: 'NRV_WRITEDOWN';
      id: string;
      date: string;
      estimated_selling_price_per_unit_minor: number;
      estimated_costs_to_sell_per_unit_minor?: number;
    }
  | {
      kind: 'IMPAIRMENT';
      id: string;
      date: string;
      recoverable_amount_minor: number;
      lot_or_serial?: string;
      reason: string;
    }
  | {
      kind: 'ADJUSTMENT';
      id: string;
      date: string;
      qty_delta: number;
      unit_cost_minor?: number;
      lot_or_serial?: string;
      reason_code: StockAdjustmentReasonCode;
      reason_note: string;
    };

export interface ValuationSimulationSummary {
  method: InventoryValuationMethod;
  ending_qty: number;
  ending_value_minor: number;
  ending_unit_cost_minor: number;
  total_receipts_actual_minor: number;
  total_cogs_minor: number;
  total_ppv_minor: number;
  total_writedown_minor: number;
  total_impairment_minor: number;
  journals: JournalEntryRecord[];
  state: SkuValuationState;
}

/**
 * Deterministic simulator for comparing valuation methods across an identical sequence of movements.
 */
export function simulateValuationDataset(opts: {
  business_id: string;
  sku_id: string;
  category?: string;
  method: InventoryValuationMethod;
  standard_cost_minor?: number | null;
  events: readonly ValuationSimulationEvent[];
}): ValuationSimulationSummary {
  let state = createEmptySkuValuationState({
    business_id: opts.business_id,
    sku_id: opts.sku_id,
    category: opts.category,
    method: opts.method,
    standard_cost_minor: opts.standard_cost_minor ?? null,
  });

  let totalReceiptsActualMinor = 0;
  let totalCogsMinor = 0;
  let totalPpvMinor = 0;
  let totalWritedownMinor = 0;
  let totalImpairmentMinor = 0;
  const journals: JournalEntryRecord[] = [];

  for (const ev of opts.events) {
    if (ev.kind === 'RECEIPT') {
      const res = applyReceiptToValuationState(state, {
        receipt_id: ev.id,
        receipt_date: ev.date,
        qty: ev.qty,
        unit_cost_minor: ev.unit_cost_minor,
        landed_addon_minor: ev.landed_addon_minor ?? 0,
        lot_or_serial: ev.lot_or_serial,
      });
      state = res.next_state;
      totalReceiptsActualMinor += res.actual_total_minor;
      totalPpvMinor += res.ppv_minor;
      journals.push(res.journal_entry);
    } else if (ev.kind === 'ISSUE') {
      const res = applyIssueToValuationState(state, {
        issue_id: ev.id,
        issue_date: ev.date,
        qty: ev.qty,
        lot_or_serial: ev.lot_or_serial,
      });
      state = res.next_state;
      totalCogsMinor += res.cogs_minor;
      journals.push(res.journal_entry);
    } else if (ev.kind === 'NRV_WRITEDOWN') {
      const res = applyNrvWriteDownToState(state, {
        writedown_id: ev.id,
        entry_date: ev.date,
        estimated_selling_price_per_unit_minor:
          ev.estimated_selling_price_per_unit_minor,
        estimated_costs_to_sell_per_unit_minor:
          ev.estimated_costs_to_sell_per_unit_minor ?? 0,
      });
      state = res.next_state;
      totalWritedownMinor += res.write_down_minor;
      if (res.journal_entry) journals.push(res.journal_entry);
    } else if (ev.kind === 'IMPAIRMENT') {
      const res = applyImpairmentToState(state, {
        impairment_id: ev.id,
        entry_date: ev.date,
        recoverable_amount_minor: ev.recoverable_amount_minor,
        lot_or_serial: ev.lot_or_serial,
        reason: ev.reason,
      });
      state = res.next_state;
      totalImpairmentMinor += res.impairment_minor;
      if (res.journal_entry) journals.push(res.journal_entry);
    } else if (ev.kind === 'ADJUSTMENT') {
      const res = applyStockAdjustmentToState(state, {
        adjustment_id: ev.id,
        entry_date: ev.date,
        qty_delta: ev.qty_delta,
        unit_cost_minor: ev.unit_cost_minor,
        lot_or_serial: ev.lot_or_serial,
        reason_code: ev.reason_code,
        reason_note: ev.reason_note,
      });
      state = res.next_state;
      journals.push(res.journal_entry);
    }
  }

  return {
    method: opts.method,
    ending_qty: state.qty_on_hand,
    ending_value_minor: state.total_value_minor,
    ending_unit_cost_minor: state.avg_unit_cost_minor,
    total_receipts_actual_minor: totalReceiptsActualMinor,
    total_cogs_minor: totalCogsMinor,
    total_ppv_minor: totalPpvMinor,
    total_writedown_minor: totalWritedownMinor,
    total_impairment_minor: totalImpairmentMinor,
    journals,
    state,
  };
}
