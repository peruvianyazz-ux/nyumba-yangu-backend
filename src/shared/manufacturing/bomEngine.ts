import {
  makeJournalId,
  type PostingJournalInput,
} from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord } from '../types.ts';

export type BomStatus = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
export type ProductionOrderStatus =
  | 'DRAFT'
  | 'RELEASED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CLOSED'
  | 'CANCELLED';

export class ManufacturingDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'ManufacturingDomainError';
    this.code = code;
    this.status = status;
  }
}

export interface BomComponentInput {
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  unit?: string;
  qty_per_batch_milli: number;
  scrap_bps?: number;
  std_unit_cost_minor: number;
  is_optional?: boolean | number;
  notes?: string | null;
}

export interface BomComponentRecord extends BomComponentInput {
  id: string;
  bom_id: string;
  business_id: string;
  line_no: number;
  unit: string;
  scrap_bps: number;
  is_optional: number;
  created_at: string;
}

export interface BomOperationInput {
  operation_name: string;
  work_centre?: string;
  std_hours_milli: number;
  labour_rate_minor_per_hr: number;
  machine_rate_minor_per_hr?: number;
  overhead_bps?: number;
  notes?: string | null;
}

export interface BomOperationRecord extends BomOperationInput {
  id: string;
  bom_id: string;
  business_id: string;
  seq_no: number;
  work_centre: string;
  machine_rate_minor_per_hr: number;
  overhead_bps: number;
  created_at: string;
}

export interface BillOfMaterialsRecord {
  id: string;
  business_id: string;
  branch_id: string;
  bom_code: string;
  name: string;
  finished_sku_id: string;
  finished_sku_code: string;
  finished_sku_name: string;
  revision: number;
  output_qty: number;
  output_unit: string;
  std_batch_cost_minor: number;
  std_labour_cost_minor: number;
  std_overhead_cost_minor: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  status: BomStatus;
  notes?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  components?: BomComponentRecord[];
  operations?: BomOperationRecord[];
}

export interface ProductionOrderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  order_no: string;
  bom_id: string;
  finished_sku_id: string;
  finished_sku_code: string;
  finished_sku_name: string;
  project_id?: string | null;
  cost_centre_id?: string | null;
  order_date: string;
  start_date?: string | null;
  due_date?: string | null;
  completed_at?: string | null;
  status: ProductionOrderStatus;
  planned_qty: number;
  produced_qty: number;
  scrap_qty: number;
  std_material_minor: number;
  std_labour_minor: number;
  std_overhead_minor: number;
  actual_material_minor: number;
  actual_labour_minor: number;
  actual_overhead_minor: number;
  wip_balance_minor: number;
  finished_unit_cost_minor: number;
  total_variance_minor: number;
  issue_journal_id?: string | null;
  labour_journal_id?: string | null;
  completion_journal_id?: string | null;
  variance_journal_id?: string | null;
  notes?: string | null;
  created_by: string;
  completed_by?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface ProductionOrderMaterialRecord {
  id: string;
  production_order_id: string;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  required_qty: number;
  issued_qty: number;
  scrap_qty: number;
  std_unit_cost_minor: number;
  actual_unit_cost_minor: number;
  std_total_minor: number;
  actual_total_minor: number;
  lot_or_serial?: string | null;
  last_journal_id?: string | null;
  updated_at: string;
  created_at: string;
}

export interface ProductionOrderLabourRecord {
  id: string;
  production_order_id: string;
  business_id: string;
  branch_id: string;
  work_date: string;
  staff_id?: string | null;
  staff_name: string;
  operation_name: string;
  std_hours_milli: number;
  actual_hours_milli: number;
  std_rate_minor: number;
  actual_rate_minor: number;
  labour_cost_minor: number;
  overhead_cost_minor: number;
  journal_id?: string | null;
  notes?: string | null;
  created_by: string;
  idempotency_key: string;
  created_at: string;
}

export interface ProductionCostVarianceRecord {
  id: string;
  production_order_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  period_ym: string;
  material_price_var_minor: number;
  material_usage_var_minor: number;
  labour_rate_var_minor: number;
  labour_efficiency_var_minor: number;
  overhead_var_minor: number;
  total_variance_minor: number;
  journal_id?: string | null;
  idempotency_key: string;
  created_by: string;
  created_at: string;
}

export interface BomExplosionLine {
  material_sku_id: string;
  material_sku_code: string;
  material_sku_name: string;
  unit: string;
  base_qty: number;
  scrap_qty: number;
  required_qty: number;
  std_unit_cost_minor: number;
  std_total_minor: number;
}

export interface BomExplosionResult {
  planned_qty: number;
  batch_multiplier: number;
  std_material_minor: number;
  std_labour_minor: number;
  std_overhead_minor: number;
  std_total_minor: number;
  std_unit_cost_minor: number;
  lines: BomExplosionLine[];
}

export function assertBalancedManufacturingJournal(
  input: PostingJournalInput
): JournalEntryRecord {
  let debitMinor = 0;
  let creditMinor = 0;
  for (const ln of input.lines) {
    debitMinor += Math.trunc(Number(ln.debit_minor || 0));
    creditMinor += Math.trunc(Number(ln.credit_minor || 0));
  }
  if (debitMinor <= 0 || debitMinor !== creditMinor) {
    throw new ManufacturingDomainError(
      'UNBALANCED_JOURNAL',
      `Manufacturing journal debits (${debitMinor}) must equal credits (${creditMinor}).`,
      400
    );
  }
  return buildBalancedJournalEntry({
    id: input.id || makeJournalId('mfgj'),
    business_id: input.business_id,
    legal_entity_id: input.legal_entity_id,
    branch_id: input.branch_id,
    entry_date: input.entry_date,
    source_type: input.source_type,
    source_id: input.source_id,
    memo: input.memo,
    created_by: input.created_by,
    lines: input.lines.map((l) => ({
      account_code: l.account_code,
      debit_kes: minorToKes(l.debit_minor),
      credit_kes: minorToKes(l.credit_minor),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  });
}

export function computeBomStandardCosts(opts: {
  components: readonly Pick<BomComponentInput, 'qty_per_batch_milli' | 'scrap_bps' | 'std_unit_cost_minor'>[];
  operations: readonly Pick<BomOperationInput, 'std_hours_milli' | 'labour_rate_minor_per_hr' | 'machine_rate_minor_per_hr' | 'overhead_bps'>[];
  defaultOverheadRateBps: number;
}): {
  std_batch_cost_minor: number;
  std_labour_cost_minor: number;
  std_overhead_cost_minor: number;
} {
  let matMinor = 0;
  for (const c of opts.components) {
    const qtyMilli = Math.max(0, Math.trunc(Number(c.qty_per_batch_milli || 0)));
    const scrapBps = Math.max(0, Math.trunc(Number(c.scrap_bps || 0)));
    const unitCostMinor = Math.max(0, Math.trunc(Number(c.std_unit_cost_minor || 0)));
    const effectiveMilli = Math.round((qtyMilli * (10_000 + scrapBps)) / 10_000);
    matMinor += Math.round((effectiveMilli * unitCostMinor) / 1000);
  }

  let labourMinor = 0;
  let ohMinor = 0;
  for (const op of opts.operations) {
    const hrsMilli = Math.max(0, Math.trunc(Number(op.std_hours_milli || 0)));
    const labRate = Math.max(0, Math.trunc(Number(op.labour_rate_minor_per_hr || 0)));
    const machRate = Math.max(0, Math.trunc(Number(op.machine_rate_minor_per_hr || 0)));
    const opLabour = Math.round((hrsMilli * labRate) / 1000);
    const opMach = Math.round((hrsMilli * machRate) / 1000);
    const effectiveOhBps =
      op.overhead_bps !== undefined && op.overhead_bps !== null && Number(op.overhead_bps) > 0
        ? Math.trunc(Number(op.overhead_bps))
        : Math.max(0, Math.trunc(Number(opts.defaultOverheadRateBps || 0)));
    const opOh = opMach + Math.round((opLabour * effectiveOhBps) / 10_000);
    labourMinor += opLabour;
    ohMinor += opOh;
  }

  return {
    std_batch_cost_minor: matMinor,
    std_labour_cost_minor: labourMinor,
    std_overhead_cost_minor: ohMinor,
  };
}

export function explodeBomRequirements(opts: {
  bom: Pick<BillOfMaterialsRecord, 'output_qty' | 'std_labour_cost_minor' | 'std_overhead_cost_minor'>;
  components: readonly BomComponentInput[];
  operations?: readonly BomOperationInput[];
  planned_qty: number;
  default_overhead_rate_bps?: number;
}): BomExplosionResult {
  const outputQty = Number(opts.bom.output_qty || 1);
  const plannedQty = Number(opts.planned_qty);
  if (!Number.isFinite(outputQty) || outputQty <= 0) {
    throw new ManufacturingDomainError('INVALID_BOM', 'BOM output quantity must be > 0.');
  }
  if (!Number.isFinite(plannedQty) || plannedQty <= 0) {
    throw new ManufacturingDomainError('INVALID_QUANTITY', 'Planned quantity must be > 0.');
  }
  if (opts.components.length === 0) {
    throw new ManufacturingDomainError('INVALID_BOM', 'BOM must contain at least one raw material component.');
  }

  const multiplier = plannedQty / outputQty;
  const lines: BomExplosionLine[] = [];
  let totalMatMinor = 0;

  for (const c of opts.components) {
    const qtyPerBatch = Math.trunc(Number(c.qty_per_batch_milli || 0)) / 1000;
    const scrapBps = Math.max(0, Math.trunc(Number(c.scrap_bps || 0)));
    const baseQty = Math.round(qtyPerBatch * multiplier * 1000) / 1000;
    const scrapQty = Math.round(baseQty * (scrapBps / 10_000) * 1000) / 1000;
    const reqQty = Math.round((baseQty + scrapQty) * 1000) / 1000;
    const stdUnitMinor = Math.max(0, Math.trunc(Number(c.std_unit_cost_minor || 0)));
    const stdTotalMinor = Math.round(reqQty * stdUnitMinor);
    totalMatMinor += stdTotalMinor;
    lines.push({
      material_sku_id: c.material_sku_id,
      material_sku_code: c.material_sku_code,
      material_sku_name: c.material_sku_name,
      unit: c.unit || 'unit',
      base_qty: baseQty,
      scrap_qty: scrapQty,
      required_qty: reqQty,
      std_unit_cost_minor: stdUnitMinor,
      std_total_minor: stdTotalMinor,
    });
  }

  let batchLab = Number(opts.bom.std_labour_cost_minor || 0);
  let batchOh = Number(opts.bom.std_overhead_cost_minor || 0);
  if ((batchLab === 0 && batchOh === 0) && opts.operations && opts.operations.length > 0) {
    const computed = computeBomStandardCosts({
      components: opts.components,
      operations: opts.operations,
      defaultOverheadRateBps: opts.default_overhead_rate_bps ?? 0,
    });
    batchLab = computed.std_labour_cost_minor;
    batchOh = computed.std_overhead_cost_minor;
  }

  const stdLabMinor = Math.round(batchLab * multiplier);
  const stdOhMinor = Math.round(batchOh * multiplier);
  const stdTotalMinor = totalMatMinor + stdLabMinor + stdOhMinor;

  return {
    planned_qty: plannedQty,
    batch_multiplier: Math.round(multiplier * 10_000) / 10_000,
    std_material_minor: totalMatMinor,
    std_labour_minor: stdLabMinor,
    std_overhead_minor: stdOhMinor,
    std_total_minor: stdTotalMinor,
    std_unit_cost_minor: plannedQty > 0 ? Math.round(stdTotalMinor / plannedQty) : 0,
    lines,
  };
}

export function buildProductionIssueJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  production_order_id: string;
  order_no: string;
  entry_date: string;
  material_cost_minor: number;
  wip_account_code?: string;
  raw_inventory_account_code?: string;
  created_by: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const amountMinor = Math.trunc(Number(opts.material_cost_minor || 0));
  if (amountMinor <= 0) {
    throw new ManufacturingDomainError(
      'INVALID_AMOUNT',
      'Material issue cost must be > 0 to post Raw Materials -> WIP journal.'
    );
  }
  const wipAcct = (opts.wip_account_code || '1345').trim() || '1345';
  const rawAcct = (opts.raw_inventory_account_code || '1300').trim() || '1300';

  const journalInput: PostingJournalInput = {
    id: makeJournalId('piss'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PRODUCTION_ISSUE',
    source_id: opts.production_order_id,
    memo: `Production ${opts.order_no}: Raw materials issued to WIP`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: wipAcct,
        debit_minor: amountMinor,
        credit_minor: 0,
        line_memo: `WIP material issue (${opts.order_no})`,
        dimension_tag: `prod:${opts.production_order_id}`,
      },
      {
        account_code: rawAcct,
        debit_minor: 0,
        credit_minor: amountMinor,
        line_memo: `Raw inventory consumed (${opts.order_no})`,
        dimension_tag: `prod:${opts.production_order_id}`,
      },
    ],
  };

  return {
    journal_input: journalInput,
    journal_entry: assertBalancedManufacturingJournal(journalInput),
  };
}

export function buildProductionLabourJournalInput(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  production_order_id: string;
  order_no: string;
  entry_date: string;
  labour_cost_minor: number;
  overhead_cost_minor: number;
  wip_account_code?: string;
  labour_credit_account_code?: string;
  overhead_credit_account_code?: string;
  created_by: string;
}): { journal_input: PostingJournalInput; journal_entry: JournalEntryRecord } {
  const labourMinor = Math.max(0, Math.trunc(Number(opts.labour_cost_minor || 0)));
  const ohMinor = Math.max(0, Math.trunc(Number(opts.overhead_cost_minor || 0)));
  const totalMinor = labourMinor + ohMinor;
  if (totalMinor <= 0) {
    throw new ManufacturingDomainError(
      'INVALID_AMOUNT',
      'Labour or overhead cost must be > 0 to post WIP conversion journal.'
    );
  }
  const wipAcct = (opts.wip_account_code || '1345').trim() || '1345';
  const labCreditAcct = (opts.labour_credit_account_code || '2250').trim() || '2250';
  const ohCreditAcct = (opts.overhead_credit_account_code || '5238').trim() || '5238';

  const lines: PostingJournalInput['lines'] = [
    {
      account_code: wipAcct,
      debit_minor: totalMinor,
      credit_minor: 0,
      line_memo: `WIP conversion cost (${opts.order_no})`,
      dimension_tag: `prod:${opts.production_order_id}`,
    },
  ];
  if (labourMinor > 0) {
    lines.push({
      account_code: labCreditAcct,
      debit_minor: 0,
      credit_minor: labourMinor,
      line_memo: `Direct production labour accrued/applied (${opts.order_no})`,
      dimension_tag: `prod:${opts.production_order_id}`,
    });
  }
  if (ohMinor > 0) {
    lines.push({
      account_code: ohCreditAcct,
      debit_minor: 0,
      credit_minor: ohMinor,
      line_memo: `Factory overhead absorbed (${opts.order_no})`,
      dimension_tag: `prod:${opts.production_order_id}`,
    });
  }

  const journalInput: PostingJournalInput = {
    id: makeJournalId('plab'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PRODUCTION_LABOUR',
    source_id: opts.production_order_id,
    memo: `Production ${opts.order_no}: Labour & overhead absorbed into WIP`,
    created_by: opts.created_by,
    lines,
  };

  return {
    journal_input: journalInput,
    journal_entry: assertBalancedManufacturingJournal(journalInput),
  };
}

export interface ComputedProductionVariances {
  material_price_var_minor: number;
  material_usage_var_minor: number;
  labour_rate_var_minor: number;
  labour_efficiency_var_minor: number;
  overhead_var_minor: number;
  total_variance_minor: number;
  standard_absorbed_minor: number;
  actual_total_minor: number;
}

/**
 * Positive variance = Unfavorable (Actual > Standard -> Debit variance expense 5112).
 * Negative variance = Favorable (Actual < Standard -> Credit variance expense 5112).
 */
export function computeProductionVariances(opts: {
  planned_qty: number;
  produced_qty: number;
  materials: readonly Pick<
    ProductionOrderMaterialRecord,
    'required_qty' | 'issued_qty' | 'std_unit_cost_minor' | 'actual_unit_cost_minor' | 'actual_total_minor'
  >[];
  labour_logs: readonly Pick<
    ProductionOrderLabourRecord,
    'std_hours_milli' | 'actual_hours_milli' | 'std_rate_minor' | 'actual_rate_minor' | 'labour_cost_minor' | 'overhead_cost_minor'
  >[];
  std_material_minor: number;
  std_labour_minor: number;
  std_overhead_minor: number;
  actual_material_minor: number;
  actual_labour_minor: number;
  actual_overhead_minor: number;
}): ComputedProductionVariances {
  const ratio = opts.planned_qty > 0 ? opts.produced_qty / opts.planned_qty : 1;

  // Material Price Variance = sum((ActualUnit - StdUnit) * ActualQty)
  // Material Usage Variance = sum((ActualQty - StdQtyForOutput) * StdUnit)
  let matPriceVar = 0;
  let matUsageVar = 0;
  for (const m of opts.materials) {
    const stdQtyForOutput = Number(m.required_qty || 0) * ratio;
    const actQty = Number(m.issued_qty || 0);
    const stdUnit = Number(m.std_unit_cost_minor || 0);
    const actTotal = Math.trunc(Number(m.actual_total_minor || 0));
    const stdCostOfActualQty = Math.round(actQty * stdUnit);
    matPriceVar += actTotal - stdCostOfActualQty;
    matUsageVar += Math.round((actQty - stdQtyForOutput) * stdUnit);
  }

  // Fallback reconciliation if materials rows had rounding vs order totals
  const stdMatScaled = Math.round(Number(opts.std_material_minor || 0) * ratio);
  const actMatTotal = Math.trunc(Number(opts.actual_material_minor || 0));
  const matTotalDiff = actMatTotal - stdMatScaled;
  if (matPriceVar + matUsageVar !== matTotalDiff) {
    matUsageVar += matTotalDiff - (matPriceVar + matUsageVar);
  }

  // Labour Rate & Efficiency Variance
  const stdLabScaled = Math.round(Number(opts.std_labour_minor || 0) * ratio);
  const actLabTotal = Math.trunc(Number(opts.actual_labour_minor || 0));
  let labRateVar = 0;
  let labEffVar = 0;

  if (opts.labour_logs.length > 0) {
    let totalStdCostAtActualRateDiff = 0;
    for (const l of opts.labour_logs) {
      const actHrs = Number(l.actual_hours_milli || 0) / 1000;
      const stdRate = Math.trunc(Number(l.std_rate_minor || 0));
      const actLabour = Math.trunc(Number(l.labour_cost_minor || 0));
      totalStdCostAtActualRateDiff += actLabour - Math.round(actHrs * stdRate);
    }
    labRateVar = totalStdCostAtActualRateDiff;
    labEffVar = actLabTotal - stdLabScaled - labRateVar;
  } else {
    labEffVar = actLabTotal - stdLabScaled;
  }

  const stdOhScaled = Math.round(Number(opts.std_overhead_minor || 0) * ratio);
  const actOhTotal = Math.trunc(Number(opts.actual_overhead_minor || 0));
  const ohVar = actOhTotal - stdOhScaled;

  const standardAbsorbed = stdMatScaled + stdLabScaled + stdOhScaled;
  const actualTotal = actMatTotal + actLabTotal + actOhTotal;
  const totalVar = actualTotal - standardAbsorbed;

  return {
    material_price_var_minor: matPriceVar,
    material_usage_var_minor: matUsageVar,
    labour_rate_var_minor: labRateVar,
    labour_efficiency_var_minor: labEffVar,
    overhead_var_minor: ohVar,
    total_variance_minor: totalVar,
    standard_absorbed_minor: standardAbsorbed,
    actual_total_minor: actualTotal,
  };
}

export function buildProductionCompletionJournalPlan(opts: {
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  production_order_id: string;
  order_no: string;
  entry_date: string;
  produced_qty: number;
  wip_balance_minor: number;
  standard_absorbed_minor: number;
  post_variance?: boolean;
  fg_inventory_account_code?: string;
  wip_account_code?: string;
  variance_account_code?: string;
  created_by: string;
}): {
  finished_goods_value_minor: number;
  finished_unit_cost_minor: number;
  variance_minor: number;
  completion_journal: {
    journal_input: PostingJournalInput;
    journal_entry: JournalEntryRecord;
  };
  variance_journal: {
    journal_input: PostingJournalInput;
    journal_entry: JournalEntryRecord;
  } | null;
} {
  const producedQty = Number(opts.produced_qty);
  if (!Number.isFinite(producedQty) || producedQty <= 0) {
    throw new ManufacturingDomainError('INVALID_QUANTITY', 'Produced quantity must be > 0.');
  }
  const wipMinor = Math.trunc(Number(opts.wip_balance_minor || 0));
  if (wipMinor <= 0) {
    throw new ManufacturingDomainError(
      'EMPTY_WIP',
      'Cannot complete production order with zero WIP cost. Issue materials or labour first.'
    );
  }

  const fgAcct = (opts.fg_inventory_account_code || '1300').trim() || '1300';
  const wipAcct = (opts.wip_account_code || '1345').trim() || '1345';
  const varAcct = (opts.variance_account_code || '5112').trim() || '5112';

  const stdAbsorbed = Math.trunc(Number(opts.standard_absorbed_minor || 0));
  const useStdAndVariance = Boolean(opts.post_variance) && stdAbsorbed > 0;
  const fgValueMinor = useStdAndVariance ? stdAbsorbed : wipMinor;
  const varianceMinor = useStdAndVariance ? wipMinor - stdAbsorbed : 0;

  // Journal 1: Completion (Dr Finished Goods 1300, Cr WIP 1345)
  const completionInput: PostingJournalInput = {
    id: makeJournalId('pcomp'),
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'PRODUCTION_COMPLETION',
    source_id: opts.production_order_id,
    memo: `Production ${opts.order_no}: Finished goods completed (${producedQty} units)`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: fgAcct,
        debit_minor: fgValueMinor,
        credit_minor: 0,
        line_memo: `Finished goods received (${opts.order_no})`,
        dimension_tag: `prod:${opts.production_order_id}`,
      },
      {
        account_code: wipAcct,
        debit_minor: 0,
        credit_minor: fgValueMinor,
        line_memo: `WIP relieved on completion (${opts.order_no})`,
        dimension_tag: `prod:${opts.production_order_id}`,
      },
    ],
  };

  let varianceJournal: {
    journal_input: PostingJournalInput;
    journal_entry: JournalEntryRecord;
  } | null = null;

  if (varianceMinor !== 0) {
    const absVar = Math.abs(varianceMinor);
    const unfavorable = varianceMinor > 0;
    const varInput: PostingJournalInput = {
      id: makeJournalId('pvar'),
      business_id: opts.business_id,
      legal_entity_id: opts.legal_entity_id,
      branch_id: opts.branch_id,
      entry_date: opts.entry_date,
      source_type: 'PRODUCTION_VARIANCE',
      source_id: opts.production_order_id,
      memo: `Production ${opts.order_no}: ${unfavorable ? 'Unfavorable' : 'Favorable'} manufacturing cost variance`,
      created_by: opts.created_by,
      lines: unfavorable
        ? [
            {
              account_code: varAcct,
              debit_minor: absVar,
              credit_minor: 0,
              line_memo: `Unfavorable mfg variance (${opts.order_no})`,
              dimension_tag: `prod:${opts.production_order_id}`,
            },
            {
              account_code: wipAcct,
              debit_minor: 0,
              credit_minor: absVar,
              line_memo: `Clear residual WIP variance (${opts.order_no})`,
              dimension_tag: `prod:${opts.production_order_id}`,
            },
          ]
        : [
            {
              account_code: wipAcct,
              debit_minor: absVar,
              credit_minor: 0,
              line_memo: `Favorable WIP variance credit (${opts.order_no})`,
              dimension_tag: `prod:${opts.production_order_id}`,
            },
            {
              account_code: varAcct,
              debit_minor: 0,
              credit_minor: absVar,
              line_memo: `Favorable mfg variance (${opts.order_no})`,
              dimension_tag: `prod:${opts.production_order_id}`,
            },
          ],
    };
    varianceJournal = {
      journal_input: varInput,
      journal_entry: assertBalancedManufacturingJournal(varInput),
    };
  }

  return {
    finished_goods_value_minor: fgValueMinor,
    finished_unit_cost_minor: Math.round(fgValueMinor / producedQty),
    variance_minor: varianceMinor,
    completion_journal: {
      journal_input: completionInput,
      journal_entry: assertBalancedManufacturingJournal(completionInput),
    },
    variance_journal: varianceJournal,
  };
}
