import { CADENCE_DAYS, NO_DEPLETE_CATEGORIES, NO_DEPLETE_NAMES } from './syncCore.ts';
import type {
  HouseholdData,
  MarketPriceEntry,
  PersonalPlan,
  Product,
  Purchase,
  ShiftPaymentSummary,
  SkuIntelligence,
  SponsoredAd,
  StatementResult,
  StatementRow,
  StockDisplayMode,
  SubscriptionFrequency,
  SubscriptionRecord,
  VendorListing,
  VendorRestockPurchase,
  VendorSale,
  VendorSku,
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
  today = new Date()
) {
  const thisMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  let totalSpent = 0;
  const spendByCategory: Record<string, number> = {};
  for (const r of restocks) {
    const cost = Number(r.total_cost || Number(r.qty || 0) * Number(r.unit_cost || 0));
    if (Number.isFinite(cost) && cost >= 0) {
      totalSpent += cost;
      const cat = r.category || 'Inventory';
      spendByCategory[cat] = (spendByCategory[cat] || 0) + cost;
    }
  }

  let revenueTotal = 0;
  let revenueMonth = 0;
  let cogsTotal = 0;
  for (const s of sales) {
    const rev = Number(s.total || Number(s.qty || 0) * Number(s.unit_price || 0));
    const cogs = Number(s.qty || 0) * Number(s.cost_price || 0);
    revenueTotal += Number.isFinite(rev) ? rev : 0;
    cogsTotal += Number.isFinite(cogs) ? cogs : 0;
    if ((s.date || '').startsWith(thisMonth)) {
      revenueMonth += Number.isFinite(rev) ? rev : 0;
    }
  }

  const grossProfit = revenueTotal - cogsTotal;
  const marginPct = revenueTotal > 0 ? Math.round((grossProfit / revenueTotal) * 1000) / 10 : 0;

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
  };
}

export function isAdLive(ad: SponsoredAd): boolean {
  if (!ad.active) return false;
  return ad.status !== 'unpaid' && ad.status !== 'suspended' && ad.status !== 'paused';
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
  for (const m of marketPrices) {
    const key = normalizeProductNameKey(m.product);
    if (!key) continue;
    const qty = Math.max(1, Number(m.qty || 1));
    const unitVal = Number(m.price || 0) / qty;
    if (unitVal > 0) {
      marketUnitPricesByName.set(key, [...(marketUnitPricesByName.get(key) || []), unitVal]);
    }
  }
  for (const v of vendorListings) {
    const key = normalizeProductNameKey(v.product);
    if (!key) continue;
    const price = Number(v.price || 0);
    if (price > 0) {
      marketUnitPricesByName.set(key, [...(marketUnitPricesByName.get(key) || []), price]);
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
    let benchmarkSamples = marketUnitPricesByName.get(skuKey) || [];
    if (benchmarkSamples.length === 0 && skuKey) {
      for (const [k, vals] of marketUnitPricesByName.entries()) {
        if (k.includes(skuKey) || skuKey.includes(k)) {
          benchmarkSamples = [...benchmarkSamples, ...vals];
        }
      }
    }
    const marketAvgPrice =
      benchmarkSamples.length > 0
        ? Math.round((benchmarkSamples.reduce((a, b) => a + b, 0) / benchmarkSamples.length) * 100) / 100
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
  let creditTotal = 0;
  let splitTotal = 0;
  let totalRevenue = 0;
  let unpaidCreditCount = 0;

  for (const s of sales) {
    const rev = Number(s.total || Number(s.qty || 0) * Number(s.unit_price || 0));
    totalRevenue += rev;
    const method = s.payment_method || (s.channel === 'pos' ? 'mpesa' : 'cash');
    if (method === 'mpesa') {
      mpesaTotal += rev;
    } else if (method === 'credit') {
      creditTotal += rev;
      if (s.paid === false) unpaidCreditCount += 1;
    } else if (method === 'split') {
      splitTotal += rev;
      const c = Number(s.cash_amount || 0);
      const m = Number(s.mpesa_amount || 0);
      if (c + m > 0) {
        cashTotal += c;
        mpesaTotal += m;
      } else {
        cashTotal += rev / 2;
        mpesaTotal += rev / 2;
      }
    } else {
      cashTotal += rev;
    }
  }

  return {
    cashTotal: Math.round(cashTotal * 100) / 100,
    mpesaTotal: Math.round(mpesaTotal * 100) / 100,
    creditTotal: Math.round(creditTotal * 100) / 100,
    splitTotal: Math.round(splitTotal * 100) / 100,
    totalRevenue: Math.round(totalRevenue * 100) / 100,
    saleCount: sales.length,
    unpaidCreditCount,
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
  mode: StockDisplayMode = 'exact'
): StockAvailabilityBadge {
  const available = Number.isFinite(unitsRemaining) ? Math.max(0, unitsRemaining) : 0;

  if (available <= 0) {
    return {
      tier: 'out',
      label: 'Out of Stock',
      badgeClass: 'bg-slate-100 text-slate-600 border border-slate-200',
    };
  }

  if (mode !== 'relative') {
    return {
      tier: 'exact',
      label: `Stock left: ${formatQty(available)}`,
      badgeClass: 'bg-[#ECF9F0] text-[#248F3B] border border-[#BCE6C6]',
    };
  }

  // Hybrid Relative Tier Rules (evaluated strictly top-to-bottom):
  // 1. Tier 3 — Critical (available_stock < 10 and > 0): priority over percentages
  if (available < 10) {
    return {
      tier: 'critical',
      label: `Only ${formatQty(available)} left`,
      badgeClass: 'bg-gradient-to-r from-red-50 to-orange-50 text-red-700 border border-red-200',
    };
  }

  // 2. Tier 2 — Moderate (available_stock >= 10 AND available_stock / initial_stock <= 0.25)
  const rawInit = Number(initialStock ?? 0);
  const base = Number.isFinite(rawInit) && rawInit > 0 ? Math.max(rawInit, available) : available;
  if (available / base <= 0.25) {
    return {
      tier: 'moderate',
      label: 'Low Stock',
      badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
    };
  }

  // 3. Tier 1 — Healthy (available_stock >= 10 AND available_stock / initial_stock > 0.25)
  return {
    tier: 'healthy',
    label: 'In Stock',
    badgeClass: 'bg-[#ECF9F0] text-[#248F3B] border border-[#BCE6C6]',
  };
}

