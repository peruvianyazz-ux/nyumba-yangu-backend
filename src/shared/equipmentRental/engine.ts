import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  computeLineTaxMinor,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  AvailabilityConflict,
  EquipmentMaintenanceCostRow,
  EquipmentRentalReportsBundle,
  EquipmentRentalYieldRow,
  EquipmentUtilisationRow,
  MaintenanceAlertStatus,
  RentalContractConsumableRecord,
  RentalContractRecord,
  RentalEquipmentRecord,
  RentalFixedAssetSummary,
  RentalMaintenanceLogRecord,
  RentalPaymentMethod,
  RentalPolicyRuleKey,
  RentalPolicyRuleRecord,
  RentalRateUnit,
} from './types.ts';

export class EquipmentRentalDomainError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'EquipmentRentalDomainError';
    this.code = code;
    this.status = status;
  }
}

export function minorToKesDisplay(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function rentalPaymentAccountCode(method?: RentalPaymentMethod | null): string {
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
 * Resolves effective-dated rental policy rule rows from D1 (never hardcoded statutory constants).
 */
export function resolveEffectiveRentalPolicy(
  rules: readonly RentalPolicyRuleRecord[],
  opts: {
    branch_id: string;
    rule_key: RentalPolicyRuleKey;
    as_of_date: string;
  }
): RentalPolicyRuleRecord | null {
  const dateKey = String(opts.as_of_date || '').slice(0, 10);
  const candidates = rules.filter((r) => {
    if (!r.active) return false;
    if (r.rule_key !== opts.rule_key) return false;
    if (r.branch_id !== opts.branch_id && r.branch_id !== 'main' && r.branch_id !== '*') {
      return false;
    }
    if (r.effective_from && r.effective_from.slice(0, 10) > dateKey) return false;
    if (r.effective_to && r.effective_to.slice(0, 10) < dateKey) return false;
    return true;
  });

  candidates.sort((a, b) => {
    const scoreA = a.branch_id === opts.branch_id ? 2 : a.branch_id === 'main' ? 1 : 0;
    const scoreB = b.branch_id === opts.branch_id ? 2 : b.branch_id === 'main' ? 1 : 0;
    if (scoreA !== scoreB) return scoreB - scoreA;
    return b.effective_from.localeCompare(a.effective_from);
  });
  return candidates[0] ?? null;
}

export function unitRateForEquipment(
  equipment: Pick<RentalEquipmentRecord, 'hourly_rate_minor' | 'daily_rate_minor' | 'weekly_rate_minor'>,
  rateUnit: RentalRateUnit
): number {
  if (rateUnit === 'HOUR') return Math.max(0, Math.trunc(equipment.hourly_rate_minor));
  if (rateUnit === 'WEEK') return Math.max(0, Math.trunc(equipment.weekly_rate_minor));
  return Math.max(0, Math.trunc(equipment.daily_rate_minor));
}

export function computeDueReturnIso(startAtIso: string, rateUnit: RentalRateUnit, rateQty: number): string {
  const startMs = Date.parse(startAtIso);
  if (!Number.isFinite(startMs)) {
    throw new EquipmentRentalDomainError('INVALID_START_AT', 'start_at must be a valid ISO datetime.', 400);
  }
  const qty = Math.max(1, Math.trunc(rateQty));
  const unitMs =
    rateUnit === 'HOUR'
      ? 3_600_000
      : rateUnit === 'WEEK'
        ? 7 * 86_400_000
        : 86_400_000;
  return new Date(startMs + qty * unitMs).toISOString();
}

export function computeRentalChargeMinor(opts: {
  unit_rate_minor: number;
  rate_qty: number;
  tax_ty_cd: string;
  tax_inclusive: boolean;
  tax_rules: readonly TaxRateRuleRow[];
  as_of_date: string;
}): {
  subtotal_minor: number;
  tax_minor: number;
  total_minor: number;
  rate_bps: number;
} {
  const qty = Math.max(1, Math.trunc(opts.rate_qty));
  const unitRate = Math.max(0, Math.trunc(opts.unit_rate_minor));
  const gross = qty * unitRate;
  if (gross === 0) {
    return { subtotal_minor: 0, tax_minor: 0, total_minor: 0, rate_bps: 0 };
  }

  const rule = resolveEffectiveTaxRule([...opts.tax_rules], opts.tax_ty_cd, opts.as_of_date);
  if (!rule) {
    throw new EquipmentRentalDomainError(
      'MISSING_TAX_RULE',
      `No effective tax_rate_rules row found for tax code '${opts.tax_ty_cd}' on ${opts.as_of_date}.`,
      400
    );
  }

  const split = computeLineTaxMinor({
    qty: 1,
    unitPriceMinor: gross,
    rateBps: rule.rate_bps,
    taxInclusive: opts.tax_inclusive,
  });

  return {
    subtotal_minor: split.taxableMinor,
    tax_minor: split.taxMinor,
    total_minor: split.totalMinor,
    rate_bps: rule.rate_bps,
  };
}

export function computeConsumableLineMinor(opts: {
  qty: number;
  unit_price_minor: number;
  unit_cost_minor: number;
  tax_ty_cd: string;
  tax_inclusive: boolean;
  tax_rules: readonly TaxRateRuleRow[];
  as_of_date: string;
}): {
  net_minor: number;
  tax_minor: number;
  total_minor: number;
  cogs_minor: number;
} {
  const qty = Math.max(0, Number(opts.qty || 0));
  if (qty <= 0) {
    throw new EquipmentRentalDomainError('INVALID_QTY', 'Consumable quantity must be greater than zero.', 400);
  }
  const priceMinor = Math.max(0, Math.trunc(opts.unit_price_minor));
  const costMinor = Math.max(0, Math.trunc(opts.unit_cost_minor));
  const rule = resolveEffectiveTaxRule([...opts.tax_rules], opts.tax_ty_cd, opts.as_of_date);
  if (!rule) {
    throw new EquipmentRentalDomainError(
      'MISSING_TAX_RULE',
      `No effective tax_rate_rules row found for tax code '${opts.tax_ty_cd}' on ${opts.as_of_date}.`,
      400
    );
  }
  const grossMinor = Math.round(qty * priceMinor);
  const split = computeLineTaxMinor({
    qty: 1,
    unitPriceMinor: grossMinor,
    rateBps: rule.rate_bps,
    taxInclusive: opts.tax_inclusive,
  });
  return {
    net_minor: split.taxableMinor,
    tax_minor: split.taxMinor,
    total_minor: split.totalMinor,
    cogs_minor: Math.round(qty * costMinor),
  };
}

export function computeLateReturnFeeMinor(opts: {
  due_return_at: string;
  actual_return_at: string;
  daily_rate_minor: number;
  late_fee_pct_per_day_bps: number;
}): {
  late_days: number;
  suggested_late_fee_minor: number;
} {
  const dueMs = Date.parse(opts.due_return_at);
  const retMs = Date.parse(opts.actual_return_at);
  if (!Number.isFinite(dueMs) || !Number.isFinite(retMs) || retMs <= dueMs) {
    return { late_days: 0, suggested_late_fee_minor: 0 };
  }
  const diffHours = (retMs - dueMs) / 3_600_000;
  // Grace window of 1 hour before counting a full late day
  if (diffHours <= 1) {
    return { late_days: 0, suggested_late_fee_minor: 0 };
  }
  const lateDays = Math.ceil(diffHours / 24);
  const bps = Math.max(0, Math.trunc(opts.late_fee_pct_per_day_bps));
  const perDay = Math.round((Math.max(0, Math.trunc(opts.daily_rate_minor)) * bps) / 10_000);
  return {
    late_days: lateDays,
    suggested_late_fee_minor: lateDays * perDay,
  };
}

/**
 * Checks whether an equipment unit has any status, contract overlap, or scheduled maintenance conflict
 * across [start_at, end_at].
 */
export function findAvailabilityConflicts(opts: {
  equipment: RentalEquipmentRecord;
  contracts: readonly RentalContractRecord[];
  maintenance_logs: readonly RentalMaintenanceLogRecord[];
  start_at: string;
  end_at: string;
  exclude_contract_id?: string;
}): AvailabilityConflict[] {
  const conflicts: AvailabilityConflict[] = [];
  const startMs = Date.parse(opts.start_at);
  const endMs = Date.parse(opts.end_at);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new EquipmentRentalDomainError(
      'INVALID_WINDOW',
      'due_return_at must be strictly after start_at.',
      400
    );
  }

  if (opts.equipment.status === 'RETIRED') {
    conflicts.push({
      kind: 'STATUS',
      reference_id: opts.equipment.id,
      label: 'Equipment unit is RETIRED and unavailable for hire.',
      start_at: opts.start_at,
      end_at: opts.end_at,
    });
  } else if (opts.equipment.status === 'MAINTENANCE') {
    conflicts.push({
      kind: 'STATUS',
      reference_id: opts.equipment.id,
      label: 'Equipment unit is currently in MAINTENANCE workshop.',
      start_at: opts.start_at,
      end_at: opts.end_at,
    });
  }

  for (const c of opts.contracts) {
    if (c.equipment_id !== opts.equipment.id) continue;
    if (opts.exclude_contract_id && c.id === opts.exclude_contract_id) continue;
    if (c.status !== 'RESERVED' && c.status !== 'ACTIVE_OUT') continue;
    const cStart = Date.parse(c.start_at);
    const cEnd = Date.parse(c.due_return_at);
    if (!Number.isFinite(cStart) || !Number.isFinite(cEnd)) continue;
    if (startMs < cEnd && endMs > cStart) {
      conflicts.push({
        kind: 'CONTRACT',
        reference_id: c.id,
        label: `${c.contract_no} (${c.status} · ${c.customer_name})`,
        start_at: c.start_at,
        end_at: c.due_return_at,
      });
    }
  }

  for (const m of opts.maintenance_logs) {
    if (m.equipment_id !== opts.equipment.id) continue;
    if (m.status !== 'SCHEDULED' && m.status !== 'IN_PROGRESS') continue;
    const mStart = Date.parse(`${m.scheduled_date.slice(0, 10)}T00:00:00.000Z`);
    const mEnd = Date.parse(`${m.scheduled_date.slice(0, 10)}T23:59:59.999Z`);
    if (Number.isFinite(mStart) && Number.isFinite(mEnd) && startMs < mEnd && endMs > mStart) {
      conflicts.push({
        kind: 'MAINTENANCE',
        reference_id: m.id,
        label: `${m.maintenance_type} scheduled on ${m.scheduled_date}`,
        start_at: `${m.scheduled_date}T00:00:00`,
        end_at: `${m.scheduled_date}T23:59:59`,
      });
    }
  }

  return conflicts;
}

/**
 * Balanced double-entry journal when holding a refundable security deposit into Liability 2310.
 */
export function buildRentalDepositHoldJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  contract_id: string;
  contract_no: string;
  equipment_name: string;
  customer_name: string;
  entry_date: string;
  payment_method: RentalPaymentMethod;
  deposit_account_code: string;
  deposit_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.trunc(opts.deposit_minor));
  if (amt <= 0) return null;
  const tenderAcct = rentalPaymentAccountCode(opts.payment_method);
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'RENTAL_DEPOSIT_HOLD',
    source_id: opts.contract_id,
    memo: `Rental security deposit held · ${opts.contract_no} · ${opts.equipment_name} (${opts.customer_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: tenderAcct,
        debit_kes: amt / 100,
        credit_kes: 0,
        line_memo: `Deposit received (${opts.payment_method})`,
        dimension_tag: opts.contract_id,
      },
      {
        account_code: opts.deposit_account_code || '2310',
        debit_kes: 0,
        credit_kes: amt / 100,
        line_memo: `Refundable deposit liability (${opts.contract_no})`,
        dimension_tag: opts.contract_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'RENTAL_DEPOSIT_HOLD');
}

/**
 * Balanced double-entry journal when a deposit on a cancelled reservation is refunded back to the customer.
 */
export function buildRentalDepositRefundJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  contract_id: string;
  contract_no: string;
  customer_name: string;
  entry_date: string;
  refund_method: RentalPaymentMethod;
  deposit_account_code: string;
  refund_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.trunc(opts.refund_minor));
  if (amt <= 0) return null;
  const tenderAcct = rentalPaymentAccountCode(opts.refund_method);
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'RENTAL_DEPOSIT_REFUND',
    source_id: opts.contract_id,
    memo: `Rental deposit refunded on cancel · ${opts.contract_no} (${opts.customer_name})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: opts.deposit_account_code || '2310',
        debit_kes: amt / 100,
        credit_kes: 0,
        line_memo: `Clear deposit liability (${opts.contract_no})`,
        dimension_tag: opts.contract_id,
      },
      {
        account_code: tenderAcct,
        debit_kes: 0,
        credit_kes: amt / 100,
        line_memo: `Deposit refund paid (${opts.refund_method})`,
        dimension_tag: opts.contract_id,
      },
    ],
  });
  return toPostingJournalInput(entry, 'RENTAL_DEPOSIT_REFUND');
}

/**
 * Balanced double-entry return & settlement journal:
 * - Releases deposit held from 2310 (applying toward charges and/or refunding excess cash/M-Pesa/bank)
 * - Collects any shortfall via Cash/M-Pesa/Bank or AR (1100)
 * - Recognizes Equipment Hire Revenue (4025), Damage/Cleaning/Late Fees (4027), Consumables Sales (4010), Output VAT (2100)
 * - Posts COGS (5010) / Inventory relief (1300) for consumables issued on this contract.
 */
export function buildRentalReturnSettlementJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  contract_id: string;
  contract_no: string;
  equipment_name: string;
  customer_name: string;
  entry_date: string;
  deposit_held_minor: number;
  deposit_account_code: string;
  rental_net_minor: number;
  rental_tax_minor: number;
  damage_late_net_minor: number;
  damage_late_tax_minor: number;
  consumables_net_minor: number;
  consumables_tax_minor: number;
  consumables_cogs_minor: number;
  settlement_method: RentalPaymentMethod;
  created_by: string;
}): {
  deposit_applied_minor: number;
  deposit_refunded_minor: number;
  balance_due_minor: number;
  total_charges_minor: number;
  journal: PostingJournalInput | null;
} {
  const depositHeld = Math.max(0, Math.trunc(opts.deposit_held_minor));
  const rentalNet = Math.max(0, Math.trunc(opts.rental_net_minor));
  const rentalTax = Math.max(0, Math.trunc(opts.rental_tax_minor));
  const feeNet = Math.max(0, Math.trunc(opts.damage_late_net_minor));
  const feeTax = Math.max(0, Math.trunc(opts.damage_late_tax_minor));
  const consNet = Math.max(0, Math.trunc(opts.consumables_net_minor));
  const consTax = Math.max(0, Math.trunc(opts.consumables_tax_minor));
  const consCogs = Math.max(0, Math.trunc(opts.consumables_cogs_minor));

  const totalTax = rentalTax + feeTax + consTax;
  const totalCharges = rentalNet + feeNet + consNet + totalTax;

  const depositApplied = Math.min(depositHeld, totalCharges);
  const depositRefunded = Math.max(0, depositHeld - depositApplied);
  const balanceDue = Math.max(0, totalCharges - depositApplied);

  if (depositHeld === 0 && totalCharges === 0 && consCogs === 0) {
    return {
      deposit_applied_minor: 0,
      deposit_refunded_minor: 0,
      balance_due_minor: 0,
      total_charges_minor: 0,
      journal: null,
    };
  }

  const tenderAcct = rentalPaymentAccountCode(opts.settlement_method);
  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [];

  if (depositHeld > 0) {
    lines.push({
      account_code: opts.deposit_account_code || '2310',
      debit_kes: depositHeld / 100,
      credit_kes: 0,
      line_memo: `Release deposit held (${opts.contract_no})`,
      dimension_tag: opts.contract_id,
    });
  }
  if (balanceDue > 0) {
    lines.push({
      account_code: tenderAcct,
      debit_kes: balanceDue / 100,
      credit_kes: 0,
      line_memo: `Rental settlement balance collected (${opts.settlement_method})`,
      dimension_tag: opts.contract_id,
    });
  }
  if (depositRefunded > 0) {
    lines.push({
      account_code: tenderAcct === '1100' ? '1020' : tenderAcct,
      debit_kes: 0,
      credit_kes: depositRefunded / 100,
      line_memo: `Refund unused deposit to customer (${opts.contract_no})`,
      dimension_tag: opts.contract_id,
    });
  }
  if (rentalNet > 0) {
    lines.push({
      account_code: '4025',
      debit_kes: 0,
      credit_kes: rentalNet / 100,
      line_memo: `Equipment hire revenue (${opts.equipment_name})`,
      dimension_tag: opts.contract_id,
    });
  }
  if (feeNet > 0) {
    lines.push({
      account_code: '4027',
      debit_kes: 0,
      credit_kes: feeNet / 100,
      line_memo: `Damage, cleaning & late return charges (${opts.contract_no})`,
      dimension_tag: opts.contract_id,
    });
  }
  if (consNet > 0) {
    lines.push({
      account_code: '4010',
      debit_kes: 0,
      credit_kes: consNet / 100,
      line_memo: `Consumables sold alongside hire (${opts.contract_no})`,
      dimension_tag: opts.contract_id,
    });
  }
  if (totalTax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: totalTax / 100,
      line_memo: `Output VAT on equipment hire & add-ons (${opts.contract_no})`,
      dimension_tag: opts.contract_id,
    });
  }
  if (consCogs > 0) {
    lines.push(
      {
        account_code: '5010',
        debit_kes: consCogs / 100,
        credit_kes: 0,
        line_memo: `COGS consumables sold with ${opts.contract_no}`,
        dimension_tag: opts.contract_id,
      },
      {
        account_code: '1300',
        debit_kes: 0,
        credit_kes: consCogs / 100,
        line_memo: `Inventory relief consumables (${opts.contract_no})`,
        dimension_tag: opts.contract_id,
      }
    );
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'RENTAL_SETTLEMENT',
    source_id: opts.contract_id,
    memo: `Rental return & settlement · ${opts.contract_no} · ${opts.equipment_name} (${opts.customer_name})`,
    created_by: opts.created_by,
    lines,
  });

  return {
    deposit_applied_minor: depositApplied,
    deposit_refunded_minor: depositRefunded,
    balance_due_minor: balanceDue,
    total_charges_minor: totalCharges,
    journal: toPostingJournalInput(entry, 'RENTAL_SETTLEMENT'),
  };
}

/**
 * Balanced double-entry journal for completed equipment maintenance / repairs / calibration.
 */
export function buildRentalMaintenanceJournalInput(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  maintenance_id: string;
  equipment_id: string;
  equipment_name: string;
  description: string;
  entry_date: string;
  parts_cost_minor: number;
  labor_cost_minor: number;
  tax_ty_cd: string;
  tax_rules: readonly TaxRateRuleRow[];
  payment_method: RentalPaymentMethod;
  created_by: string;
}): {
  net_minor: number;
  tax_minor: number;
  total_minor: number;
  journal: PostingJournalInput | null;
} {
  const totalGross = Math.max(0, Math.trunc(opts.parts_cost_minor)) + Math.max(0, Math.trunc(opts.labor_cost_minor));
  if (totalGross <= 0) {
    return { net_minor: 0, tax_minor: 0, total_minor: 0, journal: null };
  }
  const rule = resolveEffectiveTaxRule([...opts.tax_rules], opts.tax_ty_cd, opts.entry_date);
  const rateBps = rule?.rate_bps ?? 0;
  const split = computeLineTaxMinor({
    qty: 1,
    unitPriceMinor: totalGross,
    rateBps,
    taxInclusive: true,
  });

  const payAcct =
    opts.payment_method === 'credit'
      ? '2010'
      : rentalPaymentAccountCode(opts.payment_method);

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: '5235',
      debit_kes: split.taxableMinor / 100,
      credit_kes: 0,
      line_memo: `Equipment maintenance: ${opts.equipment_name} (${opts.description})`,
      dimension_tag: opts.equipment_id,
    },
  ];
  if (split.taxMinor > 0) {
    lines.push({
      account_code: '1350',
      debit_kes: split.taxMinor / 100,
      credit_kes: 0,
      line_memo: `Input VAT on maintenance (${opts.equipment_name})`,
      dimension_tag: opts.equipment_id,
    });
  }
  lines.push({
    account_code: payAcct,
    debit_kes: 0,
    credit_kes: split.totalMinor / 100,
    line_memo: `Maintenance settlement (${opts.payment_method})`,
    dimension_tag: opts.equipment_id,
  });

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'RENTAL_MAINTENANCE',
    source_id: opts.maintenance_id,
    memo: `Equipment maintenance · ${opts.equipment_name} — ${opts.description}`,
    created_by: opts.created_by,
    lines,
  });

  return {
    net_minor: split.taxableMinor,
    tax_minor: split.taxMinor,
    total_minor: split.totalMinor,
    journal: toPostingJournalInput(entry, 'RENTAL_MAINTENANCE'),
  };
}

export function evaluateMaintenanceAlert(
  equipment: RentalEquipmentRecord,
  opts: { as_of_date: string; lead_hours: number }
): MaintenanceAlertStatus {
  const leadHours = Math.max(0, Number(opts.lead_hours || 0));
  const meterRem =
    equipment.maintenance_interval_meter > 0
      ? Number((equipment.next_maintenance_meter - equipment.current_meter_reading).toFixed(2))
      : null;

  let daysRem: number | null = null;
  if (equipment.next_maintenance_date) {
    const dueMs = Date.parse(`${equipment.next_maintenance_date.slice(0, 10)}T00:00:00Z`);
    const nowMs = Date.parse(`${opts.as_of_date.slice(0, 10)}T00:00:00Z`);
    if (Number.isFinite(dueMs) && Number.isFinite(nowMs)) {
      daysRem = Math.round((dueMs - nowMs) / 86_400_000);
    }
  }

  if (equipment.status === 'RETIRED') {
    return {
      equipment_id: equipment.id,
      alert_level: 'OK',
      meter_remaining: meterRem,
      days_remaining: daysRem,
      reason: 'Unit retired',
    };
  }

  if ((meterRem !== null && meterRem <= 0) || (daysRem !== null && daysRem <= 0)) {
    return {
      equipment_id: equipment.id,
      alert_level: 'OVERDUE',
      meter_remaining: meterRem,
      days_remaining: daysRem,
      reason:
        meterRem !== null && meterRem <= 0
          ? `Meter overdue by ${Math.abs(meterRem).toFixed(1)} ${equipment.meter_unit}`
          : `Service date overdue by ${Math.abs(daysRem || 0)} day(s)`,
    };
  }

  if ((meterRem !== null && meterRem <= leadHours) || (daysRem !== null && daysRem <= 7)) {
    return {
      equipment_id: equipment.id,
      alert_level: 'DUE_SOON',
      meter_remaining: meterRem,
      days_remaining: daysRem,
      reason:
        meterRem !== null && meterRem <= leadHours
          ? `${meterRem.toFixed(1)} ${equipment.meter_unit} until scheduled service`
          : `Scheduled service in ${daysRem} day(s)`,
    };
  }

  return {
    equipment_id: equipment.id,
    alert_level: 'OK',
    meter_remaining: meterRem,
    days_remaining: daysRem,
    reason: 'Within service interval',
  };
}

/**
 * Pure report builder (runs on client or tests; keeps Worker CPU negligible):
 * Computes per-unit & fleet Utilisation %, Rental Yield %, and Maintenance Cost breakdown.
 */
export function computeEquipmentRentalReports(opts: {
  equipment: readonly RentalEquipmentRecord[];
  contracts: readonly RentalContractRecord[];
  consumables: readonly RentalContractConsumableRecord[];
  maintenance_logs: readonly RentalMaintenanceLogRecord[];
  fixed_assets: readonly RentalFixedAssetSummary[];
  lead_hours: number;
  window_start_date: string;
  window_end_date: string;
}): EquipmentRentalReportsBundle {
  const winStartMs = Date.parse(`${opts.window_start_date.slice(0, 10)}T00:00:00.000Z`);
  const winEndMs = Date.parse(`${opts.window_end_date.slice(0, 10)}T23:59:59.999Z`);
  const windowHours =
    Number.isFinite(winStartMs) && Number.isFinite(winEndMs) && winEndMs > winStartMs
      ? (winEndMs - winStartMs) / 3_600_000
      : 30 * 24;

  const faById = new Map(opts.fixed_assets.map((fa) => [fa.id, fa]));
  const consumablesByContract = new Map<string, RentalContractConsumableRecord[]>();
  for (const con of opts.consumables) {
    const arr = consumablesByContract.get(con.contract_id) || [];
    arr.push(con);
    consumablesByContract.set(con.contract_id, arr);
  }

  const alerts: MaintenanceAlertStatus[] = [];
  const utilisation: EquipmentUtilisationRow[] = [];
  const yieldRows: EquipmentRentalYieldRow[] = [];
  const maintCostRows: EquipmentMaintenanceCostRow[] = [];

  let activeDepositsHeld = 0;
  for (const c of opts.contracts) {
    if (c.status === 'RESERVED' || c.status === 'ACTIVE_OUT') {
      activeDepositsHeld += Math.max(0, Math.trunc(c.deposit_held_minor || 0));
    }
  }

  let totalHireRev = 0;
  let totalDamageLate = 0;
  let totalConsumablesRev = 0;
  let totalMaintCost = 0;
  let totalAssetBasis = 0;
  let totalAccumDep = 0;
  let utilSumPct = 0;
  let activeFleetCount = 0;

  for (const eq of opts.equipment) {
    const alert = evaluateMaintenanceAlert(eq, {
      as_of_date: opts.window_end_date,
      lead_hours: opts.lead_hours,
    });
    alerts.push(alert);

    const eqContracts = opts.contracts.filter(
      (c) => c.equipment_id === eq.id && c.status !== 'CANCELLED'
    );
    let rentedHours = 0;
    let eqHireRev = 0;
    let eqDamageLate = 0;
    let eqConsumables = 0;
    let meterLogged = 0;

    for (const c of eqContracts) {
      const cStart = Date.parse(c.start_at);
      const cEndRaw = c.actual_return_at || c.due_return_at;
      const cEnd = Date.parse(cEndRaw);
      if (Number.isFinite(cStart) && Number.isFinite(cEnd) && Number.isFinite(winStartMs) && Number.isFinite(winEndMs)) {
        const clippedStart = Math.max(winStartMs, cStart);
        const clippedEnd = Math.min(winEndMs, cEnd);
        if (clippedEnd > clippedStart) {
          rentedHours += (clippedEnd - clippedStart) / 3_600_000;
        }
      }
      if (c.status === 'RETURNED_SETTLED' || c.status === 'ACTIVE_OUT') {
        eqHireRev += Math.max(0, Math.trunc(c.rental_subtotal_minor || 0));
        eqDamageLate +=
          Math.max(0, Math.trunc(c.damage_fee_minor || 0)) +
          Math.max(0, Math.trunc(c.cleaning_fee_minor || 0)) +
          Math.max(0, Math.trunc(c.late_fee_minor || 0));
      }
      const cCons = consumablesByContract.get(c.id) || [];
      for (const item of cCons) {
        eqConsumables += Math.max(0, Math.trunc(item.net_minor || 0));
      }
      if (c.return_meter_reading !== null && c.return_meter_reading !== undefined) {
        meterLogged += Math.max(0, Number(c.return_meter_reading) - Number(c.checkout_meter_reading || 0));
      }
    }

    const eqMaint = opts.maintenance_logs.filter(
      (m) => m.equipment_id === eq.id && m.status !== 'CANCELLED'
    );
    let prevCount = 0;
    let repairCount = 0;
    let partsMinor = 0;
    let laborMinor = 0;
    let totalEqMaint = 0;
    for (const m of eqMaint) {
      if (m.maintenance_type === 'PREVENTIVE') prevCount += 1;
      else if (m.maintenance_type === 'REPAIR') repairCount += 1;
      if (m.status === 'COMPLETED') {
        partsMinor += Math.max(0, Math.trunc(m.parts_cost_minor || 0));
        laborMinor += Math.max(0, Math.trunc(m.labor_cost_minor || 0));
        totalEqMaint += Math.max(0, Math.trunc(m.total_cost_minor || 0));
      }
    }

    const utilPct =
      eq.status === 'RETIRED'
        ? 0
        : Number(Math.min(100, Math.max(0, (rentedHours / Math.max(1, windowHours)) * 100)).toFixed(1));
    if (eq.status !== 'RETIRED') {
      utilSumPct += utilPct;
      activeFleetCount += 1;
    }

    utilisation.push({
      equipment_id: eq.id,
      equipment_code: eq.equipment_code,
      serial_no: eq.serial_no,
      name: eq.name,
      category: eq.category,
      status: eq.status,
      rented_hours: Number(rentedHours.toFixed(1)),
      available_window_hours: Math.round(windowHours),
      utilisation_pct: utilPct,
      contract_count: eqContracts.length,
      meter_units_logged: Number(meterLogged.toFixed(1)),
    });

    const fa = eq.fixed_asset_id ? faById.get(eq.fixed_asset_id) || null : null;
    const basisMinor = fa?.cost_minor ? Math.max(0, fa.cost_minor) : Math.max(0, eq.purchase_cost_minor);
    const carryingMinor = fa ? Math.max(0, fa.carrying_amount_minor) : basisMinor;
    const accumDepMinor = fa ? Math.max(0, fa.accumulated_dep_minor) : 0;

    const grossRevenueMinor = eqHireRev + eqDamageLate;
    const netOperatingMinor = grossRevenueMinor - totalEqMaint;
    const grossYieldPct =
      basisMinor > 0 ? Number(((grossRevenueMinor / basisMinor) * 100).toFixed(1)) : 0;
    const netYieldPct =
      basisMinor > 0 ? Number(((netOperatingMinor / basisMinor) * 100).toFixed(1)) : 0;
    const revPerMeter =
      eq.current_meter_reading > 0
        ? Math.round(grossRevenueMinor / eq.current_meter_reading)
        : 0;

    yieldRows.push({
      equipment_id: eq.id,
      equipment_code: eq.equipment_code,
      serial_no: eq.serial_no,
      name: eq.name,
      asset_basis_minor: basisMinor,
      carrying_amount_minor: carryingMinor,
      accumulated_dep_minor: accumDepMinor,
      rental_revenue_minor: eqHireRev,
      damage_late_fee_minor: eqDamageLate,
      consumables_revenue_minor: eqConsumables,
      maintenance_cost_minor: totalEqMaint,
      net_operating_income_minor: netOperatingMinor,
      gross_yield_pct: grossYieldPct,
      net_yield_pct: netYieldPct,
      revenue_per_meter_unit_minor: revPerMeter,
    });

    maintCostRows.push({
      equipment_id: eq.id,
      equipment_code: eq.equipment_code,
      serial_no: eq.serial_no,
      name: eq.name,
      preventive_count: prevCount,
      repair_count: repairCount,
      parts_cost_minor: partsMinor,
      labor_cost_minor: laborMinor,
      total_maintenance_cost_minor: totalEqMaint,
      maintenance_pct_of_hire_revenue:
        grossRevenueMinor > 0
          ? Number(((totalEqMaint / grossRevenueMinor) * 100).toFixed(1))
          : 0,
    });

    totalHireRev += eqHireRev;
    totalDamageLate += eqDamageLate;
    totalConsumablesRev += eqConsumables;
    totalMaintCost += totalEqMaint;
    totalAssetBasis += basisMinor;
    totalAccumDep += accumDepMinor;
  }

  const fleetNetIncome = totalHireRev + totalDamageLate - totalMaintCost;
  const fleetNetYieldPct =
    totalAssetBasis > 0 ? Number(((fleetNetIncome / totalAssetBasis) * 100).toFixed(1)) : 0;

  return {
    window_start_date: opts.window_start_date,
    window_end_date: opts.window_end_date,
    totals: {
      equipment_count: opts.equipment.length,
      available_count: opts.equipment.filter((e) => e.status === 'AVAILABLE').length,
      rented_out_count: opts.equipment.filter((e) => e.status === 'RENTED_OUT').length,
      reserved_count: opts.equipment.filter((e) => e.status === 'RESERVED').length,
      maintenance_count: opts.equipment.filter((e) => e.status === 'MAINTENANCE').length,
      active_deposits_held_minor: activeDepositsHeld,
      total_hire_revenue_minor: totalHireRev,
      total_damage_late_minor: totalDamageLate,
      total_consumables_minor: totalConsumablesRev,
      total_maintenance_cost_minor: totalMaintCost,
      total_asset_basis_minor: totalAssetBasis,
      total_accumulated_dep_minor: totalAccumDep,
      avg_utilisation_pct:
        activeFleetCount > 0 ? Number((utilSumPct / activeFleetCount).toFixed(1)) : 0,
      fleet_net_yield_pct: fleetNetYieldPct,
      overdue_maintenance_count: alerts.filter((a) => a.alert_level === 'OVERDUE').length,
      due_soon_maintenance_count: alerts.filter((a) => a.alert_level === 'DUE_SOON').length,
    },
    utilisation,
    yield: yieldRows,
    maintenance_costs: maintCostRows,
    maintenance_alerts: alerts,
  };
}
