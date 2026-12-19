import {
  buildProductionCompletionJournalPlan,
  buildProductionIssueJournalInput,
  buildProductionLabourJournalInput,
  computeBomStandardCosts,
  computeProductionVariances,
  explodeBomRequirements,
  type ProductionCostVarianceRecord,
  type ProductionOrderLabourRecord,
  type ProductionOrderMaterialRecord,
  type ProductionOrderRecord,
} from '../../../src/shared/manufacturing/bomEngine.ts';
import type { ProjectRecord } from '../../../src/shared/projects/projectEngine.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  HlkfDomainError,
  buildFabricCutJournal,
  buildFurnitureCompletionJournal,
  buildFurnitureDepositJournal,
  buildKitchenBreakageJournal,
  buildLinenCustomOrderCompletionJournal,
  buildLinenCustomOrderDepositJournal,
  computeCurtainFabricRequirement,
  computeHomeKitchenFurnitureReport,
  computeWarrantyDates,
  evaluateFabricRollCut,
  evaluateKitchenSetsAvailability,
  minorIntToKes,
  resolveEffectiveHlkfPolicy,
} from '../../../src/shared/homeKitchenFurniture/engine.ts';
import type {
  FabricRollSellMode,
  FurnitureCustomOrderRecord,
  FurnitureStage,
  FurnitureStageLogRecord,
  HlkfPaymentMethod,
  HlkfPolicyRuleKey,
  HlkfPolicyRuleRecord,
  KitchenBreakageLogRecord,
  KitchenBreakageReason,
  KitchenBreakageResolution,
  KitchenSetComponentRecord,
  KitchenSetDefinitionRecord,
  LinenBeddingSetRecord,
  LinenCustomOrderCategory,
  LinenCustomOrderRecord,
  LinenCustomOrderStatus,
  LinenCutLogRecord,
  LinenFabricRollRecord,
} from '../../../src/shared/homeKitchenFurniture/types.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  issueSkuStockForOperation,
  issueSkuStockForOperations,
  nextId,
  readJsonBody,
  receiveSkuStockForOperation,
  receiveSkuStockForOperationsBatch,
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

function scopeHlkfIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  const scope = cleanText(branchId, 64) || 'main';
  return `hlkf:${operation}:${scope}:${rawKey}`;
}

function genCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

function handleDomainError(err: unknown): never {
  if (err instanceof HlkfDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set(['cash', 'mpesa', 'bank', 'credit']);
function parsePaymentMethod(val: unknown): HlkfPaymentMethod {
  const s = String(val || 'mpesa').trim().toLowerCase();
  return VALID_PAYMENT_METHODS.has(s) ? (s as HlkfPaymentMethod) : 'mpesa';
}

const VALID_POLICY_KEYS: ReadonlySet<HlkfPolicyRuleKey> = new Set([
  'CUSTOM_ORDER_MIN_DEPOSIT_BPS',
  'OFFCUT_MIN_REUSABLE_CM',
  'CURTAIN_HEM_ALLOWANCE_CM',
  'BREAKAGE_APPROVAL_THRESHOLD_MINOR',
  'FURNITURE_WARRANTY_DEFAULT_MONTHS',
  'FURNITURE_WARRANTY_RESERVE_BPS',
  'MANUFACTURING_VARIANCE_ALERT_BPS',
  'CUSTOM_ORDER_TAX_RATE_BPS',
]);

async function ensureHlkfCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['1140', 'Supplier Claims Receivable', 'ASSET', 'DEBIT', '1105', 'supplier_claim_receivable'],
    ['2400', 'Warranty & Service Reserves', 'LIABILITY', 'CREDIT', '2295', 'reserve'],
    ['5105', 'Fabric Scrap, Breakage & Shrinkage Loss', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
    ['5230', 'Warranty Provision & Operating Expenses', 'EXPENSE', 'DEBIT', '5205', 'operating_opex'],
  ];
  await runBatches(
    db,
    accts.map(([code, name, acctType, side, parentCode, subtype]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'home_kitchen_furniture', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureHlkfPolicySeeds(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<HlkfPolicyRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit, effective_from,
              effective_to, verification_status, notes, created_by, created_at, updated_at
       FROM hlkf_policy_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 80`
    )
    .bind(businessId)
    .all<HlkfPolicyRuleRecord>()
    .catch(() => ({ results: [] as HlkfPolicyRuleRecord[] }));

  if ((existing.results || []).length > 0) {
    return existing.results || [];
  }

  const nowIso = new Date().toISOString();
  const defaults: Array<[string, HlkfPolicyRuleKey, number, string, string]> = [
    [`${businessId}_hlkf_dep_bps`, 'CUSTOM_ORDER_MIN_DEPOSIT_BPS', 4000, 'bps', 'Recommended minimum custom curtain/furniture deposit in bps (NEEDS_VERIFICATION).'],
    [`${businessId}_hlkf_offcut_cm`, 'OFFCUT_MIN_REUSABLE_CM', 50, 'cm', 'Minimum remaining fabric roll length (cm) kept as reusable offcut vs scrap write-off (NEEDS_VERIFICATION).'],
    [`${businessId}_hlkf_hem_cm`, 'CURTAIN_HEM_ALLOWANCE_CM', 25, 'cm', 'Standard top + bottom curtain hem allowance in cm per drop (NEEDS_VERIFICATION).'],
    [`${businessId}_hlkf_brk_min`, 'BREAKAGE_APPROVAL_THRESHOLD_MINOR', 1000000, 'minor', 'Breakage cost threshold (minor units) above which manager verification is flagged (NEEDS_VERIFICATION).'],
    [`${businessId}_hlkf_furn_war_m`, 'FURNITURE_WARRANTY_DEFAULT_MONTHS', 12, 'months', 'Default structural/joinery warranty period in months for custom furniture (NEEDS_VERIFICATION).'],
    [`${businessId}_hlkf_furn_res_bps`, 'FURNITURE_WARRANTY_RESERVE_BPS', 0, 'bps', 'Optional warranty provision % in bps booked to 2400 on completion (0 until verified).'],
    [`${businessId}_hlkf_var_bps`, 'MANUFACTURING_VARIANCE_ALERT_BPS', 500, 'bps', 'Manufacturing cost variance alert threshold in bps (500 = 5%; NEEDS_VERIFICATION).'],
    [`${businessId}_hlkf_tax_bps`, 'CUSTOM_ORDER_TAX_RATE_BPS', 0, 'bps', 'Effective-dated output VAT rate bps applied to custom orders (0 until verified).'],
  ];

  await runBatches(
    db,
    defaults.map(([id, key, val, unit, notes]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO hlkf_policy_rules (
            id, business_id, branch_id, rule_key, value_int, unit, effective_from,
            verification_status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, ?, ?, '2025-01-01', 'NEEDS_VERIFICATION', ?, ?, ?, ?)`
        )
        .bind(id, businessId, key, val, unit, notes, actorUid, nowIso, nowIso)
    )
  ).catch(() => undefined);

  const after = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit, effective_from,
              effective_to, verification_status, notes, created_by, created_at, updated_at
       FROM hlkf_policy_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 80`
    )
    .bind(businessId)
    .all<HlkfPolicyRuleRecord>()
    .catch(() => ({ results: [] as HlkfPolicyRuleRecord[] }));

  return after.results || [];
}

function mapLinenOrderRow(row: Record<string, unknown>): LinenCustomOrderRecord {
  let measurements: Record<string, string | number> = {};
  if (typeof row.measurements_json === 'string' && row.measurements_json.trim()) {
    try {
      const parsed = JSON.parse(row.measurements_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        measurements = parsed as Record<string, string | number>;
      }
    } catch {
      measurements = {};
    }
  }
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    order_no: String(row.order_no),
    order_category: String(row.order_category || 'CURTAINS') as LinenCustomOrderCategory,
    customer_name: String(row.customer_name || ''),
    customer_phone: row.customer_phone ? String(row.customer_phone) : null,
    roll_id: row.roll_id ? String(row.roll_id) : null,
    sku_id: row.sku_id ? String(row.sku_id) : null,
    fabric_name: row.fabric_name ? String(row.fabric_name) : null,
    measurements_json: measurements,
    width_cm: Number(row.width_cm || 0),
    drop_cm: Number(row.drop_cm || 0),
    fullness_ratio_bps: Number(row.fullness_ratio_bps || 20000),
    pleat_style: row.pleat_style ? String(row.pleat_style) : null,
    hem_allowance_cm: Number(row.hem_allowance_cm || 25),
    panels_count: Number(row.panels_count || 2),
    required_metres_milli: Number(row.required_metres_milli || 0),
    estimated_yield_bps: Number(row.estimated_yield_bps || 10000),
    quoted_total_minor: Number(row.quoted_total_minor || 0),
    tax_minor: Number(row.tax_minor || 0),
    deposit_paid_minor: Number(row.deposit_paid_minor || 0),
    balance_due_minor: Number(row.balance_due_minor || 0),
    actual_material_cost_minor: Number(row.actual_material_cost_minor || 0),
    actual_labour_cost_minor: Number(row.actual_labour_cost_minor || 0),
    actual_scrap_cost_minor: Number(row.actual_scrap_cost_minor || 0),
    payment_method: parsePaymentMethod(row.payment_method),
    due_date: row.due_date ? String(row.due_date) : null,
    status: String(row.status || 'QUOTED') as LinenCustomOrderStatus,
    deposit_journal_id: row.deposit_journal_id ? String(row.deposit_journal_id) : null,
    completion_journal_id: row.completion_journal_id ? String(row.completion_journal_id) : null,
    notes: row.notes ? String(row.notes) : null,
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

function mapFurnitureOrderRow(row: Record<string, unknown>): FurnitureCustomOrderRecord {
  let specs: Record<string, string | number | boolean> = {};
  if (typeof row.custom_specs_json === 'string' && row.custom_specs_json.trim()) {
    try {
      const parsed = JSON.parse(row.custom_specs_json);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        specs = parsed as Record<string, string | number | boolean>;
      }
    } catch {
      specs = {};
    }
  }
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    warehouse_id: String(row.warehouse_id || 'default'),
    order_no: String(row.order_no),
    customer_id: row.customer_id ? String(row.customer_id) : null,
    customer_name: String(row.customer_name || ''),
    customer_phone: row.customer_phone ? String(row.customer_phone) : null,
    piece_name: String(row.piece_name || ''),
    piece_category: String(row.piece_category || 'Sofa / Lounge'),
    finished_sku_id: row.finished_sku_id ? String(row.finished_sku_id) : null,
    bom_id: row.bom_id ? String(row.bom_id) : null,
    production_order_id: row.production_order_id ? String(row.production_order_id) : null,
    project_id: row.project_id ? String(row.project_id) : null,
    dimensions_label: row.dimensions_label ? String(row.dimensions_label) : null,
    primary_material: String(row.primary_material || ''),
    finish_option: String(row.finish_option || ''),
    upholstery_option: row.upholstery_option ? String(row.upholstery_option) : null,
    upholstery_colour: row.upholstery_colour ? String(row.upholstery_colour) : null,
    custom_specs_json: specs,
    qty: Number(row.qty || 1),
    quoted_price_minor: Number(row.quoted_price_minor || 0),
    installation_fee_minor: Number(row.installation_fee_minor || 0),
    tax_minor: Number(row.tax_minor || 0),
    deposit_paid_minor: Number(row.deposit_paid_minor || 0),
    balance_due_minor: Number(row.balance_due_minor || 0),
    payment_method: parsePaymentMethod(row.payment_method),
    stage: String(row.stage || 'DESIGN_QUOTE') as FurnitureStage,
    std_cost_minor: Number(row.std_cost_minor || 0),
    actual_material_minor: Number(row.actual_material_minor || 0),
    actual_labour_minor: Number(row.actual_labour_minor || 0),
    actual_overhead_minor: Number(row.actual_overhead_minor || 0),
    total_variance_minor: Number(row.total_variance_minor || 0),
    due_date: row.due_date ? String(row.due_date) : null,
    scheduled_delivery_date: row.scheduled_delivery_date ? String(row.scheduled_delivery_date) : null,
    delivery_time_slot: row.delivery_time_slot ? String(row.delivery_time_slot) : null,
    delivery_address: row.delivery_address ? String(row.delivery_address) : null,
    installer_crew_name: row.installer_crew_name ? String(row.installer_crew_name) : null,
    installer_phone: row.installer_phone ? String(row.installer_phone) : null,
    vehicle_reg: row.vehicle_reg ? String(row.vehicle_reg) : null,
    installation_required: Number(row.installation_required ?? 1) === 1,
    installed_at: row.installed_at ? String(row.installed_at) : null,
    pod_signed_by: row.pod_signed_by ? String(row.pod_signed_by) : null,
    delivery_notes: row.delivery_notes ? String(row.delivery_notes) : null,
    warranty_months: Number(row.warranty_months || 12),
    warranty_start_date: row.warranty_start_date ? String(row.warranty_start_date) : null,
    warranty_end_date: row.warranty_end_date ? String(row.warranty_end_date) : null,
    warranty_terms: row.warranty_terms ? String(row.warranty_terms) : null,
    warranty_status: String(row.warranty_status || 'PENDING') as FurnitureCustomOrderRecord['warranty_status'],
    warranty_registration_id: row.warranty_registration_id ? String(row.warranty_registration_id) : null,
    deposit_journal_id: row.deposit_journal_id ? String(row.deposit_journal_id) : null,
    completion_journal_id: row.completion_journal_id ? String(row.completion_journal_id) : null,
    notes: row.notes ? String(row.notes) : null,
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  };
}

async function loadSnapshotData(
  db: Env['DB'],
  businessId: string,
  branchFilter: string | null,
  actorUid: string
) {
  const allPolicies = await ensureHlkfPolicySeeds(db, businessId, actorUid);
  const policies = branchFilter
    ? allPolicies.filter((rule) => rule.branch_id === branchFilter || rule.branch_id === 'main' || rule.branch_id === '*')
    : allPolicies;
  const asOf = todayIsoDate();
  const branchClause = branchFilter ? 'AND branch_id = ?' : '';
  const branchParams = branchFilter ? [businessId, branchFilter] : [businessId];
  const componentBranchClause = branchFilter ? 'AND s.branch_id = ?' : '';
  const componentParams = branchFilter ? [businessId, branchFilter] : [businessId];
  const stockBranchClause = branchFilter ? 'AND l.branch_id = ?' : '';
  const skuParams = branchFilter ? [branchFilter, businessId] : [businessId];

  const [
    rollsRes,
    cutsRes,
    beddingRes,
    linenOrdersRes,
    kitchenSetsRes,
    kitchenCompsRes,
    breakageRes,
    furnOrdersRes,
    furnStageRes,
    prodOrdersRes,
    prodVarRes,
    projectsRes,
    skusRes,
    branchesRes,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM linen_fabric_rolls WHERE business_id = ? ${branchClause} ORDER BY updated_at DESC LIMIT 150`
      )
      .bind(...branchParams)
      .all<LinenFabricRollRecord>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM linen_cut_logs WHERE business_id = ? ${branchClause} ORDER BY created_at DESC LIMIT 150`
      )
      .bind(...branchParams)
      .all<LinenCutLogRecord>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM linen_bedding_sets WHERE business_id = ? ${branchClause} ORDER BY updated_at DESC LIMIT 150`
      )
      .bind(...branchParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM linen_custom_orders WHERE business_id = ? ${branchClause} ORDER BY updated_at DESC LIMIT 150`
      )
      .bind(...branchParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM kitchen_set_definitions WHERE business_id = ? ${branchClause} ORDER BY updated_at DESC LIMIT 120`
      )
      .bind(...branchParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT c.* FROM kitchen_set_components c
         JOIN kitchen_set_definitions s ON s.id = c.set_id AND s.business_id = c.business_id
         WHERE c.business_id = ? ${componentBranchClause} ORDER BY c.line_no ASC LIMIT 400`
      )
      .bind(...componentParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM kitchen_breakage_logs WHERE business_id = ? ${branchClause} ORDER BY incident_date DESC, created_at DESC LIMIT 150`
      )
      .bind(...branchParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM furniture_custom_orders WHERE business_id = ? ${branchClause} ORDER BY updated_at DESC LIMIT 150`
      )
      .bind(...branchParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM furniture_stage_logs WHERE business_id = ? ${branchClause} ORDER BY created_at DESC LIMIT 250`
      )
      .bind(...branchParams)
      .all<FurnitureStageLogRecord>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM production_orders WHERE business_id = ? ${branchClause} ORDER BY order_date DESC, created_at DESC LIMIT 120`
      )
      .bind(...branchParams)
      .all<ProductionOrderRecord>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM production_cost_variances WHERE business_id = ? ${branchClause} ORDER BY entry_date DESC LIMIT 120`
      )
      .bind(...branchParams)
      .all<ProductionCostVarianceRecord>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT * FROM projects WHERE business_id = ? ${branchClause} ORDER BY updated_at DESC LIMIT 100`
      )
      .bind(...branchParams)
      .all<ProjectRecord>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT s.id, s.sku_code, s.name, s.category, s.unit, s.sell_price_minor, s.cost_price_minor,
                COALESCE((SELECT SUM(qty) FROM vendor_stock_levels l WHERE l.business_id = s.business_id AND l.sku_id = s.id AND l.deleted_at IS NULL ${stockBranchClause}), 0) AS total_stock_qty
         FROM vendor_skus s
         WHERE s.business_id = ? AND s.deleted_at IS NULL
         ORDER BY s.updated_at DESC
         LIMIT 200`
      )
      .bind(...skuParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT id, name, branch_code FROM branches WHERE business_id = ? ${branchFilter ? 'AND id = ?' : ''} ORDER BY created_at ASC LIMIT 40`
      )
      .bind(...branchParams)
      .all<{ id: string; name: string; branch_code?: string }>()
      .catch(() => ({ results: [] })),
  ]);

  const skus = (skusRes.results || []).map((r) => ({
    id: String(r.id),
    sku_code: String(r.sku_code || ''),
    name: String(r.name || ''),
    category: String(r.category || ''),
    unit: String(r.unit || 'unit'),
    sell_price_minor: Number(r.sell_price_minor || 0),
    cost_price_minor: Number(r.cost_price_minor || 0),
    total_stock_qty: Number(r.total_stock_qty || 0),
  }));
  const skuStockById = new Map<string, number>(skus.map((s) => [s.id, s.total_stock_qty]));

  const compsBySet = new Map<string, KitchenSetComponentRecord[]>();
  for (const row of kitchenCompsRes.results || []) {
    const sid = String(row.set_id);
    const arr = compsBySet.get(sid) || [];
    arr.push({
      id: String(row.id),
      set_id: sid,
      business_id: String(row.business_id),
      line_no: Number(row.line_no || 1),
      component_sku_id: String(row.component_sku_id),
      component_sku_code: row.component_sku_code ? String(row.component_sku_code) : null,
      component_name: String(row.component_name || ''),
      qty_per_set: Number(row.qty_per_set || 1),
      unit: String(row.unit || 'piece'),
      unit_cost_minor: Number(row.unit_cost_minor || 0),
      loose_sell_price_minor: Number(row.loose_sell_price_minor || 0),
      is_breakable: Number(row.is_breakable ?? 1) === 1,
      notes: row.notes ? String(row.notes) : null,
      created_at: String(row.created_at || ''),
    });
    compsBySet.set(sid, arr);
  }

  const rawKitchenSets: KitchenSetDefinitionRecord[] = (kitchenSetsRes.results || []).map((row) => ({
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    set_code: String(row.set_code),
    set_sku_id: row.set_sku_id ? String(row.set_sku_id) : null,
    name: String(row.name || ''),
    category_tag: String(row.category_tag || 'Cookware Set'),
    material: row.material ? String(row.material) : null,
    heat_compatibility: row.heat_compatibility ? String(row.heat_compatibility) : null,
    set_sell_price_minor: Number(row.set_sell_price_minor || 0),
    total_component_cost_minor: Number(row.total_component_cost_minor || 0),
    total_loose_retail_minor: Number(row.total_loose_retail_minor || 0),
    allow_loose_sale: Number(row.allow_loose_sale ?? 1) === 1,
    assembled_stock_qty: Number(row.assembled_stock_qty || 0),
    active: Number(row.active ?? 1) === 1,
    notes: row.notes ? String(row.notes) : null,
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
    components: compsBySet.get(String(row.id)) || [],
  }));
  const kitchenSets = evaluateKitchenSetsAvailability(rawKitchenSets, skuStockById);

  const beddingSets: LinenBeddingSetRecord[] = (beddingRes.results || []).map((row) => ({
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    set_code: String(row.set_code),
    sku_id: row.sku_id ? String(row.sku_id) : null,
    name: String(row.name || ''),
    bed_size: String(row.bed_size || ''),
    dimensions_label: row.dimensions_label ? String(row.dimensions_label) : null,
    material: String(row.material || ''),
    thread_count: Number(row.thread_count || 0),
    gsm: Number(row.gsm || 0),
    pieces_count: Number(row.pieces_count || 4),
    pieces_breakdown: String(row.pieces_breakdown || ''),
    stock_qty: Number(row.stock_qty || 0),
    cost_minor: Number(row.cost_minor || 0),
    sell_price_minor: Number(row.sell_price_minor || 0),
    active: Number(row.active ?? 1) === 1,
    notes: row.notes ? String(row.notes) : null,
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at || ''),
    updated_at: String(row.updated_at || ''),
  }));

  const linenOrders = (linenOrdersRes.results || []).map(mapLinenOrderRow);
  const breakageLogs: KitchenBreakageLogRecord[] = (breakageRes.results || []).map((row) => ({
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    warehouse_id: String(row.warehouse_id || 'default'),
    log_no: String(row.log_no),
    set_id: row.set_id ? String(row.set_id) : null,
    component_sku_id: String(row.component_sku_id),
    item_name: String(row.item_name || ''),
    qty_broken: Number(row.qty_broken || 0),
    reason: String(row.reason || 'SHOWROOM_HANDLING') as KitchenBreakageReason,
    resolution_action: String(row.resolution_action || 'WRITE_OFF') as KitchenBreakageResolution,
    replacement_sku_id: row.replacement_sku_id ? String(row.replacement_sku_id) : null,
    replacement_qty: Number(row.replacement_qty || 0),
    unit_cost_minor: Number(row.unit_cost_minor || 0),
    total_cost_minor: Number(row.total_cost_minor || 0),
    requires_manager_review: Number(row.requires_manager_review || 0) === 1,
    incident_date: String(row.incident_date || ''),
    reported_by: row.reported_by ? String(row.reported_by) : null,
    journal_id: row.journal_id ? String(row.journal_id) : null,
    notes: row.notes ? String(row.notes) : null,
    created_at: String(row.created_at || ''),
  }));

  const furnitureOrders = (furnOrdersRes.results || []).map(mapFurnitureOrderRow);
  const rolls = rollsRes.results || [];
  const cutLogs = cutsRes.results || [];
  const prodOrders = prodOrdersRes.results || [];
  const prodVars = prodVarRes.results || [];

  const effBranch = branchFilter || 'main';
  const varAlertRule = resolveEffectiveHlkfPolicy(policies, {
    branch_id: effBranch,
    rule_key: 'MANUFACTURING_VARIANCE_ALERT_BPS',
    as_of_date: asOf,
  });

  const report = computeHomeKitchenFurnitureReport({
    as_of_date: asOf,
    variance_alert_threshold_bps: varAlertRule ? varAlertRule.value_int : 500,
    rolls,
    cut_logs: cutLogs,
    linen_orders: linenOrders,
    kitchen_sets: kitchenSets,
    breakage_logs: breakageLogs,
    furniture_orders: furnitureOrders,
    production_orders: prodOrders,
    production_variances: prodVars,
  });

  return {
    policies,
    rolls,
    cut_logs: cutLogs,
    bedding_sets: beddingSets,
    linen_orders: linenOrders,
    kitchen_sets: kitchenSets,
    kitchen_set_components: kitchenCompsRes.results || [],
    breakage_logs: breakageLogs,
    furniture_orders: furnitureOrders,
    furniture_stage_logs: furnStageRes.results || [],
    production_orders: prodOrders,
    production_variances: prodVars,
    projects: projectsRes.results || [],
    skus,
    branches: branchesRes.results || [],
    report,
  };
}

export const homeKitchenFurnitureModule: WorkerModule = {
  name: 'home_kitchen_furniture',
  register(router) {
    // 1. Bootstrap full snapshot
    router.get('/api/v2/home-kitchen-furniture/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchFilter = branchScope === '__consolidated__' ? null : branchScope;
      const actorUid = effectiveActorUid(ctx);
      await ensureHlkfCoaAccounts(env.DB, businessId);
      const data = await loadSnapshotData(env.DB, businessId, branchFilter, actorUid);
      return jsonResponse({ ok: true, business_id: businessId, ...data });
    });

    // 2. Reports endpoint (Profitability + Manufacturing Variances + Yield + Breakage)
    router.get('/api/v2/home-kitchen-furniture/reports', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchFilter = branchScope === '__consolidated__' ? null : branchScope;
      const data = await loadSnapshotData(env.DB, businessId, branchFilter, effectiveActorUid(ctx));
      return jsonResponse({ ok: true, business_id: businessId, report: data.report });
    });

    // 3. Effective-dated policy rules upsert / verify
    router.post('/api/v2/home-kitchen-furniture/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestedBranch = cleanText(body.branch_id, 48);
      const branchScope =
        requestedBranch === '*' || requestedBranch === '__consolidated__'
          ? resolveConsolidatedOrBranchScope(ctx, requestedBranch, { allowStar: true })
          : resolveBranchId(ctx, requestedBranch);
      const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
      requirePermission(ctx, 'branches.manage', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdem = scopeHlkfIdempotencyKey('policy', branchId, idempotencyKey);

      const ruleKey = String(body.rule_key || '').trim().toUpperCase() as HlkfPolicyRuleKey;
      if (!VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', `Unsupported policy rule_key '${ruleKey}'.`);
      }
      const valueInt = Math.trunc(Number(body.value_int ?? 0));
      const unit = cleanText(body.unit, 24) || 'bps';
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      const verStatus = body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const id = cleanText(body.id, 64) || nextId('hlkfpol');
      if (body.id) {
        const existingRule = await env.DB.prepare(
          'SELECT id, branch_id FROM hlkf_policy_rules WHERE business_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, id).first<{ id: string; branch_id: string }>();
        if (existingRule && existingRule.branch_id !== branchId) {
          throw new GuardError(404, 'POLICY_NOT_FOUND', 'Policy rule not found in this branch.');
        }
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const result = {
        ok: true,
        policy: {
          id,
          business_id: businessId,
          branch_id: branchId,
          rule_key: ruleKey,
          value_int: valueInt,
          unit,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verStatus,
        },
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO hlkf_policy_rules (
              id, business_id, branch_id, rule_key, value_int, unit, effective_from, effective_to,
              verification_status, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, id) DO UPDATE SET
              value_int = excluded.value_int,
              unit = excluded.unit,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            id,
            businessId,
            branchId,
            ruleKey,
            valueInt,
            unit,
            effectiveFrom,
            effectiveTo,
            verStatus,
            cleanText(body.notes, 240),
            effectiveActorUid(ctx),
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'hlkf_policy_rules', id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // =========================================================================
    // HOME & LINEN: Rolls, Cuts/Offcuts, Bedding Sets, Custom Orders
    // =========================================================================

    // 4. Create fabric/curtain roll
    router.post('/api/v2/home-kitchen-furniture/rolls', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdem = scopeHlkfIdempotencyKey('roll-create', branchId, idempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);
      const itemName = cleanText(body.item_name, 140);
      const fabricType = cleanText(body.fabric_type, 80) || 'Cotton / Polyester';
      const initialLengthCm = Math.round(Number(body.initial_length_cm || 0));
      if (!itemName || initialLengthCm <= 0) {
        throw new GuardError(400, 'INVALID_ROLL', 'item_name and initial_length_cm (> 0) are required.');
      }

      const sellModeRaw = String(body.sell_mode || 'METRE').toUpperCase();
      const sellMode: FabricRollSellMode =
        sellModeRaw === 'ROLL' || sellModeRaw === 'BOTH' ? sellModeRaw : 'METRE';
      const id = nextId('froll');
      const rollCode = cleanText(body.roll_code, 48) || genCode('ROLL');
      const existingRoll = await env.DB.prepare(
        'SELECT id, branch_id FROM linen_fabric_rolls WHERE business_id = ? AND roll_code = ? LIMIT 1'
      ).bind(businessId, rollCode).first<{ id: string; branch_id: string }>();
      if (existingRoll) {
        throw new GuardError(409, 'ROLL_CODE_EXISTS', existingRoll.branch_id === branchId
          ? 'Roll code already exists in this branch.'
          : 'Roll code is already in use by another branch.');
      }
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);

      const roll: LinenFabricRollRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        roll_code: rollCode,
        sku_id: cleanText(body.sku_id, 64),
        item_name: itemName,
        fabric_type: fabricType,
        colour_pattern: cleanText(body.colour_pattern, 80),
        sell_mode: sellMode,
        width_cm: Math.max(40, Number(body.width_cm || 150)),
        initial_length_cm: initialLengthCm,
        remaining_length_cm: initialLengthCm,
        cost_per_metre_minor: Math.max(0, Math.trunc(Number(body.cost_per_metre_minor || 0))),
        sell_price_per_metre_minor: Math.max(0, Math.trunc(Number(body.sell_price_per_metre_minor || 0))),
        sell_price_per_roll_minor: Math.max(0, Math.trunc(Number(body.sell_price_per_roll_minor || 0))),
        parent_roll_id: null,
        bin_location: cleanText(body.bin_location, 64),
        status: 'ACTIVE',
        notes: cleanText(body.notes, 240),
        created_by: actor,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, roll };
      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO linen_fabric_rolls (
              id, business_id, branch_id, roll_code, sku_id, item_name, fabric_type,
              colour_pattern, sell_mode, width_cm, initial_length_cm, remaining_length_cm,
              cost_per_metre_minor, sell_price_per_metre_minor, sell_price_per_roll_minor,
              parent_roll_id, bin_location, status, notes, created_by, idempotency_key,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            roll.id,
            roll.business_id,
            roll.branch_id,
            roll.roll_code,
            roll.sku_id,
            roll.item_name,
            roll.fabric_type,
            roll.colour_pattern,
            roll.sell_mode,
            roll.width_cm,
            roll.initial_length_cm,
            roll.remaining_length_cm,
            roll.cost_per_metre_minor,
            roll.sell_price_per_metre_minor,
            roll.sell_price_per_roll_minor,
            roll.parent_roll_id,
            roll.bin_location,
            roll.status,
            roll.notes,
            actor,
            scopedIdem,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'linen_fabric_rolls', roll.id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 5. Cut from fabric roll, track offcuts/scrap, calculate yield, optional counter-sale/scrap GL
    router.post('/api/v2/home-kitchen-furniture/rolls/:id/cut', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const roll = await env.DB
        .prepare('SELECT * FROM linen_fabric_rolls WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<LinenFabricRollRecord>();
      if (!roll) throw new GuardError(404, 'ROLL_NOT_FOUND', 'Fabric roll not found.');
      const requestedBranch = cleanText(body.branch_id, 48) || url.searchParams.get('branch_id') || roll.branch_id;
      const branchId = resolveBranchId(ctx, requestedBranch);
      requirePermission(ctx, 'inventory.adjust', branchId);
      if (roll.branch_id !== branchId) {
        throw new GuardError(404, 'ROLL_NOT_FOUND', 'Fabric roll not found in this branch.');
      }
      const scopedIdem = scopeHlkfIdempotencyKey(`roll-cut:${params.id}`, branchId, idempotencyKey);
      const customOrderId = cleanText(body.custom_order_id, 64);
      if (customOrderId) {
        const order = await env.DB.prepare(
          'SELECT id FROM linen_custom_orders WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'
        ).bind(businessId, customOrderId, branchId).first<{ id: string }>();
        if (!order) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Custom linen order not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      await ensureHlkfCoaAccounts(env.DB, businessId);
      const actor = effectiveActorUid(ctx);
      const allPolicies = await ensureHlkfPolicySeeds(env.DB, businessId, actor);
      const policies = allPolicies.filter((rule) => rule.branch_id === branchId || rule.branch_id === 'main' || rule.branch_id === '*');

      const asOf = cleanText(body.cut_date, 16) || todayIsoDate();
      const minOffcutRule = resolveEffectiveHlkfPolicy(policies, {
        branch_id: roll.branch_id,
        rule_key: 'OFFCUT_MIN_REUSABLE_CM',
        as_of_date: asOf,
      });
      const minReusableCm = minOffcutRule ? minOffcutRule.value_int : 50;

      let evalRes;
      try {
        evalRes = evaluateFabricRollCut({
          roll,
          cut_length_cm: Number(body.cut_length_cm || 0),
          scrap_cm: Number(body.scrap_cm || 0),
          create_offcut_roll: Boolean(body.create_offcut_roll),
          offcut_length_cm: Number(body.offcut_length_cm || 0),
          min_reusable_offcut_cm: minReusableCm,
          override_sale_revenue_minor:
            body.sale_revenue_minor !== undefined && body.sale_revenue_minor !== null
              ? Number(body.sale_revenue_minor)
              : undefined,
        });
      } catch (err) {
        handleDomainError(err);
      }

      const nowIso = new Date().toISOString();
      const cutId = nextId('fcut');
      const offcutRollId = evalRes.offcut_generated_cm > 0 ? nextId('foff') : null;
      const recordCounterSale = Boolean(body.record_counter_sale);
      const paymentMethod = parsePaymentMethod(body.payment_method);

      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      try {
        const jInput = buildFabricCutJournal({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, roll.branch_id),
          branch_id: roll.branch_id,
          entry_date: asOf,
          cut_id: cutId,
          roll_code: roll.roll_code,
          material_cost_minor: evalRes.material_cost_minor,
          scrap_loss_minor: evalRes.scrap_loss_minor,
          sale_revenue_minor: evalRes.sale_revenue_minor,
          payment_method: paymentMethod,
          record_counter_sale: recordCounterSale,
          created_by: actor,
        });
        if (jInput) {
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `${scopedIdem}:lcut`
          );
          journalId = jRes.journal_id;
          stmts.push(...jRes.statements);
        }
      } catch (err) {
        handleDomainError(err);
      }

      // Update parent roll
      stmts.push(
        env.DB
          .prepare(
            `UPDATE linen_fabric_rolls
             SET remaining_length_cm = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(evalRes.remaining_after_cm, evalRes.roll_next_status, nowIso, businessId, roll.id, branchId)
      );

      let createdOffcutRoll: LinenFabricRollRecord | null = null;
      if (offcutRollId && evalRes.offcut_generated_cm > 0) {
        const offCode = `${roll.roll_code}-OFF-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
        createdOffcutRoll = {
          id: offcutRollId,
          business_id: businessId,
          branch_id: roll.branch_id,
          roll_code: offCode,
          sku_id: roll.sku_id || null,
          item_name: `${roll.item_name} (Offcut)`,
          fabric_type: roll.fabric_type,
          colour_pattern: roll.colour_pattern || null,
          sell_mode: 'METRE',
          width_cm: roll.width_cm,
          initial_length_cm: evalRes.offcut_generated_cm,
          remaining_length_cm: evalRes.offcut_generated_cm,
          cost_per_metre_minor: roll.cost_per_metre_minor,
          sell_price_per_metre_minor: roll.sell_price_per_metre_minor,
          sell_price_per_roll_minor: 0,
          parent_roll_id: roll.id,
          bin_location: roll.bin_location || 'OFFCUT-RACK',
          status: 'OFFCUT',
          notes: `Offcut from ${roll.roll_code} cut ${cutId}`,
          created_by: actor,
          created_at: nowIso,
          updated_at: nowIso,
        };
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO linen_fabric_rolls (
                id, business_id, branch_id, roll_code, sku_id, item_name, fabric_type,
                colour_pattern, sell_mode, width_cm, initial_length_cm, remaining_length_cm,
                cost_per_metre_minor, sell_price_per_metre_minor, sell_price_per_roll_minor,
                parent_roll_id, bin_location, status, notes, created_by, idempotency_key,
                created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OFFCUT', ?, ?, ?, ?, ?)`
            )
            .bind(
              createdOffcutRoll.id,
              businessId,
              roll.branch_id,
              createdOffcutRoll.roll_code,
              createdOffcutRoll.sku_id,
              createdOffcutRoll.item_name,
              createdOffcutRoll.fabric_type,
              createdOffcutRoll.colour_pattern,
              createdOffcutRoll.sell_mode,
              createdOffcutRoll.width_cm,
              createdOffcutRoll.initial_length_cm,
              createdOffcutRoll.remaining_length_cm,
              createdOffcutRoll.cost_per_metre_minor,
              createdOffcutRoll.sell_price_per_metre_minor,
              0,
              roll.id,
              createdOffcutRoll.bin_location,
              createdOffcutRoll.notes,
              actor,
              `${scopedIdem}:offcut`,
              nowIso,
              nowIso
            )
        );
      }

      const cutLog: LinenCutLogRecord = {
        id: cutId,
        business_id: businessId,
        branch_id: roll.branch_id,
        roll_id: roll.id,
        roll_code: roll.roll_code,
        custom_order_id: customOrderId,
        customer_name: cleanText(body.customer_name, 120),
        cut_length_cm: evalRes.cut_length_cm,
        scrap_cm: evalRes.total_scrap_cm,
        offcut_generated_cm: evalRes.offcut_generated_cm,
        offcut_roll_id: offcutRollId,
        yield_bps: evalRes.yield_bps,
        sale_revenue_minor: recordCounterSale ? evalRes.sale_revenue_minor : 0,
        material_cost_minor: evalRes.material_cost_minor,
        scrap_loss_minor: evalRes.scrap_loss_minor,
        journal_id: journalId,
        notes: cleanText(body.notes, 200),
        created_by: actor,
        created_at: nowIso,
      };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO linen_cut_logs (
              id, business_id, branch_id, roll_id, roll_code, custom_order_id, customer_name,
              cut_length_cm, scrap_cm, offcut_generated_cm, offcut_roll_id, yield_bps,
              sale_revenue_minor, material_cost_minor, scrap_loss_minor, journal_id,
              notes, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            cutLog.id,
            businessId,
            roll.branch_id,
            roll.id,
            roll.roll_code,
            cutLog.custom_order_id,
            cutLog.customer_name,
            cutLog.cut_length_cm,
            cutLog.scrap_cm,
            cutLog.offcut_generated_cm,
            cutLog.offcut_roll_id,
            cutLog.yield_bps,
            cutLog.sale_revenue_minor,
            cutLog.material_cost_minor,
            cutLog.scrap_loss_minor,
            cutLog.journal_id,
            cutLog.notes,
            actor,
            `${scopedIdem}:cut_log`,
            nowIso
          )
      );

      if (customOrderId) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE linen_custom_orders
               SET actual_material_cost_minor = actual_material_cost_minor + ?,
                   actual_scrap_cost_minor = actual_scrap_cost_minor + ?,
                   updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(
              evalRes.material_cost_minor,
              evalRes.scrap_loss_minor,
              nowIso,
              businessId,
              customOrderId,
              branchId
            )
        );
      }

      const result = {
        ok: true,
        cut_log: cutLog,
        evaluation: evalRes,
        offcut_roll: createdOffcutRoll,
        journal_id: journalId,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'linen_cut_logs', cutId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 6. Create or update Bedding Size Set
    router.post('/api/v2/home-kitchen-furniture/bedding-sets', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdem = scopeHlkfIdempotencyKey('bedding-set', branchId, idempotencyKey);
      const name = cleanText(body.name, 140);
      const bedSize = cleanText(body.bed_size, 40) || '5x6 Queen';
      const material = cleanText(body.material, 80) || '100% Cotton';
      const piecesBreakdown =
        cleanText(body.pieces_breakdown, 200) || '1 Duvet Cover, 1 Fitted Sheet, 2 Pillowcases';
      if (!name) {
        throw new GuardError(400, 'INVALID_BEDDING_SET', 'name is required.');
      }

      const id = cleanText(body.id, 64) || nextId('bset');
      const setCode = cleanText(body.set_code, 48) || genCode('BED');
      const [existingSet, existingSetId] = await Promise.all([
        env.DB.prepare('SELECT id, branch_id FROM linen_bedding_sets WHERE business_id = ? AND set_code = ? LIMIT 1')
          .bind(businessId, setCode).first<{ id: string; branch_id: string }>(),
        body.id
          ? env.DB.prepare('SELECT id, branch_id FROM linen_bedding_sets WHERE business_id = ? AND id = ? LIMIT 1')
              .bind(businessId, id).first<{ id: string; branch_id: string }>()
          : Promise.resolve(null),
      ]);
      if ((existingSet && existingSet.branch_id !== branchId) || (existingSetId && existingSetId.branch_id !== branchId)) {
        throw new GuardError(404, 'BEDDING_SET_NOT_FOUND', 'Bedding set not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);

      const beddingSet: LinenBeddingSetRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        set_code: setCode,
        sku_id: cleanText(body.sku_id, 64),
        name,
        bed_size: bedSize,
        dimensions_label: cleanText(body.dimensions_label, 64),
        material,
        thread_count: Math.max(0, Math.trunc(Number(body.thread_count || 0))),
        gsm: Math.max(0, Math.trunc(Number(body.gsm || 0))),
        pieces_count: Math.max(1, Math.trunc(Number(body.pieces_count || 4))),
        pieces_breakdown: piecesBreakdown,
        stock_qty: Math.max(0, Number(body.stock_qty || 0)),
        cost_minor: Math.max(0, Math.trunc(Number(body.cost_minor || 0))),
        sell_price_minor: Math.max(0, Math.trunc(Number(body.sell_price_minor || 0))),
        active: body.active !== false,
        notes: cleanText(body.notes, 240),
        created_by: actor,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, bedding_set: beddingSet };
      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO linen_bedding_sets (
              id, business_id, branch_id, set_code, sku_id, name, bed_size,
              dimensions_label, material, thread_count, gsm, pieces_count,
              pieces_breakdown, stock_qty, cost_minor, sell_price_minor, active,
              notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, set_code) DO UPDATE SET
              name = excluded.name,
              bed_size = excluded.bed_size,
              dimensions_label = excluded.dimensions_label,
              material = excluded.material,
              thread_count = excluded.thread_count,
              gsm = excluded.gsm,
              pieces_count = excluded.pieces_count,
              pieces_breakdown = excluded.pieces_breakdown,
              stock_qty = excluded.stock_qty,
              cost_minor = excluded.cost_minor,
              sell_price_minor = excluded.sell_price_minor,
              active = excluded.active,
              notes = excluded.notes,
              updated_at = excluded.updated_at`
          )
          .bind(
            beddingSet.id,
            businessId,
            branchId,
            beddingSet.set_code,
            beddingSet.sku_id,
            beddingSet.name,
            beddingSet.bed_size,
            beddingSet.dimensions_label,
            beddingSet.material,
            beddingSet.thread_count,
            beddingSet.gsm,
            beddingSet.pieces_count,
            beddingSet.pieces_breakdown,
            beddingSet.stock_qty,
            beddingSet.cost_minor,
            beddingSet.sell_price_minor,
            beddingSet.active ? 1 : 0,
            beddingSet.notes,
            actor,
            scopedIdem,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'linen_bedding_sets', beddingSet.id, result, nowIso),
      ]);
      return jsonResponse(result, 201);
    });

    // 7. Create Custom Curtain / Linen Order (measurements, yield, deposit -> 2320)
    router.post('/api/v2/home-kitchen-furniture/custom-orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdem = scopeHlkfIdempotencyKey('linen-custom-order', branchId, idempotencyKey);
      await ensureHlkfCoaAccounts(env.DB, businessId);
      const actor = effectiveActorUid(ctx);
      const allPolicies = await ensureHlkfPolicySeeds(env.DB, businessId, actor);
      const policies = allPolicies.filter((rule) => rule.branch_id === branchId || rule.branch_id === 'main' || rule.branch_id === '*');

      const customerName = cleanText(body.customer_name, 120);
      const quotedTotalMinor = Math.max(0, Math.trunc(Number(body.quoted_total_minor || 0)));
      if (!customerName || quotedTotalMinor <= 0) {
        throw new GuardError(400, 'INVALID_CUSTOM_ORDER', 'customer_name and quoted_total_minor (> 0) are required.');
      }

      const asOf = cleanText(body.order_date, 16) || todayIsoDate();
      const hemRule = resolveEffectiveHlkfPolicy(policies, {
        branch_id: branchId,
        rule_key: 'CURTAIN_HEM_ALLOWANCE_CM',
        as_of_date: asOf,
      });
      const taxRule = resolveEffectiveHlkfPolicy(policies, {
        branch_id: branchId,
        rule_key: 'CUSTOM_ORDER_TAX_RATE_BPS',
        as_of_date: asOf,
      });

      const rollId = cleanText(body.roll_id, 64);
      let roll: LinenFabricRollRecord | null = null;
      if (rollId) {
        roll = await env.DB
          .prepare('SELECT * FROM linen_fabric_rolls WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, rollId, branchId)
          .first<LinenFabricRollRecord>();
        if (!roll) throw new GuardError(404, 'ROLL_NOT_FOUND', 'Fabric roll not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const widthCm = Math.max(0, Number(body.width_cm || 0));
      const dropCm = Math.max(0, Number(body.drop_cm || 0));
      const fullnessBps = Math.max(10_000, Math.trunc(Number(body.fullness_ratio_bps || 20_000)));
      const hemCm =
        body.hem_allowance_cm !== undefined && body.hem_allowance_cm !== null
          ? Math.max(0, Number(body.hem_allowance_cm))
          : hemRule
            ? hemRule.value_int
            : 25;
      const panelsCount = Math.max(1, Math.trunc(Number(body.panels_count || 2)));
      const fabricWidthCm = Math.max(50, Number(body.fabric_width_cm || roll?.width_cm || 150));

      let requiredMetresMilli = Math.max(0, Math.trunc(Number(body.required_metres_milli || 0)));
      let estimatedYieldBps = Math.max(0, Math.min(10_000, Math.trunc(Number(body.estimated_yield_bps || 10_000))));
      if (widthCm > 0 && dropCm > 0) {
        const calc = computeCurtainFabricRequirement({
          window_width_cm: widthCm,
          window_drop_cm: dropCm,
          fullness_ratio_bps: fullnessBps,
          hem_allowance_cm: hemCm,
          panels_count: panelsCount,
          fabric_width_cm: fabricWidthCm,
        });
        if (requiredMetresMilli <= 0) requiredMetresMilli = calc.required_metres_milli;
        estimatedYieldBps = calc.estimated_yield_bps;
      }

      const taxRateBps = taxRule ? taxRule.value_int : 0;
      const taxMinor =
        body.tax_minor !== undefined && body.tax_minor !== null
          ? Math.max(0, Math.trunc(Number(body.tax_minor)))
          : taxRateBps > 0
            ? Math.round((quotedTotalMinor * taxRateBps) / (10_000 + taxRateBps))
            : 0;
      const depositMinor = Math.max(0, Math.min(quotedTotalMinor, Math.trunc(Number(body.deposit_paid_minor || 0))));
      const balanceMinor = Math.max(0, quotedTotalMinor - depositMinor);
      const paymentMethod = parsePaymentMethod(body.payment_method);
      const catRaw = String(body.order_category || 'CURTAINS').toUpperCase();
      const orderCategory: LinenCustomOrderCategory =
        catRaw === 'BEDDING' || catRaw === 'UPHOLSTERY_COVER' || catRaw === 'OTHER'
          ? (catRaw as LinenCustomOrderCategory)
          : 'CURTAINS';

      const id = nextId('lco');
      const orderNo = cleanText(body.order_no, 48) || genCode('LIN');
      const nowIso = new Date().toISOString();
      const initialStatus: LinenCustomOrderStatus = depositMinor > 0 ? 'DEPOSIT_PAID' : 'QUOTED';

      const estMaterialCostMinor =
        body.actual_material_cost_minor !== undefined && body.actual_material_cost_minor !== null
          ? Math.max(0, Math.trunc(Number(body.actual_material_cost_minor)))
          : roll && requiredMetresMilli > 0
            ? Math.round((requiredMetresMilli / 1000) * roll.cost_per_metre_minor)
            : 0;

      const measurementsObj =
        body.measurements_json && typeof body.measurements_json === 'object' && !Array.isArray(body.measurements_json)
          ? (body.measurements_json as Record<string, string | number>)
          : { width_cm: widthCm, drop_cm: dropCm, fullness_ratio_bps: fullnessBps, panels: panelsCount };

      const order: LinenCustomOrderRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        order_no: orderNo,
        order_category: orderCategory,
        customer_name: customerName,
        customer_phone: cleanText(body.customer_phone, 32),
        roll_id: roll?.id || rollId || null,
        sku_id: cleanText(body.sku_id, 64) || roll?.sku_id || null,
        fabric_name: cleanText(body.fabric_name, 140) || roll?.item_name || null,
        measurements_json: measurementsObj,
        width_cm: widthCm,
        drop_cm: dropCm,
        fullness_ratio_bps: fullnessBps,
        pleat_style: cleanText(body.pleat_style, 64) || 'Eyelet',
        hem_allowance_cm: hemCm,
        panels_count: panelsCount,
        required_metres_milli: requiredMetresMilli,
        estimated_yield_bps: estimatedYieldBps,
        quoted_total_minor: quotedTotalMinor,
        tax_minor: taxMinor,
        deposit_paid_minor: depositMinor,
        balance_due_minor: balanceMinor,
        actual_material_cost_minor: estMaterialCostMinor,
        actual_labour_cost_minor: Math.max(0, Math.trunc(Number(body.actual_labour_cost_minor || 0))),
        actual_scrap_cost_minor: 0,
        payment_method: paymentMethod,
        due_date: cleanText(body.due_date, 16),
        status: initialStatus,
        deposit_journal_id: null,
        completion_journal_id: null,
        notes: cleanText(body.notes, 240),
        created_by: actor,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [];
      if (depositMinor > 0) {
        try {
          const jInput = buildLinenCustomOrderDepositJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            entry_date: asOf,
            order,
            created_by: actor,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `${scopedIdem}:lco_dep`
          );
          order.deposit_journal_id = jRes.journal_id;
          stmts.push(...jRes.statements);
        } catch (err) {
          handleDomainError(err);
        }
      }

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO linen_custom_orders (
              id, business_id, branch_id, order_no, order_category, customer_name, customer_phone,
              roll_id, sku_id, fabric_name, measurements_json, width_cm, drop_cm,
              fullness_ratio_bps, pleat_style, hem_allowance_cm, panels_count,
              required_metres_milli, estimated_yield_bps, quoted_total_minor, tax_minor,
              deposit_paid_minor, balance_due_minor, actual_material_cost_minor,
              actual_labour_cost_minor, actual_scrap_cost_minor, payment_method, due_date,
              status, deposit_journal_id, completion_journal_id, notes, created_by,
              idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            order.id,
            businessId,
            branchId,
            order.order_no,
            order.order_category,
            order.customer_name,
            order.customer_phone,
            order.roll_id,
            order.sku_id,
            order.fabric_name,
            JSON.stringify(order.measurements_json),
            order.width_cm,
            order.drop_cm,
            order.fullness_ratio_bps,
            order.pleat_style,
            order.hem_allowance_cm,
            order.panels_count,
            order.required_metres_milli,
            order.estimated_yield_bps,
            order.quoted_total_minor,
            order.tax_minor,
            order.deposit_paid_minor,
            order.balance_due_minor,
            order.actual_material_cost_minor,
            order.actual_labour_cost_minor,
            order.actual_scrap_cost_minor,
            order.payment_method,
            order.due_date,
            order.status,
            order.deposit_journal_id,
            order.completion_journal_id,
            order.notes,
            actor,
            scopedIdem,
            nowIso,
            nowIso
          )
      );

      const result = { ok: true, order };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'linen_custom_orders', order.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 8. Update Linen Custom Order status / record tailoring costs / complete + settle GL
    router.post('/api/v2/home-kitchen-furniture/custom-orders/:id/status', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const raw = await env.DB
        .prepare('SELECT * FROM linen_custom_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<Record<string, unknown>>();
      if (!raw) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Custom linen order not found.');
      const order = mapLinenOrderRow(raw);
      const requestedBranch = cleanText(body.branch_id, 48) || url.searchParams.get('branch_id') || order.branch_id;
      const branchId = resolveBranchId(ctx, requestedBranch);
      requirePermission(ctx, 'sales.create', branchId);
      if (order.branch_id !== branchId) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Custom linen order not found in this branch.');
      const scopedIdem = scopeHlkfIdempotencyKey(`linen-order-status:${params.id}`, branchId, idempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);
      if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_ORDER_STATUS', `Order is already ${order.status}.`);
      }

      const nextStatus = String(body.status || order.status).toUpperCase() as LinenCustomOrderStatus;
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const entryDate = cleanText(body.entry_date, 16) || todayIsoDate();

      const addDepositMinor = Math.max(0, Math.trunc(Number(body.deposit_add_minor || 0)));
      const matCost =
        body.actual_material_cost_minor !== undefined && body.actual_material_cost_minor !== null
          ? Math.max(0, Math.trunc(Number(body.actual_material_cost_minor)))
          : order.actual_material_cost_minor;
      const labCost =
        body.actual_labour_cost_minor !== undefined && body.actual_labour_cost_minor !== null
          ? Math.max(0, Math.trunc(Number(body.actual_labour_cost_minor)))
          : order.actual_labour_cost_minor;
      const scrapCost =
        body.actual_scrap_cost_minor !== undefined && body.actual_scrap_cost_minor !== null
          ? Math.max(0, Math.trunc(Number(body.actual_scrap_cost_minor)))
          : order.actual_scrap_cost_minor;

      const updatedDepositMinor = Math.min(order.quoted_total_minor, order.deposit_paid_minor + addDepositMinor);
      let balanceDueMinor = Math.max(0, order.quoted_total_minor - updatedDepositMinor);
      let depJournalId = order.deposit_journal_id;
      let cmpJournalId = order.completion_journal_id;
      const stmts: D1Statement[] = [];

      if (addDepositMinor > 0 && nextStatus !== 'COMPLETED') {
        try {
          const jInput = buildLinenCustomOrderDepositJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, order.branch_id),
            branch_id: order.branch_id,
            entry_date: entryDate,
            order: {
              ...order,
              deposit_paid_minor: addDepositMinor,
              payment_method: parsePaymentMethod(body.payment_method || order.payment_method),
            },
            created_by: actor,
          });
          // Ensure unique id if top-up deposit
          jInput.id = nextId('jrn_lcod');
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `${scopedIdem}:lco_adddep`
          );
          depJournalId = depJournalId || jRes.journal_id;
          stmts.push(...jRes.statements);
        } catch (err) {
          handleDomainError(err);
        }
      }

      if (nextStatus === 'COMPLETED') {
        await ensureHlkfCoaAccounts(env.DB, businessId);
        try {
          const jInput = buildLinenCustomOrderCompletionJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, order.branch_id),
            branch_id: order.branch_id,
            entry_date: entryDate,
            order: {
              ...order,
              actual_material_cost_minor: matCost,
            },
            final_payment_method: parsePaymentMethod(body.final_payment_method || order.payment_method),
            created_by: actor,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `${scopedIdem}:lco_cmp`
          );
          cmpJournalId = jRes.journal_id;
          stmts.push(...jRes.statements);
          balanceDueMinor = 0;
        } catch (err) {
          handleDomainError(err);
        }
      }

      const finalOrder: LinenCustomOrderRecord = {
        ...order,
        status: nextStatus,
        deposit_paid_minor: updatedDepositMinor,
        balance_due_minor: balanceDueMinor,
        actual_material_cost_minor: matCost,
        actual_labour_cost_minor: labCost,
        actual_scrap_cost_minor: scrapCost,
        deposit_journal_id: depJournalId,
        completion_journal_id: cmpJournalId,
        notes: cleanText(body.notes, 240) ?? order.notes,
        updated_at: nowIso,
      };

      stmts.push(
        env.DB
          .prepare(
            `UPDATE linen_custom_orders
             SET status = ?,
                 deposit_paid_minor = ?,
                 balance_due_minor = ?,
                 actual_material_cost_minor = ?,
                 actual_labour_cost_minor = ?,
                 actual_scrap_cost_minor = ?,
                 deposit_journal_id = ?,
                 completion_journal_id = ?,
                 notes = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            finalOrder.status,
            finalOrder.deposit_paid_minor,
            finalOrder.balance_due_minor,
            finalOrder.actual_material_cost_minor,
            finalOrder.actual_labour_cost_minor,
            finalOrder.actual_scrap_cost_minor,
            finalOrder.deposit_journal_id,
            finalOrder.completion_journal_id,
            finalOrder.notes,
            nowIso,
            businessId,
            order.id,
            branchId
          )
      );

      const result = { ok: true, order: finalOrder };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'linen_custom_orders', order.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // =========================================================================
    // KITCHEN: Component-Level Kitchen Sets & Breakage / Replacement Tracking
    // =========================================================================

    // 9. Create Kitchen Set with component-level stock & costing rollup
    router.post('/api/v2/home-kitchen-furniture/kitchen-sets', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdem = scopeHlkfIdempotencyKey('kitchen-set', branchId, idempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const name = cleanText(body.name, 140);
      const rawComponents = Array.isArray(body.components) ? body.components : [];
      if (!name || rawComponents.length === 0) {
        throw new GuardError(400, 'INVALID_KITCHEN_SET', 'name and at least one component are required.');
      }

      const skuRowsRes = await env.DB
        .prepare(
          `SELECT id, sku_code, name, unit, cost_price_minor, sell_price_minor
           FROM vendor_skus WHERE business_id = ? AND deleted_at IS NULL LIMIT 250`
        )
        .bind(businessId)
        .all<{
          id: string;
          sku_code: string;
          name: string;
          unit: string;
          cost_price_minor: number;
          sell_price_minor: number;
        }>()
        .catch(() => ({ results: [] }));
      const skuMap = new Map((skuRowsRes.results || []).map((s) => [s.id, s]));

      const setId = nextId('kset');
      const setCode = cleanText(body.set_code, 48) || genCode('KSET');
      const existingSetCode = await env.DB.prepare(
        'SELECT id, branch_id FROM kitchen_set_definitions WHERE business_id = ? AND set_code = ? LIMIT 1'
      ).bind(businessId, setCode).first<{ id: string; branch_id: string }>();
      if (existingSetCode) {
        throw new GuardError(409, 'SET_CODE_EXISTS', existingSetCode.branch_id === branchId
          ? 'Kitchen set code already exists in this branch.'
          : 'Kitchen set code is already in use by another branch.');
      }
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);

      let totalCompCostMinor = 0;
      let totalLooseRetailMinor = 0;
      const components: KitchenSetComponentRecord[] = rawComponents.map((raw, idx) => {
        const obj = raw as Record<string, unknown>;
        const compSkuId = cleanText(obj.component_sku_id, 64) || nextId('kcomp_sku');
        const matched = skuMap.get(compSkuId);
        const qtyPerSet = Math.max(0.001, Number(obj.qty_per_set || 1));
        const unitCostMinor =
          obj.unit_cost_minor !== undefined && obj.unit_cost_minor !== null
            ? Math.max(0, Math.trunc(Number(obj.unit_cost_minor)))
            : Math.max(0, Math.trunc(Number(matched?.cost_price_minor || 0)));
        const loosePriceMinor =
          obj.loose_sell_price_minor !== undefined && obj.loose_sell_price_minor !== null
            ? Math.max(0, Math.trunc(Number(obj.loose_sell_price_minor)))
            : Math.max(0, Math.trunc(Number(matched?.sell_price_minor || 0)));
        totalCompCostMinor += Math.round(qtyPerSet * unitCostMinor);
        totalLooseRetailMinor += Math.round(qtyPerSet * loosePriceMinor);

        return {
          id: nextId('ksc'),
          set_id: setId,
          business_id: businessId,
          line_no: idx + 1,
          component_sku_id: compSkuId,
          component_sku_code: cleanText(obj.component_sku_code, 64) || matched?.sku_code || null,
          component_name: cleanText(obj.component_name, 140) || matched?.name || `Component ${idx + 1}`,
          qty_per_set: qtyPerSet,
          unit: cleanText(obj.unit, 24) || matched?.unit || 'piece',
          unit_cost_minor: unitCostMinor,
          loose_sell_price_minor: loosePriceMinor,
          is_breakable: obj.is_breakable !== false,
          notes: cleanText(obj.notes, 160),
          created_at: nowIso,
        };
      });

      const kitchenSet: KitchenSetDefinitionRecord = {
        id: setId,
        business_id: businessId,
        branch_id: branchId,
        set_code: setCode,
        set_sku_id: cleanText(body.set_sku_id, 64),
        name,
        category_tag: cleanText(body.category_tag, 64) || 'Cookware & Dining Set',
        material: cleanText(body.material, 80),
        heat_compatibility: cleanText(body.heat_compatibility, 80),
        set_sell_price_minor: Math.max(0, Math.trunc(Number(body.set_sell_price_minor || 0))),
        total_component_cost_minor: totalCompCostMinor,
        total_loose_retail_minor: totalLooseRetailMinor,
        allow_loose_sale: body.allow_loose_sale !== false,
        assembled_stock_qty: Math.max(0, Number(body.assembled_stock_qty || 0)),
        active: true,
        notes: cleanText(body.notes, 240),
        created_by: actor,
        created_at: nowIso,
        updated_at: nowIso,
        components,
      };

      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO kitchen_set_definitions (
              id, business_id, branch_id, set_code, set_sku_id, name, category_tag,
              material, heat_compatibility, set_sell_price_minor, total_component_cost_minor,
              total_loose_retail_minor, allow_loose_sale, assembled_stock_qty, active,
              notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
          )
          .bind(
            kitchenSet.id,
            businessId,
            branchId,
            kitchenSet.set_code,
            kitchenSet.set_sku_id,
            kitchenSet.name,
            kitchenSet.category_tag,
            kitchenSet.material,
            kitchenSet.heat_compatibility,
            kitchenSet.set_sell_price_minor,
            kitchenSet.total_component_cost_minor,
            kitchenSet.total_loose_retail_minor,
            kitchenSet.allow_loose_sale ? 1 : 0,
            kitchenSet.assembled_stock_qty,
            kitchenSet.notes,
            actor,
            scopedIdem,
            nowIso,
            nowIso
          ),
      ];

      for (const comp of components) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO kitchen_set_components (
                id, set_id, business_id, line_no, component_sku_id, component_sku_code,
                component_name, qty_per_set, unit, unit_cost_minor, loose_sell_price_minor,
                is_breakable, notes, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              comp.id,
              comp.set_id,
              businessId,
              comp.line_no,
              comp.component_sku_id,
              comp.component_sku_code,
              comp.component_name,
              comp.qty_per_set,
              comp.unit,
              comp.unit_cost_minor,
              comp.loose_sell_price_minor,
              comp.is_breakable ? 1 : 0,
              comp.notes,
              nowIso
            )
        );
      }

      const result = { ok: true, kitchen_set: kitchenSet };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'kitchen_set_definitions', setId, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 10. Assemble or Disassemble Kitchen Set from/to component SKUs
    router.post('/api/v2/home-kitchen-furniture/kitchen-sets/:id/assemble', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const setRow = await env.DB
        .prepare('SELECT * FROM kitchen_set_definitions WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<Record<string, unknown>>();
      if (!setRow) throw new GuardError(404, 'KITCHEN_SET_NOT_FOUND', 'Kitchen set not found.');
      const requestedBranch = cleanText(body.branch_id, 48) || url.searchParams.get('branch_id') || String(setRow.branch_id || 'main');
      const branchId = resolveBranchId(ctx, requestedBranch);
      requirePermission(ctx, 'inventory.adjust', branchId);
      if (String(setRow.branch_id || 'main') !== branchId) {
        throw new GuardError(404, 'KITCHEN_SET_NOT_FOUND', 'Kitchen set not found in this branch.');
      }
      const action = String(body.action || 'ASSEMBLE').toUpperCase() === 'DISASSEMBLE' ? 'DISASSEMBLE' : 'ASSEMBLE';
      const scopedIdem = scopeHlkfIdempotencyKey(`kitchen-set-assemble:${params.id}:${action}`, branchId, idempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);

      const compsRes = await env.DB
        .prepare('SELECT * FROM kitchen_set_components WHERE business_id = ? AND set_id = ? ORDER BY line_no ASC LIMIT 80')
        .bind(businessId, params.id)
        .all<Record<string, unknown>>();
      const comps = compsRes.results || [];
      if (comps.length === 0) {
        throw new GuardError(400, 'EMPTY_SET', 'Kitchen set has no components.');
      }


      const qty = Math.max(1, Math.trunc(Number(body.qty || 1)));
      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const opDate = cleanText(body.date, 16) || todayIsoDate();
      const actor = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      if (action === 'DISASSEMBLE' && Number(setRow.assembled_stock_qty || 0) < qty) {
        throw new GuardError(409, 'INSUFFICIENT_ASSEMBLED_SETS', 'Not enough assembled sets to unpack.');
      }

      const stmts: D1Statement[] = [];
      let totalComponentValueMinor = 0;

      const componentOperations = comps.map((component) => ({
        skuId: String(component.component_sku_id),
        qty: Math.round(Number(component.qty_per_set || 1) * qty * 1000) / 1000,
        issueId: `${params.id}:${scopedIdem}`,
      }));
      const componentReceipts = comps.map((component) => ({
        skuId: String(component.component_sku_id),
        qty: Math.round(Number(component.qty_per_set || 1) * qty * 1000) / 1000,
        unitCostMinor: Number(component.unit_cost_minor || 0),
        receiptId: `${params.id}:${scopedIdem}`,
        sourceType: 'KIT_DISASSEMBLY',
      }));

      try {
        if (action === 'ASSEMBLE') {
          const issued = await issueSkuStockForOperations(env.DB, {
            businessId,
            branchId,
            warehouseId,
            issueDate: opDate,
            actorUid: actor,
            nowIso,
            operations: componentOperations,
          });
          totalComponentValueMinor += issued.results.reduce(
            (sum, result) => sum + Number(result.total_cost_minor || 0),
            0
          );
          stmts.push(...issued.persist_statements);
        } else {
          const received = await receiveSkuStockForOperationsBatch(env.DB, {
            businessId,
            branchId,
            warehouseId,
            receiptDate: opDate,
            actorUid: actor,
            nowIso,
            receipts: componentReceipts,
          });
          totalComponentValueMinor += componentReceipts.reduce(
            (sum, receipt) => sum + Math.round(receipt.qty * receipt.unitCostMinor),
            0
          );
          stmts.push(...received.persist_statements);
        }
      } catch (err) {
        handleDomainError(err);
      }

      const delta = action === 'ASSEMBLE' ? qty : -qty;
      const nextAssembled = Math.max(0, Number(setRow.assembled_stock_qty || 0) + delta);
      stmts.push(
        env.DB
          .prepare(
            `UPDATE kitchen_set_definitions
             SET assembled_stock_qty = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(nextAssembled, nowIso, businessId, params.id, branchId)
      );

      const result = {
        ok: true,
        set_id: params.id,
        action,
        qty,
        assembled_stock_qty: nextAssembled,
        component_value_minor: totalComponentValueMinor,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'kitchen_set_definitions', params.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 11. Kitchen Breakage & Replacement Tracking (WRITE_OFF, STOCK_REPLACEMENT, SUPPLIER_CLAIM)
    router.post('/api/v2/home-kitchen-furniture/kitchen-breakage', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdem = scopeHlkfIdempotencyKey('kitchen-breakage', branchId, idempotencyKey);
      const setId = cleanText(body.set_id, 64);
      if (setId) {
        const setRow = await env.DB.prepare(
          'SELECT id FROM kitchen_set_definitions WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'
        ).bind(businessId, setId, branchId).first<{ id: string }>();
        if (!setRow) throw new GuardError(404, 'KITCHEN_SET_NOT_FOUND', 'Kitchen set not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);
      const logNo = cleanText(body.log_no, 48) || genCode('BRK');
      if (body.log_no) {
        const existingLog = await env.DB.prepare(
          'SELECT id, branch_id FROM kitchen_breakage_logs WHERE business_id = ? AND log_no = ? LIMIT 1'
        ).bind(businessId, logNo).first<{ id: string; branch_id: string }>();
        if (existingLog) {
          throw new GuardError(409, 'BREAKAGE_LOG_EXISTS', existingLog.branch_id === branchId
            ? 'Breakage log number already exists in this branch.'
            : 'Breakage log number is already in use by another branch.');
        }
      }

      await ensureHlkfCoaAccounts(env.DB, businessId);
      const actor = effectiveActorUid(ctx);
      const allPolicies = await ensureHlkfPolicySeeds(env.DB, businessId, actor);
      const policies = allPolicies.filter((rule) => rule.branch_id === branchId || rule.branch_id === 'main' || rule.branch_id === '*');

      const componentSkuId = cleanText(body.component_sku_id, 64);
      const itemName = cleanText(body.item_name, 140);
      const qtyBroken = Number(body.qty_broken || 0);
      if (!componentSkuId || !itemName || !Number.isFinite(qtyBroken) || qtyBroken <= 0) {
        throw new GuardError(400, 'INVALID_BREAKAGE', 'component_sku_id, item_name, and qty_broken (> 0) are required.');
      }

      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const incidentDate = cleanText(body.incident_date, 16) || todayIsoDate();
      const reasonRaw = String(body.reason || 'SHOWROOM_HANDLING').toUpperCase();
      const reason: KitchenBreakageReason =
        reasonRaw === 'TRANSIT_DAMAGE' ||
        reasonRaw === 'CUSTOMER_RETURN_DEFECT' ||
        reasonRaw === 'SUPPLIER_DEFECT'
          ? (reasonRaw as KitchenBreakageReason)
          : 'SHOWROOM_HANDLING';
      const resRaw = String(body.resolution_action || 'WRITE_OFF').toUpperCase();
      const resolutionAction: KitchenBreakageResolution =
        resRaw === 'STOCK_REPLACEMENT' || resRaw === 'SUPPLIER_CLAIM'
          ? (resRaw as KitchenBreakageResolution)
          : 'WRITE_OFF';

      const nowIso = new Date().toISOString();
      const logId = nextId('kbrk');
      const stmts: D1Statement[] = [];

      // Check if broken SKU has tracked stock in vendor_stock_levels
      const stockRow = await env.DB
        .prepare(
          `SELECT qty FROM vendor_stock_levels
           WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL LIMIT 1`
        )
        .bind(businessId, componentSkuId, branchId, warehouseId)
        .first<{ qty: number }>()
        .catch(() => null);

      let unitCostMinor = Math.max(0, Math.trunc(Number(body.unit_cost_minor || 0)));
      let totalCostMinor = Math.round(qtyBroken * unitCostMinor);

      if (stockRow && Number(stockRow.qty || 0) >= qtyBroken) {
        try {
          const iss = await issueSkuStockForOperation(env.DB, {
            businessId,
            branchId,
            warehouseId,
            skuId: componentSkuId,
            qty: qtyBroken,
            issueDate: incidentDate,
            issueId: logId,
            actorUid: actor,
            nowIso,
          });
          stmts.push(...iss.persist_statements);
          if (iss.total_cost_minor > 0) {
            totalCostMinor = iss.total_cost_minor;
            unitCostMinor = iss.unit_cost_minor;
          }
        } catch (err) {
          handleDomainError(err);
        }
      }

      const replacementSkuId = cleanText(body.replacement_sku_id, 64);
      const replacementQty = Math.max(0, Number(body.replacement_qty || 0));
      if (
        resolutionAction === 'STOCK_REPLACEMENT' &&
        replacementSkuId &&
        replacementQty > 0 &&
        replacementSkuId !== componentSkuId
      ) {
        const repStock = await env.DB
          .prepare(
            `SELECT qty FROM vendor_stock_levels
             WHERE business_id = ? AND sku_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL LIMIT 1`
          )
          .bind(businessId, replacementSkuId, branchId, warehouseId)
          .first<{ qty: number }>()
          .catch(() => null);
        if (repStock && Number(repStock.qty || 0) >= replacementQty) {
          try {
            const repIss = await issueSkuStockForOperation(env.DB, {
              businessId,
              branchId,
              warehouseId,
              skuId: replacementSkuId,
              qty: replacementQty,
              issueDate: incidentDate,
              issueId: `${logId}_rep`,
              actorUid: actor,
              nowIso,
            });
            stmts.push(...repIss.persist_statements);
          } catch (err) {
            handleDomainError(err);
          }
        }
      }

      if (totalCostMinor <= 0) {
        const skuCostRow = await env.DB
          .prepare('SELECT cost_price_minor FROM vendor_skus WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, componentSkuId)
          .first<{ cost_price_minor: number }>()
          .catch(() => null);
        unitCostMinor = Math.max(100, Math.trunc(Number(skuCostRow?.cost_price_minor || 0)));
        totalCostMinor = Math.round(qtyBroken * unitCostMinor);
      }

      const thresholdRule = resolveEffectiveHlkfPolicy(policies, {
        branch_id: branchId,
        rule_key: 'BREAKAGE_APPROVAL_THRESHOLD_MINOR',
        as_of_date: incidentDate,
      });
      const thresholdMinor = thresholdRule ? thresholdRule.value_int : 1_000_000;
      const requiresReview = totalCostMinor > thresholdMinor;

      let journalId: string;
      try {
        const jInput = buildKitchenBreakageJournal({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          branch_id: branchId,
          entry_date: incidentDate,
          log_id: logId,
          log_no: logNo,
          item_name: itemName,
          resolution_action: resolutionAction,
          total_cost_minor: totalCostMinor,
          created_by: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `${scopedIdem}:kbrk`
        );
        journalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        handleDomainError(err);
      }

      const log: KitchenBreakageLogRecord = {
        id: logId,
        business_id: businessId,
        branch_id: branchId,
        warehouse_id: warehouseId,
        log_no: logNo,
        set_id: setId,
        component_sku_id: componentSkuId,
        item_name: itemName,
        qty_broken: qtyBroken,
        reason,
        resolution_action: resolutionAction,
        replacement_sku_id: replacementSkuId,
        replacement_qty: replacementQty,
        unit_cost_minor: unitCostMinor,
        total_cost_minor: totalCostMinor,
        requires_manager_review: requiresReview,
        incident_date: incidentDate,
        reported_by: cleanText(body.reported_by, 100) || actor,
        journal_id: journalId,
        notes: cleanText(body.notes, 240),
        created_at: nowIso,
      };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO kitchen_breakage_logs (
              id, business_id, branch_id, warehouse_id, log_no, set_id, component_sku_id,
              item_name, qty_broken, reason, resolution_action, replacement_sku_id,
              replacement_qty, unit_cost_minor, total_cost_minor, requires_manager_review,
              incident_date, reported_by, journal_id, notes, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            log.id,
            businessId,
            branchId,
            warehouseId,
            log.log_no,
            log.set_id,
            log.component_sku_id,
            log.item_name,
            log.qty_broken,
            log.reason,
            log.resolution_action,
            log.replacement_sku_id,
            log.replacement_qty,
            log.unit_cost_minor,
            log.total_cost_minor,
            log.requires_manager_review ? 1 : 0,
            log.incident_date,
            log.reported_by,
            log.journal_id,
            log.notes,
            scopedIdem,
            nowIso
          )
      );

      const result = { ok: true, breakage_log: log };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'kitchen_breakage_logs', log.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // =========================================================================
    // FURNITURE: Custom Manufacturing (BOM + WIP + Job Costing + Delivery + Warranty)
    // =========================================================================

    // 12. Create Custom Furniture Manufacturing Order (auto-provisions BOM + Production Order + Project Job + Deposit GL)
    router.post('/api/v2/home-kitchen-furniture/furniture-orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdem = scopeHlkfIdempotencyKey('furniture-order', branchId, idempotencyKey);
      await ensureHlkfCoaAccounts(env.DB, businessId);
      const actor = effectiveActorUid(ctx);
      const allPolicies = await ensureHlkfPolicySeeds(env.DB, businessId, actor);
      const policies = allPolicies.filter((rule) => rule.branch_id === branchId || rule.branch_id === 'main' || rule.branch_id === '*');

      const customerName = cleanText(body.customer_name, 120);
      const pieceName = cleanText(body.piece_name, 140);
      const primaryMaterial = cleanText(body.primary_material, 80) || 'Mvule Hardwood';
      const finishOption = cleanText(body.finish_option, 80) || 'Natural Matte';
      const quotedPriceMinor = Math.max(0, Math.trunc(Number(body.quoted_price_minor || 0)));

      if (!customerName || !pieceName || quotedPriceMinor <= 0) {
        throw new GuardError(
          400,
          'INVALID_FURNITURE_ORDER',
          'customer_name, piece_name, and quoted_price_minor (> 0) are required.'
        );
      }

      const asOf = cleanText(body.order_date, 16) || todayIsoDate();
      const warrantyRule = resolveEffectiveHlkfPolicy(policies, {
        branch_id: branchId,
        rule_key: 'FURNITURE_WARRANTY_DEFAULT_MONTHS',
        as_of_date: asOf,
      });
      const taxRule = resolveEffectiveHlkfPolicy(policies, {
        branch_id: branchId,
        rule_key: 'CUSTOM_ORDER_TAX_RATE_BPS',
        as_of_date: asOf,
      });

      const qty = Math.max(1, Number(body.qty || 1));
      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      const installationFeeMinor = Math.max(0, Math.trunc(Number(body.installation_fee_minor || 0)));
      const grossTotalMinor = quotedPriceMinor + installationFeeMinor;
      const taxRateBps = taxRule ? taxRule.value_int : 0;
      const taxMinor =
        body.tax_minor !== undefined && body.tax_minor !== null
          ? Math.max(0, Math.trunc(Number(body.tax_minor)))
          : taxRateBps > 0
            ? Math.round((grossTotalMinor * taxRateBps) / (10_000 + taxRateBps))
            : 0;
      const depositMinor = Math.max(0, Math.min(grossTotalMinor, Math.trunc(Number(body.deposit_paid_minor || 0))));
      const balanceDueMinor = Math.max(0, grossTotalMinor - depositMinor);
      const warrantyMonths = Math.max(
        1,
        Math.trunc(
          Number(
            body.warranty_months ?? (warrantyRule ? warrantyRule.value_int : 12)
          )
        )
      );
      const paymentMethod = parsePaymentMethod(body.payment_method);

      const orderId = nextId('furn');
      const orderNo = cleanText(body.order_no, 48) || genCode('FRN');
      const finishedSkuId = cleanText(body.finished_sku_id, 64) || `sku_${orderId}`;
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, branchId);
      const stmts: D1Statement[] = [];

      // Prepare BOM + Production Order + Project Job Costing linkage
      let bomId = cleanText(body.bom_id, 64);
      if (bomId) {
        const existingBom = await env.DB.prepare(
          'SELECT id FROM bill_of_materials WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1'
        ).bind(businessId, bomId, branchId).first<{ id: string }>();
        if (!existingBom) throw new GuardError(404, 'BOM_NOT_FOUND', 'Bill of materials not found in this branch.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);
      if (body.order_no) {
        const existingOrder = await env.DB.prepare(
          'SELECT id, branch_id FROM furniture_custom_orders WHERE business_id = ? AND order_no = ? LIMIT 1'
        ).bind(businessId, orderNo).first<{ id: string; branch_id: string }>();
        if (existingOrder) {
          throw new GuardError(409, 'FURNITURE_ORDER_EXISTS', existingOrder.branch_id === branchId
            ? 'Furniture order number already exists in this branch.'
            : 'Furniture order number is already in use by another branch.');
        }
      }
      let prodOrderId: string | null = null;
      const projectId = nextId('proj');
      const projectCode = `PRJ-${orderNo}`;
      let stdCostTotalMinor = Math.max(0, Math.trunc(Number(body.std_cost_minor || 0)));
      let stdMatTotal = Math.max(0, Math.trunc(Number(body.std_material_minor || 0)));
      let stdLabTotal = Math.max(0, Math.trunc(Number(body.std_labour_minor || 0)));
      let stdOhTotal = Math.max(0, Math.trunc(Number(body.std_overhead_minor || 0)));

      const rawMaterials = Array.isArray(body.materials) ? body.materials : [];
      const bomComponents =
        rawMaterials.length > 0
          ? rawMaterials.map((m, idx) => {
              const obj = m as Record<string, unknown>;
              const matSkuId = cleanText(obj.material_sku_id, 64) || `raw_${orderId}_${idx + 1}`;
              const qtyMilli = Math.max(100, Math.trunc(Number(obj.qty_per_batch_milli || Number(obj.qty || 1) * 1000)));
              return {
                material_sku_id: matSkuId,
                material_sku_code: cleanText(obj.material_sku_code, 64) || matSkuId,
                material_sku_name: cleanText(obj.material_sku_name, 140) || `${primaryMaterial} Material ${idx + 1}`,
                unit: cleanText(obj.unit, 24) || 'unit',
                qty_per_batch_milli: qtyMilli,
                scrap_bps: Math.max(0, Math.min(3000, Math.trunc(Number(obj.scrap_bps || 500)))),
                std_unit_cost_minor: Math.max(0, Math.trunc(Number(obj.std_unit_cost_minor || 0))),
              };
            })
          : [
              {
                material_sku_id: `mat_${orderId}`,
                material_sku_code: `MAT-${orderNo}`,
                material_sku_name: `${primaryMaterial} + ${finishOption} Kit`,
                unit: 'set',
                qty_per_batch_milli: 1000,
                scrap_bps: 0,
                std_unit_cost_minor: stdMatTotal > 0 ? Math.round(stdMatTotal / qty) : Math.round(quotedPriceMinor * 0.4),
              },
            ];

      const rawOps = Array.isArray(body.operations) ? body.operations : [];
      const bomOperations =
        rawOps.length > 0
          ? rawOps.map((o, idx) => {
              const obj = o as Record<string, unknown>;
              return {
                operation_name: cleanText(obj.operation_name, 100) || `Workshop Stage ${idx + 1}`,
                work_centre: cleanText(obj.work_centre, 64) || 'CARPENTRY',
                std_hours_milli: Math.max(0, Math.trunc(Number(obj.std_hours_milli || 4000))),
                labour_rate_minor_per_hr: Math.max(0, Math.trunc(Number(obj.labour_rate_minor_per_hr || 50000))),
                machine_rate_minor_per_hr: Math.max(0, Math.trunc(Number(obj.machine_rate_minor_per_hr || 0))),
                overhead_bps: Math.max(0, Math.trunc(Number(obj.overhead_bps || 0))),
              };
            })
          : [
              {
                operation_name: 'Timber Cutting, Joinery & Finishing',
                work_centre: 'CARPENTRY_FINISHING',
                std_hours_milli: 8000,
                labour_rate_minor_per_hr:
                  stdLabTotal > 0 ? Math.round(stdLabTotal / (8 * qty)) : Math.round((quotedPriceMinor * 0.15) / 8),
                machine_rate_minor_per_hr: 0,
                overhead_bps: stdOhTotal > 0 && stdLabTotal > 0 ? Math.round((stdOhTotal * 10_000) / stdLabTotal) : 1000,
              },
            ];

      const stdBatchCosts = computeBomStandardCosts({
        components: bomComponents,
        operations: bomOperations,
        defaultOverheadRateBps: 0,
      });

      if (!bomId) {
        bomId = nextId('bom');
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO bill_of_materials (
                id, business_id, branch_id, bom_code, name, finished_sku_id,
                finished_sku_code, finished_sku_name, revision, output_qty, output_unit,
                std_batch_cost_minor, std_labour_cost_minor, std_overhead_cost_minor,
                effective_from, effective_to, verification_status, status, notes,
                created_by, idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 'unit', ?, ?, ?, ?, NULL, 'VERIFIED', 'ACTIVE', ?, ?, ?, ?, ?)`
            )
            .bind(
              bomId,
              businessId,
              branchId,
              `BOM-${orderNo}`,
              `${pieceName} (${primaryMaterial})`,
              finishedSkuId,
              orderNo,
              pieceName,
              stdBatchCosts.std_batch_cost_minor,
              stdBatchCosts.std_labour_cost_minor,
              stdBatchCosts.std_overhead_cost_minor,
              asOf,
              `Auto-created BOM for furniture order ${orderNo}`,
              actor,
              `${scopedIdem}:bom`,
              nowIso,
              nowIso
            )
        );
        bomComponents.forEach((c, idx) => {
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO bom_components (
                  id, bom_id, business_id, line_no, material_sku_id, material_sku_code,
                  material_sku_name, unit, qty_per_batch_milli, scrap_bps, std_unit_cost_minor,
                  is_optional, notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`
              )
              .bind(
                nextId('bomc'),
                bomId,
                businessId,
                idx + 1,
                c.material_sku_id,
                c.material_sku_code,
                c.material_sku_name,
                c.unit,
                c.qty_per_batch_milli,
                c.scrap_bps,
                c.std_unit_cost_minor,
                nowIso
              )
          );
        });
        bomOperations.forEach((op, idx) => {
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO bom_operations (
                  id, bom_id, business_id, seq_no, operation_name, work_centre,
                  std_hours_milli, labour_rate_minor_per_hr, machine_rate_minor_per_hr,
                  overhead_bps, notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
              )
              .bind(
                nextId('bomo'),
                bomId,
                businessId,
                idx + 1,
                op.operation_name,
                op.work_centre,
                op.std_hours_milli,
                op.labour_rate_minor_per_hr,
                op.machine_rate_minor_per_hr,
                op.overhead_bps,
                nowIso
              )
          );
        });
      }

      const explosion = explodeBomRequirements({
        bom: {
          output_qty: 1,
          std_labour_cost_minor: stdBatchCosts.std_labour_cost_minor,
          std_overhead_cost_minor: stdBatchCosts.std_overhead_cost_minor,
        },
        components: bomComponents,
        operations: bomOperations,
        planned_qty: qty,
      });

      if (stdMatTotal === 0) stdMatTotal = explosion.std_material_minor;
      if (stdLabTotal === 0) stdLabTotal = explosion.std_labour_minor;
      if (stdOhTotal === 0) stdOhTotal = explosion.std_overhead_minor;
      if (stdCostTotalMinor === 0) stdCostTotalMinor = stdMatTotal + stdLabTotal + stdOhTotal;

      // Create Job Costing project
      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO projects (
              id, business_id, legal_entity_id, branch_id, project_code, name,
              customer_id, customer_name, vertical_tag, billing_type, status,
              start_date, target_end_date, contract_revenue_minor,
              budget_material_minor, budget_labour_minor, budget_subcontract_minor,
              budget_overhead_minor, budget_total_cost_minor,
              wip_account_code, cogs_account_code, revenue_account_code,
              notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Furniture', 'FIXED_PRICE', 'ACTIVE', ?, ?, ?, ?, ?, 0, ?, ?, '1345', '5010', '4020', ?, ?, ?, ?, ?)`
          )
          .bind(
            projectId,
            businessId,
            legalEntityId,
            branchId,
            projectCode,
            `${pieceName} — ${customerName}`,
            cleanText(body.customer_id, 64),
            customerName,
            asOf,
            cleanText(body.due_date, 16),
            grossTotalMinor - taxMinor,
            stdMatTotal,
            stdLabTotal,
            stdOhTotal,
            stdCostTotalMinor,
            `Furniture job costing for ${orderNo}`,
            actor,
            `${scopedIdem}:proj`,
            nowIso,
            nowIso
          )
      );

      // Create BOM Production Order linked to Project
      prodOrderId = nextId('po_mfg');
      const prodOrderNo = `PO-${orderNo}`;
      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO production_orders (
              id, business_id, branch_id, warehouse_id, order_no, bom_id,
              finished_sku_id, finished_sku_code, finished_sku_name, project_id,
              order_date, start_date, due_date, status, planned_qty,
              std_material_minor, std_labour_minor, std_overhead_minor,
              notes, created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'RELEASED', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            prodOrderId,
            businessId,
            branchId,
            warehouseId,
            prodOrderNo,
            bomId,
            finishedSkuId,
            orderNo,
            pieceName,
            projectId,
            asOf,
            asOf,
            cleanText(body.due_date, 16),
            qty,
            stdMatTotal,
            stdLabTotal,
            stdOhTotal,
            `Custom furniture manufacturing ${orderNo}`,
            actor,
            `${scopedIdem}:prod_ord`,
            nowIso,
            nowIso
          )
      );

      for (const ln of explosion.lines) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO production_order_materials (
                id, production_order_id, business_id, branch_id, warehouse_id,
                material_sku_id, material_sku_code, material_sku_name,
                required_qty, std_unit_cost_minor, std_total_minor, updated_at, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              nextId('pom'),
              prodOrderId,
              businessId,
              branchId,
              warehouseId,
              ln.material_sku_id,
              ln.material_sku_code,
              ln.material_sku_name,
              ln.required_qty,
              ln.std_unit_cost_minor,
              ln.std_total_minor,
              nowIso,
              nowIso
            )
        );
      }

      const initialStage: FurnitureStage = depositMinor > 0 ? 'DEPOSIT_PAID' : 'DESIGN_QUOTE';
      const customSpecs =
        body.custom_specs_json && typeof body.custom_specs_json === 'object' && !Array.isArray(body.custom_specs_json)
          ? (body.custom_specs_json as Record<string, string | number | boolean>)
          : {};

      const furnOrder: FurnitureCustomOrderRecord = {
        id: orderId,
        business_id: businessId,
        branch_id: branchId,
        warehouse_id: warehouseId,
        order_no: orderNo,
        customer_id: cleanText(body.customer_id, 64),
        customer_name: customerName,
        customer_phone: cleanText(body.customer_phone, 32),
        piece_name: pieceName,
        piece_category: cleanText(body.piece_category, 64) || 'Sofa / Lounge',
        finished_sku_id: finishedSkuId,
        bom_id: bomId,
        production_order_id: prodOrderId,
        project_id: projectId,
        dimensions_label: cleanText(body.dimensions_label, 80),
        primary_material: primaryMaterial,
        finish_option: finishOption,
        upholstery_option: cleanText(body.upholstery_option, 80),
        upholstery_colour: cleanText(body.upholstery_colour, 64),
        custom_specs_json: customSpecs,
        qty,
        quoted_price_minor: quotedPriceMinor,
        installation_fee_minor: installationFeeMinor,
        tax_minor: taxMinor,
        deposit_paid_minor: depositMinor,
        balance_due_minor: balanceDueMinor,
        payment_method: paymentMethod,
        stage: initialStage,
        std_cost_minor: stdCostTotalMinor,
        actual_material_minor: 0,
        actual_labour_minor: 0,
        actual_overhead_minor: 0,
        total_variance_minor: 0,
        due_date: cleanText(body.due_date, 16),
        scheduled_delivery_date: cleanText(body.scheduled_delivery_date, 16),
        delivery_time_slot: cleanText(body.delivery_time_slot, 48),
        delivery_address: cleanText(body.delivery_address, 200),
        installer_crew_name: cleanText(body.installer_crew_name, 100),
        installer_phone: cleanText(body.installer_phone, 32),
        vehicle_reg: cleanText(body.vehicle_reg, 32),
        installation_required: body.installation_required !== false,
        installed_at: null,
        pod_signed_by: null,
        delivery_notes: null,
        warranty_months: warrantyMonths,
        warranty_start_date: null,
        warranty_end_date: null,
        warranty_terms: cleanText(body.warranty_terms, 240) || 'Structural timber joinery, frame & hardware warranty.',
        warranty_status: 'PENDING',
        warranty_registration_id: null,
        deposit_journal_id: null,
        completion_journal_id: null,
        notes: cleanText(body.notes, 240),
        created_by: actor,
        created_at: nowIso,
        updated_at: nowIso,
      };

      if (depositMinor > 0) {
        try {
          const jInput = buildFurnitureDepositJournal({
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: branchId,
            entry_date: asOf,
            order: furnOrder,
            created_by: actor,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            jInput,
            `${scopedIdem}:furn_dep`
          );
          furnOrder.deposit_journal_id = jRes.journal_id;
          stmts.push(...jRes.statements);
        } catch (err) {
          handleDomainError(err);
        }
      }

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO furniture_custom_orders (
              id, business_id, branch_id, warehouse_id, order_no, customer_id, customer_name, customer_phone,
              piece_name, piece_category, finished_sku_id, bom_id, production_order_id, project_id,
              dimensions_label, primary_material, finish_option, upholstery_option, upholstery_colour,
              custom_specs_json, qty, quoted_price_minor, installation_fee_minor, tax_minor,
              deposit_paid_minor, balance_due_minor, payment_method, stage, std_cost_minor,
              due_date, scheduled_delivery_date, delivery_time_slot, delivery_address,
              installer_crew_name, installer_phone, vehicle_reg, installation_required,
              warranty_months, warranty_terms, warranty_status, deposit_journal_id, notes,
              created_by, idempotency_key, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            furnOrder.id,
            businessId,
            branchId,
            warehouseId,
            furnOrder.order_no,
            furnOrder.customer_id,
            furnOrder.customer_name,
            furnOrder.customer_phone,
            furnOrder.piece_name,
            furnOrder.piece_category,
            furnOrder.finished_sku_id,
            furnOrder.bom_id,
            furnOrder.production_order_id,
            furnOrder.project_id,
            furnOrder.dimensions_label,
            furnOrder.primary_material,
            furnOrder.finish_option,
            furnOrder.upholstery_option,
            furnOrder.upholstery_colour,
            JSON.stringify(furnOrder.custom_specs_json),
            furnOrder.qty,
            furnOrder.quoted_price_minor,
            furnOrder.installation_fee_minor,
            furnOrder.tax_minor,
            furnOrder.deposit_paid_minor,
            furnOrder.balance_due_minor,
            furnOrder.payment_method,
            furnOrder.stage,
            furnOrder.std_cost_minor,
            furnOrder.due_date,
            furnOrder.scheduled_delivery_date,
            furnOrder.delivery_time_slot,
            furnOrder.delivery_address,
            furnOrder.installer_crew_name,
            furnOrder.installer_phone,
            furnOrder.vehicle_reg,
            furnOrder.installation_required ? 1 : 0,
            furnOrder.warranty_months,
            furnOrder.warranty_terms,
            furnOrder.deposit_journal_id,
            furnOrder.notes,
            actor,
            scopedIdem,
            nowIso,
            nowIso
          ),
        env.DB
          .prepare(
            `INSERT INTO furniture_stage_logs (
              id, furniture_order_id, business_id, branch_id, from_stage, to_stage,
              work_date, assigned_staff, hours_milli, labour_cost_minor, material_cost_minor,
              overhead_cost_minor, notes, journal_id, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?)`
          )
          .bind(
            nextId('fstg'),
            furnOrder.id,
            businessId,
            branchId,
            furnOrder.stage,
            asOf,
            actor,
            `Order opened (${furnOrder.primary_material} / ${furnOrder.finish_option})`,
            furnOrder.deposit_journal_id,
            actor,
            `${scopedIdem}:stg0`,
            nowIso
          )
      );

      const result = { ok: true, furniture_order: furnOrder };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'furniture_custom_orders', furnOrder.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // 13. Advance Furniture Production Stage + Issue Materials to WIP (1345) & Log Labour/Overhead to WIP
    router.post('/api/v2/home-kitchen-furniture/furniture-orders/:id/stage', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const raw = await env.DB
        .prepare('SELECT * FROM furniture_custom_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<Record<string, unknown>>();
      if (!raw) throw new GuardError(404, 'FURNITURE_ORDER_NOT_FOUND', 'Furniture order not found.');
      const order = mapFurnitureOrderRow(raw);
      const requestedBranch = cleanText(body.branch_id, 48) || url.searchParams.get('branch_id') || order.branch_id;
      const branchId = resolveBranchId(ctx, requestedBranch);
      requirePermission(ctx, 'inventory.adjust', branchId);
      if (order.branch_id !== branchId) throw new GuardError(404, 'FURNITURE_ORDER_NOT_FOUND', 'Furniture order not found in this branch.');
      if (order.production_order_id) {
        const po = await env.DB.prepare('SELECT id FROM production_orders WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, order.production_order_id, branchId).first<{ id: string }>();
        if (!po) throw new GuardError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Linked production order not found in this branch.');
      }
      if (order.project_id) {
        const project = await env.DB.prepare('SELECT id FROM projects WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, order.project_id, branchId).first<{ id: string }>();
        if (!project) throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Linked project not found in this branch.');
      }
      const scopedIdem = scopeHlkfIdempotencyKey(`furniture-stage:${params.id}`, branchId, idempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);
      if (order.stage === 'INSTALLED_COMPLETED' || order.stage === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_STAGE', `Cannot modify stage on ${order.stage} furniture order.`);
      }

      await ensureHlkfCoaAccounts(env.DB, businessId);
      const actor = effectiveActorUid(ctx);
      const workDate = cleanText(body.work_date, 16) || todayIsoDate();
      const periodYm = periodYmFromDate(workDate);
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, order.branch_id);
      const nextStage = String(body.to_stage || order.stage).toUpperCase() as FurnitureStage;

      let matCostMinor = Math.max(0, Math.trunc(Number(body.material_cost_minor || 0)));
      const hoursMilli = Math.max(0, Math.trunc(Number(body.hours_milli || 0)));
      const hourlyRateMinor = Math.max(0, Math.trunc(Number(body.hourly_rate_minor || 0)));
      const explicitLabourMinor = Math.max(0, Math.trunc(Number(body.labour_cost_minor || 0)));
      const labourCostMinor =
        explicitLabourMinor > 0
          ? explicitLabourMinor
          : hoursMilli > 0 && hourlyRateMinor > 0
            ? Math.round((hoursMilli * hourlyRateMinor) / 1000)
            : 0;
      const overheadCostMinor = Math.max(0, Math.trunc(Number(body.overhead_cost_minor || 0)));
      const assignedStaff = cleanText(body.assigned_staff, 100) || 'Workshop Joiner';

      const stmts: D1Statement[] = [];
      let stageJournalId: string | null = null;

      // Material issuance (stocked SKUs or workshop timber/upholstery charge to WIP 1345)
      const matLines = Array.isArray(body.materials_used) ? body.materials_used : [];
      if (matLines.length > 0) {
        let computedLineMatMinor = 0;
        const materialPlans = matLines.map((raw, index) => {
          const obj = raw as Record<string, unknown>;
          return {
            index,
            skuId: cleanText(obj.material_sku_id, 64),
            qty: Math.max(0.001, Number(obj.qty || 1)),
            lineCostMinor: Math.max(0, Math.trunc(Number(obj.total_cost_minor || 0))),
            unitCostMinor: Math.max(0, Math.trunc(Number(obj.unit_cost_minor || 0))),
          };
        });
        const stockSkuIds = [...new Set(
          materialPlans.map((plan) => plan.skuId).filter((skuId): skuId is string => Boolean(skuId))
        )];
        const stockBySku = new Map<string, number>();
        for (let offset = 0; offset < stockSkuIds.length; offset += 80) {
          const skuChunk = stockSkuIds.slice(offset, offset + 80);
          const stockRes = await env.DB
            .prepare(
              `SELECT sku_id, qty FROM vendor_stock_levels
               WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
                 AND deleted_at IS NULL
                 AND sku_id IN (${skuChunk.map(() => '?').join(', ')})`
            )
            .bind(businessId, order.branch_id, order.warehouse_id, ...skuChunk)
            .all<{ sku_id: string; qty: number }>()
            .catch(() => ({ results: [] as Array<{ sku_id: string; qty: number }> }));
          for (const row of stockRes.results || []) {
            stockBySku.set(row.sku_id, Number(row.qty || 0));
          }
        }

        const issueCandidates = materialPlans.filter(
          (plan) =>
            plan.skuId &&
            stockBySku.has(plan.skuId) &&
            Number(stockBySku.get(plan.skuId) || 0) >= plan.qty
        );
        const issueResultsByPlanIndex = new Map<number, {
          sku_id: string;
          total_cost_minor: number;
          unit_cost_minor: number;
          qty_remaining: number;
        }>();
        if (issueCandidates.length > 0) {
          const issueBatch = await issueSkuStockForOperations(env.DB, {
            businessId,
            branchId: order.branch_id,
            warehouseId: order.warehouse_id,
            issueDate: workDate,
            actorUid: actor,
            nowIso,
            operations: issueCandidates.map((plan) => ({
              skuId: plan.skuId!,
              qty: plan.qty,
              issueId: `${order.id}:${scopedIdem}`,
            })),
          });
          stmts.push(...issueBatch.persist_statements);
          issueCandidates.forEach((plan, index) => {
            issueResultsByPlanIndex.set(plan.index, issueBatch.results[index]);
          });
        }

        for (const plan of materialPlans) {
          let lineCostMinor = plan.lineCostMinor;
          const issued = issueResultsByPlanIndex.get(plan.index);
          if (issued && issued.total_cost_minor > 0) {
            lineCostMinor = issued.total_cost_minor;
          }
          if (lineCostMinor <= 0) {
            lineCostMinor = Math.round(plan.qty * plan.unitCostMinor);
          }
          computedLineMatMinor += lineCostMinor;

          if (order.production_order_id && plan.skuId) {
            stmts.push(
              env.DB
                .prepare(
                  `UPDATE production_order_materials
                   SET issued_qty = issued_qty + ?,
                       actual_unit_cost_minor = ?,
                       actual_total_minor = actual_total_minor + ?,
                       updated_at = ?
                   WHERE business_id = ? AND production_order_id = ? AND branch_id = ? AND material_sku_id = ?`
                )
                .bind(
                  plan.qty,
                  plan.qty > 0 ? Math.round(lineCostMinor / plan.qty) : plan.unitCostMinor,
                  lineCostMinor,
                  nowIso,
                  businessId,
                  order.production_order_id,
                  branchId,
                  plan.skuId
                )
            );
          }
        }
        if (computedLineMatMinor > 0) matCostMinor = computedLineMatMinor;
      } else if (matCostMinor > 0 && order.production_order_id) {
        // Update first BOM material row so variance calculation has actual_total_minor
        stmts.push(
          env.DB
            .prepare(
              `UPDATE production_order_materials
               SET issued_qty = CASE WHEN issued_qty = 0 THEN required_qty ELSE issued_qty END,
                   actual_total_minor = actual_total_minor + ?,
                   actual_unit_cost_minor = ROUND((actual_total_minor + ?) / CASE WHEN issued_qty > 0 THEN issued_qty ELSE required_qty END),
                   updated_at = ?
               WHERE business_id = ? AND production_order_id = ? AND branch_id = ?`
            )
            .bind(matCostMinor, matCostMinor, nowIso, businessId, order.production_order_id, branchId)
        );
      }

      if (matCostMinor > 0) {
        try {
          const plan = buildProductionIssueJournalInput({
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: order.branch_id,
            production_order_id: order.production_order_id || order.id,
            order_no: order.order_no,
            entry_date: workDate,
            material_cost_minor: matCostMinor,
            created_by: actor,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            plan.journal_input,
            `${scopedIdem}:fmat`
          );
          stageJournalId = jRes.journal_id;
          stmts.push(...jRes.statements);
        } catch (err) {
          handleDomainError(err);
        }
      }

      if (labourCostMinor + overheadCostMinor > 0) {
        try {
          const plan = buildProductionLabourJournalInput({
            business_id: businessId,
            legal_entity_id: legalEntityId,
            branch_id: order.branch_id,
            production_order_id: order.production_order_id || order.id,
            order_no: order.order_no,
            entry_date: workDate,
            labour_cost_minor: labourCostMinor,
            overhead_cost_minor: overheadCostMinor,
            created_by: actor,
          });
          const jRes = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            plan.journal_input,
            `${scopedIdem}:flab`
          );
          stageJournalId = stageJournalId || jRes.journal_id;
          stmts.push(...jRes.statements);
        } catch (err) {
          handleDomainError(err);
        }

        if (order.production_order_id) {
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO production_order_labour (
                  id, production_order_id, business_id, branch_id, work_date,
                  staff_name, operation_name, std_hours_milli, actual_hours_milli,
                  std_rate_minor, actual_rate_minor, labour_cost_minor, overhead_cost_minor,
                  journal_id, notes, created_by, idempotency_key, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                nextId('prol'),
                order.production_order_id,
                businessId,
                order.branch_id,
                workDate,
                assignedStaff,
                nextStage,
                hoursMilli || 1000,
                hoursMilli || 1000,
                hourlyRateMinor || labourCostMinor,
                hourlyRateMinor || labourCostMinor,
                labourCostMinor,
                overheadCostMinor,
                stageJournalId,
                cleanText(body.notes, 200),
                actor,
                `${scopedIdem}:polab`,
                nowIso
              )
          );
        }
      }

      if (order.production_order_id && (matCostMinor > 0 || labourCostMinor > 0 || overheadCostMinor > 0)) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE production_orders
               SET status = 'IN_PROGRESS',
                   actual_material_minor = actual_material_minor + ?,
                   actual_labour_minor = actual_labour_minor + ?,
                   actual_overhead_minor = actual_overhead_minor + ?,
                   wip_balance_minor = wip_balance_minor + ?,
                   updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(
              matCostMinor,
              labourCostMinor,
              overheadCostMinor,
              matCostMinor + labourCostMinor + overheadCostMinor,
              nowIso,
              businessId,
              order.production_order_id,
              branchId
            )
        );
      }

      if (order.project_id) {
        if (matCostMinor > 0) {
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO project_cost_entries (
                  id, project_id, business_id, branch_id, warehouse_id, entry_type, entry_date,
                  period_ym, qty_milli, hours_milli, unit_cost_minor, amount_minor, billable,
                  description, journal_id, created_by, idempotency_key, created_at
                ) VALUES (?, ?, ?, ?, ?, 'MATERIAL', ?, ?, 1000, 0, ?, ?, 1, ?, ?, ?, ?, ?)`
              )
              .bind(
                nextId('pce'),
                order.project_id,
                businessId,
                order.branch_id,
                order.warehouse_id,
                workDate,
                periodYm,
                matCostMinor,
                matCostMinor,
                `${nextStage} workshop materials`,
                stageJournalId,
                actor,
                `${scopedIdem}:pcem`,
                nowIso
              )
          );
        }
        if (labourCostMinor > 0) {
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO project_cost_entries (
                  id, project_id, business_id, branch_id, warehouse_id, entry_type, entry_date,
                  period_ym, qty_milli, hours_milli, unit_cost_minor, amount_minor, billable,
                  description, journal_id, created_by, idempotency_key, created_at
                ) VALUES (?, ?, ?, ?, ?, 'LABOUR', ?, ?, 1000, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
              )
              .bind(
                nextId('pce'),
                order.project_id,
                businessId,
                order.branch_id,
                order.warehouse_id,
                workDate,
                periodYm,
                hoursMilli,
                hourlyRateMinor || labourCostMinor,
                labourCostMinor,
                `${nextStage} workshop labour (${assignedStaff})`,
                stageJournalId,
                actor,
                `${scopedIdem}:pcel`,
                nowIso
              )
          );
        }
        if (overheadCostMinor > 0) {
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO project_cost_entries (
                  id, project_id, business_id, branch_id, warehouse_id, entry_type, entry_date,
                  period_ym, qty_milli, hours_milli, unit_cost_minor, amount_minor, billable,
                  description, journal_id, created_by, idempotency_key, created_at
                ) VALUES (?, ?, ?, ?, ?, 'OVERHEAD', ?, ?, 1000, 0, ?, ?, 1, ?, ?, ?, ?, ?)`
              )
              .bind(
                nextId('pce'),
                order.project_id,
                businessId,
                order.branch_id,
                order.warehouse_id,
                workDate,
                periodYm,
                overheadCostMinor,
                overheadCostMinor,
                `${nextStage} workshop overhead`,
                stageJournalId,
                actor,
                `${scopedIdem}:pceo`,
                nowIso
              )
          );
        }
        stmts.push(
          env.DB
            .prepare(
              `UPDATE projects
               SET actual_material_minor = actual_material_minor + ?,
                   actual_labour_minor = actual_labour_minor + ?,
                   actual_overhead_minor = actual_overhead_minor + ?,
                   actual_wip_minor = actual_wip_minor + ?,
                   updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(
              matCostMinor,
              labourCostMinor,
              overheadCostMinor,
              matCostMinor + labourCostMinor + overheadCostMinor,
              nowIso,
              businessId,
              order.project_id,
              branchId
            )
        );
      }

      const stageLog: FurnitureStageLogRecord = {
        id: nextId('fstg'),
        furniture_order_id: order.id,
        business_id: businessId,
        branch_id: order.branch_id,
        from_stage: order.stage,
        to_stage: nextStage,
        work_date: workDate,
        assigned_staff: assignedStaff,
        hours_milli: hoursMilli,
        labour_cost_minor: labourCostMinor,
        material_cost_minor: matCostMinor,
        overhead_cost_minor: overheadCostMinor,
        notes: cleanText(body.notes, 200),
        journal_id: stageJournalId,
        created_by: actor,
        created_at: nowIso,
      };

      stmts.push(
        env.DB
          .prepare(
            `UPDATE furniture_custom_orders
             SET stage = ?,
                 actual_material_minor = actual_material_minor + ?,
                 actual_labour_minor = actual_labour_minor + ?,
                 actual_overhead_minor = actual_overhead_minor + ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            nextStage,
            matCostMinor,
            labourCostMinor,
            overheadCostMinor,
            nowIso,
            businessId,
            order.id,
            branchId
          ),
        env.DB
          .prepare(
            `INSERT INTO furniture_stage_logs (
              id, furniture_order_id, business_id, branch_id, from_stage, to_stage,
              work_date, assigned_staff, hours_milli, labour_cost_minor, material_cost_minor,
              overhead_cost_minor, notes, journal_id, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            stageLog.id,
            order.id,
            businessId,
            order.branch_id,
            stageLog.from_stage,
            stageLog.to_stage,
            stageLog.work_date,
            stageLog.assigned_staff,
            stageLog.hours_milli,
            stageLog.labour_cost_minor,
            stageLog.material_cost_minor,
            stageLog.overhead_cost_minor,
            stageLog.notes,
            stageLog.journal_id,
            actor,
            `${scopedIdem}:stg`,
            nowIso
          )
      );

      const result = {
        ok: true,
        furniture_order_id: order.id,
        stage: nextStage,
        stage_log: stageLog,
        wip_added_minor: matCostMinor + labourCostMinor + overheadCostMinor,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'furniture_stage_logs', stageLog.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(result);
    });

    // 14. Schedule Delivery & Installation
    router.post('/api/v2/home-kitchen-furniture/furniture-orders/:id/schedule-delivery', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const raw = await env.DB
        .prepare('SELECT * FROM furniture_custom_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<Record<string, unknown>>();
      if (!raw) throw new GuardError(404, 'FURNITURE_ORDER_NOT_FOUND', 'Furniture order not found.');
      const order = mapFurnitureOrderRow(raw);
      const requestedBranch = cleanText(body.branch_id, 48) || url.searchParams.get('branch_id') || order.branch_id;
      const branchId = resolveBranchId(ctx, requestedBranch);
      requirePermission(ctx, 'sales.create', branchId);
      if (order.branch_id !== branchId) throw new GuardError(404, 'FURNITURE_ORDER_NOT_FOUND', 'Furniture order not found in this branch.');
      const scopedIdem = scopeHlkfIdempotencyKey(`furniture-schedule:${params.id}`, branchId, idempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);
      const scheduledDate = cleanText(body.scheduled_delivery_date, 16) || todayIsoDate();
      const timeSlot = cleanText(body.delivery_time_slot, 48) || '09:00 - 12:00';
      const deliveryAddress = cleanText(body.delivery_address, 200) || order.delivery_address || 'Customer Site';
      const crewName = cleanText(body.installer_crew_name, 100) || order.installer_crew_name || 'In-house Crew';
      const crewPhone = cleanText(body.installer_phone, 32) || order.installer_phone;
      const vehicleReg = cleanText(body.vehicle_reg, 32) || order.vehicle_reg;
      const instRequired = body.installation_required !== undefined ? Boolean(body.installation_required) : order.installation_required;
      const instFeeMinor =
        body.installation_fee_minor !== undefined && body.installation_fee_minor !== null
          ? Math.max(0, Math.trunc(Number(body.installation_fee_minor)))
          : order.installation_fee_minor;
      const newBalanceDue = Math.max(0, order.quoted_price_minor + instFeeMinor - order.deposit_paid_minor);
      const nowIso = new Date().toISOString();
      const actor = effectiveActorUid(ctx);

      const result = {
        ok: true,
        furniture_order_id: order.id,
        stage: 'DELIVERY_SCHEDULED',
        scheduled_delivery_date: scheduledDate,
        delivery_time_slot: timeSlot,
        installer_crew_name: crewName,
        balance_due_minor: newBalanceDue,
      };

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `UPDATE furniture_custom_orders
             SET stage = 'DELIVERY_SCHEDULED',
                 scheduled_delivery_date = ?,
                 delivery_time_slot = ?,
                 delivery_address = ?,
                 installer_crew_name = ?,
                 installer_phone = ?,
                 vehicle_reg = ?,
                 installation_required = ?,
                 installation_fee_minor = ?,
                 balance_due_minor = ?,
                 delivery_notes = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            scheduledDate,
            timeSlot,
            deliveryAddress,
            crewName,
            crewPhone,
            vehicleReg,
            instRequired ? 1 : 0,
            instFeeMinor,
            newBalanceDue,
            cleanText(body.delivery_notes, 240),
            nowIso,
            businessId,
            order.id,
            branchId
          ),
        env.DB
          .prepare(
            `INSERT INTO furniture_stage_logs (
              id, furniture_order_id, business_id, branch_id, from_stage, to_stage,
              work_date, assigned_staff, hours_milli, labour_cost_minor, material_cost_minor,
              overhead_cost_minor, notes, journal_id, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, 'DELIVERY_SCHEDULED', ?, ?, 0, 0, 0, 0, ?, NULL, ?, ?, ?)`
          )
          .bind(
            nextId('fstg'),
            order.id,
            businessId,
            order.branch_id,
            order.stage,
            scheduledDate,
            crewName,
            `Delivery & installation scheduled for ${scheduledDate} (${timeSlot}) at ${deliveryAddress}`,
            actor,
            `${scopedIdem}:deliv`,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'furniture_custom_orders', order.id, result, nowIso),
      ]);
      return jsonResponse(result);
    });

    // 15. Complete & Install Custom Furniture Order:
    //     Closes BOM Production Order + computes & posts Manufacturing Variances (5112),
    //     closes Job Costing Project WIP -> COGS, settles Customer Revenue/Deposit (2320/4020)
    //     + Warranty Reserve (2400), and activates Warranty Registration.
    router.post('/api/v2/home-kitchen-furniture/furniture-orders/:id/complete', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const raw = await env.DB
        .prepare('SELECT * FROM furniture_custom_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<Record<string, unknown>>();
      if (!raw) throw new GuardError(404, 'FURNITURE_ORDER_NOT_FOUND', 'Furniture order not found.');
      const order = mapFurnitureOrderRow(raw);
      const requestedBranch = cleanText(body.branch_id, 48) || url.searchParams.get('branch_id') || order.branch_id;
      const branchId = resolveBranchId(ctx, requestedBranch);
      requirePermission(ctx, 'inventory.adjust', branchId);
      if (order.branch_id !== branchId) throw new GuardError(404, 'FURNITURE_ORDER_NOT_FOUND', 'Furniture order not found in this branch.');
      if (order.production_order_id) {
        const po = await env.DB.prepare('SELECT id FROM production_orders WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, order.production_order_id, branchId).first<{ id: string }>();
        if (!po) throw new GuardError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Linked production order not found in this branch.');
      }
      if (order.project_id) {
        const project = await env.DB.prepare('SELECT id FROM projects WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, order.project_id, branchId).first<{ id: string }>();
        if (!project) throw new GuardError(404, 'PROJECT_NOT_FOUND', 'Linked project not found in this branch.');
      }
      const scopedIdem = scopeHlkfIdempotencyKey(`furniture-complete:${params.id}`, branchId, idempotencyKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdem);
      if (replay) return jsonResponse(replay);
      if (order.stage === 'INSTALLED_COMPLETED' || order.stage === 'CANCELLED') {
        throw new GuardError(409, 'INVALID_ORDER_STATUS', `Order is already ${order.stage}.`);
      }

      await ensureHlkfCoaAccounts(env.DB, businessId);
      const actor = effectiveActorUid(ctx);
      const policies = await ensureHlkfPolicySeeds(env.DB, businessId, actor);
      const installedDate = cleanText(body.installed_date, 16) || todayIsoDate();
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, order.branch_id);
      const stmts: D1Statement[] = [];

      let totalVarianceMinor = 0;
      let varianceRecord: ProductionCostVarianceRecord | null = null;
      let deliveredCogsMinor = 0;

      // Step A: Close linked BOM Production Order & compute variances
      if (order.production_order_id) {
        const prodOrder = await env.DB
          .prepare('SELECT * FROM production_orders WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1')
          .bind(businessId, order.production_order_id, branchId)
          .first<ProductionOrderRecord>();

        if (prodOrder && prodOrder.status !== 'COMPLETED' && prodOrder.status !== 'CLOSED') {
          const wipBalance = Math.trunc(Number(prodOrder.wip_balance_minor || 0));
          if (wipBalance > 0) {
            const [matsRes, labRes] = await Promise.all([
              env.DB
                .prepare('SELECT * FROM production_order_materials WHERE business_id = ? AND production_order_id = ? AND branch_id = ? LIMIT 80')
                .bind(businessId, prodOrder.id, branchId)
                .all<ProductionOrderMaterialRecord>(),
              env.DB
                .prepare('SELECT * FROM production_order_labour WHERE business_id = ? AND production_order_id = ? AND branch_id = ? LIMIT 100')
                .bind(businessId, prodOrder.id, branchId)
                .all<ProductionOrderLabourRecord>(),
            ]);
            const variances = computeProductionVariances({
              planned_qty: Number(prodOrder.planned_qty || order.qty),
              produced_qty: Number(order.qty || 1),
              materials: matsRes.results || [],
              labour_logs: labRes.results || [],
              std_material_minor: Number(prodOrder.std_material_minor || 0),
              std_labour_minor: Number(prodOrder.std_labour_minor || 0),
              std_overhead_minor: Number(prodOrder.std_overhead_minor || 0),
              actual_material_minor: Number(prodOrder.actual_material_minor || 0),
              actual_labour_minor: Number(prodOrder.actual_labour_minor || 0),
              actual_overhead_minor: Number(prodOrder.actual_overhead_minor || 0),
            });

            const plan = buildProductionCompletionJournalPlan({
              business_id: businessId,
              legal_entity_id: legalEntityId,
              branch_id: order.branch_id,
              production_order_id: prodOrder.id,
              order_no: prodOrder.order_no,
              entry_date: installedDate,
              produced_qty: Number(order.qty || 1),
              wip_balance_minor: wipBalance,
              standard_absorbed_minor: variances.standard_absorbed_minor,
              post_variance: true,
              fg_inventory_account_code: '1300',
              wip_account_code: '1345',
              variance_account_code: '5112',
              created_by: actor,
            });

            const compJRes = await buildJournalStatementsForBusiness(
              env.DB,
              businessId,
              plan.completion_journal.journal_input,
              `${scopedIdem}:pcomp`
            );
            stmts.push(...compJRes.statements);

            let varJournalId: string | null = null;
            if (plan.variance_journal) {
              const varJRes = await buildJournalStatementsForBusiness(
                env.DB,
                businessId,
                plan.variance_journal.journal_input,
                `${scopedIdem}:pvar`
              );
              varJournalId = varJRes.journal_id;
              stmts.push(...varJRes.statements);
            }

            // Receive finished piece into 1300 and relieve on delivery to customer (Dr 5010 / Cr 1300)
            deliveredCogsMinor = plan.finished_goods_value_minor;
            if (deliveredCogsMinor > 0) {
              const cogsJRes = await buildJournalStatementsForBusiness(
                env.DB,
                businessId,
                {
                  id: nextId('jrn_fcogs'),
                  business_id: businessId,
                  legal_entity_id: legalEntityId,
                  branch_id: order.branch_id,
                  entry_date: installedDate,
                  source_type: 'INVENTORY_ISSUE',
                  source_id: order.id,
                  memo: `Furniture delivered to ${order.customer_name} (${order.order_no})`,
                  created_by: actor,
                  lines: [
                    {
                      account_code: '5010',
                      debit_minor: deliveredCogsMinor,
                      credit_minor: 0,
                      line_memo: `COGS delivered ${order.order_no}`,
                    },
                    {
                      account_code: '1300',
                      debit_minor: 0,
                      credit_minor: deliveredCogsMinor,
                      line_memo: `Finished furniture delivered ${order.order_no}`,
                    },
                  ],
                },
                `${scopedIdem}:fcogs`
              );
              stmts.push(...cogsJRes.statements);
            }

            totalVarianceMinor = variances.total_variance_minor;
            const varId = nextId('pvar');
            varianceRecord = {
              id: varId,
              production_order_id: prodOrder.id,
              business_id: businessId,
              branch_id: order.branch_id,
              entry_date: installedDate,
              period_ym: periodYmFromDate(installedDate),
              material_price_var_minor: variances.material_price_var_minor,
              material_usage_var_minor: variances.material_usage_var_minor,
              labour_rate_var_minor: variances.labour_rate_var_minor,
              labour_efficiency_var_minor: variances.labour_efficiency_var_minor,
              overhead_var_minor: variances.overhead_var_minor,
              total_variance_minor: variances.total_variance_minor,
              journal_id: varJournalId,
              idempotency_key: `${scopedIdem}:var_rec`,
              created_by: actor,
              created_at: nowIso,
            };

            stmts.push(
              env.DB
                .prepare(
                  `INSERT INTO production_cost_variances (
                    id, production_order_id, business_id, branch_id, entry_date, period_ym,
                    material_price_var_minor, material_usage_var_minor,
                    labour_rate_var_minor, labour_efficiency_var_minor,
                    overhead_var_minor, total_variance_minor, journal_id,
                    idempotency_key, created_by, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .bind(
                  varianceRecord.id,
                  prodOrder.id,
                  businessId,
                  order.branch_id,
                  installedDate,
                  varianceRecord.period_ym,
                  varianceRecord.material_price_var_minor,
                  varianceRecord.material_usage_var_minor,
                  varianceRecord.labour_rate_var_minor,
                  varianceRecord.labour_efficiency_var_minor,
                  varianceRecord.overhead_var_minor,
                  varianceRecord.total_variance_minor,
                  varianceRecord.journal_id,
                  varianceRecord.idempotency_key,
                  actor,
                  nowIso
                ),
              env.DB
                .prepare(
                  `UPDATE production_orders
                   SET status = 'COMPLETED',
                       produced_qty = ?,
                       wip_balance_minor = 0,
                       finished_unit_cost_minor = ?,
                       total_variance_minor = ?,
                       completion_journal_id = ?,
                       variance_journal_id = ?,
                       completed_at = ?,
                       completed_by = ?,
                       updated_at = ?
                   WHERE business_id = ? AND id = ? AND branch_id = ?`
                )
                .bind(
                  order.qty,
                  plan.finished_unit_cost_minor,
                  variances.total_variance_minor,
                  compJRes.journal_id,
                  varJournalId,
                  nowIso,
                  actor,
                  nowIso,
                  businessId,
                  prodOrder.id,
                  branchId
                )
            );
          } else {
            stmts.push(
              env.DB
                .prepare(
                  `UPDATE production_orders
                   SET status = 'COMPLETED', produced_qty = ?, completed_at = ?, completed_by = ?, updated_at = ?
                   WHERE business_id = ? AND id = ? AND branch_id = ?`
                )
                .bind(order.qty, nowIso, actor, nowIso, businessId, prodOrder.id, branchId)
            );
          }
        }
      }

      // Close Job Costing Project
      if (order.project_id) {
        const netRevenueMinor =
          order.quoted_price_minor + order.installation_fee_minor - order.tax_minor;
        stmts.push(
          env.DB
            .prepare(
              `UPDATE projects
               SET status = 'COMPLETED',
                   actual_end_date = ?,
                   actual_wip_minor = 0,
                   actual_cogs_minor = actual_material_minor + actual_labour_minor + actual_overhead_minor,
                   billed_revenue_minor = ?,
                   updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(installedDate, Math.max(0, netRevenueMinor), nowIso, businessId, order.project_id, branchId)
        );
      }

      // Step B: Post customer revenue / deposit release / warranty reserve journal
      const reserveRule = resolveEffectiveHlkfPolicy(policies, {
        branch_id: order.branch_id,
        rule_key: 'FURNITURE_WARRANTY_RESERVE_BPS',
        as_of_date: installedDate,
      });
      const reserveBps = reserveRule ? reserveRule.value_int : 0;

      let completionJournalId: string;
      try {
        const jInput = buildFurnitureCompletionJournal({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: order.branch_id,
          entry_date: installedDate,
          order,
          final_payment_method: parsePaymentMethod(body.final_payment_method || order.payment_method),
          warranty_reserve_bps: reserveBps,
          created_by: actor,
        });
        const jRes = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jInput,
          `${scopedIdem}:furn_cmp`
        );
        completionJournalId = jRes.journal_id;
        stmts.push(...jRes.statements);
      } catch (err) {
        handleDomainError(err);
      }

      // Step C: Activate Warranty Registration
      const { warranty_start_date, warranty_end_date } = computeWarrantyDates(
        installedDate,
        order.warranty_months
      );
      const warrantyRegId = order.warranty_registration_id || nextId('wreg');
      if (!order.warranty_registration_id) {
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO warranty_registrations (
                id, business_id, branch_id, serial_unit_id, serial_no, sku_id, item_name,
                customer_id, customer_name, customer_phone, purchase_date,
                warranty_start_date, warranty_months, warranty_expiry_date,
                coverage_terms, status, notes, idempotency_key, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
            )
            .bind(
              warrantyRegId,
              businessId,
              order.branch_id,
              order.id,
              order.order_no,
              order.finished_sku_id || order.id,
              `${order.piece_name} (${order.primary_material})`,
              order.customer_id,
              order.customer_name,
              order.customer_phone,
              installedDate,
              warranty_start_date,
              order.warranty_months,
              warranty_end_date,
              order.warranty_terms || 'Structural timber joinery & hardware warranty',
              `Custom furniture order ${order.order_no}`,
              `${scopedIdem}:wreg`,
              actor,
              nowIso,
              nowIso
            )
        );
      }

      const podSignedBy = cleanText(body.pod_signed_by, 120) || order.customer_name;
      stmts.push(
        env.DB
          .prepare(
            `UPDATE furniture_custom_orders
             SET stage = 'INSTALLED_COMPLETED',
                 balance_due_minor = 0,
                 total_variance_minor = ?,
                 installed_at = ?,
                 pod_signed_by = ?,
                 warranty_start_date = ?,
                 warranty_end_date = ?,
                 warranty_status = 'ACTIVE',
                 warranty_registration_id = ?,
                 completion_journal_id = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            totalVarianceMinor,
            nowIso,
            podSignedBy,
            warranty_start_date,
            warranty_end_date,
            warrantyRegId,
            completionJournalId,
            nowIso,
            businessId,
            order.id,
            branchId
          ),
        env.DB
          .prepare(
            `INSERT INTO furniture_stage_logs (
              id, furniture_order_id, business_id, branch_id, from_stage, to_stage,
              work_date, assigned_staff, hours_milli, labour_cost_minor, material_cost_minor,
              overhead_cost_minor, notes, journal_id, created_by, idempotency_key, created_at
            ) VALUES (?, ?, ?, ?, ?, 'INSTALLED_COMPLETED', ?, ?, 0, 0, 0, 0, ?, ?, ?, ?, ?)`
          )
          .bind(
            nextId('fstg'),
            order.id,
            businessId,
            order.branch_id,
            order.stage,
            installedDate,
            order.installer_crew_name || actor,
            `Installed & POD signed by ${podSignedBy}; warranty active until ${warranty_end_date}`,
            completionJournalId,
            actor,
            `${scopedIdem}:inst`,
            nowIso
          )
      );

      const result = {
        ok: true,
        furniture_order_id: order.id,
        stage: 'INSTALLED_COMPLETED',
        completion_journal_id: completionJournalId,
        delivered_cogs_minor: deliveredCogsMinor,
        total_variance_minor: totalVarianceMinor,
        variance_record: varianceRecord,
        warranty_registration_id: warrantyRegId,
        warranty_start_date,
        warranty_end_date,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, scopedIdem, 'furniture_custom_orders', order.id, result, nowIso)
      );
      await runBatches(env.DB, stmts);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: order.branch_id,
        actorUid: actor,
        actorRole: ctx.role,
        eventType: 'furniture.custom_order.installed_completed',
        entityType: 'furniture_custom_order',
        entityId: order.id,
        payload: {
          order_no: order.order_no,
          total_variance_minor: totalVarianceMinor,
          warranty_end_date,
        },
        createdAt: nowIso,
      });
      return jsonResponse(result);
    });
  },
};
