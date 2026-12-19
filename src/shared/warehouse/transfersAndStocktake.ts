import {
  GOODS_IN_TRANSIT_CODE,
  INTER_BRANCH_DUE_FROM_CODE,
  INTER_BRANCH_DUE_TO_CODE,
  INVENTORY_GAIN_RECOVERY_CODE,
  INVENTORY_IMPAIRMENT_EXPENSE_CODE,
  isValidIsoDate,
  makeJournalId,
  type PostingJournalInput,
  type PostingLineInput,
} from '../accounting/posting.ts';
import {
  applyIssueToValuationState,
  applyReceiptToValuationState,
  applyStockAdjustmentToState,
  assertBalancedViaErpEngine,
  buildGoodsInTransitReceiveJournalInput,
  InventoryValuationError,
  type SkuValuationState,
  type StockAdjustmentReasonCode,
} from '../inventory/valuation.ts';
import type { JournalEntryRecord } from '../types.ts';

export type TransferOrderStatus =
  | 'DRAFT'
  | 'IN_TRANSIT'
  | 'PARTIALLY_RECEIVED'
  | 'RECEIVED';

export type TransferScope = 'INTRA_BRANCH' | 'INTER_BRANCH';

export type StockReservationStatus =
  | 'ACTIVE'
  | 'PARTIAL'
  | 'FULFILLED'
  | 'RELEASED'
  | 'EXPIRED';

export type StockReservationRefType =
  | 'SALES_ORDER'
  | 'TRANSFER_ORDER'
  | 'POS_HOLD'
  | 'QUOTE'
  | 'OTHER';

export type StocktakeSessionType = 'FULL' | 'CYCLE_COUNT';

export type StocktakeSessionStatus =
  | 'DRAFT'
  | 'COUNTING'
  | 'VARIANCE_REVIEW'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'POSTED'
  | 'REJECTED';

export interface WarehouseStockProjection {
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  warehouse_name?: string;
  sku_id: string;
  sku_code?: string;
  sku_name: string;
  barcode?: string | null;
  category: string;
  unit: string;
  on_hand_qty: number;
  reserved_qty: number;
  available_qty: number;
  in_transit_in_qty: number;
  unit_cost_minor: number;
  stock_value_minor: number;
  reorder_point: number;
  reorder_qty: number;
  min_qty: number;
  max_qty: number | null;
  needs_reorder: boolean;
  suggested_order_qty: number;
}

export interface WarehouseReorderRuleRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  min_qty: number;
  reorder_point: number;
  reorder_qty: number;
  max_qty: number | null;
  preferred_supplier?: string | null;
  lead_time_days: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: boolean | number;
  note?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StockReservationRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  sku_id: string;
  reference_type: StockReservationRefType;
  reference_id: string;
  qty_reserved: number;
  qty_fulfilled: number;
  status: StockReservationStatus;
  expires_at?: string | null;
  note?: string | null;
  created_by?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface StockTransferOrderRecord {
  id: string;
  business_id: string;
  transfer_no: string;
  transfer_scope: TransferScope;
  from_branch_id: string;
  from_warehouse_id: string;
  to_branch_id: string;
  to_warehouse_id: string;
  status: TransferOrderStatus;
  transfer_date: string;
  expected_arrival_date?: string | null;
  dispatched_at?: string | null;
  received_at?: string | null;
  total_requested_qty: number;
  total_dispatched_qty: number;
  total_received_qty: number;
  total_short_qty: number;
  total_cost_minor: number;
  received_cost_minor: number;
  shortage_loss_minor: number;
  dispatch_journal_id?: string | null;
  receive_journal_ids_json?: string | null;
  reservation_ids_json?: string | null;
  notes?: string | null;
  created_by?: string | null;
  dispatched_by?: string | null;
  received_by?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface StockTransferLineRecord {
  id: string;
  transfer_id: string;
  business_id: string;
  sku_id: string;
  sku_name: string;
  barcode?: string | null;
  qty_requested: number;
  qty_dispatched: number;
  qty_received: number;
  qty_short: number;
  unit_cost_minor: number;
  dispatched_value_minor: number;
  received_value_minor: number;
  shortage_value_minor: number;
  lot_or_serial?: string | null;
  expiry_date?: string | null;
  updated_at: string;
}

export interface StocktakeSessionRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  session_no: string;
  session_type: StocktakeSessionType;
  blind_count: boolean | number;
  status: StocktakeSessionStatus;
  count_date: string;
  approval_id?: string | null;
  requested_by?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  posted_by?: string | null;
  posted_at?: string | null;
  rejected_reason?: string | null;
  total_variance_qty: number;
  total_gain_minor: number;
  total_loss_minor: number;
  net_variance_minor: number;
  adjustment_journal_ids_json?: string | null;
  notes?: string | null;
  idempotency_key: string;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StocktakeLineRecord {
  id: string;
  session_id: string;
  business_id: string;
  sku_id: string;
  sku_name: string;
  barcode?: string | null;
  system_qty: number | null;
  system_unit_cost_minor: number | null;
  system_value_minor: number | null;
  counted_qty: number | null;
  variance_qty: number | null;
  variance_minor: number | null;
  reason_code?: string | null;
  reason_note?: string | null;
  counted_by?: string | null;
  counted_at?: string | null;
  offline_count_uuid?: string | null;
  scan_count: number;
  updated_at: string;
}

export class WarehouseDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'WarehouseDomainError';
    this.code = code;
    this.status = status;
  }
}

function roundQty(qty: number): number {
  return Math.round((Number(qty || 0) + Number.EPSILON) * 1_000_000) / 1_000_000;
}

function asPositiveQty(qty: number, field = 'qty'): number {
  const n = roundQty(qty);
  if (!Number.isFinite(n) || n <= 0) {
    throw new WarehouseDomainError('INVALID_QUANTITY', `${field} must be greater than zero.`, 400);
  }
  return n;
}

function asNonNegativeQty(qty: number, field = 'qty'): number {
  const n = roundQty(qty);
  if (!Number.isFinite(n) || n < 0) {
    throw new WarehouseDomainError('INVALID_QUANTITY', `${field} must be zero or positive.`, 400);
  }
  return n;
}

function asIntMinor(value: number, field = 'amount_minor'): number {
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n)) {
    throw new WarehouseDomainError('INVALID_AMOUNT', `${field} must be an integer minor-unit amount.`, 400);
  }
  return n;
}

export function resolveTransferScope(
  fromBranchId: string,
  fromWarehouseId: string,
  toBranchId: string,
  toWarehouseId: string
): TransferScope {
  const fb = String(fromBranchId || '').trim();
  const fw = String(fromWarehouseId || '').trim();
  const tb = String(toBranchId || '').trim();
  const tw = String(toWarehouseId || '').trim();
  if (!fb || !fw || !tb || !tw) {
    throw new WarehouseDomainError(
      'INVALID_LOCATION',
      'Source and destination branch_id and warehouse_id are required.',
      400
    );
  }
  if (fb === tb && fw === tw) {
    throw new WarehouseDomainError(
      'SAME_WAREHOUSE_TRANSFER',
      'Source and destination warehouse cannot be identical.',
      400
    );
  }
  return fb === tb ? 'INTRA_BRANCH' : 'INTER_BRANCH';
}

export function computeAvailableStockQty(opts: {
  on_hand_qty: number;
  reserved_qty: number;
}): number {
  const onHand = roundQty(Math.max(0, Number(opts.on_hand_qty || 0)));
  const reserved = roundQty(Math.max(0, Number(opts.reserved_qty || 0)));
  return roundQty(Math.max(0, onHand - reserved));
}

export function resolveEffectiveReorderRule(
  rules: readonly WarehouseReorderRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    warehouse_id: string;
    sku_id: string;
    as_of_date: string;
  }
): WarehouseReorderRuleRecord | null {
  const asOf = String(opts.as_of_date || '').slice(0, 10);
  const candidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.sku_id !== opts.sku_id) return false;
    if (!r.active || r.active === 0) return false;
    const branchMatch = r.branch_id === opts.branch_id || r.branch_id === '*';
    const whMatch = r.warehouse_id === opts.warehouse_id || r.warehouse_id === '*';
    if (!branchMatch || !whMatch) return false;
    if (r.effective_from && asOf < r.effective_from.slice(0, 10)) return false;
    if (r.effective_to && asOf > r.effective_to.slice(0, 10)) return false;
    return true;
  });
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const score = (r: WarehouseReorderRuleRecord) =>
      (r.branch_id === opts.branch_id ? 2 : 0) + (r.warehouse_id === opts.warehouse_id ? 1 : 0);
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    return String(b.effective_from).localeCompare(String(a.effective_from));
  });
  return candidates[0];
}

export function evaluateReorderRequirement(opts: {
  on_hand_qty: number;
  reserved_qty: number;
  in_transit_in_qty?: number;
  rule: Pick<WarehouseReorderRuleRecord, 'min_qty' | 'reorder_point' | 'reorder_qty' | 'max_qty'> | null;
  fallback_reorder_level?: number;
}): {
  available_qty: number;
  effective_position_qty: number;
  reorder_point: number;
  needs_reorder: boolean;
  suggested_order_qty: number;
} {
  const availableQty = computeAvailableStockQty({
    on_hand_qty: opts.on_hand_qty,
    reserved_qty: opts.reserved_qty,
  });
  const inTransit = roundQty(Math.max(0, Number(opts.in_transit_in_qty || 0)));
  const effectivePosition = roundQty(availableQty + inTransit);
  const reorderPoint = roundQty(
    Math.max(0, Number(opts.rule?.reorder_point ?? opts.fallback_reorder_level ?? 0))
  );
  const minQty = roundQty(Math.max(0, Number(opts.rule?.min_qty ?? 0)));
  const configuredQty = roundQty(Math.max(0, Number(opts.rule?.reorder_qty ?? 0)));
  const maxQty =
    opts.rule?.max_qty !== undefined && opts.rule?.max_qty !== null
      ? roundQty(Math.max(0, Number(opts.rule.max_qty)))
      : null;

  const threshold = Math.max(reorderPoint, minQty);
  const needsReorder = threshold > 0 && effectivePosition <= threshold;
  let suggested = 0;
  if (needsReorder) {
    if (maxQty !== null && maxQty > effectivePosition) {
      suggested = roundQty(Math.max(configuredQty, maxQty - effectivePosition));
    } else if (configuredQty > 0) {
      suggested = configuredQty;
    } else {
      suggested = roundQty(Math.max(1, threshold - effectivePosition));
    }
  }
  return {
    available_qty: availableQty,
    effective_position_qty: effectivePosition,
    reorder_point: reorderPoint,
    needs_reorder: needsReorder,
    suggested_order_qty: suggested,
  };
}

export function validateNewReservation(opts: {
  on_hand_qty: number;
  already_reserved_qty: number;
  requested_qty: number;
}): {
  qty_reserved: number;
  available_before: number;
  reserved_after: number;
  available_after: number;
} {
  const qty = asPositiveQty(opts.requested_qty, 'qty_reserved');
  const onHand = roundQty(Math.max(0, Number(opts.on_hand_qty || 0)));
  const reserved = roundQty(Math.max(0, Number(opts.already_reserved_qty || 0)));
  const availableBefore = computeAvailableStockQty({
    on_hand_qty: onHand,
    reserved_qty: reserved,
  });
  if (availableBefore + 1e-9 < qty) {
    throw new WarehouseDomainError(
      'INSUFFICIENT_AVAILABLE_STOCK',
      `Only ${availableBefore} units available to reserve (on hand ${onHand}, reserved ${reserved}, requested ${qty}).`,
      409
    );
  }
  const reservedAfter = roundQty(reserved + qty);
  const availableAfter = computeAvailableStockQty({
    on_hand_qty: onHand,
    reserved_qty: reservedAfter,
  });
  return {
    qty_reserved: qty,
    available_before: availableBefore,
    reserved_after: reservedAfter,
    available_after: availableAfter,
  };
}

export function applyReservationTransition(
  reservation: StockReservationRecord,
  opts: {
    action: 'RELEASE' | 'FULFILL';
    qty?: number;
    now_iso?: string;
  }
): {
  next_reservation: StockReservationRecord;
  reserved_qty_delta: number;
} {
  if (reservation.status !== 'ACTIVE' && reservation.status !== 'PARTIAL') {
    throw new WarehouseDomainError(
      'INVALID_RESERVATION_STATE',
      `Reservation ${reservation.id} is already ${reservation.status}.`,
      409
    );
  }
  const nowIso = opts.now_iso || new Date().toISOString();
  const remaining = roundQty(
    Math.max(0, Number(reservation.qty_reserved) - Number(reservation.qty_fulfilled || 0))
  );
  if (opts.action === 'RELEASE') {
    return {
      next_reservation: {
        ...reservation,
        status: 'RELEASED',
        updated_at: nowIso,
      },
      reserved_qty_delta: -remaining,
    };
  }
  const fulfillQty = opts.qty !== undefined ? asPositiveQty(opts.qty, 'fulfill_qty') : remaining;
  if (fulfillQty - remaining > 1e-9) {
    throw new WarehouseDomainError(
      'OVER_FULFILLMENT',
      `Cannot fulfill ${fulfillQty}; only ${remaining} remains on reservation ${reservation.id}.`,
      409
    );
  }
  const nextFulfilled = roundQty(Number(reservation.qty_fulfilled || 0) + fulfillQty);
  const stillRemaining = roundQty(Number(reservation.qty_reserved) - nextFulfilled);
  return {
    next_reservation: {
      ...reservation,
      qty_fulfilled: nextFulfilled,
      status: stillRemaining <= 1e-9 ? 'FULFILLED' : 'PARTIAL',
      updated_at: nowIso,
    },
    reserved_qty_delta: -fulfillQty,
  };
}

export interface TransferDispatchPlanResult {
  transfer_scope: TransferScope;
  from_branch_id: string;
  from_warehouse_id: string;
  to_branch_id: string;
  to_warehouse_id: string;
  total_dispatched_qty: number;
  total_cost_minor: number;
  line_results: Array<{
    line_id: string;
    sku_id: string;
    qty_dispatched: number;
    unit_cost_minor: number;
    dispatched_value_minor: number;
    next_source_state: SkuValuationState;
  }>;
  journal_input: PostingJournalInput;
  journal_entry: JournalEntryRecord;
}

/**
 * Transitions a DRAFT transfer order into IN_TRANSIT.
 * Relieves source warehouse Inventory Asset (1300) and debits Goods in Transit (1320)
 * in exact integer minor units.
 */
export function buildTransferDispatchPlan(opts: {
  transfer: StockTransferOrderRecord;
  lines: Array<{
    line: StockTransferLineRecord;
    source_state: SkuValuationState;
    qty_to_dispatch?: number;
  }>;
  dispatch_date: string;
  journal_id?: string;
  legal_entity_id?: string;
  git_account_code?: string;
  inventory_account_code?: string;
  created_by?: string;
  now_iso?: string;
}): TransferDispatchPlanResult {
  if (opts.transfer.status !== 'DRAFT') {
    throw new WarehouseDomainError(
      'INVALID_TRANSFER_STATE',
      `Transfer ${opts.transfer.transfer_no} must be DRAFT to dispatch (current: ${opts.transfer.status}).`,
      409
    );
  }
  const dispatchDate = String(opts.dispatch_date || '').slice(0, 10);
  if (!isValidIsoDate(dispatchDate)) {
    throw new WarehouseDomainError('INVALID_DATE', `Invalid dispatch_date '${opts.dispatch_date}'.`, 400);
  }
  if (!opts.lines || opts.lines.length === 0) {
    throw new WarehouseDomainError('EMPTY_TRANSFER', 'Transfer order has no lines to dispatch.', 400);
  }

  const scope = resolveTransferScope(
    opts.transfer.from_branch_id,
    opts.transfer.from_warehouse_id,
    opts.transfer.to_branch_id,
    opts.transfer.to_warehouse_id
  );
  const nowIso = opts.now_iso || new Date().toISOString();
  const gitCode = (opts.git_account_code || GOODS_IN_TRANSIT_CODE).trim();
  const invCode = (opts.inventory_account_code || '1300').trim();
  const journalId = opts.journal_id || makeJournalId('j_trf_disp');

  const lineResults: TransferDispatchPlanResult['line_results'] = [];
  const jLines: PostingLineInput[] = [];
  let totalQty = 0;
  let totalCostMinor = 0;

  for (const item of opts.lines) {
    const qty = asPositiveQty(item.qty_to_dispatch ?? item.line.qty_requested, 'qty_dispatched');
    let issueRes;
    try {
      issueRes = applyIssueToValuationState(
        item.source_state,
        {
          issue_id: `${opts.transfer.id}:disp:${item.line.sku_id}`,
          issue_date: dispatchDate,
          qty,
          lot_or_serial: item.line.lot_or_serial,
          cogs_account_code: gitCode,
          inventory_account_code: invCode,
          memo: `Transfer dispatch ${opts.transfer.transfer_no} · ${item.line.sku_id} x${qty}`,
          created_by: opts.created_by,
        },
        {
          journal_id: journalId,
          legal_entity_id: opts.legal_entity_id,
          now_iso: nowIso,
        }
      );
    } catch (err) {
      if (err instanceof InventoryValuationError) {
        throw new WarehouseDomainError(err.code, err.message, err.status);
      }
      throw err;
    }

    const lineValueMinor = issueRes.cogs_minor;
    const unitCostMinor = lineValueMinor > 0 ? Math.round(lineValueMinor / qty) : item.source_state.avg_unit_cost_minor;
    totalQty = roundQty(totalQty + qty);
    totalCostMinor += lineValueMinor;

    lineResults.push({
      line_id: item.line.id,
      sku_id: item.line.sku_id,
      qty_dispatched: qty,
      unit_cost_minor: unitCostMinor,
      dispatched_value_minor: lineValueMinor,
      next_source_state: issueRes.next_state,
    });

    if (lineValueMinor > 0) {
      jLines.push({
        account_code: gitCode,
        branch_id: opts.transfer.from_branch_id,
        debit_minor: lineValueMinor,
        credit_minor: 0,
        line_memo: `GIT dispatch ${opts.transfer.transfer_no} (${item.line.sku_id} x${qty})`.slice(0, 140),
        dimension_tag: `sku:${item.line.sku_id}`,
      });
      jLines.push({
        account_code: invCode,
        branch_id: opts.transfer.from_branch_id,
        debit_minor: 0,
        credit_minor: lineValueMinor,
        line_memo: `Relieve WH ${opts.transfer.from_warehouse_id} stock (${item.line.sku_id})`.slice(0, 140),
        dimension_tag: `sku:${item.line.sku_id}`,
      });
    }
  }

  // Fallback synthetic zero check: only construct journal when value > 0
  const journalInput: PostingJournalInput = {
    id: journalId,
    business_id: opts.transfer.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.transfer.from_branch_id,
    entry_date: dispatchDate,
    source_type: 'INVENTORY_GIT',
    source_id: opts.transfer.id,
    memo: `Transfer Dispatch ${opts.transfer.transfer_no} (${opts.transfer.from_branch_id}/${opts.transfer.from_warehouse_id} -> ${opts.transfer.to_branch_id}/${opts.transfer.to_warehouse_id})`.slice(
      0,
      200
    ),
    created_by: opts.created_by,
    created_at: nowIso,
    lines: jLines,
  };

  if (totalCostMinor <= 0) {
    throw new WarehouseDomainError(
      'ZERO_VALUE_TRANSFER',
      'Cannot post zero-value Goods-in-Transit dispatch journal; ensure source SKU cost > 0.',
      400
    );
  }

  return {
    transfer_scope: scope,
    from_branch_id: opts.transfer.from_branch_id,
    from_warehouse_id: opts.transfer.from_warehouse_id,
    to_branch_id: opts.transfer.to_branch_id,
    to_warehouse_id: opts.transfer.to_warehouse_id,
    total_dispatched_qty: totalQty,
    total_cost_minor: totalCostMinor,
    line_results: lineResults,
    journal_input: journalInput,
    journal_entry: assertBalancedViaErpEngine(journalInput),
  };
}

export interface TransferReceivePlanResult {
  next_status: 'PARTIALLY_RECEIVED' | 'RECEIVED';
  transfer_scope: TransferScope;
  total_received_qty_delta: number;
  total_short_qty_delta: number;
  received_value_minor: number;
  shortage_loss_minor: number;
  line_updates: Array<{
    line_id: string;
    sku_id: string;
    qty_received_delta: number;
    qty_short_delta: number;
    new_qty_received: number;
    new_qty_short: number;
    received_value_minor: number;
    shortage_value_minor: number;
    next_dest_state: SkuValuationState;
  }>;
  journals: Array<{
    journal_input: PostingJournalInput;
    journal_entry: JournalEntryRecord;
  }>;
}

/**
 * Transitions IN_TRANSIT or PARTIALLY_RECEIVED transfer into PARTIALLY_RECEIVED or RECEIVED.
 * - INTRA_BRANCH: clears 1320 Goods in Transit directly into destination warehouse 1300 Inventory (+ 5105 shortage).
 * - INTER_BRANCH: clears 1320 GIT on source branch via 1190 Inter-Branch Due-From (+ 5105 shortage), and
 *   recognizes destination 1300 Inventory via 2190 Inter-Branch Due-To so each branch remains balanced.
 */
export function buildTransferReceivePlan(opts: {
  transfer: StockTransferOrderRecord;
  all_lines: readonly StockTransferLineRecord[];
  receive_items: Array<{
    line: StockTransferLineRecord;
    dest_state: SkuValuationState;
    qty_received: number;
    qty_short?: number;
  }>;
  receive_date: string;
  from_legal_entity_id?: string;
  to_legal_entity_id?: string;
  git_account_code?: string;
  inventory_account_code?: string;
  shortage_account_code?: string;
  due_from_account_code?: string;
  due_to_account_code?: string;
  created_by?: string;
  now_iso?: string;
}): TransferReceivePlanResult {
  if (
    opts.transfer.status !== 'IN_TRANSIT' &&
    opts.transfer.status !== 'PARTIALLY_RECEIVED'
  ) {
    throw new WarehouseDomainError(
      'INVALID_TRANSFER_STATE',
      `Transfer ${opts.transfer.transfer_no} must be IN_TRANSIT or PARTIALLY_RECEIVED to receive (current: ${opts.transfer.status}).`,
      409
    );
  }
  const receiveDate = String(opts.receive_date || '').slice(0, 10);
  if (!isValidIsoDate(receiveDate)) {
    throw new WarehouseDomainError('INVALID_DATE', `Invalid receive_date '${opts.receive_date}'.`, 400);
  }
  if (!opts.receive_items || opts.receive_items.length === 0) {
    throw new WarehouseDomainError('EMPTY_RECEIPT', 'At least one transfer receive line is required.', 400);
  }

  const scope = resolveTransferScope(
    opts.transfer.from_branch_id,
    opts.transfer.from_warehouse_id,
    opts.transfer.to_branch_id,
    opts.transfer.to_warehouse_id
  );
  const nowIso = opts.now_iso || new Date().toISOString();
  const gitCode = (opts.git_account_code || GOODS_IN_TRANSIT_CODE).trim();
  const invCode = (opts.inventory_account_code || '1300').trim();
  const shortageCode = (opts.shortage_account_code || '5105').trim();
  const dueFromCode = (opts.due_from_account_code || INTER_BRANCH_DUE_FROM_CODE).trim();
  const dueToCode = (opts.due_to_account_code || INTER_BRANCH_DUE_TO_CODE).trim();

  const lineUpdates: TransferReceivePlanResult['line_updates'] = [];
  const updatedByLineId = new Map<string, { qty_received: number; qty_short: number }>();
  for (const l of opts.all_lines) {
    updatedByLineId.set(l.id, {
      qty_received: Number(l.qty_received || 0),
      qty_short: Number(l.qty_short || 0),
    });
  }

  let totalRecvDelta = 0;
  let totalShortDelta = 0;
  let totalRecvValueMinor = 0;
  let totalShortLossMinor = 0;

  const sourceJLines: PostingLineInput[] = [];
  const destJLines: PostingLineInput[] = [];
  const nextDestStateBySku = new Map<string, SkuValuationState>();

  for (const item of opts.receive_items) {
    const qtyRecv = asNonNegativeQty(item.qty_received, 'qty_received');
    const qtyShort = asNonNegativeQty(item.qty_short ?? 0, 'qty_short');
    if (qtyRecv <= 0 && qtyShort <= 0) {
      throw new WarehouseDomainError(
        'INVALID_QUANTITY',
        `SKU ${item.line.sku_id} must have qty_received > 0 or qty_short > 0.`,
        400
      );
    }

    const alreadyAccounted = roundQty(Number(item.line.qty_received || 0) + Number(item.line.qty_short || 0));
    const remaining = roundQty(Number(item.line.qty_dispatched) - alreadyAccounted);
    if (qtyRecv + qtyShort - remaining > 1e-6) {
      throw new WarehouseDomainError(
        'OVER_RECEIPT',
        `Cannot account for ${roundQty(qtyRecv + qtyShort)} of ${item.line.sku_id}; only ${remaining} remains in transit.`,
        409
      );
    }

    const isExactClosing = Math.abs(qtyRecv + qtyShort - remaining) <= 1e-6;
    const prevValueCleared =
      Number(item.line.received_value_minor || 0) + Number(item.line.shortage_value_minor || 0);
    const remainingValueMinor = Math.max(0, Number(item.line.dispatched_value_minor) - prevValueCleared);

    let recvValMinor = Math.round(qtyRecv * Number(item.line.unit_cost_minor));
    let shortValMinor = Math.round(qtyShort * Number(item.line.unit_cost_minor));
    if (isExactClosing) {
      if (qtyShort === 0) {
        recvValMinor = remainingValueMinor;
        shortValMinor = 0;
      } else if (qtyRecv === 0) {
        recvValMinor = 0;
        shortValMinor = remainingValueMinor;
      } else {
        recvValMinor = Math.min(remainingValueMinor, recvValMinor);
        shortValMinor = Math.max(0, remainingValueMinor - recvValMinor);
      }
    }

    const unitCostForDest = qtyRecv > 0 ? Math.round(recvValMinor / qtyRecv) : Number(item.line.unit_cost_minor);

    let nextDestState = nextDestStateBySku.get(item.line.sku_id) || item.dest_state;
    if (qtyRecv > 0) {
      if (scope === 'INTRA_BRANCH') {
        const gitRecv = buildGoodsInTransitReceiveJournalInput({
          state: nextDestState,
          git_id: `${opts.transfer.id}:${item.line.id}`,
          shipment_ref: opts.transfer.transfer_no,
          receive_date: receiveDate,
          qty_received: qtyRecv,
          qty_short: qtyShort,
          transit_unit_cost_minor: unitCostForDest,
          lot_or_serial: item.line.lot_or_serial,
          expiry_date: item.line.expiry_date,
          git_account_code: gitCode,
          inventory_account_code: invCode,
          shortage_account_code: shortageCode,
          legal_entity_id: opts.to_legal_entity_id,
          created_by: opts.created_by,
          now_iso: nowIso,
        });
        nextDestState = gitRecv.next_state;
      } else {
        const rec = applyReceiptToValuationState(
          nextDestState,
          {
            receipt_id: `${opts.transfer.id}:recv:${item.line.id}`,
            receipt_date: receiveDate,
            qty: qtyRecv,
            unit_cost_minor: unitCostForDest,
            total_actual_minor: recvValMinor,
            lot_or_serial: item.line.lot_or_serial,
            expiry_date: item.line.expiry_date,
            source_type: 'TRANSFER_IN',
            inventory_account_code: invCode,
            credit_account_code: dueToCode,
            created_by: opts.created_by,
          },
          {
            legal_entity_id: opts.to_legal_entity_id,
            now_iso: nowIso,
          }
        );
        nextDestState = rec.next_state;
      }
    }

    nextDestStateBySku.set(item.line.sku_id, nextDestState);

    const newRecv = roundQty(Number(item.line.qty_received || 0) + qtyRecv);
    const newShort = roundQty(Number(item.line.qty_short || 0) + qtyShort);
    updatedByLineId.set(item.line.id, { qty_received: newRecv, qty_short: newShort });

    totalRecvDelta = roundQty(totalRecvDelta + qtyRecv);
    totalShortDelta = roundQty(totalShortDelta + qtyShort);
    totalRecvValueMinor += recvValMinor;
    totalShortLossMinor += shortValMinor;

    lineUpdates.push({
      line_id: item.line.id,
      sku_id: item.line.sku_id,
      qty_received_delta: qtyRecv,
      qty_short_delta: qtyShort,
      new_qty_received: newRecv,
      new_qty_short: newShort,
      received_value_minor: recvValMinor,
      shortage_value_minor: shortValMinor,
      next_dest_state: nextDestState,
    });

    const clearedLineMinor = recvValMinor + shortValMinor;
    if (scope === 'INTRA_BRANCH') {
      if (recvValMinor > 0) {
        destJLines.push({
          account_code: invCode,
          branch_id: opts.transfer.to_branch_id,
          debit_minor: recvValMinor,
          credit_minor: 0,
          line_memo: `Receive transfer ${opts.transfer.transfer_no} (${item.line.sku_id})`.slice(0, 140),
          dimension_tag: `sku:${item.line.sku_id}`,
        });
      }
      if (shortValMinor > 0) {
        destJLines.push({
          account_code: shortageCode,
          branch_id: opts.transfer.to_branch_id,
          debit_minor: shortValMinor,
          credit_minor: 0,
          line_memo: `Transit shortage ${opts.transfer.transfer_no} (${item.line.sku_id} x${qtyShort})`.slice(0, 140),
          dimension_tag: `sku:${item.line.sku_id}`,
        });
      }
      if (clearedLineMinor > 0) {
        destJLines.push({
          account_code: gitCode,
          branch_id: opts.transfer.from_branch_id,
          debit_minor: 0,
          credit_minor: clearedLineMinor,
          line_memo: `Clear GIT ${opts.transfer.transfer_no} (${item.line.sku_id})`.slice(0, 140),
          dimension_tag: `sku:${item.line.sku_id}`,
        });
      }
    } else {
      // Inter-branch: Source branch clears 1320 GIT via 1190 Due-From (+ 5105 shortage)
      if (recvValMinor > 0) {
        sourceJLines.push({
          account_code: dueFromCode,
          branch_id: opts.transfer.from_branch_id,
          debit_minor: recvValMinor,
          credit_minor: 0,
          line_memo: `Due-From ${opts.transfer.to_branch_id} · ${opts.transfer.transfer_no} (${item.line.sku_id})`.slice(0, 140),
          dimension_tag: `sku:${item.line.sku_id}`,
        });
      }
      if (shortValMinor > 0) {
        sourceJLines.push({
          account_code: shortageCode,
          branch_id: opts.transfer.from_branch_id,
          debit_minor: shortValMinor,
          credit_minor: 0,
          line_memo: `Inter-branch transit shortage ${opts.transfer.transfer_no} (${item.line.sku_id})`.slice(0, 140),
          dimension_tag: `sku:${item.line.sku_id}`,
        });
      }
      if (clearedLineMinor > 0) {
        sourceJLines.push({
          account_code: gitCode,
          branch_id: opts.transfer.from_branch_id,
          debit_minor: 0,
          credit_minor: clearedLineMinor,
          line_memo: `Clear GIT ${opts.transfer.transfer_no} (${item.line.sku_id})`.slice(0, 140),
          dimension_tag: `sku:${item.line.sku_id}`,
        });
      }

      // Destination branch recognizes 1300 Inventory via 2190 Due-To
      if (recvValMinor > 0) {
        destJLines.push({
          account_code: invCode,
          branch_id: opts.transfer.to_branch_id,
          debit_minor: recvValMinor,
          credit_minor: 0,
          line_memo: `Inter-branch receive ${opts.transfer.transfer_no} (${item.line.sku_id})`.slice(0, 140),
          dimension_tag: `sku:${item.line.sku_id}`,
        });
        destJLines.push({
          account_code: dueToCode,
          branch_id: opts.transfer.to_branch_id,
          debit_minor: 0,
          credit_minor: recvValMinor,
          line_memo: `Due-To ${opts.transfer.from_branch_id} · ${opts.transfer.transfer_no} (${item.line.sku_id})`.slice(0, 140),
          dimension_tag: `sku:${item.line.sku_id}`,
        });
      }
    }
  }

  let allAccounted = true;
  for (const orig of opts.all_lines) {
    const latest = updatedByLineId.get(orig.id);
    const accounted = (latest?.qty_received || 0) + (latest?.qty_short || 0);
    if (Number(orig.qty_dispatched) - accounted > 1e-6) {
      allAccounted = false;
      break;
    }
  }
  const nextStatus: 'PARTIALLY_RECEIVED' | 'RECEIVED' = allAccounted
    ? 'RECEIVED'
    : 'PARTIALLY_RECEIVED';

  const journals: TransferReceivePlanResult['journals'] = [];
  if (scope === 'INTRA_BRANCH') {
    if (destJLines.length > 0) {
      const input: PostingJournalInput = {
        id: makeJournalId('j_trf_rcv'),
        business_id: opts.transfer.business_id,
        legal_entity_id: opts.to_legal_entity_id,
        branch_id: opts.transfer.to_branch_id,
        entry_date: receiveDate,
        source_type: 'INVENTORY_GIT',
        source_id: opts.transfer.id,
        memo: `Transfer Receive (${nextStatus}) ${opts.transfer.transfer_no}`.slice(0, 200),
        created_by: opts.created_by,
        created_at: nowIso,
        lines: destJLines,
      };
      journals.push({ journal_input: input, journal_entry: assertBalancedViaErpEngine(input) });
    }
  } else {
    if (sourceJLines.length > 0) {
      const srcInput: PostingJournalInput = {
        id: makeJournalId('j_trf_ibf'),
        business_id: opts.transfer.business_id,
        legal_entity_id: opts.from_legal_entity_id,
        branch_id: opts.transfer.from_branch_id,
        entry_date: receiveDate,
        source_type: 'INTER_BRANCH',
        source_id: opts.transfer.id,
        memo: `Inter-Branch GIT Clear (${opts.transfer.from_branch_id} -> ${opts.transfer.to_branch_id}) ${opts.transfer.transfer_no}`.slice(
          0,
          200
        ),
        created_by: opts.created_by,
        created_at: nowIso,
        lines: sourceJLines,
      };
      journals.push({ journal_input: srcInput, journal_entry: assertBalancedViaErpEngine(srcInput) });
    }
    if (destJLines.length > 0) {
      const dstInput: PostingJournalInput = {
        id: makeJournalId('j_trf_ibt'),
        business_id: opts.transfer.business_id,
        legal_entity_id: opts.to_legal_entity_id,
        branch_id: opts.transfer.to_branch_id,
        entry_date: receiveDate,
        source_type: 'INTER_BRANCH',
        source_id: opts.transfer.id,
        memo: `Inter-Branch Stock Receive (${opts.transfer.from_branch_id} -> ${opts.transfer.to_branch_id}) ${opts.transfer.transfer_no}`.slice(
          0,
          200
        ),
        created_by: opts.created_by,
        created_at: nowIso,
        lines: destJLines,
      };
      journals.push({ journal_input: dstInput, journal_entry: assertBalancedViaErpEngine(dstInput) });
    }
  }

  return {
    next_status: nextStatus,
    transfer_scope: scope,
    total_received_qty_delta: totalRecvDelta,
    total_short_qty_delta: totalShortDelta,
    received_value_minor: totalRecvValueMinor,
    shortage_loss_minor: totalShortLossMinor,
    line_updates: lineUpdates,
    journals,
  };
}

/**
 * Redacts expected system qty/value and variance columns while a blind stocktake
 * session is still DRAFT or COUNTING so counters cannot anchor on book quantities.
 */
export function redactBlindStocktakeLines(
  session: Pick<StocktakeSessionRecord, 'blind_count' | 'status'>,
  lines: readonly StocktakeLineRecord[]
): StocktakeLineRecord[] {
  const isBlindActive =
    Boolean(session.blind_count) &&
    (session.status === 'DRAFT' || session.status === 'COUNTING');
  if (!isBlindActive) {
    return lines.map((l) => ({ ...l }));
  }
  return lines.map((l) => ({
    ...l,
    system_qty: null,
    system_unit_cost_minor: null,
    system_value_minor: null,
    variance_qty: null,
    variance_minor: null,
  }));
}

export function computeStocktakeLineVariance(opts: {
  system_qty: number;
  system_unit_cost_minor: number;
  counted_qty: number;
}): {
  counted_qty: number;
  variance_qty: number;
  variance_minor: number;
} {
  const counted = asNonNegativeQty(opts.counted_qty, 'counted_qty');
  const systemQty = asNonNegativeQty(opts.system_qty, 'system_qty');
  const unitCostMinor = Math.max(0, asIntMinor(opts.system_unit_cost_minor, 'system_unit_cost_minor'));
  const varianceQty = roundQty(counted - systemQty);
  const varianceMinor = Math.round(varianceQty * unitCostMinor);
  return {
    counted_qty: counted,
    variance_qty: varianceQty,
    variance_minor: varianceMinor,
  };
}

export function summarizeStocktakeSessionVariances(lines: readonly StocktakeLineRecord[]): {
  counted_lines: number;
  uncounted_lines: number;
  total_variance_qty: number;
  total_gain_minor: number;
  total_loss_minor: number;
  net_variance_minor: number;
  abs_variance_minor: number;
} {
  let countedLines = 0;
  let uncountedLines = 0;
  let totalVarQty = 0;
  let totalGainMinor = 0;
  let totalLossMinor = 0;
  let absVarMinor = 0;

  for (const ln of lines) {
    if (ln.counted_qty === null || ln.counted_qty === undefined) {
      uncountedLines += 1;
      continue;
    }
    countedLines += 1;
    const vQty = Number(ln.variance_qty ?? 0);
    const vMinor = Number(ln.variance_minor ?? 0);
    totalVarQty = roundQty(totalVarQty + vQty);
    if (vMinor > 0) totalGainMinor += vMinor;
    if (vMinor < 0) totalLossMinor += Math.abs(vMinor);
    absVarMinor += Math.abs(vMinor);
  }

  return {
    counted_lines: countedLines,
    uncounted_lines: uncountedLines,
    total_variance_qty: totalVarQty,
    total_gain_minor: totalGainMinor,
    total_loss_minor: totalLossMinor,
    net_variance_minor: totalGainMinor - totalLossMinor,
    abs_variance_minor: absVarMinor,
  };
}

export interface StocktakePostingPlanResult {
  adjusted_lines: Array<{
    line_id: string;
    sku_id: string;
    qty_delta: number;
    adjustment_value_minor: number;
    next_state: SkuValuationState;
  }>;
  journals: Array<{
    journal_input: PostingJournalInput;
    journal_entry: JournalEntryRecord;
  }>;
  total_gain_minor: number;
  total_loss_minor: number;
}

/**
 * Builds balanced stocktake adjustment journals AFTER maker-checker approval.
 * Hard-fails with 409/403 if the session is not in APPROVED status or if approver === requester.
 */
export function buildStocktakePostingPlan(opts: {
  session: StocktakeSessionRecord;
  items: Array<{
    line: StocktakeLineRecord;
    current_state: SkuValuationState;
  }>;
  actor_uid: string;
  legal_entity_id?: string;
  gain_account_code?: string;
  shrinkage_account_code?: string;
  impairment_account_code?: string;
  inventory_account_code?: string;
  now_iso?: string;
}): StocktakePostingPlanResult {
  if (opts.session.status !== 'APPROVED') {
    throw new WarehouseDomainError(
      'STOCKTAKE_APPROVAL_REQUIRED',
      `Stocktake ${opts.session.session_no} must be APPROVED before posting adjustments (current: ${opts.session.status}).`,
      409
    );
  }
  if (
    opts.session.requested_by &&
    opts.session.approved_by &&
    opts.session.requested_by === opts.session.approved_by
  ) {
    throw new WarehouseDomainError(
      'SELF_APPROVAL_FORBIDDEN',
      'Maker-checker rule: the user who submitted a stocktake for review cannot approve it.',
      403
    );
  }

  const nowIso = opts.now_iso || new Date().toISOString();
  const invCode = (opts.inventory_account_code || '1300').trim();
  const gainCode = (opts.gain_account_code || INVENTORY_GAIN_RECOVERY_CODE).trim();
  const shrinkCode = (opts.shrinkage_account_code || '5105').trim();
  const impairCode = (opts.impairment_account_code || INVENTORY_IMPAIRMENT_EXPENSE_CODE).trim();

  const adjustedLines: StocktakePostingPlanResult['adjusted_lines'] = [];
  const jLines: PostingLineInput[] = [];
  let totalGainMinor = 0;
  let totalLossMinor = 0;
  const journalId = makeJournalId('j_stktk_adj');

  for (const entry of opts.items) {
    const counted = entry.line.counted_qty;
    if (counted === null || counted === undefined) continue;
    const qtyDelta = roundQty(Number(counted) - Number(entry.current_state.qty_on_hand));
    if (Math.abs(qtyDelta) <= 1e-6) continue;

    const unitCost = Math.max(
      0,
      Number(entry.line.system_unit_cost_minor ?? entry.current_state.avg_unit_cost_minor ?? 0)
    );
    const reasonCode: StockAdjustmentReasonCode =
      qtyDelta > 0
        ? 'CYCLE_COUNT_GAIN'
        : entry.line.reason_code === 'DAMAGE' ||
            entry.line.reason_code === 'SPOILAGE_EXPIRY' ||
            entry.line.reason_code === 'THEFT_SHRINKAGE'
          ? entry.line.reason_code
          : 'CYCLE_COUNT_LOSS';

    const lossAcct = entry.line.reason_code === 'DAMAGE' ? impairCode : shrinkCode;

    let adjRes;
    try {
      adjRes = applyStockAdjustmentToState(
        entry.current_state,
        {
          adjustment_id: `${opts.session.id}:${entry.line.sku_id}`,
          entry_date: opts.session.count_date,
          qty_delta: qtyDelta,
          unit_cost_minor: unitCost,
          reason_code: reasonCode,
          reason_note:
            entry.line.reason_note ||
            `Stocktake ${opts.session.session_no} variance (${entry.current_state.qty_on_hand} -> ${counted})`,
          lot_or_serial: undefined,
          inventory_account_code: invCode,
          gain_account_code: gainCode,
          loss_account_code: lossAcct,
          created_by: opts.actor_uid,
          journal_id: journalId,
          legal_entity_id: opts.legal_entity_id,
          now_iso: nowIso,
        }
      );
    } catch (err) {
      if (err instanceof InventoryValuationError) {
        throw new WarehouseDomainError(err.code, err.message, err.status);
      }
      throw err;
    }

    adjustedLines.push({
      line_id: entry.line.id,
      sku_id: entry.line.sku_id,
      qty_delta: qtyDelta,
      adjustment_value_minor: adjRes.adjustment_minor,
      next_state: adjRes.next_state,
    });

    if (adjRes.adjustment_minor > 0 && adjRes.journal_input) {
      if (qtyDelta > 0) totalGainMinor += adjRes.adjustment_minor;
      else totalLossMinor += adjRes.adjustment_minor;
      for (const jl of adjRes.journal_input.lines) {
        jLines.push(jl);
      }
    }
  }

  const journals: StocktakePostingPlanResult['journals'] = [];
  if (jLines.length > 0) {
    const consolidated: PostingJournalInput = {
      id: journalId,
      business_id: opts.session.business_id,
      legal_entity_id: opts.legal_entity_id,
      branch_id: opts.session.branch_id,
      entry_date: opts.session.count_date,
      source_type: 'INVENTORY_ADJUSTMENT',
      source_id: opts.session.id,
      memo: `Stocktake Adjustment ${opts.session.session_no} (${opts.session.warehouse_id})`.slice(0, 200),
      created_by: opts.actor_uid,
      created_at: nowIso,
      lines: jLines,
    };
    journals.push({
      journal_input: consolidated,
      journal_entry: assertBalancedViaErpEngine(consolidated),
    });
  }

  return {
    adjusted_lines: adjustedLines,
    journals,
    total_gain_minor: totalGainMinor,
    total_loss_minor: totalLossMinor,
  };
}
