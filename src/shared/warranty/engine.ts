import {
  buildProvisionMovementJournalInput,
  shouldRecognizeProvisionOnBalanceSheet,
  type AccountingCloseRuleRow,
} from '../accountingClose/closeEngine.ts';
import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry, periodYmFromDate } from '../erpAccounting.ts';
import { validateImeiLuhn } from '../inventory/itemModel.ts';
import type { ErpJournalSourceType, JournalEntryRecord, JournalLineInput } from '../types.ts';
import type {
  ExtendedSerialUnitRecord,
  FailureRateByProductRow,
  RefurbConditionGrade,
  RepairCostAnalysisSummary,
  RepairLineType,
  RepairOrderRecord,
  SupplierWarrantyClaimRecord,
  WarrantyLiabilityEstimateSummary,
  WarrantyPolicyRuleKey,
  WarrantyPolicyRuleRecord,
  WarrantyRegistrationRecord,
  WarrantyReplacementRecord,
  WarrantyStatus,
} from './types.ts';

function roundMinor(n: number): number {
  return Math.round(Number.isFinite(n) ? n : 0);
}

function minorToKesFloat(minor: number): number {
  return Math.round(roundMinor(minor)) / 100;
}

export function validateSerialAndImeis(opts: {
  serial_no: string;
  imei_1?: string | null;
  imei_2?: string | null;
}): {
  ok: boolean;
  serial_no: string;
  imei_1: string | null;
  imei_2: string | null;
  error?: string;
} {
  const serialNo = String(opts.serial_no || '').trim().slice(0, 80);
  if (!serialNo) {
    return { ok: false, serial_no: '', imei_1: null, imei_2: null, error: 'Serial number is required.' };
  }
  const imei1 = typeof opts.imei_1 === 'string' && opts.imei_1.trim() ? opts.imei_1.trim() : null;
  const imei2 = typeof opts.imei_2 === 'string' && opts.imei_2.trim() ? opts.imei_2.trim() : null;

  if (imei1) {
    const chk1 = validateImeiLuhn(imei1);
    if (!chk1.valid) {
      return {
        ok: false,
        serial_no: serialNo,
        imei_1: imei1,
        imei_2: imei2,
        error: chk1.reason || `IMEI 1 '${imei1}' failed 15-digit Luhn checksum validation.`,
      };
    }
  }
  if (imei2) {
    const chk2 = validateImeiLuhn(imei2);
    if (!chk2.valid) {
      return {
        ok: false,
        serial_no: serialNo,
        imei_1: imei1,
        imei_2: imei2,
        error: chk2.reason || `IMEI 2 '${imei2}' failed 15-digit Luhn checksum validation.`,
      };
    }
  }
  if (imei1 && imei2 && imei1 === imei2) {
    return {
      ok: false,
      serial_no: serialNo,
      imei_1: imei1,
      imei_2: imei2,
      error: 'IMEI 1 and IMEI 2 must be distinct values.',
    };
  }
  return { ok: true, serial_no: serialNo, imei_1: imei1, imei_2: imei2 };
}

export function resolveEffectiveWarrantyRule(
  rules: readonly WarrantyPolicyRuleRecord[],
  ruleKey: WarrantyPolicyRuleKey,
  asOfDate: string,
  branchId = 'main'
): WarrantyPolicyRuleRecord | null {
  const targetDate = String(asOfDate || '').slice(0, 10);
  const candidates = rules.filter((r) => {
    if (r.rule_key !== ruleKey) return false;
    if (r.branch_id !== branchId && r.branch_id !== '*') return false;
    if (r.effective_from > targetDate) return false;
    if (r.effective_to && r.effective_to < targetDate) return false;
    return true;
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const aBranchScore = a.branch_id === branchId ? 1 : 0;
    const bBranchScore = b.branch_id === branchId ? 1 : 0;
    if (aBranchScore !== bBranchScore) return bBranchScore - aBranchScore;
    if (a.effective_from !== b.effective_from) {
      return b.effective_from.localeCompare(a.effective_from);
    }
    return b.updated_at.localeCompare(a.updated_at);
  });
  return candidates[0];
}

export function computeWarrantyExpiryDate(startDateIso: string, warrantyMonths: number): string {
  const cleanStart = String(startDateIso || '').slice(0, 10);
  const months = Math.max(0, Math.trunc(Number(warrantyMonths || 0)));
  const dt = new Date(`${cleanStart}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return cleanStart;
  const origDay = dt.getUTCDate();
  dt.setUTCDate(1);
  dt.setUTCMonth(dt.getUTCMonth() + months);
  const maxDayInMonth = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  dt.setUTCDate(Math.min(origDay, maxDayInMonth));
  return dt.toISOString().slice(0, 10);
}

export function evaluateWarrantyStatus(
  warranty: Pick<WarrantyRegistrationRecord, 'status' | 'warranty_expiry_date'>,
  asOfDate: string
): {
  effective_status: WarrantyStatus;
  days_remaining: number;
  is_covered: boolean;
} {
  const exp = new Date(`${warranty.warranty_expiry_date.slice(0, 10)}T00:00:00Z`);
  const cur = new Date(`${asOfDate.slice(0, 10)}T00:00:00Z`);
  const diffDays = Number.isNaN(exp.getTime()) || Number.isNaN(cur.getTime())
    ? 0
    : Math.round((exp.getTime() - cur.getTime()) / 86_400_000);

  if (warranty.status === 'VOIDED' || warranty.status === 'REPLACED' || warranty.status === 'CLAIMED') {
    return {
      effective_status: warranty.status,
      days_remaining: diffDays,
      is_covered: warranty.status === 'CLAIMED' && diffDays >= 0,
    };
  }
  if (diffDays < 0 || warranty.status === 'EXPIRED') {
    return {
      effective_status: 'EXPIRED',
      days_remaining: diffDays,
      is_covered: false,
    };
  }
  return {
    effective_status: 'ACTIVE',
    days_remaining: diffDays,
    is_covered: true,
  };
}

export interface RepairLineComputationInput {
  line_type: RepairLineType;
  qty: number;
  unit_cost_minor: number;
  unit_price_minor: number;
}

export function computeRepairOrderTotals(opts: {
  lines: readonly RepairLineComputationInput[];
  is_warranty_covered: boolean;
  tax_rate_bps: number;
}): {
  parts_cost_minor: number;
  labour_cost_minor: number;
  parts_charge_minor: number;
  labour_charge_minor: number;
  subtotal_charge_minor: number;
  tax_minor: number;
  total_charge_minor: number;
  computed_lines: Array<{
    line_cost_minor: number;
    line_charge_minor: number;
  }>;
} {
  let partsCost = 0;
  let labourCost = 0;
  let partsCharge = 0;
  let labourCharge = 0;
  const computedLines: Array<{ line_cost_minor: number; line_charge_minor: number }> = [];

  for (const ln of opts.lines) {
    const qty = Math.max(0, Number(ln.qty || 0));
    const lineCost = Math.max(0, roundMinor(qty * Math.max(0, Math.trunc(ln.unit_cost_minor || 0))));
    const rawCharge = Math.max(0, roundMinor(qty * Math.max(0, Math.trunc(ln.unit_price_minor || 0))));
    const lineCharge = opts.is_warranty_covered ? 0 : rawCharge;
    computedLines.push({ line_cost_minor: lineCost, line_charge_minor: lineCharge });

    if (ln.line_type === 'PART') {
      partsCost += lineCost;
      partsCharge += lineCharge;
    } else {
      labourCost += lineCost;
      labourCharge += lineCharge;
    }
  }

  const subtotalCharge = partsCharge + labourCharge;
  const cleanTaxBps = Math.max(0, Math.min(10_000, Math.trunc(opts.tax_rate_bps || 0)));
  const taxMinor = opts.is_warranty_covered
    ? 0
    : roundMinor((subtotalCharge * cleanTaxBps) / 10_000);
  const totalCharge = subtotalCharge + taxMinor;

  return {
    parts_cost_minor: partsCost,
    labour_cost_minor: labourCost,
    parts_charge_minor: partsCharge,
    labour_charge_minor: labourCharge,
    subtotal_charge_minor: subtotalCharge,
    tax_minor: taxMinor,
    total_charge_minor: totalCharge,
    computed_lines: computedLines,
  };
}

export function computeRefurbGradingMetrics(opts: {
  condition_grade: RefurbConditionGrade;
  original_cost_minor: number;
  refurb_cost_minor: number;
  assessed_value_minor?: number | null;
  resale_price_minor?: number | null;
  rules: readonly WarrantyPolicyRuleRecord[];
  asOfDate: string;
  branchId?: string;
}): {
  assessed_value_minor: number;
  resale_price_minor: number;
  write_down_minor: number;
  carry_cost_minor: number;
} {
  const origCost = Math.max(0, Math.trunc(opts.original_cost_minor || 0));
  const refurbCost = Math.max(0, Math.trunc(opts.refurb_cost_minor || 0));
  const carryCost = origCost + refurbCost;

  let defaultRateBps = 0;
  if (opts.condition_grade === 'GRADE_A') {
    defaultRateBps =
      resolveEffectiveWarrantyRule(opts.rules, 'REFURB_GRADE_A_VALUE_BPS', opts.asOfDate, opts.branchId)
        ?.value_int ?? 8500;
  } else if (opts.condition_grade === 'GRADE_B') {
    defaultRateBps =
      resolveEffectiveWarrantyRule(opts.rules, 'REFURB_GRADE_B_VALUE_BPS', opts.asOfDate, opts.branchId)
        ?.value_int ?? 6500;
  } else if (opts.condition_grade === 'GRADE_C') {
    defaultRateBps =
      resolveEffectiveWarrantyRule(opts.rules, 'REFURB_GRADE_C_VALUE_BPS', opts.asOfDate, opts.branchId)
        ?.value_int ?? 4500;
  } else {
    defaultRateBps = 0;
  }

  const assessedValue =
    opts.assessed_value_minor !== null && opts.assessed_value_minor !== undefined
      ? Math.max(0, Math.trunc(opts.assessed_value_minor))
      : opts.condition_grade === 'SALVAGE'
      ? 0
      : roundMinor((origCost * defaultRateBps) / 10_000);

  const resalePrice =
    opts.resale_price_minor !== null && opts.resale_price_minor !== undefined
      ? Math.max(0, Math.trunc(opts.resale_price_minor))
      : opts.condition_grade === 'SALVAGE'
      ? 0
      : roundMinor(assessedValue * 1.2);

  const writeDownMinor = Math.max(0, carryCost - assessedValue);

  return {
    assessed_value_minor: assessedValue,
    resale_price_minor: resalePrice,
    write_down_minor: writeDownMinor,
    carry_cost_minor: carryCost,
  };
}

function buildJournalRecordFromMinorLines(opts: {
  id: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  source_type: ErpJournalSourceType;
  source_id: string;
  memo: string;
  created_by?: string;
  created_at?: string;
  lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    line_memo?: string;
    dimension_tag?: string;
  }>;
}): JournalEntryRecord | null {
  const cleanLines: JournalLineInput[] = [];
  for (const ln of opts.lines) {
    const d = Math.max(0, Math.trunc(ln.debit_minor || 0));
    const c = Math.max(0, Math.trunc(ln.credit_minor || 0));
    if (d === 0 && c === 0) continue;
    cleanLines.push({
      account_code: ln.account_code,
      debit_kes: minorToKesFloat(d),
      credit_kes: minorToKesFloat(c),
      ...(ln.line_memo ? { line_memo: ln.line_memo.slice(0, 140) } : {}),
      ...(ln.dimension_tag ? { dimension_tag: ln.dimension_tag.slice(0, 80) } : {}),
    });
  }
  if (cleanLines.length < 2) return null;
  return buildBalancedJournalEntry({
    id: opts.id,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: opts.source_type,
    source_id: opts.source_id,
    memo: opts.memo.slice(0, 200),
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: cleanLines,
  });
}

export function buildRepairCostJournalEntry(opts: {
  journalId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  repair_order_id: string;
  ticket_no: string;
  is_warranty_covered: boolean;
  parts_cost_minor: number;
  labour_cost_minor: number;
  created_by?: string;
  created_at?: string;
}): JournalEntryRecord | null {
  const partsCost = Math.max(0, Math.trunc(opts.parts_cost_minor || 0));
  const labourCost = Math.max(0, Math.trunc(opts.labour_cost_minor || 0));
  const totalCost = partsCost + labourCost;
  if (totalCost <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    line_memo: string;
    dimension_tag: string;
  }> = [];

  if (partsCost > 0) {
    lines.push({
      account_code: opts.is_warranty_covered ? '5230' : '5010',
      debit_minor: partsCost,
      credit_minor: 0,
      line_memo: `Repair ${opts.ticket_no} parts consumed`,
      dimension_tag: `repair:${opts.repair_order_id}`,
    });
    lines.push({
      account_code: '1300',
      debit_minor: 0,
      credit_minor: partsCost,
      line_memo: `Inventory relief for repair ${opts.ticket_no}`,
      dimension_tag: `repair:${opts.repair_order_id}`,
    });
  }

  if (labourCost > 0) {
    lines.push({
      account_code: '5230',
      debit_minor: labourCost,
      credit_minor: 0,
      line_memo: `Repair ${opts.ticket_no} technician labour cost`,
      dimension_tag: `repair:${opts.repair_order_id}`,
    });
    lines.push({
      account_code: '2210',
      debit_minor: 0,
      credit_minor: labourCost,
      line_memo: `Accrued technician labour for ${opts.ticket_no}`,
      dimension_tag: `repair:${opts.repair_order_id}`,
    });
  }

  return buildJournalRecordFromMinorLines({
    id: opts.journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REPAIR_ORDER',
    source_id: opts.repair_order_id,
    memo: `Repair cost (${opts.is_warranty_covered ? 'Warranty' : 'Billable'}) ${opts.ticket_no}`,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  });
}

export function buildRepairRevenueJournalEntry(opts: {
  journalId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  repair_order_id: string;
  ticket_no: string;
  payment_method: string;
  parts_charge_minor: number;
  labour_charge_minor: number;
  tax_minor: number;
  created_by?: string;
  created_at?: string;
}): JournalEntryRecord | null {
  const partsCharge = Math.max(0, Math.trunc(opts.parts_charge_minor || 0));
  const labourCharge = Math.max(0, Math.trunc(opts.labour_charge_minor || 0));
  const taxMinor = Math.max(0, Math.trunc(opts.tax_minor || 0));
  const totalMinor = partsCharge + labourCharge + taxMinor;
  if (totalMinor <= 0) return null;

  const pm = String(opts.payment_method || 'cash').toLowerCase();
  const debitAcct =
    pm === 'mpesa' ? '1020' : pm === 'bank' || pm === 'card' ? '1030' : pm === 'credit' ? '1100' : '1010';

  const lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    line_memo: string;
    dimension_tag: string;
  }> = [
    {
      account_code: debitAcct,
      debit_minor: totalMinor,
      credit_minor: 0,
      line_memo: `Repair billing ${opts.ticket_no} (${pm})`,
      dimension_tag: `repair:${opts.repair_order_id}`,
    },
  ];

  if (partsCharge > 0) {
    lines.push({
      account_code: '4010',
      debit_minor: 0,
      credit_minor: partsCharge,
      line_memo: `Repair replacement parts revenue ${opts.ticket_no}`,
      dimension_tag: `repair:${opts.repair_order_id}`,
    });
  }
  if (labourCharge > 0) {
    lines.push({
      account_code: '4020',
      debit_minor: 0,
      credit_minor: labourCharge,
      line_memo: `Repair service & labour revenue ${opts.ticket_no}`,
      dimension_tag: `repair:${opts.repair_order_id}`,
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '2100',
      debit_minor: 0,
      credit_minor: taxMinor,
      line_memo: `Output VAT on repair ${opts.ticket_no}`,
      dimension_tag: `repair:${opts.repair_order_id}`,
    });
  }

  return buildJournalRecordFromMinorLines({
    id: opts.journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REPAIR_ORDER',
    source_id: opts.repair_order_id,
    memo: `Repair revenue ${opts.ticket_no}`,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  });
}

export function buildRefurbGradingJournalEntry(opts: {
  journalId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  grading_id: string;
  serial_no: string;
  condition_grade: RefurbConditionGrade;
  write_down_minor: number;
  created_by?: string;
  created_at?: string;
}): JournalEntryRecord | null {
  const writeDown = Math.max(0, Math.trunc(opts.write_down_minor || 0));
  if (writeDown <= 0) return null;

  return buildJournalRecordFromMinorLines({
    id: opts.journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'REFURB_GRADING',
    source_id: opts.grading_id,
    memo: `Refurb write-down (${opts.condition_grade}) SN ${opts.serial_no}`,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: '5105',
        debit_minor: writeDown,
        credit_minor: 0,
        line_memo: `Refurb grade write-down (${opts.condition_grade})`,
        dimension_tag: `refurb:${opts.grading_id}`,
      },
      {
        account_code: '1300',
        debit_minor: 0,
        credit_minor: writeDown,
        line_memo: `Inventory valuation reduction SN ${opts.serial_no}`,
        dimension_tag: `refurb:${opts.grading_id}`,
      },
    ],
  });
}

export function buildWarrantyReplacementJournalEntry(opts: {
  journalId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  replacement_id: string;
  original_serial_no: string;
  replacement_serial_no: string;
  replacement_cost_minor: number;
  created_by?: string;
  created_at?: string;
}): JournalEntryRecord | null {
  const cost = Math.max(0, Math.trunc(opts.replacement_cost_minor || 0));
  if (cost <= 0) return null;

  return buildJournalRecordFromMinorLines({
    id: opts.journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'WARRANTY_REPLACEMENT',
    source_id: opts.replacement_id,
    memo: `Warranty replacement ${opts.original_serial_no} -> ${opts.replacement_serial_no}`,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: '5230',
        debit_minor: cost,
        credit_minor: 0,
        line_memo: `Warranty replacement unit cost (${opts.replacement_serial_no})`,
        dimension_tag: `replacement:${opts.replacement_id}`,
      },
      {
        account_code: '1300',
        debit_minor: 0,
        credit_minor: cost,
        line_memo: `Inventory relief for replacement SN ${opts.replacement_serial_no}`,
        dimension_tag: `replacement:${opts.replacement_id}`,
      },
    ],
  });
}

export function buildSupplierClaimSubmissionJournalEntry(opts: {
  journalId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  claim_id: string;
  rma_no: string;
  supplier_name: string;
  expected_recovery_minor: number;
  created_by?: string;
  created_at?: string;
}): JournalEntryRecord | null {
  const expected = Math.max(0, Math.trunc(opts.expected_recovery_minor || 0));
  if (expected <= 0) return null;

  return buildJournalRecordFromMinorLines({
    id: opts.journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'SUPPLIER_WARRANTY_CLAIM',
    source_id: opts.claim_id,
    memo: `Supplier warranty claim receivable ${opts.rma_no} (${opts.supplier_name})`,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines: [
      {
        account_code: '1140',
        debit_minor: expected,
        credit_minor: 0,
        line_memo: `Expected supplier recovery ${opts.rma_no}`,
        dimension_tag: `supplier_claim:${opts.claim_id}`,
      },
      {
        account_code: '5230',
        debit_minor: 0,
        credit_minor: expected,
        line_memo: `Warranty cost recovery accrued (${opts.supplier_name})`,
        dimension_tag: `supplier_claim:${opts.claim_id}`,
      },
    ],
  });
}

export function buildSupplierClaimSettlementJournalEntry(opts: {
  journalId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id: string;
  entry_date: string;
  claim_id: string;
  rma_no: string;
  settlement_method: 'CREDIT_NOTE' | 'CASH_REFUND' | 'REPLACEMENT_UNIT';
  settlement_account_code?: string;
  recovered_minor: number;
  expected_outstanding_minor: number;
  written_off_minor: number;
  had_receivable_recognized: boolean;
  created_by?: string;
  created_at?: string;
}): JournalEntryRecord | null {
  const recovered = Math.max(0, Math.trunc(opts.recovered_minor || 0));
  const writtenOff = Math.max(0, Math.trunc(opts.written_off_minor || 0));
  if (recovered === 0 && writtenOff === 0) return null;

  const defaultSettlementAcct =
    opts.settlement_method === 'CREDIT_NOTE'
      ? '2010'
      : opts.settlement_method === 'REPLACEMENT_UNIT'
      ? '1300'
      : '1030';
  const settlementAcct = (opts.settlement_account_code || defaultSettlementAcct).trim();

  const lines: Array<{
    account_code: string;
    debit_minor: number;
    credit_minor: number;
    line_memo: string;
    dimension_tag: string;
  }> = [];

  if (recovered > 0) {
    lines.push({
      account_code: settlementAcct,
      debit_minor: recovered,
      credit_minor: 0,
      line_memo: `Supplier claim recovery (${opts.settlement_method}) ${opts.rma_no}`,
      dimension_tag: `supplier_claim:${opts.claim_id}`,
    });
  }

  if (opts.had_receivable_recognized) {
    const creditClaim = Math.min(Math.max(0, opts.expected_outstanding_minor), recovered + writtenOff);
    if (writtenOff > 0) {
      lines.push({
        account_code: '5230',
        debit_minor: writtenOff,
        credit_minor: 0,
        line_memo: `Supplier claim unrecovered variance ${opts.rma_no}`,
        dimension_tag: `supplier_claim:${opts.claim_id}`,
      });
    }
    if (creditClaim > 0) {
      lines.push({
        account_code: '1140',
        debit_minor: 0,
        credit_minor: creditClaim,
        line_memo: `Clear supplier claim receivable ${opts.rma_no}`,
        dimension_tag: `supplier_claim:${opts.claim_id}`,
      });
    }
    const excessRecovery = Math.max(0, recovered + writtenOff - creditClaim);
    if (excessRecovery > 0) {
      lines.push({
        account_code: '5230',
        debit_minor: 0,
        credit_minor: excessRecovery,
        line_memo: `Excess supplier claim recovery ${opts.rma_no}`,
        dimension_tag: `supplier_claim:${opts.claim_id}`,
      });
    }
  } else if (recovered > 0) {
    lines.push({
      account_code: '5230',
      debit_minor: 0,
      credit_minor: recovered,
      line_memo: `Direct supplier warranty recovery ${opts.rma_no}`,
      dimension_tag: `supplier_claim:${opts.claim_id}`,
    });
  }

  return buildJournalRecordFromMinorLines({
    id: opts.journalId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'SUPPLIER_WARRANTY_CLAIM',
    source_id: opts.claim_id,
    memo: `Supplier claim settlement ${opts.rma_no} (${opts.settlement_method})`,
    created_by: opts.created_by,
    created_at: opts.created_at,
    lines,
  });
}

/**
 * Warranty Provisions integrate directly with Prompt 13 (`provisions` + `provision_movements` +
 * `buildProvisionMovementJournalInput` + `shouldRecognizeProvisionOnBalanceSheet`).
 */
export function buildWarrantyProvisionPostingPlan(opts: {
  mode: 'CREATE' | 'UTILISE' | 'RELEASE';
  provisionId: string;
  movementId: string;
  business_id: string;
  legal_entity_id?: string;
  branch_id?: string;
  title: string;
  probability_bps: number;
  amount_minor: number;
  remaining_minor?: number;
  movement_date: string;
  counterpart_account_code?: string;
  memo?: string;
  closeRules?: readonly AccountingCloseRuleRow[];
  created_by?: string;
  created_at?: string;
}): {
  recognized_on_balance_sheet: boolean;
  journalInput: PostingJournalInput | null;
} {
  if (opts.mode === 'CREATE') {
    const recognized = shouldRecognizeProvisionOnBalanceSheet({
      kind: 'PROVISION',
      probability_bps: opts.probability_bps,
      rules: opts.closeRules,
      asOfDate: opts.movement_date,
    });
    if (!recognized) {
      return { recognized_on_balance_sheet: false, journalInput: null };
    }
  }

  const journalInput = buildProvisionMovementJournalInput({
    provisionId: opts.provisionId,
    movementId: opts.movementId,
    business_id: opts.business_id,
    legal_entity_id: opts.legal_entity_id,
    branch_id: opts.branch_id || 'main',
    movement_type: opts.mode,
    provision_title: opts.title,
    provision_account_code: '2450',
    expense_account_code: '5230',
    counterpart_account_code: opts.counterpart_account_code,
    amount_minor: opts.amount_minor,
    remaining_minor: opts.remaining_minor,
    movement_date: opts.movement_date,
    memo: opts.memo,
    created_by: opts.created_by,
    created_at: opts.created_at,
  });

  return {
    recognized_on_balance_sheet: true,
    journalInput,
  };
}

export function computeWarrantyReports(opts: {
  asOfDate: string;
  branchId?: string;
  serialUnits: readonly ExtendedSerialUnitRecord[];
  warranties: readonly WarrantyRegistrationRecord[];
  repairOrders: readonly RepairOrderRecord[];
  replacements: readonly WarrantyReplacementRecord[];
  supplierClaims: readonly SupplierWarrantyClaimRecord[];
  rules: readonly WarrantyPolicyRuleRecord[];
  activeWarrantyProvisionRemainingMinor: number;
  activeWarrantyProvisionsCount: number;
}): {
  failure_rates_by_product: FailureRateByProductRow[];
  repair_cost_analysis: RepairCostAnalysisSummary;
  warranty_liability_estimate: WarrantyLiabilityEstimateSummary;
} {
  const bySku = new Map<
    string,
    {
      sku_id: string;
      item_name: string;
      tracked_units: Set<string>;
      sold_or_active: Set<string>;
      repair_count: number;
      replacement_count: number;
      claim_count: number;
      failed_units: Set<string>;
    }
  >();

  const ensureSku = (skuId: string, itemName: string) => {
    const key = skuId || itemName || 'unknown';
    let row = bySku.get(key);
    if (!row) {
      row = {
        sku_id: key,
        item_name: itemName || key,
        tracked_units: new Set(),
        sold_or_active: new Set(),
        repair_count: 0,
        replacement_count: 0,
        claim_count: 0,
        failed_units: new Set(),
      };
      bySku.set(key, row);
    } else if (itemName && row.item_name === row.sku_id) {
      row.item_name = itemName;
    }
    return row;
  };

  for (const s of opts.serialUnits) {
    const row = ensureSku(s.sku_id, s.item_name || s.sku_id);
    row.tracked_units.add(s.id);
    if (s.status === 'SOLD' || s.status === 'RETURNED' || s.status === 'MAINTENANCE') {
      row.sold_or_active.add(s.id);
    }
  }

  for (const w of opts.warranties) {
    const row = ensureSku(w.sku_id, w.item_name);
    row.tracked_units.add(w.serial_unit_id);
    row.sold_or_active.add(w.serial_unit_id);
  }

  let completedOrders = 0;
  let openOrders = 0;
  let warrantyCoveredOrders = 0;
  let customerPaidOrders = 0;
  let partsCostTotal = 0;
  let labourCostTotal = 0;
  let warrantyAbsorbedCost = 0;
  let customerBilledNet = 0;
  let customerTax = 0;
  let customerBilledTotal = 0;

  for (const ro of opts.repairOrders) {
    if (ro.status !== 'CANCELLED') {
      const skuId = ro.sku_id || ro.item_name;
      const row = ensureSku(skuId, ro.item_name);
      row.repair_count += 1;
      row.failed_units.add(ro.serial_unit_id || ro.id);
    }
    if (ro.status === 'COMPLETED') completedOrders += 1;
    else if (ro.status !== 'CANCELLED') openOrders += 1;

    if (ro.status === 'CANCELLED') continue;
    const roCost = Math.max(0, Math.trunc(ro.parts_cost_minor || 0) + Math.trunc(ro.labour_cost_minor || 0));
    partsCostTotal += Math.max(0, Math.trunc(ro.parts_cost_minor || 0));
    labourCostTotal += Math.max(0, Math.trunc(ro.labour_cost_minor || 0));
    if (ro.is_warranty_covered) {
      warrantyCoveredOrders += 1;
      warrantyAbsorbedCost += roCost;
    } else {
      customerPaidOrders += 1;
      customerBilledNet +=
        Math.max(0, Math.trunc(ro.parts_charge_minor || 0)) +
        Math.max(0, Math.trunc(ro.labour_charge_minor || 0));
      customerTax += Math.max(0, Math.trunc(ro.tax_minor || 0));
      customerBilledTotal += Math.max(0, Math.trunc(ro.total_charge_minor || 0));
    }
  }

  for (const rep of opts.replacements) {
    const row = ensureSku(rep.sku_id, rep.item_name);
    row.replacement_count += 1;
    row.failed_units.add(rep.original_serial_unit_id);
  }

  let supplierRecoveredMinor = 0;
  let supplierExpectedRecoveryMinor = 0;
  let openExpectedRecoveryMinor = 0;

  for (const cl of opts.supplierClaims) {
    if (cl.sku_id || cl.item_name) {
      const row = ensureSku(cl.sku_id || cl.item_name, cl.item_name);
      row.claim_count += 1;
      if (cl.serial_unit_id) row.failed_units.add(cl.serial_unit_id);
    }
    supplierRecoveredMinor += Math.max(0, Math.trunc(cl.recovered_minor || 0));
    supplierExpectedRecoveryMinor += Math.max(0, Math.trunc(cl.expected_recovery_minor || 0));
    if (cl.status === 'SUBMITTED' || cl.status === 'APPROVED' || cl.status === 'PARTIAL_RECOVERY') {
      const remainingExpected = Math.max(
        0,
        Math.trunc(cl.expected_recovery_minor || 0) -
          Math.trunc(cl.recovered_minor || 0) -
          Math.trunc(cl.written_off_minor || 0)
      );
      openExpectedRecoveryMinor += remainingExpected;
    }
  }

  const failureRates: FailureRateByProductRow[] = Array.from(bySku.values())
    .map((r) => {
      const denom = Math.max(r.sold_or_active.size, r.tracked_units.size, r.failed_units.size);
      const bps = denom > 0 ? Math.min(10_000, Math.round((r.failed_units.size * 10_000) / denom)) : 0;
      return {
        sku_id: r.sku_id,
        item_name: r.item_name,
        tracked_units_count: r.tracked_units.size,
        sold_or_active_count: r.sold_or_active.size,
        repair_count: r.repair_count,
        replacement_count: r.replacement_count,
        supplier_claim_count: r.claim_count,
        distinct_failed_units: r.failed_units.size,
        failure_rate_bps: bps,
      };
    })
    .sort((a, b) => b.failure_rate_bps - a.failure_rate_bps || b.distinct_failed_units - a.distinct_failed_units);

  const nonCancelledCount = opts.repairOrders.filter((r) => r.status !== 'CANCELLED').length;
  const totalRepairCost = partsCostTotal + labourCostTotal;
  const netServiceMargin = customerBilledNet + supplierRecoveredMinor - totalRepairCost;

  const repairCostAnalysis: RepairCostAnalysisSummary = {
    total_orders: opts.repairOrders.length,
    completed_orders: completedOrders,
    open_orders: openOrders,
    warranty_covered_orders: warrantyCoveredOrders,
    customer_paid_orders: customerPaidOrders,
    parts_cost_minor: partsCostTotal,
    labour_cost_minor: labourCostTotal,
    total_repair_cost_minor: totalRepairCost,
    warranty_absorbed_cost_minor: warrantyAbsorbedCost,
    customer_billed_net_minor: customerBilledNet,
    customer_tax_minor: customerTax,
    customer_billed_total_minor: customerBilledTotal,
    supplier_recovered_minor: supplierRecoveredMinor,
    supplier_expected_recovery_minor: supplierExpectedRecoveryMinor,
    net_service_margin_minor: netServiceMargin,
    avg_repair_cost_minor: nonCancelledCount > 0 ? Math.round(totalRepairCost / nonCancelledCount) : 0,
  };

  let activeWarranties = 0;
  let expiringWithin30d = 0;
  let expiredWarranties = 0;
  for (const w of opts.warranties) {
    const evalRes = evaluateWarrantyStatus(w, opts.asOfDate);
    if (evalRes.effective_status === 'ACTIVE') {
      activeWarranties += 1;
      if (evalRes.days_remaining >= 0 && evalRes.days_remaining <= 30) {
        expiringWithin30d += 1;
      }
    } else if (evalRes.effective_status === 'EXPIRED') {
      expiredWarranties += 1;
    }
  }

  const claimRateRule = resolveEffectiveWarrantyRule(
    opts.rules,
    'EXPECTED_CLAIM_RATE_BPS',
    opts.asOfDate,
    opts.branchId
  );
  const avgClaimCostRule = resolveEffectiveWarrantyRule(
    opts.rules,
    'AVG_WARRANTY_CLAIM_COST_MINOR',
    opts.asOfDate,
    opts.branchId
  );

  const expectedClaimRateBps = claimRateRule ? Math.max(0, claimRateRule.value_int) : 0;
  const historicalAvgWarrantyCost =
    warrantyCoveredOrders > 0 ? Math.round(warrantyAbsorbedCost / warrantyCoveredOrders) : 0;
  const avgClaimCostMinor =
    avgClaimCostRule && avgClaimCostRule.value_int > 0
      ? avgClaimCostRule.value_int
      : historicalAvgWarrantyCost;

  const expectedClaimsCountMilli = Math.round((activeWarranties * expectedClaimRateBps) / 10);
  const grossLiabilityMinor = Math.round(
    (activeWarranties * expectedClaimRateBps * avgClaimCostMinor) / 10_000
  );
  const netLiabilityMinor = Math.max(0, grossLiabilityMinor - openExpectedRecoveryMinor);
  const currentRemaining = Math.max(0, Math.trunc(opts.activeWarrantyProvisionRemainingMinor || 0));

  const warrantyLiabilityEstimate: WarrantyLiabilityEstimateSummary = {
    as_of_date: opts.asOfDate,
    active_warranties_count: activeWarranties,
    expiring_within_30d_count: expiringWithin30d,
    expired_warranties_count: expiredWarranties,
    expected_claim_rate_bps: expectedClaimRateBps,
    avg_claim_cost_minor: avgClaimCostMinor,
    expected_claims_count_milli: expectedClaimsCountMilli,
    gross_estimated_liability_minor: grossLiabilityMinor,
    open_supplier_expected_recovery_minor: openExpectedRecoveryMinor,
    net_estimated_liability_minor: netLiabilityMinor,
    current_active_provision_remaining_minor: currentRemaining,
    suggested_provision_adjustment_minor: netLiabilityMinor - currentRemaining,
    active_provisions_count: opts.activeWarrantyProvisionsCount,
    rules_need_verification:
      (claimRateRule ? claimRateRule.verification_status === 'NEEDS_VERIFICATION' : true) ||
      (avgClaimCostRule ? avgClaimCostRule.verification_status === 'NEEDS_VERIFICATION' : true),
  };

  return {
    failure_rates_by_product: failureRates,
    repair_cost_analysis: repairCostAnalysis,
    warranty_liability_estimate: warrantyLiabilityEstimate,
  };
}

export { periodYmFromDate };
