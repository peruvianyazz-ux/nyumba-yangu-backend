import { normalizeBusinessVerticalId, type BusinessVerticalId } from './businessVerticals.ts';
import type {
  BusinessTaxRegime,
  EtimsVendorConfig,
  KraPaymentTypeCode,
  KraTaxTypeCode,
  SalePaymentMethod,
  VendorSku,
} from './types.ts';

export interface EtimsVerticalDefaults {
  verticalId: BusinessVerticalId;
  itemClsCd: string;
  pkgUnitCd: string;
  qtyUnitCd: string;
  itemTyCd: '1' | '2' | '3'; // 1=Raw Material, 2=Finished Product, 3=Service
  defaultTaxTyCd: KraTaxTypeCode;
  label: string;
}

export const ETIMS_TAX_TYPE_LABELS: Record<KraTaxTypeCode, { code: KraTaxTypeCode; ratePct: number; label: string; shortLabel: string }> = {
  A: { code: 'A', ratePct: 0, label: 'A — Exempt (0%)', shortLabel: 'Exempt (0%)' },
  B: { code: 'B', ratePct: 16, label: 'B — Standard VAT (16%)', shortLabel: 'VAT 16%' },
  C: { code: 'C', ratePct: 0, label: 'C — Zero-Rated (0%)', shortLabel: 'Zero-Rated (0%)' },
  D: { code: 'D', ratePct: 0, label: 'D — Non-VAT (0%)', shortLabel: 'Non-VAT (0%)' },
  E: { code: 'E', ratePct: 8, label: 'E — Special / Fuel Rate (8%)', shortLabel: 'Special 8%' },
};

export const ETIMS_PAYMENT_LABELS: Record<SalePaymentMethod, { method: SalePaymentMethod; label: string; kraCode: KraPaymentTypeCode; kraLabel: string }> = {
  cash: { method: 'cash', label: 'Cash', kraCode: '01', kraLabel: '01 · Cash' },
  mpesa: { method: 'mpesa', label: 'M-Pesa', kraCode: '05', kraLabel: '05 · Mobile Money' },
  card: { method: 'card', label: 'Bank Card', kraCode: '04', kraLabel: '04 · Debit/Credit Card' },
  wallet_qr: { method: 'wallet_qr', label: 'Wallet / QR', kraCode: '05', kraLabel: '05 · Mobile Money / QR' },
  bank_transfer: { method: 'bank_transfer', label: 'Bank Transfer', kraCode: '06', kraLabel: '06 · Bank Transfer / EFT' },
  split: { method: 'split', label: 'Split', kraCode: '06', kraLabel: '06 · Mixed Tender' },
  credit: { method: 'credit', label: 'Credit', kraCode: '02', kraLabel: '02 · Credit' },
};

export const ETIMS_VERTICAL_DEFAULTS: Record<BusinessVerticalId, EtimsVerticalDefaults> = {
  Shopping: {
    verticalId: 'Shopping',
    itemClsCd: '50192100',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Retail & Supermarket Goods',
  },
  Services: {
    verticalId: 'Services',
    itemClsCd: '85121600',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '3',
    defaultTaxTyCd: 'B',
    label: 'Personal & Professional Services',
  },
  'Travelling & Transport': {
    verticalId: 'Travelling & Transport',
    itemClsCd: '78111800',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '3',
    defaultTaxTyCd: 'A',
    label: 'Passenger Transport & Fares',
  },
  Food: {
    verticalId: 'Food',
    itemClsCd: '90101500',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Restaurant Meals & Takeaway',
  },
  Groceries: {
    verticalId: 'Groceries',
    itemClsCd: '50400000',
    pkgUnitCd: 'BG',
    qtyUnitCd: 'KG',
    itemTyCd: '2',
    defaultTaxTyCd: 'C',
    label: 'Fresh Farm Produce & Unprocessed Cereals',
  },
  'Building & Construction': {
    verticalId: 'Building & Construction',
    itemClsCd: '30111600',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Cement, Timber, Steel & Hardware',
  },
  Electronics: {
    verticalId: 'Electronics',
    itemClsCd: '43211500',
    pkgUnitCd: 'CT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Phones, Laptops & Consumer Tech',
  },
  'Clothes & Shoes': {
    verticalId: 'Clothes & Shoes',
    itemClsCd: '53100000',
    pkgUnitCd: 'PR',
    qtyUnitCd: 'PR',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Footwear & Apparel',
  },
  Fashion: {
    verticalId: 'Fashion',
    itemClsCd: '53131600',
    pkgUnitCd: 'CT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Fragrances, Bags & Jewellery',
  },
  Furniture: {
    verticalId: 'Furniture',
    itemClsCd: '56101500',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Home & Office Furniture',
  },
  'Home Accessories': {
    verticalId: 'Home Accessories',
    itemClsCd: '52121500',
    pkgUnitCd: 'CT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Bedding, Curtains & Decor',
  },
  Kitchen: {
    verticalId: 'Kitchen',
    itemClsCd: '52151600',
    pkgUnitCd: 'CT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Cookware, Cutlery & Crockery',
  },
  School: {
    verticalId: 'School',
    itemClsCd: '55101500',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'A',
    label: 'Textbooks & School Supplies',
  },
  'Events & Planners': {
    verticalId: 'Events & Planners',
    itemClsCd: '80141600',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '3',
    defaultTaxTyCd: 'B',
    label: 'Event Hire, Tickets & Catering',
  },
  'Utilities & Tools': {
    verticalId: 'Utilities & Tools',
    itemClsCd: '27112700',
    pkgUnitCd: 'CT',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Power Tools, PPE & LPG Utilities',
  },
  'Real Estate': {
    verticalId: 'Real Estate',
    itemClsCd: '80131500',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '3',
    defaultTaxTyCd: 'A',
    label: 'Rentals, Lettings & Property Management',
  },
  ISPs: {
    verticalId: 'ISPs',
    itemClsCd: '81112100',
    pkgUnitCd: 'NT',
    qtyUnitCd: 'U',
    itemTyCd: '3',
    defaultTaxTyCd: 'B',
    label: 'Home Fiber, WISP & Hotspot Internet',
  },
  Energy: {
    verticalId: 'Energy',
    itemClsCd: '15101500',
    pkgUnitCd: 'CN',
    qtyUnitCd: 'L',
    itemTyCd: '2',
    defaultTaxTyCd: 'E',
    label: 'Petroleum Fuels, LPG Gas & Solar Systems',
  },
  'Wholesalers & Distributors': {
    verticalId: 'Wholesalers & Distributors',
    itemClsCd: '50192100',
    pkgUnitCd: 'CT',
    qtyUnitCd: 'CT',
    itemTyCd: '2',
    defaultTaxTyCd: 'B',
    label: 'Wholesale Cartons, Bales, Sacks & Pallets',
  },
};

export function defaultEtimsConfig(overrides?: Partial<EtimsVendorConfig>): EtimsVendorConfig {
  return {
    mode: 'disabled',
    tax_regime: 'vat_registered',
    tin: '',
    bhf_id: '00',
    dvc_srl_no: '',
    env: 'sandbox',
    has_cmc_key: false,
    vscu_endpoint_url: 'http://127.0.0.1:8088',
    default_tax_ty_cd: 'B',
    prices_tax_inclusive: true,
    catering_or_levy_pct: 0,
    auto_fiscalize_pos: true,
    last_invc_no: 0,
    last_synced_at: null,
    ...overrides,
  };
}

export function getEtimsVerticalDefaults(verticalOrCategory?: string): EtimsVerticalDefaults {
  const id = normalizeBusinessVerticalId(verticalOrCategory);
  return ETIMS_VERTICAL_DEFAULTS[id] || ETIMS_VERTICAL_DEFAULTS.Shopping;
}

export function isValidKraPin(pin: string): boolean {
  return /^[AP]\d{9}[A-Z]$/i.test(String(pin || '').trim());
}

export function normalizeKraTaxType(raw: unknown, fallback: KraTaxTypeCode = 'B'): KraTaxTypeCode {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'A' || upper === 'B' || upper === 'C' || upper === 'D' || upper === 'E') {
    return upper;
  }
  return fallback;
}

export function effectiveTaxTypeForSku(
  sku: Pick<VendorSku, 'tax_ty_cd' | 'category'> | undefined,
  regime: BusinessTaxRegime = 'vat_registered',
  businessDefaultTax: KraTaxTypeCode = 'B'
): KraTaxTypeCode {
  if (regime !== 'vat_registered') {
    return 'D';
  }
  if (sku?.tax_ty_cd) {
    return normalizeKraTaxType(sku.tax_ty_cd, businessDefaultTax);
  }
  if (sku?.category) {
    return getEtimsVerticalDefaults(sku.category).defaultTaxTyCd;
  }
  return businessDefaultTax;
}

export function mapPaymentMethodToKraCode(method?: SalePaymentMethod | string): KraPaymentTypeCode {
  switch (method) {
    case 'credit':
      return '02';
    case 'card':
      return '04';
    case 'mpesa':
    case 'wallet_qr':
      return '05';
    case 'bank_transfer':
    case 'split':
      return '06';
    case 'cash':
    default:
      return '01';
  }
}

export function resolveSplitPrimaryKraCode(tenders: {
  cash?: number;
  mpesa?: number;
  card?: number;
  wallet?: number;
  bank?: number;
}): KraPaymentTypeCode {
  const rawBuckets: Array<{ code: KraPaymentTypeCode; amt: number }> = [
    { code: '01', amt: Math.max(0, Number(tenders.cash || 0)) },
    { code: '05', amt: Math.max(0, Number(tenders.mpesa || 0)) + Math.max(0, Number(tenders.wallet || 0)) },
    { code: '04', amt: Math.max(0, Number(tenders.card || 0)) },
    { code: '06', amt: Math.max(0, Number(tenders.bank || 0)) },
  ];
  const buckets = rawBuckets.filter((b) => b.amt > 0.009);
  if (buckets.length === 1) return buckets[0].code;
  if (buckets.length > 1) return '06';
  return '06';
}

export function mapUnitToKraQtyUnitCd(unit?: string): string {
  const clean = String(unit || '').trim().toLowerCase();
  if (clean === 'kg' || clean === 'kgs') return 'KG';
  if (clean === 'l' || clean === 'ltr' || clean === 'litre' || clean === 'litres') return 'LTR';
  if (clean === 'ml') return 'MLT';
  if (clean === 'pair' || clean === 'pr') return 'PR';
  if (clean === 'dozen') return 'DZN';
  if (clean === 'set') return 'SET';
  if (clean === 'metre' || clean === 'm') return 'MTR';
  return 'U';
}

export function mapUnitToKraPkgUnitCd(unit?: string): string {
  const clean = String(unit || '').trim().toLowerCase();
  if (clean === 'box' || clean === 'carton') return 'CT';
  if (clean === 'bag' || clean === 'sack' || clean === 'bale') return 'BG';
  if (clean === 'crate' || clean === 'tray') return 'CR';
  if (clean === 'pack') return 'PK';
  if (clean === 'pair') return 'PR';
  return 'NT';
}

export function roundHalfUp2(val: number): number {
  if (!Number.isFinite(val)) return 0;
  const sign = val < 0 ? -1 : 1;
  return (sign * Math.round((Math.abs(val) + 1e-9) * 100)) / 100;
}

export function kraTaxRateForCode(taxTyCd: KraTaxTypeCode): number {
  if (taxTyCd === 'B') return 0.16;
  if (taxTyCd === 'E') return 0.08;
  return 0;
}

export interface EtimsLineTaxCalculation {
  qty: number;
  unitPrice: number;
  taxTyCd: KraTaxTypeCode;
  taxRatePct: number;
  splyAmt: number;
  dcAmt: number;
  taxblAmt: number;
  taxAmt: number;
  totAmt: number;
}

/**
 * Computes KRA-compliant 2-decimal half-up taxable base and tax amount.
 * Guarantees taxblAmt + taxAmt === totAmt when taxInclusive=true.
 */
export function calculateEtimsLineTax(input: {
  qty: number;
  unitPrice: number;
  taxTyCd: KraTaxTypeCode;
  discountAmount?: number;
  taxInclusive?: boolean;
}): EtimsLineTaxCalculation {
  const qty = Math.max(0, Number(input.qty || 0));
  const unitPrice = Math.max(0, Number(input.unitPrice || 0));
  const taxTyCd = normalizeKraTaxType(input.taxTyCd, 'B');
  const rate = kraTaxRateForCode(taxTyCd);
  const ratePct = Math.round(rate * 100);
  const grossLine = roundHalfUp2(qty * unitPrice);
  const dcAmt = Math.min(grossLine, Math.max(0, roundHalfUp2(Number(input.discountAmount || 0))));
  const netAfterDiscount = roundHalfUp2(grossLine - dcAmt);
  const taxInclusive = input.taxInclusive !== false;

  if (rate <= 0) {
    return {
      qty,
      unitPrice,
      taxTyCd,
      taxRatePct: 0,
      splyAmt: grossLine,
      dcAmt,
      taxblAmt: netAfterDiscount,
      taxAmt: 0,
      totAmt: netAfterDiscount,
    };
  }

  if (taxInclusive) {
    const taxblAmt = roundHalfUp2(netAfterDiscount / (1 + rate));
    const taxAmt = roundHalfUp2(netAfterDiscount - taxblAmt);
    return {
      qty,
      unitPrice,
      taxTyCd,
      taxRatePct: ratePct,
      splyAmt: grossLine,
      dcAmt,
      taxblAmt,
      taxAmt,
      totAmt: netAfterDiscount,
    };
  }

  const taxblAmt = netAfterDiscount;
  const taxAmt = roundHalfUp2(taxblAmt * rate);
  const totAmt = roundHalfUp2(taxblAmt + taxAmt);
  return {
    qty,
    unitPrice,
    taxTyCd,
    taxRatePct: ratePct,
    splyAmt: grossLine,
    dcAmt,
    taxblAmt,
    taxAmt,
    totAmt,
  };
}

export interface EtimsReceiptTotalsSummary {
  taxblAmtA: number;
  taxblAmtB: number;
  taxblAmtC: number;
  taxblAmtD: number;
  taxblAmtE: number;
  taxAmtA: number;
  taxAmtB: number;
  taxAmtC: number;
  taxAmtD: number;
  taxAmtE: number;
  totTaxblAmt: number;
  totTaxAmt: number;
  totAmt: number;
}

export function calculateEtimsReceiptTotals(lines: EtimsLineTaxCalculation[]): EtimsReceiptTotalsSummary {
  let taxblAmtA = 0;
  let taxblAmtB = 0;
  let taxblAmtC = 0;
  let taxblAmtD = 0;
  let taxblAmtE = 0;
  let taxAmtA = 0;
  let taxAmtB = 0;
  let taxAmtC = 0;
  let taxAmtD = 0;
  let taxAmtE = 0;
  let totAmt = 0;

  for (const l of lines) {
    if (l.taxTyCd === 'A') {
      taxblAmtA += l.taxblAmt;
      taxAmtA += l.taxAmt;
    } else if (l.taxTyCd === 'B') {
      taxblAmtB += l.taxblAmt;
      taxAmtB += l.taxAmt;
    } else if (l.taxTyCd === 'C') {
      taxblAmtC += l.taxblAmt;
      taxAmtC += l.taxAmt;
    } else if (l.taxTyCd === 'E') {
      taxblAmtE += l.taxblAmt;
      taxAmtE += l.taxAmt;
    } else {
      taxblAmtD += l.taxblAmt;
      taxAmtD += l.taxAmt;
    }
    totAmt += l.totAmt;
  }

  taxblAmtA = roundHalfUp2(taxblAmtA);
  taxblAmtB = roundHalfUp2(taxblAmtB);
  taxblAmtC = roundHalfUp2(taxblAmtC);
  taxblAmtD = roundHalfUp2(taxblAmtD);
  taxblAmtE = roundHalfUp2(taxblAmtE);
  taxAmtA = roundHalfUp2(taxAmtA);
  taxAmtB = roundHalfUp2(taxAmtB);
  taxAmtC = roundHalfUp2(taxAmtC);
  taxAmtD = roundHalfUp2(taxAmtD);
  taxAmtE = roundHalfUp2(taxAmtE);
  const totTaxblAmt = roundHalfUp2(taxblAmtA + taxblAmtB + taxblAmtC + taxblAmtD + taxblAmtE);
  const totTaxAmt = roundHalfUp2(taxAmtA + taxAmtB + taxAmtC + taxAmtD + taxAmtE);

  return {
    taxblAmtA,
    taxblAmtB,
    taxblAmtC,
    taxblAmtD,
    taxblAmtE,
    taxAmtA,
    taxAmtB,
    taxAmtC,
    taxAmtD,
    taxAmtE,
    totTaxblAmt,
    totTaxAmt,
    totAmt: roundHalfUp2(totAmt),
  };
}

export function buildKraItemCode(sku: Pick<VendorSku, 'kra_item_cd' | 'sku_code' | 'unit' | 'category'>, seq = 1): string {
  if (sku.kra_item_cd && sku.kra_item_cd.trim()) {
    return sku.kra_item_cd.trim().toUpperCase().slice(0, 20);
  }
  const pkg = sku.unit ? mapUnitToKraPkgUnitCd(sku.unit) : getEtimsVerticalDefaults(sku.category).pkgUnitCd;
  const suffix = String(sku.sku_code || seq)
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 10)
    .padStart(6, '0');
  return `KE1${pkg}${suffix}`.slice(0, 20);
}

export function formatKraDateYyyymmdd(dateIso?: string): string {
  const clean = String(dateIso || '').replace(/[^0-9]/g, '');
  if (clean.length >= 8) return clean.slice(0, 8);
  const d = new Date();
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function formatKraDateTime14(date = new Date()): string {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(
    date.getUTCDate()
  ).padStart(2, '0')}${String(date.getUTCHours()).padStart(2, '0')}${String(
    date.getUTCMinutes()
  ).padStart(2, '0')}${String(date.getUTCSeconds()).padStart(2, '0')}`;
}

export function buildKraQrVerificationUrl(
  tin: string,
  bhfId: string,
  rcptSign: string,
  env: 'sandbox' | 'production' = 'sandbox'
): string {
  const cleanTin = String(tin || '').trim().toUpperCase();
  const cleanBhf = String(bhfId || '00').trim().padStart(2, '0');
  const cleanSign = String(rcptSign || '').trim();
  const host = env === 'production' ? 'etims.kra.go.ke' : 'etims-sbx.kra.go.ke';
  return `https://${host}/common/link/etims/receipt/indexEtimsReceiptData?Data=${encodeURIComponent(
    `${cleanTin}${cleanBhf}${cleanSign}`
  )}`;
}

export function buildSaveTrnsSalesOsdcPayload(opts: {
  tin: string;
  bhfId: string;
  invcNo: number;
  orgInvcNo?: number;
  rcptTyCd: 'S' | 'R';
  paymentMethod: SalePaymentMethod;
  salesDateIso: string;
  customerName?: string;
  customerKraPin?: string;
  cashierName?: string;
  taxInclusive?: boolean;
  lines: Array<{
    sku: Pick<VendorSku, 'sku_code' | 'name' | 'barcode' | 'category' | 'unit' | 'tax_ty_cd' | 'item_cls_cd' | 'kra_item_cd' | 'pkg_unit_cd' | 'qty_unit_cd'>;
    qty: number;
    unitPrice: number;
    taxTyCd: KraTaxTypeCode;
  }>;
}): { payload: Record<string, unknown>; totals: EtimsReceiptTotalsSummary } {
  const calculatedLines = opts.lines.map((l, idx) => {
    const calc = calculateEtimsLineTax({
      qty: l.qty,
      unitPrice: l.unitPrice,
      taxTyCd: l.taxTyCd,
      taxInclusive: opts.taxInclusive,
    });
    const vertDefaults = getEtimsVerticalDefaults(l.sku.category);
    return {
      itemSeq: idx + 1,
      itemCd: buildKraItemCode(l.sku, idx + 1),
      itemClsCd: (l.sku.item_cls_cd || vertDefaults.itemClsCd).slice(0, 10),
      itemNm: l.sku.name.slice(0, 200),
      bcd: l.sku.barcode ? l.sku.barcode.slice(0, 20) : null,
      pkgUnitCd: l.sku.pkg_unit_cd || mapUnitToKraPkgUnitCd(l.sku.unit) || vertDefaults.pkgUnitCd,
      pkg: 1,
      qtyUnitCd: l.sku.qty_unit_cd || mapUnitToKraQtyUnitCd(l.sku.unit) || vertDefaults.qtyUnitCd,
      qty: calc.qty,
      prc: roundHalfUp2(l.unitPrice),
      splyAmt: calc.splyAmt,
      dcRt: 0,
      dcAmt: calc.dcAmt,
      isrccCd: null,
      isrccNm: null,
      isrcRt: null,
      isrcAmt: null,
      taxTyCd: calc.taxTyCd,
      taxblAmt: calc.taxblAmt,
      taxAmt: calc.taxAmt,
      totAmt: calc.totAmt,
      _calc: calc,
    };
  });

  const totals = calculateEtimsReceiptTotals(calculatedLines.map((l) => l._calc));
  const now14 = formatKraDateTime14();
  const salesDt = formatKraDateYyyymmdd(opts.salesDateIso);
  const pmtTyCd = mapPaymentMethodToKraCode(opts.paymentMethod);
  const cashier = (opts.cashierName || 'Counter').slice(0, 60);

  const payload: Record<string, unknown> = {
    tin: String(opts.tin || '').trim().toUpperCase(),
    bhfId: String(opts.bhfId || '00').trim().padStart(2, '0'),
    invcNo: opts.invcNo,
    orgInvcNo: opts.rcptTyCd === 'R' ? opts.orgInvcNo || 0 : 0,
    custTin: opts.customerKraPin ? opts.customerKraPin.trim().toUpperCase() : null,
    custNm: opts.customerName ? opts.customerName.trim().slice(0, 60) : null,
    salesTyCd: 'N',
    rcptTyCd: opts.rcptTyCd,
    pmtTyCd,
    salesSttsCd: '02',
    cfmDt: now14,
    salesDt,
    stockRlsDt: now14,
    cnclReqDt: null,
    cnclDt: null,
    rfdDt: opts.rcptTyCd === 'R' ? now14 : null,
    rfdRsnCd: opts.rcptTyCd === 'R' ? '01' : null,
    totItemCnt: calculatedLines.length,
    taxblAmtA: totals.taxblAmtA,
    taxblAmtB: totals.taxblAmtB,
    taxblAmtC: totals.taxblAmtC,
    taxblAmtD: totals.taxblAmtD,
    taxblAmtE: totals.taxblAmtE,
    taxRtA: 0,
    taxRtB: 16,
    taxRtC: 0,
    taxRtD: 0,
    taxRtE: 8,
    taxAmtA: totals.taxAmtA,
    taxAmtB: totals.taxAmtB,
    taxAmtC: totals.taxAmtC,
    taxAmtD: totals.taxAmtD,
    taxAmtE: totals.taxAmtE,
    totTaxblAmt: totals.totTaxblAmt,
    totTaxAmt: totals.totTaxAmt,
    totAmt: totals.totAmt,
    prchrAcptcYn: 'N',
    remark: null,
    regrId: cashier,
    regrNm: cashier,
    modrId: cashier,
    modrNm: cashier,
    receipt: {
      custTin: opts.customerKraPin ? opts.customerKraPin.trim().toUpperCase() : null,
      custMblNo: null,
      rptNo: opts.invcNo,
      rcptPbctDt: now14,
      trdeNm: null,
      adrs: null,
      topMsg: null,
      btmMsg: 'Thank you for shopping with Maze Business',
      prchrAcptcYn: 'N',
    },
    itemList: calculatedLines.map(({ _calc, ...rest }) => rest),
  };

  return { payload, totals };
}

export function buildSaveItemPayload(opts: {
  tin: string;
  bhfId: string;
  sku: VendorSku;
  taxTyCd: KraTaxTypeCode;
  registrantName?: string;
}): Record<string, unknown> {
  const defaults = getEtimsVerticalDefaults(opts.sku.category);
  const reg = (opts.registrantName || 'Owner').slice(0, 60);
  return {
    tin: String(opts.tin || '').trim().toUpperCase(),
    bhfId: String(opts.bhfId || '00').trim().padStart(2, '0'),
    itemCd: buildKraItemCode(opts.sku),
    itemClsCd: (opts.sku.item_cls_cd || defaults.itemClsCd).slice(0, 10),
    itemTyCd: defaults.itemTyCd,
    itemNm: opts.sku.name.slice(0, 200),
    itemStdNm: null,
    orgnNatCd: 'KE',
    pkgUnitCd: opts.sku.pkg_unit_cd || mapUnitToKraPkgUnitCd(opts.sku.unit) || defaults.pkgUnitCd,
    qtyUnitCd: opts.sku.qty_unit_cd || mapUnitToKraQtyUnitCd(opts.sku.unit) || defaults.qtyUnitCd,
    taxTyCd: opts.taxTyCd,
    btchNo: null,
    bcd: opts.sku.barcode ? opts.sku.barcode.slice(0, 20) : null,
    dftPrc: roundHalfUp2(opts.sku.sell_price),
    grpPrcL1: roundHalfUp2(opts.sku.sell_price),
    isrcAplcbYn: 'N',
    useYn: 'Y',
    regrId: reg,
    regrNm: reg,
    modrId: reg,
    modrNm: reg,
  };
}
