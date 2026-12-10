import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { JournalEntryRecord, JournalLineInput } from '../types.ts';
import type {
  FashionCertificateRecord,
  FashionCollectionRecord,
  FashionCustomOrderRecord,
  FashionHighValueAdjustmentRecord,
  FashionMarkdownScheduleRecord,
  FashionPolicyRuleKey,
  FashionPolicyRuleRecord,
  FashionRepairRecord,
  FashionReportsSummary,
  FashionReservationRecord,
  FashionSkuSpecRecord,
  FashionValuationRecord,
  FashionVariantLocationStockRecord,
  FashionVariantSaleRecord,
  FashionVariantSummaryRecord,
} from './types.ts';

export const MAX_GRID_CELLS_PER_BATCH = 200;

function roundMinor(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round(val);
}

function minorToKes(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function resolvePaymentAssetAccount(method: string | null | undefined): string {
  const m = String(method || '').trim().toLowerCase();
  if (m === 'mpesa' || m === 'm-pesa' || m === 'till' || m === 'paybill') return '1015';
  if (m === 'bank' || m === 'eft' || m === 'rtgs' || m === 'card' || m === 'pesalink') return '1020';
  if (m === 'credit' || m === 'ar' || m === 'deni') return '1100';
  return '1010';
}

export function resolveEffectiveFashionRule(
  rules: readonly FashionPolicyRuleRecord[],
  ruleKey: FashionPolicyRuleKey,
  asOfDate: string,
  branchId = 'main'
): FashionPolicyRuleRecord | null {
  const cleanDate = String(asOfDate || '').slice(0, 10);
  const candidates = rules
    .filter((r) => {
      if (r.rule_key !== ruleKey) return false;
      if (r.branch_id !== '*' && r.branch_id !== 'main' && r.branch_id !== branchId) return false;
      const from = String(r.effective_from || '').slice(0, 10);
      const to = r.effective_to ? String(r.effective_to).slice(0, 10) : null;
      if (from && cleanDate < from) return false;
      if (to && cleanDate > to) return false;
      return true;
    })
    .sort((a, b) => {
      const aBranchRank = a.branch_id === branchId ? 2 : a.branch_id === 'main' ? 1 : 0;
      const bBranchRank = b.branch_id === branchId ? 2 : b.branch_id === 'main' ? 1 : 0;
      if (bBranchRank !== aBranchRank) return bBranchRank - aBranchRank;
      return b.effective_from.localeCompare(a.effective_from);
    });
  return candidates[0] || null;
}

export interface SizeColourGridCellInput {
  size: string;
  colour: string;
  qty: number;
  price_override_minor?: number | null;
  cost_override_minor?: number | null;
  reorder_level?: number;
  barcode?: string | null;
  variant_code?: string | null;
}

export interface NormalizedGridCell {
  size: string;
  colour: string;
  style: string | null;
  season: string | null;
  variant_code: string;
  barcode: string | null;
  qty: number;
  price_override_minor: number | null;
  cost_override_minor: number | null;
  reorder_level: number;
}

function slugToken(val: string): string {
  const cleaned = val
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'STD';
}

export function buildSizeColourGridCells(input: {
  sku_id: string;
  style?: string | null;
  season?: string | null;
  default_price_override_minor?: number | null;
  default_cost_override_minor?: number | null;
  default_reorder_level?: number;
  cells: readonly SizeColourGridCellInput[];
}): NormalizedGridCell[] {
  const style = input.style ? input.style.trim() || null : null;
  const season = input.season ? input.season.trim() || null : null;
  const seen = new Set<string>();
  const out: NormalizedGridCell[] = [];

  for (const raw of input.cells) {
    if (out.length >= MAX_GRID_CELLS_PER_BATCH) break;
    const size = String(raw.size || '').trim();
    const colour = String(raw.colour || '').trim();
    if (!size && !colour) continue;
    const key = `${size.toLowerCase()}::${colour.toLowerCase()}::${(style || '').toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const qty = Math.max(0, Number(raw.qty || 0));
    const codeParts = [slugToken(input.sku_id).slice(0, 12)];
    if (size) codeParts.push(slugToken(size).slice(0, 10));
    if (colour) codeParts.push(slugToken(colour).slice(0, 10));
    if (style) codeParts.push(slugToken(style).slice(0, 8));
    const variantCode =
      (raw.variant_code && raw.variant_code.trim().slice(0, 48)) ||
      codeParts.join('-').slice(0, 48);

    out.push({
      size: size || 'STD',
      colour: colour || 'STD',
      style,
      season,
      variant_code: variantCode,
      barcode: raw.barcode ? String(raw.barcode).trim().slice(0, 64) || null : null,
      qty: Math.round(qty * 1000) / 1000,
      price_override_minor:
        raw.price_override_minor !== undefined
          ? raw.price_override_minor === null
            ? null
            : Math.max(0, roundMinor(raw.price_override_minor))
          : input.default_price_override_minor ?? null,
      cost_override_minor:
        raw.cost_override_minor !== undefined
          ? raw.cost_override_minor === null
            ? null
            : Math.max(0, roundMinor(raw.cost_override_minor))
          : input.default_cost_override_minor ?? null,
      reorder_level: Math.max(
        0,
        Number(raw.reorder_level ?? input.default_reorder_level ?? 0)
      ),
    });
  }

  return out;
}

export interface MarkdownResolutionResult {
  base_price_minor: number;
  effective_price_minor: number;
  discount_minor: number;
  discount_bps: number;
  is_marked_down: boolean;
  applied_markdown_id: string | null;
  applied_title: string | null;
}

export function resolveEffectiveMarkdownPriceMinor(
  basePriceMinor: number,
  schedules: readonly FashionMarkdownScheduleRecord[],
  ctx: {
    as_of_date: string;
    branch_id?: string;
    variant_id?: string | null;
    sku_id?: string | null;
    collection_id?: string | null;
    max_discount_bps?: number | null;
  }
): MarkdownResolutionResult {
  const base = Math.max(0, roundMinor(basePriceMinor));
  const cleanDate = String(ctx.as_of_date || '').slice(0, 10);
  const branchId = ctx.branch_id || 'main';

  const matching = schedules
    .filter((s) => {
      if (s.status === 'CANCELLED' || s.status === 'ENDED') return false;
      if (s.branch_id !== '*' && s.branch_id !== branchId) return false;
      const from = String(s.effective_from || '').slice(0, 10);
      const to = s.effective_to ? String(s.effective_to).slice(0, 10) : null;
      if (from && cleanDate < from) return false;
      if (to && cleanDate > to) return false;

      if (s.scope_type === 'VARIANT') {
        return Boolean(ctx.variant_id && s.variant_id === ctx.variant_id);
      }
      if (s.scope_type === 'SKU') {
        return Boolean(ctx.sku_id && s.sku_id === ctx.sku_id);
      }
      if (s.scope_type === 'COLLECTION') {
        return Boolean(ctx.collection_id && s.collection_id === ctx.collection_id);
      }
      return false;
    })
    .sort((a, b) => {
      const rank = (sc: FashionMarkdownScheduleRecord) =>
        sc.scope_type === 'VARIANT' ? 3 : sc.scope_type === 'SKU' ? 2 : 1;
      const diffRank = rank(b) - rank(a);
      if (diffRank !== 0) return diffRank;
      return b.effective_from.localeCompare(a.effective_from);
    });

  const best = matching[0];
  if (!best || base <= 0) {
    return {
      base_price_minor: base,
      effective_price_minor: base,
      discount_minor: 0,
      discount_bps: 0,
      is_marked_down: false,
      applied_markdown_id: null,
      applied_title: null,
    };
  }

  let targetPrice = base;
  if (best.markdown_price_minor !== null && best.markdown_price_minor !== undefined) {
    targetPrice = Math.min(base, Math.max(0, roundMinor(best.markdown_price_minor)));
  } else if (best.discount_bps > 0) {
    const clampedBps = Math.min(9500, Math.max(0, roundMinor(best.discount_bps)));
    targetPrice = Math.max(0, roundMinor((base * (10000 - clampedBps)) / 10000));
  }

  if (ctx.max_discount_bps && ctx.max_discount_bps > 0) {
    const floorPrice = Math.max(
      0,
      roundMinor((base * (10000 - Math.min(9500, ctx.max_discount_bps))) / 10000)
    );
    targetPrice = Math.max(targetPrice, floorPrice);
  }

  const discountMinor = Math.max(0, base - targetPrice);
  const actualBps = base > 0 ? Math.round((discountMinor * 10000) / base) : 0;

  return {
    base_price_minor: base,
    effective_price_minor: targetPrice,
    discount_minor: discountMinor,
    discount_bps: actualBps,
    is_marked_down: discountMinor > 0,
    applied_markdown_id: discountMinor > 0 ? best.id : null,
    applied_title: discountMinor > 0 ? best.title : null,
  };
}

export function evaluateHighValueControl(opts: {
  is_high_value_sku: boolean;
  declared_value_minor: number;
  unit_value_minor: number;
  qty_delta: number;
  threshold_minor: number;
}): { requires_approval: boolean; total_value_minor: number; reason: string } {
  const totalValueMinor = Math.abs(
    roundMinor(Math.abs(Number(opts.qty_delta || 0)) * Math.max(0, roundMinor(opts.unit_value_minor)))
  );
  const effectiveThreshold = Math.max(0, roundMinor(opts.threshold_minor));
  if (opts.is_high_value_sku) {
    return {
      requires_approval: true,
      total_value_minor: totalValueMinor,
      reason: 'SKU is flagged as high-value merchandise requiring supervisor approval.',
    };
  }
  if (effectiveThreshold > 0 && opts.declared_value_minor >= effectiveThreshold) {
    return {
      requires_approval: true,
      total_value_minor: totalValueMinor,
      reason: `Declared item value (${opts.declared_value_minor}) meets/exceeds high-value threshold (${effectiveThreshold}).`,
    };
  }
  if (effectiveThreshold > 0 && totalValueMinor >= effectiveThreshold) {
    return {
      requires_approval: true,
      total_value_minor: totalValueMinor,
      reason: `Adjustment value (${totalValueMinor}) meets/exceeds high-value threshold (${effectiveThreshold}).`,
    };
  }
  return {
    requires_approval: false,
    total_value_minor: totalValueMinor,
    reason: 'Below high-value approval threshold.',
  };
}

export function computeFashionReports(input: {
  as_of_date: string;
  collections: readonly FashionCollectionRecord[];
  skuSpecs: readonly FashionSkuSpecRecord[];
  variants: readonly FashionVariantSummaryRecord[];
  locationStocks: readonly FashionVariantLocationStockRecord[];
  markdowns: readonly FashionMarkdownScheduleRecord[];
  variantSales: readonly FashionVariantSaleRecord[];
  certificates: readonly FashionCertificateRecord[];
  customOrders: readonly FashionCustomOrderRecord[];
  repairs: readonly FashionRepairRecord[];
  reservations: readonly FashionReservationRecord[];
  valuations: readonly FashionValuationRecord[];
  highValueAdjustments: readonly FashionHighValueAdjustmentRecord[];
}): FashionReportsSummary {
  const specBySku = new Map<string, FashionSkuSpecRecord>();
  for (const sp of input.skuSpecs) {
    specBySku.set(sp.sku_id, sp);
  }

  const colMap = new Map<
    string,
    {
      collection: FashionCollectionRecord;
      units_on_hand: number;
      units_reserved: number;
      units_sold: number;
      net_revenue_minor: number;
      cogs_minor: number;
    }
  >();

  for (const c of input.collections) {
    colMap.set(c.id, {
      collection: c,
      units_on_hand: 0,
      units_reserved: 0,
      units_sold: 0,
      net_revenue_minor: 0,
      cogs_minor: 0,
    });
  }

  const locReservedByVariant = new Map<string, number>();
  const locSummaryMap = new Map<
    string,
    {
      branch_id: string;
      warehouse_id: string;
      location_label: string;
      variant_ids: Set<string>;
      total_on_hand: number;
      total_reserved: number;
    }
  >();

  for (const loc of input.locationStocks) {
    locReservedByVariant.set(
      loc.variant_id,
      (locReservedByVariant.get(loc.variant_id) || 0) + Number(loc.qty_reserved || 0)
    );
    const key = `${loc.branch_id}::${loc.warehouse_id}`;
    const entry = locSummaryMap.get(key) || {
      branch_id: loc.branch_id,
      warehouse_id: loc.warehouse_id,
      location_label: loc.location_label || loc.branch_id,
      variant_ids: new Set<string>(),
      total_on_hand: 0,
      total_reserved: 0,
    };
    entry.variant_ids.add(loc.variant_id);
    entry.total_on_hand += Number(loc.qty_on_hand || 0);
    entry.total_reserved += Number(loc.qty_reserved || 0);
    locSummaryMap.set(key, entry);
  }

  const sizeColourMap = new Map<
    string,
    {
      size: string;
      colour: string;
      variant_ids: Set<string>;
      units_on_hand: number;
      units_sold: number;
      net_revenue_minor: number;
    }
  >();

  const sizeCurveMap = new Map<
    string,
    {
      size: string;
      units_on_hand: number;
      units_sold: number;
    }
  >();

  let totalOnHand = 0;
  for (const v of input.variants) {
    if (!v.active) continue;
    const qty = Math.max(0, Number(v.stock_qty || 0));
    totalOnHand += qty;
    const spec = specBySku.get(v.sku_id);
    if (spec?.collection_id && colMap.has(spec.collection_id)) {
      const ce = colMap.get(spec.collection_id)!;
      ce.units_on_hand += qty;
      ce.units_reserved += locReservedByVariant.get(v.id) || 0;
    }
    const sz = (v.size || 'STD').trim() || 'STD';
    const col = (v.colour || 'STD').trim() || 'STD';
    const scKey = `${sz}::${col}`;
    const sc = sizeColourMap.get(scKey) || {
      size: sz,
      colour: col,
      variant_ids: new Set<string>(),
      units_on_hand: 0,
      units_sold: 0,
      net_revenue_minor: 0,
    };
    sc.variant_ids.add(v.id);
    sc.units_on_hand += qty;
    sizeColourMap.set(scKey, sc);

    const sv = sizeCurveMap.get(sz) || { size: sz, units_on_hand: 0, units_sold: 0 };
    sv.units_on_hand += qty;
    sizeCurveMap.set(sz, sv);
  }

  let totalSold = 0;
  for (const s of input.variantSales) {
    const qty = Math.max(0, Number(s.qty_sold || 0));
    totalSold += qty;
    const colId = s.collection_id || specBySku.get(s.sku_id)?.collection_id || null;
    if (colId && colMap.has(colId)) {
      const ce = colMap.get(colId)!;
      ce.units_sold += qty;
      ce.net_revenue_minor += Number(s.net_minor || 0);
      ce.cogs_minor += Number(s.cogs_minor || 0);
    }
    const sz = (s.size || 'STD').trim() || 'STD';
    const col = (s.colour || 'STD').trim() || 'STD';
    const scKey = `${sz}::${col}`;
    const sc = sizeColourMap.get(scKey) || {
      size: sz,
      colour: col,
      variant_ids: new Set<string>(),
      units_on_hand: 0,
      units_sold: 0,
      net_revenue_minor: 0,
    };
    if (s.variant_id) sc.variant_ids.add(s.variant_id);
    sc.units_sold += qty;
    sc.net_revenue_minor += Number(s.net_minor || 0);
    sizeColourMap.set(scKey, sc);

    const sv = sizeCurveMap.get(sz) || { size: sz, units_on_hand: 0, units_sold: 0 };
    sv.units_sold += qty;
    sizeCurveMap.set(sz, sv);
  }

  const sellThroughByCollection = Array.from(colMap.values()).map((ce) => {
    const denom = ce.units_sold + ce.units_on_hand;
    const stBps = denom > 0 ? Math.round((ce.units_sold * 10000) / denom) : 0;
    const gmBps =
      ce.net_revenue_minor > 0
        ? Math.round(((ce.net_revenue_minor - ce.cogs_minor) * 10000) / ce.net_revenue_minor)
        : 0;
    return {
      collection_id: ce.collection.id,
      collection_code: ce.collection.collection_code,
      name: ce.collection.name,
      season: ce.collection.season,
      style_theme: ce.collection.style_theme,
      status: ce.collection.status,
      units_on_hand: Math.round(ce.units_on_hand * 100) / 100,
      units_reserved: Math.round(ce.units_reserved * 100) / 100,
      units_sold: Math.round(ce.units_sold * 100) / 100,
      sell_through_bps: stBps,
      target_sell_through_bps: ce.collection.target_sell_through_bps,
      net_revenue_minor: ce.net_revenue_minor,
      cogs_minor: ce.cogs_minor,
      gross_margin_bps: gmBps,
    };
  });

  const sizeColourSales = Array.from(sizeColourMap.values())
    .map((sc) => {
      const denom = sc.units_sold + sc.units_on_hand;
      return {
        size: sc.size,
        colour: sc.colour,
        variant_count: sc.variant_ids.size,
        units_on_hand: Math.round(sc.units_on_hand * 100) / 100,
        units_sold: Math.round(sc.units_sold * 100) / 100,
        sell_through_bps: denom > 0 ? Math.round((sc.units_sold * 10000) / denom) : 0,
        net_revenue_minor: sc.net_revenue_minor,
      };
    })
    .sort((a, b) => b.units_sold - a.units_sold || b.units_on_hand - a.units_on_hand);

  const sizeCurve = Array.from(sizeCurveMap.values())
    .map((sv) => {
      const denom = sv.units_sold + sv.units_on_hand;
      return {
        size: sv.size,
        units_on_hand: Math.round(sv.units_on_hand * 100) / 100,
        units_sold: Math.round(sv.units_sold * 100) / 100,
        sales_share_bps: totalSold > 0 ? Math.round((sv.units_sold * 10000) / totalSold) : 0,
        sell_through_bps: denom > 0 ? Math.round((sv.units_sold * 10000) / denom) : 0,
      };
    })
    .sort((a, b) => b.units_sold - a.units_sold || a.size.localeCompare(b.size));

  const multiLocation = Array.from(locSummaryMap.values()).map((loc) => ({
    branch_id: loc.branch_id,
    warehouse_id: loc.warehouse_id,
    location_label: loc.location_label,
    variant_count: loc.variant_ids.size,
    total_on_hand: Math.round(loc.total_on_hand * 100) / 100,
    total_reserved: Math.round(loc.total_reserved * 100) / 100,
    total_available: Math.max(0, Math.round((loc.total_on_hand - loc.total_reserved) * 100) / 100),
  }));

  const activeMarkdowns = input.markdowns.filter(
    (m) =>
      m.status !== 'CANCELLED' &&
      m.status !== 'ENDED' &&
      m.effective_from <= input.as_of_date &&
      (!m.effective_to || m.effective_to >= input.as_of_date)
  );
  const openOrders = input.customOrders.filter(
    (o) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED'
  );
  const openRepairs = input.repairs.filter(
    (r) => r.status !== 'COMPLETED' && r.status !== 'CANCELLED'
  );
  const activeReservations = input.reservations.filter((r) => r.status === 'ACTIVE');
  const dueRevals = input.valuations.filter(
    (v) =>
      v.status === 'DUE_REVALUATION' ||
      (v.next_revaluation_date && v.next_revaluation_date <= input.as_of_date)
  );
  const pendingHv = input.highValueAdjustments.filter((a) => a.status === 'PENDING_APPROVAL');
  const overallDenom = totalSold + totalOnHand;

  return {
    as_of_date: input.as_of_date,
    summary: {
      collections_count: input.collections.length,
      variants_count: input.variants.filter((v) => v.active).length,
      total_units_on_hand: Math.round(totalOnHand * 100) / 100,
      total_units_sold: Math.round(totalSold * 100) / 100,
      overall_sell_through_bps:
        overallDenom > 0 ? Math.round((totalSold * 10000) / overallDenom) : 0,
      active_markdowns_count: activeMarkdowns.length,
      custom_orders_open: openOrders.length,
      custom_order_deposits_minor: openOrders.reduce(
        (sum, o) => sum + Math.max(0, Number(o.deposit_minor || 0)),
        0
      ),
      repairs_open: openRepairs.length,
      active_reservations_count: activeReservations.length,
      total_appraised_minor: input.valuations.reduce(
        (sum, v) => sum + Math.max(0, Number(v.appraised_value_minor || 0)),
        0
      ),
      total_insured_minor: input.valuations.reduce(
        (sum, v) => sum + Math.max(0, Number(v.insured_value_minor || 0)),
        0
      ),
      due_revaluations_count: dueRevals.length,
      pending_hv_approvals: pendingHv.length,
      certificates_count: input.certificates.length,
    },
    sell_through_by_collection: sellThroughByCollection,
    size_colour_sales: sizeColourSales,
    size_curve: sizeCurve,
    multi_location: multiLocation,
  };
}

export function buildCustomOrderDepositJournal(opts: {
  business_id: string;
  order_id: string;
  order_no: string;
  entry_date: string;
  deposit_minor: number;
  payment_method: string;
  customer_name: string;
  actor_uid?: string;
}): JournalEntryRecord | null {
  const deposit = Math.max(0, roundMinor(opts.deposit_minor));
  if (deposit <= 0) return null;
  const payAccount = resolvePaymentAssetAccount(opts.payment_method);
  const amountKes = minorToKes(deposit);
  return buildBalancedJournalEntry({
    id: `jrn_fco_dep_${opts.order_id}`,
    business_id: opts.business_id,
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.order_id,
    memo: `Custom order deposit ${opts.order_no} (${opts.customer_name})`,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: payAccount,
        debit_kes: amountKes,
        credit_kes: 0,
        line_memo: `Deposit collected via ${opts.payment_method}`,
      },
      {
        account_code: '2300',
        debit_kes: 0,
        credit_kes: amountKes,
        line_memo: `Custom order deposit liability ${opts.order_no}`,
      },
    ],
  });
}

export function buildCustomOrderSettlementJournal(opts: {
  business_id: string;
  order_id: string;
  order_no: string;
  entry_date: string;
  total_price_minor: number;
  tax_minor: number;
  deposit_applied_minor: number;
  balance_collected_minor: number;
  payment_method: string;
  customer_name: string;
  actor_uid?: string;
}): JournalEntryRecord | null {
  const total = Math.max(0, roundMinor(opts.total_price_minor));
  if (total <= 0) return null;
  const tax = Math.min(total, Math.max(0, roundMinor(opts.tax_minor)));
  const netRev = Math.max(0, total - tax);
  const dep = Math.min(total, Math.max(0, roundMinor(opts.deposit_applied_minor)));
  const bal = Math.max(0, total - dep);
  const payAccount = resolvePaymentAssetAccount(opts.payment_method);

  const lines: JournalLineInput[] = [];
  if (dep > 0) {
    lines.push({
      account_code: '2300',
      debit_kes: minorToKes(dep),
      credit_kes: 0,
      line_memo: `Apply customer deposit ${opts.order_no}`,
    });
  }
  if (bal > 0) {
    lines.push({
      account_code: payAccount,
      debit_kes: minorToKes(bal),
      credit_kes: 0,
      line_memo: `Final custom order balance (${opts.payment_method})`,
    });
  }
  if (netRev > 0) {
    lines.push({
      account_code: '4020',
      debit_kes: 0,
      credit_kes: minorToKes(netRev),
      line_memo: `Bespoke fashion / jewellery revenue ${opts.order_no}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKes(tax),
      line_memo: `Output VAT ${opts.order_no}`,
    });
  }
  return buildBalancedJournalEntry({
    id: `jrn_fco_set_${opts.order_id}`,
    business_id: opts.business_id,
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.order_id,
    memo: `Custom order settlement ${opts.order_no} (${opts.customer_name})`,
    created_by: opts.actor_uid,
    lines,
  });
}

export function buildFashionRepairCompletionJournal(opts: {
  business_id: string;
  repair_id: string;
  ticket_no: string;
  entry_date: string;
  total_charge_minor: number;
  tax_minor: number;
  parts_cost_minor: number;
  deposit_minor: number;
  payment_method: string;
  customer_name: string;
  actor_uid?: string;
}): JournalEntryRecord | null {
  const total = Math.max(0, roundMinor(opts.total_charge_minor));
  const partsCost = Math.max(0, roundMinor(opts.parts_cost_minor));
  if (total <= 0 && partsCost <= 0) return null;

  const tax = Math.min(total, Math.max(0, roundMinor(opts.tax_minor)));
  const netRev = Math.max(0, total - tax);
  const dep = Math.min(total, Math.max(0, roundMinor(opts.deposit_minor)));
  const bal = Math.max(0, total - dep);
  const payAccount = resolvePaymentAssetAccount(opts.payment_method);

  const lines: JournalLineInput[] = [];
  if (dep > 0) {
    lines.push({
      account_code: '2300',
      debit_kes: minorToKes(dep),
      credit_kes: 0,
      line_memo: `Repair deposit applied ${opts.ticket_no}`,
    });
  }
  if (bal > 0) {
    lines.push({
      account_code: payAccount,
      debit_kes: minorToKes(bal),
      credit_kes: 0,
      line_memo: `Repair fee collected (${opts.payment_method})`,
    });
  }
  if (netRev > 0) {
    lines.push({
      account_code: '4020',
      debit_kes: 0,
      credit_kes: minorToKes(netRev),
      line_memo: `Alteration & repair service revenue ${opts.ticket_no}`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKes(tax),
      line_memo: `Repair VAT ${opts.ticket_no}`,
    });
  }
  if (partsCost > 0) {
    lines.push({
      account_code: '5230',
      debit_kes: minorToKes(partsCost),
      credit_kes: 0,
      line_memo: `Alteration/repair parts & findings cost ${opts.ticket_no}`,
    });
    lines.push({
      account_code: '1300',
      debit_kes: 0,
      credit_kes: minorToKes(partsCost),
      line_memo: `Inventory relieved for repair ${opts.ticket_no}`,
    });
  }

  return buildBalancedJournalEntry({
    id: `jrn_frep_${opts.repair_id}`,
    business_id: opts.business_id,
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.repair_id,
    memo: `Fashion & jewellery repair ${opts.ticket_no} (${opts.customer_name})`,
    created_by: opts.actor_uid,
    lines,
  });
}

export function buildReservationDepositJournal(opts: {
  business_id: string;
  reservation_id: string;
  reservation_no: string;
  entry_date: string;
  deposit_minor: number;
  payment_method: string;
  customer_name: string;
  actor_uid?: string;
}): JournalEntryRecord | null {
  const deposit = Math.max(0, roundMinor(opts.deposit_minor));
  if (deposit <= 0) return null;
  const payAccount = resolvePaymentAssetAccount(opts.payment_method);
  const amtKes = minorToKes(deposit);
  return buildBalancedJournalEntry({
    id: `jrn_fres_dep_${opts.reservation_id}`,
    business_id: opts.business_id,
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.reservation_id,
    memo: `Reservation deposit ${opts.reservation_no} (${opts.customer_name})`,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: payAccount,
        debit_kes: amtKes,
        credit_kes: 0,
        line_memo: `Reservation hold deposit (${opts.payment_method})`,
      },
      {
        account_code: '2300',
        debit_kes: 0,
        credit_kes: amtKes,
        line_memo: `Reservation deposit liability ${opts.reservation_no}`,
      },
    ],
  });
}

export function buildReservationTransitionJournal(opts: {
  business_id: string;
  reservation_id: string;
  reservation_no: string;
  entry_date: string;
  action: 'CONVERTED' | 'RELEASED' | 'FORFEITED';
  total_value_minor: number;
  deposit_minor: number;
  payment_method: string;
  customer_name: string;
  actor_uid?: string;
}): JournalEntryRecord | null {
  const deposit = Math.max(0, roundMinor(opts.deposit_minor));
  const total = Math.max(0, roundMinor(opts.total_value_minor));
  const payAccount = resolvePaymentAssetAccount(opts.payment_method);

  if (opts.action === 'RELEASED') {
    if (deposit <= 0) return null;
    const kes = minorToKes(deposit);
    return buildBalancedJournalEntry({
      id: `jrn_fres_rel_${opts.reservation_id}`,
      business_id: opts.business_id,
      entry_date: opts.entry_date,
      source_type: 'CREDIT_NOTE',
      source_id: opts.reservation_id,
      memo: `Reservation deposit refund ${opts.reservation_no} (${opts.customer_name})`,
      created_by: opts.actor_uid,
      lines: [
        {
          account_code: '2300',
          debit_kes: kes,
          credit_kes: 0,
          line_memo: `Reverse reservation deposit ${opts.reservation_no}`,
        },
        {
          account_code: payAccount,
          debit_kes: 0,
          credit_kes: kes,
          line_memo: `Refund deposit (${opts.payment_method})`,
        },
      ],
    });
  }

  if (opts.action === 'FORFEITED') {
    if (deposit <= 0) return null;
    const kes = minorToKes(deposit);
    return buildBalancedJournalEntry({
      id: `jrn_fres_forf_${opts.reservation_id}`,
      business_id: opts.business_id,
      entry_date: opts.entry_date,
      source_type: 'POS_SALE',
      source_id: opts.reservation_id,
      memo: `Reservation deposit forfeited ${opts.reservation_no} (${opts.customer_name})`,
      created_by: opts.actor_uid,
      lines: [
        {
          account_code: '2300',
          debit_kes: kes,
          credit_kes: 0,
          line_memo: `Recognize forfeited deposit ${opts.reservation_no}`,
        },
        {
          account_code: '4020',
          debit_kes: 0,
          credit_kes: kes,
          line_memo: `Forfeited reservation fee revenue`,
        },
      ],
    });
  }

  // CONVERTED to sale
  if (total <= 0) return null;
  const depApplied = Math.min(total, deposit);
  const balance = Math.max(0, total - depApplied);
  const lines: JournalLineInput[] = [];
  if (depApplied > 0) {
    lines.push({
      account_code: '2300',
      debit_kes: minorToKes(depApplied),
      credit_kes: 0,
      line_memo: `Apply reservation deposit ${opts.reservation_no}`,
    });
  }
  if (balance > 0) {
    lines.push({
      account_code: payAccount,
      debit_kes: minorToKes(balance),
      credit_kes: 0,
      line_memo: `Balance collected (${opts.payment_method})`,
    });
  }
  lines.push({
    account_code: '4010',
    debit_kes: 0,
    credit_kes: minorToKes(total),
    line_memo: `Reserved merchandise converted to sale ${opts.reservation_no}`,
  });

  return buildBalancedJournalEntry({
    id: `jrn_fres_conv_${opts.reservation_id}`,
    business_id: opts.business_id,
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.reservation_id,
    memo: `Reservation converted ${opts.reservation_no} (${opts.customer_name})`,
    created_by: opts.actor_uid,
    lines,
  });
}

export function buildHighValueAdjustmentJournal(opts: {
  business_id: string;
  adjustment_id: string;
  entry_date: string;
  item_name: string;
  qty_delta: number;
  total_value_minor: number;
  reason_code: string;
  actor_uid?: string;
}): JournalEntryRecord | null {
  const valueMinor = Math.max(0, roundMinor(opts.total_value_minor));
  if (valueMinor <= 0 || Number(opts.qty_delta || 0) === 0) return null;
  const kes = minorToKes(valueMinor);
  const isGain = Number(opts.qty_delta) > 0;
  return buildBalancedJournalEntry({
    id: `jrn_fadj_hv_${opts.adjustment_id}`,
    business_id: opts.business_id,
    entry_date: opts.entry_date,
    source_type: 'MANUAL',
    source_id: opts.adjustment_id,
    memo: `High-value stock ${isGain ? 'gain' : 'shrinkage'} (${opts.reason_code}): ${opts.item_name}`,
    created_by: opts.actor_uid,
    lines: isGain
      ? [
          {
            account_code: '1300',
            debit_kes: kes,
            credit_kes: 0,
            line_memo: `High-value stock gain (${opts.item_name})`,
          },
          {
            account_code: '5105',
            debit_kes: 0,
            credit_kes: kes,
            line_memo: `Stock adjustment recovery (${opts.reason_code})`,
          },
        ]
      : [
          {
            account_code: '5105',
            debit_kes: kes,
            credit_kes: 0,
            line_memo: `High-value stock write-down (${opts.reason_code})`,
          },
          {
            account_code: '1300',
            debit_kes: 0,
            credit_kes: kes,
            line_memo: `Inventory Asset relieved (${opts.item_name})`,
          },
        ],
  });
}
