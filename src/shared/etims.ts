import { normalizeBusinessVerticalId, type BusinessVerticalId } from './businessVerticals.ts';
import type {
  BusinessTaxRegime,
  CategoryTaxRule,
  EtimsVendorConfig,
  KraPaymentTypeCode,
  KraRefundReasonCode,
  KraTaxTypeCode,
  SalePaymentMethod,
  ScheduledTaxRule,
  TaxResolutionSource,
  VendorSku,
} from './types.ts';

export interface KraRefundReasonSpec {
  code: KraRefundReasonCode;
  label: string;
  restocksInventory: boolean;
  description: string;
}

export const KRA_REFUND_REASONS: readonly KraRefundReasonSpec[] = [
  { code: '01', label: '01 — Missing Quantity', restocksInventory: true, description: 'Short-shipped or unfulfilled item count' },
  { code: '02', label: '02 — Missing Data', restocksInventory: true, description: 'Incorrect customer PIN or invoice metadata' },
  { code: '03', label: '03 — Damaged Goods', restocksInventory: false, description: 'Broken or spoiled items — do NOT return to sellable stock' },
  { code: '04', label: '04 — Wasted Goods', restocksInventory: false, description: 'Expired or spoiled — do NOT return to sellable stock' },
  { code: '05', label: '05 — Raw Material Shortage', restocksInventory: true, description: 'Cancelled order or unfulfilled production supply' },
  { code: '06', label: '06 — Customer Return / Refund', restocksInventory: true, description: 'Resalable item returned to store inventory' },
] as const;

export function getKraRefundReasonSpec(code?: string | null): KraRefundReasonSpec {
  const found = KRA_REFUND_REASONS.find((r) => r.code === String(code || '').trim());
  return found || KRA_REFUND_REASONS[5];
}

export function normalizeKraRefundReasonCode(raw: unknown): KraRefundReasonCode {
  const c = String(raw || '').trim();
  if (c === '01' || c === '02' || c === '03' || c === '04' || c === '05' || c === '06') {
    return c;
  }
  return '06';
}

export function formatKraHyphenatedCode(raw?: string | null): string {
  const clean = String(raw || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!clean) return '—';
  const groups: string[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    groups.push(clean.slice(i, i + 4));
  }
  return groups.join('-');
}

export function formatKraDateAndTime(rawDateOr14?: string | null, fallbackIso?: string): {
  dateLabel: string;
  timeLabel: string;
} {
  const digits = String(rawDateOr14 || '').replace(/[^0-9]/g, '');
  if (digits.length >= 14) {
    const yyyy = digits.slice(0, 4);
    const mm = digits.slice(4, 6);
    const dd = digits.slice(6, 8);
    const hh = digits.slice(8, 10);
    const mi = digits.slice(10, 12);
    const ss = digits.slice(12, 14);
    return { dateLabel: `${dd}/${mm}/${yyyy}`, timeLabel: `${hh}:${mi}:${ss}` };
  }
  const d = fallbackIso ? new Date(fallbackIso) : new Date();
  const valid = Number.isFinite(d.getTime()) ? d : new Date();
  const dd = String(valid.getDate()).padStart(2, '0');
  const mm = String(valid.getMonth() + 1).padStart(2, '0');
  const yyyy = String(valid.getFullYear());
  const hh = String(valid.getHours()).padStart(2, '0');
  const mi = String(valid.getMinutes()).padStart(2, '0');
  const ss = String(valid.getSeconds()).padStart(2, '0');
  return { dateLabel: `${dd}/${mm}/${yyyy}`, timeLabel: `${hh}:${mi}:${ss}` };
}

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
  'Agrovet & Farm': {
    verticalId: 'Agrovet & Farm',
    itemClsCd: '10161500',
    pkgUnitCd: 'BG',
    qtyUnitCd: 'KG',
    itemTyCd: '2',
    defaultTaxTyCd: 'A',
    label: 'Fertilizers, Certified Seeds, Livestock Feeds & Vet Meds',
  },
  'Pharmacy & Chemists': {
    verticalId: 'Pharmacy & Chemists',
    itemClsCd: '51101500',
    pkgUnitCd: 'PK',
    qtyUnitCd: 'U',
    itemTyCd: '2',
    defaultTaxTyCd: 'A',
    label: 'OTC & Prescription Medicines, Vaccines & Medical Devices',
  },
};

export const STARTER_CATEGORY_TAX_TEMPLATES: Record<string, Record<string, CategoryTaxRule>> = {
  Shopping: {
    Shopping: { category: 'Shopping', tax_ty_cd: 'B', note: 'Standard supermarket packaged goods (16%)' },
    Groceries: { category: 'Groceries', tax_ty_cd: 'C', note: 'Fresh produce & unprocessed maize/milk staples (0%)' },
    'Pharmacy & Chemists': { category: 'Pharmacy & Chemists', tax_ty_cd: 'A', note: 'OTC/medical section (Exempt)' },
    'Agrovet & Farm': { category: 'Agrovet & Farm', tax_ty_cd: 'A', note: 'Fertilizers & farm inputs (Exempt)' },
    Energy: { category: 'Energy', tax_ty_cd: 'E', note: 'Fuel & LPG aisle (8% Special)' },
  },
  'Agrovet & Farm': {
    'Agrovet & Farm': { category: 'Agrovet & Farm', tax_ty_cd: 'A', note: 'Qualifying fertilizers, seeds, feeds & vet meds (Exempt)' },
    'Seeds & Fertilizers': { category: 'Seeds & Fertilizers', tax_ty_cd: 'C', note: 'Agricultural inputs zero-rated under VAT Act' },
    'Livestock Feeds & Veterinary Care': { category: 'Livestock Feeds & Veterinary Care', tax_ty_cd: 'A', note: 'Veterinary medicaments & animal feeds' },
    'Utilities & Tools': { category: 'Utilities & Tools', tax_ty_cd: 'B', note: 'Knapsack sprayers & general hardware tools (16%)' },
  },
  'Pharmacy & Chemists': {
    'Pharmacy & Chemists': { category: 'Pharmacy & Chemists', tax_ty_cd: 'A', note: 'Registered pharmaceutical medicaments (Exempt)' },
    'OTC & Prescription Medicines': { category: 'OTC & Prescription Medicines', tax_ty_cd: 'A', note: 'PPB medicinal preparations (Exempt)' },
    'Medical Devices & First Aid': { category: 'Medical Devices & First Aid', tax_ty_cd: 'A', note: 'Diagnostics, bandages & first-aid kits' },
    Fashion: { category: 'Fashion', tax_ty_cd: 'B', note: 'Cosmetics, fragrances & beauty retail (16%)' },
    Shopping: { category: 'Shopping', tax_ty_cd: 'B', note: 'General toiletries & non-medicinal retail (16%)' },
  },
};

export function buildCategoryTaxTemplateForVertical(
  verticalOrCategory?: string
): Record<string, CategoryTaxRule> {
  const id = normalizeBusinessVerticalId(verticalOrCategory);
  if (STARTER_CATEGORY_TAX_TEMPLATES[id]) {
    return { ...STARTER_CATEGORY_TAX_TEMPLATES[id] };
  }
  const def = getEtimsVerticalDefaults(id);
  return {
    [id]: {
      category: id,
      tax_ty_cd: def.defaultTaxTyCd,
      item_cls_cd: def.itemClsCd,
      note: def.label,
    },
  };
}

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
    category_tax_rules: {},
    scheduled_tax_rules: [],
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

export function getEffectiveTaxDetailsForSku(
  sku: Pick<VendorSku, 'tax_ty_cd' | 'tax_override' | 'category'> | undefined,
  config?: Pick<
    EtimsVendorConfig,
    'tax_regime' | 'default_tax_ty_cd' | 'category_tax_rules' | 'scheduled_tax_rules'
  >,
  refDateIso?: string
): {
  taxTyCd: KraTaxTypeCode;
  source: TaxResolutionSource;
  ruleLabel: string;
} {
  const regime = config?.tax_regime || 'vat_registered';
  const businessDefaultTax = config?.default_tax_ty_cd || 'B';
  if (regime !== 'vat_registered') {
    return {
      taxTyCd: 'D',
      source: 'non_vat_regime',
      ruleLabel: regime === 'turnover_tax' ? 'Turnover Tax (3% — Non-VAT Band D)' : 'Non-VAT Registered (Band D)',
    };
  }

  // Layer 3: Explicit SKU Override (tax_override === true or legacy explicit sku.tax_ty_cd)
  if (sku?.tax_override === true && sku?.tax_ty_cd) {
    const code = normalizeKraTaxType(sku.tax_ty_cd, businessDefaultTax);
    return {
      taxTyCd: code,
      source: 'sku_override',
      ruleLabel: `SKU Override (Band ${code})`,
    };
  }

  const skuCat = String(sku?.category || '').trim();
  const skuCatLower = skuCat.toLowerCase();
  const todayIso = (refDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);

  // Layer 1b/2b: Scheduled Finance Act / Tax Window Effective-Date Rules (category-scoped first, then store-wide)
  const scheduled = (config?.scheduled_tax_rules || [])
    .filter((r) => r && r.active !== false && String(r.effective_from || '').slice(0, 10) <= todayIso)
    .sort((a, b) => String(b.effective_from || '').localeCompare(String(a.effective_from || '')));
  if (skuCatLower) {
    const catScheduled = scheduled.find(
      (r) => String(r.category || '').trim().toLowerCase() === skuCatLower
    );
    if (catScheduled) {
      const code = normalizeKraTaxType(catScheduled.tax_ty_cd, businessDefaultTax);
      return {
        taxTyCd: code,
        source: 'scheduled_rule',
        ruleLabel: `${catScheduled.name || 'Scheduled Tax Rule'} (${catScheduled.effective_from})`,
      };
    }
  }
  const globalScheduled = scheduled.find((r) => !String(r.category || '').trim());
  if (globalScheduled && !sku?.tax_ty_cd) {
    const code = normalizeKraTaxType(globalScheduled.tax_ty_cd, businessDefaultTax);
    return {
      taxTyCd: code,
      source: 'scheduled_rule',
      ruleLabel: `${globalScheduled.name || 'Finance Act Rule'} (${globalScheduled.effective_from})`,
    };
  }

  // Layer 2: Category Inheritance Rules (if SKU didn't explicitly set a non-overridden legacy band, OR if tax_override is explicitly false)
  const rules = config?.category_tax_rules || {};
  if (skuCat && (sku?.tax_override === false || !sku?.tax_ty_cd)) {
    const exactRule =
      rules[skuCat] ||
      Object.values(rules).find((r) => String(r.category || '').trim().toLowerCase() === skuCatLower);
    if (exactRule) {
      const code = normalizeKraTaxType(exactRule.tax_ty_cd, businessDefaultTax);
      return {
        taxTyCd: code,
        source: 'category_rule',
        ruleLabel: `Inherited from ${exactRule.category} (Band ${code})`,
      };
    }
  }

  // Legacy direct tax_ty_cd on SKU when no tax_override flag was explicitly false
  if (sku?.tax_ty_cd && sku?.tax_override !== false) {
    const code = normalizeKraTaxType(sku.tax_ty_cd, businessDefaultTax);
    return {
      taxTyCd: code,
      source: 'sku_override',
      ruleLabel: `Item Band ${code}`,
    };
  }

  // Vertical Default for known department
  if (skuCat) {
    const vertDef = getEtimsVerticalDefaults(skuCat);
    return {
      taxTyCd: vertDef.defaultTaxTyCd,
      source: 'vertical_default',
      ruleLabel: `Default for ${vertDef.verticalId} (Band ${vertDef.defaultTaxTyCd})`,
    };
  }

  // Layer 1: Store Fallback
  const fallback = normalizeKraTaxType(businessDefaultTax, 'B');
  return {
    taxTyCd: fallback,
    source: 'store_default',
    ruleLabel: `Store Default (Band ${fallback})`,
  };
}

export function effectiveTaxTypeForSku(
  sku: Pick<VendorSku, 'tax_ty_cd' | 'tax_override' | 'category'> | undefined,
  regime: BusinessTaxRegime = 'vat_registered',
  businessDefaultTax: KraTaxTypeCode = 'B',
  config?: Partial<EtimsVendorConfig>,
  refDateIso?: string
): KraTaxTypeCode {
  return getEffectiveTaxDetailsForSku(
    sku,
    {
      tax_regime: regime,
      default_tax_ty_cd: businessDefaultTax,
      category_tax_rules: config?.category_tax_rules,
      scheduled_tax_rules: config?.scheduled_tax_rules,
    },
    refDateIso
  ).taxTyCd;
}

export interface ParsedCsvTaxRow {
  rowNumber: number;
  sku_code: string;
  barcode?: string;
  name: string;
  brand?: string;
  specs?: string;
  category: string;
  unit: string;
  cost_price: number;
  sell_price: number;
  units_remaining: number;
  reorder_level: number;
  tax_ty_cd?: KraTaxTypeCode;
  tax_override?: boolean;
}

export interface ParsedCsvInventoryResult {
  rows: ParsedCsvTaxRow[];
  errors: Array<{ rowNumber: number; message: string }>;
}

export function parseInventoryCsvWithTax(
  rawText: string,
  opts?: { defaultCategory?: string; defaultUnit?: string }
): ParsedCsvInventoryResult {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return { rows: [], errors: [] };
  }
  const parseCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };
  const firstCells = parseCsvLine(lines[0]).map((c) => c.toLowerCase());
  const hasHeader = firstCells.some(
    (c) => c.includes('product') || c.includes('name') || c.includes('sku')
  );
  const dataLines = hasHeader ? lines.slice(1) : lines;
  const findCol = (needle: string[], fallbackIdx: number) => {
    if (!hasHeader) return fallbackIdx;
    const idx = firstCells.findIndex((c) => needle.some((n) => c.includes(n)));
    return idx >= 0 ? idx : -1;
  };
  const iCode = findCol(['sku', 'code'], 0);
  const iBarcode = findCol(['barcode'], -1);
  const iName = findCol(['product', 'name', 'item'], 1);
  const iBrand = findCol(['brand'], -1);
  const iSpecs = findCol(['spec', 'detail', 'size', 'note'], -1);
  const iCat = findCol(['category', 'dept'], 2);
  const iUnit = findCol(['unit'], 3);
  const iCost = findCol(['cost'], 4);
  const iSell = findCol(['sell', 'price'], 5);
  const iStock = findCol(['stock', 'qty', 'available'], 6);
  const iReorder = findCol(['reorder', 'alert'], 7);
  const iTaxBand = findCol(['tax_ty', 'tax band', 'tax tier', 'vat band', 'tax'], -1);

  const rows: ParsedCsvTaxRow[] = [];
  const errors: Array<{ rowNumber: number; message: string }> = [];

  dataLines.forEach((line, idx) => {
    const rowNumber = hasHeader ? idx + 2 : idx + 1;
    const cols = parseCsvLine(line);
    const name = (iName >= 0 ? cols[iName] : cols[1] || cols[0] || '').trim();
    if (!name) {
      errors.push({ rowNumber, message: 'Missing product name' });
      return;
    }
    const rawTaxCell = iTaxBand >= 0 ? (cols[iTaxBand] || '').trim().toUpperCase() : '';
    let parsedTax: KraTaxTypeCode | undefined;
    let taxOverride = false;
    if (rawTaxCell && rawTaxCell !== 'INHERIT' && rawTaxCell !== 'AUTO') {
      const firstChar = rawTaxCell.charAt(0);
      if (['A', 'B', 'C', 'D', 'E'].includes(firstChar)) {
        parsedTax = firstChar as KraTaxTypeCode;
        taxOverride = true;
      } else if (rawTaxCell.includes('16')) {
        parsedTax = 'B';
        taxOverride = true;
      } else if (rawTaxCell.includes('EXEMPT')) {
        parsedTax = 'A';
        taxOverride = true;
      } else if (rawTaxCell.includes('ZERO') || rawTaxCell === '0' || rawTaxCell === '0%') {
        parsedTax = 'C';
        taxOverride = true;
      } else if (rawTaxCell.includes('8')) {
        parsedTax = 'E';
        taxOverride = true;
      } else {
        errors.push({ rowNumber, message: `Invalid tax band "${rawTaxCell}" (expected A, B, C, D, E or AUTO)` });
      }
    }

    const rawCode = iCode >= 0 ? (cols[iCode] || '').trim() : '';
    rows.push({
      rowNumber,
      sku_code:
        rawCode ||
        name
          .replace(/[^A-Za-z0-9]+/g, '-')
          .toUpperCase()
          .slice(0, 16),
      barcode: (iBarcode >= 0 ? cols[iBarcode] : '') || undefined,
      name,
      brand: (iBrand >= 0 ? cols[iBrand] : '') || undefined,
      specs: (iSpecs >= 0 ? cols[iSpecs] : '') || undefined,
      category: (iCat >= 0 ? cols[iCat] : '') || opts?.defaultCategory || 'Shopping',
      unit: (iUnit >= 0 ? cols[iUnit] : '') || opts?.defaultUnit || 'unit(s)',
      cost_price: Math.max(0, Number((iCost >= 0 ? cols[iCost] : cols[4]) || 0) || 0),
      sell_price: Math.max(0, Number((iSell >= 0 ? cols[iSell] : cols[5]) || 0) || 0),
      units_remaining: Math.max(0, Number((iStock >= 0 ? cols[iStock] : cols[6]) || 0) || 0),
      reorder_level: Math.max(
        0,
        Math.round(Number((iReorder >= 0 ? cols[iReorder] : cols[7]) || 5) || 5)
      ),
      ...(parsedTax ? { tax_ty_cd: parsedTax } : {}),
      tax_override: taxOverride,
    });
  });

  return { rows, errors };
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
  rfdRsnCd?: KraRefundReasonCode;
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
    salesSttsCd: opts.rcptTyCd === 'R' ? '05' : '02',
    cfmDt: now14,
    salesDt,
    stockRlsDt: now14,
    cnclReqDt: null,
    cnclDt: null,
    rfdDt: opts.rcptTyCd === 'R' ? now14 : null,
    rfdRsnCd: opts.rcptTyCd === 'R' ? normalizeKraRefundReasonCode(opts.rfdRsnCd) : null,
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
