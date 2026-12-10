import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type {
  ProductionCostVarianceRecord,
  ProductionOrderRecord,
} from '../manufacturing/bomEngine.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  CustomOrderProfitabilityRow,
  FabricRollStatus,
  FurnitureCustomOrderRecord,
  FurnitureStage,
  HlkfPaymentMethod,
  HlkfPolicyRuleKey,
  HlkfPolicyRuleRecord,
  HomeKitchenFurnitureReport,
  KitchenBreakageLogRecord,
  KitchenBreakageResolution,
  KitchenSetDefinitionRecord,
  LinenCustomOrderRecord,
  LinenCutLogRecord,
  LinenFabricRollRecord,
  ManufacturingVarianceReportRow,
} from './types.ts';

export class HlkfDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'HlkfDomainError';
    this.code = code;
    this.status = status;
  }
}

export const FURNITURE_STAGE_SEQUENCE: readonly FurnitureStage[] = [
  'DESIGN_QUOTE',
  'DEPOSIT_PAID',
  'TIMBER_CUTTING',
  'JOINERY_FRAME',
  'SANDING_FINISHING',
  'UPHOLSTERY',
  'QC_INSPECTION',
  'DELIVERY_SCHEDULED',
  'INSTALLED_COMPLETED',
];

export function minorIntToKes(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

function paymentAccountCode(method?: HlkfPaymentMethod | null): string {
  if (method === 'cash') return '1010';
  if (method === 'bank') return '1030';
  if (method === 'credit') return '1100';
  return '1020';
}

function toPostingJournalInput(
  entry: JournalEntryRecord,
  sourceTypeOverride?: ErpJournalSourceType
): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id,
    entry_date: entry.entry_date,
    source_type: sourceTypeOverride || entry.source_type,
    source_id: entry.source_id || entry.id,
    memo: entry.memo,
    currency: entry.currency,
    fx_rate: entry.fx_rate,
    created_by: entry.created_by,
    lines: (entry.lines || []).map((l) => ({
      account_code: l.account_code,
      debit_minor: Math.round(l.debit_kes * 100),
      credit_minor: Math.round(l.credit_kes * 100),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  };
}

/**
 * Resolves effective-dated policy rule for business/branch without hardcoded constants.
 */
export function resolveEffectiveHlkfPolicy(
  rules: readonly HlkfPolicyRuleRecord[],
  opts: {
    branch_id: string;
    rule_key: HlkfPolicyRuleKey;
    as_of_date: string;
  }
): HlkfPolicyRuleRecord | null {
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
    const scoreA = a.branch_id === opts.branch_id ? 2 : a.branch_id === 'main' ? 1 : 0;
    const scoreB = b.branch_id === opts.branch_id ? 2 : b.branch_id === 'main' ? 1 : 0;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0] || null;
}

/**
 * Computes required curtain fabric length and expected yield given window measurements
 * and effective-dated hem allowance.
 */
export function computeCurtainFabricRequirement(opts: {
  window_width_cm: number;
  window_drop_cm: number;
  fullness_ratio_bps: number;
  hem_allowance_cm: number;
  panels_count: number;
  fabric_width_cm: number;
}): {
  gathered_width_cm: number;
  drops_needed: number;
  cut_length_per_drop_cm: number;
  total_required_cm: number;
  required_metres_milli: number;
  estimated_yield_bps: number;
} {
  const winW = Math.max(20, Number(opts.window_width_cm || 0));
  const winDrop = Math.max(20, Number(opts.window_drop_cm || 0));
  const fullnessBps = Math.max(10_000, Math.round(Number(opts.fullness_ratio_bps || 20_000)));
  const hemCm = Math.max(0, Number(opts.hem_allowance_cm || 0));
  const panels = Math.max(1, Math.round(Number(opts.panels_count || 2)));
  const fabW = Math.max(50, Number(opts.fabric_width_cm || 150));

  const gatheredWidthCm = Math.ceil((winW * fullnessBps) / 10_000);
  const rawDrops = Math.max(panels, Math.ceil(gatheredWidthCm / fabW));
  // Keep panel symmetry when splitting across >=2 panels
  const dropsNeeded =
    panels >= 2 && rawDrops % panels !== 0
      ? rawDrops + (panels - (rawDrops % panels))
      : rawDrops;
  const cutLengthPerDropCm = Math.ceil(winDrop + hemCm);
  const totalRequiredCm = Math.ceil(dropsNeeded * cutLengthPerDropCm);
  const netPatternCm = dropsNeeded * winDrop;
  const estimatedYieldBps =
    totalRequiredCm > 0
      ? Math.min(10_000, Math.round((netPatternCm * 10_000) / totalRequiredCm))
      : 10_000;

  return {
    gathered_width_cm: gatheredWidthCm,
    drops_needed: dropsNeeded,
    cut_length_per_drop_cm: cutLengthPerDropCm,
    total_required_cm: totalRequiredCm,
    required_metres_milli: Math.round(totalRequiredCm * 10), // 1 cm = 10 milli-metres
    estimated_yield_bps: estimatedYieldBps,
  };
}

/**
 * Evaluates a fabric/curtain roll cut, classifies usable offcuts vs unusable scrap
 * against effective-dated min_reusable_offcut_cm policy, and computes integer minor costs.
 */
export function evaluateFabricRollCut(opts: {
  roll: Pick<
    LinenFabricRollRecord,
    'id' | 'remaining_length_cm' | 'cost_per_metre_minor' | 'sell_price_per_metre_minor' | 'status'
  >;
  cut_length_cm: number;
  scrap_cm?: number;
  create_offcut_roll?: boolean;
  offcut_length_cm?: number;
  min_reusable_offcut_cm: number;
  override_sale_revenue_minor?: number;
}): {
  cut_length_cm: number;
  explicit_scrap_cm: number;
  auto_scrap_remainder_cm: number;
  total_scrap_cm: number;
  offcut_generated_cm: number;
  total_consumed_cm: number;
  remaining_after_cm: number;
  roll_next_status: FabricRollStatus;
  yield_bps: number;
  material_cost_minor: number;
  scrap_loss_minor: number;
  sale_revenue_minor: number;
} {
  const remBefore = Math.max(0, Math.round(Number(opts.roll.remaining_length_cm || 0)));
  const cutCm = Math.round(Number(opts.cut_length_cm || 0));
  const explicitScrapCm = Math.max(0, Math.round(Number(opts.scrap_cm || 0)));
  const requestedOffcutCm = opts.create_offcut_roll
    ? Math.max(0, Math.round(Number(opts.offcut_length_cm || 0)))
    : 0;
  const minReusable = Math.max(0, Math.round(Number(opts.min_reusable_offcut_cm || 0)));

  if (cutCm <= 0) {
    throw new HlkfDomainError('INVALID_CUT_LENGTH', 'Cut length (cm) must be greater than zero.');
  }
  const directTakeCm = cutCm + explicitScrapCm + requestedOffcutCm;
  if (directTakeCm > remBefore) {
    throw new HlkfDomainError(
      'INSUFFICIENT_ROLL_LENGTH',
      `Requested ${directTakeCm}cm exceeds remaining roll length (${remBefore}cm).`,
      409
    );
  }

  let remainingAfterCm = remBefore - directTakeCm;
  let autoScrapRemainderCm = 0;
  let offcutGeneratedCm = requestedOffcutCm;

  if (remainingAfterCm > 0 && remainingAfterCm < minReusable) {
    // Below effective-dated reusable threshold: write off remainder as scrap
    autoScrapRemainderCm = remainingAfterCm;
    remainingAfterCm = 0;
  } else if (opts.create_offcut_roll && requestedOffcutCm === 0 && remainingAfterCm >= minReusable) {
    // Caller asked to tag remainder as an offcut piece
    offcutGeneratedCm = remainingAfterCm;
    remainingAfterCm = 0;
  }

  const totalScrapCm = explicitScrapCm + autoScrapRemainderCm;
  const totalConsumedCm = cutCm + totalScrapCm;
  const yieldBps =
    totalConsumedCm > 0
      ? Math.min(10_000, Math.round((cutCm * 10_000) / totalConsumedCm))
      : 10_000;

  const costPerCmMinor = Number(opts.roll.cost_per_metre_minor || 0) / 100;
  const sellPerCmMinor = Number(opts.roll.sell_price_per_metre_minor || 0) / 100;

  const materialCostMinor = Math.max(0, Math.round(cutCm * costPerCmMinor));
  const scrapLossMinor = Math.max(0, Math.round(totalScrapCm * costPerCmMinor));
  const saleRevenueMinor =
    opts.override_sale_revenue_minor !== undefined
      ? Math.max(0, Math.round(opts.override_sale_revenue_minor))
      : Math.max(0, Math.round(cutCm * sellPerCmMinor));

  let rollNextStatus: FabricRollStatus = 'ACTIVE';
  if (remainingAfterCm <= 0) {
    rollNextStatus = 'DEPLETED';
  } else if (remainingAfterCm <= minReusable * 3) {
    rollNextStatus = 'OFFCUT';
  }

  return {
    cut_length_cm: cutCm,
    explicit_scrap_cm: explicitScrapCm,
    auto_scrap_remainder_cm: autoScrapRemainderCm,
    total_scrap_cm: totalScrapCm,
    offcut_generated_cm: offcutGeneratedCm,
    total_consumed_cm: totalConsumedCm,
    remaining_after_cm: remainingAfterCm,
    roll_next_status: rollNextStatus,
    yield_bps: yieldBps,
    material_cost_minor: materialCostMinor,
    scrap_loss_minor: scrapLossMinor,
    sale_revenue_minor: saleRevenueMinor,
  };
}

/**
 * Balanced GL journal for fabric roll cut:
 * - If counter sale recorded: Dr Cash/M-Pesa/Bank -> Cr 4010 Revenue (+ Dr 5010 COGS / Cr 1300 Inv)
 * - If scrap loss > 0: Dr 5105 Fabric Scrap Loss -> Cr 1300 Inventory Asset
 */
export function buildFabricCutJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  cut_id: string;
  roll_code: string;
  material_cost_minor: number;
  scrap_loss_minor: number;
  sale_revenue_minor: number;
  payment_method?: HlkfPaymentMethod | null;
  record_counter_sale?: boolean;
  created_by?: string;
}): PostingJournalInput | null {
  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  const saleRev = opts.record_counter_sale ? Math.max(0, Math.round(opts.sale_revenue_minor)) : 0;
  const matCost = opts.record_counter_sale ? Math.max(0, Math.round(opts.material_cost_minor)) : 0;
  const scrapLoss = Math.max(0, Math.round(opts.scrap_loss_minor));

  if (saleRev > 0) {
    lines.push(
      {
        account_code: paymentAccountCode(opts.payment_method || 'mpesa'),
        debit_kes: minorIntToKes(saleRev),
        credit_kes: 0,
        line_memo: `Fabric cut sale (${opts.roll_code})`,
      },
      {
        account_code: '4010',
        debit_kes: 0,
        credit_kes: minorIntToKes(saleRev),
        line_memo: `Merchandise revenue (${opts.roll_code})`,
      }
    );
  }
  if (matCost > 0) {
    lines.push(
      {
        account_code: '5010',
        debit_kes: minorIntToKes(matCost),
        credit_kes: 0,
        line_memo: `Fabric COGS (${opts.roll_code})`,
      },
      {
        account_code: '1300',
        debit_kes: 0,
        credit_kes: minorIntToKes(matCost),
        line_memo: `Inventory relieved (${opts.roll_code})`,
      }
    );
  }
  if (scrapLoss > 0) {
    lines.push(
      {
        account_code: '5105',
        debit_kes: minorIntToKes(scrapLoss),
        credit_kes: 0,
        line_memo: `Offcut/trimming scrap (${opts.roll_code})`,
      },
      {
        account_code: '1300',
        debit_kes: 0,
        credit_kes: minorIntToKes(scrapLoss),
        line_memo: `Inventory scrap write-off (${opts.roll_code})`,
      }
    );
  }

  if (lines.length < 2) return null;

  const entry = buildBalancedJournalEntry({
    id: `jrn_lcut_${opts.cut_id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: saleRev > 0 ? 'POS_SALE' : 'INVENTORY_WRITEDOWN',
    source_id: opts.cut_id,
    memo: `Fabric cut & offcut yield (${opts.roll_code})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, saleRev > 0 ? 'POS_SALE' : 'INVENTORY_WRITEDOWN');
}

export function buildLinenCustomOrderDepositJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  order: Pick<
    LinenCustomOrderRecord,
    'id' | 'order_no' | 'customer_name' | 'deposit_paid_minor' | 'payment_method'
  >;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.max(0, Math.round(opts.order.deposit_paid_minor));
  if (amt <= 0) {
    throw new HlkfDomainError('INVALID_DEPOSIT', 'Deposit amount must be positive.');
  }
  const kes = minorIntToKes(amt);
  const entry = buildBalancedJournalEntry({
    id: `jrn_lco_dep_${opts.order.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'DEFERRED_REVENUE',
    source_id: opts.order.id,
    memo: `Linen custom order deposit ${opts.order.order_no} (${opts.order.customer_name})`,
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
        line_memo: `Customer retainer ${opts.order.order_no}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'DEFERRED_REVENUE');
}

export function buildLinenCustomOrderCompletionJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  order: Pick<
    LinenCustomOrderRecord,
    | 'id'
    | 'order_no'
    | 'customer_name'
    | 'quoted_total_minor'
    | 'tax_minor'
    | 'deposit_paid_minor'
    | 'actual_material_cost_minor'
    | 'payment_method'
  >;
  final_payment_method?: HlkfPaymentMethod;
  created_by?: string;
}): PostingJournalInput {
  const grossMinor = Math.max(0, Math.round(opts.order.quoted_total_minor));
  const taxMinor = Math.max(0, Math.min(grossMinor, Math.round(opts.order.tax_minor || 0)));
  const netRevMinor = Math.max(0, grossMinor - taxMinor);
  const depositMinor = Math.max(0, Math.min(grossMinor, Math.round(opts.order.deposit_paid_minor)));
  const balanceMinor = Math.max(0, grossMinor - depositMinor);
  const cogsMinor = Math.max(0, Math.round(opts.order.actual_material_cost_minor || 0));

  if (grossMinor <= 0) {
    throw new HlkfDomainError('INVALID_ORDER_TOTAL', 'Custom order total must be positive.');
  }

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  if (depositMinor > 0) {
    lines.push({
      account_code: '2320',
      debit_kes: minorIntToKes(depositMinor),
      credit_kes: 0,
      line_memo: `Release deposit ${opts.order.order_no}`,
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
  if (netRevMinor > 0) {
    lines.push({
      account_code: '4020',
      debit_kes: 0,
      credit_kes: minorIntToKes(netRevMinor),
      line_memo: `Custom curtain/linen revenue ${opts.order.order_no}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorIntToKes(taxMinor),
      line_memo: `Output VAT ${opts.order.order_no}`,
    });
  }
  if (cogsMinor > 0) {
    lines.push(
      {
        account_code: '5010',
        debit_kes: minorIntToKes(cogsMinor),
        credit_kes: 0,
        line_memo: `Material COGS ${opts.order.order_no}`,
      },
      {
        account_code: '1300',
        debit_kes: 0,
        credit_kes: minorIntToKes(cogsMinor),
        line_memo: `Fabric/material relieved ${opts.order.order_no}`,
      }
    );
  }

  const entry = buildBalancedJournalEntry({
    id: `jrn_lco_cmp_${opts.order.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.order.id,
    memo: `Complete linen custom order ${opts.order.order_no} (${opts.order.customer_name})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'POS_SALE');
}

/**
 * Computes component-level buildable stock, cost rollup, loose-retail comparison & margin
 * for each Kitchen Set definition.
 */
export function evaluateKitchenSetsAvailability(
  sets: readonly KitchenSetDefinitionRecord[],
  skuStockById: ReadonlyMap<string, number>
): KitchenSetDefinitionRecord[] {
  return sets.map((s) => {
    const components = s.components || [];
    let componentCostMinor = 0;
    let looseRetailMinor = 0;
    let buildableSets = components.length > 0 ? Number.POSITIVE_INFINITY : 0;
    let bottleneck: string | null = null;

    for (const c of components) {
      const qtyPer = Math.max(0.001, Number(c.qty_per_set || 1));
      componentCostMinor += Math.round(qtyPer * Math.max(0, Number(c.unit_cost_minor || 0)));
      looseRetailMinor += Math.round(qtyPer * Math.max(0, Number(c.loose_sell_price_minor || 0)));
      const stockAvail = Math.max(0, Number(skuStockById.get(c.component_sku_id) ?? 0));
      const possible = Math.floor(stockAvail / qtyPer);
      if (possible < buildableSets) {
        buildableSets = possible;
        bottleneck = c.component_name;
      }
    }

    if (!Number.isFinite(buildableSets)) buildableSets = 0;
    const effectiveCost =
      componentCostMinor > 0 ? componentCostMinor : Math.max(0, s.total_component_cost_minor);
    const effectiveLoose =
      looseRetailMinor > 0 ? looseRetailMinor : Math.max(0, s.total_loose_retail_minor);
    const sellPrice = Math.max(0, Number(s.set_sell_price_minor || 0));
    const marginMinor = sellPrice - effectiveCost;
    const marginBps = sellPrice > 0 ? Math.round((marginMinor * 10_000) / sellPrice) : 0;
    const assembled = Math.max(0, Number(s.assembled_stock_qty || 0));

    return {
      ...s,
      total_component_cost_minor: effectiveCost,
      total_loose_retail_minor: effectiveLoose,
      buildable_sets: buildableSets,
      total_effective_sets: assembled + buildableSets,
      bottleneck_component: bottleneck,
      set_margin_minor: marginMinor,
      set_margin_bps: marginBps,
      bundle_savings_minor: Math.max(0, effectiveLoose - sellPrice),
    };
  });
}

/**
 * Balanced GL journal for Kitchen breakage & replacement tracking:
 * - WRITE_OFF / STOCK_REPLACEMENT: Dr 5105 Breakage & Shrinkage Loss / Cr 1300 Inventory Asset
 * - SUPPLIER_CLAIM: Dr 1140 Supplier Claims Receivable / Cr 1300 Inventory Asset
 */
export function buildKitchenBreakageJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  log_id: string;
  log_no: string;
  item_name: string;
  resolution_action: KitchenBreakageResolution;
  total_cost_minor: number;
  created_by?: string;
}): PostingJournalInput {
  const cost = Math.max(0, Math.round(opts.total_cost_minor));
  if (cost <= 0) {
    throw new HlkfDomainError('INVALID_BREAKAGE_COST', 'Breakage total cost must be positive.');
  }
  const kes = minorIntToKes(cost);
  const debitAcct = opts.resolution_action === 'SUPPLIER_CLAIM' ? '1140' : '5105';
  const debitMemo =
    opts.resolution_action === 'SUPPLIER_CLAIM'
      ? `Supplier defect claim ${opts.log_no} (${opts.item_name})`
      : opts.resolution_action === 'STOCK_REPLACEMENT'
        ? `Customer replacement cost ${opts.log_no} (${opts.item_name})`
        : `Breakage write-off ${opts.log_no} (${opts.item_name})`;

  const entry = buildBalancedJournalEntry({
    id: `jrn_kbrk_${opts.log_id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'INVENTORY_WRITEDOWN',
    source_id: opts.log_id,
    memo: `Kitchen breakage ${opts.log_no} (${opts.resolution_action})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: debitAcct,
        debit_kes: kes,
        credit_kes: 0,
        line_memo: debitMemo,
      },
      {
        account_code: '1300',
        debit_kes: 0,
        credit_kes: kes,
        line_memo: `Inventory relieved ${opts.log_no}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'INVENTORY_WRITEDOWN');
}

export function computeWarrantyDates(
  startDateIso: string,
  months: number
): { warranty_start_date: string; warranty_end_date: string } {
  const cleanStart = /^\d{4}-\d{2}-\d{2}$/.test(startDateIso)
    ? startDateIso
    : new Date().toISOString().slice(0, 10);
  const [y, m, d] = cleanStart.split('-').map((n) => Number(n));
  const dt = new Date(Date.UTC(y, m - 1 + Math.max(1, Math.round(months || 12)), d));
  return {
    warranty_start_date: cleanStart,
    warranty_end_date: dt.toISOString().slice(0, 10),
  };
}

export function buildFurnitureDepositJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  order: Pick<
    FurnitureCustomOrderRecord,
    'id' | 'order_no' | 'customer_name' | 'deposit_paid_minor' | 'payment_method'
  >;
  created_by?: string;
}): PostingJournalInput {
  const amt = Math.max(0, Math.round(opts.order.deposit_paid_minor));
  if (amt <= 0) {
    throw new HlkfDomainError('INVALID_DEPOSIT', 'Furniture order deposit must be positive.');
  }
  const kes = minorIntToKes(amt);
  const entry = buildBalancedJournalEntry({
    id: `jrn_furn_dep_${opts.order.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'DEFERRED_REVENUE',
    source_id: opts.order.id,
    memo: `Furniture custom order deposit ${opts.order.order_no} (${opts.order.customer_name})`,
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
        line_memo: `Custom workshop retainer ${opts.order.order_no}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'DEFERRED_REVENUE');
}

export function buildFurnitureCompletionJournal(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  entry_date: string;
  order: Pick<
    FurnitureCustomOrderRecord,
    | 'id'
    | 'order_no'
    | 'customer_name'
    | 'quoted_price_minor'
    | 'installation_fee_minor'
    | 'tax_minor'
    | 'deposit_paid_minor'
    | 'payment_method'
  >;
  final_payment_method?: HlkfPaymentMethod;
  warranty_reserve_bps?: number;
  created_by?: string;
}): PostingJournalInput {
  const grossMinor =
    Math.max(0, Math.round(opts.order.quoted_price_minor)) +
    Math.max(0, Math.round(opts.order.installation_fee_minor || 0));
  const taxMinor = Math.max(0, Math.min(grossMinor, Math.round(opts.order.tax_minor || 0)));
  const netRevMinor = Math.max(0, grossMinor - taxMinor);
  const depositMinor = Math.max(0, Math.min(grossMinor, Math.round(opts.order.deposit_paid_minor)));
  const balanceMinor = Math.max(0, grossMinor - depositMinor);

  if (grossMinor <= 0) {
    throw new HlkfDomainError('INVALID_ORDER_TOTAL', 'Furniture order total must be positive.');
  }

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  if (depositMinor > 0) {
    lines.push({
      account_code: '2320',
      debit_kes: minorIntToKes(depositMinor),
      credit_kes: 0,
      line_memo: `Apply customer deposit ${opts.order.order_no}`,
    });
  }
  if (balanceMinor > 0) {
    const method = opts.final_payment_method || opts.order.payment_method;
    lines.push({
      account_code: paymentAccountCode(method),
      debit_kes: minorIntToKes(balanceMinor),
      credit_kes: 0,
      line_memo: `Final balance via ${method}`,
    });
  }
  if (netRevMinor > 0) {
    lines.push({
      account_code: '4020',
      debit_kes: 0,
      credit_kes: minorIntToKes(netRevMinor),
      line_memo: `Custom furniture & installation revenue ${opts.order.order_no}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorIntToKes(taxMinor),
      line_memo: `Output VAT ${opts.order.order_no}`,
    });
  }

  const reserveBps = Math.max(0, Math.round(opts.warranty_reserve_bps || 0));
  const reserveMinor = reserveBps > 0 ? Math.round((netRevMinor * reserveBps) / 10_000) : 0;
  if (reserveMinor > 0) {
    lines.push(
      {
        account_code: '5230',
        debit_kes: minorIntToKes(reserveMinor),
        credit_kes: 0,
        line_memo: `Furniture warranty reserve provision ${opts.order.order_no}`,
      },
      {
        account_code: '2400',
        debit_kes: 0,
        credit_kes: minorIntToKes(reserveMinor),
        line_memo: `Warranty reserve liability ${opts.order.order_no}`,
      }
    );
  }

  const entry = buildBalancedJournalEntry({
    id: `jrn_furn_cmp_${opts.order.id}`,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    entry_date: opts.entry_date,
    source_type: 'POS_SALE',
    source_id: opts.order.id,
    memo: `Furniture installation & revenue settlement ${opts.order.order_no} (${opts.order.customer_name})`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'POS_SALE');
}

/**
 * Generates unified custom-order profitability and manufacturing variance reports
 * for Home & Linen, Kitchen, and Furniture in O(N) single pass.
 */
export function computeHomeKitchenFurnitureReport(opts: {
  as_of_date: string;
  variance_alert_threshold_bps: number;
  rolls: readonly LinenFabricRollRecord[];
  cut_logs: readonly LinenCutLogRecord[];
  linen_orders: readonly LinenCustomOrderRecord[];
  kitchen_sets: readonly KitchenSetDefinitionRecord[];
  breakage_logs: readonly KitchenBreakageLogRecord[];
  furniture_orders: readonly FurnitureCustomOrderRecord[];
  production_orders: readonly ProductionOrderRecord[];
  production_variances: readonly ProductionCostVarianceRecord[];
}): HomeKitchenFurnitureReport {
  const prodOrderById = new Map(opts.production_orders.map((po) => [po.id, po]));
  const varByProdOrderId = new Map<string, ProductionCostVarianceRecord>();
  for (const v of opts.production_variances) {
    varByProdOrderId.set(v.production_order_id, v);
  }

  const profitRows: CustomOrderProfitabilityRow[] = [];

  for (const lo of opts.linen_orders) {
    if (lo.status === 'CANCELLED') continue;
    const revMinor = Math.max(0, Number(lo.quoted_total_minor || 0) - Number(lo.tax_minor || 0));
    const matMinor = Math.max(0, Number(lo.actual_material_cost_minor || 0));
    const labMinor = Math.max(0, Number(lo.actual_labour_cost_minor || 0));
    const scrapMinor = Math.max(0, Number(lo.actual_scrap_cost_minor || 0));
    const totalCost = matMinor + labMinor + scrapMinor;
    const gp = revMinor - totalCost;
    const marginBps = revMinor > 0 ? Math.round((gp * 10_000) / revMinor) : 0;
    profitRows.push({
      id: lo.id,
      order_no: lo.order_no,
      domain: 'HOME_LINEN',
      customer_name: lo.customer_name,
      item_label: `${lo.order_category} · ${lo.fabric_name || 'Custom Linen'}`,
      status_or_stage: lo.status,
      quoted_revenue_minor: revMinor,
      deposit_paid_minor: Number(lo.deposit_paid_minor || 0),
      actual_material_minor: matMinor,
      actual_labour_minor: labMinor,
      actual_overhead_minor: 0,
      scrap_cost_minor: scrapMinor,
      total_actual_cost_minor: totalCost,
      gross_profit_minor: gp,
      margin_bps: marginBps,
    });
  }

  const varRows: ManufacturingVarianceReportRow[] = [];
  const alertThresholdBps = Math.max(0, Math.round(opts.variance_alert_threshold_bps || 500));

  for (const fo of opts.furniture_orders) {
    if (fo.stage === 'CANCELLED') continue;
    const po = fo.production_order_id ? prodOrderById.get(fo.production_order_id) : undefined;
    const vRec = po ? varByProdOrderId.get(po.id) : undefined;

    const revMinor = Math.max(
      0,
      Number(fo.quoted_price_minor || 0) +
        Number(fo.installation_fee_minor || 0) -
        Number(fo.tax_minor || 0)
    );
    const matMinor = po
      ? Math.max(Number(po.actual_material_minor || 0), Number(fo.actual_material_minor || 0))
      : Number(fo.actual_material_minor || 0);
    const labMinor = po
      ? Math.max(Number(po.actual_labour_minor || 0), Number(fo.actual_labour_minor || 0))
      : Number(fo.actual_labour_minor || 0);
    const ohMinor = po
      ? Math.max(Number(po.actual_overhead_minor || 0), Number(fo.actual_overhead_minor || 0))
      : Number(fo.actual_overhead_minor || 0);

    const totalCost = matMinor + labMinor + ohMinor;
    const gp = revMinor - totalCost;
    const marginBps = revMinor > 0 ? Math.round((gp * 10_000) / revMinor) : 0;

    profitRows.push({
      id: fo.id,
      order_no: fo.order_no,
      domain: 'FURNITURE',
      customer_name: fo.customer_name,
      item_label: `${fo.piece_name} (${fo.primary_material} / ${fo.finish_option})`,
      status_or_stage: fo.stage,
      quoted_revenue_minor: revMinor,
      deposit_paid_minor: Number(fo.deposit_paid_minor || 0),
      actual_material_minor: matMinor,
      actual_labour_minor: labMinor,
      actual_overhead_minor: ohMinor,
      scrap_cost_minor: 0,
      total_actual_cost_minor: totalCost,
      gross_profit_minor: gp,
      margin_bps: marginBps,
    });

    const stdCost = po
      ? Number(po.std_material_minor || 0) +
        Number(po.std_labour_minor || 0) +
        Number(po.std_overhead_minor || 0)
      : Number(fo.std_cost_minor || 0);
    const matPriceVar = vRec ? Number(vRec.material_price_var_minor || 0) : 0;
    const matUsageVar = vRec
      ? Number(vRec.material_usage_var_minor || 0)
      : po
        ? matMinor - Number(po.std_material_minor || 0)
        : 0;
    const labRateVar = vRec ? Number(vRec.labour_rate_var_minor || 0) : 0;
    const labEffVar = vRec
      ? Number(vRec.labour_efficiency_var_minor || 0)
      : po
        ? labMinor - Number(po.std_labour_minor || 0)
        : 0;
    const ohVar = vRec
      ? Number(vRec.overhead_var_minor || 0)
      : po
        ? ohMinor - Number(po.std_overhead_minor || 0)
        : 0;
    const totalVar = vRec
      ? Number(vRec.total_variance_minor || 0)
      : stdCost > 0
        ? totalCost - stdCost
        : Number(fo.total_variance_minor || 0);
    const varBps = stdCost > 0 ? Math.round((Math.abs(totalVar) * 10_000) / stdCost) : 0;

    if (po || stdCost > 0 || totalCost > 0) {
      varRows.push({
        furniture_order_id: fo.id,
        order_no: fo.order_no,
        piece_name: fo.piece_name,
        customer_name: fo.customer_name,
        production_order_id: po?.id || fo.production_order_id || '',
        production_order_no: po?.order_no || null,
        stage: fo.stage,
        std_cost_minor: stdCost,
        actual_cost_minor: totalCost,
        material_price_var_minor: matPriceVar,
        material_usage_var_minor: matUsageVar,
        labour_rate_var_minor: labRateVar,
        labour_efficiency_var_minor: labEffVar,
        overhead_var_minor: ohVar,
        total_variance_minor: totalVar,
        variance_bps: varBps,
        is_unfavourable: totalVar > 0,
        exceeds_alert_threshold: varBps > alertThresholdBps && totalVar > 0,
      });
    }
  }

  const totalRev = profitRows.reduce((s, r) => s + r.quoted_revenue_minor, 0);
  const totalDep = profitRows.reduce((s, r) => s + r.deposit_paid_minor, 0);
  const totalCost = profitRows.reduce((s, r) => s + r.total_actual_cost_minor, 0);
  const totalProfit = totalRev - totalCost;

  const totalCutCm = opts.cut_logs.reduce((s, c) => s + Number(c.cut_length_cm || 0), 0);
  const totalScrapCm = opts.cut_logs.reduce((s, c) => s + Number(c.scrap_cm || 0), 0);
  const totalConsumedCm = totalCutCm + totalScrapCm;

  return {
    as_of_date: opts.as_of_date,
    variance_alert_threshold_bps: alertThresholdBps,
    custom_order_profitability: {
      rows: profitRows,
      order_count: profitRows.length,
      total_revenue_minor: totalRev,
      total_deposits_minor: totalDep,
      total_cost_minor: totalCost,
      total_profit_minor: totalProfit,
      avg_margin_bps: totalRev > 0 ? Math.round((totalProfit * 10_000) / totalRev) : 0,
    },
    manufacturing_variances: {
      rows: varRows,
      order_count: varRows.length,
      total_std_cost_minor: varRows.reduce((s, r) => s + r.std_cost_minor, 0),
      total_actual_cost_minor: varRows.reduce((s, r) => s + r.actual_cost_minor, 0),
      total_material_var_minor: varRows.reduce(
        (s, r) => s + r.material_price_var_minor + r.material_usage_var_minor,
        0
      ),
      total_labour_var_minor: varRows.reduce(
        (s, r) => s + r.labour_rate_var_minor + r.labour_efficiency_var_minor,
        0
      ),
      total_overhead_var_minor: varRows.reduce((s, r) => s + r.overhead_var_minor, 0),
      total_variance_minor: varRows.reduce((s, r) => s + r.total_variance_minor, 0),
      alert_count: varRows.filter((r) => r.exceeds_alert_threshold).length,
    },
    linen_yield_summary: {
      active_rolls_count: opts.rolls.filter((r) => r.status === 'ACTIVE').length,
      usable_offcuts_count: opts.rolls.filter((r) => r.status === 'OFFCUT').length,
      total_remaining_cm: opts.rolls.reduce((s, r) => s + Number(r.remaining_length_cm || 0), 0),
      total_cut_cm: totalCutCm,
      total_scrap_cm: totalScrapCm,
      avg_yield_bps:
        totalConsumedCm > 0 ? Math.round((totalCutCm * 10_000) / totalConsumedCm) : 10_000,
      total_scrap_loss_minor: opts.cut_logs.reduce(
        (s, c) => s + Number(c.scrap_loss_minor || 0),
        0
      ),
    },
    kitchen_sets_summary: {
      sets_count: opts.kitchen_sets.length,
      total_buildable_sets: opts.kitchen_sets.reduce(
        (s, ks) => s + Number(ks.buildable_sets || 0),
        0
      ),
      total_effective_sets: opts.kitchen_sets.reduce(
        (s, ks) => s + Number(ks.total_effective_sets || 0),
        0
      ),
      low_component_sets_count: opts.kitchen_sets.filter((ks) => (ks.buildable_sets || 0) <= 1)
        .length,
      breakage_incidents_count: opts.breakage_logs.length,
      total_breakage_loss_minor: opts.breakage_logs.reduce(
        (s, b) => s + Number(b.total_cost_minor || 0),
        0
      ),
    },
  };
}
