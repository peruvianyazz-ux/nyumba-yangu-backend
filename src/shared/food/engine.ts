import { makeJournalId, type PostingJournalInput, type PostingLineInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  computeBomStandardCosts,
  explodeBomRequirements,
  type BillOfMaterialsRecord,
  type BomComponentInput,
} from '../manufacturing/bomEngine.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord } from '../types.ts';
import type {
  FoodComboItemRecord,
  FoodComboRecord,
  FoodModifierRecord,
  FoodOrderChannel,
  FoodOrderLineRecord,
  FoodPaymentMethod,
  FoodPolicyRuleKey,
  FoodPolicyRuleRecord,
  FoodRecipeIngredientInput,
  FoodRecipeRecord,
  FoodTaxRuleRecord,
  MenuEngineeringItemSummary,
  MenuEngineeringQuadrant,
  MenuEngineeringReport,
  TheoreticalVsActualRow,
} from './types.ts';

export const FOOD_DINE_IN_REVENUE_ACCOUNT_CODE = '4010';
export const FOOD_TAKEAWAY_DELIVERY_REVENUE_ACCOUNT_CODE = '4015';
export const FOOD_VAT_OUTPUT_ACCOUNT_CODE = '2100';
export const FOOD_COGS_ACCOUNT_CODE = '5010';
export const FOOD_INVENTORY_ACCOUNT_CODE = '1300';
export const FOOD_SHRINKAGE_ACCOUNT_CODE = '5105';

export class FoodDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'FoodDomainError';
    this.code = code;
    this.status = status;
  }
}

export function cashAccountForFoodMethod(method: FoodPaymentMethod): string {
  if (method === 'cash') return '1010';
  if (method === 'bank') return '1030';
  if (method === 'credit') return '1100';
  return '1020';
}

export function revenueAccountForFoodChannel(channel: FoodOrderChannel): string {
  if (channel === 'TAKEAWAY' || channel === 'DELIVERY') {
    return FOOD_TAKEAWAY_DELIVERY_REVENUE_ACCOUNT_CODE;
  }
  return FOOD_DINE_IN_REVENUE_ACCOUNT_CODE;
}

export function assertFoodJournalViaErpEngine(
  input: PostingJournalInput
): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const sumD = input.lines.reduce(
    (s, l) => s + Math.max(0, Math.round(Number(l.debit_minor || 0))),
    0
  );
  const sumC = input.lines.reduce(
    (s, l) => s + Math.max(0, Math.round(Number(l.credit_minor || 0))),
    0
  );
  if (sumD <= 0 || sumD !== sumC) {
    throw new FoodDomainError(
      'UNBALANCED_JOURNAL',
      `Food journal debits (${sumD}) must equal credits (${sumC}).`
    );
  }
  const entry = buildBalancedJournalEntry({
    id: input.id || makeJournalId('foodj'),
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
    lines: input.lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(Math.max(0, Math.round(Number(l.debit_minor || 0)))),
      credit_kes: minorToKes(Math.max(0, Math.round(Number(l.credit_minor || 0)))),
      ...(l.line_memo ? { line_memo: l.line_memo } : {}),
      ...(l.dimension_tag ? { dimension_tag: l.dimension_tag } : {}),
    })),
  });
  return { journal_input: input, journal_entry: entry };
}

export function resolveEffectiveFoodPolicy(
  rules: readonly FoodPolicyRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    rule_key: FoodPolicyRuleKey;
    as_of_date: string;
  }
): FoodPolicyRuleRecord | null {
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
    const branchScoreA = a.branch_id === opts.branch_id ? 1 : 0;
    const branchScoreB = b.branch_id === opts.branch_id ? 1 : 0;
    if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

export function resolveEffectiveFoodTaxRule(
  taxRules: readonly FoodTaxRuleRecord[],
  opts: {
    business_id: string;
    branch_id: string;
    tax_code: string;
    as_of_date: string;
  }
): FoodTaxRuleRecord | null {
  const date = opts.as_of_date.slice(0, 10);
  const candidates = taxRules.filter((r) => {
    if (r.business_id !== opts.business_id) return false;
    if (r.tax_code !== opts.tax_code || Number(r.active) === 0) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== '*') return false;
    if (r.effective_from > date) return false;
    if (r.effective_to && r.effective_to < date) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const branchScoreA = a.branch_id === opts.branch_id ? 1 : 0;
    const branchScoreB = b.branch_id === opts.branch_id ? 1 : 0;
    if (branchScoreA !== branchScoreB) return branchScoreB - branchScoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0];
}

/**
 * Reuses computeBomStandardCosts from src/shared/manufacturing/bomEngine.ts
 * to compute recipe batch cost, per-portion unit cost, food cost %, and margin.
 */
export function computeRecipeCostSummary(opts: {
  ingredients: readonly FoodRecipeIngredientInput[];
  yield_qty: number;
  menu_price_minor: number;
  std_labour_minor?: number;
  std_overhead_minor?: number;
}): {
  std_ingredient_cost_minor: number;
  std_labour_minor: number;
  std_overhead_minor: number;
  std_total_cost_minor: number;
  unit_cost_minor: number;
  food_cost_bps: number;
  margin_minor: number;
} {
  const yieldQty = Number(opts.yield_qty || 1);
  if (!Number.isFinite(yieldQty) || yieldQty <= 0) {
    throw new FoodDomainError('INVALID_YIELD', 'Recipe yield_qty must be > 0.');
  }
  const menuPriceMinor = Math.max(0, Math.round(Number(opts.menu_price_minor || 0)));
  const bomComponents: BomComponentInput[] = opts.ingredients.map((ing) => ({
    material_sku_id: ing.material_sku_id,
    material_sku_code: ing.material_sku_code,
    material_sku_name: ing.material_sku_name,
    unit: ing.unit || 'kg',
    qty_per_batch_milli: Math.max(0, Math.trunc(Number(ing.qty_per_batch_milli || 0))),
    scrap_bps: Math.max(0, Math.trunc(Number(ing.waste_scrap_bps || 0))),
    std_unit_cost_minor: Math.max(0, Math.trunc(Number(ing.std_unit_cost_minor || 0))),
    is_optional: ing.is_optional,
  }));

  const bomCost = computeBomStandardCosts({
    components: bomComponents,
    operations: [],
    defaultOverheadRateBps: 0,
  });

  const stdLabMinor = Math.max(0, Math.round(Number(opts.std_labour_minor || 0)));
  const stdOhMinor = Math.max(0, Math.round(Number(opts.std_overhead_minor || 0)));
  const stdTotalCostMinor = bomCost.std_batch_cost_minor + stdLabMinor + stdOhMinor;
  const unitCostMinor = Math.round(stdTotalCostMinor / yieldQty);
  const foodCostBps =
    menuPriceMinor > 0 ? Math.round((unitCostMinor * 10_000) / menuPriceMinor) : 0;
  const marginMinor = menuPriceMinor - unitCostMinor;

  return {
    std_ingredient_cost_minor: bomCost.std_batch_cost_minor,
    std_labour_minor: stdLabMinor,
    std_overhead_minor: stdOhMinor,
    std_total_cost_minor: stdTotalCostMinor,
    unit_cost_minor: unitCostMinor,
    food_cost_bps: foodCostBps,
    margin_minor: marginMinor,
  };
}

export interface ExplodedIngredientRequirement {
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  unit: string;
  theoretical_qty_milli: number;
  theoretical_qty: number;
  std_unit_cost_minor: number;
  std_total_minor: number;
}

/**
 * Reuses explodeBomRequirements from src/shared/manufacturing/bomEngine.ts
 * across ordered dishes, combos, and ingredient-linked modifiers.
 */
export function explodeOrderIngredientRequirements(opts: {
  lines: readonly Pick<
    FoodOrderLineRecord,
    'item_type' | 'recipe_id' | 'combo_id' | 'qty' | 'modifiers_json'
  >[];
  recipesById: ReadonlyMap<string, FoodRecipeRecord>;
  ingredientsByRecipeId: ReadonlyMap<string, readonly FoodRecipeIngredientInput[]>;
  combosById?: ReadonlyMap<string, FoodComboRecord>;
  comboItemsByComboId?: ReadonlyMap<string, readonly FoodComboItemRecord[]>;
  modifiersById?: ReadonlyMap<string, FoodModifierRecord>;
}): ExplodedIngredientRequirement[] {
  const agg = new Map<
    string,
    {
      material_sku_id: string;
      material_sku_code: string;
      material_sku_name: string;
      unit: string;
      theoretical_qty_milli: number;
      std_unit_cost_minor: number;
      std_total_minor: number;
    }
  >();

  const addReq = (
    skuId: string,
    skuCode: string,
    skuName: string,
    unit: string,
    qtyMilli: number,
    unitCostMinor: number
  ) => {
    if (!skuId || qtyMilli <= 0) return;
    const prev = agg.get(skuId);
    const nextMilli = (prev ? prev.theoretical_qty_milli : 0) + qtyMilli;
    const cost = prev ? prev.std_unit_cost_minor : unitCostMinor;
    agg.set(skuId, {
      material_sku_id: skuId,
      material_sku_code: skuCode || skuId,
      material_sku_name: skuName || skuId,
      unit: unit || 'unit',
      theoretical_qty_milli: nextMilli,
      std_unit_cost_minor: cost,
      std_total_minor: Math.round((nextMilli * cost) / 1000),
    });
  };

  const explodeSingleRecipe = (recipeId: string, portionQty: number) => {
    const recipe = opts.recipesById.get(recipeId);
    const ingredients = opts.ingredientsByRecipeId.get(recipeId) || [];
    if (!recipe || ingredients.length === 0 || portionQty <= 0) return;

    const bomLike: Pick<
      BillOfMaterialsRecord,
      'output_qty' | 'std_labour_cost_minor' | 'std_overhead_cost_minor'
    > = {
      output_qty: recipe.yield_qty > 0 ? recipe.yield_qty : 1,
      std_labour_cost_minor: recipe.std_labour_minor || 0,
      std_overhead_cost_minor: recipe.std_overhead_minor || 0,
    };

    const bomComponents: BomComponentInput[] = ingredients.map((ing) => ({
      material_sku_id: ing.material_sku_id,
      material_sku_code: ing.material_sku_code,
      material_sku_name: ing.material_sku_name,
      unit: ing.unit || 'kg',
      qty_per_batch_milli: ing.qty_per_batch_milli,
      scrap_bps: ing.waste_scrap_bps || 0,
      std_unit_cost_minor: ing.std_unit_cost_minor || 0,
      is_optional: ing.is_optional,
    }));

    const explosion = explodeBomRequirements({
      bom: bomLike,
      components: bomComponents,
      planned_qty: portionQty,
    });

    for (const ln of explosion.lines) {
      addReq(
        ln.material_sku_id,
        ln.material_sku_code,
        ln.material_sku_name,
        ln.unit,
        Math.round(ln.required_qty * 1000),
        ln.std_unit_cost_minor
      );
    }
  };

  for (const line of opts.lines) {
    const lineQty = Math.max(0, Math.round(Number(line.qty || 0)));
    if (lineQty <= 0) continue;

    if (line.item_type === 'COMBO' && line.combo_id && opts.comboItemsByComboId) {
      const comboItems = opts.comboItemsByComboId.get(line.combo_id) || [];
      for (const ci of comboItems) {
        explodeSingleRecipe(ci.recipe_id, lineQty * Math.max(1, Math.round(ci.qty)));
      }
    } else if (line.recipe_id) {
      explodeSingleRecipe(line.recipe_id, lineQty);
    }

    if (line.modifiers_json && opts.modifiersById) {
      try {
        const parsed = JSON.parse(line.modifiers_json) as Array<{ modifier_id?: string }>;
        if (Array.isArray(parsed)) {
          for (const m of parsed) {
            if (!m?.modifier_id) continue;
            const mod = opts.modifiersById.get(m.modifier_id);
            if (mod && mod.material_sku_id && mod.qty_milli > 0) {
              addReq(
                mod.material_sku_id,
                mod.material_sku_code || mod.material_sku_id,
                mod.material_sku_name || mod.modifier_name,
                mod.unit || 'unit',
                Math.round(mod.qty_milli * lineQty),
                mod.std_unit_cost_minor || 0
              );
            }
          }
        }
      } catch {
        // Ignore malformed modifier metadata
      }
    }
  }

  return Array.from(agg.values())
    .map((r) => ({
      ...r,
      theoretical_qty: Math.round(r.theoretical_qty_milli) / 1000,
    }))
    .sort((a, b) => a.material_sku_id.localeCompare(b.material_sku_id));
}

export function computeTaxSplitMinor(opts: {
  amount_minor: number;
  rate_bps: number;
  tax_inclusive: boolean;
}): {
  net_minor: number;
  tax_minor: number;
  gross_minor: number;
} {
  const amt = Math.max(0, Math.round(Number(opts.amount_minor || 0)));
  const rateBps = Math.max(0, Math.round(Number(opts.rate_bps || 0)));
  if (rateBps === 0 || amt === 0) {
    return { net_minor: amt, tax_minor: 0, gross_minor: amt };
  }
  if (opts.tax_inclusive) {
    const taxMinor = Math.round((amt * rateBps) / (10_000 + rateBps));
    return {
      net_minor: amt - taxMinor,
      tax_minor: taxMinor,
      gross_minor: amt,
    };
  }
  const taxMinor = Math.round((amt * rateBps) / 10_000);
  return {
    net_minor: amt,
    tax_minor: taxMinor,
    gross_minor: amt + taxMinor,
  };
}

export function computeFoodOrderTotals(opts: {
  lines: ReadonlyArray<{
    qty: number;
    unit_price_minor: number;
    modifier_prices_minor?: readonly number[];
  }>;
  discount_minor?: number;
  service_charge_bps?: number;
  delivery_fee_minor?: number;
  packaging_fee_minor?: number;
  tax_rate_bps: number;
  tax_inclusive: boolean;
}): {
  subtotal_minor: number;
  modifier_total_minor: number;
  discount_minor: number;
  service_charge_minor: number;
  delivery_fee_minor: number;
  packaging_fee_minor: number;
  net_sales_minor: number;
  tax_minor: number;
  total_minor: number;
} {
  let subtotalMinor = 0;
  let modifierTotalMinor = 0;

  for (const l of opts.lines) {
    const qty = Math.max(0, Math.round(Number(l.qty || 0)));
    const unitPrice = Math.max(0, Math.round(Number(l.unit_price_minor || 0)));
    const modPerUnit = (l.modifier_prices_minor || []).reduce(
      (s, p) => s + Math.round(Number(p || 0)),
      0
    );
    subtotalMinor += qty * unitPrice;
    modifierTotalMinor += qty * modPerUnit;
  }

  const grossFoodMinor = Math.max(0, subtotalMinor + modifierTotalMinor);
  const discountMinor = Math.max(0, Math.min(grossFoodMinor, Math.round(Number(opts.discount_minor || 0))));
  const afterDiscountMinor = grossFoodMinor - discountMinor;
  const serviceChargeBps = Math.max(0, Math.round(Number(opts.service_charge_bps || 0)));
  const serviceChargeMinor = Math.round((afterDiscountMinor * serviceChargeBps) / 10_000);
  const deliveryFeeMinor = Math.max(0, Math.round(Number(opts.delivery_fee_minor || 0)));
  const packagingFeeMinor = Math.max(0, Math.round(Number(opts.packaging_fee_minor || 0)));

  const taxableBase = afterDiscountMinor + serviceChargeMinor + deliveryFeeMinor + packagingFeeMinor;
  const taxSplit = computeTaxSplitMinor({
    amount_minor: taxableBase,
    rate_bps: opts.tax_rate_bps,
    tax_inclusive: opts.tax_inclusive,
  });

  return {
    subtotal_minor: subtotalMinor,
    modifier_total_minor: modifierTotalMinor,
    discount_minor: discountMinor,
    service_charge_minor: serviceChargeMinor,
    delivery_fee_minor: deliveryFeeMinor,
    packaging_fee_minor: packagingFeeMinor,
    net_sales_minor: taxSplit.net_minor,
    tax_minor: taxSplit.tax_minor,
    total_minor: taxSplit.gross_minor,
  };
}

export function allocateEqualSplitBills(opts: {
  total_minor: number;
  split_count: number;
}): number[] {
  const total = Math.max(0, Math.round(Number(opts.total_minor || 0)));
  const count = Math.max(1, Math.trunc(Number(opts.split_count || 1)));
  if (total === 0) {
    throw new FoodDomainError('INVALID_AMOUNT', 'Order total must be > 0 to split bill.');
  }
  const base = Math.floor(total / count);
  const rem = total - base * count;
  const shares: number[] = [];
  for (let i = 0; i < count; i += 1) {
    shares.push(base + (i < rem ? 1 : 0));
  }
  return shares;
}

export function buildFoodSaleJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  orderId: string;
  orderNo: string;
  channel: FoodOrderChannel;
  payments: ReadonlyArray<{ method: FoodPaymentMethod; amount_minor: number; ref?: string | null }>;
  totalMinor: number;
  taxMinor: number;
  taxOutputAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const totalMinor = Math.max(0, Math.round(Number(opts.totalMinor || 0)));
  const taxMinor = Math.max(0, Math.min(totalMinor, Math.round(Number(opts.taxMinor || 0))));
  const netRevenueMinor = totalMinor - taxMinor;
  if (totalMinor <= 0) {
    throw new FoodDomainError('INVALID_AMOUNT', 'Sale total_minor must be > 0.');
  }

  const paidSum = opts.payments.reduce((s, p) => s + Math.max(0, Math.round(p.amount_minor)), 0);
  if (paidSum !== totalMinor) {
    throw new FoodDomainError(
      'PAYMENT_MISMATCH',
      `Order payment total (${paidSum}) must equal order total (${totalMinor}).`
    );
  }

  const revenueAccount = revenueAccountForFoodChannel(opts.channel);
  const taxAccount = (opts.taxOutputAccountCode || FOOD_VAT_OUTPUT_ACCOUNT_CODE).trim() || FOOD_VAT_OUTPUT_ACCOUNT_CODE;

  const lines: PostingLineInput[] = [];
  for (const p of opts.payments) {
    const amt = Math.max(0, Math.round(p.amount_minor));
    if (amt <= 0) continue;
    lines.push({
      account_code: cashAccountForFoodMethod(p.method),
      debit_minor: amt,
      credit_minor: 0,
      branch_id: opts.branchId,
      line_memo: `${p.method.toUpperCase()} settlement · ${opts.orderNo}`,
      dimension_tag: `food:${opts.orderId}`,
    });
  }

  if (netRevenueMinor > 0) {
    lines.push({
      account_code: revenueAccount,
      debit_minor: 0,
      credit_minor: netRevenueMinor,
      branch_id: opts.branchId,
      line_memo: `${opts.channel} revenue · ${opts.orderNo}`,
      dimension_tag: `food:${opts.orderId}`,
    });
  }

  if (taxMinor > 0) {
    lines.push({
      account_code: taxAccount,
      debit_minor: 0,
      credit_minor: taxMinor,
      branch_id: opts.branchId,
      line_memo: `Output VAT · ${opts.orderNo}`,
      dimension_tag: `food:${opts.orderId}`,
    });
  }

  return assertFoodJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fsale'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'POS_SALE',
    source_id: opts.orderId,
    memo: `Food ${opts.channel} order ${opts.orderNo}`,
    created_by: opts.createdBy,
    lines,
  });
}

export function buildFoodCogsDeductionJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  orderId: string;
  orderNo: string;
  cogsMinor: number;
  cogsAccountCode?: string;
  inventoryAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const cogsMinor = Math.max(0, Math.round(Number(opts.cogsMinor || 0)));
  if (cogsMinor <= 0) {
    throw new FoodDomainError('INVALID_AMOUNT', 'COGS deduction amount must be > 0.');
  }
  const cogsAcct = (opts.cogsAccountCode || FOOD_COGS_ACCOUNT_CODE).trim() || FOOD_COGS_ACCOUNT_CODE;
  const invAcct = (opts.inventoryAccountCode || FOOD_INVENTORY_ACCOUNT_CODE).trim() || FOOD_INVENTORY_ACCOUNT_CODE;

  return assertFoodJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fcogs'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'POS_SALE',
    source_id: opts.orderId,
    memo: `Kitchen ingredient COGS deduction · ${opts.orderNo}`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: cogsAcct,
        debit_minor: cogsMinor,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `Recipe COGS (${opts.orderNo})`,
        dimension_tag: `food:${opts.orderId}`,
      },
      {
        account_code: invAcct,
        debit_minor: 0,
        credit_minor: cogsMinor,
        branch_id: opts.branchId,
        line_memo: `Kitchen ingredient stock consumed (${opts.orderNo})`,
        dimension_tag: `food:${opts.orderId}`,
      },
    ],
  });
}

export function buildFoodWastageJournalInput(opts: {
  journalId?: string;
  businessId: string;
  legalEntityId?: string;
  branchId: string;
  entryDate: string;
  wastageId: string;
  itemName: string;
  reasonCode: string;
  lossValueMinor: number;
  shrinkageAccountCode?: string;
  inventoryAccountCode?: string;
  createdBy?: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const lossMinor = Math.max(0, Math.round(Number(opts.lossValueMinor || 0)));
  if (lossMinor <= 0) {
    throw new FoodDomainError('INVALID_AMOUNT', 'Wastage loss value must be > 0.');
  }
  const shrinkAcct = (opts.shrinkageAccountCode || FOOD_SHRINKAGE_ACCOUNT_CODE).trim() || FOOD_SHRINKAGE_ACCOUNT_CODE;
  const invAcct = (opts.inventoryAccountCode || FOOD_INVENTORY_ACCOUNT_CODE).trim() || FOOD_INVENTORY_ACCOUNT_CODE;

  return assertFoodJournalViaErpEngine({
    id: opts.journalId || makeJournalId('fwst'),
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId,
    entry_date: opts.entryDate,
    source_type: 'INVENTORY_WRITEDOWN',
    source_id: opts.wastageId,
    memo: `Kitchen wastage (${opts.reasonCode}) · ${opts.itemName}`,
    created_by: opts.createdBy,
    lines: [
      {
        account_code: shrinkAcct,
        debit_minor: lossMinor,
        credit_minor: 0,
        branch_id: opts.branchId,
        line_memo: `Kitchen shrinkage (${opts.reasonCode})`,
        dimension_tag: `food_waste:${opts.wastageId}`,
      },
      {
        account_code: invAcct,
        debit_minor: 0,
        credit_minor: lossMinor,
        branch_id: opts.branchId,
        line_memo: `Stock relief (${opts.itemName})`,
        dimension_tag: `food_waste:${opts.wastageId}`,
      },
    ],
  });
}

export function computeMenuEngineeringMatrix(opts: {
  dishes: ReadonlyArray<{
    recipe_id: string;
    dish_name: string;
    category: string;
    qty_sold: number;
    menu_price_minor: number;
    unit_cost_minor: number;
  }>;
  popularity_benchmark_bps?: number;
}): MenuEngineeringReport {
  const count = opts.dishes.length;
  if (count === 0) {
    return {
      total_units_sold: 0,
      total_revenue_minor: 0,
      total_margin_minor: 0,
      popularity_threshold_bps: 0,
      weighted_avg_margin_minor: 0,
      items: [],
    };
  }

  let totalUnits = 0;
  let totalRevenue = 0;
  let totalMargin = 0;

  for (const d of opts.dishes) {
    const qty = Math.max(0, Math.round(Number(d.qty_sold || 0)));
    const price = Math.max(0, Math.round(Number(d.menu_price_minor || 0)));
    const cost = Math.max(0, Math.round(Number(d.unit_cost_minor || 0)));
    totalUnits += qty;
    totalRevenue += qty * price;
    totalMargin += qty * (price - cost);
  }

  const benchBps = Math.max(1000, Math.round(Number(opts.popularity_benchmark_bps ?? 7000)));
  const equalShareBps = Math.round(10_000 / count);
  const popThresholdBps = Math.round((equalShareBps * benchBps) / 10_000);
  const weightedAvgMarginMinor = totalUnits > 0 ? Math.round(totalMargin / totalUnits) : 0;

  const items: MenuEngineeringItemSummary[] = opts.dishes.map((d) => {
    const qty = Math.max(0, Math.round(Number(d.qty_sold || 0)));
    const price = Math.max(0, Math.round(Number(d.menu_price_minor || 0)));
    const cost = Math.max(0, Math.round(Number(d.unit_cost_minor || 0)));
    const cm = price - cost;
    const rev = qty * price;
    const margin = qty * cm;
    const foodCostBps = price > 0 ? Math.round((cost * 10_000) / price) : 0;
    const popBps = totalUnits > 0 ? Math.round((qty * 10_000) / totalUnits) : 0;

    const highPop = totalUnits > 0 && popBps >= popThresholdBps;
    const highMargin = cm >= weightedAvgMarginMinor;
    let quadrant: MenuEngineeringQuadrant = 'DOG';
    if (highPop && highMargin) quadrant = 'STAR';
    else if (highPop && !highMargin) quadrant = 'PLOWHORSE';
    else if (!highPop && highMargin) quadrant = 'PUZZLE';

    return {
      recipe_id: d.recipe_id,
      dish_name: d.dish_name,
      category: d.category,
      qty_sold: qty,
      menu_price_minor: price,
      unit_cost_minor: cost,
      contribution_margin_minor: cm,
      total_revenue_minor: rev,
      total_margin_minor: margin,
      food_cost_bps: foodCostBps,
      popularity_bps: popBps,
      quadrant,
    };
  });

  items.sort((a, b) => b.total_margin_minor - a.total_margin_minor);

  return {
    total_units_sold: totalUnits,
    total_revenue_minor: totalRevenue,
    total_margin_minor: totalMargin,
    popularity_threshold_bps: popThresholdBps,
    weighted_avg_margin_minor: weightedAvgMarginMinor,
    items,
  };
}

export function computeTheoreticalVsActualConsumption(
  rows: ReadonlyArray<{
    material_sku_id: string;
    material_sku_code: string;
    material_sku_name: string;
    unit: string;
    theoretical_qty_milli: number;
    actual_deducted_qty_milli: number;
    wastage_qty_milli: number;
    unit_cost_minor: number;
  }>
): TheoreticalVsActualRow[] {
  return rows
    .map((r) => {
      const theo = Math.max(0, Math.round(Number(r.theoretical_qty_milli || 0)));
      const deducted = Math.max(0, Math.round(Number(r.actual_deducted_qty_milli || 0)));
      const wastage = Math.max(0, Math.round(Number(r.wastage_qty_milli || 0)));
      const totalActual = deducted + wastage;
      const varianceQty = totalActual - theo;
      const varianceBps = theo > 0 ? Math.round((varianceQty * 10_000) / theo) : 0;
      const unitCost = Math.max(0, Math.round(Number(r.unit_cost_minor || 0)));
      const theoCost = Math.round((theo * unitCost) / 1000);
      const actualCost = Math.round((totalActual * unitCost) / 1000);
      const varianceCost = actualCost - theoCost;

      return {
        material_sku_id: r.material_sku_id,
        material_sku_code: r.material_sku_code,
        material_sku_name: r.material_sku_name,
        unit: r.unit || 'kg',
        theoretical_qty_milli: theo,
        actual_deducted_qty_milli: deducted,
        wastage_qty_milli: wastage,
        total_actual_qty_milli: totalActual,
        variance_qty_milli: varianceQty,
        variance_bps: varianceBps,
        unit_cost_minor: unitCost,
        theoretical_cost_minor: theoCost,
        actual_cost_minor: actualCost,
        variance_cost_minor: varianceCost,
      };
    })
    .sort((a, b) => Math.abs(b.variance_cost_minor) - Math.abs(a.variance_cost_minor));
}
