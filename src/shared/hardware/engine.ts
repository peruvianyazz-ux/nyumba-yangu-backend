import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type {
  CuttingDimensionMode,
  HardwareBoqLineRecord,
  HardwareBoqRecord,
  HardwareContractorRecord,
  HardwareCuttingJobRecord,
  HardwareDeliveryRecord,
  HardwareDimensionalItemRecord,
  HardwareDimensionType,
  HardwarePolicyRuleRecord,
  HardwareProgressClaimRecord,
  HardwareProjectInvoiceRecord,
  HardwareProjectMaterialIssueRecord,
  HardwareProjectProfitabilityRow,
  HardwareQuotationRecord,
  HardwareRuleKey,
  HardwareStockPieceRecord,
  HardwareSupplierComparisonGroup,
  HardwareSupplierQuoteRecord,
  HardwareTaxRuleRecord,
} from './types.ts';

export const HW_AR_ACCOUNT_CODE = '1100';
export const HW_RETENTION_AR_ACCOUNT_CODE = '1125';
export const HW_INVENTORY_ACCOUNT_CODE = '1300';
export const HW_WIP_ACCOUNT_CODE = '1345';
export const HW_OUTPUT_VAT_ACCOUNT_CODE = '2100';
export const HW_SALES_REVENUE_ACCOUNT_CODE = '4010';
export const HW_PROJECT_REVENUE_ACCOUNT_CODE = '4020';
export const HW_COGS_ACCOUNT_CODE = '5010';
export const HW_WASTAGE_ACCOUNT_CODE = '5105';
export const HW_DELIVERY_EXPENSE_ACCOUNT_CODE = '5225';

export function cashAccountForHardwareMethod(
  method: 'cash' | 'mpesa' | 'bank' | 'credit'
): string {
  if (method === 'cash') return '1010';
  if (method === 'bank') return '1030';
  if (method === 'mpesa') return '1020';
  return HW_AR_ACCOUNT_CODE;
}

function assertHardwareJournalViaErpEngine(input: PostingJournalInput): PostingJournalInput {
  const linesForAssertion = input.lines.map((l) => ({
    account_code: l.account_code,
    debit_kes: minorToKes(Math.max(0, Math.round(Number(l.debit_minor || 0)))),
    credit_kes: minorToKes(Math.max(0, Math.round(Number(l.credit_minor || 0)))),
    ...(l.line_memo ? { line_memo: l.line_memo } : {}),
    ...(l.dimension_tag ? { dimension_tag: l.dimension_tag } : {}),
  }));
  buildBalancedJournalEntry({
    id: input.id || `chk_${input.source_id}`,
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    currency: input.currency || 'KES',
    fx_rate: input.fx_rate ?? 1,
    created_by: input.created_by,
    created_at: input.created_at || new Date().toISOString(),
    lines: linesForAssertion,
  });
  const sumD = input.lines.reduce(
    (s, l) => s + Math.max(0, Math.round(Number(l.debit_minor || 0))),
    0
  );
  const sumC = input.lines.reduce(
    (s, l) => s + Math.max(0, Math.round(Number(l.credit_minor || 0))),
    0
  );
  if (sumD !== sumC || sumD <= 0) {
    throw new Error(
      `Unbalanced hardware journal (${input.source_type}): debit=${sumD} credit=${sumC}`
    );
  }
  return input;
}

// ============================================================================
// 1. UNIT CONVERSION & DIMENSIONAL PRICING
// ============================================================================

const LENGTH_TO_MM: Record<string, number> = {
  mm: 1,
  cm: 10,
  m: 1000,
  meter: 1000,
  meters: 1000,
  metre: 1000,
  metres: 1000,
  in: 25.4,
  inch: 25.4,
  inches: 25.4,
  ft: 304.8,
  foot: 304.8,
  feet: 304.8,
};

const AREA_TO_SQMM: Record<string, number> = {
  sqmm: 1,
  mm2: 1,
  sqcm: 100,
  cm2: 100,
  sqm: 1_000_000,
  m2: 1_000_000,
  sqft: 92_903.04,
  ft2: 92_903.04,
};

const VOLUME_TO_ML: Record<string, number> = {
  ml: 1,
  cm3: 1,
  cc: 1,
  l: 1000,
  litre: 1000,
  litres: 1000,
  liter: 1000,
  m3: 1_000_000,
  cbm: 1_000_000,
  cft: 28_316.846592,
  ft3: 28_316.846592,
};

const WEIGHT_TO_GRAMS: Record<string, number> = {
  g: 1,
  gram: 1,
  grams: 1,
  kg: 1000,
  kilogram: 1000,
  tonne: 1_000_000,
  tonnes: 1_000_000,
  ton: 1_000_000,
  t: 1_000_000,
  lb: 453.59237,
};

export interface UnitSpecContext {
  dimension_type: HardwareDimensionType;
  standard_length_mm?: number;
  standard_width_mm?: number;
  standard_thickness_mm?: number;
  bag_weight_g?: number;
  density_kg_per_m3_x1000?: number;
}

function normUnit(u: string): string {
  return String(u || 'piece').trim().toLowerCase();
}

function resolveCanonicalBaseFactor(
  unitRaw: string,
  spec: UnitSpecContext
): { family: 'UNIT' | 'LENGTH' | 'AREA' | 'VOLUME' | 'WEIGHT'; factorToCanonical: number } {
  const u = normUnit(unitRaw);
  const lenMm = Math.max(0, Number(spec.standard_length_mm || 0));
  const widMm = Math.max(0, Number(spec.standard_width_mm || 0));
  const thkMm = Math.max(0, Number(spec.standard_thickness_mm || 0));
  const bagG = Math.max(0, Number(spec.bag_weight_g || 0));

  if (u in LENGTH_TO_MM) return { family: 'LENGTH', factorToCanonical: LENGTH_TO_MM[u] };
  if (u in AREA_TO_SQMM) return { family: 'AREA', factorToCanonical: AREA_TO_SQMM[u] };
  if (u in VOLUME_TO_ML) return { family: 'VOLUME', factorToCanonical: VOLUME_TO_ML[u] };
  if (u in WEIGHT_TO_GRAMS) return { family: 'WEIGHT', factorToCanonical: WEIGHT_TO_GRAMS[u] };

  if (u === 'length' || u === 'bar' || u === 'rod' || u === 'pipe') {
    if (lenMm > 0) return { family: 'LENGTH', factorToCanonical: lenMm };
  }
  if (u === 'sheet' || u === 'board' || u === 'panel' || u === 'tile') {
    if (lenMm > 0 && widMm > 0) return { family: 'AREA', factorToCanonical: lenMm * widMm };
  }
  if (u === 'bag' || u === 'sack' || u === 'drum') {
    if (bagG > 0) return { family: 'WEIGHT', factorToCanonical: bagG };
  }
  if (u === 'piece' || u === 'pc' || u === 'pcs' || u === 'unit') {
    if (spec.dimension_type === 'LENGTH' && lenMm > 0) {
      return { family: 'LENGTH', factorToCanonical: lenMm };
    }
    if (spec.dimension_type === 'AREA' && lenMm > 0 && widMm > 0) {
      return { family: 'AREA', factorToCanonical: lenMm * widMm };
    }
    if (spec.dimension_type === 'VOLUME' && lenMm > 0 && widMm > 0 && thkMm > 0) {
      return { family: 'VOLUME', factorToCanonical: (lenMm * widMm * thkMm) / 1000 };
    }
    if (spec.dimension_type === 'WEIGHT' && bagG > 0) {
      return { family: 'WEIGHT', factorToCanonical: bagG };
    }
  }
  return { family: 'UNIT', factorToCanonical: 1 };
}

/**
 * Converts a quantity in `fromUnit` into `toUnit`.
 * Supports intra-dimension conversions (mm/cm/m/ft/in/length, sqm/sqft/sheet, l/m3/cft, g/kg/tonne/bag)
 * and density-based VOLUME <-> WEIGHT conversions when `density_kg_per_m3_x1000` is set.
 */
export function convertDimensionalQty(opts: {
  qty: number;
  fromUnit: string;
  toUnit: string;
  spec: UnitSpecContext;
}): number {
  const qty = Number(opts.qty);
  if (!Number.isFinite(qty) || qty < 0) {
    throw new Error('Quantity must be a non-negative finite number.');
  }
  const fromNorm = normUnit(opts.fromUnit);
  const toNorm = normUnit(opts.toUnit);
  if (fromNorm === toNorm) return qty;

  const fromMeta = resolveCanonicalBaseFactor(fromNorm, opts.spec);
  const toMeta = resolveCanonicalBaseFactor(toNorm, opts.spec);

  if (fromMeta.family === toMeta.family) {
    return (qty * fromMeta.factorToCanonical) / toMeta.factorToCanonical;
  }

  // Cross-conversion: VOLUME <-> WEIGHT using density (kg/m3 * 1000)
  const densityKgPerM3 = Math.max(0, Number(opts.spec.density_kg_per_m3_x1000 || 0)) / 1000;
  if (densityKgPerM3 > 0) {
    // 1 ml = 1e-6 m3; grams = ml * densityKgPerM3 * 1000 / 1000 = ml * (densityKgPerM3 / 1000)
    //Wait: 1 m3 = 1,000,000 ml. 1 m3 weighs densityKgPerM3 kg = densityKgPerM3 * 1000 g.
    // So grams per ml = (densityKgPerM3 * 1000) / 1,000,000 = densityKgPerM3 / 1000.
    const gramsPerMl = densityKgPerM3 / 1000;
    if (fromMeta.family === 'VOLUME' && toMeta.family === 'WEIGHT') {
      const ml = qty * fromMeta.factorToCanonical;
      const grams = ml * gramsPerMl;
      return grams / toMeta.factorToCanonical;
    }
    if (fromMeta.family === 'WEIGHT' && toMeta.family === 'VOLUME') {
      const grams = qty * fromMeta.factorToCanonical;
      const ml = grams / gramsPerMl;
      return ml / toMeta.factorToCanonical;
    }
  }

  // Cross-conversion: LENGTH <-> AREA when sheet/plank width is fixed
  const stdWidMm = Math.max(0, Number(opts.spec.standard_width_mm || 0));
  if (stdWidMm > 0) {
    if (fromMeta.family === 'LENGTH' && toMeta.family === 'AREA') {
      const lenMm = qty * fromMeta.factorToCanonical;
      const sqmm = lenMm * stdWidMm;
      return sqmm / toMeta.factorToCanonical;
    }
    if (fromMeta.family === 'AREA' && toMeta.family === 'LENGTH') {
      const sqmm = qty * fromMeta.factorToCanonical;
      const lenMm = sqmm / stdWidMm;
      return lenMm / toMeta.factorToCanonical;
    }
  }

  throw new Error(
    `Incompatible units '${opts.fromUnit}' (${fromMeta.family}) and '${opts.toUnit}' (${toMeta.family}) for ${opts.spec.dimension_type} conversion.`
  );
}

export function computeDimensionalLinePricingMinor(opts: {
  qty: number;
  inputUnit: string;
  item: Pick<
    HardwareDimensionalItemRecord,
    | 'dimension_type'
    | 'pricing_unit'
    | 'unit_price_minor'
    | 'unit_cost_minor'
    | 'standard_length_mm'
    | 'standard_width_mm'
    | 'standard_thickness_mm'
    | 'bag_weight_g'
    | 'density_kg_per_m3_x1000'
  >;
  wastageBps?: number;
  taxRateBps?: number;
  taxInclusive?: boolean;
}): {
  requestedQty: number;
  pricingQty: number;
  pricingQtyMilli: number;
  grossPricingQtyMilli: number;
  lineSubtotalMinor: number;
  lineTaxMinor: number;
  lineTotalMinor: number;
  lineCostMinor: number;
} {
  const pricingQty = convertDimensionalQty({
    qty: opts.qty,
    fromUnit: opts.inputUnit,
    toUnit: opts.item.pricing_unit,
    spec: opts.item,
  });
  const pricingQtyMilli = Math.max(0, Math.round(pricingQty * 1000));
  const wastageBps = Math.max(0, Math.min(5000, Math.round(Number(opts.wastageBps || 0))));
  const grossPricingQtyMilli = Math.round((pricingQtyMilli * (10000 + wastageBps)) / 10000);

  const unitPrice = Math.max(0, Math.round(Number(opts.item.unit_price_minor || 0)));
  const unitCost = Math.max(0, Math.round(Number(opts.item.unit_cost_minor || 0)));
  const grossValMinor = Math.round((grossPricingQtyMilli * unitPrice) / 1000);
  const lineCostMinor = Math.round((grossPricingQtyMilli * unitCost) / 1000);

  const taxBps = Math.max(0, Math.round(Number(opts.taxRateBps || 0)));
  let lineSubtotalMinor = grossValMinor;
  let lineTaxMinor = 0;
  let lineTotalMinor = grossValMinor;

  if (taxBps > 0) {
    if (opts.taxInclusive) {
      lineSubtotalMinor = Math.round((grossValMinor * 10000) / (10000 + taxBps));
      lineTaxMinor = grossValMinor - lineSubtotalMinor;
      lineTotalMinor = grossValMinor;
    } else {
      lineSubtotalMinor = grossValMinor;
      lineTaxMinor = Math.round((grossValMinor * taxBps) / 10000);
      lineTotalMinor = lineSubtotalMinor + lineTaxMinor;
    }
  }

  return {
    requestedQty: opts.qty,
    pricingQty: Math.round(pricingQty * 1000) / 1000,
    pricingQtyMilli,
    grossPricingQtyMilli,
    lineSubtotalMinor,
    lineTaxMinor,
    lineTotalMinor,
    lineCostMinor,
  };
}

// ============================================================================
// 2. CUTTING & OFFCUT ALLOCATION ENGINE (1D LENGTH & 2D SHEET)
// ============================================================================

export interface CutRequestItem {
  length_mm: number;
  width_mm?: number;
  qty: number;
}

export interface CuttingAllocationOutput {
  source_piece_id: string;
  source_piece_code: string;
  was_existing_offcut: boolean;
  cut_length_mm: number;
  cut_width_mm: number;
  cut_qty: number;
  kerf_loss_mm: number;
  remnant_length_mm: number;
  remnant_width_mm: number;
  remnant_area_sqcm: number;
  is_reusable_remnant: boolean;
  remnant_value_minor: number;
  scrap_value_minor: number;
  cut_cost_minor: number;
  new_piece_status: 'AVAILABLE' | 'CONSUMED' | 'SCRAPPED';
}

export interface CuttingPlanResult {
  allocations: CuttingAllocationOutput[];
  total_cuts_count: number;
  total_cut_value_minor: number;
  offcuts_created_count: number;
  offcut_recovered_minor: number;
  wastage_value_minor: number;
  wastage_pct_bps: number;
  unfulfilled_cuts: Array<{ length_mm: number; width_mm: number }>;
}

/**
 * Deterministic First-Fit Decreasing cutting & offcut allocator.
 * Prioritizes reusing existing offcuts (`is_offcut = 1`) before opening full stock pieces.
 * Generates new reusable offcuts when remnant meets `minReusableMm` (1D) or `minReusableSqcm` (2D).
 */
export function allocateCuttingPlan(opts: {
  dimensionMode: CuttingDimensionMode;
  pieces: readonly HardwareStockPieceRecord[];
  requests: readonly CutRequestItem[];
  kerfMm: number;
  minReusableMm: number;
  minReusableSqcm: number;
}): CuttingPlanResult {
  const kerf = Math.max(0, Math.round(Number(opts.kerfMm || 0)));
  const minMm = Math.max(1, Math.round(Number(opts.minReusableMm || 300)));
  const minSqcm = Math.max(1, Math.round(Number(opts.minReusableSqcm || 900)));

  // Expand bounded cut units (cap total individual cuts to protect Worker CPU)
  const expanded: Array<{ length_mm: number; width_mm: number }> = [];
  for (const r of opts.requests) {
    const l = Math.max(1, Math.round(Number(r.length_mm || 0)));
    const w = opts.dimensionMode === '2D_SHEET' ? Math.max(1, Math.round(Number(r.width_mm || 0))) : 0;
    const count = Math.max(0, Math.min(200, Math.round(Number(r.qty || 0))));
    for (let i = 0; i < count; i += 1) {
      expanded.push({ length_mm: l, width_mm: w });
      if (expanded.length >= 250) break;
    }
    if (expanded.length >= 250) break;
  }

  // Sort requests largest-first (First-Fit Decreasing)
  expanded.sort((a, b) => {
    if (opts.dimensionMode === '2D_SHEET') {
      return b.length_mm * b.width_mm - a.length_mm * a.width_mm;
    }
    return b.length_mm - a.length_mm;
  });

  // Mutable working state for available pieces: offcuts sorted smallest-fit-first, then full stock
  const working = opts.pieces
    .filter((p) => p.status === 'AVAILABLE' && p.dimension_mode === opts.dimensionMode)
    .map((p) => ({
      id: p.id,
      piece_code: p.piece_code,
      is_offcut: Number(p.is_offcut) === 1,
      rem_len: Math.max(0, Math.round(p.remaining_length_mm)),
      rem_wid: Math.max(0, Math.round(p.remaining_width_mm)),
      rem_sqcm: Math.max(0, Math.round(p.remaining_area_sqcm)),
      rem_val: Math.max(0, Math.round(p.remaining_value_minor)),
      orig_val: Math.max(0, Math.round(p.remaining_value_minor)),
      orig_len: Math.max(1, Math.round(p.remaining_length_mm)),
      orig_sqcm: Math.max(1, Math.round(p.remaining_area_sqcm || (p.remaining_length_mm * Math.max(1, p.remaining_width_mm)) / 100)),
      cuts: [] as Array<{ length_mm: number; width_mm: number; kerf_mm: number }>,
    }))
    .sort((a, b) => {
      if (a.is_offcut !== b.is_offcut) return a.is_offcut ? -1 : 1;
      if (opts.dimensionMode === '2D_SHEET') return a.rem_sqcm - b.rem_sqcm;
      return a.rem_len - b.rem_len;
    });

  const unfulfilled: Array<{ length_mm: number; width_mm: number }> = [];

  for (const cut of expanded) {
    let matched = false;
    if (opts.dimensionMode === '1D_LENGTH') {
      for (const piece of working) {
        const needed = cut.length_mm + (piece.rem_len > cut.length_mm ? kerf : 0);
        const actualConsume = Math.min(piece.rem_len, needed);
        if (piece.rem_len >= cut.length_mm) {
          const kerfApplied = piece.rem_len >= cut.length_mm + kerf ? kerf : 0;
          piece.rem_len = Math.max(0, piece.rem_len - cut.length_mm - kerfApplied);
          piece.cuts.push({ length_mm: cut.length_mm, width_mm: 0, kerf_mm: kerfApplied });
          matched = true;
          void actualConsume;
          break;
        }
      }
    } else {
      const cutAreaSqcm = Math.max(1, Math.round(((cut.length_mm + kerf) * (cut.width_mm + kerf)) / 100));
      for (const piece of working) {
        const fitsDirect =
          piece.rem_len >= cut.length_mm &&
          piece.rem_wid >= cut.width_mm &&
          piece.rem_sqcm >= cutAreaSqcm;
        const fitsRotated =
          piece.rem_len >= cut.width_mm &&
          piece.rem_wid >= cut.length_mm &&
          piece.rem_sqcm >= cutAreaSqcm;
        if (fitsDirect || fitsRotated) {
          piece.rem_sqcm = Math.max(0, piece.rem_sqcm - cutAreaSqcm);
          // Approximate bounding remaining strip for guillotine tracking
          if (fitsDirect) {
            piece.rem_len = Math.max(0, piece.rem_len - cut.length_mm - (piece.rem_len > cut.length_mm ? kerf : 0));
          } else {
            piece.rem_len = Math.max(0, piece.rem_len - cut.width_mm - (piece.rem_len > cut.width_mm ? kerf : 0));
          }
          piece.cuts.push({ length_mm: cut.length_mm, width_mm: cut.width_mm, kerf_mm: kerf });
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      unfulfilled.push(cut);
    }
  }

  const allocations: CuttingAllocationOutput[] = [];
  let totalCuts = 0;
  let totalCutVal = 0;
  let offcutsCreated = 0;
  let offcutRecovered = 0;
  let totalWastageVal = 0;
  let totalOrigConsumedVal = 0;

  for (const piece of working) {
    if (piece.cuts.length === 0) continue;
    totalOrigConsumedVal += piece.orig_val;

    const cutMetricSum =
      opts.dimensionMode === '1D_LENGTH'
        ? piece.cuts.reduce((s, c) => s + c.length_mm, 0)
        : piece.cuts.reduce((s, c) => s + Math.round((c.length_mm * c.width_mm) / 100), 0);

    const totalBaseMetric =
      opts.dimensionMode === '1D_LENGTH' ? piece.orig_len : piece.orig_sqcm;

    const isReusable =
      opts.dimensionMode === '1D_LENGTH'
        ? piece.rem_len >= minMm
        : piece.rem_sqcm >= minSqcm;

    const cutValMinor = Math.min(
      piece.orig_val,
      Math.round((piece.orig_val * cutMetricSum) / Math.max(1, totalBaseMetric))
    );

    const remMetric = opts.dimensionMode === '1D_LENGTH' ? piece.rem_len : piece.rem_sqcm;
    const rawRemVal = Math.min(
      Math.max(0, piece.orig_val - cutValMinor),
      Math.round((piece.orig_val * remMetric) / Math.max(1, totalBaseMetric))
    );

    const remnantValueMinor = isReusable ? rawRemVal : 0;
    const scrapValueMinor = Math.max(0, piece.orig_val - cutValMinor - remnantValueMinor);

    if (isReusable && remnantValueMinor > 0) {
      offcutsCreated += 1;
      offcutRecovered += remnantValueMinor;
    }
    totalWastageVal += scrapValueMinor;
    totalCutVal += cutValMinor;
    totalCuts += piece.cuts.length;

    const kerfTotal = piece.cuts.reduce((s, c) => s + c.kerf_mm, 0);
    const primaryCut = piece.cuts[0];

    allocations.push({
      source_piece_id: piece.id,
      source_piece_code: piece.piece_code,
      was_existing_offcut: piece.is_offcut,
      cut_length_mm: primaryCut.length_mm,
      cut_width_mm: primaryCut.width_mm,
      cut_qty: piece.cuts.length,
      kerf_loss_mm: kerfTotal,
      remnant_length_mm: piece.rem_len,
      remnant_width_mm: piece.rem_wid,
      remnant_area_sqcm: piece.rem_sqcm,
      is_reusable_remnant: isReusable,
      remnant_value_minor: remnantValueMinor,
      scrap_value_minor: scrapValueMinor,
      cut_cost_minor: cutValMinor,
      new_piece_status: isReusable ? 'AVAILABLE' : scrapValueMinor > 0 ? 'SCRAPPED' : 'CONSUMED',
    });
  }

  const wastagePctBps =
    totalOrigConsumedVal > 0
      ? Math.round((totalWastageVal * 10000) / totalOrigConsumedVal)
      : 0;

  return {
    allocations,
    total_cuts_count: totalCuts,
    total_cut_value_minor: totalCutVal,
    offcuts_created_count: offcutsCreated,
    offcut_recovered_minor: offcutRecovered,
    wastage_value_minor: totalWastageVal,
    wastage_pct_bps: wastagePctBps,
    unfulfilled_cuts: unfulfilled,
  };
}

// ============================================================================
// 3. BOQ MATERIAL ESTIMATES & WASTAGE ALLOWANCES
// ============================================================================

export function computeBoqLineEstimates(opts: {
  netQtyMilli: number;
  wastageBps: number;
  unitCostMinor: number;
  unitPriceMinor: number;
}): {
  grossQtyMilli: number;
  estimatedCostMinor: number;
  estimatedWastageMinor: number;
  estimatedTotalMinor: number;
} {
  const netMilli = Math.max(1, Math.round(Number(opts.netQtyMilli || 0)));
  const wastageBps = Math.max(0, Math.min(5000, Math.round(Number(opts.wastageBps || 0))));
  const grossQtyMilli = Math.max(
    netMilli,
    Math.round((netMilli * (10000 + wastageBps)) / 10000)
  );
  const unitCost = Math.max(0, Math.round(Number(opts.unitCostMinor || 0)));
  const unitPrice = Math.max(0, Math.round(Number(opts.unitPriceMinor || 0)));

  const netCostMinor = Math.round((netMilli * unitCost) / 1000);
  const estimatedCostMinor = Math.round((grossQtyMilli * unitCost) / 1000);
  const estimatedWastageMinor = Math.max(0, estimatedCostMinor - netCostMinor);
  const estimatedTotalMinor = Math.round((grossQtyMilli * unitPrice) / 1000);

  return {
    grossQtyMilli,
    estimatedCostMinor,
    estimatedWastageMinor,
    estimatedTotalMinor,
  };
}

// ============================================================================
// 4. CONTRACTOR CREDIT CHECK & SUPPLIER PRICE COMPARISON
// ============================================================================

export function checkContractorCredit(
  contractor: Pick<
    HardwareContractorRecord,
    'company_name' | 'status' | 'credit_enforced' | 'credit_limit_minor' | 'credit_used_minor'
  >,
  additionalChargeMinor: number
): {
  allowed: boolean;
  availableCreditMinor: number;
  projectedBalanceMinor: number;
  reason?: string;
} {
  const limit = Math.max(0, Math.round(Number(contractor.credit_limit_minor || 0)));
  const used = Math.max(0, Math.round(Number(contractor.credit_used_minor || 0)));
  const add = Math.max(0, Math.round(Number(additionalChargeMinor || 0)));
  const available = Math.max(0, limit - used);
  const projected = used + add;

  if (contractor.status !== 'ACTIVE') {
    return {
      allowed: false,
      availableCreditMinor: available,
      projectedBalanceMinor: projected,
      reason: `Contractor ${contractor.company_name} is ${contractor.status} and cannot take new credit.`,
    };
  }
  if (Number(contractor.credit_enforced) === 1 && projected > limit) {
    return {
      allowed: false,
      availableCreditMinor: available,
      projectedBalanceMinor: projected,
      reason: `Charge exceeds contractor credit limit (available KES ${(available / 100).toFixed(2)}, requested KES ${(add / 100).toFixed(2)}).`,
    };
  }
  return {
    allowed: true,
    availableCreditMinor: available,
    projectedBalanceMinor: projected,
  };
}

export function normalizeSupplierQuotePriceMinor(opts: {
  quotedPriceMinor: number;
  conversionToBaseMilli: number;
}): number {
  const price = Math.max(0, Math.round(Number(opts.quotedPriceMinor || 0)));
  const convMilli = Math.max(1, Math.round(Number(opts.conversionToBaseMilli || 1000)));
  return Math.round((price * 1000) / convMilli);
}

export function buildSupplierComparisonGroups(
  quotes: readonly HardwareSupplierQuoteRecord[]
): HardwareSupplierComparisonGroup[] {
  const byKey = new Map<string, HardwareSupplierQuoteRecord[]>();
  for (const q of quotes) {
    const key = q.sku_id ? `sku:${q.sku_id}` : `name:${q.item_name.trim().toLowerCase()}`;
    const list = byKey.get(key) || [];
    list.push(q);
    byKey.set(key, list);
  }

  const groups: HardwareSupplierComparisonGroup[] = [];
  for (const [key, list] of byKey.entries()) {
    const sorted = [...list].sort((a, b) => {
      if (a.normalized_base_price_minor !== b.normalized_base_price_minor) {
        return a.normalized_base_price_minor - b.normalized_base_price_minor;
      }
      return a.lead_time_days - b.lead_time_days;
    });
    const best = sorted[0];
    const highest = sorted[sorted.length - 1];
    const ranked = sorted.map((q, idx) => ({
      ...q,
      rank: idx + 1,
      savings_vs_highest_minor: Math.max(
        0,
        highest.normalized_base_price_minor - q.normalized_base_price_minor
      ),
      premium_vs_best_bps:
        best.normalized_base_price_minor > 0
          ? Math.round(
              ((q.normalized_base_price_minor - best.normalized_base_price_minor) * 10000) /
                best.normalized_base_price_minor
            )
          : 0,
    }));
    groups.push({
      key,
      sku_id: best.sku_id ?? null,
      item_name: best.item_name,
      dimension_type: best.dimension_type,
      base_unit: best.base_unit,
      best_quote_id: best.id,
      best_supplier_name: best.supplier_name,
      best_normalized_price_minor: best.normalized_base_price_minor,
      highest_normalized_price_minor: highest.normalized_base_price_minor,
      potential_savings_minor: Math.max(
        0,
        highest.normalized_base_price_minor - best.normalized_base_price_minor
      ),
      quotes: ranked,
    });
  }

  return groups.sort((a, b) => b.potential_savings_minor - a.potential_savings_minor);
}

// ============================================================================
// 5. PROGRESS BILLING & PROJECT PROFITABILITY
// ============================================================================

export function computeProgressClaimAmounts(opts: {
  contractValueMinor: number;
  previousCumulativeBps: number;
  previousBilledMinor: number;
  cumulativePctBps: number;
  retentionBps: number;
  taxRateBps: number;
}): {
  grossCumulativeMinor: number;
  currentClaimMinor: number;
  retentionMinor: number;
  taxableAfterRetentionMinor: number;
  taxMinor: number;
  netPayableMinor: number;
} {
  const contractVal = Math.max(0, Math.round(Number(opts.contractValueMinor || 0)));
  const prevBps = Math.max(0, Math.round(Number(opts.previousCumulativeBps || 0)));
  const cumBps = Math.max(0, Math.min(10000, Math.round(Number(opts.cumulativePctBps || 0))));
  if (cumBps <= prevBps) {
    throw new Error(
      `Cumulative progress (${(cumBps / 100).toFixed(2)}%) must exceed previously billed (${(prevBps / 100).toFixed(2)}%).`
    );
  }
  const grossCumulativeMinor = Math.round((contractVal * cumBps) / 10000);
  const prevBilled = Math.max(0, Math.round(Number(opts.previousBilledMinor || 0)));
  const currentClaimMinor = Math.max(0, grossCumulativeMinor - prevBilled);
  if (currentClaimMinor <= 0) {
    throw new Error('Current progress claim amount must be greater than zero.');
  }

  const retentionBps = Math.max(0, Math.min(3000, Math.round(Number(opts.retentionBps || 0))));
  const retentionMinor = Math.round((currentClaimMinor * retentionBps) / 10000);
  const taxBps = Math.max(0, Math.round(Number(opts.taxRateBps || 0)));
  const taxMinor = Math.round((currentClaimMinor * taxBps) / 10000);
  const netPayableMinor = Math.max(0, currentClaimMinor - retentionMinor + taxMinor);

  return {
    grossCumulativeMinor,
    currentClaimMinor,
    retentionMinor,
    taxableAfterRetentionMinor: currentClaimMinor - retentionMinor,
    taxMinor,
    netPayableMinor,
  };
}

export function computeProjectMaterialProfitability(opts: {
  boqs: readonly HardwareBoqRecord[];
  quotations: readonly HardwareQuotationRecord[];
  cuttingJobs: readonly HardwareCuttingJobRecord[];
  deliveries: readonly HardwareDeliveryRecord[];
  invoices: readonly HardwareProjectInvoiceRecord[];
  claims: readonly HardwareProgressClaimRecord[];
  materialIssues: readonly HardwareProjectMaterialIssueRecord[];
}): HardwareProjectProfitabilityRow[] {
  type Bucket = {
    project_id: string;
    project_name: string;
    contractor_name: string | null;
    tags: Set<string>;
    boq_est_cost: number;
    boq_wastage: number;
    actual_mat_issued: number;
    cutting_wastage: number;
    offcut_recovered: number;
    delivery_cost: number;
    quoted_total: number;
    invoiced_subtotal: number;
    invoiced_tax: number;
    invoiced_total: number;
    retention_held: number;
    collected: number;
    outstanding: number;
    max_progress_bps: number;
  };

  const map = new Map<string, Bucket>();
  const ensureBucket = (
    projId: string,
    projName?: string | null,
    contractorName?: string | null,
    tagsJson?: string | null
  ): Bucket => {
    const key = projId || projName || 'unassigned';
    let b = map.get(key);
    if (!b) {
      b = {
        project_id: key,
        project_name: projName || projId || 'General Hardware Project',
        contractor_name: contractorName || null,
        tags: new Set<string>(),
        boq_est_cost: 0,
        boq_wastage: 0,
        actual_mat_issued: 0,
        cutting_wastage: 0,
        offcut_recovered: 0,
        delivery_cost: 0,
        quoted_total: 0,
        invoiced_subtotal: 0,
        invoiced_tax: 0,
        invoiced_total: 0,
        retention_held: 0,
        collected: 0,
        outstanding: 0,
        max_progress_bps: 0,
      };
      map.set(key, b);
    }
    if (projName && b.project_name === b.project_id) b.project_name = projName;
    if (contractorName && !b.contractor_name) b.contractor_name = contractorName;
    if (tagsJson) {
      try {
        const parsed = JSON.parse(tagsJson);
        if (Array.isArray(parsed)) {
          for (const t of parsed) {
            const clean = String(t || '').trim();
            if (clean) b.tags.add(clean);
          }
        }
      } catch {
        // ignore invalid tags json
      }
    }
    return b;
  };

  for (const boq of opts.boqs) {
    if (boq.status === 'CANCELLED') continue;
    const pid = boq.project_id || boq.id;
    const b = ensureBucket(pid, boq.project_name, boq.contractor_name, boq.project_tags_json);
    b.boq_est_cost += Math.max(0, Math.round(boq.estimated_material_cost_minor || 0));
    b.boq_wastage += Math.max(0, Math.round(boq.estimated_wastage_minor || 0));
  }

  for (const q of opts.quotations) {
    if (q.status === 'CANCELLED' || q.status === 'EXPIRED') continue;
    const pid = q.project_id || q.boq_id || q.id;
    const b = ensureBucket(pid, q.project_name, q.contractor_name, q.project_tags_json);
    b.quoted_total += Math.max(0, Math.round(q.total_minor || 0));
  }

  for (const cj of opts.cuttingJobs) {
    if (cj.status === 'CANCELLED' || !cj.project_id) continue;
    const b = ensureBucket(cj.project_id);
    b.cutting_wastage += Math.max(0, Math.round(cj.wastage_value_minor || 0));
    b.offcut_recovered += Math.max(0, Math.round(cj.offcut_recovered_minor || 0));
  }

  for (const del of opts.deliveries) {
    if (del.status === 'CANCELLED' || !del.project_id) continue;
    const b = ensureBucket(del.project_id, del.project_name, del.contractor_name);
    b.delivery_cost += Math.max(0, Math.round(del.delivery_cost_minor || 0));
  }

  for (const iss of opts.materialIssues) {
    const b = ensureBucket(iss.project_id);
    b.actual_mat_issued += Math.max(0, Math.round(iss.total_cost_minor || 0));
  }

  for (const inv of opts.invoices) {
    if (inv.status === 'VOID') continue;
    const pid = inv.project_id || inv.boq_id || inv.id;
    const b = ensureBucket(pid, inv.project_name, inv.contractor_name, inv.project_tags_json);
    b.invoiced_subtotal += Math.max(0, Math.round(inv.subtotal_minor || 0));
    b.invoiced_tax += Math.max(0, Math.round(inv.tax_minor || 0));
    b.invoiced_total += Math.max(0, Math.round(inv.total_minor || 0));
    b.retention_held += Math.max(0, Math.round(inv.retention_minor || 0));
    b.collected += Math.max(0, Math.round(inv.paid_minor || 0));
    b.outstanding += Math.max(0, Math.round(inv.balance_minor || 0));
    // Include invoice material_cost_minor if no separate material issue was posted for it
    if (inv.material_cost_minor > 0 && opts.materialIssues.every((m) => m.project_id !== pid)) {
      b.actual_mat_issued += Math.round(inv.material_cost_minor);
    }
  }

  for (const cl of opts.claims) {
    const b = ensureBucket(cl.project_id, cl.project_name, cl.contractor_name);
    if (cl.cumulative_pct_bps > b.max_progress_bps) {
      b.max_progress_bps = cl.cumulative_pct_bps;
    }
  }

  const rows: HardwareProjectProfitabilityRow[] = [];
  for (const b of map.values()) {
    const totalCost = b.actual_mat_issued + b.cutting_wastage + b.delivery_cost;
    const grossProfit = b.invoiced_subtotal - totalCost;
    const marginBps =
      b.invoiced_subtotal > 0 ? Math.round((grossProfit * 10000) / b.invoiced_subtotal) : 0;
    const matVariance = b.actual_mat_issued + b.cutting_wastage - b.boq_est_cost;
    rows.push({
      project_id: b.project_id,
      project_name: b.project_name,
      contractor_name: b.contractor_name,
      project_tags: Array.from(b.tags),
      boq_estimated_cost_minor: b.boq_est_cost,
      boq_wastage_allowance_minor: b.boq_wastage,
      actual_material_issued_minor: b.actual_mat_issued,
      cutting_wastage_minor: b.cutting_wastage,
      offcut_recovered_minor: b.offcut_recovered,
      delivery_cost_minor: b.delivery_cost,
      total_material_and_direct_cost_minor: totalCost,
      quoted_total_minor: b.quoted_total,
      invoiced_subtotal_minor: b.invoiced_subtotal,
      invoiced_tax_minor: b.invoiced_tax,
      invoiced_total_minor: b.invoiced_total,
      retention_held_minor: b.retention_held,
      collected_minor: b.collected,
      outstanding_minor: b.outstanding,
      gross_profit_minor: grossProfit,
      gross_margin_bps: marginBps,
      material_variance_minor: matVariance,
      progress_pct_bps: b.max_progress_bps,
    });
  }

  return rows.sort((a, b) => b.invoiced_total_minor - a.invoiced_total_minor);
}

// ============================================================================
// 6. EFFECTIVE-DATED POLICY & TAX RULE RESOLVERS
// ============================================================================

export function resolveEffectiveHwPolicyRule(
  rules: readonly HardwarePolicyRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: HardwareRuleKey;
    as_of_date: string;
  }
): HardwarePolicyRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.rule_key !== opts.rule_key || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const bA = a.branch_id === opts.branch_id ? 1 : 0;
    const bB = b.branch_id === opts.branch_id ? 1 : 0;
    if (bA !== bB) return bB - bA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function resolveEffectiveHwTaxRule(
  rules: readonly HardwareTaxRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    tax_code: string;
    as_of_date: string;
  }
): HardwareTaxRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const code = opts.tax_code.trim().toUpperCase();
  const candidates = rules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.tax_code.trim().toUpperCase() !== code || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const bA = a.branch_id === opts.branch_id ? 1 : 0;
    const bB = b.branch_id === opts.branch_id ? 1 : 0;
    if (bA !== bB) return bB - bA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

// ============================================================================
// 7. BALANCED DOUBLE-ENTRY JOURNAL BUILDERS (INTEGER MINOR UNITS)
// ============================================================================

export function buildCuttingWastageJournalInput(opts: {
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  job_id: string;
  job_no: string;
  entry_date: string;
  wastage_value_minor: number;
  project_id?: string | null;
  actor_uid: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.round(opts.wastage_value_minor));
  if (amt <= 0) return null;
  const debitAccount = opts.project_id ? HW_WIP_ACCOUNT_CODE : HW_WASTAGE_ACCOUNT_CODE;
  return assertHardwareJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'INVENTORY_ADJUSTMENT',
    source_id: opts.job_id,
    memo: `Cutting wastage & kerf loss (${opts.job_no})`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: debitAccount,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: opts.project_id ? `Cutting waste to project ${opts.project_id}` : 'Cutting scrap & kerf loss',
      },
      {
        account_code: HW_INVENTORY_ACCOUNT_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Inventory reduced for cutting job ${opts.job_no}`,
      },
    ],
  });
}

export function buildProjectMaterialIssueJournalInput(opts: {
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  issue_id: string;
  project_id: string;
  item_name: string;
  entry_date: string;
  cost_minor: number;
  actor_uid: string;
}): PostingJournalInput {
  const amt = Math.max(1, Math.round(opts.cost_minor));
  return assertHardwareJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PROJECT_COST',
    source_id: opts.issue_id,
    memo: `Material issued to project ${opts.project_id}: ${opts.item_name}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: HW_WIP_ACCOUNT_CODE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Project WIP (${opts.project_id})`,
      },
      {
        account_code: HW_INVENTORY_ACCOUNT_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Inventory issued (${opts.item_name})`,
      },
    ],
  });
}

export function buildProjectInvoiceJournalInput(opts: {
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  invoice_id: string;
  invoice_no: string;
  entry_date: string;
  payment_method: 'credit' | 'cash' | 'mpesa' | 'bank';
  subtotal_minor: number;
  tax_minor: number;
  retention_minor?: number;
  output_vat_account_code?: string;
  revenue_account_code?: string;
  actor_uid: string;
}): PostingJournalInput {
  const subtotal = Math.max(0, Math.round(opts.subtotal_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const retention = Math.max(0, Math.round(opts.retention_minor || 0));
  const totalGross = subtotal + tax;
  const netReceivable = Math.max(0, totalGross - retention);
  const debitAcct = cashAccountForHardwareMethod(opts.payment_method);
  const vatAcct = opts.output_vat_account_code || HW_OUTPUT_VAT_ACCOUNT_CODE;
  const revAcct = opts.revenue_account_code || HW_PROJECT_REVENUE_ACCOUNT_CODE;

  const lines: PostingJournalInput['lines'] = [];
  if (netReceivable > 0) {
    lines.push({
      account_code: debitAcct,
      debit_minor: netReceivable,
      credit_minor: 0,
      line_memo: `${opts.payment_method.toUpperCase()} receivable (${opts.invoice_no})`,
    });
  }
  if (retention > 0) {
    lines.push({
      account_code: HW_RETENTION_AR_ACCOUNT_CODE,
      debit_minor: retention,
      credit_minor: 0,
      line_memo: `Contract retention held (${opts.invoice_no})`,
    });
  }
  if (subtotal > 0) {
    lines.push({
      account_code: revAcct,
      debit_minor: 0,
      credit_minor: subtotal,
      line_memo: `Project supply / progress revenue (${opts.invoice_no})`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: vatAcct,
      debit_minor: 0,
      credit_minor: tax,
      line_memo: `Output VAT (${opts.invoice_no})`,
    });
  }

  return assertHardwareJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PROJECT_BILLING',
    source_id: opts.invoice_id,
    memo: `Hardware / project invoice ${opts.invoice_no}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines,
  });
}

export function buildProjectCogsRecognitionJournalInput(opts: {
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  invoice_id: string;
  invoice_no: string;
  entry_date: string;
  cost_minor: number;
  credit_wip?: boolean;
  actor_uid: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.round(opts.cost_minor));
  if (amt <= 0) return null;
  return assertHardwareJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PROJECT_WIP_CLOSE',
    source_id: opts.invoice_id,
    memo: `COGS recognition for ${opts.invoice_no}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: HW_COGS_ACCOUNT_CODE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Material COGS (${opts.invoice_no})`,
      },
      {
        account_code: opts.credit_wip ? HW_WIP_ACCOUNT_CODE : HW_INVENTORY_ACCOUNT_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: opts.credit_wip ? `WIP relief (${opts.invoice_no})` : `Inventory relief (${opts.invoice_no})`,
      },
    ],
  });
}

export function buildContractorPaymentJournalInput(opts: {
  business_id: string;
  legal_entity_id: string;
  branch_id: string;
  payment_id: string;
  contractor_name: string;
  entry_date: string;
  payment_method: 'cash' | 'mpesa' | 'bank';
  amount_minor: number;
  actor_uid: string;
}): PostingJournalInput {
  const amt = Math.max(1, Math.round(opts.amount_minor));
  return assertHardwareJournalViaErpEngine({
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'AR_RECEIPT',
    source_id: opts.payment_id,
    memo: `Contractor credit settlement: ${opts.contractor_name}`,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.actor_uid,
    lines: [
      {
        account_code: cashAccountForHardwareMethod(opts.payment_method),
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `${opts.payment_method.toUpperCase()} received from ${opts.contractor_name}`,
      },
      {
        account_code: HW_AR_ACCOUNT_CODE,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Contractor AR settled (${opts.contractor_name})`,
      },
    ],
  });
}
