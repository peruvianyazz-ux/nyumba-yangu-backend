import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { MAX_VARIANTS_PER_SKU } from '../inventory/itemModel.ts';
import type { JournalEntryRecord, JournalLineInput } from '../types.ts';
import type {
  ApparelSellThroughReport,
  ExtendedVariantStockRow,
  FashionCollectionRecord,
  FashionCustomOrderRecord,
  FashionMarkdownScheduleRecord,
  FashionPaymentMethod,
  FashionPolicyRuleKey,
  FashionPolicyRuleRecord,
  FashionRepairOrderRecord,
  FashionReservationRecord,
  FashionStockAdjustmentRecord,
  MultiLocationVariantSummary,
  SellThroughBucket,
  SizeColourGridCellInput,
} from './types.ts';

export class ApparelFashionDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'ApparelFashionDomainError';
    this.code = code;
    this.status = status;
  }
}

export function minorIntToKes(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function paymentAccountCode(method: FashionPaymentMethod | string): string {
  switch (method) {
    case 'mpesa':
      return '1020';
    case 'bank':
      return '1030';
    case 'cash':
    default:
      return '1010';
  }
}

export function toPostingJournalInput(entry: JournalEntryRecord): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id || 'main',
    entry_date: entry.entry_date,
    source_type: entry.source_type,
    source_id: entry.source_id || entry.id,
    memo: entry.memo,
    currency: entry.currency || 'KES',
    fx_rate: entry.fx_rate || 1,
    entry_kind: 'STANDARD',
    created_by: entry.created_by,
    created_at: entry.created_at,
    lines: (entry.lines || []).map((ln) => ({
      account_code: ln.account_code,
      debit_minor: Math.round(Number(ln.debit_kes || 0) * 100),
      credit_minor: Math.round(Number(ln.credit_kes || 0) * 100),
      debit_kes: ln.debit_kes,
      credit_kes: ln.credit_kes,
      line_memo: ln.line_memo,
      dimension_tag: ln.dimension_tag,
    })),
  };
}

function sanitizeSegment(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 14);
}

/**
 * Expands a 2D Size x Colour matrix grid into bounded, deterministic item_variants rows.
 */
export function expandBulkGridVariants(opts: {
  business_id: string;
  branch_id: string;
  sku_id: string;
  sku_code: string;
  style?: string | null;
  season?: string | null;
  collection_id?: string | null;
  cells: SizeColourGridCellInput[];
  existing?: ExtendedVariantStockRow[];
}): ExtendedVariantStockRow[] {
  const existingByPair = new Map<string, ExtendedVariantStockRow>();
  for (const row of opts.existing || []) {
    const key = `${(row.size || '').trim().toLowerCase()}::${(row.colour || '').trim().toLowerCase()}`;
    existingByPair.set(key, row);
  }

  const out: ExtendedVariantStockRow[] = [];
  const seenCodes = new Set<string>();
  const baseCode = sanitizeSegment(opts.sku_code || opts.sku_id) || 'SKU';

  for (const cell of opts.cells.slice(0, MAX_VARIANTS_PER_SKU)) {
    const size = cell.size.trim().slice(0, 40);
    const colour = cell.colour.trim().slice(0, 40);
    if (!size && !colour) continue;

    const pairKey = `${size.toLowerCase()}::${colour.toLowerCase()}`;
    const prev = existingByPair.get(pairKey);

    const codeParts = [baseCode, sanitizeSegment(size), sanitizeSegment(colour)].filter(Boolean);
    let candidateCode = codeParts.join('-').slice(0, 48);
    if (!candidateCode) candidateCode = `${baseCode}-V${out.length + 1}`;
    if (seenCodes.has(candidateCode) && !prev) {
      candidateCode = `${candidateCode.slice(0, 43)}-${out.length + 1}`;
    }
    seenCodes.add(candidateCode);

    out.push({
      id: prev?.id || `var_${opts.branch_id}_${candidateCode}`.replace(/[^A-Za-z0-9_]/g, '_').slice(0, 64),
      business_id: opts.business_id,
      branch_id: opts.branch_id,
      sku_id: opts.sku_id,
      variant_code: prev?.variant_code || candidateCode,
      barcode: cell.barcode !== undefined ? cell.barcode : (prev?.barcode ?? null),
      size: size || null,
      colour: colour || null,
      style: opts.style !== undefined ? opts.style : (prev?.style ?? null),
      season: opts.season !== undefined ? opts.season : (prev?.season ?? null),
      collection_id: opts.collection_id !== undefined ? opts.collection_id : (prev?.collection_id ?? null),
      price_override_minor:
        cell.price_override_minor !== undefined
          ? cell.price_override_minor
          : (prev?.price_override_minor ?? null),
      cost_override_minor:
        cell.cost_override_minor !== undefined
          ? cell.cost_override_minor
          : (prev?.cost_override_minor ?? null),
      stock_qty: Math.max(0, Number(cell.qty ?? 0)),
      reserved_qty: Math.max(0, Number(prev?.reserved_qty ?? 0)),
      reorder_level: Math.max(
        0,
        Number(cell.reorder_level ?? prev?.reorder_level ?? 0)
      ),
      active: true,
    });
  }

  return out;
}

/**
 * Aggregates multi-location stock per SKU + variant code across branches.
 */
export function aggregateMultiLocationVariantStock(
  variants: ExtendedVariantStockRow[]
): MultiLocationVariantSummary[] {
  const map = new Map<string, MultiLocationVariantSummary>();
  for (const v of variants) {
    if (!v.active) continue;
    const key = `${v.sku_id}::${(v.size || '').toLowerCase()}::${(v.colour || '').toLowerCase()}::${v.variant_code}`;
    const existing = map.get(key) || {
      sku_id: v.sku_id,
      variant_code: v.variant_code,
      size: v.size ?? null,
      colour: v.colour ?? null,
      style: v.style ?? null,
      season: v.season ?? null,
      total_on_hand: 0,
      total_reserved: 0,
      total_available: 0,
      branches: [],
    };
    const onHand = Math.max(0, Number(v.stock_qty || 0));
    const reserved = Math.max(0, Number(v.reserved_qty || 0));
    const available = Math.max(0, onHand - reserved);
    existing.total_on_hand += onHand;
    existing.total_reserved += reserved;
    existing.total_available += available;
    existing.branches.push({
      branch_id: v.branch_id || 'main',
      variant_id: v.id,
      stock_qty: onHand,
      reserved_qty: reserved,
      available_qty: available,
      reorder_level: Math.max(0, Number(v.reorder_level || 0)),
      price_override_minor: v.price_override_minor ?? null,
    });
    map.set(key, existing);
  }
  return Array.from(map.values()).sort((a, b) =>
    a.variant_code.localeCompare(b.variant_code)
  );
}

/**
 * Resolves effective-dated policy value for business/branch.
 */
export function resolveEffectiveFashionPolicy(
  rules: FashionPolicyRuleRecord[],
  opts: {
    branch_id: string;
    rule_key: FashionPolicyRuleKey;
    as_of_date: string;
  }
): FashionPolicyRuleRecord | null {
  const candidates = rules.filter((r) => {
    if (r.rule_key !== opts.rule_key) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== 'main' && r.branch_id !== '*') {
      return false;
    }
    if (r.effective_from > opts.as_of_date) return false;
    if (r.effective_to && r.effective_to < opts.as_of_date) return false;
    return true;
  });
  candidates.sort((a, b) => {
    const branchScoreA = a.branch_id === opts.branch_id ? 2 : a.branch_id === 'main' ? 1 : 0;
    const branchScoreB = b.branch_id === opts.branch_id ? 2 : b.branch_id === 'main' ? 1 : 0;
    if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0] || null;
}

/**
 * Computes discounted price in minor units for an effective markdown schedule.
 */
export function resolveActiveMarkdownPriceMinor(opts: {
  base_price_minor: number;
  schedules: FashionMarkdownScheduleRecord[];
  sku_id: string;
  variant_id?: string | null;
  collection_id?: string | null;
  category_name?: string | null;
  branch_id?: string;
  as_of_date: string;
}): {
  effective_price_minor: number;
  discount_minor: number;
  applied_schedule: FashionMarkdownScheduleRecord | null;
} {
  const base = Math.max(0, Math.round(opts.base_price_minor));
  const active = opts.schedules.filter((s) => {
    if (s.status === 'CANCELLED' || s.status === 'EXPIRED') return false;
    if (s.branch_id && opts.branch_id && s.branch_id !== '*' && s.branch_id !== 'main' && s.branch_id !== opts.branch_id) {
      return false;
    }
    if (s.effective_from > opts.as_of_date) return false;
    if (s.effective_to && s.effective_to < opts.as_of_date) return false;

    if (s.scope_type === 'VARIANT') return Boolean(opts.variant_id && s.variant_id === opts.variant_id);
    if (s.scope_type === 'SKU') return s.sku_id === opts.sku_id;
    if (s.scope_type === 'COLLECTION') {
      return Boolean(opts.collection_id && s.collection_id === opts.collection_id);
    }
    if (s.scope_type === 'CATEGORY') {
      return Boolean(
        opts.category_name &&
          s.category_name &&
          s.category_name.toLowerCase() === opts.category_name.toLowerCase()
      );
    }
    return false;
  });

  if (active.length === 0) {
    return { effective_price_minor: base, discount_minor: 0, applied_schedule: null };
  }

  const priority: Record<string, number> = {
    VARIANT: 4,
    SKU: 3,
    COLLECTION: 2,
    CATEGORY: 1,
  };
  active.sort((a, b) => {
    const pDiff = (priority[b.scope_type] || 0) - (priority[a.scope_type] || 0);
    if (pDiff !== 0) return pDiff;
    return b.effective_from.localeCompare(a.effective_from);
  });

  const best = active[0];
  let nextPrice = base;
  if (best.markdown_type === 'FIXED_PRICE_MINOR' && best.promo_price_minor !== null && best.promo_price_minor !== undefined) {
    nextPrice = Math.max(0, Math.min(base, Math.round(best.promo_price_minor)));
  } else {
    const bps = Math.max(0, Math.min(9500, Math.round(best.discount_bps || 0)));
    const cut = Math.round((base * bps) / 10_000);
    nextPrice = Math.max(0, base - cut);
  }

  return {
    effective_price_minor: nextPrice,
    discount_minor: Math.max(0, base - nextPrice),
    applied_schedule: best,
  };
}

/**
 * Computes sell-through and size/colour/collection sales reports.
 */
export function computeSizeLevelSellThroughReport(opts: {
  as_of_date: string;
  variants: ExtendedVariantStockRow[];
  collections?: FashionCollectionRecord[];
  sales_lines: Array<{
    sku_id: string;
    variant_id?: string | null;
    size?: string | null;
    colour?: string | null;
    collection_id?: string | null;
    qty: number;
    revenue_minor: number;
  }>;
}): ApparelSellThroughReport {
  const collectionMap = new Map(
    (opts.collections || []).map((c) => [c.id, `${c.name} (${c.season_name})`])
  );
  const skuMeta = new Map<string, { collection_id: string | null }>();
  for (const v of opts.variants) {
    if (v.collection_id && !skuMeta.has(v.sku_id)) {
      skuMeta.set(v.sku_id, { collection_id: v.collection_id });
    }
  }

  const sizeBuckets = new Map<string, SellThroughBucket>();
  const colourBuckets = new Map<string, SellThroughBucket>();
  const collectionBuckets = new Map<string, SellThroughBucket>();

  const touchBucket = (
    map: Map<string, SellThroughBucket>,
    key: string,
    label: string
  ): SellThroughBucket => {
    const existing = map.get(key);
    if (existing) return existing;
    const created: SellThroughBucket = {
      key,
      label,
      sold_qty: 0,
      on_hand_qty: 0,
      reserved_qty: 0,
      sell_through_bps: 0,
      revenue_minor: 0,
    };
    map.set(key, created);
    return created;
  };

  let totalOnHand = 0;
  let totalReserved = 0;
  for (const v of opts.variants) {
    if (!v.active) continue;
    const onHand = Math.max(0, Number(v.stock_qty || 0));
    const reserved = Math.max(0, Number(v.reserved_qty || 0));
    totalOnHand += onHand;
    totalReserved += reserved;

    const sizeKey = (v.size || 'One Size').trim() || 'One Size';
    const sb = touchBucket(sizeBuckets, sizeKey, sizeKey);
    sb.on_hand_qty += onHand;
    sb.reserved_qty += reserved;

    const colourKey = (v.colour || 'Standard').trim() || 'Standard';
    const cb = touchBucket(colourBuckets, colourKey, colourKey);
    cb.on_hand_qty += onHand;
    cb.reserved_qty += reserved;

    const colId = v.collection_id || 'UNASSIGNED';
    const colLabel =
      colId === 'UNASSIGNED'
        ? 'Core / Unassigned'
        : collectionMap.get(colId) || colId;
    const colB = touchBucket(collectionBuckets, colId, colLabel);
    colB.on_hand_qty += onHand;
    colB.reserved_qty += reserved;
  }

  let totalSold = 0;
  let totalRevenue = 0;
  const variantById = new Map(opts.variants.map((v) => [v.id, v]));

  for (const line of opts.sales_lines) {
    const qty = Math.max(0, Number(line.qty || 0));
    const rev = Math.round(Number(line.revenue_minor || 0));
    if (qty <= 0 && rev <= 0) continue;
    totalSold += qty;
    totalRevenue += rev;

    const matchedVariant = line.variant_id ? variantById.get(line.variant_id) : undefined;
    const sizeKey = (line.size || matchedVariant?.size || 'One Size').trim() || 'One Size';
    const sb = touchBucket(sizeBuckets, sizeKey, sizeKey);
    sb.sold_qty += qty;
    sb.revenue_minor += rev;

    const colourKey = (line.colour || matchedVariant?.colour || 'Standard').trim() || 'Standard';
    const cb = touchBucket(colourBuckets, colourKey, colourKey);
    cb.sold_qty += qty;
    cb.revenue_minor += rev;

    const colId =
      line.collection_id ||
      matchedVariant?.collection_id ||
      skuMeta.get(line.sku_id)?.collection_id ||
      'UNASSIGNED';
    const colLabel =
      colId === 'UNASSIGNED'
        ? 'Core / Unassigned'
        : collectionMap.get(colId) || colId;
    const colB = touchBucket(collectionBuckets, colId, colLabel);
    colB.sold_qty += qty;
    colB.revenue_minor += rev;
  }

  const finalize = (map: Map<string, SellThroughBucket>): SellThroughBucket[] =>
    Array.from(map.values())
      .map((b) => {
        const denom = b.sold_qty + b.on_hand_qty;
        return {
          ...b,
          sell_through_bps: denom > 0 ? Math.round((b.sold_qty * 10_000) / denom) : 0,
        };
      })
      .sort((a, b) => b.sold_qty - a.sold_qty || b.on_hand_qty - a.on_hand_qty);

  const overallDenom = totalSold + totalOnHand;
  const lowStock = opts.variants
    .filter((v) => v.active && v.reorder_level > 0 && v.stock_qty <= v.reorder_level)
    .sort((a, b) => a.stock_qty - b.stock_qty)
    .slice(0, 40);

  return {
    as_of_date: opts.as_of_date,
    total_sold_qty: totalSold,
    total_on_hand_qty: totalOnHand,
    total_reserved_qty: totalReserved,
    overall_sell_through_bps:
      overallDenom > 0 ? Math.round((totalSold * 10_000) / overallDenom) : 0,
    total_revenue_minor: totalRevenue,
    by_size: finalize(sizeBuckets),
    by_colour: finalize(colourBuckets),
    by_collection: finalize(collectionBuckets),
    low_stock_variants: lowStock,
  };
}

/**
 * Evaluates high-value stock adjustment controls against effective-dated policy rules
 * and prevents self-approval.
 */
export function evaluateHighValueAdjustmentControl(opts: {
  qty_delta: number;
  unit_value_minor: number;
  is_high_value_spec?: boolean;
  threshold_minor: number;
}): {
  total_value_minor: number;
  requires_approval: boolean;
  initial_status: 'PENDING_APPROVAL' | 'APPLIED';
  reason: string;
} {
  const absQty = Math.abs(Number(opts.qty_delta || 0));
  const unitVal = Math.max(0, Math.round(Number(opts.unit_value_minor || 0)));
  const totalValueMinor = Math.round(absQty * unitVal);
  const threshold = Math.max(0, Math.round(Number(opts.threshold_minor || 0)));

  const requiresApproval = Boolean(opts.is_high_value_spec) || (threshold > 0 && totalValueMinor >= threshold);
  return {
    total_value_minor: totalValueMinor,
    requires_approval: requiresApproval,
    initial_status: requiresApproval ? 'PENDING_APPROVAL' : 'APPLIED',
    reason: opts.is_high_value_spec
      ? 'Item flagged as high-value jewellery/luxury piece; manager approval required.'
      : requiresApproval
        ? `Adjustment value (${totalValueMinor} minor) meets or exceeds approval threshold (${threshold} minor).`
        : 'Within direct adjustment limit.',
  };
}

export function assertCanDecideStockAdjustment(opts: {
  adjustment: Pick<FashionStockAdjustmentRecord, 'status' | 'requested_by'>;
  approver_uid: string;
}): void {
  if (opts.adjustment.status !== 'PENDING_APPROVAL') {
    throw new ApparelFashionDomainError(
      'ADJUSTMENT_ALREADY_DECIDED',
      `Stock adjustment is already ${opts.adjustment.status}.`,
      409
    );
  }
  if (opts.adjustment.requested_by === opts.approver_uid) {
    throw new ApparelFashionDomainError(
      'SELF_APPROVAL_BLOCKED',
      'Segregation of duties: the requester cannot approve their own high-value stock adjustment.',
      403
    );
  }
}

/**
 * Balanced GL journal for custom tailoring/bespoke jewellery deposit intake.
 * Dr Cash/M-Pesa/Bank -> Cr 2320 Customer Deposits & Custom Order Retainers
 */
export function buildCustomOrderDepositJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  order: Pick<FashionCustomOrderRecord, 'id' | 'order_no' | 'customer_name' | 'deposit_paid_minor' | 'payment_method'>;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.max(0, Math.round(opts.order.deposit_paid_minor));
  if (amt <= 0) {
    throw new ApparelFashionDomainError('INVALID_DEPOSIT', 'Deposit amount must be positive.');
  }
  const kes = minorIntToKes(amt);
  const entry = buildBalancedJournalEntry({
    id: `jrn_fco_dep_${opts.order.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.order.id,
    memo: `Custom order deposit ${opts.order.order_no} (${opts.order.customer_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: paymentAccountCode(opts.order.payment_method),
        debit_kes: kes,
        credit_kes: 0,
        line_memo: `Deposit collected via ${opts.order.payment_method}`,
      },
      {
        account_code: '2320',
        debit_kes: 0,
        credit_kes: kes,
        line_memo: `Custom order retainer ${opts.order.order_no}`,
      },
    ],
  });
  return toPostingJournalInput(entry);
}

/**
 * Balanced GL journal when completing a bespoke custom order:
 * Dr 2320 Deposit Retainer (previously collected)
 * Dr Cash/M-Pesa/Bank (balance collected on delivery)
 * Cr 4020 Custom Tailoring & Service Revenue
 */
export function buildCustomOrderCompletionJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  order: Pick<
    FashionCustomOrderRecord,
    'id' | 'order_no' | 'customer_name' | 'quoted_total_minor' | 'deposit_paid_minor' | 'payment_method'
  >;
  final_payment_method?: FashionPaymentMethod;
  created_by?: string;
}): PostingJournalInput {
  const totalMinor = Math.max(0, Math.round(opts.order.quoted_total_minor));
  const depositMinor = Math.max(0, Math.min(totalMinor, Math.round(opts.order.deposit_paid_minor)));
  const balanceMinor = Math.max(0, totalMinor - depositMinor);
  if (totalMinor <= 0) {
    throw new ApparelFashionDomainError('INVALID_ORDER_TOTAL', 'Custom order total must be positive.');
  }
  const lines: JournalLineInput[] = [];
  if (depositMinor > 0) {
    lines.push({
      account_code: '2320',
      debit_kes: minorIntToKes(depositMinor),
      credit_kes: 0,
      line_memo: `Apply deposit retainer ${opts.order.order_no}`,
    });
  }
  if (balanceMinor > 0) {
    const method = opts.final_payment_method || opts.order.payment_method;
    lines.push({
      account_code: paymentAccountCode(method),
      debit_kes: minorIntToKes(balanceMinor),
      credit_kes: 0,
      line_memo: `Balance settled via ${method}`,
    });
  }
  lines.push({
    account_code: '4020',
    debit_kes: 0,
    credit_kes: minorIntToKes(totalMinor),
    line_memo: `Bespoke order revenue ${opts.order.order_no}`,
  });

  const entry = buildBalancedJournalEntry({
    id: `jrn_fco_cmp_${opts.order.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.order.id,
    memo: `Complete bespoke order ${opts.order.order_no} (${opts.order.customer_name})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry);
}

/**
 * Balanced GL journal for completed jewellery/apparel repair service.
 */
export function buildFashionRepairJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  repair: Pick<
    FashionRepairOrderRecord,
    'id' | 'repair_no' | 'customer_name' | 'parts_cost_minor' | 'labour_charge_minor' | 'tax_minor' | 'total_charge_minor' | 'payment_method'
  >;
  created_by?: string;
}): PostingJournalInput {
  const totalMinor = Math.max(0, Math.round(opts.repair.total_charge_minor));
  if (totalMinor <= 0) {
    throw new ApparelFashionDomainError('INVALID_REPAIR_TOTAL', 'Repair total charge must be positive.');
  }
  const taxMinor = Math.max(0, Math.min(totalMinor, Math.round(opts.repair.tax_minor || 0)));
  const netRevenueMinor = Math.max(0, totalMinor - taxMinor);

  const lines = [
    {
      account_code: paymentAccountCode(opts.repair.payment_method),
      debit_kes: minorIntToKes(totalMinor),
      credit_kes: 0,
      line_memo: `Repair payment (${opts.repair.repair_no})`,
    },
    {
      account_code: '4020',
      debit_kes: 0,
      credit_kes: minorIntToKes(netRevenueMinor),
      line_memo: `Repair service revenue (${opts.repair.repair_no})`,
    },
  ];
  if (taxMinor > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorIntToKes(taxMinor),
      line_memo: `Repair output tax (${opts.repair.repair_no})`,
    });
  }
  const partsCostMinor = Math.max(0, Math.round(opts.repair.parts_cost_minor || 0));
  if (partsCostMinor > 0) {
    lines.push({
      account_code: '5105',
      debit_kes: minorIntToKes(partsCostMinor),
      credit_kes: 0,
      line_memo: `Repair parts & findings consumed (${opts.repair.repair_no})`,
    });
    lines.push({
      account_code: '1300',
      debit_kes: 0,
      credit_kes: minorIntToKes(partsCostMinor),
      line_memo: `Inventory relieved for repair (${opts.repair.repair_no})`,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: `jrn_frep_${opts.repair.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.repair.id,
    memo: `Jewellery/fashion repair ${opts.repair.repair_no} (${opts.repair.customer_name})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry);
}

/**
 * Balanced GL journal for customer reservation deposit intake.
 */
export function buildReservationDepositJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  reservation: Pick<
    FashionReservationRecord,
    'id' | 'reservation_no' | 'customer_name' | 'deposit_minor' | 'payment_method'
  >;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.max(0, Math.round(opts.reservation.deposit_minor));
  if (amt <= 0) {
    throw new ApparelFashionDomainError('INVALID_DEPOSIT', 'Reservation deposit must be positive.');
  }
  const kes = minorIntToKes(amt);
  const entry = buildBalancedJournalEntry({
    id: `jrn_fres_${opts.reservation.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.reservation.id,
    memo: `Hold/layaway deposit ${opts.reservation.reservation_no} (${opts.reservation.customer_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: paymentAccountCode(opts.reservation.payment_method),
        debit_kes: kes,
        credit_kes: 0,
        line_memo: `Reservation deposit via ${opts.reservation.payment_method}`,
      },
      {
        account_code: '2320',
        debit_kes: 0,
        credit_kes: kes,
        line_memo: `Customer reservation hold ${opts.reservation.reservation_no}`,
      },
    ],
  });
  return toPostingJournalInput(entry);
}

/**
 * Balanced GL journal when a high-value or standard stock adjustment is applied.
 * Positive delta: Dr 1300 Inventory Asset / Cr 5105 Adjustment Variance
 * Negative delta: Dr 5105 Shrinkage & Write-Down / Cr 1300 Inventory Asset
 */
export function buildFashionStockAdjustmentJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  adjustment: Pick<
    FashionStockAdjustmentRecord,
    'id' | 'adjustment_no' | 'item_name' | 'qty_delta' | 'total_value_minor' | 'reason_code'
  >;
  created_by?: string;
}): PostingJournalInput | null {
  const valMinor = Math.max(0, Math.round(opts.adjustment.total_value_minor));
  if (valMinor <= 0 || opts.adjustment.qty_delta === 0) return null;
  const kes = minorIntToKes(valMinor);
  const isGain = opts.adjustment.qty_delta > 0;
  const entry = buildBalancedJournalEntry({
    id: `jrn_fadj_${opts.adjustment.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'MANUAL',
    source_id: opts.adjustment.id,
    memo: `Stock adjustment ${opts.adjustment.adjustment_no} (${opts.adjustment.reason_code}): ${opts.adjustment.item_name}`,
    created_by: opts.created_by,
    lines: isGain
      ? [
          {
            account_code: '1300',
            debit_kes: kes,
            credit_kes: 0,
            line_memo: `Stock increase (${opts.adjustment.adjustment_no})`,
          },
          {
            account_code: '5105',
            debit_kes: 0,
            credit_kes: kes,
            line_memo: `Inventory count gain offset (${opts.adjustment.reason_code})`,
          },
        ]
      : [
          {
            account_code: '5105',
            debit_kes: kes,
            credit_kes: 0,
            line_memo: `Shrinkage / adjustment loss (${opts.adjustment.reason_code})`,
          },
          {
            account_code: '1300',
            debit_kes: 0,
            credit_kes: kes,
            line_memo: `Inventory asset reduced (${opts.adjustment.adjustment_no})`,
          },
        ],
  });
  return toPostingJournalInput(entry);
}
