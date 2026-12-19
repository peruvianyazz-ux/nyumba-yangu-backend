import {
  allocateEqualSplitBills,
  buildFoodCogsDeductionJournalInput,
  buildFoodSaleJournalInput,
  buildFoodWastageJournalInput,
  computeFoodOrderTotals,
  computeMenuEngineeringMatrix,
  computeRecipeCostSummary,
  computeTheoreticalVsActualConsumption,
  explodeOrderIngredientRequirements,
  FoodDomainError,
  FOOD_INVENTORY_ACCOUNT_CODE,
  FOOD_SHRINKAGE_ACCOUNT_CODE,
  resolveEffectiveFoodPolicy,
  resolveEffectiveFoodTaxRule,
} from '../../../src/shared/food/engine.ts';
import type {
  FoodComboItemRecord,
  FoodComboRecord,
  FoodDailyMenuItemRecord,
  FoodDailyMenuRecord,
  FoodDayPart,
  FoodKdsStatus,
  FoodKitchenTicketRecord,
  FoodModifierRecord,
  FoodOrderChannel,
  FoodOrderIngredientDeductionRecord,
  FoodOrderLineRecord,
  FoodOrderRecord,
  FoodOrderSplitRecord,
  FoodPaymentMethod,
  FoodPolicyRuleKey,
  FoodPolicyRuleRecord,
  FoodRecipeIngredientInput,
  FoodRecipeIngredientRecord,
  FoodRecipeRecord,
  FoodReservationRecord,
  FoodReservationStatus,
  FoodStaffRoleStation,
  FoodStaffShiftRecord,
  FoodTableRecord,
  FoodTableStatus,
  FoodTaxRuleRecord,
  FoodWastageEventRecord,
  FoodWastageReasonCode,
} from '../../../src/shared/food/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import { ensureBusinessCoa } from '../accounting/posting.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  issueSkuStockForOperation,
  issueSkuStockForOperationsBatch,
  loadSkuValuationState,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

const VALID_CHANNELS = new Set<FoodOrderChannel>(['DINE_IN', 'TAKEAWAY', 'DELIVERY']);
const VALID_PAY_METHODS = new Set<FoodPaymentMethod>(['cash', 'mpesa', 'bank', 'credit']);
const VALID_KDS_STATUSES = new Set<FoodKdsStatus>([
  'NEW',
  'IN_PREP',
  'READY',
  'SERVED',
  'CANCELLED',
]);
const VALID_RES_STATUSES = new Set<FoodReservationStatus>([
  'BOOKED',
  'CONFIRMED',
  'SEATED',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);
const VALID_TABLE_STATUSES = new Set<FoodTableStatus>([
  'AVAILABLE',
  'OCCUPIED',
  'RESERVED',
  'BILL_OPEN',
  'CLEANING',
]);
const VALID_DAY_PARTS = new Set<FoodDayPart>(['ALL_DAY', 'BREAKFAST', 'LUNCH', 'DINNER']);
const VALID_ROLES = new Set<FoodStaffRoleStation>([
  'CHEF',
  'SOUS_CHEF',
  'BARISTA',
  'WAITER',
  'CASHIER',
  'RIDER',
]);
const VALID_WASTE_REASONS = new Set<FoodWastageReasonCode>([
  'SPOILAGE',
  'BURNT_PREP',
  'CUSTOMER_RETURN',
  'DROPPED',
  'EXPIRED',
]);
const VALID_POLICY_KEYS = new Set<FoodPolicyRuleKey>([
  'DEFAULT_TAX_CODE',
  'SERVICE_CHARGE_BPS',
  'PACKAGING_FEE_MINOR',
  'DELIVERY_FEE_DEFAULT_MINOR',
  'TARGET_FOOD_COST_BPS',
  'SHRINKAGE_ACCOUNT_CODE',
  'POPULARITY_BENCHMARK_BPS',
]);

function cleanIsoDate(val: unknown, fallback: string): string {
  const s = cleanText(val, 16) || '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : fallback;
}

function cleanInt(val: unknown, fallback = 0): number {
  const n = Math.round(Number(val));
  return Number.isFinite(n) ? n : fallback;
}

function genFoodNo(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

async function ensureFoodCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((c) => c.account_code));
  const required: Array<
    [string, string, 'ASSET' | 'LIABILITY' | 'REVENUE' | 'EXPENSE', 'DEBIT' | 'CREDIT', string, string]
  > = [
    ['1300', 'Inventory Asset (WAC)', 'ASSET', 'DEBIT', '1200', 'inventory'],
    ['2100', 'KRA Output VAT & Tax Payable', 'LIABILITY', 'CREDIT', '2095', 'tax_liability'],
    ['4010', 'Sales & Merchandise Revenue', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['4015', 'Takeaway, Delivery & Catering Sales', 'REVENUE', 'CREDIT', '4005', 'operating_revenue'],
    ['5010', 'Cost of Goods Sold (COGS)', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
    ['5015', 'Kitchen Gas, Charcoal & Packaging', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
    ['5105', 'Batch Expiry, Spoilage & Shrinkage', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
  ];
  const missing = required.filter(([code]) => !existing.has(code));
  if (missing.length === 0) return;
  const nowIso = new Date().toISOString();
  await runBatches(
    db,
    missing.map(([code, name, acctType, side, parentCode, subtype]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'food', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}


type FoodBranchOwnedTable =
  | 'food_policy_rules'
  | 'food_tax_rules'
  | 'food_recipes'
  | 'food_modifiers'
  | 'food_combos'
  | 'food_tables'
  | 'bill_of_materials';

async function assertFoodBranchOwnership(
  db: Env['DB'],
  businessId: string,
  table: FoodBranchOwnedTable,
  id: string | null,
  branchId: string
): Promise<void> {
  if (!id) return;
  const existing = await db
    .prepare(`SELECT branch_id FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, id)
    .first<{ branch_id: string }>();
  if (existing && existing.branch_id !== branchId) {
    throw new GuardError(404, 'FOOD_RESOURCE_NOT_FOUND', 'Food resource not found in this branch.');
  }
}


async function assertFoodSkuBranchOwnership(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  skuId: string | null
): Promise<void> {
  if (!skuId) return;
  const sku = await db
    .prepare('SELECT id FROM vendor_skus WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
    .bind(businessId, branchId, skuId)
    .first<{ id: string }>();
  if (!sku) throw new GuardError(404, 'SKU_NOT_FOUND', 'Ingredient SKU not found in this branch.');
}

async function ensureFoodDefaultsSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<void> {
  const existingRule = await db
    .prepare('SELECT id FROM food_policy_rules WHERE business_id = ? LIMIT 1')
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);
  if (existingRule) return;

  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = [];
  const defaultPolicies: Array<[string, FoodPolicyRuleKey, number, string | null, string, string]> = [
    ['taxcode', 'DEFAULT_TAX_CODE', 0, 'FOOD_STD', 'code', 'Default tax rule code for menu items'],
    ['svc', 'SERVICE_CHARGE_BPS', 0, null, 'bps', 'Optional dine-in service charge in bps (0 until verified)'],
    ['pkg', 'PACKAGING_FEE_MINOR', 0, null, 'minor', 'Default takeaway/delivery packaging fee in minor units'],
    ['deliv', 'DELIVERY_FEE_DEFAULT_MINOR', 0, null, 'minor', 'Default delivery fee in minor units'],
    ['fc', 'TARGET_FOOD_COST_BPS', 3000, null, 'bps', 'Target food cost percentage benchmark (30%)'],
    ['shrink', 'SHRINKAGE_ACCOUNT_CODE', 5105, '5105', 'account', 'GL account for kitchen wastage'],
    ['pop', 'POPULARITY_BENCHMARK_BPS', 7000, null, 'bps', 'Menu engineering popularity threshold (70%)'],
  ];

  for (const [suffix, key, valInt, valText, unit, notes] of defaultPolicies) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO food_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, '*', ?, ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
        )
        .bind(`fpr_${businessId}_${suffix}`, businessId, key, valInt, valText, unit, notes, actorUid, nowIso, nowIso)
    );
  }

  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO food_tax_rules (
          id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive, output_account_code,
          effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'FOOD_STD', 'Standard Food & Beverage Tax (Verify Rate)', 0, 1, '2100',
          '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1,
          'Placeholder 0 bps tax row; configure verified VAT/catering levy rate', ?, ?, ?)`
      )
      .bind(`ftr_${businessId}_std`, businessId, actorUid, nowIso, nowIso)
  );

  await runBatches(db, stmts);
}

async function loadFoodPricingContext(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  asOfDate: string,
  requestedTaxCode?: string | null
) {
  const [policiesRes, taxRulesRes] = await Promise.all([
    db
      .prepare('SELECT * FROM food_policy_rules WHERE business_id = ? AND (branch_id = ? OR branch_id = \'*\') ORDER BY effective_from DESC LIMIT 50')
      .bind(businessId, branchId)
      .all<FoodPolicyRuleRecord>(),
    db
      .prepare('SELECT * FROM food_tax_rules WHERE business_id = ? AND (branch_id = ? OR branch_id = \'*\') ORDER BY effective_from DESC LIMIT 40')
      .bind(businessId, branchId)
      .all<FoodTaxRuleRecord>(),
  ]);

  const policies = policiesRes.results || [];
  const taxRules = taxRulesRes.results || [];

  const defaultTaxRulePolicy = resolveEffectiveFoodPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'DEFAULT_TAX_CODE',
    as_of_date: asOfDate,
  });
  const taxCode = cleanText(requestedTaxCode, 32) || defaultTaxRulePolicy?.value_text || 'FOOD_STD';
  const taxRule = resolveEffectiveFoodTaxRule(taxRules, {
    business_id: businessId,
    branch_id: branchId,
    tax_code: taxCode,
    as_of_date: asOfDate,
  });

  const serviceChargePolicy = resolveEffectiveFoodPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'SERVICE_CHARGE_BPS',
    as_of_date: asOfDate,
  });
  const packagingPolicy = resolveEffectiveFoodPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'PACKAGING_FEE_MINOR',
    as_of_date: asOfDate,
  });
  const deliveryPolicy = resolveEffectiveFoodPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'DELIVERY_FEE_DEFAULT_MINOR',
    as_of_date: asOfDate,
  });
  const shrinkagePolicy = resolveEffectiveFoodPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'SHRINKAGE_ACCOUNT_CODE',
    as_of_date: asOfDate,
  });
  const popularityPolicy = resolveEffectiveFoodPolicy(policies, {
    business_id: businessId,
    branch_id: branchId,
    rule_key: 'POPULARITY_BENCHMARK_BPS',
    as_of_date: asOfDate,
  });

  return {
    policies,
    taxRules,
    taxCode,
    taxRule,
    serviceChargeBps: Math.max(0, Number(serviceChargePolicy?.value_int || 0)),
    packagingFeeMinor: Math.max(0, Number(packagingPolicy?.value_int || 0)),
    deliveryFeeDefaultMinor: Math.max(0, Number(deliveryPolicy?.value_int || 0)),
    shrinkageAccountCode: shrinkagePolicy?.value_text || FOOD_SHRINKAGE_ACCOUNT_CODE,
    popularityBenchmarkBps: Math.max(1000, Number(popularityPolicy?.value_int || 7000)),
  };
}

async function buildOrderLinesFromInput(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  orderId: string,
  rawLines: unknown[],
  taxRateBps: number,
  taxInclusive: boolean,
  nowIso: string
): Promise<{
  lines: FoodOrderLineRecord[];
  pricingInputs: Array<{ qty: number; unit_price_minor: number; modifier_prices_minor: number[] }>;
  totalStdCostMinor: number;
}> {
  if (!Array.isArray(rawLines) || rawLines.length === 0) {
    throw new GuardError(400, 'INVALID_ORDER_LINES', 'At least one dish or combo line is required.');
  }
  const [recipesRes, combosRes, modifiersRes] = await Promise.all([
    db
      .prepare('SELECT * FROM food_recipes WHERE business_id = ? AND branch_id = ? AND active = 1 LIMIT 150')
      .bind(businessId, branchId)
      .all<FoodRecipeRecord>(),
    db
      .prepare('SELECT * FROM food_combos WHERE business_id = ? AND branch_id = ? AND active = 1 LIMIT 100')
      .bind(businessId, branchId)
      .all<FoodComboRecord>(),
    db
      .prepare('SELECT * FROM food_modifiers WHERE business_id = ? AND branch_id = ? AND active = 1 LIMIT 150')
      .bind(businessId, branchId)
      .all<FoodModifierRecord>(),
  ]);

  const recipeMap = new Map((recipesRes.results || []).map((r) => [r.id, r]));
  const comboMap = new Map((combosRes.results || []).map((c) => [c.id, c]));
  const modMap = new Map((modifiersRes.results || []).map((m) => [m.id, m]));

  const lines: FoodOrderLineRecord[] = [];
  const pricingInputs: Array<{ qty: number; unit_price_minor: number; modifier_prices_minor: number[] }> = [];
  let totalStdCostMinor = 0;

  for (const raw of rawLines) {
    const obj = raw as Record<string, unknown>;
    const itemType = String(obj.item_type || 'RECIPE').toUpperCase() === 'COMBO' ? 'COMBO' : 'RECIPE';
    const qty = Math.max(1, cleanInt(obj.qty, 1));
    const modIds = Array.isArray(obj.modifier_ids)
      ? obj.modifier_ids.map((m) => String(m || '').trim()).filter(Boolean)
      : [];

    const appliedMods: Array<{ modifier_id: string; modifier_name: string; price_delta_minor: number }> = [];
    const modPrices: number[] = [];
    let modStdCostPerUnit = 0;

    for (const mid of modIds) {
      const m = modMap.get(mid);
      if (m) {
        appliedMods.push({
          modifier_id: m.id,
          modifier_name: m.modifier_name,
          price_delta_minor: m.price_delta_minor,
        });
        modPrices.push(m.price_delta_minor);
        if (m.qty_milli > 0 && m.std_unit_cost_minor > 0) {
          modStdCostPerUnit += Math.round((m.qty_milli * m.std_unit_cost_minor) / 1000);
        }
      }
    }

    let recipeId: string | null = null;
    let comboId: string | null = null;
    let skuId = '';
    let itemName = '';
    let station = 'HOT_KITCHEN';
    let unitPriceMinor = 0;
    let unitStdCostMinor = 0;

    if (itemType === 'COMBO') {
      const cId = cleanText(obj.combo_id, 64);
      const combo = cId ? comboMap.get(cId) : undefined;
      if (!combo) {
        throw new GuardError(404, 'COMBO_NOT_FOUND', `Combo '${cId || ''}' not found.`);
      }
      comboId = combo.id;
      skuId = combo.combo_sku_id;
      itemName = combo.name;
      unitPriceMinor =
        obj.unit_price_minor !== undefined && obj.unit_price_minor !== null
          ? Math.max(0, cleanInt(obj.unit_price_minor, combo.combo_price_minor))
          : combo.combo_price_minor;
      unitStdCostMinor = combo.std_cost_minor + modStdCostPerUnit;
    } else {
      const rId = cleanText(obj.recipe_id, 64);
      const recipe = rId ? recipeMap.get(rId) : undefined;
      if (!recipe) {
        throw new GuardError(404, 'RECIPE_NOT_FOUND', `Recipe '${rId || ''}' not found.`);
      }
      if (!recipe.is_available) {
        throw new GuardError(409, 'DISH_86D', `Dish '${recipe.dish_name}' is currently marked unavailable (86'd).`);
      }
      recipeId = recipe.id;
      skuId = recipe.dish_sku_id;
      itemName = recipe.dish_name;
      station = recipe.station || 'HOT_KITCHEN';
      unitPriceMinor =
        obj.unit_price_minor !== undefined && obj.unit_price_minor !== null
          ? Math.max(0, cleanInt(obj.unit_price_minor, recipe.menu_price_minor))
          : recipe.menu_price_minor;
      unitStdCostMinor = recipe.unit_cost_minor + modStdCostPerUnit;
    }

    const lineModTotal = qty * modPrices.reduce((s, p) => s + p, 0);
    const lineSub = qty * unitPriceMinor + lineModTotal;
    const lineTax =
      taxRateBps <= 0
        ? 0
        : taxInclusive
          ? Math.round((lineSub * taxRateBps) / (10_000 + taxRateBps))
          : Math.round((lineSub * taxRateBps) / 10_000);
    const lineTotal = taxInclusive ? lineSub : lineSub + lineTax;
    const lineCost = qty * unitStdCostMinor;
    totalStdCostMinor += lineCost;

    lines.push({
      id: nextId('fol'),
      business_id: businessId,
      branch_id: branchId,
      order_id: orderId,
      item_type: itemType,
      recipe_id: recipeId,
      combo_id: comboId,
      sku_id: skuId,
      item_name: itemName,
      station,
      qty,
      unit_price_minor: unitPriceMinor,
      modifier_total_minor: lineModTotal,
      line_subtotal_minor: lineSub,
      tax_minor: lineTax,
      line_total_minor: lineTotal,
      std_cost_minor: lineCost,
      modifiers_json: appliedMods.length > 0 ? JSON.stringify(appliedMods) : null,
      kds_status: 'NEW',
      notes: cleanText(obj.notes, 140),
      created_at: nowIso,
    });
    pricingInputs.push({
      qty,
      unit_price_minor: unitPriceMinor,
      modifier_prices_minor: modPrices,
    });
  }

  return { lines, pricingInputs, totalStdCostMinor };
}

async function executeAutomaticIngredientDeduction(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    legalEntityId: string;
    order: FoodOrderRecord;
    lines: FoodOrderLineRecord[];
    actorUid: string;
    idempotencyKey: string;
    nowIso: string;
  }
): Promise<{
  statements: D1Statement[];
  totalCogsMinor: number;
  cogsJournalId: string | null;
}> {
  const [recipesRes, ingredientsRes, combosRes, comboItemsRes, modifiersRes] = await Promise.all([
    db
      .prepare('SELECT * FROM food_recipes WHERE business_id = ? AND branch_id = ? LIMIT 150')
      .bind(opts.businessId, opts.branchId)
      .all<FoodRecipeRecord>(),
    db
      .prepare(`SELECT i.* FROM food_recipe_ingredients i INNER JOIN food_recipes r ON r.business_id = i.business_id AND r.id = i.recipe_id WHERE i.business_id = ? AND r.branch_id = ? ORDER BY i.line_no ASC LIMIT 600`)
      .bind(opts.businessId, opts.branchId)
      .all<FoodRecipeIngredientRecord>(),
    db
      .prepare('SELECT * FROM food_combos WHERE business_id = ? AND branch_id = ? LIMIT 100')
      .bind(opts.businessId, opts.branchId)
      .all<FoodComboRecord>(),
    db
      .prepare(`SELECT i.* FROM food_combo_items i INNER JOIN food_combos c ON c.business_id = i.business_id AND c.id = i.combo_id WHERE i.business_id = ? AND c.branch_id = ? LIMIT 300`)
      .bind(opts.businessId, opts.branchId)
      .all<FoodComboItemRecord>(),
    db
      .prepare('SELECT * FROM food_modifiers WHERE business_id = ? AND branch_id = ? LIMIT 150')
      .bind(opts.businessId, opts.branchId)
      .all<FoodModifierRecord>(),
  ]);

  const recipesById = new Map((recipesRes.results || []).map((r) => [r.id, r]));
  const ingredientsByRecipeId = new Map<string, FoodRecipeIngredientRecord[]>();
  for (const ing of ingredientsRes.results || []) {
    const arr = ingredientsByRecipeId.get(ing.recipe_id) || [];
    arr.push(ing);
    ingredientsByRecipeId.set(ing.recipe_id, arr);
  }
  const combosById = new Map((combosRes.results || []).map((c) => [c.id, c]));
  const comboItemsByComboId = new Map<string, FoodComboItemRecord[]>();
  for (const ci of comboItemsRes.results || []) {
    const arr = comboItemsByComboId.get(ci.combo_id) || [];
    arr.push(ci);
    comboItemsByComboId.set(ci.combo_id, arr);
  }
  const modifiersById = new Map((modifiersRes.results || []).map((m) => [m.id, m]));

  const reqs = explodeOrderIngredientRequirements({
    lines: opts.lines,
    recipesById,
    ingredientsByRecipeId,
    combosById,
    comboItemsByComboId,
    modifiersById,
  });

  const statements: D1Statement[] = [];
  let totalCogsMinor = 0;
  const issueReqs = reqs.filter((req) => req.theoretical_qty > 0);
  const issueBatch = await issueSkuStockForOperationsBatch(db, {
    businessId: opts.businessId,
    branchId: opts.branchId,
    warehouseId: opts.warehouseId,
    issueDate: opts.order.order_date,
    actorUid: opts.actorUid,
    nowIso: opts.nowIso,
    issues: issueReqs.map((req) => ({
      skuId: req.material_sku_id,
      qty: req.theoretical_qty,
      issueId: `${opts.order.id}_${req.material_sku_id}`,
      allowPartial: true,
    })),
  });
  statements.push(...issueBatch.persist_statements);
  const issueResultBySku = new Map(
    issueReqs.map((req, index) => [req.material_sku_id, issueBatch.results[index]])
  );

  for (const req of reqs) {
    let deductedQtyMilli = 0;
    let actualUnitCostMinor = req.std_unit_cost_minor;
    let actualTotalMinor = 0;
    const issueResult = issueResultBySku.get(req.material_sku_id);
    if (issueResult?.error) throw issueResult.error;
    if (issueResult && issueResult.qty_issued > 0.0001) {
      deductedQtyMilli = Math.round(issueResult.qty_issued * 1000);
      actualUnitCostMinor = issueResult.unit_cost_minor || req.std_unit_cost_minor;
      actualTotalMinor = issueResult.total_cost_minor || 0;
      totalCogsMinor += actualTotalMinor;
    }

    statements.push(
      db
        .prepare(
          `INSERT INTO food_order_ingredient_deductions (
            id, business_id, branch_id, warehouse_id, order_id, order_date,
            material_sku_id, material_sku_code, material_sku_name, unit,
            theoretical_qty_milli, actual_qty_milli, unit_cost_minor, total_cost_minor, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          nextId('fded'),
          opts.businessId,
          opts.branchId,
          opts.warehouseId,
          opts.order.id,
          opts.order.order_date,
          req.material_sku_id,
          req.material_sku_code,
          req.material_sku_name,
          req.unit,
          req.theoretical_qty_milli,
          deductedQtyMilli,
          actualUnitCostMinor,
          actualTotalMinor,
          opts.nowIso
        )
    );
  }

  let cogsJournalId: string | null = null;
  if (totalCogsMinor > 0) {
    const cogsPlan = buildFoodCogsDeductionJournalInput({
      businessId: opts.businessId,
      legalEntityId: opts.legalEntityId,
      branchId: opts.branchId,
      entryDate: opts.order.order_date,
      orderId: opts.order.id,
      orderNo: opts.order.order_no,
      cogsMinor: totalCogsMinor,
      createdBy: opts.actorUid,
    });
    const cogsJournal = await buildJournalStatementsForBusiness(
      db,
      opts.businessId,
      cogsPlan.journal_input,
      `${opts.idempotencyKey}:cogs`
    );
    cogsJournalId = cogsJournal.journal_id;
    statements.push(...cogsJournal.statements);
  }

  return { statements, totalCogsMinor, cogsJournalId };
}

export const foodModule: WorkerModule = {
  name: 'food',
  register(router) {
    // 1. Bootstrap Food & Cafe workspace
    router.get('/api/v2/food/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      const asOfDate = cleanIsoDate(url.searchParams.get('as_of_date'), todayIsoDate());
      const actorUid = effectiveActorUid(ctx);

      if (resolveConsolidatedOrBranchScope(ctx, undefined) === '__consolidated__') {
        await ensureFoodDefaultsSeeded(env.DB, businessId, actorUid);
      }

      const bootstrapStmts = [
        env.DB.prepare(
          'SELECT * FROM food_policy_rules WHERE business_id = ? AND (branch_id = ? OR branch_id = \'*\') ORDER BY rule_key ASC, effective_from DESC LIMIT 50'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_tax_rules WHERE business_id = ? AND (branch_id = ? OR branch_id = \'*\') ORDER BY tax_code ASC, effective_from DESC LIMIT 40'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_recipes WHERE business_id = ? AND branch_id = ? AND active = 1 ORDER BY dish_name ASC LIMIT 120'
        ).bind(businessId, branchId),
        env.DB.prepare(
          `SELECT i.* FROM food_recipe_ingredients i
           INNER JOIN food_recipes r ON r.business_id = i.business_id AND r.id = i.recipe_id
           WHERE i.business_id = ? AND r.branch_id = ? ORDER BY i.line_no ASC LIMIT 500`
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_modifiers WHERE business_id = ? AND branch_id = ? AND active = 1 ORDER BY group_name ASC, modifier_name ASC LIMIT 120'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_combos WHERE business_id = ? AND branch_id = ? AND active = 1 ORDER BY name ASC LIMIT 60'
        ).bind(businessId, branchId),
        env.DB.prepare(`SELECT i.* FROM food_combo_items i
           INNER JOIN food_combos c ON c.business_id = i.business_id AND c.id = i.combo_id
           WHERE i.business_id = ? AND c.branch_id = ? LIMIT 250`).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_tables WHERE business_id = ? AND branch_id = ? AND active = 1 ORDER BY table_code ASC LIMIT 80'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_reservations WHERE business_id = ? AND branch_id = ? ORDER BY reservation_date DESC, slot_time ASC LIMIT 80'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_orders WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 80'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_order_lines WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 400'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_order_splits WHERE business_id = ? AND branch_id = ? ORDER BY created_at ASC LIMIT 200'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_kitchen_tickets WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 100'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_daily_menus WHERE business_id = ? AND branch_id = ? ORDER BY menu_date DESC LIMIT 20'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_daily_menu_items WHERE business_id = ? AND branch_id = ? LIMIT 200'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_staff_shifts WHERE business_id = ? AND branch_id = ? ORDER BY shift_date DESC, created_at DESC LIMIT 80'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_wastage_events WHERE business_id = ? AND branch_id = ? ORDER BY wastage_date DESC, created_at DESC LIMIT 80'
        ).bind(businessId, branchId),
        env.DB.prepare(
          'SELECT * FROM food_order_ingredient_deductions WHERE business_id = ? AND branch_id = ? ORDER BY order_date DESC LIMIT 300'
        ).bind(businessId, branchId),
      ];

      const batchResults =
        typeof env.DB.batch === 'function'
          ? await env.DB.batch(bootstrapStmts)
          : await Promise.all(bootstrapStmts.map((stmt) => stmt.all()));

      const policiesRes = batchResults[0] as { results?: FoodPolicyRuleRecord[] };
      const taxRulesRes = batchResults[1] as { results?: FoodTaxRuleRecord[] };
      const recipesRes = batchResults[2] as { results?: FoodRecipeRecord[] };
      const ingredientsRes = batchResults[3] as { results?: FoodRecipeIngredientRecord[] };
      const modifiersRes = batchResults[4] as { results?: FoodModifierRecord[] };
      const combosRes = batchResults[5] as { results?: FoodComboRecord[] };
      const comboItemsRes = batchResults[6] as { results?: FoodComboItemRecord[] };
      const tablesRes = batchResults[7] as { results?: FoodTableRecord[] };
      const reservationsRes = batchResults[8] as { results?: FoodReservationRecord[] };
      const ordersRes = batchResults[9] as { results?: FoodOrderRecord[] };
      const orderLinesRes = batchResults[10] as { results?: FoodOrderLineRecord[] };
      const orderSplitsRes = batchResults[11] as { results?: FoodOrderSplitRecord[] };
      const kdsRes = batchResults[12] as { results?: FoodKitchenTicketRecord[] };
      const dailyMenusRes = batchResults[13] as { results?: FoodDailyMenuRecord[] };
      const dailyMenuItemsRes = batchResults[14] as { results?: FoodDailyMenuItemRecord[] };
      const shiftsRes = batchResults[15] as { results?: FoodStaffShiftRecord[] };
      const wastageRes = batchResults[16] as { results?: FoodWastageEventRecord[] };
      const deductionsRes = batchResults[17] as {
        results?: FoodOrderIngredientDeductionRecord[];
      };

      const recipes = recipesRes.results || [];
      const ingMap = new Map<string, FoodRecipeIngredientRecord[]>();
      for (const ing of ingredientsRes.results || []) {
        const arr = ingMap.get(ing.recipe_id) || [];
        arr.push(ing);
        ingMap.set(ing.recipe_id, arr);
      }
      for (const r of recipes) {
        r.ingredients = ingMap.get(r.id) || [];
      }

      const combos = combosRes.results || [];
      const comboItemsMap = new Map<string, FoodComboItemRecord[]>();
      for (const ci of comboItemsRes.results || []) {
        const arr = comboItemsMap.get(ci.combo_id) || [];
        arr.push(ci);
        comboItemsMap.set(ci.combo_id, arr);
      }
      for (const c of combos) {
        c.items = comboItemsMap.get(c.id) || [];
      }

      const orders = ordersRes.results || [];
      const lineMap = new Map<string, FoodOrderLineRecord[]>();
      for (const ln of orderLinesRes.results || []) {
        const arr = lineMap.get(ln.order_id) || [];
        arr.push(ln);
        lineMap.set(ln.order_id, arr);
      }
      const splitMap = new Map<string, FoodOrderSplitRecord[]>();
      for (const sp of orderSplitsRes.results || []) {
        const arr = splitMap.get(sp.order_id) || [];
        arr.push(sp);
        splitMap.set(sp.order_id, arr);
      }
      for (const o of orders) {
        o.lines = lineMap.get(o.id) || [];
        o.splits = splitMap.get(o.id) || [];
      }

      const dailyMenus = dailyMenusRes.results || [];
      const dmItemMap = new Map<string, FoodDailyMenuItemRecord[]>();
      for (const dmi of dailyMenuItemsRes.results || []) {
        const arr = dmItemMap.get(dmi.daily_menu_id) || [];
        arr.push(dmi);
        dmItemMap.set(dmi.daily_menu_id, arr);
      }
      for (const dm of dailyMenus) {
        dm.items = dmItemMap.get(dm.id) || [];
      }

      // Compute Menu Engineering Matrix from sold order lines
      const qtyByRecipe = new Map<string, number>();
      const validOrderIds = new Set(
        orders.filter((o) => o.tab_status !== 'VOIDED').map((o) => o.id)
      );
      for (const ln of orderLinesRes.results || []) {
        if (!validOrderIds.has(ln.order_id) || ln.kds_status === 'CANCELLED') continue;
        if (ln.recipe_id) {
          qtyByRecipe.set(ln.recipe_id, (qtyByRecipe.get(ln.recipe_id) || 0) + Number(ln.qty || 0));
        }
      }
      const popPolicy = resolveEffectiveFoodPolicy(policiesRes.results || [], {
        business_id: businessId,
        branch_id: branchId,
        rule_key: 'POPULARITY_BENCHMARK_BPS',
        as_of_date: asOfDate,
      });
      const menuEngineering = computeMenuEngineeringMatrix({
        dishes: recipes.map((r) => ({
          recipe_id: r.id,
          dish_name: r.dish_name,
          category: r.category,
          qty_sold: qtyByRecipe.get(r.id) || 0,
          menu_price_minor: r.menu_price_minor,
          unit_cost_minor: r.unit_cost_minor,
        })),
        popularity_benchmark_bps: popPolicy?.value_int || 7000,
      });

      // Compute Theoretical vs Actual Consumption Report
      const consAgg = new Map<
        string,
        {
          material_sku_id: string;
          material_sku_code: string;
          material_sku_name: string;
          unit: string;
          theoretical_qty_milli: number;
          actual_deducted_qty_milli: number;
          wastage_qty_milli: number;
          unit_cost_minor: number;
        }
      >();
      for (const d of deductionsRes.results || []) {
        const prev = consAgg.get(d.material_sku_id) || {
          material_sku_id: d.material_sku_id,
          material_sku_code: d.material_sku_code,
          material_sku_name: d.material_sku_name,
          unit: d.unit,
          theoretical_qty_milli: 0,
          actual_deducted_qty_milli: 0,
          wastage_qty_milli: 0,
          unit_cost_minor: d.unit_cost_minor,
        };
        prev.theoretical_qty_milli += Number(d.theoretical_qty_milli || 0);
        prev.actual_deducted_qty_milli += Number(d.actual_qty_milli || 0);
        if (d.unit_cost_minor > 0) prev.unit_cost_minor = d.unit_cost_minor;
        consAgg.set(d.material_sku_id, prev);
      }
      for (const w of wastageRes.results || []) {
        const prev = consAgg.get(w.material_sku_id) || {
          material_sku_id: w.material_sku_id,
          material_sku_code: w.material_sku_id,
          material_sku_name: w.item_name,
          unit: w.unit,
          theoretical_qty_milli: 0,
          actual_deducted_qty_milli: 0,
          wastage_qty_milli: 0,
          unit_cost_minor: w.unit_cost_minor,
        };
        prev.wastage_qty_milli += Number(w.qty_milli || 0);
        if (w.unit_cost_minor > 0) prev.unit_cost_minor = w.unit_cost_minor;
        consAgg.set(w.material_sku_id, prev);
      }
      const theoreticalVsActual = computeTheoreticalVsActualConsumption(
        Array.from(consAgg.values())
      );

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        as_of_date: asOfDate,
        policies: policiesRes.results || [],
        tax_rules: taxRulesRes.results || [],
        recipes,
        modifiers: modifiersRes.results || [],
        combos,
        tables: tablesRes.results || [],
        reservations: reservationsRes.results || [],
        orders,
        kds_tickets: kdsRes.results || [],
        daily_menus: dailyMenus,
        staff_shifts: shiftsRes.results || [],
        wastage: wastageRes.results || [],
        menu_engineering: menuEngineering,
        theoretical_vs_actual: theoreticalVsActual,
      });
    });

    // 2. Policy Rules
    router.post('/api/v2/food/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const policyScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
      const branchId = policyScope === '__consolidated__' ? '*' : policyScope;
      await assertFoodBranchOwnership(env.DB, businessId, 'food_policy_rules', cleanText(body.id, 64), branchId);
      const idempotencyKey = `${branchId}:food:policies:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleKey = String(body.rule_key || '').trim().toUpperCase() as FoodPolicyRuleKey;
      if (!VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported food policy rule_key.');
      }

      const id = cleanText(body.id, 64) || nextId('fpr');
      const nowIso = new Date().toISOString();
      const record: FoodPolicyRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: cleanInt(body.value_int, 0),
        value_text: cleanText(body.value_text, 64),
        unit: cleanText(body.unit, 24) || 'bps',
        effective_from: cleanIsoDate(body.effective_from, todayIsoDate()),
        effective_to: cleanText(body.effective_to, 16),
        verification_status: body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
        active: body.active === 0 || body.active === false ? 0 : 1,
        notes: cleanText(body.notes, 240),
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, policy: record };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO food_policy_rules (
            id, business_id, branch_id, rule_key, value_int, value_text, unit,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            value_int = excluded.value_int,
            value_text = excluded.value_text,
            unit = excluded.unit,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          record.id,
          record.business_id,
          record.branch_id,
          record.rule_key,
          record.value_int,
          record.value_text ?? null,
          record.unit,
          record.effective_from,
          record.effective_to ?? null,
          record.verification_status,
          record.active,
          record.notes ?? null,
          record.created_by ?? null,
          record.created_at,
          record.updated_at
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_policy_rules', id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 3. Tax Rules (effective-dated DB rows)
    router.post('/api/v2/food/tax-rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'branches.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const policyScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, { allowStar: true });
      const branchId = policyScope === '__consolidated__' ? '*' : policyScope;
      await assertFoodBranchOwnership(env.DB, businessId, 'food_tax_rules', cleanText(body.id, 64), branchId);
      const idempotencyKey = `${branchId}:food:tax-rules:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const taxCode = (cleanText(body.tax_code, 32) || 'FOOD_STD').toUpperCase();
      const label = cleanText(body.label, 120);
      if (!label) throw new GuardError(400, 'INVALID_TAX_RULE', 'label is required.');

      const rateBps = Math.max(0, Math.min(10_000, cleanInt(body.rate_bps, 0)));
      const id = cleanText(body.id, 64) || nextId('ftr');
      const nowIso = new Date().toISOString();
      const record: FoodTaxRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        tax_code: taxCode,
        label,
        rate_bps: rateBps,
        tax_inclusive: body.tax_inclusive === 0 || body.tax_inclusive === false ? 0 : 1,
        output_account_code: cleanText(body.output_account_code, 20) || '2100',
        effective_from: cleanIsoDate(body.effective_from, todayIsoDate()),
        effective_to: cleanText(body.effective_to, 16),
        verification_status: body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
        active: body.active === 0 || body.active === false ? 0 : 1,
        notes: cleanText(body.notes, 240),
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, tax_rule: record };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO food_tax_rules (
            id, business_id, branch_id, tax_code, label, rate_bps, tax_inclusive, output_account_code,
            effective_from, effective_to, verification_status, active, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            tax_code = excluded.tax_code,
            label = excluded.label,
            rate_bps = excluded.rate_bps,
            tax_inclusive = excluded.tax_inclusive,
            output_account_code = excluded.output_account_code,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          record.id,
          record.business_id,
          record.branch_id,
          record.tax_code,
          record.label,
          record.rate_bps,
          record.tax_inclusive,
          record.output_account_code,
          record.effective_from,
          record.effective_to ?? null,
          record.verification_status,
          record.active,
          record.notes ?? null,
          record.created_by ?? null,
          record.created_at,
          record.updated_at
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_tax_rules', id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 4. Recipes (reusing BOM engine & syncing bill_of_materials + bom_components)
    router.post('/api/v2/food/recipes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      await assertFoodBranchOwnership(env.DB, businessId, 'food_recipes', cleanText(body.id, 64), branchId);
      await assertFoodBranchOwnership(env.DB, businessId, 'bill_of_materials', cleanText(body.bom_id, 64), branchId);
      const idempotencyKey = `${branchId}:food:recipes:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const dishName = cleanText(body.dish_name, 140);
      const dishSkuId = cleanText(body.dish_sku_id, 64) || nextId('dishsku');
      const rawIngs = Array.isArray(body.ingredients) ? body.ingredients : [];
      if (!dishName || rawIngs.length === 0) {
        throw new GuardError(400, 'INVALID_RECIPE', 'dish_name and at least one ingredient are required.');
      }

      const ingredients: FoodRecipeIngredientInput[] = rawIngs.map((item, idx) => {
        const obj = item as Record<string, unknown>;
        const matSkuId = cleanText(obj.material_sku_id, 64);
        const qtyMilli = cleanInt(obj.qty_per_batch_milli, 0);
        if (!matSkuId || qtyMilli <= 0) {
          throw new GuardError(
            400,
            'INVALID_INGREDIENT',
            `Ingredient ${idx + 1} requires material_sku_id and qty_per_batch_milli > 0.`
          );
        }
        return {
          material_sku_id: matSkuId,
          material_sku_code: cleanText(obj.material_sku_code, 64) || matSkuId,
          material_sku_name: cleanText(obj.material_sku_name, 140) || matSkuId,
          unit: cleanText(obj.unit, 24) || 'kg',
          qty_per_batch_milli: qtyMilli,
          waste_scrap_bps: Math.max(0, Math.min(5000, cleanInt(obj.waste_scrap_bps, 0))),
          std_unit_cost_minor: Math.max(0, cleanInt(obj.std_unit_cost_minor, 0)),
          is_optional: Boolean(obj.is_optional),
          notes: cleanText(obj.notes, 140),
        };
      });

      await Promise.all(ingredients.map((ingredient) =>
        assertFoodSkuBranchOwnership(env.DB, businessId, branchId, ingredient.material_sku_id)
      ));

      const yieldQty = Math.max(0.01, Number(body.yield_qty || 1));
      const menuPriceMinor = Math.max(0, cleanInt(body.menu_price_minor, 0));
      const stdLabourMinor = Math.max(0, cleanInt(body.std_labour_minor, 0));
      const stdOverheadMinor = Math.max(0, cleanInt(body.std_overhead_minor, 0));

      try {
        const costSummary = computeRecipeCostSummary({
          ingredients,
          yield_qty: yieldQty,
          menu_price_minor: menuPriceMinor,
          std_labour_minor: stdLabourMinor,
          std_overhead_minor: stdOverheadMinor,
        });

        const nowIso = new Date().toISOString();
        const actor = effectiveActorUid(ctx);
        const recipeId = cleanText(body.id, 64) || nextId('frcp');
        const bomId = cleanText(body.bom_id, 64) || nextId('fbom');
        const dishCode = cleanText(body.dish_code, 40) || genFoodNo('DISH');
        const yieldUnit = cleanText(body.yield_unit, 24) || 'portion';
        const verStatus =
          body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
        const effectiveFrom = cleanIsoDate(body.effective_from, todayIsoDate());

        const recipe: FoodRecipeRecord = {
          id: recipeId,
          business_id: businessId,
          branch_id: branchId,
          bom_id: bomId,
          dish_sku_id: dishSkuId,
          dish_code: dishCode,
          dish_name: dishName,
          category: cleanText(body.category, 64) || 'Main Course',
          station: (cleanText(body.station, 40) || 'HOT_KITCHEN').toUpperCase(),
          yield_qty: yieldQty,
          yield_unit: yieldUnit,
          prep_time_mins: Math.max(0, cleanInt(body.prep_time_mins, 15)),
          menu_price_minor: menuPriceMinor,
          tax_code: (cleanText(body.tax_code, 32) || 'FOOD_STD').toUpperCase(),
          std_ingredient_cost_minor: costSummary.std_ingredient_cost_minor,
          std_labour_minor: costSummary.std_labour_minor,
          std_overhead_minor: costSummary.std_overhead_minor,
          std_total_cost_minor: costSummary.std_total_cost_minor,
          unit_cost_minor: costSummary.unit_cost_minor,
          food_cost_bps: costSummary.food_cost_bps,
          margin_minor: costSummary.margin_minor,
          is_available: body.is_available === 0 || body.is_available === false ? 0 : 1,
          active: 1,
          verification_status: verStatus,
          notes: cleanText(body.notes, 240),
          created_by: actor,
          idempotency_key: idempotencyKey,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const stmts: D1Statement[] = [
          // Mirror into bill_of_materials so BOM engine & recipe share schema
          env.DB.prepare(
            `INSERT INTO bill_of_materials (
              id, business_id, branch_id, bom_code, name, finished_sku_id,
              finished_sku_code, finished_sku_name, revision, output_qty, output_unit,
              std_batch_cost_minor, std_labour_cost_minor, std_overhead_cost_minor,
              effective_from, verification_status, status, notes, created_by,
              idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              output_qty = excluded.output_qty,
              output_unit = excluded.output_unit,
              std_batch_cost_minor = excluded.std_batch_cost_minor,
              std_labour_cost_minor = excluded.std_labour_cost_minor,
              std_overhead_cost_minor = excluded.std_overhead_cost_minor,
              updated_at = excluded.updated_at`
          ).bind(
            bomId,
            businessId,
            branchId,
            `RCP-${dishCode}`,
            dishName,
            dishSkuId,
            dishCode,
            dishName,
            yieldQty,
            yieldUnit,
            costSummary.std_ingredient_cost_minor,
            costSummary.std_labour_minor,
            costSummary.std_overhead_minor,
            effectiveFrom,
            verStatus,
            recipe.notes ?? null,
            actor,
            `bom_${idempotencyKey}`,
            nowIso,
            nowIso
          ),
          env.DB.prepare('DELETE FROM bom_components WHERE business_id = ? AND bom_id = ?').bind(
            businessId,
            bomId
          ),
          env.DB.prepare(
            `INSERT INTO food_recipes (
              id, business_id, branch_id, bom_id, dish_sku_id, dish_code, dish_name,
              category, station, yield_qty, yield_unit, prep_time_mins, menu_price_minor, tax_code,
              std_ingredient_cost_minor, std_labour_minor, std_overhead_minor, std_total_cost_minor,
              unit_cost_minor, food_cost_bps, margin_minor, is_available, active,
              verification_status, notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              dish_name = excluded.dish_name,
              category = excluded.category,
              station = excluded.station,
              yield_qty = excluded.yield_qty,
              yield_unit = excluded.yield_unit,
              prep_time_mins = excluded.prep_time_mins,
              menu_price_minor = excluded.menu_price_minor,
              tax_code = excluded.tax_code,
              std_ingredient_cost_minor = excluded.std_ingredient_cost_minor,
              std_labour_minor = excluded.std_labour_minor,
              std_overhead_minor = excluded.std_overhead_minor,
              std_total_cost_minor = excluded.std_total_cost_minor,
              unit_cost_minor = excluded.unit_cost_minor,
              food_cost_bps = excluded.food_cost_bps,
              margin_minor = excluded.margin_minor,
              is_available = excluded.is_available,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          ).bind(
            recipe.id,
            recipe.business_id,
            recipe.branch_id,
            recipe.bom_id,
            recipe.dish_sku_id,
            recipe.dish_code,
            recipe.dish_name,
            recipe.category,
            recipe.station,
            recipe.yield_qty,
            recipe.yield_unit,
            recipe.prep_time_mins,
            recipe.menu_price_minor,
            recipe.tax_code,
            recipe.std_ingredient_cost_minor,
            recipe.std_labour_minor,
            recipe.std_overhead_minor,
            recipe.std_total_cost_minor,
            recipe.unit_cost_minor,
            recipe.food_cost_bps,
            recipe.margin_minor,
            recipe.is_available,
            recipe.verification_status,
            recipe.notes ?? null,
            recipe.created_by ?? null,
            recipe.idempotency_key,
            recipe.created_at,
            recipe.updated_at
          ),
          env.DB.prepare(
            'DELETE FROM food_recipe_ingredients WHERE business_id = ? AND recipe_id = ?'
          ).bind(businessId, recipeId),
        ];

        const ingRecords: FoodRecipeIngredientRecord[] = [];
        ingredients.forEach((ing, idx) => {
          const rec: FoodRecipeIngredientRecord = {
            id: nextId('fring'),
            business_id: businessId,
            recipe_id: recipeId,
            line_no: idx + 1,
            material_sku_id: ing.material_sku_id,
            material_sku_code: ing.material_sku_code,
            material_sku_name: ing.material_sku_name,
            unit: ing.unit || 'kg',
            qty_per_batch_milli: ing.qty_per_batch_milli,
            waste_scrap_bps: ing.waste_scrap_bps || 0,
            std_unit_cost_minor: ing.std_unit_cost_minor,
            is_optional: ing.is_optional ? 1 : 0,
            notes: ing.notes ?? null,
            created_at: nowIso,
          };
          ingRecords.push(rec);

          stmts.push(
            env.DB.prepare(
              `INSERT INTO bom_components (
                id, bom_id, business_id, line_no, material_sku_id, material_sku_code,
                material_sku_name, unit, qty_per_batch_milli, scrap_bps, std_unit_cost_minor,
                is_optional, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('bomc'),
              bomId,
              businessId,
              rec.line_no,
              rec.material_sku_id,
              rec.material_sku_code,
              rec.material_sku_name,
              rec.unit,
              rec.qty_per_batch_milli,
              rec.waste_scrap_bps,
              rec.std_unit_cost_minor,
              rec.is_optional,
              rec.notes ?? null,
              nowIso
            ),
            env.DB.prepare(
              `INSERT INTO food_recipe_ingredients (
                id, business_id, recipe_id, line_no, material_sku_id, material_sku_code,
                material_sku_name, unit, qty_per_batch_milli, waste_scrap_bps,
                std_unit_cost_minor, is_optional, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              rec.id,
              rec.business_id,
              rec.recipe_id,
              rec.line_no,
              rec.material_sku_id,
              rec.material_sku_code,
              rec.material_sku_name,
              rec.unit,
              rec.qty_per_batch_milli,
              rec.waste_scrap_bps,
              rec.std_unit_cost_minor,
              rec.is_optional,
              rec.notes ?? null,
              rec.created_at
            )
          );
        });

        recipe.ingredients = ingRecords;
        const result = { ok: true, recipe };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_recipes', recipeId, result, nowIso)
        );

        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 5. Modifiers
    router.post('/api/v2/food/modifiers', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      await assertFoodBranchOwnership(env.DB, businessId, 'food_modifiers', cleanText(body.id, 64), branchId);
      const idempotencyKey = `${branchId}:food:modifiers:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const recipeId = cleanText(body.recipe_id, 64);
      if (recipeId) {
        const recipe = await env.DB.prepare('SELECT id FROM food_recipes WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, recipeId).first<{ id: string }>();
        if (!recipe) throw new GuardError(404, 'RECIPE_NOT_FOUND', 'Recipe not found in this branch.');
      }
      await assertFoodSkuBranchOwnership(env.DB, businessId, branchId, cleanText(body.material_sku_id, 64));
      const modName = cleanText(body.modifier_name, 100);
      if (!modName) throw new GuardError(400, 'INVALID_MODIFIER', 'modifier_name is required.');

      const nowIso = new Date().toISOString();
      const id = cleanText(body.id, 64) || nextId('fmod');
      const record: FoodModifierRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        recipe_id: cleanText(body.recipe_id, 64),
        group_name: cleanText(body.group_name, 64) || 'Add-ons',
        modifier_name: modName,
        price_delta_minor: cleanInt(body.price_delta_minor, 0),
        material_sku_id: cleanText(body.material_sku_id, 64),
        material_sku_code: cleanText(body.material_sku_code, 64),
        material_sku_name: cleanText(body.material_sku_name, 120),
        qty_milli: Math.max(0, cleanInt(body.qty_milli, 0)),
        unit: cleanText(body.unit, 24) || 'unit',
        std_unit_cost_minor: Math.max(0, cleanInt(body.std_unit_cost_minor, 0)),
        active: 1,
        idempotency_key: idempotencyKey,
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, modifier: record };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO food_modifiers (
            id, business_id, branch_id, recipe_id, group_name, modifier_name,
            price_delta_minor, material_sku_id, material_sku_code, material_sku_name,
            qty_milli, unit, std_unit_cost_minor, active, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            group_name = excluded.group_name,
            modifier_name = excluded.modifier_name,
            price_delta_minor = excluded.price_delta_minor,
            material_sku_id = excluded.material_sku_id,
            qty_milli = excluded.qty_milli,
            std_unit_cost_minor = excluded.std_unit_cost_minor,
            updated_at = excluded.updated_at`
        ).bind(
          record.id,
          record.business_id,
          record.branch_id,
          record.recipe_id ?? null,
          record.group_name,
          record.modifier_name,
          record.price_delta_minor,
          record.material_sku_id ?? null,
          record.material_sku_code ?? null,
          record.material_sku_name ?? null,
          record.qty_milli,
          record.unit,
          record.std_unit_cost_minor,
          record.idempotency_key,
          record.created_by ?? null,
          record.created_at,
          record.updated_at
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_modifiers', id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 6. Combos
    router.post('/api/v2/food/combos', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      await assertFoodBranchOwnership(env.DB, businessId, 'food_combos', cleanText(body.id, 64), branchId);
      const idempotencyKey = `${branchId}:food:combos:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const name = cleanText(body.name, 140);
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (!name || rawItems.length === 0) {
        throw new GuardError(400, 'INVALID_COMBO', 'name and at least one recipe item are required.');
      }

      const recipesRes = await env.DB.prepare(
        'SELECT * FROM food_recipes WHERE business_id = ? AND branch_id = ? AND active = 1 LIMIT 150'
      )
        .bind(businessId, branchId)
        .all<FoodRecipeRecord>();
      const recipeMap = new Map((recipesRes.results || []).map((r) => [r.id, r]));

      const nowIso = new Date().toISOString();
      const comboId = cleanText(body.id, 64) || nextId('fcmb');
      const comboPriceMinor = Math.max(0, cleanInt(body.combo_price_minor, 0));
      let stdCostMinor = 0;
      const itemRecords: FoodComboItemRecord[] = [];

      for (const raw of rawItems) {
        const obj = raw as Record<string, unknown>;
        const rId = cleanText(obj.recipe_id, 64);
        const recipe = rId ? recipeMap.get(rId) : undefined;
        if (!recipe) {
          throw new GuardError(404, 'RECIPE_NOT_FOUND', `Recipe '${rId || ''}' not found.`);
        }
        const qty = Math.max(1, cleanInt(obj.qty, 1));
        stdCostMinor += recipe.unit_cost_minor * qty;
        itemRecords.push({
          id: nextId('fcmbi'),
          business_id: businessId,
          combo_id: comboId,
          recipe_id: recipe.id,
          dish_name: recipe.dish_name,
          qty,
          created_at: nowIso,
        });
      }

      const foodCostBps =
        comboPriceMinor > 0 ? Math.round((stdCostMinor * 10_000) / comboPriceMinor) : 0;
      const combo: FoodComboRecord = {
        id: comboId,
        business_id: businessId,
        branch_id: branchId,
        combo_code: cleanText(body.combo_code, 40) || genFoodNo('CMB'),
        name,
        combo_sku_id: cleanText(body.combo_sku_id, 64) || nextId('cmbsku'),
        combo_price_minor: comboPriceMinor,
        tax_code: (cleanText(body.tax_code, 32) || 'FOOD_STD').toUpperCase(),
        std_cost_minor: stdCostMinor,
        food_cost_bps: foodCostBps,
        active: 1,
        idempotency_key: idempotencyKey,
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
        items: itemRecords,
      };
      const result = { ok: true, combo };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO food_combos (
            id, business_id, branch_id, combo_code, name, combo_sku_id, combo_price_minor,
            tax_code, std_cost_minor, food_cost_bps, active, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            name = excluded.name,
            combo_price_minor = excluded.combo_price_minor,
            std_cost_minor = excluded.std_cost_minor,
            food_cost_bps = excluded.food_cost_bps,
            updated_at = excluded.updated_at`
        ).bind(
          combo.id,
          combo.business_id,
          combo.branch_id,
          combo.combo_code,
          combo.name,
          combo.combo_sku_id,
          combo.combo_price_minor,
          combo.tax_code,
          combo.std_cost_minor,
          combo.food_cost_bps,
          combo.idempotency_key,
          combo.created_by ?? null,
          combo.created_at,
          combo.updated_at
        ),
        env.DB.prepare('DELETE FROM food_combo_items WHERE business_id = ? AND combo_id = ?').bind(
          businessId,
          comboId
        ),
      ];
      for (const it of itemRecords) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO food_combo_items (id, business_id, combo_id, recipe_id, dish_name, qty, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).bind(it.id, it.business_id, it.combo_id, it.recipe_id, it.dish_name, it.qty, it.created_at)
        );
      }
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_combos', comboId, result, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 7. Floor Tables
    router.post('/api/v2/food/tables', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      await assertFoodBranchOwnership(env.DB, businessId, 'food_tables', cleanText(body.id, 64), branchId);
      const idempotencyKey = `${branchId}:food:tables:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const tableCode = (cleanText(body.table_code, 24) || '').toUpperCase();
      if (!tableCode) throw new GuardError(400, 'INVALID_TABLE', 'table_code is required.');
      const statusRaw = String(body.status || 'AVAILABLE').toUpperCase() as FoodTableStatus;
      const status = VALID_TABLE_STATUSES.has(statusRaw) ? statusRaw : 'AVAILABLE';

      const nowIso = new Date().toISOString();
      const id = cleanText(body.id, 64) || nextId('ftbl');
      const table: FoodTableRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        table_code: tableCode,
        zone: cleanText(body.zone, 48) || 'Main Dining',
        seats: Math.max(1, cleanInt(body.seats, 4)),
        status,
        current_order_id: cleanText(body.current_order_id, 64),
        active: 1,
        idempotency_key: idempotencyKey,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, table };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO food_tables (
            id, business_id, branch_id, table_code, zone, seats, status, current_order_id,
            active, idempotency_key, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, table_code) DO UPDATE SET
            zone = excluded.zone,
            seats = excluded.seats,
            status = excluded.status,
            updated_at = excluded.updated_at`
        ).bind(
          table.id,
          table.business_id,
          table.branch_id,
          table.table_code,
          table.zone,
          table.seats,
          table.status,
          table.current_order_id ?? null,
          table.idempotency_key,
          table.created_at,
          table.updated_at
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_tables', id, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 8. Reservations
    router.post('/api/v2/food/reservations', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:food:reservations:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const guestName = cleanText(body.guest_name, 100);
      if (!guestName) throw new GuardError(400, 'INVALID_RESERVATION', 'guest_name is required.');

      const nowIso = new Date().toISOString();
      const id = nextId('fres');
      const tableId = cleanText(body.table_id, 64);
      let tableCode = cleanText(body.table_code, 24);
      if (tableId) {
        const tbl = await env.DB.prepare(
          'SELECT table_code FROM food_tables WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, branchId, tableId)
          .first<{ table_code: string }>()
          .catch(() => null);
        if (!tbl) throw new GuardError(404, 'TABLE_NOT_FOUND', 'Table not found in this branch.');
        tableCode = tbl.table_code;
      }

      const reservation: FoodReservationRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        table_id: tableId,
        table_code: tableCode,
        guest_name: guestName,
        guest_phone: cleanText(body.guest_phone, 32),
        party_size: Math.max(1, cleanInt(body.party_size, 2)),
        reservation_date: cleanIsoDate(body.reservation_date, todayIsoDate()),
        slot_time: cleanText(body.slot_time, 16) || '19:00',
        duration_mins: Math.max(15, cleanInt(body.duration_mins, 90)),
        status: 'BOOKED',
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, reservation };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO food_reservations (
            id, business_id, branch_id, table_id, table_code, guest_name, guest_phone,
            party_size, reservation_date, slot_time, duration_mins, status, notes,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          reservation.id,
          reservation.business_id,
          reservation.branch_id,
          reservation.table_id ?? null,
          reservation.table_code ?? null,
          reservation.guest_name,
          reservation.guest_phone ?? null,
          reservation.party_size,
          reservation.reservation_date,
          reservation.slot_time,
          reservation.duration_mins,
          reservation.status,
          reservation.notes ?? null,
          reservation.idempotency_key,
          reservation.created_by ?? null,
          reservation.created_at,
          reservation.updated_at
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_reservations', id, result, nowIso),
      ];
      if (tableId) {
        stmts.push(
          env.DB.prepare(
            `UPDATE food_tables SET status = 'RESERVED', updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ? AND status = 'AVAILABLE'`
          ).bind(nowIso, businessId, branchId, tableId)
        );
      }

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/food/reservations/status', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:food:reservation-status:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const resId = cleanText(body.reservation_id, 64);
      const status = String(body.status || '').toUpperCase() as FoodReservationStatus;
      if (!resId || !VALID_RES_STATUSES.has(status)) {
        throw new GuardError(400, 'INVALID_STATUS', 'reservation_id and valid status are required.');
      }

      const existing = await env.DB.prepare(
        'SELECT * FROM food_reservations WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, resId)
        .first<FoodReservationRecord>();
      if (!existing) throw new GuardError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found.');

      const nowIso = new Date().toISOString();
      const result = { ok: true, reservation_id: resId, status };
      const stmts: D1Statement[] = [
        env.DB.prepare(
          'UPDATE food_reservations SET status = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?'
        ).bind(status, nowIso, businessId, branchId, resId),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_reservations', resId, result, nowIso),
      ];

      if (existing.table_id) {
        const nextTableStatus: FoodTableStatus | null =
          status === 'SEATED'
            ? 'OCCUPIED'
            : status === 'CANCELLED' || status === 'NO_SHOW' || status === 'COMPLETED'
              ? 'AVAILABLE'
              : null;
        if (nextTableStatus) {
          stmts.push(
            env.DB.prepare(
              'UPDATE food_tables SET status = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?'
            ).bind(nextTableStatus, nowIso, businessId, branchId, existing.table_id)
          );
        }
      }

      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 9. Create Order / Open Tab (Dine-in, Takeaway, Delivery) + KDS ticket + optional immediate settlement
    router.post('/api/v2/food/orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:food:orders:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const channelRaw = String(body.channel || 'DINE_IN').toUpperCase() as FoodOrderChannel;
      const channel: FoodOrderChannel = VALID_CHANNELS.has(channelRaw) ? channelRaw : 'DINE_IN';
      const orderDate = cleanIsoDate(body.order_date, todayIsoDate());
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      await ensureFoodCoaAccounts(env.DB, businessId);
      if (resolveConsolidatedOrBranchScope(ctx, undefined) === '__consolidated__') {
        await ensureFoodDefaultsSeeded(env.DB, businessId, actor);
      }

      const pricingCtx = await loadFoodPricingContext(
        env.DB,
        businessId,
        branchId,
        orderDate,
        cleanText(body.tax_code, 32)
      );
      const taxRateBps = pricingCtx.taxRule ? pricingCtx.taxRule.rate_bps : 0;
      const taxInclusive = pricingCtx.taxRule ? Boolean(pricingCtx.taxRule.tax_inclusive) : true;
      const taxOutputAccountCode = pricingCtx.taxRule?.output_account_code || '2100';

      const orderId = nextId('ford');
      const orderNo = genFoodNo(channel === 'DINE_IN' ? 'TAB' : channel === 'TAKEAWAY' ? 'TKW' : 'DLV');

      try {
        const built = await buildOrderLinesFromInput(
          env.DB,
          businessId,
          branchId,
          orderId,
          Array.isArray(body.lines) ? body.lines : [],
          taxRateBps,
          taxInclusive,
          nowIso
        );

        const discountMinor = Math.max(0, cleanInt(body.discount_minor, 0));
        const serviceChargeBps =
          channel === 'DINE_IN'
            ? body.service_charge_bps !== undefined
              ? Math.max(0, cleanInt(body.service_charge_bps, 0))
              : pricingCtx.serviceChargeBps
            : 0;
        const packagingFeeMinor =
          channel === 'TAKEAWAY' || channel === 'DELIVERY'
            ? body.packaging_fee_minor !== undefined
              ? Math.max(0, cleanInt(body.packaging_fee_minor, 0))
              : pricingCtx.packagingFeeMinor
            : 0;
        const deliveryFeeMinor =
          channel === 'DELIVERY'
            ? body.delivery_fee_minor !== undefined
              ? Math.max(0, cleanInt(body.delivery_fee_minor, 0))
              : pricingCtx.deliveryFeeDefaultMinor
            : 0;

        const totals = computeFoodOrderTotals({
          lines: built.pricingInputs,
          discount_minor: discountMinor,
          service_charge_bps: serviceChargeBps,
          delivery_fee_minor: deliveryFeeMinor,
          packaging_fee_minor: packagingFeeMinor,
          tax_rate_bps: taxRateBps,
          tax_inclusive: taxInclusive,
        });

        const reservationId = cleanText(body.reservation_id, 64);
        if (reservationId) {
          const reservation = await env.DB.prepare(
            'SELECT id FROM food_reservations WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
          ).bind(businessId, branchId, reservationId).first<{ id: string }>();
          if (!reservation) throw new GuardError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found in this branch.');
        }

        const tableId = cleanText(body.table_id, 64);
        let tableCode = cleanText(body.table_code, 24);
        if (tableId) {
          const tbl = await env.DB.prepare(
            'SELECT table_code FROM food_tables WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, branchId, tableId)
            .first<{ table_code: string }>()
            .catch(() => null);
          if (!tbl) throw new GuardError(404, 'TABLE_NOT_FOUND', 'Table not found in this branch.');
          tableCode = tbl.table_code;
        }

        const settleNow = Boolean(body.settle_now);
        const payMethodRaw = String(body.payment_method || 'mpesa').toLowerCase() as FoodPaymentMethod;
        const payMethod: FoodPaymentMethod = VALID_PAY_METHODS.has(payMethodRaw) ? payMethodRaw : 'mpesa';

        const order: FoodOrderRecord = {
          id: orderId,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          order_no: orderNo,
          channel,
          table_id: tableId,
          table_code: tableCode,
          reservation_id: reservationId,
          guest_name: cleanText(body.guest_name, 100),
          guest_phone: cleanText(body.guest_phone, 32),
          delivery_address: cleanText(body.delivery_address, 200),
          rider_name: cleanText(body.rider_name, 80),
          order_date: orderDate,
          tab_status: settleNow ? 'SETTLED' : 'OPEN',
          kds_status: 'NEW',
          subtotal_minor: totals.subtotal_minor,
          modifier_total_minor: totals.modifier_total_minor,
          discount_minor: totals.discount_minor,
          service_charge_minor: totals.service_charge_minor,
          delivery_fee_minor: totals.delivery_fee_minor,
          packaging_fee_minor: totals.packaging_fee_minor,
          tax_minor: totals.tax_minor,
          total_minor: totals.total_minor,
          paid_minor: settleNow ? totals.total_minor : 0,
          balance_minor: settleNow ? 0 : totals.total_minor,
          cogs_minor: built.totalStdCostMinor,
          sale_journal_id: null,
          cogs_journal_id: null,
          deduction_status: settleNow ? 'DEDUCTED' : 'PENDING',
          tax_code: pricingCtx.taxCode,
          tax_rate_bps: taxRateBps,
          notes: cleanText(body.notes, 200),
          created_by: actor,
          idempotency_key: idempotencyKey,
          created_at: nowIso,
          updated_at: nowIso,
          lines: built.lines,
        };

        const stmts: D1Statement[] = [];

        if (settleNow && totals.total_minor > 0) {
          const salePlan = buildFoodSaleJournalInput({
            businessId,
            legalEntityId,
            branchId,
            entryDate: orderDate,
            orderId,
            orderNo,
            channel,
            payments: [{ method: payMethod, amount_minor: totals.total_minor, ref: cleanText(body.payment_ref, 64) }],
            totalMinor: totals.total_minor,
            taxMinor: totals.tax_minor,
            taxOutputAccountCode,
            createdBy: actor,
          });
          const saleJournal = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            salePlan.journal_input,
            `${idempotencyKey}:sale`
          );
          order.sale_journal_id = saleJournal.journal_id;
          stmts.push(...saleJournal.statements);

          const ded = await executeAutomaticIngredientDeduction(env.DB, {
            businessId,
            branchId,
            warehouseId,
            legalEntityId,
            order,
            lines: built.lines,
            actorUid: actor,
            idempotencyKey,
            nowIso,
          });
          if (ded.totalCogsMinor > 0) order.cogs_minor = ded.totalCogsMinor;
          order.cogs_journal_id = ded.cogsJournalId;
          stmts.push(...ded.statements);
        }

        stmts.push(
          env.DB.prepare(
            `INSERT INTO food_orders (
              id, business_id, branch_id, warehouse_id, order_no, channel, table_id, table_code,
              reservation_id, guest_name, guest_phone, delivery_address, rider_name, order_date,
              tab_status, kds_status, subtotal_minor, modifier_total_minor, discount_minor,
              service_charge_minor, delivery_fee_minor, packaging_fee_minor, tax_minor, total_minor,
              paid_minor, balance_minor, cogs_minor, sale_journal_id, cogs_journal_id,
              deduction_status, tax_code, tax_rate_bps, notes, created_by, idempotency_key,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            order.id,
            order.business_id,
            order.branch_id,
            order.warehouse_id,
            order.order_no,
            order.channel,
            order.table_id ?? null,
            order.table_code ?? null,
            order.reservation_id ?? null,
            order.guest_name ?? null,
            order.guest_phone ?? null,
            order.delivery_address ?? null,
            order.rider_name ?? null,
            order.order_date,
            order.tab_status,
            order.kds_status,
            order.subtotal_minor,
            order.modifier_total_minor,
            order.discount_minor,
            order.service_charge_minor,
            order.delivery_fee_minor,
            order.packaging_fee_minor,
            order.tax_minor,
            order.total_minor,
            order.paid_minor,
            order.balance_minor,
            order.cogs_minor,
            order.sale_journal_id ?? null,
            order.cogs_journal_id ?? null,
            order.deduction_status,
            order.tax_code,
            order.tax_rate_bps,
            order.notes ?? null,
            order.created_by ?? null,
            order.idempotency_key,
            order.created_at,
            order.updated_at
          )
        );

        for (const ln of built.lines) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO food_order_lines (
                id, business_id, branch_id, order_id, item_type, recipe_id, combo_id,
                sku_id, item_name, station, qty, unit_price_minor, modifier_total_minor,
                line_subtotal_minor, tax_minor, line_total_minor, std_cost_minor,
                modifiers_json, kds_status, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              ln.id,
              ln.business_id,
              ln.branch_id,
              ln.order_id,
              ln.item_type,
              ln.recipe_id ?? null,
              ln.combo_id ?? null,
              ln.sku_id,
              ln.item_name,
              ln.station,
              ln.qty,
              ln.unit_price_minor,
              ln.modifier_total_minor,
              ln.line_subtotal_minor,
              ln.tax_minor,
              ln.line_total_minor,
              ln.std_cost_minor,
              ln.modifiers_json ?? null,
              ln.kds_status,
              ln.notes ?? null,
              ln.created_at
            )
          );
          if (ln.recipe_id) {
            stmts.push(
              env.DB.prepare(
                `UPDATE food_daily_menu_items
                 SET sold_portions = sold_portions + ?, updated_at = ?
                 WHERE business_id = ? AND branch_id = ? AND recipe_id = ?
                   AND daily_menu_id IN (
                     SELECT id FROM food_daily_menus WHERE business_id = ? AND branch_id = ? AND menu_date = ?
                   )`
              ).bind(ln.qty, nowIso, businessId, branchId, ln.recipe_id, businessId, branchId, orderDate)
            );
          }
        }

        // Create KDS Ticket(s) grouped by kitchen station
        const stationGroups = new Map<string, FoodOrderLineRecord[]>();
        for (const ln of built.lines) {
          const arr = stationGroups.get(ln.station) || [];
          arr.push(ln);
          stationGroups.set(ln.station, arr);
        }
        for (const [station, stLines] of stationGroups.entries()) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO food_kitchen_tickets (
                id, business_id, branch_id, order_id, order_no, channel, table_code,
                station, items_json, status, priority, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'NEW', ?, ?, ?)`
            ).bind(
              nextId('fkds'),
              businessId,
              branchId,
              orderId,
              orderNo,
              channel,
              tableCode ?? null,
              station,
              JSON.stringify(
                stLines.map((l) => ({
                  line_id: l.id,
                  item_name: l.item_name,
                  qty: l.qty,
                  modifiers: l.modifiers_json ? JSON.parse(l.modifiers_json) : [],
                  notes: l.notes,
                }))
              ),
              body.priority === 'RUSH' ? 'RUSH' : 'NORMAL',
              nowIso,
              nowIso
            )
          );
        }

        if (tableId) {
          stmts.push(
            env.DB.prepare(
              `UPDATE food_tables
               SET status = ?, current_order_id = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(
              settleNow ? 'AVAILABLE' : 'BILL_OPEN',
              settleNow ? null : orderId,
              nowIso,
              businessId,
               branchId,
               tableId
            )
          );
        }

        const result = { ok: true, order };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_orders', orderId, result, nowIso)
        );

        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 10. Split Bill on Open Tab
    router.post('/api/v2/food/orders/split', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:food:order-split:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const orderId = cleanText(body.order_id, 64);
      if (!orderId) throw new GuardError(400, 'INVALID_ORDER', 'order_id is required.');

      const order = await env.DB.prepare(
        'SELECT * FROM food_orders WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, orderId)
        .first<FoodOrderRecord>();
      if (!order) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (order.tab_status === 'SETTLED' || order.tab_status === 'VOIDED') {
        throw new GuardError(409, 'ORDER_CLOSED', 'Cannot split a settled or voided order.');
      }

      const remainingMinor = Math.max(0, order.balance_minor);
      const nowIso = new Date().toISOString();
      const splitCount = cleanInt(body.split_count, 0);
      const customSplits = Array.isArray(body.splits) ? body.splits : null;

      let splitsToCreate: Array<{
        split_label: string;
        payer_name: string | null;
        amount_minor: number;
        payment_method: FoodPaymentMethod;
      }> = [];

      try {
        if (customSplits && customSplits.length > 0) {
          let sum = 0;
          splitsToCreate = customSplits.map((raw, idx) => {
            const obj = raw as Record<string, unknown>;
            const amt = Math.max(1, cleanInt(obj.amount_minor, 0));
            sum += amt;
            const pmRaw = String(obj.payment_method || 'mpesa').toLowerCase() as FoodPaymentMethod;
            return {
              split_label: cleanText(obj.split_label, 48) || `Guest ${idx + 1}`,
              payer_name: cleanText(obj.payer_name, 80),
              amount_minor: amt,
              payment_method: VALID_PAY_METHODS.has(pmRaw) ? pmRaw : 'mpesa',
            };
          });
          if (sum !== remainingMinor) {
            throw new FoodDomainError(
              'SPLIT_MISMATCH',
              `Custom split amounts (${sum}) must equal remaining balance (${remainingMinor}).`
            );
          }
        } else {
          const shares = allocateEqualSplitBills({
            total_minor: remainingMinor,
            split_count: Math.max(2, splitCount || 2),
          });
          splitsToCreate = shares.map((amt, idx) => ({
            split_label: `Split ${idx + 1}`,
            payer_name: null,
            amount_minor: amt,
            payment_method: 'mpesa',
          }));
        }

        const splitRecords: FoodOrderSplitRecord[] = splitsToCreate.map((sp, idx) => ({
          id: nextId('fspl'),
          business_id: businessId,
          branch_id: branchId,
          order_id: orderId,
          split_label: sp.split_label,
          payer_name: sp.payer_name,
          amount_minor: sp.amount_minor,
          payment_method: sp.payment_method,
          payment_ref: null,
          status: 'UNPAID',
          paid_at: null,
          journal_id: null,
          idempotency_key: `${idempotencyKey}_s${idx}`,
          created_at: nowIso,
        }));

        const stmts: D1Statement[] = [
          env.DB.prepare(
            "DELETE FROM food_order_splits WHERE business_id = ? AND branch_id = ? AND order_id = ? AND status = 'UNPAID'"
          ).bind(businessId, branchId, orderId),
        ];
        for (const sp of splitRecords) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO food_order_splits (
                id, business_id, branch_id, order_id, split_label, payer_name,
                amount_minor, payment_method, status, idempotency_key, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'UNPAID', ?, ?)`
            ).bind(
              sp.id,
              sp.business_id,
              sp.branch_id,
              sp.order_id,
              sp.split_label,
              sp.payer_name ?? null,
              sp.amount_minor,
              sp.payment_method,
              sp.idempotency_key,
              sp.created_at
            )
          );
        }
        const result = { ok: true, order_id: orderId, splits: splitRecords };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_order_splits', orderId, result, nowIso)
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 11. Settle Order / Split Bill (posts balanced Sale & COGS journals + auto-deducts ingredients)
    router.post('/api/v2/food/orders/settle', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:food:order-settle:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const orderId = cleanText(body.order_id, 64);
      if (!orderId) throw new GuardError(400, 'INVALID_ORDER', 'order_id is required.');

      const order = await env.DB.prepare(
        'SELECT * FROM food_orders WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, orderId)
        .first<FoodOrderRecord>();
      if (!order) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Order not found.');
      if (order.tab_status === 'SETTLED' || order.tab_status === 'VOIDED') {
        throw new GuardError(409, 'ORDER_CLOSED', 'Order is already settled or voided.');
      }

      await ensureFoodCoaAccounts(env.DB, businessId);
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const splitId = cleanText(body.split_id, 64);
      const payMethodRaw = String(body.payment_method || 'mpesa').toLowerCase() as FoodPaymentMethod;
      const payMethod: FoodPaymentMethod = VALID_PAY_METHODS.has(payMethodRaw) ? payMethodRaw : 'mpesa';
      const payRef = cleanText(body.payment_ref, 64);

      const [linesRes, taxRuleRes] = await Promise.all([
        env.DB.prepare(
          'SELECT * FROM food_order_lines WHERE business_id = ? AND branch_id = ? AND order_id = ? LIMIT 100'
        )
          .bind(businessId, branchId, orderId)
          .all<FoodOrderLineRecord>(),
        env.DB.prepare(
          'SELECT * FROM food_tax_rules WHERE business_id = ? AND (branch_id = ? OR branch_id = \'*\') AND tax_code = ? ORDER BY effective_from DESC LIMIT 1'
        )
          .bind(businessId, branchId, order.tax_code)
          .first<FoodTaxRuleRecord>()
          .catch(() => null),
      ]);
      const lines = linesRes.results || [];
      const taxOutputAccount = taxRuleRes?.output_account_code || '2100';

      let payMinor = Math.max(0, cleanInt(body.amount_minor, order.balance_minor));
      const stmts: D1Statement[] = [];

      if (splitId) {
        const split = await env.DB.prepare(
          'SELECT * FROM food_order_splits WHERE business_id = ? AND branch_id = ? AND order_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, branchId, orderId, splitId)
          .first<FoodOrderSplitRecord>();
        if (!split) throw new GuardError(404, 'SPLIT_NOT_FOUND', 'Split bill not found.');
        if (split.status === 'PAID') throw new GuardError(409, 'SPLIT_ALREADY_PAID', 'Split bill already paid.');
        payMinor = split.amount_minor;
      }

      if (payMinor <= 0 || payMinor > order.balance_minor) {
        throw new GuardError(
          400,
          'INVALID_PAYMENT_AMOUNT',
          `Payment (${payMinor}) must be between 1 and balance (${order.balance_minor}).`
        );
      }

      const nextPaidMinor = order.paid_minor + payMinor;
      const nextBalanceMinor = Math.max(0, order.total_minor - nextPaidMinor);
      const fullySettled = nextBalanceMinor === 0;

      try {
        // Post payment/sale journal proportionally (tax proportional to payment)
        const taxPortion =
          order.total_minor > 0
            ? fullySettled
              ? Math.max(
                  0,
                  order.tax_minor - Math.round(((order.paid_minor) * order.tax_minor) / order.total_minor)
                )
              : Math.round((payMinor * order.tax_minor) / order.total_minor)
            : 0;

        const salePlan = buildFoodSaleJournalInput({
          businessId,
          legalEntityId,
          branchId,
          entryDate: order.order_date,
          orderId: order.id,
          orderNo: order.order_no,
          channel: order.channel,
          payments: [{ method: payMethod, amount_minor: payMinor, ref: payRef }],
          totalMinor: payMinor,
          taxMinor: taxPortion,
          taxOutputAccountCode: taxOutputAccount,
          createdBy: actor,
        });

        const saleJournal = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          salePlan.journal_input,
          `${idempotencyKey}:sale`
        );
        stmts.push(...saleJournal.statements);

        if (splitId) {
          stmts.push(
            env.DB.prepare(
              `UPDATE food_order_splits
               SET status = 'PAID', payment_method = ?, payment_ref = ?, paid_at = ?, journal_id = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(payMethod, payRef ?? null, nowIso, saleJournal.journal_id, businessId, branchId, splitId)
          );
        }

        let cogsMinor = order.cogs_minor;
        let cogsJournalId = order.cogs_journal_id ?? null;

        if (fullySettled && order.deduction_status === 'PENDING') {
          const ded = await executeAutomaticIngredientDeduction(env.DB, {
            businessId,
            branchId,
            warehouseId: order.warehouse_id,
            legalEntityId,
            order,
            lines,
            actorUid: actor,
            idempotencyKey,
            nowIso,
          });
          if (ded.totalCogsMinor > 0) cogsMinor = ded.totalCogsMinor;
          cogsJournalId = ded.cogsJournalId;
          stmts.push(...ded.statements);
        }

        stmts.push(
          env.DB.prepare(
            `UPDATE food_orders
             SET tab_status = ?, paid_minor = ?, balance_minor = ?, cogs_minor = ?,
                 sale_journal_id = COALESCE(sale_journal_id, ?),
                 cogs_journal_id = COALESCE(cogs_journal_id, ?),
                 deduction_status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(
            fullySettled ? 'SETTLED' : 'PARTIAL_PAID',
            nextPaidMinor,
            nextBalanceMinor,
            cogsMinor,
            saleJournal.journal_id,
            cogsJournalId,
            fullySettled ? 'DEDUCTED' : order.deduction_status,
            nowIso,
            businessId,
             branchId,
             orderId
          )
        );

        if (fullySettled && order.table_id) {
          stmts.push(
            env.DB.prepare(
              `UPDATE food_tables
               SET status = 'AVAILABLE', current_order_id = NULL, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(nowIso, businessId, branchId, order.table_id)
          );
        }

        const result = {
          ok: true,
          order_id: orderId,
          tab_status: fullySettled ? 'SETTLED' : 'PARTIAL_PAID',
          paid_minor: nextPaidMinor,
          balance_minor: nextBalanceMinor,
          cogs_minor: cogsMinor,
          sale_journal_id: saleJournal.journal_id,
          cogs_journal_id: cogsJournalId,
        };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_orders', orderId, result, nowIso)
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result);
      } catch (err) {
        rethrowDomainError(err);
      }
    });

    // 12. Kitchen Display Screen (KDS) Ticket Status Transition
    router.post('/api/v2/food/kds/status', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:food:kds-status:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ticketId = cleanText(body.ticket_id, 64);
      const status = String(body.status || '').toUpperCase() as FoodKdsStatus;
      if (!ticketId || !VALID_KDS_STATUSES.has(status)) {
        throw new GuardError(400, 'INVALID_KDS_STATUS', 'ticket_id and valid status are required.');
      }

      const ticket = await env.DB.prepare(
        'SELECT * FROM food_kitchen_tickets WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, ticketId)
        .first<FoodKitchenTicketRecord>();
      if (!ticket) throw new GuardError(404, 'TICKET_NOT_FOUND', 'Kitchen ticket not found.');

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const result = { ok: true, ticket_id: ticketId, status };

      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE food_kitchen_tickets
           SET status = ?,
               prep_started_at = CASE WHEN ? = 'IN_PREP' AND prep_started_at IS NULL THEN ? ELSE prep_started_at END,
               ready_at = CASE WHEN ? = 'READY' AND ready_at IS NULL THEN ? ELSE ready_at END,
               served_at = CASE WHEN ? = 'SERVED' AND served_at IS NULL THEN ? ELSE served_at END,
               updated_by = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(status, status, nowIso, status, nowIso, status, nowIso, actor, nowIso, businessId, branchId, ticketId),
        env.DB.prepare(
          'UPDATE food_orders SET kds_status = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?'
        ).bind(status, nowIso, businessId, branchId, ticket.order_id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_kitchen_tickets', ticketId, result, nowIso),
      ]);

      return jsonResponse(result);
    });

    // 13. Daily Menu Management
    router.post('/api/v2/food/daily-menus', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:food:daily-menus:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const menuDate = cleanIsoDate(body.menu_date, todayIsoDate());
      const dayPartRaw = String(body.day_part || 'ALL_DAY').toUpperCase() as FoodDayPart;
      const dayPart: FoodDayPart = VALID_DAY_PARTS.has(dayPartRaw) ? dayPartRaw : 'ALL_DAY';
      const title = cleanText(body.title, 120) || `${menuDate} ${dayPart} Menu`;
      const rawItems = Array.isArray(body.items) ? body.items : [];
      if (rawItems.length === 0) {
        throw new GuardError(400, 'INVALID_DAILY_MENU', 'At least one menu item is required.');
      }

      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);
      const menuId = cleanText(body.id, 64) || nextId('fdm');

      const menu: FoodDailyMenuRecord = {
        id: menuId,
        business_id: businessId,
        branch_id: branchId,
        menu_date: menuDate,
        day_part: dayPart,
        title,
        status: body.status === 'DRAFT' ? 'DRAFT' : 'PUBLISHED',
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: actor,
        created_at: nowIso,
        updated_at: nowIso,
      };

      // Validate all linked parents in bounded bulk reads instead of issuing one or two
      // D1 round-trips per menu line. Keep each IN list below D1's bind-parameter ceiling.
      const recipeIds = [...new Set(rawItems.map((raw) =>
        cleanText((raw as Record<string, unknown>).recipe_id, 64)
      ).filter((id): id is string => Boolean(id)))];
      const comboIds = [...new Set(rawItems.map((raw) =>
        cleanText((raw as Record<string, unknown>).combo_id, 64)
      ).filter((id): id is string => Boolean(id)))];

      const loadExistingIds = async (table: 'food_recipes' | 'food_combos', ids: string[]) => {
        const found = new Set<string>();
        for (let offset = 0; offset < ids.length; offset += 80) {
          const chunk = ids.slice(offset, offset + 80);
          const placeholders = chunk.map(() => '?').join(', ');
          const rows = await env.DB.prepare(
            `SELECT id FROM ${table}
             WHERE business_id = ? AND branch_id = ? AND id IN (${placeholders})`
          ).bind(businessId, branchId, ...chunk).all<{ id: string }>();
          for (const row of rows.results || []) found.add(row.id);
        }
        return found;
      };

      const [existingRecipeIds, existingComboIds] = await Promise.all([
        loadExistingIds('food_recipes', recipeIds),
        loadExistingIds('food_combos', comboIds),
      ]);

      // Preserve the previous first-invalid-item error ordering and exact branch checks.
      for (const raw of rawItems) {
        const item = raw as Record<string, unknown>;
        const recipeId = cleanText(item.recipe_id, 64);
        const comboId = cleanText(item.combo_id, 64);
        if (recipeId && !existingRecipeIds.has(recipeId)) {
          throw new GuardError(404, 'RECIPE_NOT_FOUND', 'Recipe not found in this branch.');
        }
        if (comboId && !existingComboIds.has(comboId)) {
          throw new GuardError(404, 'COMBO_NOT_FOUND', 'Combo not found in this branch.');
        }
      }

      const itemRecords: FoodDailyMenuItemRecord[] = rawItems.map((raw) => {
        const obj = raw as Record<string, unknown>;
        return {
          id: nextId('fdmi'),
          business_id: businessId,
          branch_id: branchId,
          daily_menu_id: menuId,
          recipe_id: cleanText(obj.recipe_id, 64),
          combo_id: cleanText(obj.combo_id, 64),
          item_name: cleanText(obj.item_name, 140) || 'Menu Dish',
          planned_portions: Math.max(0, cleanInt(obj.planned_portions, 20)),
          sold_portions: Math.max(0, cleanInt(obj.sold_portions, 0)),
          special_price_minor:
            obj.special_price_minor !== undefined && obj.special_price_minor !== null
              ? Math.max(0, cleanInt(obj.special_price_minor, 0))
              : null,
          is_86: obj.is_86 === 1 || obj.is_86 === true ? 1 : 0,
          notes: cleanText(obj.notes, 140),
          created_at: nowIso,
          updated_at: nowIso,
        };
      });
      menu.items = itemRecords;

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO food_daily_menus (
            id, business_id, branch_id, menu_date, day_part, title, status,
            notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, menu_date, day_part) DO UPDATE SET
            title = excluded.title,
            status = excluded.status,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          menu.id,
          menu.business_id,
          menu.branch_id,
          menu.menu_date,
          menu.day_part,
          menu.title,
          menu.status,
          menu.notes ?? null,
          menu.idempotency_key,
          menu.created_by ?? null,
          menu.created_at,
          menu.updated_at
        ),
        env.DB.prepare(
          `DELETE FROM food_daily_menu_items
           WHERE business_id = ? AND daily_menu_id IN (
             SELECT id FROM food_daily_menus WHERE business_id = ? AND branch_id = ? AND menu_date = ? AND day_part = ?
           )`
        ).bind(businessId, businessId, branchId, menuDate, dayPart),
      ];

      // Resolve actual menu ID if ON CONFLICT updated existing row
      const existingMenu = await env.DB.prepare(
        'SELECT id FROM food_daily_menus WHERE business_id = ? AND branch_id = ? AND menu_date = ? AND day_part = ? LIMIT 1'
      )
        .bind(businessId, branchId, menuDate, dayPart)
        .first<{ id: string }>()
        .catch(() => null);
      const effectiveMenuId = existingMenu?.id || menuId;
      menu.id = effectiveMenuId;

      for (const it of itemRecords) {
        it.daily_menu_id = effectiveMenuId;
        stmts.push(
          env.DB.prepare(
            `INSERT INTO food_daily_menu_items (
              id, business_id, branch_id, daily_menu_id, recipe_id, combo_id, item_name,
              planned_portions, sold_portions, special_price_minor, is_86, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            it.id,
            it.business_id,
            it.branch_id,
            effectiveMenuId,
            it.recipe_id ?? null,
            it.combo_id ?? null,
            it.item_name,
            it.planned_portions,
            it.sold_portions,
            it.special_price_minor ?? null,
            it.is_86,
            it.notes ?? null,
            it.created_at,
            it.updated_at
          )
        );
        if (it.recipe_id) {
          stmts.push(
            env.DB.prepare(
              'UPDATE food_recipes SET is_available = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?'
            ).bind(it.is_86 ? 0 : 1, nowIso, businessId, branchId, it.recipe_id)
          );
        }
      }

      const result = { ok: true, daily_menu: menu };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_daily_menus', effectiveMenuId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 14. Kitchen & Floor Staff Shifts
    router.post('/api/v2/food/shifts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'shifts.manage');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idempotencyKey = `${branchId}:food:shifts:${requireIdempotencyKey(request, body)}`;
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const nowIso = new Date().toISOString();
      const shiftId = cleanText(body.id, 64) || nextId('fshf');
      const action = cleanText(body.action, 24) || 'SCHEDULE';

      if (action === 'CLOCK_IN' || action === 'CLOCK_OUT') {
        const existing = await env.DB.prepare(
          'SELECT * FROM food_staff_shifts WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, branchId, shiftId)
          .first<FoodStaffShiftRecord>();
        if (!existing) throw new GuardError(404, 'SHIFT_NOT_FOUND', 'Staff shift not found.');

        const nextStatus = action === 'CLOCK_IN' ? 'ACTIVE' : 'COMPLETED';
        const tipsMinor =
          body.tips_minor !== undefined ? Math.max(0, cleanInt(body.tips_minor, existing.tips_minor)) : existing.tips_minor;
        const result = { ok: true, shift_id: shiftId, status: nextStatus, tips_minor: tipsMinor };

        await runBatches(env.DB, [
          env.DB.prepare(
            `UPDATE food_staff_shifts
             SET status = ?,
                 clock_in_at = CASE WHEN ? = 'CLOCK_IN' AND clock_in_at IS NULL THEN ? ELSE clock_in_at END,
                 clock_out_at = CASE WHEN ? = 'CLOCK_OUT' THEN ? ELSE clock_out_at END,
                 tips_minor = ?,
                 updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nextStatus, action, nowIso, action, nowIso, tipsMinor, nowIso, businessId, branchId, shiftId),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_staff_shifts', shiftId, result, nowIso),
        ]);
        return jsonResponse(result);
      }

      const staffName = cleanText(body.staff_name, 100);
      if (!staffName) throw new GuardError(400, 'INVALID_SHIFT', 'staff_name is required.');
      const roleRaw = String(body.role_station || 'WAITER').toUpperCase() as FoodStaffRoleStation;
      const roleStation: FoodStaffRoleStation = VALID_ROLES.has(roleRaw) ? roleRaw : 'WAITER';

      const shift: FoodStaffShiftRecord = {
        id: shiftId,
        business_id: businessId,
        branch_id: branchId,
        staff_id: cleanText(body.staff_id, 64),
        staff_name: staffName,
        role_station: roleStation,
        shift_date: cleanIsoDate(body.shift_date, todayIsoDate()),
        scheduled_start: cleanText(body.scheduled_start, 16) || '08:00',
        scheduled_end: cleanText(body.scheduled_end, 16) || '17:00',
        clock_in_at: null,
        clock_out_at: null,
        status: 'SCHEDULED',
        register_shift_id: cleanText(body.register_shift_id, 64),
        hourly_rate_minor: Math.max(0, cleanInt(body.hourly_rate_minor, 0)),
        tips_minor: Math.max(0, cleanInt(body.tips_minor, 0)),
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: effectiveActorUid(ctx),
        created_at: nowIso,
        updated_at: nowIso,
      };
      const result = { ok: true, shift };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO food_staff_shifts (
            id, business_id, branch_id, staff_id, staff_name, role_station,
            shift_date, scheduled_start, scheduled_end, status, register_shift_id,
            hourly_rate_minor, tips_minor, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SCHEDULED', ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          shift.id,
          shift.business_id,
          shift.branch_id,
          shift.staff_id ?? null,
          shift.staff_name,
          shift.role_station,
          shift.shift_date,
          shift.scheduled_start,
          shift.scheduled_end,
          shift.register_shift_id ?? null,
          shift.hourly_rate_minor,
          shift.tips_minor,
          shift.notes ?? null,
          shift.idempotency_key,
          shift.created_by ?? null,
          shift.created_at,
          shift.updated_at
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_staff_shifts', shiftId, result, nowIso),
      ]);

      return jsonResponse(result, 201);
    });

    // 15. Kitchen Wastage Write-Off (deducts stock + posts balanced journal Dr 5105 / Cr 1300)
    router.post('/api/v2/food/wastage', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const warehouseId = cleanText(body.warehouse_id, 64) || 'default';
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const idempotencyKey = `${branchId}:food:wastage:${requireIdempotencyKey(request, body)}`;
      const materialSkuId = cleanText(body.material_sku_id, 64);
      const itemName = cleanText(body.item_name, 140);
      const qtyMilli = Math.max(0, cleanInt(body.qty_milli, 0));
      if (!materialSkuId || !itemName || qtyMilli <= 0) {
        throw new GuardError(
          400,
          'INVALID_WASTAGE',
          'material_sku_id, item_name, and qty_milli > 0 are required.'
        );
      }
      await assertFoodSkuBranchOwnership(env.DB, businessId, branchId, materialSkuId);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const reasonRaw = String(body.reason_code || 'SPOILAGE').toUpperCase() as FoodWastageReasonCode;
      const reasonCode: FoodWastageReasonCode = VALID_WASTE_REASONS.has(reasonRaw) ? reasonRaw : 'SPOILAGE';
      const wastageDate = cleanIsoDate(body.wastage_date, todayIsoDate());
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      await ensureFoodCoaAccounts(env.DB, businessId);
      if (resolveConsolidatedOrBranchScope(ctx, undefined) === '__consolidated__') {
        await ensureFoodDefaultsSeeded(env.DB, businessId, actor);
      }
      const pricingCtx = await loadFoodPricingContext(env.DB, businessId, branchId, wastageDate);
      const shrinkageAccount = pricingCtx.shrinkageAccountCode || FOOD_SHRINKAGE_ACCOUNT_CODE;

      let unitCostMinor = Math.max(0, cleanInt(body.unit_cost_minor, 0));
      let lossValueMinor = Math.round((qtyMilli * unitCostMinor) / 1000);
      const wastageId = nextId('fwst');
      const stmts: D1Statement[] = [];

      try {
        const loaded = await loadSkuValuationState(dbFallback(env.DB), {
          businessId,
          branchId,
          warehouseId,
          skuId: materialSkuId,
          asOfDate: wastageDate,
        });
        const qtyUnits = Math.round(qtyMilli) / 1000;
        if (loaded.state.qty_on_hand >= qtyUnits && qtyUnits > 0) {
          const issued = await issueSkuStockForOperation(env.DB, {
            businessId,
            branchId,
            warehouseId,
            skuId: materialSkuId,
            qty: qtyUnits,
            issueDate: wastageDate,
            issueId: wastageId,
            actorUid: actor,
            nowIso,
          });
          stmts.push(...issued.persist_statements);
          if (issued.unit_cost_minor > 0) unitCostMinor = issued.unit_cost_minor;
          if (issued.total_cost_minor > 0) lossValueMinor = issued.total_cost_minor;
        }

        let journalId: string | null = null;
        if (lossValueMinor > 0) {
          const jPlan = buildFoodWastageJournalInput({
            businessId,
            legalEntityId,
            branchId,
            entryDate: wastageDate,
            wastageId,
            itemName,
            reasonCode,
            lossValueMinor,
            shrinkageAccountCode: shrinkageAccount,
            inventoryAccountCode: FOOD_INVENTORY_ACCOUNT_CODE,
            createdBy: actor,
          });
          const journalBuild = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jPlan.journal_input,
            `${idempotencyKey}:waste`
          );
          journalId = journalBuild.journal_id;
          stmts.push(...journalBuild.statements);
        }

        const wastage: FoodWastageEventRecord = {
          id: wastageId,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          wastage_date: wastageDate,
          item_type: body.item_type === 'RECIPE' ? 'RECIPE' : 'INGREDIENT',
          material_sku_id: materialSkuId,
          recipe_id: cleanText(body.recipe_id, 64),
          item_name: itemName,
          reason_code: reasonCode,
          qty_milli: qtyMilli,
          unit: cleanText(body.unit, 24) || 'kg',
          unit_cost_minor: unitCostMinor,
          loss_value_minor: lossValueMinor,
          shrinkage_account_code: shrinkageAccount,
          inventory_account_code: FOOD_INVENTORY_ACCOUNT_CODE,
          journal_id: journalId,
          notes: cleanText(body.notes, 200),
          idempotency_key: idempotencyKey,
          recorded_by: actor,
          created_at: nowIso,
        };

        stmts.push(
          env.DB.prepare(
            `INSERT INTO food_wastage_events (
              id, business_id, branch_id, warehouse_id, wastage_date, item_type,
              material_sku_id, recipe_id, item_name, reason_code, qty_milli, unit,
              unit_cost_minor, loss_value_minor, shrinkage_account_code, inventory_account_code,
              journal_id, notes, idempotency_key, recorded_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            wastage.id,
            wastage.business_id,
            wastage.branch_id,
            wastage.warehouse_id,
            wastage.wastage_date,
            wastage.item_type,
            wastage.material_sku_id,
            wastage.recipe_id ?? null,
            wastage.item_name,
            wastage.reason_code,
            wastage.qty_milli,
            wastage.unit,
            wastage.unit_cost_minor,
            wastage.loss_value_minor,
            wastage.shrinkage_account_code,
            wastage.inventory_account_code,
            wastage.journal_id ?? null,
            wastage.notes ?? null,
            wastage.idempotency_key,
            wastage.recorded_by ?? null,
            wastage.created_at
          )
        );

        const result = { ok: true, wastage };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'food_wastage_events', wastageId, result, nowIso)
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(result, 201);
      } catch (err) {
        rethrowDomainError(err);
      }
    });
  },
};

function dbFallback(db: Env['DB']): Env['DB'] {
  return db;
}
