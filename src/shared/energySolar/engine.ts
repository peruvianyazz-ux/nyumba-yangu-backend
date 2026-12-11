import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  EnergyEquipmentRecord,
  EnergyFuelPumpRecord,
  EnergyFuelShiftReconRecord,
  EnergyInstallMilestoneRecord,
  EnergyInstallProjectRecord,
  EnergyLcoeAssumptions,
  EnergyLcoeResult,
  EnergyLcoeYearRow,
  EnergyLpgCylinderRecord,
  EnergyMaintenanceContractRecord,
  EnergyPaymentMethod,
  EnergyPaygInstallmentRecord,
  EnergyPaygPlanRecord,
  EnergyPolicyRuleKey,
  EnergyPolicyRuleRecord,
  EnergyPolicyVerificationStatus,
  EnergyRegulatorLicenceRecord,
  EnergyReportsSummary,
  EnergyVisitPaymentMethod,
  EnergyWarrantyClaimRecord,
  FuelVarianceStatus,
  LpgTransactionType,
  PaygLockStatus,
  ResolvedEnergyPolicy,
  SolarQuoteBomLineInput,
  SolarQuoteRecord,
} from './types.ts';

export class EnergyDomainError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function minorToKesDisplay(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

function roundPct2(num: number): number {
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function toPostingJournalInput(
  entry: JournalEntryRecord,
  sourceType: ErpJournalSourceType
): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id,
    entry_date: entry.entry_date,
    source_type: sourceType,
    source_id: entry.source_id || '',
    memo: entry.memo,
    currency: entry.currency,
    created_by: entry.created_by,
    lines: (entry.lines || []).map((l) => ({
      account_code: l.account_code,
      debit_minor: Math.round(Number(l.debit_kes || 0) * 100),
      credit_minor: Math.round(Number(l.credit_kes || 0) * 100),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  };
}

export function energyPaymentAccountCode(method: EnergyPaymentMethod | EnergyVisitPaymentMethod): string {
  if (method === 'cash') return '1010';
  if (method === 'mpesa') return '1020';
  if (method === 'bank') return '1030';
  return '1100';
}

const DEFAULT_POLICY_STATUSES: Record<EnergyPolicyRuleKey, EnergyPolicyVerificationStatus> = {
  ENERGY_SOLAR_VAT_RATE_BPS: 'NEEDS_VERIFICATION',
  ENERGY_SOLAR_VAT_TAX_TY_CD: 'NEEDS_VERIFICATION',
  ENERGY_FUEL_VAT_RATE_BPS: 'NEEDS_VERIFICATION',
  ENERGY_LPG_VAT_RATE_BPS: 'NEEDS_VERIFICATION',
  PAYG_GRACE_DAYS: 'NEEDS_VERIFICATION',
  PAYG_ARREARS_LOCKOUT_DAYS: 'NEEDS_VERIFICATION',
  PAYG_LATE_FEE_BPS: 'NEEDS_VERIFICATION',
  LPG_DEFAULT_6KG_DEPOSIT_MINOR: 'NEEDS_VERIFICATION',
  LPG_DEFAULT_13KG_DEPOSIT_MINOR: 'NEEDS_VERIFICATION',
  LPG_DEFAULT_50KG_DEPOSIT_MINOR: 'NEEDS_VERIFICATION',
  FUEL_PUMP_VARIANCE_TOLERANCE_BPS: 'NEEDS_VERIFICATION',
  WARRANTY_PROVISION_BPS: 'NEEDS_VERIFICATION',
};

export function resolveEffectiveEnergyPolicy(
  rules: readonly EnergyPolicyRuleRecord[],
  businessId: string,
  branchId = 'main',
  asOfDate = new Date().toISOString().slice(0, 10)
): ResolvedEnergyPolicy {
  const cleanDate = asOfDate.slice(0, 10);
  const statuses: Record<EnergyPolicyRuleKey, EnergyPolicyVerificationStatus> = {
    ...DEFAULT_POLICY_STATUSES,
  };

  const pick = (key: EnergyPolicyRuleKey): EnergyPolicyRuleRecord | null => {
    const candidates = rules
      .filter((r) => {
        if (!r || Number(r.active ?? 1) === 0) return false;
        if (r.rule_key !== key) return false;
        if (r.business_id !== businessId && r.business_id !== '*') return false;
        if (r.branch_id !== branchId && r.branch_id !== 'main' && r.branch_id !== '*') return false;
        if (r.effective_from > cleanDate) return false;
        if (r.effective_to && r.effective_to < cleanDate) return false;
        return true;
      })
      .sort((a, b) => {
        const branchScoreA = a.branch_id === branchId ? 2 : a.branch_id === 'main' ? 1 : 0;
        const branchScoreB = b.branch_id === branchId ? 2 : b.branch_id === 'main' ? 1 : 0;
        if (branchScoreB !== branchScoreA) return branchScoreB - branchScoreA;
        if (b.effective_from !== a.effective_from) {
          return b.effective_from.localeCompare(a.effective_from);
        }
        return (b.updated_at || '').localeCompare(a.updated_at || '');
      });
    const best = candidates[0] || null;
    if (best) {
      statuses[key] = best.verification_status;
    }
    return best;
  };

  const sVat = pick('ENERGY_SOLAR_VAT_RATE_BPS');
  const sVatCd = pick('ENERGY_SOLAR_VAT_TAX_TY_CD');
  const fVat = pick('ENERGY_FUEL_VAT_RATE_BPS');
  const lVat = pick('ENERGY_LPG_VAT_RATE_BPS');
  const grace = pick('PAYG_GRACE_DAYS');
  const lockout = pick('PAYG_ARREARS_LOCKOUT_DAYS');
  const lateFee = pick('PAYG_LATE_FEE_BPS');
  const lpg6 = pick('LPG_DEFAULT_6KG_DEPOSIT_MINOR');
  const lpg13 = pick('LPG_DEFAULT_13KG_DEPOSIT_MINOR');
  const lpg50 = pick('LPG_DEFAULT_50KG_DEPOSIT_MINOR');
  const fuelTol = pick('FUEL_PUMP_VARIANCE_TOLERANCE_BPS');
  const warranty = pick('WARRANTY_PROVISION_BPS');

  const hasUnverifiedRules = Object.values(statuses).some((s) => s === 'NEEDS_VERIFICATION');
  const hasUnverifiedTaxRules =
    statuses.ENERGY_SOLAR_VAT_RATE_BPS === 'NEEDS_VERIFICATION' ||
    statuses.ENERGY_SOLAR_VAT_TAX_TY_CD === 'NEEDS_VERIFICATION' ||
    statuses.ENERGY_FUEL_VAT_RATE_BPS === 'NEEDS_VERIFICATION' ||
    statuses.ENERGY_LPG_VAT_RATE_BPS === 'NEEDS_VERIFICATION';

  return {
    energy_solar_vat_rate_bps: Math.max(0, Math.min(10000, Math.trunc(sVat?.value_int ?? 0))),
    energy_solar_vat_tax_ty_cd: (sVatCd?.text_value || 'C').trim().toUpperCase(),
    energy_fuel_vat_rate_bps: Math.max(0, Math.min(10000, Math.trunc(fVat?.value_int ?? 0))),
    energy_lpg_vat_rate_bps: Math.max(0, Math.min(10000, Math.trunc(lVat?.value_int ?? 0))),
    payg_grace_days: Math.max(0, Math.trunc(grace?.value_int ?? 3)),
    payg_arrears_lockout_days: Math.max(1, Math.trunc(lockout?.value_int ?? 7)),
    payg_late_fee_bps: Math.max(0, Math.min(10000, Math.trunc(lateFee?.value_int ?? 0))),
    lpg_default_6kg_deposit_minor: Math.max(0, Math.trunc(lpg6?.value_int ?? 0)),
    lpg_default_13kg_deposit_minor: Math.max(0, Math.trunc(lpg13?.value_int ?? 0)),
    lpg_default_50kg_deposit_minor: Math.max(0, Math.trunc(lpg50?.value_int ?? 0)),
    fuel_pump_variance_tolerance_bps: Math.max(0, Math.min(10000, Math.trunc(fuelTol?.value_int ?? 50))),
    warranty_provision_bps: Math.max(0, Math.min(10000, Math.trunc(warranty?.value_int ?? 200))),
    has_unverified_rules: hasUnverifiedRules,
    has_unverified_tax_rules: hasUnverifiedTaxRules,
    rule_statuses: statuses,
  };
}

export function addDaysIso(isoDate: string, days: number): string {
  const base = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return isoDate.slice(0, 10);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function diffDaysIso(earlierIso: string, laterIso: string): number {
  const a = Date.parse(`${earlierIso.slice(0, 10)}T00:00:00.000Z`);
  const b = Date.parse(`${laterIso.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86_400_000);
}

export interface ComputedBomLine extends SolarQuoteBomLineInput {
  line_seq: number;
  inverter_kva_x100: number;
  battery_kwh_x100: number;
  line_cost_minor: number;
  line_total_minor: number;
}

export function computeSolarBomQuoteTotals(opts: {
  bom_lines: readonly SolarQuoteBomLineInput[];
  labour_minor: number;
  discount_minor: number;
  solar_vat_rate_bps: number;
}): {
  lines: ComputedBomLine[];
  total_panel_wp: number;
  total_inverter_kva_x100: number;
  total_battery_kwh_x100: number;
  bom_subtotal_minor: number;
  labour_minor: number;
  discount_minor: number;
  tax_minor: number;
  total_minor: number;
  total_cost_minor: number;
  margin_bps: number;
} {
  if (!opts.bom_lines.length) {
    throw new EnergyDomainError(400, 'BOM_EMPTY', 'Add at least one solar BOM component line.');
  }
  let totalPanelWp = 0;
  let totalInverterKvaX100 = 0;
  let totalBatteryKwhX100 = 0;
  let bomSubtotalMinor = 0;
  let totalCostMinor = 0;

  const lines: ComputedBomLine[] = opts.bom_lines.map((line, idx) => {
    const qty = Math.max(1, Math.trunc(Number(line.qty || 1)));
    const unitCostMinor = Math.max(0, Math.round(Number(line.unit_cost_minor || 0)));
    const unitPriceMinor = Math.max(0, Math.round(Number(line.unit_price_minor || 0)));
    const ratedWp = Math.max(0, Math.round(Number(line.rated_wp || 0)));
    const invKvaX100 = Math.max(0, Math.round(Number(line.inverter_kva || 0) * 100));
    const batKwhX100 = Math.max(0, Math.round(Number(line.battery_kwh || 0) * 100));
    const lineCostMinor = qty * unitCostMinor;
    const lineTotalMinor = qty * unitPriceMinor;

    if (line.component_type === 'PANEL') {
      totalPanelWp += ratedWp * qty;
    } else if (line.component_type === 'INVERTER') {
      totalInverterKvaX100 += invKvaX100 * qty;
    } else if (line.component_type === 'BATTERY') {
      totalBatteryKwhX100 += batKwhX100 * qty;
    }

    bomSubtotalMinor += lineTotalMinor;
    totalCostMinor += lineCostMinor;

    return {
      ...line,
      line_seq: idx + 1,
      qty,
      rated_wp: ratedWp,
      inverter_kva: line.inverter_kva ?? 0,
      battery_kwh: line.battery_kwh ?? 0,
      inverter_kva_x100: invKvaX100,
      battery_kwh_x100: batKwhX100,
      voltage_v: Math.max(0, Math.round(Number(line.voltage_v || 0))),
      warranty_months: Math.max(0, Math.round(Number(line.warranty_months ?? 12))),
      unit_cost_minor: unitCostMinor,
      unit_price_minor: unitPriceMinor,
      line_cost_minor: lineCostMinor,
      line_total_minor: lineTotalMinor,
    };
  });

  const labourMinor = Math.max(0, Math.round(Number(opts.labour_minor || 0)));
  const rawGrossBeforeDiscount = bomSubtotalMinor + labourMinor;
  const discountMinor = Math.min(rawGrossBeforeDiscount, Math.max(0, Math.round(Number(opts.discount_minor || 0))));
  const taxableBase = Math.max(0, rawGrossBeforeDiscount - discountMinor);
  const vatBps = Math.max(0, Math.min(10000, Math.round(Number(opts.solar_vat_rate_bps || 0))));
  const taxMinor = Math.round((taxableBase * vatBps) / 10000);
  const totalMinor = taxableBase + taxMinor;
  const marginMinor = taxableBase - totalCostMinor;
  const marginBps = taxableBase > 0 ? Math.round((marginMinor / taxableBase) * 10000) : 0;

  return {
    lines,
    total_panel_wp: totalPanelWp,
    total_inverter_kva_x100: totalInverterKvaX100,
    total_battery_kwh_x100: totalBatteryKwhX100,
    bom_subtotal_minor: bomSubtotalMinor,
    labour_minor: labourMinor,
    discount_minor: discountMinor,
    tax_minor: taxMinor,
    total_minor: totalMinor,
    total_cost_minor: totalCostMinor,
    margin_bps: marginBps,
  };
}

/**
 * Pure client-side financial calculator for Payback Period, ROI & Levelised Cost of Energy (LCOE).
 * Keeps heavy cashflow math off the Cloudflare Worker free tier.
 */
export function computePaybackRoiLcoe(assumptions: EnergyLcoeAssumptions): EnergyLcoeResult {
  const capex = Math.max(0, Number(assumptions.capex_kes || 0));
  const annualOpex = Math.max(0, Number(assumptions.annual_opex_kes || 0));
  const replacementKes = Math.max(0, Number(assumptions.replacement_kes || 0));
  const lifeYears = Math.max(1, Math.min(50, Math.trunc(Number(assumptions.project_life_years || 25))));
  const replacementYear = Math.max(1, Math.min(lifeYears, Math.trunc(Number(assumptions.replacement_year || 10))));
  const baseYieldKwh = Math.max(1, Number(assumptions.annual_yield_kwh || 1));
  const degradationRate = Math.max(0, Math.min(0.5, Number(assumptions.degradation_pct || 0) / 100));
  const discountRate = Math.max(0, Math.min(0.5, Number(assumptions.discount_rate_pct || 0) / 100));
  const baseTariff = Math.max(0, Number(assumptions.grid_tariff_kes_per_kwh || 0));
  const escalationRate = Math.max(0, Math.min(0.5, Number(assumptions.grid_escalation_pct || 0) / 100));

  const yearRows: EnergyLcoeYearRow[] = [];
  let cumCashflow = -capex;
  let cumDiscounted = -capex;
  let pvCosts = capex;
  let pvKwh = 0;
  let lifetimeKwh = 0;
  let lifetimeSavings = 0;
  let lifetimeCost = capex;
  let simplePaybackYears: number | null = capex === 0 ? 0 : null;
  let discountedPaybackYears: number | null = capex === 0 ? 0 : null;

  for (let y = 1; y <= lifeYears; y += 1) {
    const genKwh = baseYieldKwh * Math.pow(1 - degradationRate, y - 1);
    const tariff = baseTariff * Math.pow(1 + escalationRate, y - 1);
    const replCost = replacementKes > 0 && y === replacementYear ? replacementKes : 0;
    const annualCost = annualOpex + replCost;
    const annualSavings = genKwh * tariff;
    const netCashflow = annualSavings - annualCost;
    const discFactor = Math.pow(1 + discountRate, y);
    const discCashflow = netCashflow / discFactor;

    const prevCumCash = cumCashflow;
    const prevCumDisc = cumDiscounted;
    cumCashflow += netCashflow;
    cumDiscounted += discCashflow;

    if (simplePaybackYears === null && cumCashflow >= 0 && netCashflow > 0) {
      const frac = Math.abs(prevCumCash) / netCashflow;
      simplePaybackYears = roundPct2(y - 1 + Math.max(0, Math.min(1, frac)));
    }
    if (discountedPaybackYears === null && cumDiscounted >= 0 && discCashflow > 0) {
      const frac = Math.abs(prevCumDisc) / discCashflow;
      discountedPaybackYears = roundPct2(y - 1 + Math.max(0, Math.min(1, frac)));
    }

    pvCosts += annualCost / discFactor;
    pvKwh += genKwh / discFactor;
    lifetimeKwh += genKwh;
    lifetimeSavings += annualSavings;
    lifetimeCost += annualCost;

    yearRows.push({
      year: y,
      generation_kwh: Math.round(genKwh),
      grid_tariff_kes: roundPct2(tariff),
      annual_cost_kes: Math.round(annualCost),
      annual_savings_kes: Math.round(annualSavings),
      net_cashflow_kes: Math.round(netCashflow),
      cumulative_cashflow_kes: Math.round(cumCashflow),
      discounted_cashflow_kes: Math.round(discCashflow),
      cumulative_discounted_kes: Math.round(cumDiscounted),
    });
  }

  const netTotalBenefit = lifetimeSavings - lifetimeCost;
  const roiPct = capex > 0 ? roundPct2((netTotalBenefit / capex) * 100) : 0;
  const annualizedRoiPct = capex > 0 ? roundPct2(roiPct / lifeYears) : 0;
  const lcoeKesPerKwh = pvKwh > 0 ? roundPct2(pvCosts / pvKwh) : 0;

  return {
    simple_payback_years: simplePaybackYears,
    discounted_payback_years: discountedPaybackYears,
    roi_pct: roiPct,
    annualized_roi_pct: annualizedRoiPct,
    lcoe_kes_per_kwh: lcoeKesPerKwh,
    npv_kes: Math.round(cumDiscounted),
    lifetime_generation_kwh: Math.round(lifetimeKwh),
    lifetime_gross_savings_kes: Math.round(lifetimeSavings),
    lifetime_total_cost_kes: Math.round(lifetimeCost),
    year_rows: yearRows,
  };
}

export interface PaygScheduleLineDraft {
  installment_seq: number;
  due_date: string;
  principal_due_minor: number;
}

export function generatePaygScheduleMinor(opts: {
  financed_minor: number;
  installment_count: number;
  interval_days: number;
  start_date: string;
}): PaygScheduleLineDraft[] {
  const financed = Math.max(0, Math.round(Number(opts.financed_minor || 0)));
  const count = Math.max(1, Math.min(120, Math.trunc(Number(opts.installment_count || 1))));
  const intervalDays = Math.max(1, Math.min(366, Math.trunc(Number(opts.interval_days || 30))));
  const startDate = opts.start_date.slice(0, 10);

  const baseAmt = Math.floor(financed / count);
  const remainder = financed - baseAmt * count;
  const lines: PaygScheduleLineDraft[] = [];

  for (let i = 0; i < count; i += 1) {
    const dueDate = addDaysIso(startDate, intervalDays * (i + 1));
    lines.push({
      installment_seq: i + 1,
      due_date: dueDate,
      principal_due_minor: baseAmt + (i < remainder ? 1 : 0),
    });
  }
  return lines;
}

export interface PaygArrearsEvaluationPlanPatch {
  plan_id: string;
  arrears_days: number;
  lock_status: PaygLockStatus;
  late_fee_added_minor: number;
  new_late_fee_accrued_minor: number;
  new_balance_minor: number;
  next_due_date: string | null;
  last_token_code: string | null;
}

export interface PaygArrearsEvaluationInstallmentPatch {
  installment_id: string;
  status: 'PENDING' | 'DUE' | 'OVERDUE' | 'PAID';
  late_fee_minor: number;
}

/**
 * Evaluates PAYG installment arrears, applies effective-dated late fee bps after grace window,
 * and switches device lock status between UNLOCKED / ARREARS_WARNING / LOCKED / PAID_OFF.
 */
export function evaluatePaygArrears(opts: {
  plans: readonly EnergyPaygPlanRecord[];
  installments: readonly EnergyPaygInstallmentRecord[];
  asOfDate?: string;
}): {
  plan_patches: PaygArrearsEvaluationPlanPatch[];
  installment_patches: PaygArrearsEvaluationInstallmentPatch[];
  newly_locked_count: number;
  warning_count: number;
  late_fee_total_minor: number;
} {
  const asOfDate = (opts.asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const instByPlan = new Map<string, EnergyPaygInstallmentRecord[]>();
  for (const inst of opts.installments) {
    const list = instByPlan.get(inst.plan_id) || [];
    list.push(inst);
    instByPlan.set(inst.plan_id, list);
  }

  const planPatches: PaygArrearsEvaluationPlanPatch[] = [];
  const installmentPatches: PaygArrearsEvaluationInstallmentPatch[] = [];
  let newlyLockedCount = 0;
  let warningCount = 0;
  let lateFeeTotalMinor = 0;

  for (const plan of opts.plans) {
    const lines = [...(instByPlan.get(plan.id) || [])].sort(
      (a, b) => a.installment_seq - b.installment_seq
    );
    if (plan.balance_minor <= 0) {
      if (plan.lock_status !== 'PAID_OFF' || plan.arrears_days !== 0) {
        planPatches.push({
          plan_id: plan.id,
          arrears_days: 0,
          lock_status: 'PAID_OFF',
          late_fee_added_minor: 0,
          new_late_fee_accrued_minor: plan.late_fee_accrued_minor,
          new_balance_minor: 0,
          next_due_date: null,
          last_token_code: plan.last_token_code || `PAIDOFF-${plan.account_no}`,
        });
      }
      continue;
    }

    let maxOverdueDays = 0;
    let addedLateFeeForPlan = 0;
    let nextDueDate: string | null = null;

    for (const inst of lines) {
      const dueTotal = inst.principal_due_minor + inst.late_fee_minor;
      if (inst.paid_minor >= dueTotal) {
        if (inst.status !== 'PAID') {
          installmentPatches.push({
            installment_id: inst.id,
            status: 'PAID',
            late_fee_minor: inst.late_fee_minor,
          });
        }
        continue;
      }
      if (!nextDueDate) nextDueDate = inst.due_date;

      const overdueDays = diffDaysIso(inst.due_date, asOfDate);
      if (overdueDays > 0) {
        maxOverdueDays = Math.max(maxOverdueDays, overdueDays);
        let newLateFee = inst.late_fee_minor;
        if (overdueDays > plan.grace_days && plan.late_fee_bps > 0 && inst.late_fee_minor === 0) {
          const unpaidPrincipal = Math.max(0, inst.principal_due_minor - inst.paid_minor);
          const fee = Math.round((unpaidPrincipal * plan.late_fee_bps) / 10000);
          if (fee > 0) {
            newLateFee = fee;
            addedLateFeeForPlan += fee;
          }
        }
        const nextStatus = overdueDays > plan.grace_days ? 'OVERDUE' : 'DUE';
        if (inst.status !== nextStatus || newLateFee !== inst.late_fee_minor) {
          installmentPatches.push({
            installment_id: inst.id,
            status: nextStatus,
            late_fee_minor: newLateFee,
          });
        }
      } else if (overdueDays === 0 && inst.status !== 'DUE') {
        installmentPatches.push({
          installment_id: inst.id,
          status: 'DUE',
          late_fee_minor: inst.late_fee_minor,
        });
      }
    }

    let nextLockStatus: PaygLockStatus = 'UNLOCKED';
    if (maxOverdueDays >= Math.max(1, plan.lockout_days)) {
      nextLockStatus = 'LOCKED';
      if (plan.lock_status !== 'LOCKED') newlyLockedCount += 1;
    } else if (maxOverdueDays > 0) {
      nextLockStatus = 'ARREARS_WARNING';
      warningCount += 1;
    }

    lateFeeTotalMinor += addedLateFeeForPlan;
    const newLateFeeAccrued = plan.late_fee_accrued_minor + addedLateFeeForPlan;
    const newBalance = Math.max(0, plan.balance_minor + addedLateFeeForPlan);
    const nextToken = nextLockStatus === 'LOCKED' ? 'LOCKED-ARREARS' : plan.last_token_code;

    if (
      plan.arrears_days !== maxOverdueDays ||
      plan.lock_status !== nextLockStatus ||
      addedLateFeeForPlan > 0 ||
      plan.next_due_date !== nextDueDate
    ) {
      planPatches.push({
        plan_id: plan.id,
        arrears_days: maxOverdueDays,
        lock_status: nextLockStatus,
        late_fee_added_minor: addedLateFeeForPlan,
        new_late_fee_accrued_minor: newLateFeeAccrued,
        new_balance_minor: newBalance,
        next_due_date: nextDueDate,
        last_token_code: nextToken,
      });
    }
  }

  return {
    plan_patches: planPatches,
    installment_patches: installmentPatches,
    newly_locked_count: newlyLockedCount,
    warning_count: warningCount,
    late_fee_total_minor: lateFeeTotalMinor,
  };
}

export function computeFuelShiftReconciliation(opts: {
  opening_meter_ml: number;
  closing_meter_ml: number;
  test_return_ml: number;
  unit_price_minor: number;
  cost_price_minor: number;
  fuel_vat_rate_bps: number;
  tolerance_bps: number;
  cash_collected_minor: number;
  mpesa_collected_minor: number;
  card_collected_minor: number;
  credit_collected_minor: number;
}): {
  metered_ml: number;
  expected_gross_minor: number;
  tax_minor: number;
  expected_net_minor: number;
  expected_cogs_minor: number;
  collected_total_minor: number;
  variance_minor: number;
  variance_status: FuelVarianceStatus;
} {
  const openMl = Math.max(0, Math.round(Number(opts.opening_meter_ml || 0)));
  const closeMl = Math.max(0, Math.round(Number(opts.closing_meter_ml || 0)));
  if (closeMl < openMl) {
    throw new EnergyDomainError(
      400,
      'INVALID_METER_READING',
      'Closing pump meter reading cannot be less than opening meter reading.'
    );
  }
  const testMl = Math.max(0, Math.round(Number(opts.test_return_ml || 0)));
  const rawDispensedMl = closeMl - openMl;
  if (testMl > rawDispensedMl) {
    throw new EnergyDomainError(
      400,
      'INVALID_TEST_RETURN',
      'Calibration test return litres cannot exceed gross metered litres.'
    );
  }
  const meteredMl = rawDispensedMl - testMl;
  const priceMinor = Math.max(0, Math.round(Number(opts.unit_price_minor || 0)));
  const costMinor = Math.max(0, Math.round(Number(opts.cost_price_minor || 0)));
  const expectedGrossMinor = Math.round((meteredMl * priceMinor) / 1000);
  const expectedCogsMinor = Math.round((meteredMl * costMinor) / 1000);

  const vatBps = Math.max(0, Math.min(10000, Math.round(Number(opts.fuel_vat_rate_bps || 0))));
  // Pump unit price is pump-display inclusive; derive tax fraction cleanly if vatBps > 0
  const expectedNetMinor =
    vatBps > 0 ? Math.round((expectedGrossMinor * 10000) / (10000 + vatBps)) : expectedGrossMinor;
  const taxMinor = Math.max(0, expectedGrossMinor - expectedNetMinor);

  const cashMinor = Math.max(0, Math.round(Number(opts.cash_collected_minor || 0)));
  const mpesaMinor = Math.max(0, Math.round(Number(opts.mpesa_collected_minor || 0)));
  const cardMinor = Math.max(0, Math.round(Number(opts.card_collected_minor || 0)));
  const creditMinor = Math.max(0, Math.round(Number(opts.credit_collected_minor || 0)));
  const collectedTotalMinor = cashMinor + mpesaMinor + cardMinor + creditMinor;
  const varianceMinor = collectedTotalMinor - expectedGrossMinor;

  const tolMinor = Math.round((expectedGrossMinor * Math.max(0, opts.tolerance_bps)) / 10000);
  let varianceStatus: FuelVarianceStatus = 'BALANCED';
  if (varianceMinor !== 0) {
    if (Math.abs(varianceMinor) > Math.max(tolMinor, 100)) {
      varianceStatus = 'FLAGGED_VARIANCE';
    } else {
      varianceStatus = varianceMinor > 0 ? 'OVER' : 'SHORT';
    }
  }

  return {
    metered_ml: meteredMl,
    expected_gross_minor: expectedGrossMinor,
    tax_minor: taxMinor,
    expected_net_minor: expectedNetMinor,
    expected_cogs_minor: expectedCogsMinor,
    collected_total_minor: collectedTotalMinor,
    variance_minor: varianceMinor,
    variance_status: varianceStatus,
  };
}

// --- Balanced Journal Builders (via src/shared/erpAccounting.ts) ---

export function buildEnergyProjectLabourJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  labour_log_id: string;
  project_id: string;
  project_no: string;
  technician_name: string;
  total_cost_minor: number;
  credit_account_code?: '1010' | '2200';
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.round(opts.total_cost_minor));
  if (amt <= 0) return null;
  const crAcct = opts.credit_account_code || '2200';
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ENERGY_PROJECT_COST',
    source_id: opts.labour_log_id,
    memo: `Solar project labour ${opts.project_no} · ${opts.technician_name}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '1345',
        debit_kes: minorToKesDisplay(amt),
        credit_kes: 0,
        line_memo: `Installation WIP labour (${opts.project_no})`,
        dimension_tag: `proj:${opts.project_id}`,
      },
      {
        account_code: crAcct,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(amt),
        line_memo: `Technician labour payable/paid (${opts.technician_name})`,
        dimension_tag: `proj:${opts.project_id}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'ENERGY_PROJECT_COST');
}

export function buildEnergyProjectBillingJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  milestone_id: string;
  project_id: string;
  project_no: string;
  milestone_title: string;
  amount_minor: number;
  tax_minor: number;
  wip_cost_release_minor?: number;
  created_by: string;
}): PostingJournalInput | null {
  const net = Math.max(0, Math.round(opts.amount_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const total = net + tax;
  const wipRelease = Math.max(0, Math.round(opts.wip_cost_release_minor || 0));
  if (total <= 0 && wipRelease <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [];

  if (total > 0) {
    lines.push({
      account_code: '1100',
      debit_kes: minorToKesDisplay(total),
      credit_kes: 0,
      line_memo: `Solar milestone billing ${opts.project_no} · ${opts.milestone_title}`,
      dimension_tag: `proj:${opts.project_id}`,
    });
    if (net > 0) {
      lines.push({
        account_code: '4025',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(net),
        line_memo: `Solar installation milestone revenue (${opts.project_no})`,
        dimension_tag: `proj:${opts.project_id}`,
      });
    }
    if (tax > 0) {
      lines.push({
        account_code: '2100',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(tax),
        line_memo: `Output VAT on ${opts.project_no}`,
        dimension_tag: `proj:${opts.project_id}`,
      });
    }
  }

  if (wipRelease > 0) {
    lines.push({
      account_code: '5025',
      debit_kes: minorToKesDisplay(wipRelease),
      credit_kes: 0,
      line_memo: `Solar installation COGS release (${opts.project_no})`,
      dimension_tag: `proj:${opts.project_id}`,
    });
    lines.push({
      account_code: '1345',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(wipRelease),
      line_memo: `Relieve solar WIP (${opts.project_no})`,
      dimension_tag: `proj:${opts.project_id}`,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ENERGY_PROJECT_BILLING',
    source_id: opts.milestone_id,
    memo: `Solar project milestone ${opts.project_no} · ${opts.milestone_title}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'ENERGY_PROJECT_BILLING');
}

export function buildEnergyMaintenanceVisitJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  visit_id: string;
  contract_no: string;
  billed_minor: number;
  tax_minor: number;
  payment_method: EnergyVisitPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const net = Math.max(0, Math.round(opts.billed_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const total = net + tax;
  if (total <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [
    {
      account_code: energyPaymentAccountCode(opts.payment_method),
      debit_kes: minorToKesDisplay(total),
      credit_kes: 0,
      line_memo: `O&M service fee ${opts.contract_no}`,
    },
    {
      account_code: '4025',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(net),
      line_memo: `Solar maintenance contract revenue (${opts.contract_no})`,
    },
  ];
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(tax),
      line_memo: `VAT on O&M contract ${opts.contract_no}`,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ENERGY_MAINTENANCE_BILLING',
    source_id: opts.visit_id,
    memo: `Maintenance visit billing · ${opts.contract_no}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'ENERGY_MAINTENANCE_BILLING');
}

export function buildEnergyWarrantyClaimJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  claim_id: string;
  claim_no: string;
  claim_cost_minor: number;
  draw_from_stock: boolean;
  use_warranty_reserve?: boolean;
  created_by: string;
}): PostingJournalInput | null {
  const cost = Math.max(0, Math.round(opts.claim_cost_minor));
  if (cost <= 0) return null;
  const drAcct = opts.use_warranty_reserve === false ? '5235' : '2400';
  const crAcct = opts.draw_from_stock ? '1210' : '1010';
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ENERGY_WARRANTY_CLAIM',
    source_id: opts.claim_id,
    memo: `Equipment warranty claim ${opts.claim_no}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: drAcct,
        debit_kes: minorToKesDisplay(cost),
        credit_kes: 0,
        line_memo: `Warranty fulfillment ${opts.claim_no}`,
      },
      {
        account_code: crAcct,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(cost),
        line_memo: opts.draw_from_stock
          ? `Replacement kit stock issued (${opts.claim_no})`
          : `Warranty repair payout (${opts.claim_no})`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'ENERGY_WARRANTY_CLAIM');
}

export function buildEnergyPaygOriginationJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  plan_id: string;
  account_no: string;
  principal_minor: number;
  deposit_minor: number;
  tax_minor: number;
  cost_minor: number;
  deposit_method: EnergyPaymentMethod;
  warranty_provision_bps?: number;
  created_by: string;
}): PostingJournalInput | null {
  const principal = Math.max(0, Math.round(opts.principal_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const gross = principal + tax;
  const deposit = Math.min(gross, Math.max(0, Math.round(opts.deposit_minor)));
  const financed = Math.max(0, gross - deposit);
  const cost = Math.max(0, Math.round(opts.cost_minor));
  if (gross <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [];

  if (deposit > 0) {
    lines.push({
      account_code: energyPaymentAccountCode(opts.deposit_method),
      debit_kes: minorToKesDisplay(deposit),
      credit_kes: 0,
      line_memo: `PAYG deposit received ${opts.account_no}`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
  }
  if (financed > 0) {
    lines.push({
      account_code: '1120',
      debit_kes: minorToKesDisplay(financed),
      credit_kes: 0,
      line_memo: `PAYG solar instalment receivable ${opts.account_no}`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
  }
  lines.push({
    account_code: '4010',
    debit_kes: 0,
    credit_kes: minorToKesDisplay(principal),
    line_memo: `PAYG solar kit sale ${opts.account_no}`,
    dimension_tag: `payg:${opts.plan_id}`,
  });
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(tax),
      line_memo: `Output VAT on PAYG ${opts.account_no}`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
  }
  if (cost > 0) {
    lines.push({
      account_code: '5025',
      debit_kes: minorToKesDisplay(cost),
      credit_kes: 0,
      line_memo: `PAYG solar hardware COGS ${opts.account_no}`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
    lines.push({
      account_code: '1210',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(cost),
      line_memo: `Relieve solar kit stock ${opts.account_no}`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
  }
  const warBps = Math.max(0, Math.min(2000, Math.round(Number(opts.warranty_provision_bps || 0))));
  const warAmt = warBps > 0 ? Math.round((principal * warBps) / 10000) : 0;
  if (warAmt > 0) {
    lines.push({
      account_code: '5235',
      debit_kes: minorToKesDisplay(warAmt),
      credit_kes: 0,
      line_memo: `PAYG warranty reserve accrual (${opts.account_no})`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
    lines.push({
      account_code: '2400',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(warAmt),
      line_memo: `Solar warranty reserve (${opts.account_no})`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ENERGY_PAYG_ORIGINATION',
    source_id: opts.plan_id,
    memo: `PAYG solar origination ${opts.account_no}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'ENERGY_PAYG_ORIGINATION');
}

export function buildEnergyPaygCollectionJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  payment_id: string;
  plan_id: string;
  receipt_no: string;
  account_no: string;
  principal_collected_minor: number;
  late_fee_collected_minor: number;
  payment_method: EnergyPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const prin = Math.max(0, Math.round(opts.principal_collected_minor));
  const late = Math.max(0, Math.round(opts.late_fee_collected_minor));
  const total = prin + late;
  if (total <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: energyPaymentAccountCode(opts.payment_method),
      debit_kes: minorToKesDisplay(total),
      credit_kes: 0,
      line_memo: `PAYG receipt ${opts.receipt_no} (${opts.account_no})`,
      dimension_tag: `payg:${opts.plan_id}`,
    },
  ];
  if (prin > 0) {
    lines.push({
      account_code: '1120',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(prin),
      line_memo: `Settle PAYG receivable ${opts.account_no}`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
  }
  if (late > 0) {
    lines.push({
      account_code: '4027',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(late),
      line_memo: `PAYG arrears late fee revenue (${opts.account_no})`,
      dimension_tag: `payg:${opts.plan_id}`,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ENERGY_PAYG_COLLECTION',
    source_id: opts.payment_id,
    memo: `PAYG collection ${opts.receipt_no} · ${opts.account_no}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'ENERGY_PAYG_COLLECTION');
}

export function buildEnergyLpgTransactionJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  tx_id: string;
  tx_no: string;
  tx_type: LpgTransactionType;
  cylinder_label: string;
  deposit_amount_minor: number;
  gas_revenue_minor: number;
  tax_minor: number;
  cogs_minor: number;
  payment_method: EnergyPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const dep = Math.max(0, Math.round(opts.deposit_amount_minor));
  const gas = Math.max(0, Math.round(opts.gas_revenue_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const cogs = Math.max(0, Math.round(opts.cogs_minor));
  const cashAcct = energyPaymentAccountCode(opts.payment_method);

  if (opts.tx_type === 'RETURN_REFUND') {
    if (dep <= 0) return null;
    const entry = buildBalancedJournalEntry({
      id: opts.journal_id,
      business_id: opts.business_id,
      branch_id: opts.branch_id,
      entry_date: opts.entry_date,
      source_type: 'ENERGY_LPG_DEPOSIT_REFUND',
      source_id: opts.tx_id,
      memo: `LPG cylinder deposit refund ${opts.tx_no} · ${opts.cylinder_label}`,
      created_by: opts.created_by,
      lines: [
        {
          account_code: '2310',
          debit_kes: minorToKesDisplay(dep),
          credit_kes: 0,
          line_memo: `Refund LPG deposit liability (${opts.cylinder_label})`,
        },
        {
          account_code: cashAcct,
          debit_kes: 0,
          credit_kes: minorToKesDisplay(dep),
          line_memo: `Paid customer LPG deposit refund via ${opts.payment_method}`,
        },
      ],
    });
    return toPostingJournalInput(entry, 'ENERGY_LPG_DEPOSIT_REFUND');
  }

  if (opts.tx_type === 'RESTOCK_FULL') {
    if (cogs <= 0) return null;
    const entry = buildBalancedJournalEntry({
      id: opts.journal_id,
      business_id: opts.business_id,
      branch_id: opts.branch_id,
      entry_date: opts.entry_date,
      source_type: 'RESTOCK',
      source_id: opts.tx_id,
      memo: `LPG cylinder refill stock-in ${opts.tx_no} · ${opts.cylinder_label}`,
      created_by: opts.created_by,
      lines: [
        {
          account_code: '1210',
          debit_kes: minorToKesDisplay(cogs),
          credit_kes: 0,
          line_memo: `LPG gas inventory received (${opts.cylinder_label})`,
        },
        {
          account_code: cashAcct,
          debit_kes: 0,
          credit_kes: minorToKesDisplay(cogs),
          line_memo: `Paid LPG bulk refill (${opts.tx_no})`,
        },
      ],
    });
    return toPostingJournalInput(entry, 'RESTOCK');
  }

  // ISSUE_DEPOSIT or SWAP_REFILL
  const totalIn = dep + gas + tax;
  if (totalIn <= 0 && cogs <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  if (totalIn > 0) {
    lines.push({
      account_code: cashAcct,
      debit_kes: minorToKesDisplay(totalIn),
      credit_kes: 0,
      line_memo: `${opts.tx_type === 'ISSUE_DEPOSIT' ? 'LPG cylinder deposit + gas' : 'LPG refill swap'} (${opts.tx_no})`,
    });
  }
  if (dep > 0) {
    lines.push({
      account_code: '2310',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(dep),
      line_memo: `Refundable LPG cylinder deposit liability (${opts.cylinder_label})`,
    });
  }
  if (gas > 0) {
    lines.push({
      account_code: '4026',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(gas),
      line_memo: `LPG gas sales revenue (${opts.cylinder_label})`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(tax),
      line_memo: `Output VAT on LPG (${opts.tx_no})`,
    });
  }
  if (cogs > 0) {
    lines.push({
      account_code: '5010',
      debit_kes: minorToKesDisplay(cogs),
      credit_kes: 0,
      line_memo: `LPG gas COGS (${opts.cylinder_label})`,
    });
    lines.push({
      account_code: '1210',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(cogs),
      line_memo: `Relieve LPG stock (${opts.tx_no})`,
    });
  }

  const sourceType: ErpJournalSourceType =
    opts.tx_type === 'ISSUE_DEPOSIT' ? 'ENERGY_LPG_DEPOSIT_ISSUE' : 'ENERGY_LPG_REFILL_SALE';
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: sourceType,
    source_id: opts.tx_id,
    memo: `${opts.tx_type === 'ISSUE_DEPOSIT' ? 'LPG deposit & fill' : 'LPG refill swap'} ${opts.tx_no}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, sourceType);
}

export function buildEnergyFuelShiftJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  shift_id: string;
  shift_no: string;
  pump_label: string;
  cash_collected_minor: number;
  mpesa_collected_minor: number;
  card_collected_minor: number;
  credit_collected_minor: number;
  expected_net_minor: number;
  tax_minor: number;
  expected_cogs_minor: number;
  variance_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  const cash = Math.max(0, Math.round(opts.cash_collected_minor));
  const mpesa = Math.max(0, Math.round(opts.mpesa_collected_minor));
  const card = Math.max(0, Math.round(opts.card_collected_minor));
  const credit = Math.max(0, Math.round(opts.credit_collected_minor));
  const net = Math.max(0, Math.round(opts.expected_net_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const cogs = Math.max(0, Math.round(opts.expected_cogs_minor));
  const variance = Math.round(opts.variance_minor);

  if (net + tax <= 0 && cash + mpesa + card + credit <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
  }> = [];

  if (cash > 0) {
    lines.push({
      account_code: '1010',
      debit_kes: minorToKesDisplay(cash),
      credit_kes: 0,
      line_memo: `Forecourt cash tender (${opts.shift_no})`,
    });
  }
  if (mpesa > 0) {
    lines.push({
      account_code: '1020',
      debit_kes: minorToKesDisplay(mpesa),
      credit_kes: 0,
      line_memo: `Forecourt M-Pesa tender (${opts.shift_no})`,
    });
  }
  if (card > 0) {
    lines.push({
      account_code: '1030',
      debit_kes: minorToKesDisplay(card),
      credit_kes: 0,
      line_memo: `Forecourt card/fleet card tender (${opts.shift_no})`,
    });
  }
  if (credit > 0) {
    lines.push({
      account_code: '1100',
      debit_kes: minorToKesDisplay(credit),
      credit_kes: 0,
      line_memo: `Fleet account fuel credit (${opts.shift_no})`,
    });
  }
  if (variance < 0) {
    lines.push({
      account_code: '5235',
      debit_kes: minorToKesDisplay(Math.abs(variance)),
      credit_kes: 0,
      line_memo: `Fuel pump shift cash/meter shortage (${opts.shift_no})`,
    });
  }

  if (net > 0) {
    lines.push({
      account_code: '4026',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(net),
      line_memo: `Metered fuel revenue (${opts.pump_label})`,
    });
  }
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(tax),
      line_memo: `Fuel VAT output (${opts.shift_no})`,
    });
  }
  if (variance > 0) {
    lines.push({
      account_code: '5235',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(variance),
      line_memo: `Fuel pump shift overage recovery (${opts.shift_no})`,
    });
  }

  if (cogs > 0) {
    lines.push({
      account_code: '5010',
      debit_kes: minorToKesDisplay(cogs),
      credit_kes: 0,
      line_memo: `Fuel COGS (${opts.pump_label})`,
    });
    lines.push({
      account_code: '1210',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(cogs),
      line_memo: `Relieve fuel tank stock (${opts.pump_label})`,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ENERGY_FUEL_SHIFT_RECON',
    source_id: opts.shift_id,
    memo: `Fuel pump shift recon ${opts.shift_no} · ${opts.pump_label}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'ENERGY_FUEL_SHIFT_RECON');
}

export function computeEnergyReports(opts: {
  quotes: readonly SolarQuoteRecord[];
  projects: readonly EnergyInstallProjectRecord[];
  equipment: readonly EnergyEquipmentRecord[];
  warranty_claims: readonly EnergyWarrantyClaimRecord[];
  maintenance_contracts: readonly EnergyMaintenanceContractRecord[];
  payg_plans: readonly EnergyPaygPlanRecord[];
  lpg_cylinders: readonly EnergyLpgCylinderRecord[];
  fuel_pumps: readonly EnergyFuelPumpRecord[];
  fuel_reconciliations: readonly EnergyFuelShiftReconRecord[];
  licences: readonly EnergyRegulatorLicenceRecord[];
  resolved_policy: ResolvedEnergyPolicy;
  policies_count?: number;
}): EnergyReportsSummary {
  let quotesPipelineMinor = 0;
  for (const q of opts.quotes) {
    if (q.status !== 'REJECTED') {
      quotesPipelineMinor += Number(q.total_minor || 0);
    }
  }

  let activeProjectsCount = 0;
  let projectContractValueMinor = 0;
  let projectBilledMinor = 0;
  for (const p of opts.projects) {
    if (p.status !== 'HANDED_OVER') activeProjectsCount += 1;
    projectContractValueMinor += Number(p.contract_value_minor || 0);
    projectBilledMinor += Number(p.billed_minor || 0);
  }

  const openWarrantyClaimsCount = opts.warranty_claims.filter(
    (c) => c.status === 'OPEN' || c.status === 'RMA_SUBMITTED'
  ).length;
  const activeMaintCount = opts.maintenance_contracts.filter((c) => c.status === 'ACTIVE').length;

  let paygOutstandingMinor = 0;
  let paygWarningCount = 0;
  let paygLockedCount = 0;
  for (const plan of opts.payg_plans) {
    paygOutstandingMinor += Number(plan.balance_minor || 0);
    if (plan.lock_status === 'ARREARS_WARNING') paygWarningCount += 1;
    if (plan.lock_status === 'LOCKED') paygLockedCount += 1;
  }

  let lpgFullQty = 0;
  let lpgEmptyQty = 0;
  let lpgDepositLiabilityMinor = 0;
  for (const cyl of opts.lpg_cylinders) {
    lpgFullQty += Number(cyl.full_qty || 0);
    lpgEmptyQty += Number(cyl.empty_qty || 0);
    lpgDepositLiabilityMinor += Number(cyl.total_deposit_liability_minor || 0);
  }

  let fuelTotalMeteredMl = 0;
  let fuelNetVarianceMinor = 0;
  for (const rec of opts.fuel_reconciliations) {
    fuelTotalMeteredMl += Number(rec.metered_ml || 0);
    fuelNetVarianceMinor += Number(rec.variance_minor || 0);
  }

  const unverifiedLicencesCount = opts.licences.filter(
    (l) => l.verification_status === 'NEEDS_VERIFICATION'
  ).length;
  const unverifiedPoliciesCount = Object.values(opts.resolved_policy.rule_statuses).filter(
    (s) => s === 'NEEDS_VERIFICATION'
  ).length;

  return {
    quotes_count: opts.quotes.length,
    quotes_pipeline_minor: quotesPipelineMinor,
    active_projects_count: activeProjectsCount,
    project_contract_value_minor: projectContractValueMinor,
    project_billed_minor: projectBilledMinor,
    equipment_count: opts.equipment.length,
    open_warranty_claims_count: openWarrantyClaimsCount,
    active_maintenance_contracts_count: activeMaintCount,
    payg_plans_count: opts.payg_plans.length,
    payg_outstanding_minor: paygOutstandingMinor,
    payg_arrears_warning_count: paygWarningCount,
    payg_locked_count: paygLockedCount,
    lpg_full_cylinders_qty: lpgFullQty,
    lpg_empty_cylinders_qty: lpgEmptyQty,
    lpg_deposit_liability_minor: lpgDepositLiabilityMinor,
    fuel_pumps_count: opts.fuel_pumps.length,
    fuel_shift_reconciliations_count: opts.fuel_reconciliations.length,
    fuel_total_metered_ml: fuelTotalMeteredMl,
    fuel_net_variance_minor: fuelNetVarianceMinor,
    unverified_licences_count: unverifiedLicencesCount,
    unverified_policies_count: unverifiedPoliciesCount,
  };
}
