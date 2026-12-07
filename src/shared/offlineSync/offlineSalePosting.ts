import {
  buildSaleLineWithEffectiveTaxRule,
  buildSalePostingFromNormalizedRows,
} from '../businessSync/syncEngine.ts';
import {
  kesToMinor,
  type NormalizedSaleLineRow,
  type NormalizedSaleRow,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { CoaAccount, JournalEntryRecord, SalePaymentMethod } from '../types.ts';

export interface OfflineQueuedSaleLineInput {
  id?: string;
  sku_id: string;
  sku_name: string;
  qty: number;
  unit_price_minor?: number;
  unit_price?: number;
  cost_price_minor?: number;
  cost_price?: number;
  discount_amount_minor?: number;
  discount_amount?: number;
  tax_ty_cd?: string;
  tax_inclusive?: boolean;
}

export interface OfflineQueuedSaleInput {
  sale_id: string;
  sale_uuid: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  receipt_no?: string;
  sale_date: string;
  device_id?: string;
  payment_method: SalePaymentMethod;
  cash_amount_minor?: number;
  mpesa_amount_minor?: number;
  card_amount_minor?: number;
  wallet_amount_minor?: number;
  bank_amount_minor?: number;
  paid?: boolean;
  customer_name?: string;
  customer_phone?: string;
  customer_kra_pin?: string;
  lines: OfflineQueuedSaleLineInput[];
}

export interface OfflineSalePostingResult {
  saleHeader: NormalizedSaleRow;
  saleLines: NormalizedSaleLineRow[];
  entry: JournalEntryRecord | null;
  debitMinor: number;
  creditMinor: number;
}

function toMinor(minorVal: number | undefined, majorVal: number | undefined): number {
  if (typeof minorVal === 'number' && Number.isFinite(minorVal)) {
    return Math.trunc(minorVal);
  }
  if (typeof majorVal === 'number' && Number.isFinite(majorVal)) {
    return kesToMinor(majorVal);
  }
  return 0;
}

export function buildOfflineSaleWithEffectiveTaxAndPosting(opts: {
  sale: OfflineQueuedSaleInput;
  taxRules: TaxRateRuleRow[];
  businessType?: string | null;
  journalId: string;
  createdBy?: string;
  nowIso?: string;
  rev?: number;
  systemRoles?: Partial<Record<string, string>>;
  coa?: readonly CoaAccount[];
}): OfflineSalePostingResult {
  const nowIso = opts.nowIso || new Date().toISOString();
  const rev = Math.max(1, Math.trunc(opts.rev ?? 1));
  const branchId = (opts.sale.branch_id || 'main').trim() || 'main';
  const legalEntityId =
    typeof opts.sale.legal_entity_id === 'string' && opts.sale.legal_entity_id.trim()
      ? opts.sale.legal_entity_id.trim()
      : null;

  let totalMinor = 0;
  let taxableMinor = 0;
  let taxMinor = 0;
  let discountTotalMinor = 0;
  let profitMinor = 0;

  const saleLines: NormalizedSaleLineRow[] = opts.sale.lines.map((ln, idx) => {
    const qty = Number(ln.qty || 0);
    const unitPriceMinor = toMinor(ln.unit_price_minor, ln.unit_price);
    const costPriceMinor = toMinor(ln.cost_price_minor, ln.cost_price);
    const discountMinor = Math.max(0, toMinor(ln.discount_amount_minor, ln.discount_amount));
    const taxTyCd = (ln.tax_ty_cd || 'B').trim().toUpperCase();

    const taxCalc = buildSaleLineWithEffectiveTaxRule({
      taxRules: opts.taxRules,
      taxTyCd,
      asOfDate: opts.sale.sale_date,
      qty,
      unitPriceMinor,
      taxInclusive: ln.tax_inclusive !== false,
    });

    const netLineTotalMinor = Math.max(0, taxCalc.totalMinor - discountMinor);
    const ratio = taxCalc.totalMinor > 0 ? netLineTotalMinor / taxCalc.totalMinor : 1;
    const netTaxableMinor =
      discountMinor > 0 ? Math.round(taxCalc.taxableMinor * ratio) : taxCalc.taxableMinor;
    const netTaxMinor = netLineTotalMinor - netTaxableMinor;
    const lineCostMinor = Math.round(costPriceMinor * qty);
    const lineProfitMinor = netLineTotalMinor - lineCostMinor;

    totalMinor += netLineTotalMinor;
    taxableMinor += netTaxableMinor;
    taxMinor += netTaxMinor;
    discountTotalMinor += discountMinor;
    profitMinor += lineProfitMinor;

    return {
      business_id: opts.sale.business_id,
      id: (ln.id || `${opts.sale.sale_id}_ln_${idx + 1}`).trim(),
      sale_id: opts.sale.sale_id,
      legal_entity_id: legalEntityId,
      branch_id: branchId,
      sku_id: ln.sku_id,
      sku_name: ln.sku_name,
      image_url: null,
      qty,
      unit_price_minor: unitPriceMinor,
      catalog_unit_price_minor: null,
      discount_amount_minor: discountMinor,
      cost_price_minor: costPriceMinor,
      tax_ty_cd: taxTyCd,
      taxable_amount_minor: netTaxableMinor,
      tax_amount_minor: netTaxMinor,
      total_minor: netLineTotalMinor,
      profit_minor: lineProfitMinor,
      credit_note_of_sale_id: null,
      rev,
      updated_at: nowIso,
      deleted_at: null,
    };
  });

  const method = opts.sale.payment_method;
  const paidFlag = opts.sale.paid ?? method !== 'credit';
  let cashMinor = Math.trunc(opts.sale.cash_amount_minor || 0);
  let mpesaMinor = Math.trunc(opts.sale.mpesa_amount_minor || 0);
  let cardMinor = Math.trunc(opts.sale.card_amount_minor || 0);
  let walletMinor = Math.trunc(opts.sale.wallet_amount_minor || 0);
  let bankMinor = Math.trunc(opts.sale.bank_amount_minor || 0);

  if (
    method !== 'split' &&
    cashMinor + mpesaMinor + cardMinor + walletMinor + bankMinor === 0 &&
    paidFlag
  ) {
    if (method === 'cash') cashMinor = totalMinor;
    else if (method === 'mpesa') mpesaMinor = totalMinor;
    else if (method === 'card') cardMinor = totalMinor;
    else if (method === 'wallet_qr') walletMinor = totalMinor;
    else if (method === 'bank_transfer') bankMinor = totalMinor;
  }

  const saleHeader: NormalizedSaleRow = {
    business_id: opts.sale.business_id,
    id: opts.sale.sale_id,
    legal_entity_id: legalEntityId,
    branch_id: branchId,
    receipt_no: opts.sale.receipt_no || null,
    sale_uuid: opts.sale.sale_uuid,
    channel: 'pos',
    sale_date: opts.sale.sale_date,
    created_at: nowIso,
    shift_id: null,
    rcpt_ty_cd: 'S',
    rfd_rsn_cd: null,
    refund_restocked: null,
    credit_note_of_receipt_id: null,
    payment_method: method,
    capture_mode: 'OFFLINE_MANUAL',
    c2b_trans_id: null,
    payment_provider: null,
    payment_reference: null,
    bank_rail: null,
    bank_account_id: null,
    settlement_status: null,
    cash_amount_minor: cashMinor,
    mpesa_amount_minor: mpesaMinor,
    card_amount_minor: cardMinor,
    wallet_amount_minor: walletMinor,
    bank_amount_minor: bankMinor,
    discount_amount_minor: discountTotalMinor,
    taxable_amount_minor: taxableMinor,
    tax_amount_minor: taxMinor,
    total_minor: totalMinor,
    profit_minor: profitMinor,
    customer_name: opts.sale.customer_name || null,
    customer_phone: opts.sale.customer_phone || null,
    customer_kra_pin: opts.sale.customer_kra_pin || null,
    paid: paidFlag ? 1 : 0,
    credit_due_date: null,
    credit_paid_amount_minor: 0,
    credit_settled_at: null,
    credit_payments_json: null,
    cashier_id: null,
    cashier_name: null,
    note: opts.sale.device_id ? `device:${opts.sale.device_id}` : null,
    etims_json: null,
    rev,
    updated_at: nowIso,
    deleted_at: null,
  };

  const { entry, debitMinor, creditMinor } = buildSalePostingFromNormalizedRows({
    journalId: opts.journalId,
    businessId: opts.sale.business_id,
    legalEntityId: legalEntityId || undefined,
    businessType: opts.businessType,
    saleHeader,
    saleLines,
    createdBy: opts.createdBy,
    systemRoles: opts.systemRoles,
    coa: opts.coa,
  });

  return {
    saleHeader,
    saleLines,
    entry,
    debitMinor,
    creditMinor,
  };
}
