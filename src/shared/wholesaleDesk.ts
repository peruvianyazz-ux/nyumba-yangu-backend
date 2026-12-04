import type { KraTaxTypeCode, VendorSale, VendorSku } from './types.ts';

export interface WholesaleTierBreak {
  minCases: number;
  discountPct: number;
  label: string;
}

export const DEFAULT_WHOLESALE_TIERS: readonly WholesaleTierBreak[] = [
  { minCases: 1, discountPct: 0, label: 'Standard Case' },
  { minCases: 10, discountPct: 3, label: '10+ Cases (-3%)' },
  { minCases: 25, discountPct: 5, label: '25+ Cases (-5%)' },
  { minCases: 50, discountPct: 8, label: '50+ Pallet (-8%)' },
] as const;

export interface WholesaleQuoteInput {
  baseCasePrice: number;
  costPerCase: number;
  qtyCases: number;
  unitsPerCaseStr?: string;
  minOrderQtyStr?: string;
  tierBreaksStr?: string;
  customDiscountPct?: number | null;
  taxTyCd?: KraTaxTypeCode;
}

export interface WholesaleQuoteResult {
  qtyCases: number;
  unitsPerCase: number;
  totalRetailUnits: number;
  moq: number;
  moqMet: boolean;
  tiers: WholesaleTierBreak[];
  appliedTierLabel: string;
  discountPct: number;
  baseCasePrice: number;
  discountedCasePrice: number;
  dukaUnitEquivalentPrice: number;
  totalRevenue: number;
  totalCost: number;
  grossProfit: number;
  marginPct: number;
  vatRatePct: number;
  netExVat: number;
  vatAmount: number;
}

export interface WholesaleVanDispatchRecord {
  id: string;
  date: string;
  route: string;
  vehicle_plate: string;
  rep_name: string;
  sku_id: string;
  sku_name: string;
  cases_loaded: number;
  cases_sold: number;
  unit_price: number;
  status: 'loading' | 'en_route' | 'reconciled';
  payment_note?: string;
  billed_in_pos?: boolean;
}

export interface WholesaleVanSummary {
  routeCount: number;
  openRoutesCount: number;
  reconciledRoutesCount: number;
  totalLoadedCases: number;
  totalSoldCases: number;
  totalReturnCases: number;
  loadedStockValue: number;
  soldRevenueValue: number;
}

export interface WholesaleExposureSummary {
  pendingBankClearanceCount: number;
  pendingBankClearanceTotal: number;
  creditOutstandingCount: number;
  creditOutstandingTotal: number;
}

function round2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function parseUnitsPerCase(raw?: string): number {
  const s = String(raw || '').trim();
  if (!s) return 1;
  // Matches formats like "12 x 2kg", "24x500ml", "40 bags", "20 units"
  const mulMatch = s.match(/(\d+(?:\.\d+)?)\s*[x×*]/i);
  if (mulMatch) {
    const val = Math.floor(Number(mulMatch[1]));
    if (Number.isFinite(val) && val >= 1) return val;
  }
  const leadMatch = s.match(/^(\d+(?:\.\d+)?)\b/);
  if (leadMatch) {
    const val = Math.floor(Number(leadMatch[1]));
    if (Number.isFinite(val) && val >= 1) return val;
  }
  return 1;
}

export function parseMinOrderQty(raw?: string): number {
  const s = String(raw || '').trim();
  if (!s) return 1;
  const match = s.match(/(\d+)/);
  if (!match) return 1;
  const val = Math.floor(Number(match[1]));
  return Number.isFinite(val) && val >= 1 ? val : 1;
}

export function parseTierBreaks(raw?: string): WholesaleTierBreak[] {
  const s = String(raw || '').trim();
  if (!s) return [...DEFAULT_WHOLESALE_TIERS];

  const parsed: WholesaleTierBreak[] = [];
  const regex = /(\d+)\s*\+[^0-9%-]{0,24}(-?\d+(?:\.\d+)?)\s*%/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(s)) !== null) {
    const minCases = Math.max(1, Math.floor(Number(match[1])));
    const discountPct = Math.min(60, Math.max(0, Math.abs(Number(match[2]))));
    if (Number.isFinite(minCases) && Number.isFinite(discountPct)) {
      parsed.push({
        minCases,
        discountPct,
        label: `${minCases}+ Cases (-${discountPct}%)`,
      });
    }
  }

  if (parsed.length === 0) {
    return [...DEFAULT_WHOLESALE_TIERS];
  }

  const byThreshold = new Map<number, WholesaleTierBreak>();
  byThreshold.set(1, { minCases: 1, discountPct: 0, label: 'Standard Case' });
  for (const t of parsed) {
    byThreshold.set(t.minCases, t);
  }
  return Array.from(byThreshold.values()).sort((a, b) => a.minCases - b.minCases);
}

export function calculateWholesaleQuote(input: WholesaleQuoteInput): WholesaleQuoteResult {
  const baseCasePrice = Math.max(0, Number(input.baseCasePrice) || 0);
  const costPerCase = Math.max(0, Number(input.costPerCase) || 0);
  const qtyCases = Math.max(1, Math.round((Number(input.qtyCases) || 1) * 100) / 100);
  const unitsPerCase = parseUnitsPerCase(input.unitsPerCaseStr);
  const moq = parseMinOrderQty(input.minOrderQtyStr);
  const moqMet = qtyCases >= moq;
  const tiers = parseTierBreaks(input.tierBreaksStr);

  let matchedTier = tiers[0];
  for (const t of tiers) {
    if (qtyCases >= t.minCases) {
      matchedTier = t;
    }
  }

  const useCustom =
    input.customDiscountPct !== undefined &&
    input.customDiscountPct !== null &&
    Number.isFinite(Number(input.customDiscountPct));
  const discountPct = useCustom
    ? Math.min(60, Math.max(0, Number(input.customDiscountPct)))
    : matchedTier.discountPct;
  const appliedTierLabel = useCustom
    ? discountPct === 0
      ? 'Standard Case (0%)'
      : `Custom Tier (-${discountPct}%)`
    : matchedTier.label;

  const discountedCasePrice = round2(baseCasePrice * (1 - discountPct / 100));
  const totalRevenue = round2(discountedCasePrice * qtyCases);
  const totalCost = round2(costPerCase * qtyCases);
  const grossProfit = round2(totalRevenue - totalCost);
  const marginPct = totalRevenue > 0 ? round2((grossProfit / totalRevenue) * 100) : 0;
  const dukaUnitEquivalentPrice = round2(discountedCasePrice / Math.max(1, unitsPerCase));
  const totalRetailUnits = Math.round(qtyCases * unitsPerCase);

  const taxCode = input.taxTyCd || 'B';
  const vatRatePct = taxCode === 'B' ? 16 : taxCode === 'E' ? 8 : 0;
  const netExVat =
    vatRatePct > 0 ? round2(totalRevenue / (1 + vatRatePct / 100)) : totalRevenue;
  const vatAmount = round2(totalRevenue - netExVat);

  return {
    qtyCases,
    unitsPerCase,
    totalRetailUnits,
    moq,
    moqMet,
    tiers,
    appliedTierLabel,
    discountPct,
    baseCasePrice,
    discountedCasePrice,
    dukaUnitEquivalentPrice,
    totalRevenue,
    totalCost,
    grossProfit,
    marginPct,
    vatRatePct,
    netExVat,
    vatAmount,
  };
}

export function summarizeVanDispatches(
  records: readonly WholesaleVanDispatchRecord[]
): WholesaleVanSummary {
  let openRoutesCount = 0;
  let reconciledRoutesCount = 0;
  let totalLoadedCases = 0;
  let totalSoldCases = 0;
  let totalReturnCases = 0;
  let loadedStockValue = 0;
  let soldRevenueValue = 0;

  for (const r of records) {
    const loaded = Math.max(0, Number(r.cases_loaded) || 0);
    const sold = Math.min(loaded, Math.max(0, Number(r.cases_sold) || 0));
    const returns = Math.max(0, loaded - sold);
    const price = Math.max(0, Number(r.unit_price) || 0);

    if (r.status === 'reconciled') {
      reconciledRoutesCount += 1;
    } else {
      openRoutesCount += 1;
    }
    totalLoadedCases += loaded;
    totalSoldCases += sold;
    totalReturnCases += returns;
    loadedStockValue += loaded * price;
    soldRevenueValue += sold * price;
  }

  return {
    routeCount: records.length,
    openRoutesCount,
    reconciledRoutesCount,
    totalLoadedCases: round2(totalLoadedCases),
    totalSoldCases: round2(totalSoldCases),
    totalReturnCases: round2(totalReturnCases),
    loadedStockValue: round2(loadedStockValue),
    soldRevenueValue: round2(soldRevenueValue),
  };
}

export function summarizeWholesaleExposure(
  sales: readonly VendorSale[]
): WholesaleExposureSummary {
  let pendingBankClearanceCount = 0;
  let pendingBankClearanceTotal = 0;
  let creditOutstandingCount = 0;
  let creditOutstandingTotal = 0;

  for (const s of sales) {
    if (s.rcpt_ty_cd === 'R') continue;
    const total = Math.max(0, Number(s.total) || 0);

    if (
      (s.payment_method === 'bank_transfer' || s.payment_method === 'split') &&
      s.settlement_status === 'pending_clearance'
    ) {
      pendingBankClearanceCount += 1;
      pendingBankClearanceTotal +=
        s.payment_method === 'split' && typeof s.bank_amount === 'number'
          ? Math.max(0, s.bank_amount)
          : total;
    }

    if (s.payment_method === 'credit' && s.paid !== true) {
      const paidSoFar = Math.max(0, Number(s.credit_paid_amount) || 0);
      const balance = Math.max(0, total - paidSoFar);
      if (balance > 0.01) {
        creditOutstandingCount += 1;
        creditOutstandingTotal += balance;
      }
    }
  }

  return {
    pendingBankClearanceCount,
    pendingBankClearanceTotal: round2(pendingBankClearanceTotal),
    creditOutstandingCount,
    creditOutstandingTotal: round2(creditOutstandingTotal),
  };
}

export function suggestDefaultWholesaleSku(skus: readonly VendorSku[]): VendorSku | null {
  if (!skus || skus.length === 0) return null;
  const inStock = skus.find((s) => (s.units_remaining || 0) > 0);
  return inStock || skus[0];
}
