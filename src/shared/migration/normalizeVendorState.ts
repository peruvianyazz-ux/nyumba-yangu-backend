import {
  buildJournalForRestocksAndExpenses,
  buildJournalForPosSalesBatch,
} from '../erpAccounting.ts';
import type {
  B2bRestockOrder,
  JournalEntryRecord,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
} from '../types.ts';

export type VendorStateMode = 'json' | 'dual' | 'tables';

export interface TaxRateRuleRow {
  id: string;
  tax_ty_cd: string;
  rate_bps: number;
  effective_from: string; // YYYY-MM-DD
  effective_to?: string | null; // YYYY-MM-DD inclusive, null = open-ended
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
}

export interface VendorStateBlobInput {
  skus?: VendorSku[];
  restocks?: VendorRestockPurchase[];
  b2b_restock_orders?: B2bRestockOrder[];
  incoming_b2b_orders?: B2bRestockOrder[];
  sales?: VendorSale[];
}

export interface NormalizedSkuRow {
  business_id: string;
  id: string;
  branch_id: string;
  sku_code: string;
  barcode: string | null;
  name: string;
  brand: string | null;
  category: string;
  unit: string;
  canonical_key: string | null;
  specs: string | null;
  item_mode: string | null;
  custom_fields_json: string | null;
  image_url: string | null;
  cost_price_minor: number;
  sell_price_minor: number;
  promo_price_minor: number | null;
  promo_label: string | null;
  reorder_level: number;
  published: number;
  contact_info: string | null;
  linked_event_id: string | null;
  tax_ty_cd: string | null;
  tax_override: number | null;
  item_cls_cd: string | null;
  kra_item_cd: string | null;
  pkg_unit_cd: string | null;
  qty_unit_cd: string | null;
  rev: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface NormalizedStockLevelRow {
  business_id: string;
  sku_id: string;
  branch_id: string;
  warehouse_id: string;
  qty: number;
  initial_qty: number;
  safety_buffer: number;
  reorder_level: number;
  rev: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface NormalizedSaleRow {
  business_id: string;
  id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  receipt_no: string | null;
  sale_uuid: string | null;
  channel: string;
  sale_date: string;
  created_at: string | null;
  shift_id: string | null;
  rcpt_ty_cd: string;
  rfd_rsn_cd: string | null;
  refund_restocked: number | null;
  credit_note_of_receipt_id: string | null;
  payment_method: string;
  capture_mode: string | null;
  c2b_trans_id: string | null;
  payment_provider: string | null;
  payment_reference: string | null;
  bank_rail: string | null;
  bank_account_id: string | null;
  settlement_status: string | null;
  cash_amount_minor: number;
  mpesa_amount_minor: number;
  card_amount_minor: number;
  wallet_amount_minor: number;
  bank_amount_minor: number;
  discount_amount_minor: number;
  taxable_amount_minor: number;
  tax_amount_minor: number;
  total_minor: number;
  profit_minor: number;
  customer_name: string | null;
  customer_phone: string | null;
  customer_kra_pin: string | null;
  paid: number;
  credit_due_date: string | null;
  credit_paid_amount_minor: number;
  credit_settled_at: string | null;
  credit_payments_json: string | null;
  cashier_id: string | null;
  cashier_name: string | null;
  note: string | null;
  etims_json: string | null;
  rev: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface NormalizedSaleLineRow {
  business_id: string;
  id: string;
  sale_id: string;
  legal_entity_id?: string | null;
  branch_id: string;
  sku_id: string;
  sku_name: string;
  image_url: string | null;
  qty: number;
  unit_price_minor: number;
  catalog_unit_price_minor: number | null;
  discount_amount_minor: number;
  cost_price_minor: number;
  tax_ty_cd: string | null;
  taxable_amount_minor: number;
  tax_amount_minor: number;
  total_minor: number;
  profit_minor: number;
  credit_note_of_sale_id: string | null;
  rev: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface NormalizedRestockRow {
  business_id: string;
  id: string;
  branch_id: string;
  supplier: string;
  supplier_kra_pin: string | null;
  etims_cu_invc_no: string | null;
  b2b_order_id: string | null;
  po_number: string | null;
  expense_mode: string;
  payment_status: string;
  paid: number;
  vat_eligible: number;
  input_vat_amount_minor: number;
  total_cost_minor: number;
  restock_date: string;
  note: string | null;
  verified_by: string | null;
  verified_at: string | null;
  rev: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface NormalizedRestockLineRow {
  business_id: string;
  id: string;
  restock_id: string;
  branch_id: string;
  sku_id: string | null;
  item_name: string;
  category: string;
  qty: number;
  ordered_qty: number | null;
  actual_qty_received: number | null;
  damaged_short_qty: number | null;
  unit_cost_minor: number;
  total_cost_minor: number;
  tax_ty_cd: string | null;
  vat_eligible: number;
  input_vat_amount_minor: number;
  batch_no: string | null;
  expiry_date: string | null;
  wac_before_minor: number | null;
  wac_after_minor: number | null;
  short_delivery_flagged: number;
  short_delivery_resolved: number;
  short_delivery_note: string | null;
  custom_fields_json: string | null;
  rev: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface NormalizedB2bOrderRow {
  business_id: string;
  id: string;
  direction: 'OUTGOING' | 'INCOMING';
  branch_id: string;
  order_code: string | null;
  po_number: string;
  buyer_business_id: string;
  buyer_business_name: string | null;
  buyer_location: string | null;
  buyer_phone: string | null;
  supplier_business_id: string | null;
  supplier_name: string;
  supplier_contact: string | null;
  supplier_kra_pin: string | null;
  supplier_payment_instructions: string | null;
  fulfillment_type: string | null;
  notes: string | null;
  linked_marketplace_order_code: string | null;
  status: string;
  payment_status: string;
  vat_eligible: number;
  etims_cu_invc_no: string | null;
  expected_date: string | null;
  accepted_at: string | null;
  supplier_modified_at: string | null;
  declined_at: string | null;
  decline_reason: string | null;
  completed_at: string | null;
  pos_receipt_id: string | null;
  pos_receipt_no: string | null;
  delivered_by_wholesaler_at: string | null;
  received_verified_at: string | null;
  received_verified_by: string | null;
  short_delivery_flagged: number;
  short_delivery_resolved: number;
  short_delivery_note: string | null;
  supplier_followup_status: string | null;
  supplier_followup_note: string | null;
  total_ordered_minor: number;
  total_received_minor: number | null;
  journal_id: string | null;
  created_at: string;
  rev: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface NormalizedB2bOrderLineRow {
  business_id: string;
  id: string;
  order_id: string;
  direction: 'OUTGOING' | 'INCOMING';
  line_id: string;
  branch_id: string;
  sku_id: string | null;
  listing_id: string | null;
  item_name: string;
  brand: string | null;
  category: string;
  unit: string;
  units_per_case: string | null;
  moq: number | null;
  ordered_qty: number;
  unit_cost_minor: number;
  sell_price_minor: number | null;
  actual_qty_received: number | null;
  damaged_short_qty: number | null;
  verified_unit_cost_minor: number | null;
  batch_no: string | null;
  expiry_date: string | null;
  short_delivery_flagged: number;
  short_delivery_note: string | null;
  wac_before_minor: number | null;
  wac_after_minor: number | null;
  rev: number;
  updated_at: string;
  deleted_at: string | null;
}

export interface NormalizedVendorTablesBundle {
  skus: NormalizedSkuRow[];
  stock_levels: NormalizedStockLevelRow[];
  sales: NormalizedSaleRow[];
  sale_lines: NormalizedSaleLineRow[];
  restocks: NormalizedRestockRow[];
  restock_lines: NormalizedRestockLineRow[];
  b2b_orders: NormalizedB2bOrderRow[];
  b2b_order_lines: NormalizedB2bOrderLineRow[];
}

export function kesToMinor(amountKes: number | null | undefined): number {
  const n = Number(amountKes);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Math.sign(n) * Number.EPSILON) * 100);
}

export function minorToKes(minorUnits: number | null | undefined): number {
  const n = Math.trunc(Number(minorUnits || 0));
  if (!Number.isFinite(n)) return 0;
  return Number((n / 100).toFixed(2));
}

export function resolveEffectiveTaxRule(
  rules: TaxRateRuleRow[],
  taxTyCd: string,
  asOfDate: string
): TaxRateRuleRow | null {
  const targetCode = String(taxTyCd || '').trim().toUpperCase();
  const dateKey = String(asOfDate || '').slice(0, 10);
  if (!targetCode || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;

  const eligible = rules
    .filter((r) => {
      if (String(r.tax_ty_cd || '').trim().toUpperCase() !== targetCode) return false;
      if (r.effective_from > dateKey) return false;
      if (r.effective_to && dateKey > r.effective_to) return false;
      return true;
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));

  return eligible[0] ?? null;
}

export function computeLineTaxMinor(opts: {
  qty: number;
  unitPriceMinor: number;
  rateBps: number;
  taxInclusive: boolean;
}): {
  totalMinor: number;
  taxableMinor: number;
  taxMinor: number;
} {
  const qty = Number(opts.qty);
  const unitPriceMinor = Math.trunc(Number(opts.unitPriceMinor || 0));
  const rateBps = Math.max(0, Math.trunc(Number(opts.rateBps || 0)));
  if (!Number.isFinite(qty) || qty === 0 || unitPriceMinor === 0) {
    return { totalMinor: 0, taxableMinor: 0, taxMinor: 0 };
  }

  const lineNetMinor = Math.round(qty * unitPriceMinor);
  if (rateBps <= 0) {
    return { totalMinor: lineNetMinor, taxableMinor: lineNetMinor, taxMinor: 0 };
  }

  if (opts.taxInclusive) {
    const totalMinor = lineNetMinor;
    const taxableMinor = Math.round((totalMinor * 10_000) / (10_000 + rateBps));
    const taxMinor = totalMinor - taxableMinor;
    return { totalMinor, taxableMinor, taxMinor };
  }

  const taxableMinor = lineNetMinor;
  const taxMinor = Math.round((taxableMinor * rateBps) / 10_000);
  const totalMinor = taxableMinor + taxMinor;
  return { totalMinor, taxableMinor, taxMinor };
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

function cleanTimestamp(val: unknown, fallback: string): string {
  const s = cleanStr(val);
  return s || fallback;
}

export function normalizeVendorStateToRows(opts: {
  businessId: string;
  branchId?: string;
  warehouseId?: string;
  state: VendorStateBlobInput;
  fallbackTimestamp: string;
}): NormalizedVendorTablesBundle {
  const businessId = opts.businessId.trim();
  const branchId = (opts.branchId || 'main').trim() || 'main';
  const warehouseId = (opts.warehouseId || 'default').trim() || 'default';
  const ts = opts.fallbackTimestamp;

  const skuMap = new Map<string, NormalizedSkuRow>();
  const stockMap = new Map<string, NormalizedStockLevelRow>();

  for (const raw of opts.state.skus || []) {
    if (!raw || !raw.id) continue;
    const id = String(raw.id).trim();
    if (!id) continue;
    const updatedAt = cleanTimestamp(raw.updated, ts);
    const reorderLevel = Math.max(0, cleanNum(raw.reorder_level, 0));

    skuMap.set(id, {
      business_id: businessId,
      id,
      branch_id: branchId,
      sku_code: cleanStr(raw.sku_code) || id,
      barcode: cleanStr(raw.barcode),
      name: cleanStr(raw.name) || id,
      brand: cleanStr(raw.brand),
      category: cleanStr(raw.category) || 'General',
      unit: cleanStr(raw.unit) || 'unit(s)',
      canonical_key: cleanStr(raw.canonical_key),
      specs: cleanStr(raw.specs),
      item_mode: cleanStr(raw.item_mode),
      custom_fields_json:
        raw.custom_fields && Object.keys(raw.custom_fields).length > 0
          ? JSON.stringify(raw.custom_fields)
          : null,
      image_url: cleanStr(raw.image_url),
      cost_price_minor: kesToMinor(raw.cost_price),
      sell_price_minor: kesToMinor(raw.sell_price),
      promo_price_minor:
        raw.promo_price !== undefined && raw.promo_price !== null
          ? kesToMinor(raw.promo_price)
          : null,
      promo_label: cleanStr(raw.promo_label),
      reorder_level: reorderLevel,
      published: raw.published === false ? 0 : 1,
      contact_info: cleanStr(raw.contact_info),
      linked_event_id: cleanStr(raw.linked_event_id),
      tax_ty_cd: cleanStr(raw.tax_ty_cd),
      tax_override:
        raw.tax_override === undefined ? null : raw.tax_override ? 1 : 0,
      item_cls_cd: cleanStr(raw.item_cls_cd),
      kra_item_cd: cleanStr(raw.kra_item_cd),
      pkg_unit_cd: cleanStr(raw.pkg_unit_cd),
      qty_unit_cd: cleanStr(raw.qty_unit_cd),
      rev: 1,
      updated_at: updatedAt,
      deleted_at: null,
    });

    const unitsRemaining = Math.max(0, cleanNum(raw.units_remaining, 0));
    const initialQty =
      raw.initial_stock !== undefined && raw.initial_stock !== null
        ? Math.max(0, cleanNum(raw.initial_stock, unitsRemaining))
        : unitsRemaining;

    stockMap.set(`${id}::${branchId}::${warehouseId}`, {
      business_id: businessId,
      sku_id: id,
      branch_id: branchId,
      warehouse_id: warehouseId,
      qty: unitsRemaining,
      initial_qty: initialQty,
      safety_buffer: Math.max(0, cleanNum(raw.stock_safety_buffer, 0)),
      reorder_level: reorderLevel,
      rev: 1,
      updated_at: updatedAt,
      deleted_at: null,
    });
  }

  const saleLineMap = new Map<string, NormalizedSaleLineRow>();
  const salesGrouped = new Map<string, VendorSale[]>();

  for (const raw of opts.state.sales || []) {
    if (!raw || !raw.id) continue;
    const lineId = String(raw.id).trim();
    if (!lineId) continue;
    const saleId = cleanStr(raw.receipt_id) || lineId;
    const updatedAt = cleanTimestamp(raw.created_at || raw.date, ts);

    saleLineMap.set(lineId, {
      business_id: businessId,
      id: lineId,
      sale_id: saleId,
      branch_id: branchId,
      sku_id: cleanStr(raw.sku_id) || '',
      sku_name: cleanStr(raw.sku_name) || '',
      image_url: cleanStr(raw.image_url),
      qty: cleanNum(raw.qty, 0),
      unit_price_minor: kesToMinor(raw.unit_price),
      catalog_unit_price_minor:
        raw.catalog_unit_price !== undefined && raw.catalog_unit_price !== null
          ? kesToMinor(raw.catalog_unit_price)
          : null,
      discount_amount_minor: kesToMinor(raw.discount_amount),
      cost_price_minor: kesToMinor(raw.cost_price),
      tax_ty_cd: cleanStr(raw.tax_ty_cd),
      taxable_amount_minor: kesToMinor(raw.taxable_amount),
      tax_amount_minor: kesToMinor(raw.tax_amount),
      total_minor: kesToMinor(raw.total),
      profit_minor: kesToMinor(raw.profit),
      credit_note_of_sale_id: cleanStr(raw.credit_note_of_sale_id),
      rev: 1,
      updated_at: updatedAt,
      deleted_at: null,
    });

    const bucket = salesGrouped.get(saleId) || [];
    bucket.push(raw);
    salesGrouped.set(saleId, bucket);
  }

  const saleMap = new Map<string, NormalizedSaleRow>();
  for (const [saleId, lines] of salesGrouped.entries()) {
    const first = lines[0];
    let cashMinor = 0;
    let mpesaMinor = 0;
    let cardMinor = 0;
    let walletMinor = 0;
    let bankMinor = 0;
    let discountMinor = 0;
    let taxableMinor = 0;
    let taxMinor = 0;
    let totalMinor = 0;
    let profitMinor = 0;
    let creditPaidMinor = 0;

    for (const ln of lines) {
      const pm = ln.payment_method || 'cash';
      const lineTotal = kesToMinor(ln.total);
      cashMinor +=
        ln.cash_amount !== undefined
          ? kesToMinor(ln.cash_amount)
          : pm === 'cash'
            ? lineTotal
            : 0;
      mpesaMinor +=
        ln.mpesa_amount !== undefined
          ? kesToMinor(ln.mpesa_amount)
          : pm === 'mpesa'
            ? lineTotal
            : 0;
      cardMinor +=
        ln.card_amount !== undefined
          ? kesToMinor(ln.card_amount)
          : pm === 'card'
            ? lineTotal
            : 0;
      walletMinor +=
        ln.wallet_amount !== undefined
          ? kesToMinor(ln.wallet_amount)
          : pm === 'wallet_qr'
            ? lineTotal
            : 0;
      bankMinor +=
        ln.bank_amount !== undefined
          ? kesToMinor(ln.bank_amount)
          : pm === 'bank_transfer'
            ? lineTotal
            : 0;
      discountMinor += kesToMinor(ln.discount_amount);
      taxableMinor += kesToMinor(ln.taxable_amount);
      taxMinor += kesToMinor(ln.tax_amount);
      totalMinor += lineTotal;
      profitMinor += kesToMinor(ln.profit);
      creditPaidMinor += kesToMinor(ln.credit_paid_amount);
    }

    const updatedAt = cleanTimestamp(
      first.credit_settled_at || first.created_at || first.date,
      ts
    );

    saleMap.set(saleId, {
      business_id: businessId,
      id: saleId,
      branch_id: branchId,
      receipt_no: cleanStr(first.receipt_no),
      sale_uuid: cleanStr(first.sale_uuid),
      channel: cleanStr(first.channel) || 'pos',
      sale_date: cleanStr(first.date) || ts.slice(0, 10),
      created_at: cleanStr(first.created_at),
      shift_id: cleanStr(first.shift_id),
      rcpt_ty_cd: cleanStr(first.rcpt_ty_cd) || 'S',
      rfd_rsn_cd: cleanStr(first.rfd_rsn_cd),
      refund_restocked:
        first.refund_restocked === undefined
          ? null
          : first.refund_restocked
            ? 1
            : 0,
      credit_note_of_receipt_id: cleanStr(first.credit_note_of_receipt_id),
      payment_method: cleanStr(first.payment_method) || 'cash',
      capture_mode: cleanStr(first.capture_mode),
      c2b_trans_id: cleanStr(first.c2b_trans_id),
      payment_provider: cleanStr(first.payment_provider),
      payment_reference: cleanStr(first.payment_reference),
      bank_rail: cleanStr(first.bank_rail),
      bank_account_id: cleanStr(first.bank_account_id),
      settlement_status: cleanStr(first.settlement_status),
      cash_amount_minor: cashMinor,
      mpesa_amount_minor: mpesaMinor,
      card_amount_minor: cardMinor,
      wallet_amount_minor: walletMinor,
      bank_amount_minor: bankMinor,
      discount_amount_minor: discountMinor,
      taxable_amount_minor: taxableMinor,
      tax_amount_minor: taxMinor,
      total_minor: totalMinor,
      profit_minor: profitMinor,
      customer_name: cleanStr(first.customer_name),
      customer_phone: cleanStr(first.customer_phone),
      customer_kra_pin: cleanStr(first.customer_kra_pin),
      paid: first.paid === false ? 0 : 1,
      credit_due_date: cleanStr(first.credit_due_date),
      credit_paid_amount_minor: creditPaidMinor,
      credit_settled_at: cleanStr(first.credit_settled_at),
      credit_payments_json:
        Array.isArray(first.credit_payments) && first.credit_payments.length > 0
          ? JSON.stringify(first.credit_payments)
          : null,
      cashier_id: cleanStr(first.cashier_id),
      cashier_name: cleanStr(first.cashier_name),
      note: cleanStr(first.note),
      etims_json: first.etims ? JSON.stringify(first.etims) : null,
      rev: 1,
      updated_at: updatedAt,
      deleted_at: null,
    });
  }

  const restockMap = new Map<string, NormalizedRestockRow>();
  const restockLineMap = new Map<string, NormalizedRestockLineRow>();

  for (const raw of opts.state.restocks || []) {
    if (!raw || !raw.id) continue;
    const id = String(raw.id).trim();
    if (!id) continue;
    const updatedAt = cleanTimestamp(raw.verified_at || raw.date, ts);
    const totalCostMinor = kesToMinor(raw.total_cost);
    const inputVatMinor = kesToMinor(raw.input_vat_amount);

    restockMap.set(id, {
      business_id: businessId,
      id,
      branch_id: branchId,
      supplier: cleanStr(raw.supplier) || 'Supplier',
      supplier_kra_pin: cleanStr(raw.supplier_kra_pin),
      etims_cu_invc_no: cleanStr(raw.etims_cu_invc_no),
      b2b_order_id: cleanStr(raw.b2b_order_id),
      po_number: cleanStr(raw.po_number),
      expense_mode: cleanStr(raw.expense_mode) || 'resale_stock',
      payment_status: cleanStr(raw.payment_status) || 'paid',
      paid: raw.paid === false ? 0 : 1,
      vat_eligible: raw.vat_eligible ? 1 : 0,
      input_vat_amount_minor: inputVatMinor,
      total_cost_minor: totalCostMinor,
      restock_date: cleanStr(raw.date) || ts.slice(0, 10),
      note: cleanStr(raw.note),
      verified_by: cleanStr(raw.verified_by),
      verified_at: cleanStr(raw.verified_at),
      rev: 1,
      updated_at: updatedAt,
      deleted_at: null,
    });

    restockLineMap.set(id, {
      business_id: businessId,
      id,
      restock_id: id,
      branch_id: branchId,
      sku_id: cleanStr(raw.sku_id),
      item_name: cleanStr(raw.item_name) || id,
      category: cleanStr(raw.category) || 'General',
      qty: cleanNum(raw.qty, 0),
      ordered_qty: cleanNullableNum(raw.ordered_qty),
      actual_qty_received: cleanNullableNum(raw.actual_qty_received),
      damaged_short_qty: cleanNullableNum(raw.damaged_short_qty),
      unit_cost_minor: kesToMinor(raw.unit_cost),
      total_cost_minor: totalCostMinor,
      tax_ty_cd: cleanStr(raw.tax_ty_cd),
      vat_eligible: raw.vat_eligible ? 1 : 0,
      input_vat_amount_minor: inputVatMinor,
      batch_no: cleanStr(raw.batch_no),
      expiry_date: cleanStr(raw.expiry_date),
      wac_before_minor:
        raw.wac_before !== undefined && raw.wac_before !== null
          ? kesToMinor(raw.wac_before)
          : null,
      wac_after_minor:
        raw.wac_after !== undefined && raw.wac_after !== null
          ? kesToMinor(raw.wac_after)
          : null,
      short_delivery_flagged: raw.short_delivery_flagged ? 1 : 0,
      short_delivery_resolved: raw.short_delivery_resolved ? 1 : 0,
      short_delivery_note: cleanStr(raw.short_delivery_note),
      custom_fields_json:
        raw.custom_fields && Object.keys(raw.custom_fields).length > 0
          ? JSON.stringify(raw.custom_fields)
          : null,
      rev: 1,
      updated_at: updatedAt,
      deleted_at: null,
    });
  }

  const b2bOrderMap = new Map<string, NormalizedB2bOrderRow>();
  const b2bLineMap = new Map<string, NormalizedB2bOrderLineRow>();

  const pushOrders = (
    orders: B2bRestockOrder[] | undefined,
    direction: 'OUTGOING' | 'INCOMING'
  ) => {
    for (const raw of orders || []) {
      if (!raw || !raw.id) continue;
      const orderId = String(raw.id).trim();
      if (!orderId) continue;
      const updatedAt = cleanTimestamp(raw.updated_at || raw.created_at, ts);
      const createdAt = cleanTimestamp(raw.created_at, updatedAt);
      const orderKey = `${orderId}::${direction}`;

      b2bOrderMap.set(orderKey, {
        business_id: businessId,
        id: orderId,
        direction,
        branch_id: branchId,
        order_code: cleanStr(raw.order_code),
        po_number: cleanStr(raw.po_number) || orderId,
        buyer_business_id: cleanStr(raw.buyer_business_id) || businessId,
        buyer_business_name: cleanStr(raw.buyer_business_name),
        buyer_location: cleanStr(raw.buyer_location),
        buyer_phone: cleanStr(raw.buyer_phone),
        supplier_business_id: cleanStr(raw.supplier_business_id),
        supplier_name: cleanStr(raw.supplier_name) || 'Supplier',
        supplier_contact: cleanStr(raw.supplier_contact),
        supplier_kra_pin: cleanStr(raw.supplier_kra_pin),
        supplier_payment_instructions: cleanStr(raw.supplier_payment_instructions),
        fulfillment_type: cleanStr(raw.fulfillment_type),
        notes: cleanStr(raw.notes),
        linked_marketplace_order_code: cleanStr(raw.linked_marketplace_order_code),
        status: cleanStr(raw.status) || 'ORDERED',
        payment_status: cleanStr(raw.payment_status) || 'credit',
        vat_eligible: raw.vat_eligible ? 1 : 0,
        etims_cu_invc_no: cleanStr(raw.etims_cu_invc_no),
        expected_date: cleanStr(raw.expected_date),
        accepted_at: cleanStr(raw.accepted_at),
        supplier_modified_at: cleanStr(raw.supplier_modified_at),
        declined_at: cleanStr(raw.declined_at),
        decline_reason: cleanStr(raw.decline_reason),
        completed_at: cleanStr(raw.completed_at),
        pos_receipt_id: cleanStr(raw.pos_receipt_id),
        pos_receipt_no: cleanStr(raw.pos_receipt_no),
        delivered_by_wholesaler_at: cleanStr(raw.delivered_by_wholesaler_at),
        received_verified_at: cleanStr(raw.received_verified_at),
        received_verified_by: cleanStr(raw.received_verified_by),
        short_delivery_flagged: raw.short_delivery_flagged ? 1 : 0,
        short_delivery_resolved: raw.short_delivery_resolved ? 1 : 0,
        short_delivery_note: cleanStr(raw.short_delivery_note),
        supplier_followup_status: cleanStr(raw.supplier_followup_status),
        supplier_followup_note: cleanStr(raw.supplier_followup_note),
        total_ordered_minor: kesToMinor(raw.total_ordered_kes),
        total_received_minor:
          raw.total_received_kes !== undefined && raw.total_received_kes !== null
            ? kesToMinor(raw.total_received_kes)
            : null,
        journal_id: cleanStr(raw.journal_id),
        created_at: createdAt,
        rev: 1,
        updated_at: updatedAt,
        deleted_at: null,
      });

      const items = Array.isArray(raw.items) ? raw.items : [];
      items.forEach((item, idx) => {
        const lineId = cleanStr(item.line_id) || `line_${idx + 1}`;
        const compositeLineId = `${orderId}:${direction}:${lineId}`;
        b2bLineMap.set(compositeLineId, {
          business_id: businessId,
          id: compositeLineId,
          order_id: orderId,
          direction,
          line_id: lineId,
          branch_id: branchId,
          sku_id: cleanStr(item.sku_id),
          listing_id: cleanStr(item.listing_id),
          item_name: cleanStr(item.item_name) || lineId,
          brand: cleanStr(item.brand),
          category: cleanStr(item.category) || 'General',
          unit: cleanStr(item.unit) || 'unit(s)',
          units_per_case: cleanStr(item.units_per_case),
          moq: cleanNullableNum(item.moq),
          ordered_qty: cleanNum(item.ordered_qty, 0),
          unit_cost_minor: kesToMinor(item.unit_cost),
          sell_price_minor:
            item.sell_price !== undefined && item.sell_price !== null
              ? kesToMinor(item.sell_price)
              : null,
          actual_qty_received: cleanNullableNum(item.actual_qty_received),
          damaged_short_qty: cleanNullableNum(item.damaged_short_qty),
          verified_unit_cost_minor:
            item.verified_unit_cost !== undefined && item.verified_unit_cost !== null
              ? kesToMinor(item.verified_unit_cost)
              : null,
          batch_no: cleanStr(item.batch_no),
          expiry_date: cleanStr(item.expiry_date),
          short_delivery_flagged: item.short_delivery_flagged ? 1 : 0,
          short_delivery_note: cleanStr(item.short_delivery_note),
          wac_before_minor:
            item.wac_before !== undefined && item.wac_before !== null
              ? kesToMinor(item.wac_before)
              : null,
          wac_after_minor:
            item.wac_after !== undefined && item.wac_after !== null
              ? kesToMinor(item.wac_after)
              : null,
          rev: 1,
          updated_at: updatedAt,
          deleted_at: null,
        });
      });
    }
  };

  pushOrders(opts.state.b2b_restock_orders, 'OUTGOING');
  pushOrders(opts.state.incoming_b2b_orders, 'INCOMING');

  const sortById = <T extends { id: string }>(arr: T[]): T[] =>
    arr.sort((a, b) => a.id.localeCompare(b.id));

  return {
    skus: sortById([...skuMap.values()]),
    stock_levels: [...stockMap.values()].sort((a, b) =>
      `${a.sku_id}:${a.branch_id}:${a.warehouse_id}`.localeCompare(
        `${b.sku_id}:${b.branch_id}:${b.warehouse_id}`
      )
    ),
    sales: sortById([...saleMap.values()]),
    sale_lines: sortById([...saleLineMap.values()]),
    restocks: sortById([...restockMap.values()]),
    restock_lines: sortById([...restockLineMap.values()]),
    b2b_orders: [...b2bOrderMap.values()].sort((a, b) =>
      `${a.id}:${a.direction}`.localeCompare(`${b.id}:${b.direction}`)
    ),
    b2b_order_lines: sortById([...b2bLineMap.values()]),
  };
}

export function verifyNormalizedSalePosting(opts: {
  journalId: string;
  businessId: string;
  businessType?: string | null;
  entryDate: string;
  receiptId: string;
  receiptNo: string;
  sales: VendorSale[];
}): {
  entry: JournalEntryRecord | null;
  debitMinor: number;
  creditMinor: number;
} {
  const entry = buildJournalForPosSalesBatch(opts);
  if (!entry) {
    return { entry: null, debitMinor: 0, creditMinor: 0 };
  }
  const debitMinor = kesToMinor(entry.total_debit_kes);
  const creditMinor = kesToMinor(entry.total_credit_kes);
  if (debitMinor !== creditMinor) {
    throw new Error(
      `Journal posting minor-unit imbalance: debit=${debitMinor} credit=${creditMinor}`
    );
  }
  return { entry, debitMinor, creditMinor };
}

export function verifyNormalizedRestockPosting(opts: {
  journalId: string;
  businessId: string;
  entryDate: string;
  restocks: VendorRestockPurchase[];
}): {
  entry: JournalEntryRecord | null;
  debitMinor: number;
  creditMinor: number;
} {
  const entry = buildJournalForRestocksAndExpenses(opts);
  if (!entry) {
    return { entry: null, debitMinor: 0, creditMinor: 0 };
  }
  const debitMinor = kesToMinor(entry.total_debit_kes);
  const creditMinor = kesToMinor(entry.total_credit_kes);
  if (debitMinor !== creditMinor) {
    throw new Error(
      `Restock journal minor-unit imbalance: debit=${debitMinor} credit=${creditMinor}`
    );
  }
  return { entry, debitMinor, creditMinor };
}
