import {
  buildJournalForRestocksAndExpenses,
  buildJournalForPosSalesBatch,
} from '../erpAccounting.ts';
import {
  computeLineTaxMinor,
  kesToMinor,
  minorToKes,
  resolveEffectiveTaxRule,
  type NormalizedB2bOrderLineRow,
  type NormalizedB2bOrderRow,
  type NormalizedRestockLineRow,
  type NormalizedRestockRow,
  type NormalizedSaleLineRow,
  type NormalizedSaleRow,
  type NormalizedSkuRow,
  type NormalizedStockLevelRow,
  type TaxRateRuleRow,
  type VendorStateBlobInput,
} from '../migration/normalizeVendorState.ts';
import type {
  B2bRestockOrder,
  B2bRestockOrderItem,
  CoaAccount,
  JournalEntryRecord,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from '../types.ts';

export const SYNC_TABLES = [
  'vendor_skus',
  'vendor_stock_levels',
  'vendor_sales',
  'vendor_sale_lines',
  'vendor_restocks',
  'vendor_restock_lines',
  'b2b_orders',
  'b2b_order_lines',
] as const;

export type SyncTableName = (typeof SYNC_TABLES)[number];

export const DEFAULT_SYNC_PAGE_LIMIT = 50;
export const MAX_SYNC_PAGE_LIMIT = 100;
export const MAX_PUSH_MUTATIONS = 50;

export interface SyncCursor {
  tableIndex: number;
  rev: number;
  key: string;
}

export interface PushMutationInput {
  idempotency_key: string;
  table: SyncTableName;
  op: 'upsert' | 'delete';
  rev: number | null;
  row: Record<string, unknown>;
}

export interface PushConflictDetail {
  index: number;
  idempotency_key: string;
  table: SyncTableName;
  key: string;
  reason: 'STALE_REV' | 'ROW_NOT_FOUND' | 'INVALID_ROW' | 'DUPLICATE_IN_BATCH';
  expected_rev: number | null;
  server_rev: number | null;
  server_row: Record<string, unknown> | null;
}

export interface PushAppliedDetail {
  index: number;
  idempotency_key: string;
  table: SyncTableName;
  key: string;
  op: 'upsert' | 'delete';
  rev: number;
  updated_at: string;
  idempotent_replay?: boolean;
}

export type AnyNormalizedRow =
  | NormalizedSkuRow
  | NormalizedStockLevelRow
  | NormalizedSaleRow
  | NormalizedSaleLineRow
  | NormalizedRestockRow
  | NormalizedRestockLineRow
  | NormalizedB2bOrderRow
  | NormalizedB2bOrderLineRow;

export function isSyncTableName(val: string): val is SyncTableName {
  return (SYNC_TABLES as readonly string[]).includes(val);
}

export function parseRequestedTables(raw: string | null): SyncTableName[] {
  if (!raw || !raw.trim()) return [...SYNC_TABLES];
  const parts = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return [...SYNC_TABLES];
  const unique: SyncTableName[] = [];
  for (const part of parts) {
    if (!isSyncTableName(part)) {
      throw new Error(`Invalid sync table: ${part}`);
    }
    if (!unique.includes(part)) unique.push(part);
  }
  return unique;
}

export function encodeSyncCursor(cursor: SyncCursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeSyncCursor(raw: string | null): SyncCursor | null {
  if (!raw || !raw.trim()) return null;
  try {
    const padLen = (4 - (raw.length % 4)) % 4;
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<SyncCursor>;
    if (
      typeof parsed.tableIndex === 'number' &&
      Number.isInteger(parsed.tableIndex) &&
      parsed.tableIndex >= 0 &&
      typeof parsed.rev === 'number' &&
      Number.isInteger(parsed.rev) &&
      parsed.rev >= 0 &&
      typeof parsed.key === 'string'
    ) {
      return {
        tableIndex: parsed.tableIndex,
        rev: parsed.rev,
        key: parsed.key,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function cleanStr(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanNum(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function cleanNullableNum(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function resolveMinorField(
  row: Record<string, unknown>,
  minorKey: string,
  majorKey: string,
  fallback = 0
): number {
  if (row[minorKey] !== undefined && row[minorKey] !== null) {
    const m = Number(row[minorKey]);
    if (Number.isFinite(m)) return Math.trunc(m);
  }
  if (row[majorKey] !== undefined && row[majorKey] !== null) {
    return kesToMinor(Number(row[majorKey]));
  }
  return fallback;
}

function resolveNullableMinorField(
  row: Record<string, unknown>,
  minorKey: string,
  majorKey: string
): number | null {
  if (row[minorKey] !== undefined) {
    if (row[minorKey] === null) return null;
    const m = Number(row[minorKey]);
    if (Number.isFinite(m)) return Math.trunc(m);
  }
  if (row[majorKey] !== undefined) {
    if (row[majorKey] === null) return null;
    return kesToMinor(Number(row[majorKey]));
  }
  return null;
}

export function rowKeyForTable(
  table: SyncTableName,
  row: Record<string, unknown>
): string {
  if (table === 'vendor_stock_levels') {
    const skuId = cleanStr(row.sku_id) || '';
    const branchId = cleanStr(row.branch_id) || 'main';
    const warehouseId = cleanStr(row.warehouse_id) || 'default';
    return `${skuId}\u0000${branchId}\u0000${warehouseId}`;
  }
  if (table === 'b2b_orders') {
    const id = cleanStr(row.id) || '';
    const direction =
      String(row.direction || 'OUTGOING').trim().toUpperCase() === 'INCOMING'
        ? 'INCOMING'
        : 'OUTGOING';
    return `${id}\u0000${direction}`;
  }
  return cleanStr(row.id) || '';
}

export function cursorKeyFromDbRow(
  table: SyncTableName,
  row: Record<string, unknown>
): string {
  if (table === 'vendor_stock_levels') {
    return `${String(row.sku_id || '')}\u0000${String(row.branch_id || 'main')}\u0000${String(row.warehouse_id || 'default')}`;
  }
  if (table === 'b2b_orders') {
    return `${String(row.id || '')}\u0000${String(row.direction || 'OUTGOING')}`;
  }
  return String(row.id || '');
}

export function checkMutationConflict(opts: {
  index: number;
  mutation: PushMutationInput;
  key: string;
  serverRow: Record<string, unknown> | null;
}): PushConflictDetail | null {
  const expectedRev =
    opts.mutation.rev === null || opts.mutation.rev === undefined
      ? null
      : Math.trunc(Number(opts.mutation.rev));
  const serverRev =
    opts.serverRow && typeof opts.serverRow.rev === 'number'
      ? Math.trunc(opts.serverRow.rev)
      : opts.serverRow && opts.serverRow.rev !== undefined
        ? Math.trunc(Number(opts.serverRow.rev))
        : null;

  if (!opts.serverRow) {
    if (expectedRev !== null && expectedRev > 0) {
      return {
        index: opts.index,
        idempotency_key: opts.mutation.idempotency_key,
        table: opts.mutation.table,
        key: opts.key,
        reason: 'ROW_NOT_FOUND',
        expected_rev: expectedRev,
        server_rev: null,
        server_row: null,
      };
    }
    return null;
  }

  if (expectedRev === null || serverRev !== expectedRev) {
    return {
      index: opts.index,
      idempotency_key: opts.mutation.idempotency_key,
      table: opts.mutation.table,
      key: opts.key,
      reason: 'STALE_REV',
      expected_rev: expectedRev,
      server_rev: serverRev,
      server_row: opts.serverRow,
    };
  }
  return null;
}

export function normalizePushRow(opts: {
  table: SyncTableName;
  businessId: string;
  allowedBranchIds: string[];
  rawRow: Record<string, unknown>;
  nextRev: number;
  nowIso: string;
  isDelete: boolean;
  existingServerRow?: Record<string, unknown> | null;
}): { row: AnyNormalizedRow; branchId: string } {
  const { table, businessId, rawRow, nextRev, nowIso, isDelete, existingServerRow } = opts;
  const merged = existingServerRow && isDelete ? { ...existingServerRow, ...rawRow } : rawRow;
  const rawBranch = cleanStr(merged.branch_id) || opts.allowedBranchIds[0] || 'main';
  if (
    rawBranch !== 'main' &&
    opts.allowedBranchIds.length > 0 &&
    !opts.allowedBranchIds.includes(rawBranch)
  ) {
    throw new Error(`Invalid branch_id '${rawBranch}' for business.`);
  }
  const deletedAt = isDelete ? cleanStr(rawRow.deleted_at) || nowIso : null;

  if (table === 'vendor_skus') {
    const id = cleanStr(merged.id);
    if (!id) throw new Error('vendor_skus requires id.');
    const name = cleanStr(merged.name) || (isDelete ? id : '');
    if (!name) throw new Error('vendor_skus requires name.');
    const row: NormalizedSkuRow = {
      business_id: businessId,
      id,
      branch_id: rawBranch,
      sku_code: cleanStr(merged.sku_code) || id,
      barcode: cleanStr(merged.barcode),
      name,
      brand: cleanStr(merged.brand),
      category: cleanStr(merged.category) || 'General',
      unit: cleanStr(merged.unit) || 'unit(s)',
      canonical_key: cleanStr(merged.canonical_key),
      specs: cleanStr(merged.specs),
      item_mode: cleanStr(merged.item_mode),
      custom_fields_json:
        cleanStr(merged.custom_fields_json) ||
        (merged.custom_fields && typeof merged.custom_fields === 'object'
          ? JSON.stringify(merged.custom_fields)
          : null),
      image_url: cleanStr(merged.image_url),
      cost_price_minor: resolveMinorField(merged, 'cost_price_minor', 'cost_price', 0),
      sell_price_minor: resolveMinorField(merged, 'sell_price_minor', 'sell_price', 0),
      promo_price_minor: resolveNullableMinorField(merged, 'promo_price_minor', 'promo_price'),
      promo_label: cleanStr(merged.promo_label),
      reorder_level: Math.max(0, cleanNum(merged.reorder_level, 0)),
      published: merged.published === false || merged.published === 0 ? 0 : 1,
      contact_info: cleanStr(merged.contact_info),
      linked_event_id: cleanStr(merged.linked_event_id),
      tax_ty_cd: cleanStr(merged.tax_ty_cd),
      tax_override:
        merged.tax_override === undefined || merged.tax_override === null
          ? null
          : merged.tax_override === true || merged.tax_override === 1
            ? 1
            : 0,
      item_cls_cd: cleanStr(merged.item_cls_cd),
      kra_item_cd: cleanStr(merged.kra_item_cd),
      pkg_unit_cd: cleanStr(merged.pkg_unit_cd),
      qty_unit_cd: cleanStr(merged.qty_unit_cd),
      rev: nextRev,
      updated_at: nowIso,
      deleted_at: deletedAt,
    };
    return { row, branchId: rawBranch };
  }

  if (table === 'vendor_stock_levels') {
    const skuId = cleanStr(merged.sku_id);
    if (!skuId) throw new Error('vendor_stock_levels requires sku_id.');
    const warehouseId = cleanStr(merged.warehouse_id) || 'default';
    const qty = Math.max(0, cleanNum(merged.qty, 0));
    const row: NormalizedStockLevelRow = {
      business_id: businessId,
      sku_id: skuId,
      branch_id: rawBranch,
      warehouse_id: warehouseId,
      qty,
      initial_qty: Math.max(0, cleanNum(merged.initial_qty, qty)),
      safety_buffer: Math.max(0, cleanNum(merged.safety_buffer, 0)),
      reorder_level: Math.max(0, cleanNum(merged.reorder_level, 0)),
      rev: nextRev,
      updated_at: nowIso,
      deleted_at: deletedAt,
    };
    return { row, branchId: rawBranch };
  }

  if (table === 'vendor_sales') {
    const id = cleanStr(merged.id);
    if (!id) throw new Error('vendor_sales requires id.');
    const row: NormalizedSaleRow = {
      business_id: businessId,
      id,
      legal_entity_id: cleanStr(merged.legal_entity_id),
      branch_id: rawBranch,
      receipt_no: cleanStr(merged.receipt_no),
      sale_uuid: cleanStr(merged.sale_uuid),
      channel: cleanStr(merged.channel) || 'pos',
      sale_date: cleanStr(merged.sale_date) || cleanStr(merged.date) || nowIso.slice(0, 10),
      created_at: cleanStr(merged.created_at) || nowIso,
      shift_id: cleanStr(merged.shift_id),
      rcpt_ty_cd: cleanStr(merged.rcpt_ty_cd) || 'S',
      rfd_rsn_cd: cleanStr(merged.rfd_rsn_cd),
      refund_restocked:
        merged.refund_restocked === undefined || merged.refund_restocked === null
          ? null
          : merged.refund_restocked === true || merged.refund_restocked === 1
            ? 1
            : 0,
      credit_note_of_receipt_id: cleanStr(merged.credit_note_of_receipt_id),
      payment_method: cleanStr(merged.payment_method) || 'cash',
      capture_mode: cleanStr(merged.capture_mode),
      c2b_trans_id: cleanStr(merged.c2b_trans_id),
      payment_provider: cleanStr(merged.payment_provider),
      payment_reference: cleanStr(merged.payment_reference),
      bank_rail: cleanStr(merged.bank_rail),
      bank_account_id: cleanStr(merged.bank_account_id),
      settlement_status: cleanStr(merged.settlement_status),
      cash_amount_minor: resolveMinorField(merged, 'cash_amount_minor', 'cash_amount', 0),
      mpesa_amount_minor: resolveMinorField(merged, 'mpesa_amount_minor', 'mpesa_amount', 0),
      card_amount_minor: resolveMinorField(merged, 'card_amount_minor', 'card_amount', 0),
      wallet_amount_minor: resolveMinorField(merged, 'wallet_amount_minor', 'wallet_amount', 0),
      bank_amount_minor: resolveMinorField(merged, 'bank_amount_minor', 'bank_amount', 0),
      discount_amount_minor: resolveMinorField(merged, 'discount_amount_minor', 'discount_amount', 0),
      taxable_amount_minor: resolveMinorField(merged, 'taxable_amount_minor', 'taxable_amount', 0),
      tax_amount_minor: resolveMinorField(merged, 'tax_amount_minor', 'tax_amount', 0),
      total_minor: resolveMinorField(merged, 'total_minor', 'total', 0),
      profit_minor: resolveMinorField(merged, 'profit_minor', 'profit', 0),
      customer_name: cleanStr(merged.customer_name),
      customer_phone: cleanStr(merged.customer_phone),
      customer_kra_pin: cleanStr(merged.customer_kra_pin),
      paid: merged.paid === false || merged.paid === 0 ? 0 : 1,
      credit_due_date: cleanStr(merged.credit_due_date),
      credit_paid_amount_minor: resolveMinorField(merged, 'credit_paid_amount_minor', 'credit_paid_amount', 0),
      credit_settled_at: cleanStr(merged.credit_settled_at),
      credit_payments_json:
        cleanStr(merged.credit_payments_json) ||
        (Array.isArray(merged.credit_payments) && merged.credit_payments.length > 0
          ? JSON.stringify(merged.credit_payments)
          : null),
      cashier_id: cleanStr(merged.cashier_id),
      cashier_name: cleanStr(merged.cashier_name),
      note: cleanStr(merged.note),
      etims_json:
        cleanStr(merged.etims_json) ||
        (merged.etims && typeof merged.etims === 'object' ? JSON.stringify(merged.etims) : null),
      rev: nextRev,
      updated_at: nowIso,
      deleted_at: deletedAt,
    };
    return { row, branchId: rawBranch };
  }

  if (table === 'vendor_sale_lines') {
    const id = cleanStr(merged.id);
    const saleId = cleanStr(merged.sale_id);
    if (!id || !saleId) throw new Error('vendor_sale_lines requires id and sale_id.');
    const row: NormalizedSaleLineRow = {
      business_id: businessId,
      id,
      sale_id: saleId,
      legal_entity_id: cleanStr(merged.legal_entity_id),
      branch_id: rawBranch,
      sku_id: cleanStr(merged.sku_id) || '',
      sku_name: cleanStr(merged.sku_name) || '',
      image_url: cleanStr(merged.image_url),
      qty: cleanNum(merged.qty, 0),
      unit_price_minor: resolveMinorField(merged, 'unit_price_minor', 'unit_price', 0),
      catalog_unit_price_minor: resolveNullableMinorField(
        merged,
        'catalog_unit_price_minor',
        'catalog_unit_price'
      ),
      discount_amount_minor: resolveMinorField(merged, 'discount_amount_minor', 'discount_amount', 0),
      cost_price_minor: resolveMinorField(merged, 'cost_price_minor', 'cost_price', 0),
      tax_ty_cd: cleanStr(merged.tax_ty_cd),
      taxable_amount_minor: resolveMinorField(merged, 'taxable_amount_minor', 'taxable_amount', 0),
      tax_amount_minor: resolveMinorField(merged, 'tax_amount_minor', 'tax_amount', 0),
      total_minor: resolveMinorField(merged, 'total_minor', 'total', 0),
      profit_minor: resolveMinorField(merged, 'profit_minor', 'profit', 0),
      credit_note_of_sale_id: cleanStr(merged.credit_note_of_sale_id),
      rev: nextRev,
      updated_at: nowIso,
      deleted_at: deletedAt,
    };
    return { row, branchId: rawBranch };
  }

  if (table === 'vendor_restocks') {
    const id = cleanStr(merged.id);
    if (!id) throw new Error('vendor_restocks requires id.');
    const row: NormalizedRestockRow = {
      business_id: businessId,
      id,
      branch_id: rawBranch,
      supplier: cleanStr(merged.supplier) || 'Supplier',
      supplier_kra_pin: cleanStr(merged.supplier_kra_pin),
      etims_cu_invc_no: cleanStr(merged.etims_cu_invc_no),
      b2b_order_id: cleanStr(merged.b2b_order_id),
      po_number: cleanStr(merged.po_number),
      expense_mode: cleanStr(merged.expense_mode) || 'resale_stock',
      payment_status: cleanStr(merged.payment_status) || 'paid',
      paid: merged.paid === false || merged.paid === 0 ? 0 : 1,
      vat_eligible: merged.vat_eligible === true || merged.vat_eligible === 1 ? 1 : 0,
      input_vat_amount_minor: resolveMinorField(merged, 'input_vat_amount_minor', 'input_vat_amount', 0),
      total_cost_minor: resolveMinorField(merged, 'total_cost_minor', 'total_cost', 0),
      restock_date: cleanStr(merged.restock_date) || cleanStr(merged.date) || nowIso.slice(0, 10),
      note: cleanStr(merged.note),
      verified_by: cleanStr(merged.verified_by),
      verified_at: cleanStr(merged.verified_at),
      rev: nextRev,
      updated_at: nowIso,
      deleted_at: deletedAt,
    };
    return { row, branchId: rawBranch };
  }

  if (table === 'vendor_restock_lines') {
    const id = cleanStr(merged.id);
    const restockId = cleanStr(merged.restock_id) || id;
    if (!id || !restockId) throw new Error('vendor_restock_lines requires id and restock_id.');
    const row: NormalizedRestockLineRow = {
      business_id: businessId,
      id,
      restock_id: restockId,
      branch_id: rawBranch,
      sku_id: cleanStr(merged.sku_id),
      item_name: cleanStr(merged.item_name) || id,
      category: cleanStr(merged.category) || 'General',
      qty: cleanNum(merged.qty, 0),
      ordered_qty: cleanNullableNum(merged.ordered_qty),
      actual_qty_received: cleanNullableNum(merged.actual_qty_received),
      damaged_short_qty: cleanNullableNum(merged.damaged_short_qty),
      unit_cost_minor: resolveMinorField(merged, 'unit_cost_minor', 'unit_cost', 0),
      total_cost_minor: resolveMinorField(merged, 'total_cost_minor', 'total_cost', 0),
      tax_ty_cd: cleanStr(merged.tax_ty_cd),
      vat_eligible: merged.vat_eligible === true || merged.vat_eligible === 1 ? 1 : 0,
      input_vat_amount_minor: resolveMinorField(merged, 'input_vat_amount_minor', 'input_vat_amount', 0),
      batch_no: cleanStr(merged.batch_no),
      expiry_date: cleanStr(merged.expiry_date),
      wac_before_minor: resolveNullableMinorField(merged, 'wac_before_minor', 'wac_before'),
      wac_after_minor: resolveNullableMinorField(merged, 'wac_after_minor', 'wac_after'),
      short_delivery_flagged:
        merged.short_delivery_flagged === true || merged.short_delivery_flagged === 1 ? 1 : 0,
      short_delivery_resolved:
        merged.short_delivery_resolved === true || merged.short_delivery_resolved === 1 ? 1 : 0,
      short_delivery_note: cleanStr(merged.short_delivery_note),
      custom_fields_json:
        cleanStr(merged.custom_fields_json) ||
        (merged.custom_fields && typeof merged.custom_fields === 'object'
          ? JSON.stringify(merged.custom_fields)
          : null),
      rev: nextRev,
      updated_at: nowIso,
      deleted_at: deletedAt,
    };
    return { row, branchId: rawBranch };
  }

  if (table === 'b2b_orders') {
    const id = cleanStr(merged.id);
    if (!id) throw new Error('b2b_orders requires id.');
    const direction =
      String(merged.direction || 'OUTGOING').trim().toUpperCase() === 'INCOMING'
        ? 'INCOMING'
        : 'OUTGOING';
    const row: NormalizedB2bOrderRow = {
      business_id: businessId,
      id,
      direction,
      branch_id: rawBranch,
      order_code: cleanStr(merged.order_code),
      po_number: cleanStr(merged.po_number) || id,
      buyer_business_id: cleanStr(merged.buyer_business_id) || businessId,
      buyer_business_name: cleanStr(merged.buyer_business_name),
      buyer_location: cleanStr(merged.buyer_location),
      buyer_phone: cleanStr(merged.buyer_phone),
      supplier_business_id: cleanStr(merged.supplier_business_id),
      supplier_name: cleanStr(merged.supplier_name) || 'Supplier',
      supplier_contact: cleanStr(merged.supplier_contact),
      supplier_kra_pin: cleanStr(merged.supplier_kra_pin),
      supplier_payment_instructions: cleanStr(merged.supplier_payment_instructions),
      fulfillment_type: cleanStr(merged.fulfillment_type),
      notes: cleanStr(merged.notes),
      linked_marketplace_order_code: cleanStr(merged.linked_marketplace_order_code),
      status: cleanStr(merged.status) || 'ORDERED',
      payment_status: cleanStr(merged.payment_status) || 'credit',
      vat_eligible: merged.vat_eligible === true || merged.vat_eligible === 1 ? 1 : 0,
      etims_cu_invc_no: cleanStr(merged.etims_cu_invc_no),
      expected_date: cleanStr(merged.expected_date),
      accepted_at: cleanStr(merged.accepted_at),
      supplier_modified_at: cleanStr(merged.supplier_modified_at),
      declined_at: cleanStr(merged.declined_at),
      decline_reason: cleanStr(merged.decline_reason),
      completed_at: cleanStr(merged.completed_at),
      pos_receipt_id: cleanStr(merged.pos_receipt_id),
      pos_receipt_no: cleanStr(merged.pos_receipt_no),
      delivered_by_wholesaler_at: cleanStr(merged.delivered_by_wholesaler_at),
      received_verified_at: cleanStr(merged.received_verified_at),
      received_verified_by: cleanStr(merged.received_verified_by),
      short_delivery_flagged:
        merged.short_delivery_flagged === true || merged.short_delivery_flagged === 1 ? 1 : 0,
      short_delivery_resolved:
        merged.short_delivery_resolved === true || merged.short_delivery_resolved === 1 ? 1 : 0,
      short_delivery_note: cleanStr(merged.short_delivery_note),
      supplier_followup_status: cleanStr(merged.supplier_followup_status),
      supplier_followup_note: cleanStr(merged.supplier_followup_note),
      total_ordered_minor: resolveMinorField(merged, 'total_ordered_minor', 'total_ordered_kes', 0),
      total_received_minor: resolveNullableMinorField(
        merged,
        'total_received_minor',
        'total_received_kes'
      ),
      journal_id: cleanStr(merged.journal_id),
      created_at: cleanStr(merged.created_at) || nowIso,
      rev: nextRev,
      updated_at: nowIso,
      deleted_at: deletedAt,
    };
    return { row, branchId: rawBranch };
  }

  // b2b_order_lines
  const id = cleanStr(merged.id);
  const orderId = cleanStr(merged.order_id);
  if (!id || !orderId) throw new Error('b2b_order_lines requires id and order_id.');
  const direction =
    String(merged.direction || 'OUTGOING').trim().toUpperCase() === 'INCOMING'
      ? 'INCOMING'
      : 'OUTGOING';
  const row: NormalizedB2bOrderLineRow = {
    business_id: businessId,
    id,
    order_id: orderId,
    direction,
    line_id: cleanStr(merged.line_id) || id,
    branch_id: rawBranch,
    sku_id: cleanStr(merged.sku_id),
    listing_id: cleanStr(merged.listing_id),
    item_name: cleanStr(merged.item_name) || id,
    brand: cleanStr(merged.brand),
    category: cleanStr(merged.category) || 'General',
    unit: cleanStr(merged.unit) || 'unit(s)',
    units_per_case: cleanStr(merged.units_per_case),
    moq: cleanNullableNum(merged.moq),
    ordered_qty: cleanNum(merged.ordered_qty, 0),
    unit_cost_minor: resolveMinorField(merged, 'unit_cost_minor', 'unit_cost', 0),
    sell_price_minor: resolveNullableMinorField(merged, 'sell_price_minor', 'sell_price'),
    actual_qty_received: cleanNullableNum(merged.actual_qty_received),
    damaged_short_qty: cleanNullableNum(merged.damaged_short_qty),
    verified_unit_cost_minor: resolveNullableMinorField(
      merged,
      'verified_unit_cost_minor',
      'verified_unit_cost'
    ),
    batch_no: cleanStr(merged.batch_no),
    expiry_date: cleanStr(merged.expiry_date),
    short_delivery_flagged:
      merged.short_delivery_flagged === true || merged.short_delivery_flagged === 1 ? 1 : 0,
    short_delivery_note: cleanStr(merged.short_delivery_note),
    wac_before_minor: resolveNullableMinorField(merged, 'wac_before_minor', 'wac_before'),
    wac_after_minor: resolveNullableMinorField(merged, 'wac_after_minor', 'wac_after'),
    rev: nextRev,
    updated_at: nowIso,
    deleted_at: deletedAt,
  };
  return { row, branchId: rawBranch };
}

export function applyNormalizedMutationToBlob(
  state: VendorStateBlobInput,
  table: SyncTableName,
  op: 'upsert' | 'delete',
  normRow: AnyNormalizedRow
): void {
  if (!state.skus) state.skus = [];
  if (!state.sales) state.sales = [];
  if (!state.restocks) state.restocks = [];
  if (!state.b2b_restock_orders) state.b2b_restock_orders = [];
  if (!state.incoming_b2b_orders) state.incoming_b2b_orders = [];

  if (table === 'vendor_skus') {
    const r = normRow as NormalizedSkuRow;
    const idx = state.skus.findIndex((s) => s.id === r.id);
    if (op === 'delete') {
      if (idx >= 0) state.skus.splice(idx, 1);
      return;
    }
    const existing = idx >= 0 ? state.skus[idx] : undefined;
    const next: VendorSku = {
      id: r.id,
      sku_code: r.sku_code,
      ...(r.barcode ? { barcode: r.barcode } : {}),
      name: r.name,
      ...(r.brand ? { brand: r.brand } : {}),
      category: r.category,
      unit: r.unit,
      ...(r.canonical_key ? { canonical_key: r.canonical_key } : {}),
      ...(r.specs ? { specs: r.specs } : {}),
      ...(r.item_mode ? { item_mode: r.item_mode } : {}),
      ...(r.custom_fields_json ? { custom_fields: JSON.parse(r.custom_fields_json) } : {}),
      ...(r.image_url ? { image_url: r.image_url } : {}),
      cost_price: minorToKes(r.cost_price_minor),
      sell_price: minorToKes(r.sell_price_minor),
      ...(r.promo_price_minor !== null ? { promo_price: minorToKes(r.promo_price_minor) } : {}),
      ...(r.promo_label ? { promo_label: r.promo_label } : {}),
      units_remaining: existing?.units_remaining ?? 0,
      ...(existing?.stock_safety_buffer !== undefined
        ? { stock_safety_buffer: existing.stock_safety_buffer }
        : {}),
      ...(existing?.initial_stock !== undefined ? { initial_stock: existing.initial_stock } : {}),
      reorder_level: r.reorder_level,
      published: Boolean(r.published),
      ...(r.contact_info ? { contact_info: r.contact_info } : {}),
      ...(r.linked_event_id ? { linked_event_id: r.linked_event_id } : {}),
      ...(r.tax_ty_cd ? { tax_ty_cd: r.tax_ty_cd as VendorSku['tax_ty_cd'] } : {}),
      ...(r.tax_override !== null ? { tax_override: Boolean(r.tax_override) } : {}),
      ...(r.item_cls_cd ? { item_cls_cd: r.item_cls_cd } : {}),
      ...(r.kra_item_cd ? { kra_item_cd: r.kra_item_cd } : {}),
      ...(r.pkg_unit_cd ? { pkg_unit_cd: r.pkg_unit_cd } : {}),
      ...(r.qty_unit_cd ? { qty_unit_cd: r.qty_unit_cd } : {}),
      updated: r.updated_at,
    };
    if (idx >= 0) state.skus[idx] = next;
    else state.skus.unshift(next);
    return;
  }

  if (table === 'vendor_stock_levels') {
    const r = normRow as NormalizedStockLevelRow;
    const sku = state.skus.find((s) => s.id === r.sku_id);
    if (!sku) return;
    sku.units_remaining = op === 'delete' ? 0 : r.qty;
    sku.initial_stock = r.initial_qty;
    sku.stock_safety_buffer = r.safety_buffer;
    sku.reorder_level = r.reorder_level;
    sku.updated = r.updated_at;
    return;
  }

  if (table === 'vendor_sales') {
    const r = normRow as NormalizedSaleRow;
    if (op === 'delete') {
      state.sales = state.sales.filter((s) => (s.receipt_id || s.id) !== r.id);
      return;
    }
    for (const s of state.sales) {
      if ((s.receipt_id || s.id) === r.id) {
        s.paid = Boolean(r.paid);
        s.credit_paid_amount = minorToKes(r.credit_paid_amount_minor);
        if (r.credit_settled_at) s.credit_settled_at = r.credit_settled_at;
        if (r.settlement_status) {
          s.settlement_status = r.settlement_status as VendorSale['settlement_status'];
        }
        if (r.etims_json) s.etims = JSON.parse(r.etims_json);
      }
    }
    return;
  }

  if (table === 'vendor_sale_lines') {
    const r = normRow as NormalizedSaleLineRow;
    const idx = state.sales.findIndex((s) => s.id === r.id);
    if (op === 'delete') {
      if (idx >= 0) state.sales.splice(idx, 1);
      return;
    }
    const existing = idx >= 0 ? state.sales[idx] : undefined;
    const next: VendorSale = {
      ...(existing || {}),
      id: r.id,
      receipt_id: r.sale_id,
      sku_id: r.sku_id,
      sku_name: r.sku_name,
      ...(r.image_url ? { image_url: r.image_url } : {}),
      qty: r.qty,
      unit_price: minorToKes(r.unit_price_minor),
      ...(r.catalog_unit_price_minor !== null
        ? { catalog_unit_price: minorToKes(r.catalog_unit_price_minor) }
        : {}),
      ...(r.discount_amount_minor > 0
        ? { discount_amount: minorToKes(r.discount_amount_minor) }
        : {}),
      cost_price: minorToKes(r.cost_price_minor),
      total: minorToKes(r.total_minor),
      profit: minorToKes(r.profit_minor),
      channel: existing?.channel || 'pos',
      date: existing?.date || r.updated_at.slice(0, 10),
      created_at: existing?.created_at || r.updated_at,
      ...(r.tax_ty_cd ? { tax_ty_cd: r.tax_ty_cd as VendorSale['tax_ty_cd'] } : {}),
      taxable_amount: minorToKes(r.taxable_amount_minor),
      tax_amount: minorToKes(r.tax_amount_minor),
      ...(r.credit_note_of_sale_id ? { credit_note_of_sale_id: r.credit_note_of_sale_id } : {}),
    };
    if (idx >= 0) state.sales[idx] = next;
    else state.sales.unshift(next);
    return;
  }

  if (table === 'vendor_restocks') {
    const r = normRow as NormalizedRestockRow;
    if (op === 'delete') {
      state.restocks = state.restocks.filter((x) => x.id !== r.id);
      return;
    }
    const existing = state.restocks.find((x) => x.id === r.id);
    if (existing) {
      existing.supplier = r.supplier;
      existing.payment_status = r.payment_status === 'credit' ? 'credit' : 'paid';
      existing.paid = Boolean(r.paid);
      existing.vat_eligible = Boolean(r.vat_eligible);
      existing.input_vat_amount = minorToKes(r.input_vat_amount_minor);
      existing.total_cost = minorToKes(r.total_cost_minor);
      existing.date = r.restock_date;
      if (r.note) existing.note = r.note;
    }
    return;
  }

  if (table === 'vendor_restock_lines') {
    const r = normRow as NormalizedRestockLineRow;
    const idx = state.restocks.findIndex((x) => x.id === r.id);
    if (op === 'delete') {
      if (idx >= 0) state.restocks.splice(idx, 1);
      return;
    }
    const existing = idx >= 0 ? state.restocks[idx] : undefined;
    const next: VendorRestockPurchase = {
      ...(existing || {}),
      id: r.id,
      ...(r.sku_id ? { sku_id: r.sku_id } : {}),
      item_name: r.item_name,
      supplier: existing?.supplier || 'Supplier',
      category: r.category,
      qty: r.qty,
      unit_cost: minorToKes(r.unit_cost_minor),
      total_cost: minorToKes(r.total_cost_minor),
      date: existing?.date || r.updated_at.slice(0, 10),
      vat_eligible: Boolean(r.vat_eligible),
      input_vat_amount: minorToKes(r.input_vat_amount_minor),
      ...(r.tax_ty_cd ? { tax_ty_cd: r.tax_ty_cd as VendorRestockPurchase['tax_ty_cd'] } : {}),
      ...(r.batch_no ? { batch_no: r.batch_no } : {}),
      ...(r.expiry_date ? { expiry_date: r.expiry_date } : {}),
      ...(r.wac_before_minor !== null ? { wac_before: minorToKes(r.wac_before_minor) } : {}),
      ...(r.wac_after_minor !== null ? { wac_after: minorToKes(r.wac_after_minor) } : {}),
    };
    if (idx >= 0) state.restocks[idx] = next;
    else state.restocks.unshift(next);
    return;
  }

  if (table === 'b2b_orders') {
    const r = normRow as NormalizedB2bOrderRow;
    const list =
      r.direction === 'INCOMING' ? state.incoming_b2b_orders : state.b2b_restock_orders;
    const idx = list.findIndex((o) => o.id === r.id);
    if (op === 'delete') {
      if (idx >= 0) list.splice(idx, 1);
      return;
    }
    const existing = idx >= 0 ? list[idx] : undefined;
    const next: B2bRestockOrder = {
      ...(existing || { items: [] }),
      id: r.id,
      ...(r.order_code ? { order_code: r.order_code } : {}),
      po_number: r.po_number,
      buyer_business_id: r.buyer_business_id,
      ...(r.buyer_business_name ? { buyer_business_name: r.buyer_business_name } : {}),
      ...(r.supplier_business_id ? { supplier_business_id: r.supplier_business_id } : {}),
      supplier_name: r.supplier_name,
      status: r.status as B2bRestockOrder['status'],
      payment_status: r.payment_status === 'paid' ? 'paid' : 'credit',
      vat_eligible: Boolean(r.vat_eligible),
      short_delivery_flagged: Boolean(r.short_delivery_flagged),
      total_ordered_kes: minorToKes(r.total_ordered_minor),
      ...(r.total_received_minor !== null
        ? { total_received_kes: minorToKes(r.total_received_minor) }
        : {}),
      items: existing?.items || [],
      created_at: r.created_at,
      updated_at: r.updated_at,
    };
    if (idx >= 0) list[idx] = next;
    else list.unshift(next);
    return;
  }

  if (table === 'b2b_order_lines') {
    const r = normRow as NormalizedB2bOrderLineRow;
    const list =
      r.direction === 'INCOMING' ? state.incoming_b2b_orders : state.b2b_restock_orders;
    const order = list.find((o) => o.id === r.order_id);
    if (!order) return;
    if (!Array.isArray(order.items)) order.items = [];
    const idx = order.items.findIndex((it) => it.line_id === r.line_id);
    if (op === 'delete') {
      if (idx >= 0) order.items.splice(idx, 1);
      return;
    }
    const item: B2bRestockOrderItem = {
      line_id: r.line_id,
      ...(r.sku_id ? { sku_id: r.sku_id } : {}),
      ...(r.listing_id ? { listing_id: r.listing_id } : {}),
      item_name: r.item_name,
      ...(r.brand ? { brand: r.brand } : {}),
      category: r.category,
      unit: r.unit,
      ordered_qty: r.ordered_qty,
      unit_cost: minorToKes(r.unit_cost_minor),
      ...(r.sell_price_minor !== null ? { sell_price: minorToKes(r.sell_price_minor) } : {}),
      ...(r.actual_qty_received !== null ? { actual_qty_received: r.actual_qty_received } : {}),
      ...(r.damaged_short_qty !== null ? { damaged_short_qty: r.damaged_short_qty } : {}),
    };
    if (idx >= 0) order.items[idx] = item;
    else order.items.push(item);
  }
}

export function buildSaleLineWithEffectiveTaxRule(opts: {
  taxRules: TaxRateRuleRow[];
  taxTyCd: string;
  asOfDate: string;
  qty: number;
  unitPriceMinor: number;
  taxInclusive: boolean;
}): {
  rule: TaxRateRuleRow | null;
  totalMinor: number;
  taxableMinor: number;
  taxMinor: number;
} {
  const rule = resolveEffectiveTaxRule(opts.taxRules, opts.taxTyCd, opts.asOfDate);
  const rateBps = rule ? rule.rate_bps : 0;
  const calc = computeLineTaxMinor({
    qty: opts.qty,
    unitPriceMinor: opts.unitPriceMinor,
    rateBps,
    taxInclusive: opts.taxInclusive,
  });
  return { rule, ...calc };
}

export function buildSalePostingFromNormalizedRows(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  businessType?: string | null;
  saleHeader: NormalizedSaleRow;
  saleLines: NormalizedSaleLineRow[];
  createdBy?: string;
  systemRoles?: Partial<Record<string, string>>;
  coa?: readonly CoaAccount[];
}): { entry: JournalEntryRecord | null; debitMinor: number; creditMinor: number } {
  const linesForErp: VendorSale[] = opts.saleLines.map((ln) => ({
    id: ln.id,
    receipt_id: opts.saleHeader.id,
    receipt_no: opts.saleHeader.receipt_no || undefined,
    sku_id: ln.sku_id,
    sku_name: ln.sku_name,
    qty: ln.qty,
    unit_price: minorToKes(ln.unit_price_minor),
    cost_price: minorToKes(ln.cost_price_minor),
    total: minorToKes(ln.total_minor),
    profit: minorToKes(ln.profit_minor),
    channel: opts.saleHeader.channel === 'manual' ? 'manual' : 'pos',
    date: opts.saleHeader.sale_date,
    payment_method: opts.saleHeader.payment_method as VendorSale['payment_method'],
    paid: Boolean(opts.saleHeader.paid),
    rcpt_ty_cd: opts.saleHeader.rcpt_ty_cd === 'R' ? 'R' : 'S',
    tax_ty_cd: (ln.tax_ty_cd || undefined) as VendorSale['tax_ty_cd'],
    taxable_amount: minorToKes(ln.taxable_amount_minor),
    tax_amount: minorToKes(ln.tax_amount_minor),
    ...(opts.saleHeader.payment_method === 'split' && opts.saleLines.length === 1
      ? {
          cash_amount: minorToKes(opts.saleHeader.cash_amount_minor),
          mpesa_amount: minorToKes(opts.saleHeader.mpesa_amount_minor),
          card_amount: minorToKes(opts.saleHeader.card_amount_minor),
          wallet_amount: minorToKes(opts.saleHeader.wallet_amount_minor),
          bank_amount: minorToKes(opts.saleHeader.bank_amount_minor),
        }
      : {}),
  }));

  const entry = buildJournalForPosSalesBatch({
    journalId: opts.journalId,
    businessId: opts.businessId,
    legalEntityId: opts.legalEntityId || opts.saleHeader.legal_entity_id || undefined,
    branchId: opts.saleHeader.branch_id || undefined,
    businessType: opts.businessType,
    entryDate: opts.saleHeader.sale_date,
    receiptId: opts.saleHeader.id,
    receiptNo: opts.saleHeader.receipt_no || opts.saleHeader.id,
    sales: linesForErp,
    createdBy: opts.createdBy,
    systemRoles: opts.systemRoles,
    coa: opts.coa,
  });

  if (!entry) return { entry: null, debitMinor: 0, creditMinor: 0 };
  const debitMinor = kesToMinor(entry.total_debit_kes);
  const creditMinor = kesToMinor(entry.total_credit_kes);
  if (debitMinor !== creditMinor) {
    throw new Error(`Unbalanced sale journal: ${debitMinor} != ${creditMinor}`);
  }
  return { entry, debitMinor, creditMinor };
}

export function buildRestockPostingFromNormalizedRows(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  restockHeader: NormalizedRestockRow;
  restockLines: NormalizedRestockLineRow[];
  createdBy?: string;
  systemRoles?: Partial<Record<string, string>>;
  coa?: readonly CoaAccount[];
}): { entry: JournalEntryRecord | null; debitMinor: number; creditMinor: number } {
  const restocksForErp: VendorRestockPurchase[] = opts.restockLines.map((ln) => ({
    id: ln.id,
    sku_id: ln.sku_id || undefined,
    item_name: ln.item_name,
    supplier: opts.restockHeader.supplier,
    category: ln.category,
    qty: ln.qty,
    unit_cost: minorToKes(ln.unit_cost_minor),
    total_cost: minorToKes(ln.total_cost_minor),
    date: opts.restockHeader.restock_date,
    payment_status: opts.restockHeader.payment_status === 'credit' ? 'credit' : 'paid',
    paid: Boolean(opts.restockHeader.paid),
    expense_mode: opts.restockHeader.expense_mode as VendorRestockPurchase['expense_mode'],
    vat_eligible: Boolean(ln.vat_eligible),
    input_vat_amount: minorToKes(ln.input_vat_amount_minor),
    b2b_order_id: opts.restockHeader.b2b_order_id || undefined,
    po_number: opts.restockHeader.po_number || undefined,
  }));

  const entry = buildJournalForRestocksAndExpenses({
    journalId: opts.journalId,
    businessId: opts.businessId,
    legalEntityId: opts.legalEntityId,
    branchId: opts.restockHeader.branch_id || undefined,
    entryDate: opts.restockHeader.restock_date,
    restocks: restocksForErp,
    createdBy: opts.createdBy,
    systemRoles: opts.systemRoles,
    coa: opts.coa,
  });

  if (!entry) return { entry: null, debitMinor: 0, creditMinor: 0 };
  const debitMinor = kesToMinor(entry.total_debit_kes);
  const creditMinor = kesToMinor(entry.total_credit_kes);
  if (debitMinor !== creditMinor) {
    throw new Error(`Unbalanced restock journal: ${debitMinor} != ${creditMinor}`);
  }
  return { entry, debitMinor, creditMinor };
}
