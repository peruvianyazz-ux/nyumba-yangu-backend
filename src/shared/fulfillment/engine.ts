import {
  GOODS_IN_TRANSIT_CODE,
  makeJournalId,
  type PostingJournalInput,
} from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord } from '../types.ts';

export type PickSourceType =
  | 'SALES_ORDER'
  | 'TRANSFER_ORDER'
  | 'PRODUCTION_ORDER'
  | 'PROJECT'
  | 'MANUAL';

export type PickListStatus = 'DRAFT' | 'IN_PROGRESS' | 'PICKED' | 'CANCELLED';
export type PackListStatus = 'DRAFT' | 'PACKED' | 'HANDED_OVER' | 'CANCELLED';
export type DeliveryNoteStatus =
  | 'DRAFT'
  | 'DISPATCHED'
  | 'IN_TRANSIT'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'FAILED_DELIVERY'
  | 'RETURNED'
  | 'CANCELLED';

export type DispatchEventType =
  | 'CREATED'
  | 'DISPATCHED'
  | 'CHECKPOINT'
  | 'IN_TRANSIT'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'FAILED_ATTEMPT'
  | 'RETURNED'
  | 'CANCELLED';

export class FulfillmentDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'FulfillmentDomainError';
    this.code = code;
    this.status = status;
  }
}

export interface PickListLineInput {
  sku_id: string;
  sku_code: string;
  sku_name: string;
  bin_location?: string | null;
  unit?: string;
  requested_qty: number;
  lot_or_serial?: string | null;
  notes?: string | null;
}

export interface PickListLineRecord extends PickListLineInput {
  id: string;
  pick_list_id: string;
  business_id: string;
  line_no: number;
  unit: string;
  picked_qty: number;
  reservation_id?: string | null;
  created_at: string;
}

export interface PickListRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  pick_no: string;
  source_type: PickSourceType;
  source_id?: string | null;
  customer_id?: string | null;
  customer_name?: string | null;
  assigned_to?: string | null;
  status: PickListStatus;
  pick_date: string;
  notes?: string | null;
  total_requested_qty: number;
  total_picked_qty: number;
  reservation_ids_json?: string | null;
  picked_at?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  lines?: PickListLineRecord[];
}

export interface PackListLineInput {
  pick_line_id?: string | null;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  package_no?: number;
  packed_qty: number;
  lot_or_serial?: string | null;
  weight_grams?: number;
}

export interface PackListLineRecord extends PackListLineInput {
  id: string;
  pack_list_id: string;
  business_id: string;
  package_no: number;
  weight_grams: number;
  created_at: string;
}

export interface PackListRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  pack_no: string;
  pick_list_id: string;
  source_type: string;
  source_id?: string | null;
  customer_name?: string | null;
  package_count: number;
  total_weight_grams: number;
  status: PackListStatus;
  packed_by?: string | null;
  packed_at?: string | null;
  notes?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  lines?: PackListLineRecord[];
}

export interface DeliveryNoteLineRecord {
  id: string;
  delivery_note_id: string;
  business_id: string;
  sku_id: string;
  sku_code: string;
  sku_name: string;
  unit: string;
  qty_dispatched: number;
  qty_delivered: number;
  qty_returned: number;
  unit_cost_minor: number;
  line_cost_minor: number;
  lot_or_serial?: string | null;
  created_at: string;
}

export interface DeliveryNoteRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  dn_no: string;
  pick_list_id?: string | null;
  pack_list_id?: string | null;
  source_type: string;
  source_id?: string | null;
  customer_id?: string | null;
  recipient_name: string;
  recipient_phone?: string | null;
  delivery_address?: string | null;
  carrier_name?: string | null;
  driver_name?: string | null;
  driver_phone?: string | null;
  vehicle_reg?: string | null;
  tracking_code: string;
  dispatch_date: string;
  expected_delivery_date?: string | null;
  delivered_at?: string | null;
  signed_by?: string | null;
  pod_notes?: string | null;
  status: DeliveryNoteStatus;
  total_qty: number;
  total_cost_minor: number;
  dispatch_journal_id?: string | null;
  delivery_journal_id?: string | null;
  notes?: string | null;
  created_by: string;
  dispatched_by?: string | null;
  delivered_by?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  lines?: DeliveryNoteLineRecord[];
}

export interface DispatchTrackingEventRecord {
  id: string;
  business_id: string;
  branch_id: string;
  delivery_note_id: string;
  event_type: DispatchEventType;
  status_after: DeliveryNoteStatus;
  location_name?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  notes?: string | null;
  recorded_by: string;
  recorded_at: string;
  idempotency_key: string;
  created_at: string;
}

export function assertBalancedFulfillmentJournal(
  input: PostingJournalInput
): JournalEntryRecord {
  let debitMinor = 0;
  let creditMinor = 0;
  for (const ln of input.lines) {
    debitMinor += Math.trunc(Number(ln.debit_minor || 0));
    creditMinor += Math.trunc(Number(ln.credit_minor || 0));
  }
  if (debitMinor <= 0 || debitMinor !== creditMinor) {
    throw new FulfillmentDomainError(
      'UNBALANCED_JOURNAL',
      `Fulfillment journal debits (${debitMinor}) must equal credits (${creditMinor}).`,
      400
    );
  }
  return buildBalancedJournalEntry({
    id: input.id || makeJournalId('fulj'),
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    created_by: input.created_by,
    lines: input.lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor),
      credit_kes: minorToKes(l.credit_minor),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  });
}

export function validatePickQuantities(
  pickLines: readonly PickListLineRecord[],
  updates: ReadonlyArray<{ line_id: string; picked_qty: number }>
): {
  resolvedUpdates: Array<{ line_id: string; picked_qty: number }>;
  total_requested_qty: number;
  total_picked_qty: number;
  all_picked: boolean;
} {
  if (pickLines.length === 0) {
    throw new FulfillmentDomainError('EMPTY_PICK_LIST', 'Pick list has no lines.');
  }
  const updateMap = new Map<string, number>();
  for (const u of updates) {
    const qty = Number(u.picked_qty);
    if (!Number.isFinite(qty) || qty < 0) {
      throw new FulfillmentDomainError('INVALID_QUANTITY', 'Picked quantity must be >= 0.');
    }
    updateMap.set(u.line_id, qty);
  }

  let totalReq = 0;
  let totalPicked = 0;
  let allPicked = true;
  const resolvedUpdates: Array<{ line_id: string; picked_qty: number }> = [];

  for (const ln of pickLines) {
    const reqQty = Number(ln.requested_qty);
    const nextPicked = updateMap.has(ln.id) ? updateMap.get(ln.id)! : reqQty;
    if (nextPicked > reqQty + 1e-6) {
      throw new FulfillmentDomainError(
        'OVER_PICK',
        `Picked qty (${nextPicked}) exceeds requested qty (${reqQty}) for ${ln.sku_name}.`
      );
    }
    totalReq += reqQty;
    totalPicked += nextPicked;
    if (nextPicked + 1e-6 < reqQty) {
      allPicked = false;
    }
    resolvedUpdates.push({ line_id: ln.id, picked_qty: nextPicked });
  }

  if (totalPicked <= 0) {
    throw new FulfillmentDomainError('INVALID_QUANTITY', 'At least one unit must be picked.');
  }

  return {
    resolvedUpdates,
    total_requested_qty: totalReq,
    total_picked_qty: totalPicked,
    all_picked: allPicked,
  };
}

const ALLOWED_DN_EVENT_TRANSITIONS: Record<DeliveryNoteStatus, DispatchEventType[]> = {
  DRAFT: ['DISPATCHED', 'CANCELLED'],
  DISPATCHED: ['CHECKPOINT', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_ATTEMPT', 'RETURNED', 'CANCELLED'],
  IN_TRANSIT: ['CHECKPOINT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'FAILED_ATTEMPT', 'RETURNED'],
  OUT_FOR_DELIVERY: ['CHECKPOINT', 'DELIVERED', 'FAILED_ATTEMPT', 'RETURNED'],
  FAILED_DELIVERY: ['CHECKPOINT', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'RETURNED'],
  DELIVERED: ['RETURNED'],
  RETURNED: [],
  CANCELLED: [],
};

export function resolveNextDeliveryStatus(
  current: DeliveryNoteStatus,
  eventType: DispatchEventType
): DeliveryNoteStatus {
  const allowed = ALLOWED_DN_EVENT_TRANSITIONS[current] || [];
  if (!allowed.includes(eventType)) {
    throw new FulfillmentDomainError(
      'INVALID_DISPATCH_TRANSITION',
      `Cannot record dispatch event '${eventType}' when delivery note is '${current}'.`,
      409
    );
  }
  switch (eventType) {
    case 'DISPATCHED':
      return 'DISPATCHED';
    case 'IN_TRANSIT':
      return 'IN_TRANSIT';
    case 'OUT_FOR_DELIVERY':
      return 'OUT_FOR_DELIVERY';
    case 'DELIVERED':
      return 'DELIVERED';
    case 'FAILED_ATTEMPT':
      return 'FAILED_DELIVERY';
    case 'RETURNED':
      return 'RETURNED';
    case 'CANCELLED':
      return 'CANCELLED';
    case 'CHECKPOINT':
    default:
      return current;
  }
}

export function buildDispatchGitJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  delivery_note_id: string;
  dn_no: string;
  entry_date: string;
  total_cost_minor: number;
  git_account_code?: string;
  inventory_account_code?: string;
  created_by: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const amountMinor = Math.trunc(Number(opts.total_cost_minor || 0));
  if (amountMinor <= 0) {
    throw new FulfillmentDomainError(
      'INVALID_AMOUNT',
      'Dispatch inventory cost must be positive to post Goods-in-Transit journal.'
    );
  }
  const gitAcct = (opts.git_account_code || GOODS_IN_TRANSIT_CODE).trim() || GOODS_IN_TRANSIT_CODE;
  const invAcct = (opts.inventory_account_code || '1300').trim() || '1300';

  const journalInput: PostingJournalInput = {
    id: makeJournalId('fgit'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'FULFILLMENT_DISPATCH',
    source_id: opts.delivery_note_id,
    memo: `Dispatch ${opts.dn_no}: stock moved to Goods-in-Transit`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: gitAcct,
        debit_minor: amountMinor,
        credit_minor: 0,
        line_memo: `Goods in transit (${opts.dn_no})`,
        dimension_tag: `dn:${opts.delivery_note_id}`,
      },
      {
        account_code: invAcct,
        debit_minor: 0,
        credit_minor: amountMinor,
        line_memo: `Inventory issued for dispatch (${opts.dn_no})`,
        dimension_tag: `dn:${opts.delivery_note_id}`,
      },
    ],
  };

  return {
    journal_input: journalInput,
    journal_entry: assertBalancedFulfillmentJournal(journalInput),
  };
}

export function buildDeliveryCogsJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  delivery_note_id: string;
  dn_no: string;
  entry_date: string;
  delivered_cost_minor: number;
  returned_cost_minor?: number;
  git_account_code?: string;
  cogs_account_code?: string;
  inventory_account_code?: string;
  created_by: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const deliveredMinor = Math.max(0, Math.trunc(Number(opts.delivered_cost_minor || 0)));
  const returnedMinor = Math.max(0, Math.trunc(Number(opts.returned_cost_minor || 0)));
  const totalGitClearMinor = deliveredMinor + returnedMinor;
  if (totalGitClearMinor <= 0) {
    throw new FulfillmentDomainError(
      'INVALID_AMOUNT',
      'Delivered or returned cost must be positive to clear Goods-in-Transit.'
    );
  }
  const gitAcct = (opts.git_account_code || GOODS_IN_TRANSIT_CODE).trim() || GOODS_IN_TRANSIT_CODE;
  const cogsAcct = (opts.cogs_account_code || '5010').trim() || '5010';
  const invAcct = (opts.inventory_account_code || '1300').trim() || '1300';

  const lines: PostingJournalInput['lines'] = [];
  if (deliveredMinor > 0) {
    lines.push({
      account_code: cogsAcct,
      debit_minor: deliveredMinor,
      credit_minor: 0,
      line_memo: `COGS recognized on delivery (${opts.dn_no})`,
      dimension_tag: `dn:${opts.delivery_note_id}`,
    });
  }
  if (returnedMinor > 0) {
    lines.push({
      account_code: invAcct,
      debit_minor: returnedMinor,
      credit_minor: 0,
      line_memo: `Stock returned to warehouse (${opts.dn_no})`,
      dimension_tag: `dn:${opts.delivery_note_id}`,
    });
  }
  lines.push({
    account_code: gitAcct,
    debit_minor: 0,
    credit_minor: totalGitClearMinor,
    line_memo: `Clear Goods-in-Transit (${opts.dn_no})`,
    dimension_tag: `dn:${opts.delivery_note_id}`,
  });

  const journalInput: PostingJournalInput = {
    id: makeJournalId('fdlv'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: deliveredMinor > 0 ? 'FULFILLMENT_DELIVERY' : 'FULFILLMENT_RETURN',
    source_id: opts.delivery_note_id,
    memo:
      deliveredMinor > 0
        ? `Delivery confirmed ${opts.dn_no}: transfer GIT to COGS`
        : `Delivery returned ${opts.dn_no}: restore GIT to Inventory`,
    created_by: opts.created_by,
    lines,
  };

  return {
    journal_input: journalInput,
    journal_entry: assertBalancedFulfillmentJournal(journalInput),
  };
}
