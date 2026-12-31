import {
  calculateEtimsLineTax,
  effectiveTaxTypeForSku,
  mapPaymentMethodToKraCode,
  roundHalfUp2,
} from './etims.ts';
import { CADENCE_DAYS, NO_DEPLETE_CATEGORIES, NO_DEPLETE_NAMES } from './syncCore.ts';
import { estimateDistanceBetweenLocationsKm, type ConsumerLocationPreference } from './kenyaLocations.ts';
import type {
  BasketOptimizeResponse,
  BasketStoreMatchLine,
  BasketStoreOption,
  BasketTripDemandItem,
  BusinessTaxBreakdownSummary,
  BusinessTaxRegime,
  C2bPoolTransaction,
  CashDenominations,
  CategoryPerformanceRow,
  ElaborateZReportSummary,
  EtimsVendorConfig,
  EventBusinessSummary,
  ExtraCatalogItem,
  HouseholdData,
  KraPaymentTypeCode,
  KraTaxTypeCode,
  LocalEvent,
  ManualAuditEntryRow,
  MarketPriceEntry,
  PersonalPlan,
  PosAuditEvent,
  Product,
  Purchase,
  RegisterShift,
  SaleCaptureMode,
  ShiftCashMovement,
  ShiftPaymentSummary,
  ShiftZReportCashierRow,
  ShiftZReportChannelRow,
  SkuIntelligence,
  SponsoredAd,
  StatementResult,
  StatementRow,
  StockDisplayMode,
  StockThresholdLevel,
  SubscriptionFrequency,
  SubscriptionRecord,
  VendorListing,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
  VerifiedCatalogRecord,
} from './types.ts';

export function todayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseIsoDate(text: unknown): Date | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  const [y, m, d] = trimmed.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(y, m - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
  return dt;
}

export function toIsoDate(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function nextDueDate(paidIso: string, frequency: SubscriptionFrequency): string {
  const dt = parseIsoDate(paidIso) || new Date();
  const copy = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  switch (frequency) {
    case 'Weekly':
      copy.setDate(copy.getDate() + 7);
      break;
    case 'Biweekly':
      copy.setDate(copy.getDate() + 14);
      break;
    case 'Monthly':
      copy.setMonth(copy.getMonth() + 1);
      break;
    case 'Quarterly':
      copy.setMonth(copy.getMonth() + 3);
      break;
    case 'Yearly':
      copy.setFullYear(copy.getFullYear() + 1);
      break;
    default:
      copy.setDate(copy.getDate() + (CADENCE_DAYS[frequency] || 30));
      break;
  }
  return toIsoDate(copy);
}

export function formatMoney(value: number): string {
  const num = Number.isFinite(value) ? value : 0;
  if (Math.abs(num - Math.round(num)) < 0.005) {
    return `Ksh ${Math.round(num).toLocaleString('en-US')}`;
  }
  return `Ksh ${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const formatKes = formatMoney;

export function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return String(Number(value.toFixed(4)));
}

export function formatDisplayDate(iso: string | null | undefined): string {
  const dt = parseIsoDate(iso);
  if (!dt) return '—';
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function purchaseAmount(p: Partial<Purchase>): number {
  const qty = Number(p.qty || 0);
  const price = Number(p.unit_price || 0);
  if (!Number.isFinite(qty) || !Number.isFinite(price)) return 0;
  return qty * price;
}

export function tracksDepletion(products: Product[], productName: string): boolean {
  const prod = products.find((p) => p.name === productName);
  const cat = prod?.category || '';
  return !(NO_DEPLETE_CATEGORIES.has(cat) || NO_DEPLETE_NAMES.test(productName || ''));
}

export function lifespanDays(products: Product[], purchase: Purchase): number | null {
  if (!tracksDepletion(products, purchase.product)) return null;
  const b = parseIsoDate(purchase.bought);
  const d = parseIsoDate(purchase.depleted);
  if (!b || !d) return null;
  return Math.round((d.getTime() - b.getTime()) / 86_400_000);
}

export function productStats(data: HouseholdData, productName: string) {
  const ps = data.purchases.filter((p) => p.product === productName);
  const bought = ps.filter((p) => parseIsoDate(p.bought) !== null);
  const lifes = ps
    .map((p) => lifespanDays(data.products, p))
    .filter((v): v is number => v !== null && v >= 0);
  const priced = bought.map((p) => Number(p.unit_price || 0)).filter((v) => v > 0);
  const last =
    bought.length > 0
      ? bought.reduce((best, cur) => (cur.bought > best.bought ? cur : best), bought[0])
      : null;

  return {
    count: bought.length,
    avgLife: lifes.length > 0 ? lifes.reduce((s, v) => s + v, 0) / lifes.length : null,
    avgPrice: priced.length > 0 ? priced.reduce((s, v) => s + v, 0) / priced.length : null,
    lastBought: last ? last.bought : null,
    lastPrice: last && last.unit_price ? last.unit_price : null,
  };
}

export interface RestockSuggestion {
  kind: 'subscription' | 'product';
  dueDate: string;
  product: string;
  brand?: string;
  reason: string;
  overdue: boolean;
  price?: number;
  subscription?: SubscriptionRecord;
}

export function overdueSubscriptions(
  data: HouseholdData,
  today = new Date()
): RestockSuggestion[] {
  const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const cutoff = new Date(todayMid.getTime() + 7 * 86_400_000);
  const latestByName = new Map<string, SubscriptionRecord>();
  for (const sub of data.subscriptions || []) {
    const key = sub.name.trim().toLowerCase();
    const existing = latestByName.get(key);
    if (!existing || sub.paid_date >= existing.paid_date) {
      latestByName.set(key, sub);
    }
  }
  const out: RestockSuggestion[] = [];
  for (const sub of latestByName.values()) {
    const due = parseIsoDate(sub.next_due);
    if (!due) continue;
    if (due.getTime() <= cutoff.getTime()) {
      const isOverdue = due.getTime() < todayMid.getTime();
      out.push({
        kind: 'subscription',
        dueDate: sub.next_due,
        product: sub.name,
        brand: sub.provider || sub.frequency,
        reason: `${sub.frequency} subscription (${formatMoney(sub.price)})`,
        overdue: isOverdue,
        price: sub.price,
        subscription: sub,
      });
    }
  }
  return out.sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    return a.dueDate.localeCompare(b.dueDate) || a.product.localeCompare(b.product);
  });
}

export function restockSuggestions(data: HouseholdData, today = new Date()): RestockSuggestion[] {
  const subs = overdueSubscriptions(data, today);
  const todayMid = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const cutoff = new Date(todayMid.getTime() + 7 * 86_400_000);
  const already = new Set(data.shopping_items.map((i) => i.product));
  const items: RestockSuggestion[] = [];

  for (const prod of data.products) {
    if (already.has(prod.name) || !tracksDepletion(data.products, prod.name)) continue;
    const stats = productStats(data, prod.name);
    if (!stats.count) continue;

    const bought = data.purchases.filter((p) => p.product === prod.name && parseIsoDate(p.bought));
    if (!bought.length) continue;
    const last = bought.reduce((best, cur) => (cur.bought > best.bought ? cur : best), bought[0]);
    const lastBought = parseIsoDate(last.bought)!;
    const lastDepleted = tracksDepletion(data.products, prod.name) ? parseIsoDate(last.depleted) : null;

    let due: Date;
    let reason: string;
    if (lastDepleted) {
      due = lastDepleted;
      reason = 'Marked as depleted';
    } else {
      const life = stats.avgLife ?? CADENCE_DAYS[prod.cadence || ''];
      if (life === undefined || life === null) continue;
      due = new Date(lastBought.getTime() + Math.round(life) * 86_400_000);
      reason = `Expected to run out (lasts ~${Math.round(life)} days)`;
    }

    if (due.getTime() <= cutoff.getTime()) {
      items.push({
        kind: 'product',
        dueDate: toIsoDate(due),
        product: prod.name,
        brand: prod.brand || last.brand || '',
        reason,
        overdue: due.getTime() < todayMid.getTime(),
      });
    }
  }

  items.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.product.localeCompare(b.product));
  // Overdue subscriptions always appear first at the top of suggestions
  const overdueSubs = subs.filter((s) => s.overdue);
  const upcomingSubs = subs.filter((s) => !s.overdue);
  return [...overdueSubs, ...upcomingSubs, ...items];
}

export function dailyActivityForDate(data: HouseholdData, dateIso: string) {
  const purchases = (data.purchases || []).filter((p) => p.bought === dateIso);
  const depletions = (data.purchases || []).filter(
    (p) => tracksDepletion(data.products, p.product) && p.depleted === dateIso
  );
  const trips = (data.trips || []).filter((t) => t.date === dateIso);
  const subscriptionsPaid = (data.subscriptions || []).filter((s) => s.paid_date === dateIso);
  const donePlans = (data.plans || []).filter((pl) => pl.date === dateIso && pl.done);
  return { purchases, depletions, trips, subscriptionsPaid, donePlans };
}

export function summarizeHousehold(data: HouseholdData, today = new Date()) {
  const purchases = (data.purchases || []).filter((p) => p && typeof p === 'object');
  const subscriptions = (data.subscriptions || []).filter((s) => s && typeof s === 'object');
  const plans = (data.plans || []).filter((pl) => pl && typeof pl === 'object');

  const byMonth: Record<string, number> = {};
  const byProduct: Record<string, number> = {};
  const dated: Array<{ dateStr: string; p: Purchase }> = [];

  let totalSpent = 0;
  for (const p of purchases) {
    const amt = purchaseAmount(p);
    totalSpent += amt;
    const dt = parseIsoDate(p.bought);
    if (dt) {
      const monthKey = p.bought.slice(0, 7);
      byMonth[monthKey] = (byMonth[monthKey] || 0) + amt;
      byProduct[p.product || ''] = (byProduct[p.product || ''] || 0) + amt;
      dated.push({ dateStr: p.bought, p });
    }
  }

  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  let subscriptionsSpent = 0;
  let subscriptionsMonthSpent = 0;
  for (const s of subscriptions) {
    const price = Number(s.price || 0);
    if (Number.isFinite(price) && price > 0) {
      subscriptionsSpent += price;
      if ((s.paid_date || '').startsWith(thisMonth)) {
        subscriptionsMonthSpent += price;
      }
      if (parseIsoDate(s.paid_date)) {
        const mk = s.paid_date.slice(0, 7);
        byMonth[mk] = (byMonth[mk] || 0) + price;
      }
    }
  }

  dated.sort((a, b) => a.dateStr.localeCompare(b.dateStr));

  const topProducts = Object.entries(byProduct)
    .map(([product, spent]) => ({ product, spent }))
    .sort((a, b) => b.spent - a.spent)
    .slice(0, 5);

  const sortedByMonth: Record<string, number> = {};
  for (const m of Object.keys(byMonth).sort()) {
    sortedByMonth[m] = byMonth[m];
  }

  const overdueSubsCount = overdueSubscriptions(data, today).filter((s) => s.overdue).length;

  return {
    total_spent: totalSpent + subscriptionsSpent,
    purchases_spent: totalSpent,
    month_spent: byMonth[thisMonth] || 0,
    month: thisMonth,
    purchases: purchases.length,
    subscriptions_paid_count: subscriptions.length,
    subscriptions_spent: subscriptionsSpent,
    subscriptions_month_spent: subscriptionsMonthSpent,
    overdue_subscriptions_count: overdueSubsCount,
    plans_done_count: plans.filter((pl: PersonalPlan) => pl.done).length,
    plans_total_count: plans.length,
    trips: (data.trips || []).length,
    shopping_items: (data.shopping_items || []).length,
    first_purchase: dated.length ? dated[0].dateStr : null,
    last_purchase: dated.length ? dated[dated.length - 1].dateStr : null,
    by_month: sortedByMonth,
    top_products: topProducts,
  };
}

export function buildStatement(
  data: HouseholdData,
  startIso?: string | null,
  endIso?: string | null
): StatementResult {
  const startDt = parseIsoDate(startIso);
  const endDt = parseIsoDate(endIso);
  const rows: Array<{
    iso: string;
    id: string;
    product: string;
    brand: string;
    store: string;
    qty: number;
    unit_price: number;
    total: number;
    note: string;
    by: string;
  }> = [];
  let undated = 0;

  for (const p of data.purchases || []) {
    const dt = parseIsoDate(p.bought);
    if (!dt) {
      undated += 1;
      continue;
    }
    if (startDt && dt.getTime() < startDt.getTime()) continue;
    if (endDt && dt.getTime() > endDt.getTime()) continue;
    rows.push({
      iso: p.bought,
      id: String(p.id || ''),
      product: p.product || '',
      brand: p.brand || '',
      store: p.store || '',
      qty: Number(p.qty || 0),
      unit_price: Number(p.unit_price || 0),
      total: purchaseAmount(p),
      note: p.note || '',
      by: p.by || '',
    });
  }

  for (const s of data.subscriptions || []) {
    const dt = parseIsoDate(s.paid_date);
    if (!dt) {
      undated += 1;
      continue;
    }
    if (startDt && dt.getTime() < startDt.getTime()) continue;
    if (endDt && dt.getTime() > endDt.getTime()) continue;
    rows.push({
      iso: s.paid_date,
      id: `SUB-${String(s.id || '')}`,
      product: `${s.name} (${s.frequency} Sub)`,
      brand: s.provider || '',
      store: s.provider || 'Subscription',
      qty: 1,
      unit_price: Number(s.price || 0),
      total: Number(s.price || 0),
      note: s.note || `Next due: ${s.next_due}`,
      by: s.by || '',
    });
  }

  rows.sort((a, b) => a.iso.localeCompare(b.iso) || a.id.localeCompare(b.id));

  const out: StatementRow[] = [];
  const byMonth: Record<string, number> = {};
  let running = 0;

  rows.forEach((r, index) => {
    running += r.total;
    const month = r.iso.slice(0, 7);
    byMonth[month] = (byMonth[month] || 0) + r.total;
    out.push({
      no: index + 1,
      date: r.iso,
      product: r.product,
      brand: r.brand,
      store: r.store,
      qty: r.qty,
      unit_price: r.unit_price,
      total: r.total,
      running,
      ref: r.id.toUpperCase(),
      note: r.note,
      by: r.by,
    });
  });

  return {
    rows: out,
    total: running,
    count: out.length,
    by_month: byMonth,
    start: startDt ? toIsoDate(startDt) : out.length ? out[0].date : null,
    end: endDt ? toIsoDate(endDt) : out.length ? out[out.length - 1].date : null,
    undated,
  };
}

export function summarizeBusiness(
  skus: VendorSku[],
  restocks: VendorRestockPurchase[],
  sales: VendorSale[],
  today = new Date(),
  options?: {
    etimsConfig?: Partial<EtimsVendorConfig> | null;
    taxRegime?: BusinessTaxRegime;
    events?: LocalEvent[];
  }
) {
  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const taxRegime: BusinessTaxRegime =
    options?.taxRegime || options?.etimsConfig?.tax_regime || 'vat_registered';
  const etimsMode = options?.etimsConfig?.mode || 'disabled';
  const defaultTaxTyCd: KraTaxTypeCode = options?.etimsConfig?.default_tax_ty_cd || 'B';
  const pricesTaxInclusive = options?.etimsConfig?.prices_tax_inclusive !== false;
  const cateringOrLevyPct = Math.max(0, Number(options?.etimsConfig?.catering_or_levy_pct || 0));

  let totalSpent = 0;
  let inputVatTotal = 0;
  const spendByCategory: Record<string, number> = {};
  for (const r of restocks) {
    const cost = Number(r.total_cost || Number(r.qty || 0) * Number(r.unit_cost || 0));
    if (Number.isFinite(cost) && cost >= 0) {
      totalSpent += cost;
      const cat = r.category || 'Inventory';
      spendByCategory[cat] = (spendByCategory[cat] || 0) + cost;
      if (taxRegime === 'vat_registered') {
        if (r.input_vat_amount != null && Number.isFinite(Number(r.input_vat_amount))) {
          inputVatTotal += Math.max(0, Number(r.input_vat_amount));
        } else if (r.vat_eligible) {
          const rTax = r.tax_ty_cd || 'B';
          const calc = calculateEtimsLineTax({
            qty: 1,
            unitPrice: cost,
            taxTyCd: rTax,
            taxInclusive: true,
          });
          inputVatTotal += calc.taxAmt;
        }
      }
    }
  }

  const skuById = new Map(skus.map((k) => [k.id, k]));
  let revenueTotal = 0;
  let revenueMonth = 0;
  let cogsTotal = 0;

  let revenueNetExVat = 0;
  let outputVatTotal = 0;
  let vat16Base = 0;
  let vat16Tax = 0;
  let special8Base = 0;
  let special8Tax = 0;
  let exemptSales = 0;
  let zeroRatedSales = 0;
  let nonVatSales = 0;
  let creditNotesTotal = 0;
  let creditNotesVat = 0;

  const receiptStatusById = new Map<string, 'fiscalized' | 'queued' | 'unfiscalized'>();

  for (const s of sales) {
    const isCreditNote = s.rcpt_ty_cd === 'R';
    const sign = isCreditNote ? -1 : 1;
    const rawRev = Number(s.total ?? Number(s.qty || 0) * Number(s.unit_price || 0));
    const absRev = Number.isFinite(rawRev) ? Math.abs(rawRev) : 0;
    const signedRev = sign * absRev;
    const rawCogs = Number(s.qty || 0) * Number(s.cost_price || 0);
    const signedCogs = sign * (Number.isFinite(rawCogs) ? Math.abs(rawCogs) : 0);

    revenueTotal += signedRev;
    cogsTotal += signedCogs;
    if ((s.date || '').startsWith(thisMonth)) {
      revenueMonth += signedRev;
    }

    const sku = skuById.get(s.sku_id);
    const taxTyCd: KraTaxTypeCode =
      taxRegime !== 'vat_registered'
        ? 'D'
        : s.tax_ty_cd ||
          effectiveTaxTypeForSku(sku, taxRegime, defaultTaxTyCd, options?.etimsConfig || undefined, s.date);

    let lineTaxable = 0;
    let lineTax = 0;
    if (
      s.taxable_amount != null &&
      s.tax_amount != null &&
      Number.isFinite(Number(s.taxable_amount)) &&
      Number.isFinite(Number(s.tax_amount)) &&
      (taxRegime === 'vat_registered' || Number(s.tax_amount) === 0)
    ) {
      lineTaxable = Math.abs(Number(s.taxable_amount));
      lineTax = Math.abs(Number(s.tax_amount));
    } else {
      const calc = calculateEtimsLineTax({
        qty: 1,
        unitPrice: absRev,
        taxTyCd,
        taxInclusive: pricesTaxInclusive || Number(s.total || 0) > 0,
      });
      lineTaxable = calc.taxblAmt;
      lineTax = calc.taxAmt;
    }

    revenueNetExVat += sign * lineTaxable;
    outputVatTotal += sign * lineTax;

    if (taxTyCd === 'B') {
      vat16Base += sign * lineTaxable;
      vat16Tax += sign * lineTax;
    } else if (taxTyCd === 'E') {
      special8Base += sign * lineTaxable;
      special8Tax += sign * lineTax;
    } else if (taxTyCd === 'A') {
      exemptSales += sign * absRev;
    } else if (taxTyCd === 'C') {
      zeroRatedSales += sign * absRev;
    } else {
      nonVatSales += sign * absRev;
    }

    if (isCreditNote) {
      creditNotesTotal += absRev;
      creditNotesVat += lineTax;
    }

    const rcptKey = s.receipt_id || s.id;
    const fStatus = s.etims?.status;
    const bucket: 'fiscalized' | 'queued' | 'unfiscalized' =
      fStatus === 'fiscalized' || fStatus === 'vscu_signed' || fStatus === 'credit_note'
        ? 'fiscalized'
        : fStatus === 'pending_oscu' || fStatus === 'vscu_queued' || fStatus === 'failed'
          ? 'queued'
          : 'unfiscalized';
    const existingBucket = receiptStatusById.get(rcptKey);
    if (
      !existingBucket ||
      (existingBucket === 'unfiscalized' && bucket !== 'unfiscalized') ||
      (existingBucket === 'queued' && bucket === 'fiscalized')
    ) {
      receiptStatusById.set(rcptKey, bucket);
    }
  }

  let fiscalizedCount = 0;
  let queuedFiscalCount = 0;
  let unfiscalizedCount = 0;
  for (const status of receiptStatusById.values()) {
    if (status === 'fiscalized') fiscalizedCount += 1;
    else if (status === 'queued') queuedFiscalCount += 1;
    else unfiscalizedCount += 1;
  }

  revenueTotal = roundHalfUp2(revenueTotal);
  revenueMonth = roundHalfUp2(revenueMonth);
  cogsTotal = roundHalfUp2(cogsTotal);
  const grossProfit = roundHalfUp2(revenueTotal - cogsTotal);
  const marginPct = revenueTotal > 0 ? Math.round((grossProfit / revenueTotal) * 1000) / 10 : 0;

  revenueNetExVat = roundHalfUp2(revenueNetExVat);
  outputVatTotal = roundHalfUp2(outputVatTotal);
  inputVatTotal = roundHalfUp2(inputVatTotal);
  const netVatPayable =
    taxRegime === 'vat_registered' ? roundHalfUp2(Math.max(0, outputVatTotal - inputVatTotal)) : 0;
  const turnoverTaxPayable =
    taxRegime === 'turnover_tax' ? roundHalfUp2(Math.max(0, revenueTotal) * 0.015) : 0;
  const otherLeviesTotal =
    cateringOrLevyPct > 0
      ? roundHalfUp2(Math.max(0, revenueNetExVat) * (cateringOrLevyPct / 100))
      : 0;
  const totalTaxObligation = roundHalfUp2(netVatPayable + turnoverTaxPayable + otherLeviesTotal);
  const netProfitPostTax = roundHalfUp2(
    grossProfit - netVatPayable - turnoverTaxPayable - otherLeviesTotal
  );
  const marginDenominator = revenueNetExVat > 0 ? revenueNetExVat : revenueTotal;
  const netMarginPostTaxPct =
    marginDenominator > 0 ? Math.round((netProfitPostTax / marginDenominator) * 1000) / 10 : 0;

  const tax: BusinessTaxBreakdownSummary = {
    tax_regime: taxRegime,
    etims_mode: etimsMode,
    revenue_gross: revenueTotal,
    revenue_net_ex_vat: revenueNetExVat,
    output_vat_total: outputVatTotal,
    vat_16_base: roundHalfUp2(vat16Base),
    vat_16_tax: roundHalfUp2(vat16Tax),
    special_8_base: roundHalfUp2(special8Base),
    special_8_tax: roundHalfUp2(special8Tax),
    exempt_sales: roundHalfUp2(exemptSales),
    zero_rated_sales: roundHalfUp2(zeroRatedSales),
    non_vat_sales: roundHalfUp2(nonVatSales),
    credit_notes_total: roundHalfUp2(creditNotesTotal),
    credit_notes_vat: roundHalfUp2(creditNotesVat),
    input_vat_total: inputVatTotal,
    net_vat_payable: netVatPayable,
    turnover_tax_payable: turnoverTaxPayable,
    other_levies_total: otherLeviesTotal,
    total_tax_obligation: totalTaxObligation,
    net_profit_post_tax: netProfitPostTax,
    net_margin_post_tax_pct: netMarginPostTaxPct,
    fiscalized_count: fiscalizedCount,
    queued_fiscal_count: queuedFiscalCount,
    unfiscalized_count: unfiscalizedCount,
  };

  let stockValuationCost = 0;
  let stockValuationRetail = 0;
  let totalUnits = 0;
  let lowStockCount = 0;
  for (const sku of skus) {
    const units = Math.max(0, Number(sku.units_remaining || 0));
    totalUnits += units;
    stockValuationCost += units * Number(sku.cost_price || 0);
    stockValuationRetail += units * Number(sku.sell_price || 0);
    if (units <= Number(sku.reorder_level || 0)) {
      lowStockCount += 1;
    }
  }

  const skuByEventId = new Map<string, VendorSku>();
  const eventSkuIds = new Set<string>();
  for (const sku of skus) {
    if (sku.linked_event_id) {
      skuByEventId.set(sku.linked_event_id, sku);
      eventSkuIds.add(sku.id);
    }
  }
  const inputEvents = options?.events || [];
  for (const ev of inputEvents) {
    if (ev.linked_sku_id) {
      eventSkuIds.add(ev.linked_sku_id);
    }
  }

  const eventRevBySkuId = new Map<string, number>();
  for (const s of sales) {
    if (!eventSkuIds.has(s.sku_id)) continue;
    const sign = s.rcpt_ty_cd === 'R' ? -1 : 1;
    const rawRev = Number(s.total ?? Number(s.qty || 0) * Number(s.unit_price || 0));
    const absRev = Number.isFinite(rawRev) ? Math.abs(rawRev) : 0;
    eventRevBySkuId.set(s.sku_id, (eventRevBySkuId.get(s.sku_id) || 0) + sign * absRev);
  }

  let ticketsListed = 0;
  let ticketsSold = 0;
  let ticketsRemaining = 0;
  let ticketRevenue = 0;
  let declaredEventSetupCosts = 0;
  for (const ev of inputEvents) {
    const seats = Math.max(0, Number(ev.total_seats || 0));
    const sold = Math.max(0, Number(ev.tickets_sold || 0));
    ticketsListed += seats;
    ticketsSold += sold;
    if (seats > 0) {
      ticketsRemaining += Math.max(0, seats - sold);
    }
    declaredEventSetupCosts += Math.max(0, Number(ev.setup_cost_kes || 0));
    const linkedSku = skuByEventId.get(ev.id) || (ev.linked_sku_id ? skuById.get(ev.linked_sku_id) : undefined);
    const linkedId = linkedSku?.id || ev.linked_sku_id;
    if (linkedId && eventRevBySkuId.has(linkedId)) {
      ticketRevenue += eventRevBySkuId.get(linkedId) || 0;
    } else {
      ticketRevenue += sold * Math.max(0, Number(ev.entry_fee_kes || 0));
    }
  }
  // Include any orphan ticket SKU sales not matched to an active event row
  for (const [skuId, rev] of eventRevBySkuId.entries()) {
    const matched = inputEvents.some(
      (ev) => ev.linked_sku_id === skuId || skuByEventId.get(ev.id)?.id === skuId
    );
    if (!matched) {
      ticketRevenue += rev;
    }
  }

  let eventExpenseRestocks = 0;
  for (const r of restocks) {
    if (r.expense_mode === 'event_expense' || r.category === 'Events & Planners') {
      eventExpenseRestocks += Math.max(
        0,
        Number(r.total_cost || Number(r.qty || 0) * Number(r.unit_cost || 0))
      );
    }
  }
  const eventSetupCosts = roundHalfUp2(Math.max(eventExpenseRestocks, declaredEventSetupCosts));
  ticketRevenue = roundHalfUp2(ticketRevenue);
  const eventsSummary: EventBusinessSummary = {
    events_count: inputEvents.length,
    tickets_listed: ticketsListed,
    tickets_sold: ticketsSold,
    tickets_remaining: ticketsRemaining,
    ticket_revenue: ticketRevenue,
    event_setup_costs: eventSetupCosts,
    event_net_profit: roundHalfUp2(ticketRevenue - eventSetupCosts),
  };

  return {
    total_spent: totalSpent,
    spend_by_category: spendByCategory,
    revenue_total: revenueTotal,
    revenue_month: revenueMonth,
    cogs_total: cogsTotal,
    gross_profit: grossProfit,
    margin_pct: marginPct,
    stock_valuation_cost: stockValuationCost,
    stock_valuation_retail: stockValuationRetail,
    total_units: totalUnits,
    low_stock_count: lowStockCount,
    sales_count: sales.length,
    sku_count: skus.length,
    tax,
    events: eventsSummary,
  };
}

export function isAdLive(ad: SponsoredAd, now = new Date()): boolean {
  if (!ad.active) return false;
  if (ad.status === 'unpaid' || ad.status === 'suspended' || ad.status === 'paused') {
    return false;
  }
  if (ad.expires_at) {
    const expMs = Date.parse(ad.expires_at);
    if (Number.isFinite(expMs) && expMs <= now.getTime()) {
      return false;
    }
  }
  return true;
}

export function sortLiveAds(ads: SponsoredAd[]): SponsoredAd[] {
  return [...ads].sort((a, b) => {
    const rankDiff = (b.priority_rank || 1) - (a.priority_rank || 1);
    if (rankDiff !== 0) return rankDiff;
    return String(b.updated || '').localeCompare(String(a.updated || ''));
  });
}

function normalizeProductNameKey(name: string): string {
  return String(name || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function analyzeSkuIntelligence(
  skus: VendorSku[],
  sales: VendorSale[],
  marketPrices: MarketPriceEntry[],
  vendorListings: VendorListing[],
  today = new Date()
): Record<string, SkuIntelligence> {
  const cutoffMs = today.getTime() - 30 * 86_400_000;
  const sold30BySku = new Map<string, number>();

  for (const s of sales) {
    const dt = parseIsoDate(s.date);
    if (!dt || dt.getTime() >= cutoffMs) {
      sold30BySku.set(s.sku_id, (sold30BySku.get(s.sku_id) || 0) + Math.max(0, Number(s.qty || 0)));
    }
  }

  const marketUnitPricesByName = new Map<string, number[]>();
  const addMarketPrice = (key: string, price: number) => {
    if (!key || !(price > 0)) return;
    const samples = marketUnitPricesByName.get(key);
    if (samples) samples.push(price);
    else marketUnitPricesByName.set(key, [price]);
  };
  for (const m of marketPrices) {
    const key = normalizeProductNameKey(m.product);
    const qty = Math.max(1, Number(m.qty || 1));
    addMarketPrice(key, Number(m.price || 0) / qty);
  }
  for (const v of vendorListings) {
    addMarketPrice(normalizeProductNameKey(v.product), Number(v.price || 0));
  }

  // Index normalized word prefixes once. The previous fallback scanned every market
  // key for every SKU, making catalogue analysis quadratic after large imports.
  const marketKeysByToken = new Map<string, Set<string>>();
  for (const key of marketUnitPricesByName.keys()) {
    for (const token of new Set(key.split(' ').filter((part) => part.length >= 2))) {
      const prefix = token.slice(0, 3);
      const keys = marketKeysByToken.get(prefix);
      if (keys) keys.add(key);
      else marketKeysByToken.set(prefix, new Set([key]));
    }
  }

  const out: Record<string, SkuIntelligence> = {};
  for (const sku of skus) {
    const sell = Number(sku.sell_price || 0);
    const cost = Number(sku.cost_price || 0);
    const profitPerUnit = sell - cost;
    const marginPct = sell > 0 ? Math.round((profitPerUnit / sell) * 1000) / 10 : 0;
    const sold30d = sold30BySku.get(sku.id) || 0;
    const dailyVelocity = sold30d / 30;
    const unitsRemaining = Math.max(0, Number(sku.units_remaining || 0));
    const daysOfCover =
      dailyVelocity > 0 ? Math.max(0, Math.round((unitsRemaining / dailyVelocity) * 10) / 10) : null;

    const skuKey = normalizeProductNameKey(sku.name);
    let benchmarkTotal = 0;
    let benchmarkCount = 0;
    const exactSamples = marketUnitPricesByName.get(skuKey);
    if (exactSamples?.length) {
      for (const price of exactSamples) {
        benchmarkTotal += price;
        benchmarkCount += 1;
      }
    } else if (skuKey) {
      const candidates = new Set<string>();
      for (const token of new Set(skuKey.split(' ').filter((part) => part.length >= 2))) {
        for (const key of marketKeysByToken.get(token.slice(0, 3)) || []) candidates.add(key);
      }
      for (const key of candidates) {
        if (!key.includes(skuKey) && !skuKey.includes(key)) continue;
        for (const price of marketUnitPricesByName.get(key) || []) {
          benchmarkTotal += price;
          benchmarkCount += 1;
        }
      }
    }
    const marketAvgPrice =
      benchmarkCount > 0
        ? Math.round((benchmarkTotal / benchmarkCount) * 100) / 100
        : null;

    let pricePosition: SkuIntelligence['pricePosition'] = 'unbenchmarked';
    if (marketAvgPrice && marketAvgPrice > 0 && sell > 0) {
      const diffRatio = (sell - marketAvgPrice) / marketAvgPrice;
      if (diffRatio <= -0.03) pricePosition = 'below_market';
      else if (diffRatio >= 0.03) pricePosition = 'above_market';
      else pricePosition = 'at_market';
    }

    const targetStock = Math.max(Number(sku.reorder_level || 0) * 2, Number(sku.reorder_level || 0));
    const reorderCapitalNeeded =
      unitsRemaining <= Number(sku.reorder_level || 0)
        ? Math.max(0, (targetStock - unitsRemaining) * cost)
        : 0;

    out[sku.id] = {
      skuId: sku.id,
      marginPct,
      profitPerUnit,
      sold30d,
      daysOfCover,
      marketAvgPrice,
      pricePosition,
      reorderCapitalNeeded: Math.round(reorderCapitalNeeded * 100) / 100,
    };
  }
  return out;
}

export function summarizeShiftPayments(sales: VendorSale[]): ShiftPaymentSummary {
  let cashTotal = 0;
  let mpesaTotal = 0;
  let cardTotal = 0;
  let walletQrTotal = 0;
  let bankTransferTotal = 0;
  let creditTotal = 0;
  let splitTotal = 0;
  let totalRevenue = 0;
  let unpaidCreditCount = 0;
  let creditNotesTotal = 0;

  let kraCash01 = 0;
  let kraCredit02 = 0;
  let kraBankCard04 = 0;
  let kraMobileMoney05 = 0;
  let kraMixed06 = 0;

  let autoVerifiedTotal = 0;
  let manualAuditTotal = 0;
  let offlineManualTotal = 0;
  let pendingBankClearanceTotal = 0;
  const pendingClearanceReceipts = new Set<string>();
  let creditReceivableBalance = 0;
  const overdueCreditReceipts = new Set<string>();
  const todayIso = todayIsoDate();

  const breakdownMap = new Map<
    string,
    {
      payment_method: VendorSale['payment_method'] & string;
      provider: string;
      capture_mode: SaleCaptureMode;
      kra_code: KraPaymentTypeCode;
      receiptKeys: Set<string>;
      total_amount: number;
    }
  >();

  const cashierMap = new Map<
    string,
    {
      cashier_id?: string;
      cashier_name: string;
      receiptKeys: Set<string>;
      line_count: number;
      total_amount: number;
      cash_amount: number;
      mpesa_amount: number;
      card_amount: number;
      wallet_amount: number;
      bank_amount: number;
      credit_amount: number;
      credit_notes_total: number;
    }
  >();

  for (const s of sales) {
    const isCreditNote = s.rcpt_ty_cd === 'R';
    const sign = isCreditNote ? -1 : 1;
    const rawRev = Number(s.total ?? Number(s.qty || 0) * Number(s.unit_price || 0));
    const absRev = Number.isFinite(rawRev) ? Math.abs(rawRev) : 0;
    const rev = sign * absRev;
    if (isCreditNote) {
      creditNotesTotal += absRev;
    }
    totalRevenue += rev;

    const method = s.payment_method || (s.channel === 'pos' ? 'mpesa' : 'cash');
    const captureMode: SaleCaptureMode =
      s.capture_mode ||
      (s.etims?.queued_offline ? 'OFFLINE_MANUAL' : 'MANUAL');

    if (captureMode === 'DARAJA_AUTO' || captureMode === 'ECR_CLOUD' || captureMode === 'ECR_LOCAL') {
      autoVerifiedTotal += rev;
    } else if (captureMode === 'OFFLINE_MANUAL') {
      offlineManualTotal += rev;
    } else {
      manualAuditTotal += rev;
    }

    const provider =
      (s.payment_provider || '').trim() ||
      (method === 'cash'
        ? 'Cash Drawer'
        : method === 'mpesa'
          ? 'M-Pesa'
          : method === 'wallet_qr'
            ? 'Wallet / QR'
            : method === 'card'
              ? 'Bank PDQ'
              : method === 'bank_transfer'
                ? 'Bank / PesaLink'
                : method === 'credit'
                  ? 'Credit Ledger'
                  : 'Split Tender');
    const kraCode = mapPaymentMethodToKraCode(method);
    const bKey = `${method}|${provider}|${captureMode}`;
    const existingRow = breakdownMap.get(bKey) || {
      payment_method: method,
      provider,
      capture_mode: captureMode,
      kra_code: kraCode,
      receiptKeys: new Set<string>(),
      total_amount: 0,
    };
    const rcptKey = s.receipt_id || s.id;
    existingRow.receiptKeys.add(rcptKey);
    existingRow.total_amount += rev;
    breakdownMap.set(bKey, existingRow);

    const rawCashierId = (s.cashier_id || '').trim() || undefined;
    const rawCashierName = (s.cashier_name || '').trim() || 'Owner / Manager';
    const cashierKey = rawCashierId ? `id:${rawCashierId}` : `name:${rawCashierName.toLowerCase()}`;
    const cRow = cashierMap.get(cashierKey) || {
      cashier_id: rawCashierId,
      cashier_name: rawCashierName,
      receiptKeys: new Set<string>(),
      line_count: 0,
      total_amount: 0,
      cash_amount: 0,
      mpesa_amount: 0,
      card_amount: 0,
      wallet_amount: 0,
      bank_amount: 0,
      credit_amount: 0,
      credit_notes_total: 0,
    };
    cRow.receiptKeys.add(rcptKey);
    cRow.line_count += 1;
    cRow.total_amount += rev;
    if (isCreditNote) {
      cRow.credit_notes_total += absRev;
    }

    if (!isCreditNote && s.settlement_status === 'pending_clearance') {
      const pendingAmt =
        method === 'split' ? Math.abs(Number(s.bank_amount || 0)) : absRev;
      if (pendingAmt > 0) {
        pendingBankClearanceTotal += pendingAmt;
        pendingClearanceReceipts.add(rcptKey);
      }
    }

    if (method === 'mpesa') {
      mpesaTotal += rev;
      kraMobileMoney05 += rev;
      cRow.mpesa_amount += rev;
    } else if (method === 'card') {
      cardTotal += rev;
      kraBankCard04 += rev;
      cRow.card_amount += rev;
    } else if (method === 'wallet_qr') {
      walletQrTotal += rev;
      kraMobileMoney05 += rev;
      cRow.wallet_amount += rev;
    } else if (method === 'bank_transfer') {
      bankTransferTotal += rev;
      kraMixed06 += rev;
      cRow.bank_amount += rev;
    } else if (method === 'credit') {
      creditTotal += rev;
      kraCredit02 += rev;
      cRow.credit_amount += rev;
      if (!isCreditNote && s.paid === false) {
        unpaidCreditCount += 1;
        const paidSoFar = Math.max(0, Number(s.credit_paid_amount || 0));
        creditReceivableBalance += Math.max(0, absRev - paidSoFar);
        if (s.credit_due_date && s.credit_due_date < todayIso) {
          overdueCreditReceipts.add(rcptKey);
        }
      }
    } else if (method === 'split') {
      splitTotal += rev;
      kraMixed06 += rev;
      const c = Math.abs(Number(s.cash_amount || 0));
      const m = Math.abs(Number(s.mpesa_amount || 0));
      const cd = Math.abs(Number(s.card_amount || 0));
      const w = Math.abs(Number(s.wallet_amount || 0));
      const bk = Math.abs(Number(s.bank_amount || 0));
      if (c + m + cd + w + bk > 0) {
        cashTotal += sign * c;
        mpesaTotal += sign * m;
        cardTotal += sign * cd;
        walletQrTotal += sign * w;
        bankTransferTotal += sign * bk;
        cRow.cash_amount += sign * c;
        cRow.mpesa_amount += sign * m;
        cRow.card_amount += sign * cd;
        cRow.wallet_amount += sign * w;
        cRow.bank_amount += sign * bk;
      } else {
        cashTotal += rev / 2;
        mpesaTotal += rev / 2;
        cRow.cash_amount += rev / 2;
        cRow.mpesa_amount += rev / 2;
      }
    } else {
      cashTotal += rev;
      kraCash01 += rev;
      cRow.cash_amount += rev;
    }
    cashierMap.set(cashierKey, cRow);
  }

  const breakdown: ShiftZReportChannelRow[] = Array.from(breakdownMap.entries())
    .map(([key, row]) => ({
      key,
      payment_method: row.payment_method,
      provider: row.provider,
      capture_mode: row.capture_mode,
      kra_code: row.kra_code,
      tx_count: row.receiptKeys.size,
      total_amount: roundHalfUp2(row.total_amount),
    }))
    .sort((a, b) => Math.abs(b.total_amount) - Math.abs(a.total_amount));

  const cashierBreakdown: ShiftZReportCashierRow[] = Array.from(cashierMap.entries())
    .map(([key, row]) => ({
      key,
      ...(row.cashier_id ? { cashier_id: row.cashier_id } : {}),
      cashier_name: row.cashier_name,
      tx_count: row.receiptKeys.size,
      line_count: row.line_count,
      total_amount: roundHalfUp2(row.total_amount),
      cash_amount: roundHalfUp2(row.cash_amount),
      mpesa_amount: roundHalfUp2(row.mpesa_amount),
      card_amount: roundHalfUp2(row.card_amount),
      wallet_amount: roundHalfUp2(row.wallet_amount),
      bank_amount: roundHalfUp2(row.bank_amount),
      credit_amount: roundHalfUp2(row.credit_amount),
      credit_notes_total: roundHalfUp2(row.credit_notes_total),
    }))
    .sort((a, b) => b.total_amount - a.total_amount || a.cashier_name.localeCompare(b.cashier_name));

  return {
    cashTotal: roundHalfUp2(cashTotal),
    mpesaTotal: roundHalfUp2(mpesaTotal),
    cardTotal: roundHalfUp2(cardTotal),
    walletQrTotal: roundHalfUp2(walletQrTotal),
    bankTransferTotal: roundHalfUp2(bankTransferTotal),
    creditTotal: roundHalfUp2(creditTotal),
    splitTotal: roundHalfUp2(splitTotal),
    totalRevenue: roundHalfUp2(totalRevenue),
    saleCount: sales.length,
    unpaidCreditCount,
    creditNotesTotal: roundHalfUp2(creditNotesTotal),
    kraCash01: roundHalfUp2(kraCash01),
    kraCredit02: roundHalfUp2(kraCredit02),
    kraBankCard04: roundHalfUp2(kraBankCard04),
    kraMobileMoney05: roundHalfUp2(kraMobileMoney05),
    kraMixed06: roundHalfUp2(kraMixed06),
    autoVerifiedTotal: roundHalfUp2(autoVerifiedTotal),
    manualAuditTotal: roundHalfUp2(manualAuditTotal),
    offlineManualTotal: roundHalfUp2(offlineManualTotal),
    pendingBankClearanceCount: pendingClearanceReceipts.size,
    pendingBankClearanceTotal: roundHalfUp2(pendingBankClearanceTotal),
    creditReceivableBalance: roundHalfUp2(creditReceivableBalance),
    overdueCreditCount: overdueCreditReceipts.size,
    breakdown,
    cashierBreakdown,
  };
}

export interface StockAvailabilityBadge {
  tier: 'healthy' | 'moderate' | 'critical' | 'out' | 'exact';
  label: string;
  badgeClass: string;
}

export function getStockAvailabilityBadge(
  unitsRemaining: number,
  initialStock?: number | null,
  mode: StockDisplayMode = 'exact',
  options?: { safetyBuffer?: number | null }
): StockAvailabilityBadge {
  const available = computeBufferedPublicUnits(unitsRemaining, options?.safetyBuffer);

  if (available <= 0) {
    return {
      tier: 'out',
      label: 'Out of Stock',
      badgeClass: 'bg-[#475569] text-white',
    };
  }

  if (mode !== 'relative') {
    return {
      tier: 'exact',
      label: `Stock left: ${formatQty(available)}`,
      badgeClass: 'bg-[#15803D] text-white',
    };
  }

  // Hybrid Relative Tier Rules (evaluated strictly top-to-bottom):
  // 1. Tier 3 — Critical (available_stock < 10 and > 0): priority over percentages
  if (available < 10) {
    return {
      tier: 'critical',
      label: `Only ${formatQty(available)} left`,
      badgeClass: 'bg-[#EA580C] text-white',
    };
  }

  // 2. Tier 2 — Moderate (available_stock >= 10 AND available_stock / initial_stock <= 0.25)
  const rawInit = Number(initialStock ?? 0);
  const base = Number.isFinite(rawInit) && rawInit > 0 ? Math.max(rawInit, available) : available;
  if (available / base <= 0.25) {
    return {
      tier: 'moderate',
      label: 'Low Stock',
      badgeClass: 'bg-[#D97706] text-white',
    };
  }

  // 3. Tier 1 — Healthy (available_stock >= 10 AND available_stock / initial_stock > 0.25)
  return {
    tier: 'healthy',
    label: 'In Stock',
    badgeClass: 'bg-[#15803D] text-white',
  };
}

export function computeBufferedPublicUnits(
  unitsRemaining: number,
  safetyBuffer?: number | null
): number {
  const raw = Number.isFinite(unitsRemaining) ? Math.max(0, unitsRemaining) : 0;
  const buf =
    typeof safetyBuffer === 'number' && Number.isFinite(safetyBuffer)
      ? Math.max(0, Math.round(safetyBuffer))
      : 0;
  return Math.max(0, raw - buf);
}

export const computeEffectivePublicUnits = computeBufferedPublicUnits;

export interface PriceVisibilityResult {
  visible: boolean;
  displayPrice: number | null;
  reason?: string;
  distanceKm?: number | null;
}

export function canShopperSeeFullPrice(
  listing: Pick<
    VendorListing,
    | 'price'
    | 'promo_price'
    | 'promo_label'
    | 'price_visibility'
    | 'price_radius_km'
    | 'county'
    | 'town'
    | 'lat'
    | 'lng'
  >,
  shopperLocation?: Partial<ConsumerLocationPreference> | null
): PriceVisibilityResult {
  const mode = listing.price_visibility || 'public';
  const hasPromo =
    (typeof listing.promo_price === 'number' && Number.isFinite(listing.promo_price) && listing.promo_price > 0) ||
    Boolean(listing.promo_label?.trim());

  if (mode === 'public') {
    return {
      visible: true,
      displayPrice: hasPromo && listing.promo_price ? listing.promo_price : listing.price,
    };
  }

  if (mode === 'promo_only') {
    if (hasPromo) {
      return {
        visible: true,
        displayPrice: listing.promo_price && listing.promo_price > 0 ? listing.promo_price : listing.price,
      };
    }
    return {
      visible: false,
      displayPrice: null,
      reason: 'Promo-only pricing mode (ask shop for shelf price)',
    };
  }

  // mode === 'geo_radius'
  if (hasPromo && listing.promo_price && listing.promo_price > 0) {
    return {
      visible: true,
      displayPrice: listing.promo_price,
    };
  }

  const radiusKm =
    typeof listing.price_radius_km === 'number' && Number.isFinite(listing.price_radius_km) && listing.price_radius_km > 0
      ? listing.price_radius_km
      : 10;

  if (!shopperLocation || !shopperLocation.county) {
    return {
      visible: false,
      displayPrice: null,
      reason: `Local shoppers within ${radiusKm} km`,
    };
  }

  const dist = estimateDistanceBetweenLocationsKm(
    {
      county: shopperLocation.county,
      town: shopperLocation.town,
      lat: shopperLocation.lat,
      lng: shopperLocation.lng,
    },
    {
      county: listing.county,
      town: listing.town,
      lat: listing.lat,
      lng: listing.lng,
    }
  );

  if (dist !== null) {
    if (dist <= radiusKm) {
      return { visible: true, displayPrice: listing.price, distanceKm: dist };
    }
    return {
      visible: false,
      displayPrice: null,
      distanceKm: dist,
      reason: `Outside ${radiusKm} km shop radius (~${Math.round(dist)} km away)`,
    };
  }

  const sameCounty =
    shopperLocation.county.trim().toLowerCase() === String(listing.county || '').trim().toLowerCase();
  if (sameCounty) {
    return { visible: true, displayPrice: listing.price, distanceKm: null };
  }

  return {
    visible: false,
    displayPrice: null,
    reason: `Restricted to ${listing.town || listing.county} (${radiusKm} km radius)`,
  };
}

export function resolveVisibleListingPrice(
  listing: Pick<
    VendorListing,
    | 'vendor_uid'
    | 'price'
    | 'promo_price'
    | 'promo_label'
    | 'price_visibility'
    | 'price_radius_km'
    | 'county'
    | 'town'
    | 'lat'
    | 'lng'
  >,
  shopperLocation?: Partial<ConsumerLocationPreference> | null,
  activeAds?: SponsoredAd[]
): PriceVisibilityResult {
  const base = canShopperSeeFullPrice(listing, shopperLocation);
  if (base.visible) return base;
  if (listing.price_visibility === 'promo_only' && activeAds?.length) {
    const hasLiveVendorPromo = activeAds.some(
      (ad) => ad.owner_uid === listing.vendor_uid && isAdLive(ad)
    );
    if (hasLiveVendorPromo) {
      return {
        visible: true,
        displayPrice:
          listing.promo_price && listing.promo_price > 0 ? listing.promo_price : listing.price,
      };
    }
  }
  return base;
}

export function mergeVerifiedCatalogItem(
  item: ExtraCatalogItem,
  verifiedRecords: VerifiedCatalogRecord[] = [],
  vendorListings: VendorListing[] = [],
  marketPrices: MarketPriceEntry[] = []
): ExtraCatalogItem {
  if (item.verified && typeof item.verified_price === 'number') {
    return item;
  }

  const normName = item.name.trim().toLowerCase();
  const normBarcode = String(item.barcode || '').trim().toLowerCase();
  const normCanon = String(item.canonical_key || '').trim().toLowerCase();

  // 1. Check persisted verified catalog records
  const matchedRec = verifiedRecords.find((r) => {
    if (normBarcode && r.barcode && r.barcode.trim().toLowerCase() === normBarcode) return true;
    if (normCanon && r.canonical_key && r.canonical_key.trim().toLowerCase() === normCanon) return true;
    return r.name.trim().toLowerCase() === normName;
  });
  if (matchedRec) {
    return {
      ...item,
      ref_price: matchedRec.verified_price,
      store_hint: matchedRec.verified_store || item.store_hint,
      county: matchedRec.verified_county || item.county,
      image_url: matchedRec.image_url || item.image_url,
      verified: true,
      verified_price: matchedRec.verified_price,
      verified_source: matchedRec.verified_source,
      verified_count: matchedRec.verified_count,
      verified_store: matchedRec.verified_store,
      verified_county: matchedRec.verified_county,
      verified_updated: matchedRec.verified_updated,
    };
  }

  // 2. Check live vendor shelf listings
  const matchedVendor = vendorListings.find((v) => {
    if (v.price <= 0) return false;
    if (normBarcode && v.barcode && v.barcode.trim().toLowerCase() === normBarcode) return true;
    if (normCanon && v.canonical_key && v.canonical_key.trim().toLowerCase() === normCanon) return true;
    return v.product.trim().toLowerCase() === normName;
  });
  if (matchedVendor && canShopperSeeFullPrice(matchedVendor, null).visible) {
    return {
      ...item,
      ref_price: matchedVendor.promo_price && matchedVendor.promo_price > 0 ? matchedVendor.promo_price : matchedVendor.price,
      store_hint: `${matchedVendor.shop_name} (${matchedVendor.town})`,
      county: matchedVendor.county || item.county,
      image_url: matchedVendor.image_url || item.image_url,
      verified: true,
      verified_price: matchedVendor.promo_price && matchedVendor.promo_price > 0 ? matchedVendor.promo_price : matchedVendor.price,
      verified_source: matchedVendor.barcode ? 'barcode' : 'business',
      verified_count: 1,
      verified_store: matchedVendor.shop_name,
      verified_county: matchedVendor.county,
      verified_updated: matchedVendor.updated,
    };
  }

  // 3. Check crowd/barcode market entries
  const matchedCrowd = marketPrices.find((p) => {
    if (p.price <= 0) return false;
    if (normBarcode && p.barcode && p.barcode.trim().toLowerCase() === normBarcode) return true;
    return p.product.trim().toLowerCase() === normName;
  });
  if (matchedCrowd) {
    return {
      ...item,
      ref_price: matchedCrowd.price,
      store_hint: matchedCrowd.store || item.store_hint,
      image_url: matchedCrowd.image_url || item.image_url,
      verified: true,
      verified_price: matchedCrowd.price,
      verified_source: matchedCrowd.barcode || matchedCrowd.source_kind === 'barcode' ? 'barcode' : 'crowd',
      verified_count: 1,
      verified_store: matchedCrowd.store,
      verified_updated: matchedCrowd.date,
    };
  }

  return item;
}

export function computeCashDenominationsTotal(denom?: Partial<CashDenominations> | null): number {
  if (!denom) return 0;
  const total =
    Math.max(0, Math.floor(Number(denom.kes_1000 || 0))) * 1000 +
    Math.max(0, Math.floor(Number(denom.kes_500 || 0))) * 500 +
    Math.max(0, Math.floor(Number(denom.kes_200 || 0))) * 200 +
    Math.max(0, Math.floor(Number(denom.kes_100 || 0))) * 100 +
    Math.max(0, Math.floor(Number(denom.kes_50 || 0))) * 50 +
    Math.max(0, Number(denom.coins_kes || 0));
  return roundHalfUp2(total);
}

export function summarizeElaborateZReport(params: {
  skus: VendorSku[];
  restocks: VendorRestockPurchase[];
  sales: VendorSale[];
  allSalesForDebtCollections?: VendorSale[];
  shift?: RegisterShift | null;
  movements?: ShiftCashMovement[];
  auditEvents?: PosAuditEvent[];
  unclaimedMpesaPool?: C2bPoolTransaction[];
  etimsConfig?: Partial<EtimsVendorConfig> | null;
  startIso?: string | null;
  endIso?: string | null;
  rangeLabel?: string;
  reportType?: 'X' | 'Z';
  printedBy?: string;
}): ElaborateZReportSummary {
  const {
    skus,
    restocks,
    sales,
    allSalesForDebtCollections,
    shift = null,
    movements = [],
    auditEvents = [],
    unclaimedMpesaPool = [],
    etimsConfig,
    startIso,
    endIso,
    rangeLabel,
    reportType = shift?.status === 'CLOSED' ? 'Z' : 'X',
    printedBy = 'Owner / Manager',
  } = params;

  const shiftMovements = shift
    ? movements.filter((m) => m.shift_id === shift.id)
    : movements;

  const shiftSales = shift
    ? sales.filter((s) => {
        if (s.shift_id) return s.shift_id === shift.id;
        const stamp = s.created_at || `${s.date}T12:00:00.000Z`;
        if (shift.opened_at && stamp < shift.opened_at) return false;
        if (shift.closed_at && stamp > shift.closed_at) return false;
        return true;
      })
    : sales;

  const shiftAuditEvents = shift
    ? auditEvents.filter((e) => {
        if (e.shift_id) return e.shift_id === shift.id;
        if (shift.opened_at && e.created_at < shift.opened_at) return false;
        if (shift.closed_at && e.created_at > shift.closed_at) return false;
        return true;
      })
    : auditEvents;

  const shiftSummary = summarizeShiftPayments(shiftSales);
  const bizSummary = summarizeBusiness(skus, restocks, shiftSales, new Date(), { etimsConfig });

  let positiveLineTotals = 0;
  let discountsGiven = 0;
  let creditNoteCountSet = new Set<string>();
  const b2bReceiptIds = new Set<string>();
  let b2bPinInvoiceTotal = 0;

  let mpesaDarajaAuto = 0;
  let mpesaManualTill = 0;

  const cardAcqMap = new Map<
    string,
    { acquirer: string; auto_total: number; manual_total: number; total: number; receipts: Set<string> }
  >();
  const bankRailMap = new Map<
    string,
    { channel: string; verified_total: number; pending_total: number; receipts: Set<string> }
  >();
  const manualReceiptMap = new Map<string, ManualAuditEntryRow>();
  const categoryMap = new Map<string, { category: string; units_sold: number; net_revenue: number }>();
  const skuById = new Map(skus.map((k) => [k.id, k]));

  for (const s of shiftSales) {
    const isCreditNote = s.rcpt_ty_cd === 'R';
    const sign = isCreditNote ? -1 : 1;
    const rcptKey = s.receipt_id || s.id;
    const rawRev = Number(s.total ?? Number(s.qty || 0) * Number(s.unit_price || 0));
    const absRev = Number.isFinite(rawRev) ? Math.abs(rawRev) : 0;
    const rev = sign * absRev;
    const pm = s.payment_method || (s.channel === 'pos' ? 'mpesa' : 'cash');
    const captureMode: SaleCaptureMode =
      s.capture_mode || (s.etims?.queued_offline ? 'OFFLINE_MANUAL' : 'MANUAL');
    const isAuto =
      captureMode === 'DARAJA_AUTO' || captureMode === 'ECR_CLOUD' || captureMode === 'ECR_LOCAL';

    if (isCreditNote) {
      creditNoteCountSet.add(rcptKey);
    } else {
      positiveLineTotals += absRev;
      const lineDisc =
        s.discount_amount != null && Number.isFinite(Number(s.discount_amount))
          ? Math.max(0, Number(s.discount_amount))
          : s.catalog_unit_price != null && Number(s.catalog_unit_price) > Number(s.unit_price || 0)
            ? roundHalfUp2((Number(s.catalog_unit_price) - Number(s.unit_price || 0)) * Number(s.qty || 0))
            : 0;
      discountsGiven += lineDisc;

      if (s.customer_kra_pin && s.customer_kra_pin.trim()) {
        b2bReceiptIds.add(rcptKey);
        b2bPinInvoiceTotal += absRev;
      }
    }

    // Mobile Money auto vs manual split
    const lineMpesaAmt =
      pm === 'mpesa' ? rev : pm === 'split' ? sign * Math.abs(Number(s.mpesa_amount || 0)) : 0;
    if (lineMpesaAmt !== 0) {
      if (captureMode === 'DARAJA_AUTO') {
        mpesaDarajaAuto += lineMpesaAmt;
      } else {
        mpesaManualTill += lineMpesaAmt;
      }
    }

    // Card PDQ by acquirer
    const lineCardAmt =
      pm === 'card' ? rev : pm === 'split' ? sign * Math.abs(Number(s.card_amount || 0)) : 0;
    if (lineCardAmt !== 0) {
      const acq = (s.payment_provider || 'Bank PDQ Terminal').trim();
      const row = cardAcqMap.get(acq) || {
        acquirer: acq,
        auto_total: 0,
        manual_total: 0,
        total: 0,
        receipts: new Set<string>(),
      };
      if (isAuto) row.auto_total += lineCardAmt;
      else row.manual_total += lineCardAmt;
      row.total += lineCardAmt;
      row.receipts.add(rcptKey);
      cardAcqMap.set(acq, row);
    }

    // Bank Transfer by rail/provider
    const lineBankAmt =
      pm === 'bank_transfer'
        ? rev
        : pm === 'split'
          ? sign * Math.abs(Number(s.bank_amount || 0))
          : 0;
    if (lineBankAmt !== 0) {
      const channel = (s.payment_provider || s.bank_rail || 'Bank Transfer').trim();
      const row = bankRailMap.get(channel) || {
        channel,
        verified_total: 0,
        pending_total: 0,
        receipts: new Set<string>(),
      };
      if (!isCreditNote && s.settlement_status === 'pending_clearance') {
        row.pending_total += absRev;
      } else {
        row.verified_total += lineBankAmt;
      }
      row.receipts.add(rcptKey);
      bankRailMap.set(channel, row);
    }

    // Manual / unverified digital & pending bank entries for audit trace
    if (
      !isCreditNote &&
      (pm === 'mpesa' || pm === 'wallet_qr' || pm === 'card' || pm === 'bank_transfer' || pm === 'split')
    ) {
      const needsBankCheck = s.settlement_status === 'pending_clearance';
      const needsDigitalCheck =
        !isAuto &&
        (pm === 'mpesa' ||
          pm === 'wallet_qr' ||
          pm === 'card' ||
          pm === 'bank_transfer' ||
          Number(s.mpesa_amount || 0) > 0 ||
          Number(s.card_amount || 0) > 0 ||
          Number(s.bank_amount || 0) > 0);
      if (needsBankCheck || needsDigitalCheck) {
        const existingManual = manualReceiptMap.get(rcptKey);
        const nonCashLineAmt =
          pm === 'split'
            ? roundHalfUp2(
                Number(s.mpesa_amount || 0) +
                  Number(s.card_amount || 0) +
                  Number(s.wallet_amount || 0) +
                  Number(s.bank_amount || 0)
              )
            : absRev;
        if (nonCashLineAmt > 0) {
          if (existingManual) {
            existingManual.amount = roundHalfUp2(existingManual.amount + nonCashLineAmt);
          } else {
            const flagReason = needsBankCheck
              ? 'Pending bank statement clearance'
              : captureMode === 'OFFLINE_MANUAL'
                ? 'Recorded offline (verify receipt)'
                : pm === 'card'
                  ? 'Manual PDQ RRN entry (verify slip)'
                  : pm === 'bank_transfer'
                    ? 'Manual transfer alert check'
                    : 'Manual M-Pesa SMS/code (verify Till)';
            manualReceiptMap.set(rcptKey, {
              sale_id: s.id,
              receipt_no: s.receipt_no || rcptKey,
              date: s.date,
              cashier_name: s.cashier_name || 'Owner / Manager',
              payment_method: pm,
              provider: (s.payment_provider || pm.replace('_', ' ')).trim(),
              reference: (s.payment_reference || s.c2b_trans_id || 'NO REF').trim(),
              capture_mode: captureMode,
              settlement_status: s.settlement_status,
              amount: roundHalfUp2(nonCashLineAmt),
              flag_reason: flagReason,
            });
          }
        }
      }
    }

    // Category performance
    const sku = skuById.get(s.sku_id);
    const cat = (sku?.category || 'General Stock').trim() || 'General Stock';
    const catRow = categoryMap.get(cat) || { category: cat, units_sold: 0, net_revenue: 0 };
    catRow.units_sold += sign * Math.abs(Number(s.qty || 0));
    catRow.net_revenue += rev;
    categoryMap.set(cat, catRow);
  }

  // Debt collections today / in active shift/date range (deduped by repayment id)
  let debtCash = 0;
  let debtMpesa = 0;
  let debtBank = 0;
  let debtCard = 0;
  let debtWallet = 0;
  const seenRepayIds = new Set<string>();
  const debtSource = allSalesForDebtCollections || sales;
  const shiftStartDate = shift?.opened_at ? shift.opened_at.slice(0, 10) : null;
  const shiftEndDate = shift?.closed_at ? shift.closed_at.slice(0, 10) : null;

  for (const s of debtSource) {
    for (const rep of s.credit_payments || []) {
      if (!rep || !rep.id || seenRepayIds.has(rep.id)) continue;
      const repDate = String(rep.date || '').slice(0, 10);
      if (startIso && repDate < startIso) continue;
      if (endIso && repDate > endIso) continue;
      if (shift && shiftStartDate && repDate < shiftStartDate) continue;
      if (shift && shiftEndDate && repDate > shiftEndDate) continue;
      seenRepayIds.add(rep.id);
      const amt = Math.max(0, Number(rep.amount || 0));
      if (rep.method === 'cash') debtCash += amt;
      else if (rep.method === 'mpesa') debtMpesa += amt;
      else if (rep.method === 'bank_transfer') debtBank += amt;
      else if (rep.method === 'card') debtCard += amt;
      else if (rep.method === 'wallet_qr') debtWallet += amt;
    }
  }
  const debtTotal = roundHalfUp2(debtCash + debtMpesa + debtBank + debtCard + debtWallet);

  const grossSalesInclVat = roundHalfUp2(positiveLineTotals + discountsGiven);
  const netSalesInclVat = shiftSummary.totalRevenue;
  const expectedTotalCollections = roundHalfUp2(
    netSalesInclVat - shiftSummary.creditTotal + debtTotal
  );

  // Till cash drawer movements
  let floatTopups = 0;
  let payoutExpenses = 0;
  let safeDrops = 0;
  for (const m of shiftMovements) {
    const amt = Math.max(0, Number(m.amount_kes || 0));
    if (m.type === 'FLOAT_TOPUP') floatTopups += amt;
    else if (m.type === 'PAYOUT_EXPENSE') payoutExpenses += amt;
    else if (m.type === 'SAFE_DROP') safeDrops += amt;
  }

  const openingFloat = shift ? Math.max(0, Number(shift.opening_float_kes || 0)) : 0;
  const expectedCashInDrawer = roundHalfUp2(
    openingFloat +
      shiftSummary.cashTotal +
      debtCash +
      floatTopups -
      payoutExpenses -
      safeDrops
  );
  const declaredCash =
    shift && shift.status === 'CLOSED' && shift.declared_cash_kes != null
      ? roundHalfUp2(Number(shift.declared_cash_kes))
      : null;
  const cashVariance =
    declaredCash != null ? roundHalfUp2(declaredCash - expectedCashInDrawer) : null;
  const varianceStatus: ElaborateZReportSummary['cash_drawer']['variance_status'] =
    cashVariance == null
      ? 'OPEN'
      : Math.abs(cashVariance) < 0.01
        ? 'BALANCED'
        : cashVariance > 0
          ? 'OVER'
          : 'SHORT';

  // Loss prevention metrics
  let voidCount = 0;
  let voidTotal = 0;
  let cartRemovalCount = 0;
  let cartRemovalTotal = 0;
  let priceOverrideCount = 0;
  let priceOverrideDelta = 0;
  let noSaleDrawerOpens = 0;
  for (const ev of shiftAuditEvents) {
    if (ev.event_type === 'SALE_VOIDED') {
      voidCount += 1;
      voidTotal += Math.abs(Number(ev.original_amount ?? ev.delta_amount ?? 0));
    } else if (ev.event_type === 'CART_LINE_REMOVED') {
      cartRemovalCount += 1;
      cartRemovalTotal += Math.abs(Number(ev.original_amount ?? ev.delta_amount ?? 0));
    } else if (ev.event_type === 'PRICE_OVERRIDE') {
      priceOverrideCount += 1;
      priceOverrideDelta += Math.abs(Number(ev.delta_amount || 0));
    } else if (ev.event_type === 'NO_SALE_DRAWER_OPEN') {
      noSaleDrawerOpens += 1;
    }
  }

  const positiveCategoryRev = Array.from(categoryMap.values()).reduce(
    (acc, r) => acc + Math.max(0, r.net_revenue),
    0
  );
  const categoryPerformance: CategoryPerformanceRow[] = Array.from(categoryMap.values())
    .sort((a, b) => b.net_revenue - a.net_revenue)
    .slice(0, 5)
    .map((r) => ({
      category: r.category,
      units_sold: roundHalfUp2(r.units_sold),
      net_revenue: roundHalfUp2(r.net_revenue),
      share_pct:
        positiveCategoryRev > 0
          ? Math.round((Math.max(0, r.net_revenue) / positiveCategoryRev) * 1000) / 10
          : 0,
    }));

  const unclaimedItems = unclaimedMpesaPool.filter((tx) => tx.status === 'UNCLAIMED');
  const unclaimedTotal = roundHalfUp2(
    unclaimedItems.reduce((acc, tx) => acc + Math.max(0, Number(tx.amount || 0)), 0)
  );

  const activeCashiers = (shiftSummary.cashierBreakdown || []).map((c) => c.cashier_name);
  const resolvedRangeLabel =
    rangeLabel ||
    (shift
      ? `${shift.opened_at.slice(0, 16).replace('T', ' ')} -> ${
          shift.closed_at ? shift.closed_at.slice(0, 16).replace('T', ' ') : 'Active'
        }`
      : `${startIso || 'All'} to ${endIso || 'All'}`);

  return {
    report_type: reportType,
    z_report_seq: shift?.z_report_seq || (reportType === 'Z' ? 'Z-SUMMARY' : 'X-LIVE'),
    register_name: shift?.register_name || 'All Counters (Combined)',
    range_label: resolvedRangeLabel,
    opened_at: shift?.opened_at,
    closed_at: shift?.closed_at,
    opened_by: shift?.opened_by_name,
    closed_by: shift?.closed_by_name,
    verified_by: shift?.verified_by_name,
    printed_by: printedBy,
    active_cashiers: activeCashiers,
    waterfall: {
      gross_sales_incl_vat: grossSalesInclVat,
      discounts_given: roundHalfUp2(discountsGiven),
      credit_notes_issued: roundHalfUp2(shiftSummary.creditNotesTotal),
      net_sales_incl_vat: netSalesInclVat,
      credit_sales_on_account: shiftSummary.creditTotal,
      debt_collections_cash: roundHalfUp2(debtCash),
      debt_collections_mpesa: roundHalfUp2(debtMpesa),
      debt_collections_bank: roundHalfUp2(debtBank),
      debt_collections_card: roundHalfUp2(debtCard),
      debt_collections_wallet: roundHalfUp2(debtWallet),
      debt_collections_total: debtTotal,
      expected_total_collections: expectedTotalCollections,
    },
    cash_drawer: {
      opening_float: roundHalfUp2(openingFloat),
      cash_sales_net: shiftSummary.cashTotal,
      cash_debt_collections: roundHalfUp2(debtCash),
      float_topups: roundHalfUp2(floatTopups),
      payout_expenses: roundHalfUp2(payoutExpenses),
      safe_drops: roundHalfUp2(safeDrops),
      expected_cash_in_drawer: expectedCashInDrawer,
      declared_cash: declaredCash,
      cash_variance: cashVariance,
      variance_status: varianceStatus,
      denominations: shift?.denominations,
    },
    digital_audit: {
      mpesa_daraja_auto: roundHalfUp2(mpesaDarajaAuto),
      mpesa_manual_til: roundHalfUp2(mpesaManualTill),
      wallet_qr_total: shiftSummary.walletQrTotal,
      mpesa_unclaimed_pool_count: unclaimedItems.length,
      mpesa_unclaimed_pool_total: unclaimedTotal,
      card_acquirers: Array.from(cardAcqMap.values()).map((r) => ({
        acquirer: r.acquirer,
        auto_total: roundHalfUp2(r.auto_total),
        manual_total: roundHalfUp2(r.manual_total),
        total: roundHalfUp2(r.total),
        tx_count: r.receipts.size,
      })),
      bank_rails: Array.from(bankRailMap.values()).map((r) => ({
        channel: r.channel,
        verified_total: roundHalfUp2(r.verified_total),
        pending_total: roundHalfUp2(r.pending_total),
        tx_count: r.receipts.size,
      })),
    },
    manual_audit_entries: Array.from(manualReceiptMap.values()),
    unclaimed_mpesa_items: unclaimedItems.slice(0, 15),
    kra_tax: {
      ...bizSummary.tax,
      b2b_pin_invoice_count: b2bReceiptIds.size,
      b2b_pin_invoice_total: roundHalfUp2(b2bPinInvoiceTotal),
    },
    loss_prevention: {
      void_count: voidCount,
      void_total: roundHalfUp2(voidTotal),
      credit_note_count: creditNoteCountSet.size,
      credit_note_total: roundHalfUp2(shiftSummary.creditNotesTotal),
      cart_removal_count: cartRemovalCount,
      cart_removal_total: roundHalfUp2(cartRemovalTotal),
      price_override_count: priceOverrideCount,
      price_override_delta: roundHalfUp2(priceOverrideDelta),
      manual_discount_total: roundHalfUp2(discountsGiven),
      no_sale_drawer_opens: noSaleDrawerOpens,
      recent_events: shiftAuditEvents.slice(0, 20),
    },
    category_performance: categoryPerformance,
    low_stock_sku_count: bizSummary.low_stock_count,
    profitability: {
      cogs_total: bizSummary.cogs_total,
      gross_profit: bizSummary.gross_profit,
      gross_margin_pct: bizSummary.margin_pct,
      post_tax_net_profit: bizSummary.tax.net_profit_post_tax,
    },
    movements: shiftMovements,
    shift_summary: shiftSummary,
  };
}

export function formatZReportWhatsAppDigest(
  shopName: string,
  report: ElaborateZReportSummary,
  options?: { hideProfit?: boolean }
): string {
  const wf = report.waterfall;
  const cd = report.cash_drawer;
  const lp = report.loss_prevention;
  const lines = [
    `*${shopName} — ${report.report_type === 'Z' ? 'END-OF-DAY Z-REPORT' : 'MID-SHIFT X-REPORT'} (${report.z_report_seq})*`,
    `Register: ${report.register_name}`,
    `Period: ${report.range_label}`,
    ...(report.active_cashiers.length > 0
      ? [`Cashiers: ${report.active_cashiers.join(', ')}`]
      : []),
    '',
    '*1. SALES WATERFALL*',
    `Gross Sales: ${formatMoney(wf.gross_sales_incl_vat)}`,
    ...(wf.discounts_given > 0 ? [`Less Discounts: -${formatMoney(wf.discounts_given)}`] : []),
    ...(wf.credit_notes_issued > 0 ? [`Less Returns/CN: -${formatMoney(wf.credit_notes_issued)}`] : []),
    `Net Sales: *${formatMoney(wf.net_sales_incl_vat)}*`,
    `Credit Given (02): -${formatMoney(wf.credit_sales_on_account)}`,
    ...(wf.debt_collections_total > 0
      ? [`Debt Collections In: +${formatMoney(wf.debt_collections_total)}`]
      : []),
    `Expected Collections: *${formatMoney(wf.expected_total_collections)}*`,
    '',
    '*2. CASH DRAWER RECONCILIATION*',
    `Float: ${formatMoney(cd.opening_float)} | Cash Sales: ${formatMoney(cd.cash_sales_net)}`,
    ...(cd.payout_expenses > 0 || cd.safe_drops > 0
      ? [`Payouts: -${formatMoney(cd.payout_expenses)} | Safe Drops: -${formatMoney(cd.safe_drops)}`]
      : []),
    `Expected Cash: *${formatMoney(cd.expected_cash_in_drawer)}*`,
    ...(cd.declared_cash != null
      ? [
          `Declared Cash: *${formatMoney(cd.declared_cash)}*`,
          `Variance: *${
            cd.variance_status === 'BALANCED'
              ? 'Ksh 0 (BALANCED)'
              : `${cd.cash_variance && cd.cash_variance > 0 ? '+' : ''}${formatMoney(cd.cash_variance || 0)} (${cd.variance_status})`
          }*`,
        ]
      : ['Status: Shift Still Open (X-Report)']),
    '',
    '*3. DIGITAL & BANK TOTALS*',
    `M-Pesa (Auto STK/C2B): ${formatMoney(report.digital_audit.mpesa_daraja_auto)}`,
    `M-Pesa (Manual Ref*): ${formatMoney(report.digital_audit.mpesa_manual_til)}`,
    `Wallets & QR: ${formatMoney(report.digital_audit.wallet_qr_total)}`,
    `Bank Card PDQ: ${formatMoney(report.shift_summary.cardTotal)}`,
    `Bank Transfer (06): ${formatMoney(report.shift_summary.bankTransferTotal)}`,
    ...(report.manual_audit_entries.length > 0
      ? [`Manual/Pending Entries to Verify (*): ${report.manual_audit_entries.length}`]
      : []),
    ...(report.digital_audit.mpesa_unclaimed_pool_count > 0
      ? [
          `Unclaimed M-Pesa Pool: ${report.digital_audit.mpesa_unclaimed_pool_count} tx (${formatMoney(report.digital_audit.mpesa_unclaimed_pool_total)})`,
        ]
      : []),
    '',
    '*4. KRA eTIMS & LOSS PREVENTION*',
    `Output VAT: ${formatMoney(report.kra_tax.output_vat_total)} | Fiscalized: ${report.kra_tax.fiscalized_count} | Queued: ${report.kra_tax.queued_fiscal_count}`,
    `Voids: ${lp.void_count} | Cart Removals: ${lp.cart_removal_count} | Price Overrides: ${lp.price_override_count} | No-Sale Opens: ${lp.no_sale_drawer_opens}`,
    ...(!options?.hideProfit
      ? [
          '',
          `Gross Profit: *${formatMoney(report.profitability.gross_profit)}* (${report.profitability.gross_margin_pct.toFixed(1)}%) | Low Stock SKUs: ${report.low_stock_sku_count}`,
        ]
      : []),
  ];
  return lines.join('\n');
}

export function sanitizeDenominations(raw: unknown): CashDenominations | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const d = raw as Record<string, unknown>;
  const cleanCount = (val: unknown) => {
    const n = Number(val ?? 0);
    return Number.isFinite(n) && n > 0 ? Math.min(100_000, Math.floor(n)) : 0;
  };
  const coins = Number(d.coins_kes ?? 0);
  return {
    kes_1000: cleanCount(d.kes_1000),
    kes_500: cleanCount(d.kes_500),
    kes_200: cleanCount(d.kes_200),
    kes_100: cleanCount(d.kes_100),
    kes_50: cleanCount(d.kes_50),
    coins_kes: Number.isFinite(coins) && coins > 0 ? roundHalfUp2(Math.min(500_000, coins)) : 0,
  };
}

export function sanitizeAuditEventsInput(
  rawList: unknown,
  defaults: {
    shiftId?: string;
    staffId?: string;
    staffName: string;
    nowIso: string;
    makeId: () => string;
  }
): PosAuditEvent[] {
  if (!Array.isArray(rawList) || rawList.length === 0) return [];
  const allowed = new Set<PosAuditEvent['event_type']>([
    'SALE_VOIDED',
    'CART_LINE_REMOVED',
    'PRICE_OVERRIDE',
    'MANUAL_DISCOUNT',
    'NO_SALE_DRAWER_OPEN',
  ]);
  const out: PosAuditEvent[] = [];
  for (const raw of rawList.slice(0, 40)) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const et = String(r.event_type || '').trim() as PosAuditEvent['event_type'];
    if (!allowed.has(et)) continue;
    const orig = r.original_amount != null && Number.isFinite(Number(r.original_amount))
      ? roundHalfUp2(Number(r.original_amount))
      : undefined;
    const adj = r.adjusted_amount != null && Number.isFinite(Number(r.adjusted_amount))
      ? roundHalfUp2(Number(r.adjusted_amount))
      : undefined;
    const delta = r.delta_amount != null && Number.isFinite(Number(r.delta_amount))
      ? roundHalfUp2(Number(r.delta_amount))
      : orig != null && adj != null
        ? roundHalfUp2(orig - adj)
        : undefined;
    out.push({
      id: String(r.id || '').trim().slice(0, 40) || defaults.makeId(),
      ...(String(r.shift_id || defaults.shiftId || '').trim()
        ? { shift_id: String(r.shift_id || defaults.shiftId).trim().slice(0, 48) }
        : {}),
      event_type: et,
      ...(typeof r.sku_id === 'string' && r.sku_id.trim() ? { sku_id: r.sku_id.trim().slice(0, 48) } : {}),
      ...(typeof r.sku_name === 'string' && r.sku_name.trim() ? { sku_name: r.sku_name.trim().slice(0, 100) } : {}),
      ...(r.qty != null && Number.isFinite(Number(r.qty)) ? { qty: Number(r.qty) } : {}),
      ...(orig != null ? { original_amount: orig } : {}),
      ...(adj != null ? { adjusted_amount: adj } : {}),
      ...(delta != null ? { delta_amount: delta } : {}),
      ...(typeof r.receipt_no === 'string' && r.receipt_no.trim() ? { receipt_no: r.receipt_no.trim().slice(0, 48) } : {}),
      ...(typeof r.reason === 'string' && r.reason.trim() ? { reason: r.reason.trim().slice(0, 140) } : {}),
      ...(String(r.staff_id || defaults.staffId || '').trim()
        ? { staff_id: String(r.staff_id || defaults.staffId).trim().slice(0, 48) }
        : {}),
      staff_name: String(r.staff_name || defaults.staffName || 'Owner / Manager').trim().slice(0, 60),
      created_at:
        typeof r.created_at === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(r.created_at)
          ? r.created_at.slice(0, 32)
          : defaults.nowIso,
    });
  }
  return out;
}

/**
 * Relative stock threshold bucket:
 *  0 = Out of Stock (buffered <= 0)
 *  1 = Low Stock (< 10 or <= reorderLevel)
 *  2 = In Stock (>= 10 and > reorderLevel)
 */
export function computePublicStockThreshold(
  unitsRemaining: number,
  reorderLevel?: number | null,
  safetyBuffer?: number | null
): StockThresholdLevel {
  const buffered = computeBufferedPublicUnits(unitsRemaining, safetyBuffer);
  if (buffered <= 0) return 0;
  const reorder = Number.isFinite(Number(reorderLevel)) ? Math.max(0, Number(reorderLevel)) : 5;
  if (buffered < 10 || buffered <= reorder) return 1;
  return 2;
}

export function shouldSkipRelativeListingWrite(
  prevUnits: number,
  nextUnits: number,
  reorderLevel?: number | null,
  safetyBuffer?: number | null,
  stockDisplayMode: StockDisplayMode = 'relative'
): boolean {
  if (stockDisplayMode !== 'relative') return false;
  const prevBucket = computePublicStockThreshold(prevUnits, reorderLevel, safetyBuffer);
  const nextBucket = computePublicStockThreshold(nextUnits, reorderLevel, safetyBuffer);
  return prevBucket === nextBucket;
}

function tokenizeBasketName(text: string): string[] {
  return normalizeProductNameKey(text)
    .split(/\s+/)
    .filter((t) => t.length >= 2);
}

function scoreListingMatchForDemand(demand: BasketTripDemandItem, listing: VendorListing): number {
  const dKey = normalizeProductNameKey(demand.product);
  const lKey = normalizeProductNameKey(listing.product);
  if (!dKey || !lKey) return 0;
  if (dKey === lKey) return 100;
  if (lKey.includes(dKey) || dKey.includes(lKey)) return 85;
  const dTokens = tokenizeBasketName(demand.product);
  const lTokens = new Set(tokenizeBasketName(`${listing.product} ${listing.brand || ''}`));
  if (dTokens.length === 0) return 0;
  let hits = 0;
  for (const tok of dTokens) {
    if (lTokens.has(tok)) hits += 1;
  }
  const ratio = hits / dTokens.length;
  if (hits >= 1 && ratio >= 0.5) {
    return Math.round(ratio * 75);
  }
  return 0;
}

export function optimizeConsumerBasket(params: {
  tripItems: BasketTripDemandItem[];
  vendorListings: VendorListing[];
  consumerLocation?: ConsumerLocationPreference | null;
  maxDistanceKm?: number;
  limit?: number;
}): BasketOptimizeResponse {
  const demandItems = (params.tripItems || []).filter((i) => i && String(i.product || '').trim());
  if (demandItems.length === 0) {
    return { ok: true, total_requested: 0, options: [] };
  }

  // Group visible in-stock listings by vendor
  const byVendor = new Map<
    string,
    {
      vendor_uid: string;
      shop_name: string;
      town: string;
      county: string;
      distanceKm: number | null;
      listings: Array<{ listing: VendorListing; effectivePrice: number; stockBadge: string }>;
    }
  >();

  // Compute baseline highest/est price per demand item index for savings benchmark
  const baselinePrices = demandItems.map((d) => {
    const qty = Math.max(1, Number(d.qty || 1));
    const est = Number(d.est_price || 0);
    return est > 0 ? est * qty : 0;
  });

  const matchedMaxLinePrice = demandItems.map(() => 0);

  for (const listing of params.vendorListings || []) {
    const available = computeBufferedPublicUnits(listing.units_remaining, 0);
    if (available <= 0) continue;
    const vis = canShopperSeeFullPrice(listing, params.consumerLocation || null);
    if (!vis.visible || vis.displayPrice == null || vis.displayPrice <= 0) continue;
    const dist =
      vis.distanceKm ??
      (params.consumerLocation?.county
        ? estimateDistanceBetweenLocationsKm(params.consumerLocation, {
            county: listing.county,
            town: listing.town,
            lat: listing.lat,
            lng: listing.lng,
          })
        : null);
    if (
      typeof params.maxDistanceKm === 'number' &&
      params.maxDistanceKm > 0 &&
      dist !== null &&
      dist > params.maxDistanceKm
    ) {
      continue;
    }

    const badge = getStockAvailabilityBadge(
      listing.units_remaining,
      listing.initial_stock,
      listing.stock_display_mode || 'exact'
    ).label;

    const existing = byVendor.get(listing.vendor_uid) || {
      vendor_uid: listing.vendor_uid,
      shop_name: listing.shop_name,
      town: listing.town,
      county: listing.county,
      distanceKm: dist,
      listings: [],
    };
    existing.listings.push({
      listing,
      effectivePrice: vis.displayPrice,
      stockBadge: badge,
    });
    byVendor.set(listing.vendor_uid, existing);
  }

  // Best match per vendor per demand item
  const vendorBestMatches = new Map<
    string,
    Array<{ line: BasketStoreMatchLine; score: number } | null>
  >();

  for (const [vendorUid, store] of byVendor.entries()) {
    const rowMatches: Array<{ line: BasketStoreMatchLine; score: number } | null> = [];
    demandItems.forEach((d, idx) => {
      let best: { line: BasketStoreMatchLine; score: number } | null = null;
      const qty = Math.max(1, Number(d.qty || 1));
      for (const cand of store.listings) {
        const sc = scoreListingMatchForDemand(d, cand.listing);
        if (sc <= 0) continue;
        const lineTotal = roundHalfUp2(cand.effectivePrice * qty);
        if (
          !best ||
          sc > best.score ||
          (sc === best.score && lineTotal < best.line.line_total)
        ) {
          best = {
            score: sc,
            line: {
              demand_product: d.product,
              qty,
              unit: cand.listing.unit || d.unit || 'unit(s)',
              matched_listing_id: cand.listing.id,
              matched_product: cand.listing.product,
              unit_price: cand.effectivePrice,
              line_total: lineTotal,
              in_stock: true,
              stock_badge: cand.stockBadge,
            },
          };
        }
      }
      if (best && best.line.line_total > matchedMaxLinePrice[idx]) {
        matchedMaxLinePrice[idx] = best.line.line_total;
      }
      rowMatches.push(best);
    });
    if (rowMatches.some((m) => m !== null)) {
      vendorBestMatches.set(vendorUid, rowMatches);
    }
  }

  const singleOptions: BasketStoreOption[] = [];
  const vendorsList = Array.from(byVendor.values()).filter((s) => vendorBestMatches.has(s.vendor_uid));

  for (const store of vendorsList) {
    const matches = vendorBestMatches.get(store.vendor_uid)!;
    const lines: BasketStoreMatchLine[] = [];
    const missing: string[] = [];
    let totalKes = 0;
    let baselineForMatched = 0;
    demandItems.forEach((d, idx) => {
      const m = matches[idx];
      if (m) {
        lines.push(m.line);
        totalKes += m.line.line_total;
        const b = baselinePrices[idx] > 0 ? baselinePrices[idx] : matchedMaxLinePrice[idx];
        baselineForMatched += b;
      } else {
        missing.push(d.product);
      }
    });
    const matchedCount = lines.length;
    if (matchedCount === 0) continue;
    singleOptions.push({
      rank: 0,
      mode: 'single_store',
      primary_vendor_uid: store.vendor_uid,
      primary_shop_name: store.shop_name,
      primary_town: store.town,
      primary_county: store.county,
      matched_count: matchedCount,
      total_requested: demandItems.length,
      coverage_pct: Math.round((matchedCount / demandItems.length) * 100),
      missing_items: missing,
      estimated_total_kes: roundHalfUp2(totalKes),
      baseline_savings_kes: roundHalfUp2(Math.max(0, baselineForMatched - totalKes)),
      distance_km: store.distanceKm,
      lines,
    });
  }

  // Sort single stores: higher coverage -> lower price -> nearer distance
  singleOptions.sort((a, b) => {
    if (b.matched_count !== a.matched_count) return b.matched_count - a.matched_count;
    if (a.estimated_total_kes !== b.estimated_total_kes) {
      return a.estimated_total_kes - b.estimated_total_kes;
    }
    return (a.distance_km ?? 9999) - (b.distance_km ?? 9999);
  });

  // Check top pairs for 2-store split optimization when >1 items requested and >=2 stores matched
  const splitOptions: BasketStoreOption[] = [];
  const topCandidates = vendorsList.slice(0, 12);
  if (demandItems.length > 1 && topCandidates.length >= 2) {
    for (let i = 0; i < topCandidates.length; i += 1) {
      for (let j = i + 1; j < topCandidates.length; j += 1) {
        const sA = topCandidates[i];
        const sB = topCandidates[j];
        const mA = vendorBestMatches.get(sA.vendor_uid)!;
        const mB = vendorBestMatches.get(sB.vendor_uid)!;
        const lines: BasketStoreMatchLine[] = [];
        const missing: string[] = [];
        let totalKes = 0;
        let baselineForMatched = 0;
        let fromA = 0;
        let fromB = 0;
        demandItems.forEach((d, idx) => {
          const a = mA[idx];
          const b = mB[idx];
          const chosen =
            a && b
              ? a.line.line_total <= b.line.line_total
                ? { m: a, src: 'A' as const }
                : { m: b, src: 'B' as const }
              : a
                ? { m: a, src: 'A' as const }
                : b
                  ? { m: b, src: 'B' as const }
                  : null;
          if (chosen) {
            lines.push(chosen.m.line);
            totalKes += chosen.m.line.line_total;
            const base = baselinePrices[idx] > 0 ? baselinePrices[idx] : matchedMaxLinePrice[idx];
            baselineForMatched += base;
            if (chosen.src === 'A') fromA += 1;
            else fromB += 1;
          } else {
            missing.push(d.product);
          }
        });
        if (fromA === 0 || fromB === 0) continue; // not an actual split improvement
        const primary = fromA >= fromB ? sA : sB;
        const secondary = fromA >= fromB ? sB : sA;
        splitOptions.push({
          rank: 0,
          mode: 'two_store_split',
          primary_vendor_uid: primary.vendor_uid,
          primary_shop_name: primary.shop_name,
          primary_town: primary.town,
          primary_county: primary.county,
          secondary_vendor_uid: secondary.vendor_uid,
          secondary_shop_name: secondary.shop_name,
          secondary_town: secondary.town,
          matched_count: lines.length,
          total_requested: demandItems.length,
          coverage_pct: Math.round((lines.length / demandItems.length) * 100),
          missing_items: missing,
          estimated_total_kes: roundHalfUp2(totalKes),
          baseline_savings_kes: roundHalfUp2(Math.max(0, baselineForMatched - totalKes)),
          distance_km: primary.distanceKm,
          lines,
        });
      }
    }
  }

  splitOptions.sort((a, b) => {
    if (b.matched_count !== a.matched_count) return b.matched_count - a.matched_count;
    return a.estimated_total_kes - b.estimated_total_kes;
  });

  const combined: BasketStoreOption[] = [
    ...singleOptions.slice(0, 4),
    ...splitOptions.slice(0, 3),
  ]
    .sort((a, b) => {
      if (b.matched_count !== a.matched_count) return b.matched_count - a.matched_count;
      if (a.estimated_total_kes !== b.estimated_total_kes) {
        return a.estimated_total_kes - b.estimated_total_kes;
      }
      return a.mode === 'single_store' ? -1 : 1;
    })
    .slice(0, Math.max(1, params.limit || 6))
    .map((opt, idx) => ({ ...opt, rank: idx + 1 }));

  return {
    ok: true,
    total_requested: demandItems.length,
    options: combined,
  };
}





