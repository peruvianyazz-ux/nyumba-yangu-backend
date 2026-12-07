import {
  buildBalancedJournalEntry,
  periodYmFromDate,
} from '../erpAccounting.ts';
import { minorToKes } from '../migration/normalizeVendorState.ts';
import type {
  CoaAccountPostable,
  PostingJournalInput,
  PostingLineInput,
} from '../accounting/posting.ts';
import type { JournalLineInput } from '../types.ts';

export type PayrollVerificationStatus = 'VERIFIED' | 'NEEDS_VERIFICATION';
export type PayrollEmploymentType = 'PERMANENT' | 'CONTRACT' | 'CASUAL' | 'INTERN';
export type PayrollPaymentMethod = 'BANK' | 'MPESA' | 'CASH';
export type PayrollEmployeeStatus = 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
export type PayrollContractType = 'PERMANENT' | 'FIXED_TERM' | 'CASUAL' | 'CONSULTANCY';
export type PayrollContractStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'ACTIVE'
  | 'SUPERSEDED'
  | 'TERMINATED';
export type PayChangeType =
  | 'CONTRACT_ACTIVATION'
  | 'SALARY_REVISION'
  | 'ALLOWANCE_CHANGE'
  | 'BONUS';
export type ApprovalDecisionStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type AttendanceSource = 'MANUAL' | 'POS_SHIFT';
export type AttendanceStatus =
  | 'PRESENT'
  | 'ABSENT'
  | 'LEAVE_PAID'
  | 'LEAVE_UNPAID'
  | 'HALF_DAY'
  | 'HOLIDAY';
export type StatutoryRuleFamily =
  | 'PAYE_RELIEF'
  | 'NSSF'
  | 'SHIF'
  | 'HOUSING_LEVY'
  | 'NITA'
  | 'OTHER_STATUTORY';
export type DeductionCategory =
  | 'SACCO'
  | 'HELB'
  | 'PENSION'
  | 'WELFARE'
  | 'UNION'
  | 'OTHER';
export type DeductionCalcMode =
  | 'FIXED_MINOR'
  | 'PCT_OF_BASIC_BPS'
  | 'PCT_OF_GROSS_BPS';
export type LoanType = 'SALARY_ADVANCE' | 'STAFF_LOAN';
export type LoanStatus = 'PENDING' | 'ACTIVE' | 'SETTLED' | 'WRITTEN_OFF';
export type PayrollRunStatus = 'DRAFT' | 'APPROVED' | 'POSTED' | 'PAID' | 'REVERSED';
export type StatutoryReturnType = 'PAYE' | 'NSSF' | 'SHIF' | 'HOUSING_LEVY' | 'NITA';

export const PAYROLL_ACCOUNT_CODES = {
  CASH: '1010',
  MPESA: '1020',
  BANK: '1030',
  STAFF_LOANS_RECEIVABLE: '1140',
  NET_WAGES_PAYABLE: '2200',
  PAYE_PAYABLE: '2210',
  NSSF_PAYABLE: '2220',
  SHIF_PAYABLE: '2230',
  HOUSING_LEVY_PAYABLE: '2240',
  NITA_PAYABLE: '2245',
  OTHER_DEDUCTIONS_PAYABLE: '2248',
  SALARIES_EXPENSE: '5210',
  EMPLOYER_STATUTORY_EXPENSE: '5212',
} as const;

export class PayrollEngineError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = 'PayrollEngineError';
    this.code = code;
    this.status = status;
  }
}

export interface HrEmployeeRow {
  id: string;
  business_id: string;
  branch_id: string;
  staff_id?: string | null;
  user_uid?: string | null;
  employee_code: string;
  full_name: string;
  national_id?: string | null;
  kra_pin?: string | null;
  nssf_no?: string | null;
  shif_no?: string | null;
  phone?: string | null;
  email?: string | null;
  department: string;
  job_title: string;
  employment_type: PayrollEmploymentType;
  payment_method: PayrollPaymentMethod;
  bank_name?: string | null;
  bank_account_no?: string | null;
  mpesa_phone?: string | null;
  hire_date: string;
  termination_date?: string | null;
  status: PayrollEmployeeStatus;
  verification_status: PayrollVerificationStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface HrContractRow {
  id: string;
  business_id: string;
  branch_id: string;
  employee_id: string;
  contract_no: string;
  contract_type: PayrollContractType;
  start_date: string;
  end_date?: string | null;
  pay_frequency: 'MONTHLY' | 'WEEKLY' | 'DAILY';
  basic_salary_minor: number;
  housing_allowance_minor: number;
  transport_allowance_minor: number;
  other_taxable_allowance_minor: number;
  non_taxable_allowance_minor: number;
  working_days_per_month: number;
  overtime_hourly_rate_minor: number;
  status: PayrollContractStatus;
  requested_by_uid: string;
  approved_by_uid?: string | null;
  approved_at?: string | null;
  note?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HrPayChangeRequestRow {
  id: string;
  business_id: string;
  branch_id: string;
  employee_id: string;
  contract_id: string;
  effective_date: string;
  change_type: PayChangeType;
  previous_basic_minor: number;
  new_basic_minor: number;
  previous_housing_minor: number;
  new_housing_minor: number;
  previous_transport_minor: number;
  new_transport_minor: number;
  previous_other_taxable_minor: number;
  new_other_taxable_minor: number;
  previous_non_taxable_minor: number;
  new_non_taxable_minor: number;
  reason: string;
  status: ApprovalDecisionStatus;
  requested_by_uid: string;
  requested_by_employee_id?: string | null;
  decided_by_uid?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface HrLeaveTypeRow {
  id: string;
  business_id: string;
  code: string;
  name: string;
  annual_entitlement_days_milli: number;
  is_paid: number | boolean;
  carry_forward_max_days_milli: number;
  verification_status: PayrollVerificationStatus;
  active: number | boolean;
  note?: string | null;
}

export interface HrLeaveBalanceRow {
  id: string;
  business_id: string;
  branch_id: string;
  employee_id: string;
  leave_type_id: string;
  leave_year: number;
  entitled_days_milli: number;
  accrued_days_milli: number;
  taken_days_milli: number;
  pending_days_milli: number;
  remaining_days_milli: number;
  updated_at: string;
}

export interface HrLeaveRequestRow {
  id: string;
  business_id: string;
  branch_id: string;
  employee_id: string;
  leave_type_id: string;
  start_date: string;
  end_date: string;
  days_milli: number;
  reason?: string | null;
  status: ApprovalDecisionStatus;
  requested_by_uid: string;
  decided_by_uid?: string | null;
  decided_at?: string | null;
  decision_note?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

export interface HrAttendanceLogRow {
  id: string;
  business_id: string;
  branch_id: string;
  employee_id: string;
  work_date: string;
  period_ym: string;
  source: AttendanceSource;
  pos_shift_id?: string | null;
  clock_in_at?: string | null;
  clock_out_at?: string | null;
  worked_minutes: number;
  overtime_minutes: number;
  status: AttendanceStatus;
  note?: string | null;
  idempotency_key: string;
}

export interface PayrollStatutoryRuleRow {
  id: string;
  business_id: string;
  rule_code: string;
  rule_name: string;
  rule_family: StatutoryRuleFamily;
  rule_version: string;
  rate_bps: number;
  fixed_minor: number;
  lower_limit_minor: number;
  upper_limit_minor: number | null;
  relief_pct_bps: number;
  relief_cap_minor: number;
  employer_rate_bps: number;
  employer_fixed_minor: number;
  is_tax_deductible: number | boolean;
  effective_from: string;
  effective_to?: string | null;
  verification_status: PayrollVerificationStatus;
  active: number | boolean;
  note?: string | null;
}

export interface PayrollPayeBandRow {
  id: string;
  business_id: string;
  rule_version: string;
  band_order: number;
  lower_minor: number;
  upper_minor: number | null;
  rate_bps: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status: PayrollVerificationStatus;
  active: number | boolean;
  note?: string | null;
}

export interface PayrollDeductionTypeRow {
  id: string;
  business_id: string;
  code: string;
  name: string;
  category: DeductionCategory;
  calc_mode: DeductionCalcMode;
  default_amount_minor: number;
  default_rate_bps: number;
  is_tax_deductible: number | boolean;
  liability_account_code: string;
  active: number | boolean;
}

export interface HrEmployeeDeductionRow {
  id: string;
  business_id: string;
  employee_id: string;
  deduction_type_id: string;
  amount_minor: number;
  rate_bps: number;
  effective_from: string;
  effective_to?: string | null;
  active: number | boolean;
  note?: string | null;
}

export interface HrLoanAdvanceRow {
  id: string;
  business_id: string;
  branch_id: string;
  employee_id: string;
  loan_type: LoanType;
  principal_minor: number;
  interest_rate_bps: number;
  total_repayable_minor: number;
  monthly_installment_minor: number;
  balance_minor: number;
  disbursement_date: string;
  start_recovery_period_ym: string;
  disbursement_account_code: string;
  receivable_account_code: string;
  status: LoanStatus;
  requested_by_uid: string;
  approved_by_uid?: string | null;
  disbursement_journal_id?: string | null;
  note?: string | null;
}

export interface PayrollPayslipCustomLine {
  deduction_type_id: string;
  code: string;
  name: string;
  category: DeductionCategory;
  amount_minor: number;
  is_tax_deductible: boolean;
  liability_account_code: string;
}

export interface PayrollPayslipLoanRecoveryLine {
  loan_id: string;
  loan_type: LoanType;
  recovered_minor: number;
  remaining_balance_after_minor: number;
}

export interface ComputedPayslip {
  employee_id: string;
  contract_id: string;
  branch_id: string;
  period_ym: string;
  pay_date: string;
  employee_name: string;
  employee_code: string;
  department: string;
  kra_pin: string | null;
  nssf_no: string | null;
  shif_no: string | null;
  days_worked_milli: number;
  unpaid_leave_days_milli: number;
  overtime_minutes: number;
  basic_pay_minor: number;
  housing_allowance_minor: number;
  transport_allowance_minor: number;
  other_allowances_minor: number;
  overtime_pay_minor: number;
  bonus_minor: number;
  gross_pay_minor: number;
  nssf_employee_minor: number;
  nssf_employer_minor: number;
  shif_minor: number;
  housing_levy_employee_minor: number;
  housing_levy_employer_minor: number;
  nita_minor: number;
  taxable_pay_minor: number;
  gross_tax_minor: number;
  personal_relief_minor: number;
  insurance_relief_minor: number;
  housing_levy_relief_minor: number;
  paye_minor: number;
  other_deductions_minor: number;
  loan_recovery_minor: number;
  total_deductions_minor: number;
  net_pay_minor: number;
  employer_total_cost_minor: number;
  custom_deduction_lines: PayrollPayslipCustomLine[];
  loan_recovery_lines: PayrollPayslipLoanRecoveryLine[];
  rule_versions: Record<string, string>;
  has_unverified_rules: boolean;
}

export interface ComputedPayrollRunSummary {
  period_ym: string;
  pay_date: string;
  employee_count: number;
  total_gross_minor: number;
  total_taxable_minor: number;
  total_paye_minor: number;
  total_nssf_employee_minor: number;
  total_nssf_employer_minor: number;
  total_shif_minor: number;
  total_housing_levy_employee_minor: number;
  total_housing_levy_employer_minor: number;
  total_nita_minor: number;
  total_other_deductions_minor: number;
  total_loan_recovery_minor: number;
  total_net_pay_minor: number;
  total_employer_cost_minor: number;
  has_unverified_rules: boolean;
  rule_versions: Record<string, string>;
  payslips: ComputedPayslip[];
}

export interface StoredPayrollRunRow {
  id: string;
  business_id: string;
  branch_id: string;
  run_no: string;
  period_ym: string;
  pay_date: string;
  status: PayrollRunStatus;
  employee_count: number;
  total_gross_minor: number;
  total_taxable_minor: number;
  total_paye_minor: number;
  total_nssf_employee_minor: number;
  total_nssf_employer_minor: number;
  total_shif_minor: number;
  total_housing_levy_employee_minor: number;
  total_housing_levy_employer_minor: number;
  total_nita_minor: number;
  total_other_deductions_minor: number;
  total_loan_recovery_minor: number;
  total_net_pay_minor: number;
  total_employer_cost_minor: number;
  statutory_snapshot_json: string;
  accrual_journal_id?: string | null;
  payment_journal_id?: string | null;
  prepared_by_uid: string;
  approved_by_uid?: string | null;
  approved_at?: string | null;
  posted_by_uid?: string | null;
  posted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoredPayslipRow {
  id: string;
  business_id: string;
  branch_id: string;
  payroll_run_id: string;
  employee_id: string;
  contract_id: string;
  period_ym: string;
  pay_date: string;
  employee_name: string;
  employee_code: string;
  department: string;
  kra_pin?: string | null;
  nssf_no?: string | null;
  shif_no?: string | null;
  days_worked_milli: number;
  unpaid_leave_days_milli: number;
  overtime_minutes: number;
  basic_pay_minor: number;
  housing_allowance_minor: number;
  transport_allowance_minor: number;
  other_allowances_minor: number;
  overtime_pay_minor: number;
  gross_pay_minor: number;
  nssf_employee_minor: number;
  nssf_employer_minor: number;
  shif_minor: number;
  housing_levy_employee_minor: number;
  housing_levy_employer_minor: number;
  nita_minor: number;
  taxable_pay_minor: number;
  gross_tax_minor: number;
  personal_relief_minor: number;
  insurance_relief_minor: number;
  housing_levy_relief_minor: number;
  paye_minor: number;
  other_deductions_minor: number;
  loan_recovery_minor: number;
  total_deductions_minor: number;
  net_pay_minor: number;
  employer_total_cost_minor: number;
  rule_versions_json: string;
  lines_json: string;
  created_at: string;
}

export interface P9MonthlyRow {
  month_index: number;
  period_ym: string;
  basic_salary_minor: number;
  benefits_non_cash_minor: number;
  value_of_quarters_minor: number;
  total_gross_pay_minor: number;
  defined_contribution_minor: number;
  shif_minor: number;
  housing_levy_minor: number;
  chargeable_pay_minor: number;
  tax_charged_minor: number;
  personal_relief_minor: number;
  insurance_relief_minor: number;
  housing_levy_relief_minor: number;
  paye_tax_minor: number;
}

export interface P9AnnualTaxCard {
  year: number;
  employee_id: string;
  employee_name: string;
  employee_code: string;
  kra_pin: string | null;
  employer_name: string;
  employer_kra_pin: string | null;
  months: P9MonthlyRow[];
  totals: {
    basic_salary_minor: number;
    total_gross_pay_minor: number;
    defined_contribution_minor: number;
    shif_minor: number;
    housing_levy_minor: number;
    chargeable_pay_minor: number;
    tax_charged_minor: number;
    personal_relief_minor: number;
    insurance_relief_minor: number;
    housing_levy_relief_minor: number;
    paye_tax_minor: number;
  };
}

export interface StatutoryReturnExport {
  return_type: StatutoryReturnType;
  period_ym: string;
  employee_count: number;
  total_employee_minor: number;
  total_employer_minor: number;
  total_remittance_minor: number;
  filename: string;
  csv: string;
  rows: Array<Record<string, string | number>>;
}

export interface PayrollBudgetRow {
  id: string;
  business_id: string;
  branch_id: string;
  period_ym: string;
  department: string;
  budget_gross_minor: number;
  budget_employer_cost_minor: number;
  budget_headcount: number;
  note?: string | null;
}

export interface PayrollBudgetVarianceRow {
  period_ym: string;
  department: string;
  budget_headcount: number;
  actual_headcount: number;
  headcount_variance: number;
  budget_gross_minor: number;
  actual_gross_minor: number;
  gross_variance_minor: number;
  budget_employer_cost_minor: number;
  actual_employer_cost_minor: number;
  employer_cost_variance_minor: number;
  utilization_pct: number;
}

export interface PayrollBudgetComparisonReport {
  period_ym: string;
  totals: {
    budget_gross_minor: number;
    actual_gross_minor: number;
    gross_variance_minor: number;
    budget_employer_cost_minor: number;
    actual_employer_cost_minor: number;
    employer_cost_variance_minor: number;
    budget_headcount: number;
    actual_headcount: number;
  };
  departments: PayrollBudgetVarianceRow[];
}

function isFlagTrue(val: number | boolean | undefined | null, fallback = true): boolean {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'boolean') return val;
  return Number(val) !== 0;
}

export function bpsOfMinor(amountMinor: number, bps: number): number {
  const amt = Math.trunc(Number(amountMinor || 0));
  const rate = Math.trunc(Number(bps || 0));
  if (amt <= 0 || rate <= 0) return 0;
  return Math.floor((amt * rate + 5000) / 10_000);
}

export function seedPayrollCoaAccounts(businessId: string): CoaAccountPostable[] {
  return [
    {
      business_id: businessId,
      account_code: PAYROLL_ACCOUNT_CODES.STAFF_LOANS_RECEIVABLE,
      name: 'Staff Loans & Salary Advances Receivable',
      account_type: 'ASSET',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '1105',
      level: 3,
      subtype: 'staff_receivable',
      vertical_tag: 'core',
      tags: ['core', 'payroll', 'loans'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PAYROLL_ACCOUNT_CODES.PAYE_PAYABLE,
      name: 'PAYE Tax Payable (KRA)',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2095',
      level: 3,
      subtype: 'payroll_statutory',
      vertical_tag: 'core',
      tags: ['core', 'payroll', 'paye'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PAYROLL_ACCOUNT_CODES.NSSF_PAYABLE,
      name: 'NSSF Contributions Payable',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2095',
      level: 3,
      subtype: 'payroll_statutory',
      vertical_tag: 'core',
      tags: ['core', 'payroll', 'nssf'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PAYROLL_ACCOUNT_CODES.SHIF_PAYABLE,
      name: 'SHIF Contributions Payable',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2095',
      level: 3,
      subtype: 'payroll_statutory',
      vertical_tag: 'core',
      tags: ['core', 'payroll', 'shif'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PAYROLL_ACCOUNT_CODES.HOUSING_LEVY_PAYABLE,
      name: 'Affordable Housing Levy Payable',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2095',
      level: 3,
      subtype: 'payroll_statutory',
      vertical_tag: 'core',
      tags: ['core', 'payroll', 'housing_levy'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PAYROLL_ACCOUNT_CODES.NITA_PAYABLE,
      name: 'NITA Training Levy Payable',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2095',
      level: 3,
      subtype: 'payroll_statutory',
      vertical_tag: 'core',
      tags: ['core', 'payroll', 'nita'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PAYROLL_ACCOUNT_CODES.OTHER_DEDUCTIONS_PAYABLE,
      name: 'Other Payroll Deductions Payable (SACCO / HELB / Welfare)',
      account_type: 'LIABILITY',
      normal_side: 'CREDIT',
      normal_balance: 'CREDIT',
      parent_code: '2095',
      level: 3,
      subtype: 'payroll_deduction',
      vertical_tag: 'core',
      tags: ['core', 'payroll', 'deductions'],
      is_system: true,
      active: true,
      is_postable: true,
    },
    {
      business_id: businessId,
      account_code: PAYROLL_ACCOUNT_CODES.EMPLOYER_STATUTORY_EXPENSE,
      name: 'Employer Statutory Contributions Expense',
      account_type: 'EXPENSE',
      normal_side: 'DEBIT',
      normal_balance: 'DEBIT',
      parent_code: '5205',
      level: 3,
      subtype: 'payroll_statutory_cost',
      vertical_tag: 'core',
      tags: ['core', 'payroll', 'employer_cost'],
      is_system: true,
      active: true,
      is_postable: true,
    },
  ];
}

function collectActorIds(actorUid: string, actorStaffId?: string | null): Set<string> {
  const set = new Set<string>();
  const cleanUid = String(actorUid || '').trim();
  const cleanStaff = String(actorStaffId || '').trim();
  if (cleanUid) set.add(cleanUid);
  if (cleanStaff) set.add(cleanStaff);
  return set;
}

/**
 * Enforces strict separation between employee/requester and approver.
 * Employees can never approve or reject their own pay changes.
 */
export function assertPayChangeDecisionAllowed(opts: {
  actorUid: string;
  actorStaffId?: string | null;
  allowOwnerForOtherEmployee?: boolean;
  request: Pick<
    HrPayChangeRequestRow,
    'id' | 'status' | 'employee_id' | 'requested_by_uid' | 'requested_by_employee_id'
  >;
  employee?: Pick<HrEmployeeRow, 'id' | 'user_uid' | 'staff_id'> | null;
}): void {
  if (opts.request.status !== 'PENDING') {
    throw new PayrollEngineError(
      'PAY_CHANGE_FINALIZED',
      `Pay change request ${opts.request.id} is already ${opts.request.status}.`,
      409
    );
  }
  const actorIds = collectActorIds(opts.actorUid, opts.actorStaffId);
  if (actorIds.size === 0) {
    throw new PayrollEngineError('UNAUTHORIZED', 'Approver identity is required.', 401);
  }

  const employeeIds = [
    opts.request.employee_id,
    opts.request.requested_by_employee_id,
    opts.employee?.id,
    opts.employee?.user_uid,
    opts.employee?.staff_id,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);

  for (const id of employeeIds) {
    if (actorIds.has(id)) {
      throw new PayrollEngineError(
        'SELF_APPROVAL_FORBIDDEN',
        'Employees cannot approve or reject their own pay changes.',
        403
      );
    }
  }

  const reqBy = String(opts.request.requested_by_uid || '').trim();
  if (reqBy && actorIds.has(reqBy) && !opts.allowOwnerForOtherEmployee) {
    throw new PayrollEngineError(
      'SELF_APPROVAL_FORBIDDEN',
      'Maker-checker rule violation: requester cannot approve or reject their own pay change request.',
      403
    );
  }
}

export function assertLeaveDecisionAllowed(opts: {
  actorUid: string;
  actorStaffId?: string | null;
  request: Pick<HrLeaveRequestRow, 'id' | 'status' | 'employee_id' | 'requested_by_uid'>;
  employee?: Pick<HrEmployeeRow, 'id' | 'user_uid' | 'staff_id'> | null;
}): void {
  if (opts.request.status !== 'PENDING') {
    throw new PayrollEngineError(
      'LEAVE_ALREADY_FINALIZED',
      `Leave request ${opts.request.id} is already ${opts.request.status}.`,
      409
    );
  }
  const actorIds = collectActorIds(opts.actorUid, opts.actorStaffId);
  if (actorIds.size === 0) {
    throw new PayrollEngineError('UNAUTHORIZED', 'Approver identity is required.', 401);
  }
  const selfIds = [
    opts.request.employee_id,
    opts.employee?.id,
    opts.employee?.user_uid,
    opts.employee?.staff_id,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  for (const id of selfIds) {
    if (actorIds.has(id)) {
      throw new PayrollEngineError(
        'SELF_APPROVAL_FORBIDDEN',
        'Employees cannot approve or reject their own leave request.',
        403
      );
    }
  }
}

export function resolveEffectiveRule(
  rules: readonly PayrollStatutoryRuleRow[],
  ruleCode: string,
  asOfDate: string
): PayrollStatutoryRuleRow | null {
  const dateStr = String(asOfDate || '').slice(0, 10);
  const matching = rules
    .filter(
      (r) =>
        r.rule_code === ruleCode &&
        isFlagTrue(r.active, true) &&
        r.effective_from <= dateStr &&
        (!r.effective_to || r.effective_to >= dateStr)
    )
    .sort((a, b) => {
      if (a.effective_from !== b.effective_from) {
        return b.effective_from.localeCompare(a.effective_from);
      }
      return b.rule_version.localeCompare(a.rule_version);
    });
  return matching[0] ?? null;
}

export function resolveEffectivePayeBands(
  bands: readonly PayrollPayeBandRow[],
  asOfDate: string
): PayrollPayeBandRow[] {
  const dateStr = String(asOfDate || '').slice(0, 10);
  const eligible = bands.filter(
    (b) =>
      isFlagTrue(b.active, true) &&
      b.effective_from <= dateStr &&
      (!b.effective_to || b.effective_to >= dateStr)
  );
  if (eligible.length === 0) return [];
  const sortedVersions = [...eligible].sort((a, b) => {
    if (a.effective_from !== b.effective_from) {
      return b.effective_from.localeCompare(a.effective_from);
    }
    return b.rule_version.localeCompare(a.rule_version);
  });
  const latestVersion = sortedVersions[0].rule_version;
  return eligible
    .filter((b) => b.rule_version === latestVersion)
    .sort((a, b) => a.band_order - b.band_order);
}

export function computeProgressivePaye(
  taxablePayMinor: number,
  bands: readonly PayrollPayeBandRow[]
): number {
  const taxable = Math.max(0, Math.trunc(Number(taxablePayMinor || 0)));
  if (taxable <= 0 || bands.length === 0) return 0;

  let taxMinor = 0;
  for (const band of bands) {
    const lower = Math.max(0, Math.trunc(band.lower_minor || 0));
    const upper =
      band.upper_minor !== null && band.upper_minor !== undefined
        ? Math.trunc(band.upper_minor)
        : null;
    if (taxable <= lower) continue;
    const cap = upper !== null ? Math.min(taxable, upper) : taxable;
    const slice = Math.max(0, cap - lower);
    if (slice > 0 && band.rate_bps > 0) {
      taxMinor += bpsOfMinor(slice, band.rate_bps);
    }
  }
  return taxMinor;
}

export function summarizeEmployeePeriodAttendance(opts: {
  employeeId: string;
  periodYm: string;
  logs: readonly HrAttendanceLogRow[];
  approvedUnpaidLeaveDaysMilli?: number;
  defaultWorkingDaysPerMonth: number;
}): {
  days_worked_milli: number;
  unpaid_leave_days_milli: number;
  overtime_minutes: number;
} {
  const empLogs = opts.logs.filter(
    (l) => l.employee_id === opts.employeeId && l.period_ym === opts.periodYm
  );
  let daysWorkedMilli = 0;
  let unpaidDaysMilli = Math.max(0, Math.trunc(opts.approvedUnpaidLeaveDaysMilli || 0));
  let overtimeMinutes = 0;
  let sawUnpaidAttendance = false;

  for (const log of empLogs) {
    overtimeMinutes += Math.max(0, Math.trunc(log.overtime_minutes || 0));
    if (log.status === 'PRESENT' || log.status === 'LEAVE_PAID' || log.status === 'HOLIDAY') {
      daysWorkedMilli += 1000;
    } else if (log.status === 'HALF_DAY') {
      daysWorkedMilli += 500;
    } else if (log.status === 'LEAVE_UNPAID' || log.status === 'ABSENT') {
      sawUnpaidAttendance = true;
      unpaidDaysMilli += 1000;
    }
  }

  if (empLogs.length === 0) {
    const baseMilli = Math.max(1, Math.trunc(opts.defaultWorkingDaysPerMonth || 26)) * 1000;
    daysWorkedMilli = Math.max(0, baseMilli - unpaidDaysMilli);
  } else if (!sawUnpaidAttendance && unpaidDaysMilli > 0) {
    // Include approved unpaid leave requests even when present days were logged separately.
    daysWorkedMilli = Math.max(0, daysWorkedMilli);
  }

  return {
    days_worked_milli: daysWorkedMilli,
    unpaid_leave_days_milli: unpaidDaysMilli,
    overtime_minutes: overtimeMinutes,
  };
}

export function calculateEmployeePayslip(opts: {
  employee: HrEmployeeRow;
  contract: HrContractRow;
  periodYm: string;
  payDate: string;
  rules: readonly PayrollStatutoryRuleRow[];
  payeBands: readonly PayrollPayeBandRow[];
  deductionTypes: readonly PayrollDeductionTypeRow[];
  employeeDeductions: readonly HrEmployeeDeductionRow[];
  activeLoans: readonly HrLoanAdvanceRow[];
  attendanceLogs?: readonly HrAttendanceLogRow[];
  approvedUnpaidLeaveDaysMilli?: number;
  bonusMinor?: number;
}): ComputedPayslip {
  const { employee, contract, periodYm, payDate } = opts;
  const att = summarizeEmployeePeriodAttendance({
    employeeId: employee.id,
    periodYm,
    logs: opts.attendanceLogs || [],
    approvedUnpaidLeaveDaysMilli: opts.approvedUnpaidLeaveDaysMilli,
    defaultWorkingDaysPerMonth: contract.working_days_per_month || 26,
  });

  const workingDaysMilli = Math.max(1, Math.trunc(contract.working_days_per_month || 26)) * 1000;
  const effectivePayableMilli = Math.max(0, workingDaysMilli - att.unpaid_leave_days_milli);
  const proratedBasicMinor =
    att.unpaid_leave_days_milli > 0
      ? Math.floor(
          (Math.trunc(contract.basic_salary_minor) * effectivePayableMilli +
            Math.floor(workingDaysMilli / 2)) /
            workingDaysMilli
        )
      : Math.trunc(contract.basic_salary_minor);

  const housingMinor = Math.trunc(contract.housing_allowance_minor || 0);
  const transportMinor = Math.trunc(contract.transport_allowance_minor || 0);
  const otherTaxableMinor = Math.trunc(contract.other_taxable_allowance_minor || 0);
  const nonTaxableMinor = Math.trunc(contract.non_taxable_allowance_minor || 0);
  const overtimePayMinor =
    att.overtime_minutes > 0 && contract.overtime_hourly_rate_minor > 0
      ? Math.floor((att.overtime_minutes * contract.overtime_hourly_rate_minor + 30) / 60)
      : 0;
  const bonusMinor = Math.max(0, Math.trunc(opts.bonusMinor || 0));

  const otherAllowancesMinor = otherTaxableMinor + nonTaxableMinor + bonusMinor;
  const grossPayMinor =
    proratedBasicMinor +
    housingMinor +
    transportMinor +
    otherTaxableMinor +
    nonTaxableMinor +
    overtimePayMinor +
    bonusMinor;

  const taxableGrossBaseMinor =
    proratedBasicMinor +
    housingMinor +
    transportMinor +
    otherTaxableMinor +
    overtimePayMinor +
    bonusMinor;

  // Resolve effective-dated statutory rules
  const nssfT1Rule = resolveEffectiveRule(opts.rules, 'NSSF_TIER_1', payDate);
  const nssfT2Rule = resolveEffectiveRule(opts.rules, 'NSSF_TIER_2', payDate);
  const shifRule = resolveEffectiveRule(opts.rules, 'SHIF', payDate);
  const ahlRule = resolveEffectiveRule(opts.rules, 'HOUSING_LEVY', payDate);
  const nitaRule = resolveEffectiveRule(opts.rules, 'NITA_LEVY', payDate);
  const persReliefRule = resolveEffectiveRule(opts.rules, 'PAYE_PERSONAL_RELIEF', payDate);
  const insReliefRule = resolveEffectiveRule(opts.rules, 'PAYE_INSURANCE_RELIEF', payDate);
  const ahlReliefRule = resolveEffectiveRule(opts.rules, 'PAYE_HOUSING_LEVY_RELIEF', payDate);
  const activePayeBands = resolveEffectivePayeBands(opts.payeBands, payDate);

  const ruleVersions: Record<string, string> = {};
  let hasUnverifiedRules = employee.verification_status === 'NEEDS_VERIFICATION';
  const trackRule = (key: string, rule: { rule_version: string; verification_status: PayrollVerificationStatus } | null) => {
    if (!rule) {
      ruleVersions[key] = 'MISSING';
      hasUnverifiedRules = true;
      return;
    }
    ruleVersions[key] = rule.rule_version;
    if (rule.verification_status === 'NEEDS_VERIFICATION') {
      hasUnverifiedRules = true;
    }
  };
  trackRule('NSSF_TIER_1', nssfT1Rule);
  trackRule('NSSF_TIER_2', nssfT2Rule);
  trackRule('SHIF', shifRule);
  trackRule('HOUSING_LEVY', ahlRule);
  trackRule('NITA_LEVY', nitaRule);
  trackRule('PAYE_PERSONAL_RELIEF', persReliefRule);
  trackRule('PAYE_INSURANCE_RELIEF', insReliefRule);
  trackRule('PAYE_HOUSING_LEVY_RELIEF', ahlReliefRule);
  if (activePayeBands.length === 0) {
    ruleVersions.PAYE_BANDS = 'MISSING';
    hasUnverifiedRules = true;
  } else {
    ruleVersions.PAYE_BANDS = activePayeBands[0].rule_version;
    if (activePayeBands.some((b) => b.verification_status === 'NEEDS_VERIFICATION')) {
      hasUnverifiedRules = true;
    }
  }

  // NSSF Tier I & Tier II
  let nssfT1Emp = 0;
  let nssfT1Empr = 0;
  if (nssfT1Rule && grossPayMinor > 0) {
    const t1Upper =
      nssfT1Rule.upper_limit_minor !== null && nssfT1Rule.upper_limit_minor !== undefined
        ? Math.max(0, nssfT1Rule.upper_limit_minor)
        : grossPayMinor;
    const t1Base = Math.max(
      0,
      Math.min(grossPayMinor, t1Upper) - Math.max(0, nssfT1Rule.lower_limit_minor || 0)
    );
    nssfT1Emp = bpsOfMinor(t1Base, nssfT1Rule.rate_bps) + (t1Base > 0 ? nssfT1Rule.fixed_minor : 0);
    nssfT1Empr =
      bpsOfMinor(t1Base, nssfT1Rule.employer_rate_bps) +
      (t1Base > 0 ? nssfT1Rule.employer_fixed_minor : 0);
  }

  let nssfT2Emp = 0;
  let nssfT2Empr = 0;
  if (nssfT2Rule && grossPayMinor > 0) {
    const t2Lower = Math.max(0, nssfT2Rule.lower_limit_minor || 0);
    const t2Upper =
      nssfT2Rule.upper_limit_minor !== null && nssfT2Rule.upper_limit_minor !== undefined
        ? Math.max(t2Lower, nssfT2Rule.upper_limit_minor)
        : grossPayMinor;
    const t2Base = Math.max(0, Math.min(grossPayMinor, t2Upper) - t2Lower);
    nssfT2Emp = bpsOfMinor(t2Base, nssfT2Rule.rate_bps) + (t2Base > 0 ? nssfT2Rule.fixed_minor : 0);
    nssfT2Empr =
      bpsOfMinor(t2Base, nssfT2Rule.employer_rate_bps) +
      (t2Base > 0 ? nssfT2Rule.employer_fixed_minor : 0);
  }
  const nssfEmployeeMinor = nssfT1Emp + nssfT2Emp;
  const nssfEmployerMinor = nssfT1Empr + nssfT2Empr;

  // SHIF
  let shifMinor = 0;
  if (shifRule && grossPayMinor > 0) {
    const pctAmt = bpsOfMinor(grossPayMinor, shifRule.rate_bps);
    shifMinor = shifRule.fixed_minor > 0 ? Math.max(shifRule.fixed_minor, pctAmt) : pctAmt;
  }

  // Affordable Housing Levy
  let housingLevyEmpMinor = 0;
  let housingLevyEmprMinor = 0;
  if (ahlRule && grossPayMinor > 0) {
    housingLevyEmpMinor = bpsOfMinor(grossPayMinor, ahlRule.rate_bps) + ahlRule.fixed_minor;
    housingLevyEmprMinor =
      bpsOfMinor(grossPayMinor, ahlRule.employer_rate_bps) + ahlRule.employer_fixed_minor;
  }

  // NITA Levy (employer)
  let nitaMinor = 0;
  if (nitaRule && grossPayMinor > 0) {
    const rate = nitaRule.employer_rate_bps > 0 ? nitaRule.employer_rate_bps : nitaRule.rate_bps;
    const fixed =
      nitaRule.employer_fixed_minor > 0 ? nitaRule.employer_fixed_minor : nitaRule.fixed_minor;
    nitaMinor = bpsOfMinor(grossPayMinor, rate) + fixed;
  }

  // Custom / Voluntary deductions
  const typeById = new Map(opts.deductionTypes.map((dt) => [dt.id, dt]));
  const customLines: PayrollPayslipCustomLine[] = [];
  let otherDeductionsMinor = 0;
  let customTaxDeductibleMinor = 0;
  let insuranceEligibleMinor = 0;

  for (const empDed of opts.employeeDeductions) {
    if (empDed.employee_id !== employee.id) continue;
    if (!isFlagTrue(empDed.active, true)) continue;
    if (empDed.effective_from > payDate) continue;
    if (empDed.effective_to && empDed.effective_to < payDate) continue;
    const dt = typeById.get(empDed.deduction_type_id);
    if (!dt || !isFlagTrue(dt.active, true)) continue;

    let amt = 0;
    if (dt.calc_mode === 'FIXED_MINOR') {
      amt = empDed.amount_minor > 0 ? empDed.amount_minor : dt.default_amount_minor;
    } else if (dt.calc_mode === 'PCT_OF_BASIC_BPS') {
      const bps = empDed.rate_bps > 0 ? empDed.rate_bps : dt.default_rate_bps;
      amt = bpsOfMinor(proratedBasicMinor, bps);
    } else if (dt.calc_mode === 'PCT_OF_GROSS_BPS') {
      const bps = empDed.rate_bps > 0 ? empDed.rate_bps : dt.default_rate_bps;
      amt = bpsOfMinor(grossPayMinor, bps);
    }
    amt = Math.max(0, Math.trunc(amt));
    if (amt <= 0) continue;

    const isTaxDed = isFlagTrue(dt.is_tax_deductible, false);
    if (isTaxDed) customTaxDeductibleMinor += amt;
    if (dt.code.toUpperCase().includes('INSUR') || dt.name.toUpperCase().includes('INSUR')) {
      insuranceEligibleMinor += amt;
    }
    otherDeductionsMinor += amt;
    customLines.push({
      deduction_type_id: dt.id,
      code: dt.code,
      name: dt.name,
      category: dt.category,
      amount_minor: amt,
      is_tax_deductible: isTaxDed,
      liability_account_code: dt.liability_account_code || PAYROLL_ACCOUNT_CODES.OTHER_DEDUCTIONS_PAYABLE,
    });
  }

  // Taxable pay (deduct tax-deductible statutory and voluntary items)
  let statutoryTaxDeductibleMinor = 0;
  if (nssfT1Rule && isFlagTrue(nssfT1Rule.is_tax_deductible, true)) {
    statutoryTaxDeductibleMinor += nssfT1Emp;
  }
  if (nssfT2Rule && isFlagTrue(nssfT2Rule.is_tax_deductible, true)) {
    statutoryTaxDeductibleMinor += nssfT2Emp;
  }
  if (shifRule && isFlagTrue(shifRule.is_tax_deductible, true)) {
    statutoryTaxDeductibleMinor += shifMinor;
  }
  if (ahlRule && isFlagTrue(ahlRule.is_tax_deductible, true)) {
    statutoryTaxDeductibleMinor += housingLevyEmpMinor;
  }

  const taxablePayMinor = Math.max(
    0,
    taxableGrossBaseMinor - statutoryTaxDeductibleMinor - customTaxDeductibleMinor
  );
  const grossTaxMinor = computeProgressivePaye(taxablePayMinor, activePayeBands);

  const personalReliefRaw = persReliefRule && grossTaxMinor > 0 ? persReliefRule.fixed_minor : 0;
  const insReliefPct = insReliefRule
    ? insReliefRule.relief_pct_bps || insReliefRule.rate_bps
    : 0;
  const insuranceReliefRaw =
    insReliefRule && grossTaxMinor > 0 && insReliefPct > 0
      ? Math.min(
          insReliefRule.relief_cap_minor > 0
            ? insReliefRule.relief_cap_minor
            : Number.MAX_SAFE_INTEGER,
          bpsOfMinor(insuranceEligibleMinor, insReliefPct)
        )
      : 0;
  const ahlReliefPct = ahlReliefRule
    ? ahlReliefRule.relief_pct_bps || ahlReliefRule.rate_bps
    : 0;
  const housingLevyReliefRaw =
    ahlReliefRule && grossTaxMinor > 0 && ahlReliefPct > 0
      ? Math.min(
          ahlReliefRule.relief_cap_minor > 0
            ? ahlReliefRule.relief_cap_minor
            : Number.MAX_SAFE_INTEGER,
          bpsOfMinor(housingLevyEmpMinor, ahlReliefPct)
        )
      : 0;

  const personalReliefMinor = Math.min(grossTaxMinor, personalReliefRaw);
  const remAfterPersonal = Math.max(0, grossTaxMinor - personalReliefMinor);
  const insuranceReliefMinor = Math.min(remAfterPersonal, insuranceReliefRaw);
  const remAfterInsurance = Math.max(0, remAfterPersonal - insuranceReliefMinor);
  const housingLevyReliefMinor = Math.min(remAfterInsurance, housingLevyReliefRaw);
  const payeMinor = Math.max(
    0,
    grossTaxMinor - personalReliefMinor - insuranceReliefMinor - housingLevyReliefMinor
  );

  const statutoryAndCustomTotal =
    nssfEmployeeMinor +
    shifMinor +
    housingLevyEmpMinor +
    payeMinor +
    otherDeductionsMinor;

  // Recover active loans & advances cleanly up to available pay
  const eligibleLoans = opts.activeLoans
    .filter(
      (l) =>
        l.employee_id === employee.id &&
        l.status === 'ACTIVE' &&
        l.balance_minor > 0 &&
        l.start_recovery_period_ym <= periodYm
    )
    .sort((a, b) => a.disbursement_date.localeCompare(b.disbursement_date));

  let availableForLoans = Math.max(0, grossPayMinor - statutoryAndCustomTotal);
  let loanRecoveryMinor = 0;
  const loanRecoveryLines: PayrollPayslipLoanRecoveryLine[] = [];

  for (const loan of eligibleLoans) {
    if (availableForLoans <= 0) break;
    const recover = Math.min(
      Math.trunc(loan.balance_minor),
      Math.trunc(loan.monthly_installment_minor),
      availableForLoans
    );
    if (recover > 0) {
      loanRecoveryMinor += recover;
      availableForLoans -= recover;
      loanRecoveryLines.push({
        loan_id: loan.id,
        loan_type: loan.loan_type,
        recovered_minor: recover,
        remaining_balance_after_minor: Math.max(0, Math.trunc(loan.balance_minor) - recover),
      });
    }
  }

  const totalDeductionsMinor = statutoryAndCustomTotal + loanRecoveryMinor;
  const netPayMinor = grossPayMinor - totalDeductionsMinor;
  const employerTotalCostMinor =
    grossPayMinor + nssfEmployerMinor + housingLevyEmprMinor + nitaMinor;

  return {
    employee_id: employee.id,
    contract_id: contract.id,
    branch_id: employee.branch_id || contract.branch_id || 'main',
    period_ym: periodYm,
    pay_date: payDate,
    employee_name: employee.full_name,
    employee_code: employee.employee_code,
    department: employee.department || 'Operations',
    kra_pin: employee.kra_pin || null,
    nssf_no: employee.nssf_no || null,
    shif_no: employee.shif_no || null,
    days_worked_milli: att.days_worked_milli,
    unpaid_leave_days_milli: att.unpaid_leave_days_milli,
    overtime_minutes: att.overtime_minutes,
    basic_pay_minor: proratedBasicMinor,
    housing_allowance_minor: housingMinor,
    transport_allowance_minor: transportMinor,
    other_allowances_minor: otherAllowancesMinor,
    overtime_pay_minor: overtimePayMinor,
    bonus_minor: bonusMinor,
    gross_pay_minor: grossPayMinor,
    nssf_employee_minor: nssfEmployeeMinor,
    nssf_employer_minor: nssfEmployerMinor,
    shif_minor: shifMinor,
    housing_levy_employee_minor: housingLevyEmpMinor,
    housing_levy_employer_minor: housingLevyEmprMinor,
    nita_minor: nitaMinor,
    taxable_pay_minor: taxablePayMinor,
    gross_tax_minor: grossTaxMinor,
    personal_relief_minor: personalReliefMinor,
    insurance_relief_minor: insuranceReliefMinor,
    housing_levy_relief_minor: housingLevyReliefMinor,
    paye_minor: payeMinor,
    other_deductions_minor: otherDeductionsMinor,
    loan_recovery_minor: loanRecoveryMinor,
    total_deductions_minor: totalDeductionsMinor,
    net_pay_minor: netPayMinor,
    employer_total_cost_minor: employerTotalCostMinor,
    custom_deduction_lines: customLines,
    loan_recovery_lines: loanRecoveryLines,
    rule_versions: ruleVersions,
    has_unverified_rules: hasUnverifiedRules,
  };
}

export function computePayrollRun(opts: {
  periodYm: string;
  payDate: string;
  employees: readonly HrEmployeeRow[];
  contracts: readonly HrContractRow[];
  rules: readonly PayrollStatutoryRuleRow[];
  payeBands: readonly PayrollPayeBandRow[];
  deductionTypes: readonly PayrollDeductionTypeRow[];
  employeeDeductions: readonly HrEmployeeDeductionRow[];
  activeLoans: readonly HrLoanAdvanceRow[];
  attendanceLogs?: readonly HrAttendanceLogRow[];
  unpaidLeaveByEmployeeMilli?: Record<string, number>;
  bonusesByEmployeeMinor?: Record<string, number>;
}): ComputedPayrollRunSummary {
  const activeContractsByEmp = new Map<string, HrContractRow>();
  for (const c of opts.contracts) {
    if (c.status !== 'ACTIVE') continue;
    if (c.start_date > opts.payDate) continue;
    if (c.end_date && c.end_date < opts.payDate) continue;
    const prev = activeContractsByEmp.get(c.employee_id);
    if (!prev || c.start_date > prev.start_date) {
      activeContractsByEmp.set(c.employee_id, c);
    }
  }

  const payslips: ComputedPayslip[] = [];
  for (const emp of opts.employees) {
    if (emp.status !== 'ACTIVE') continue;
    const contract = activeContractsByEmp.get(emp.id);
    if (!contract) continue;
    payslips.push(
      calculateEmployeePayslip({
        employee: emp,
        contract,
        periodYm: opts.periodYm,
        payDate: opts.payDate,
        rules: opts.rules,
        payeBands: opts.payeBands,
        deductionTypes: opts.deductionTypes,
        employeeDeductions: opts.employeeDeductions,
        activeLoans: opts.activeLoans,
        attendanceLogs: opts.attendanceLogs,
        approvedUnpaidLeaveDaysMilli: opts.unpaidLeaveByEmployeeMilli?.[emp.id] || 0,
        bonusMinor: opts.bonusesByEmployeeMinor?.[emp.id] || 0,
      })
    );
  }

  let totalGross = 0;
  let totalTaxable = 0;
  let totalPaye = 0;
  let totalNssfEmp = 0;
  let totalNssfEmpr = 0;
  let totalShif = 0;
  let totalAhlEmp = 0;
  let totalAhlEmpr = 0;
  let totalNita = 0;
  let totalOtherDed = 0;
  let totalLoanRec = 0;
  let totalNet = 0;
  let totalEmployerCost = 0;
  let hasUnverified = false;
  const mergedRuleVersions: Record<string, string> = {};

  for (const p of payslips) {
    totalGross += p.gross_pay_minor;
    totalTaxable += p.taxable_pay_minor;
    totalPaye += p.paye_minor;
    totalNssfEmp += p.nssf_employee_minor;
    totalNssfEmpr += p.nssf_employer_minor;
    totalShif += p.shif_minor;
    totalAhlEmp += p.housing_levy_employee_minor;
    totalAhlEmpr += p.housing_levy_employer_minor;
    totalNita += p.nita_minor;
    totalOtherDed += p.other_deductions_minor;
    totalLoanRec += p.loan_recovery_minor;
    totalNet += p.net_pay_minor;
    totalEmployerCost += p.employer_total_cost_minor;
    if (p.has_unverified_rules) hasUnverified = true;
    Object.assign(mergedRuleVersions, p.rule_versions);
  }

  return {
    period_ym: opts.periodYm,
    pay_date: opts.payDate,
    employee_count: payslips.length,
    total_gross_minor: totalGross,
    total_taxable_minor: totalTaxable,
    total_paye_minor: totalPaye,
    total_nssf_employee_minor: totalNssfEmp,
    total_nssf_employer_minor: totalNssfEmpr,
    total_shif_minor: totalShif,
    total_housing_levy_employee_minor: totalAhlEmp,
    total_housing_levy_employer_minor: totalAhlEmpr,
    total_nita_minor: totalNita,
    total_other_deductions_minor: totalOtherDed,
    total_loan_recovery_minor: totalLoanRec,
    total_net_pay_minor: totalNet,
    total_employer_cost_minor: totalEmployerCost,
    has_unverified_rules: hasUnverified,
    rule_versions: mergedRuleVersions,
    payslips,
  };
}

function validateJournalLinesViaErp(opts: {
  id: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  entryDate: string;
  sourceId: string;
  memo: string;
  createdBy?: string;
  lines: PostingLineInput[];
}): PostingJournalInput {
  const cleanLines = opts.lines.filter(
    (l) => Math.trunc(l.debit_minor || 0) > 0 || Math.trunc(l.credit_minor || 0) > 0
  );
  const erpLines: JournalLineInput[] = cleanLines.map((l) => ({
    account_code: l.account_code,
    debit_kes: minorToKes(l.debit_minor || 0),
    credit_kes: minorToKes(l.credit_minor || 0),
    ...(l.line_memo ? { line_memo: l.line_memo } : {}),
    ...(l.dimension_tag ? { dimension_tag: l.dimension_tag } : {}),
  }));
  buildBalancedJournalEntry({
    id: opts.id,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: 'PAYROLL',
    source_id: opts.sourceId,
    memo: opts.memo,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.createdBy,
    lines: erpLines,
  });
  return {
    id: opts.id,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: 'PAYROLL',
    source_id: opts.sourceId,
    memo: opts.memo,
    currency: 'KES',
    fx_rate: 1,
    created_by: opts.createdBy,
    lines: cleanLines,
  };
}

export function buildPayrollAccrualJournalInput(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  payrollRunId: string;
  runNo: string;
  periodYm: string;
  entryDate: string;
  totalGrossMinor: number;
  totalPayeMinor: number;
  totalNssfEmployeeMinor: number;
  totalNssfEmployerMinor: number;
  totalShifMinor: number;
  totalHousingLevyEmployeeMinor: number;
  totalHousingLevyEmployerMinor: number;
  totalNitaMinor: number;
  totalOtherDeductionsMinor: number;
  totalLoanRecoveryMinor: number;
  totalNetPayMinor: number;
  createdBy?: string;
}): PostingJournalInput {
  const employerStatCostMinor =
    Math.trunc(opts.totalNssfEmployerMinor) +
    Math.trunc(opts.totalHousingLevyEmployerMinor) +
    Math.trunc(opts.totalNitaMinor);

  const lines: PostingLineInput[] = [
    {
      account_code: PAYROLL_ACCOUNT_CODES.SALARIES_EXPENSE,
      debit_minor: Math.trunc(opts.totalGrossMinor),
      credit_minor: 0,
      line_memo: `Gross payroll expense (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.EMPLOYER_STATUTORY_EXPENSE,
      debit_minor: employerStatCostMinor,
      credit_minor: 0,
      line_memo: `Employer NSSF, Housing Levy & NITA (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.PAYE_PAYABLE,
      debit_minor: 0,
      credit_minor: Math.trunc(opts.totalPayeMinor),
      line_memo: `PAYE payable (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.NSSF_PAYABLE,
      debit_minor: 0,
      credit_minor:
        Math.trunc(opts.totalNssfEmployeeMinor) + Math.trunc(opts.totalNssfEmployerMinor),
      line_memo: `NSSF employee + employer payable (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.SHIF_PAYABLE,
      debit_minor: 0,
      credit_minor: Math.trunc(opts.totalShifMinor),
      line_memo: `SHIF payable (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.HOUSING_LEVY_PAYABLE,
      debit_minor: 0,
      credit_minor:
        Math.trunc(opts.totalHousingLevyEmployeeMinor) +
        Math.trunc(opts.totalHousingLevyEmployerMinor),
      line_memo: `Housing Levy employee + employer payable (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.NITA_PAYABLE,
      debit_minor: 0,
      credit_minor: Math.trunc(opts.totalNitaMinor),
      line_memo: `NITA levy payable (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.OTHER_DEDUCTIONS_PAYABLE,
      debit_minor: 0,
      credit_minor: Math.trunc(opts.totalOtherDeductionsMinor),
      line_memo: `Other voluntary deductions payable (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.STAFF_LOANS_RECEIVABLE,
      debit_minor: 0,
      credit_minor: Math.trunc(opts.totalLoanRecoveryMinor),
      line_memo: `Staff loan & advance recovery (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
    {
      account_code: PAYROLL_ACCOUNT_CODES.NET_WAGES_PAYABLE,
      debit_minor: 0,
      credit_minor: Math.trunc(opts.totalNetPayMinor),
      line_memo: `Net salaries payable (${opts.periodYm})`,
      dimension_tag: `payroll:${opts.periodYm}`,
    },
  ];

  return validateJournalLinesViaErp({
    id: opts.journalId,
    businessId: opts.businessId,
    legalEntityId: opts.legalEntityId,
    branchId: opts.branchId,
    entryDate: opts.entryDate,
    sourceId: opts.payrollRunId,
    memo: `Payroll accrual ${opts.runNo} (${opts.periodYm})`,
    createdBy: opts.createdBy,
    lines,
  });
}

export function buildPayrollPaymentJournalInput(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  payrollRunId: string;
  runNo: string;
  periodYm: string;
  entryDate: string;
  netPayMinor: number;
  settlementAccountCode: string;
  createdBy?: string;
}): PostingJournalInput {
  const amt = Math.trunc(opts.netPayMinor);
  if (amt <= 0) {
    throw new PayrollEngineError(
      'ZERO_NET_PAY',
      'Net pay amount must be positive to post salary disbursement.',
      400
    );
  }
  return validateJournalLinesViaErp({
    id: opts.journalId,
    businessId: opts.businessId,
    legalEntityId: opts.legalEntityId,
    branchId: opts.branchId,
    entryDate: opts.entryDate,
    sourceId: `${opts.payrollRunId}:pay`,
    memo: `Net salary disbursement ${opts.runNo} (${opts.periodYm})`,
    createdBy: opts.createdBy,
    lines: [
      {
        account_code: PAYROLL_ACCOUNT_CODES.NET_WAGES_PAYABLE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Settle net salaries payable (${opts.periodYm})`,
        dimension_tag: `payroll:${opts.periodYm}`,
      },
      {
        account_code: opts.settlementAccountCode,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Paid salaries from ${opts.settlementAccountCode}`,
        dimension_tag: `payroll:${opts.periodYm}`,
      },
    ],
  });
}

export function buildLoanDisbursementJournalInput(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  loanId: string;
  employeeName: string;
  entryDate: string;
  principalMinor: number;
  disbursementAccountCode: string;
  receivableAccountCode?: string;
  createdBy?: string;
}): PostingJournalInput {
  const amt = Math.trunc(opts.principalMinor);
  if (amt <= 0) {
    throw new PayrollEngineError(
      'INVALID_LOAN_AMOUNT',
      'Loan principal_minor must be positive.',
      400
    );
  }
  return validateJournalLinesViaErp({
    id: opts.journalId,
    businessId: opts.businessId,
    legalEntityId: opts.legalEntityId,
    branchId: opts.branchId,
    entryDate: opts.entryDate,
    sourceId: opts.loanId,
    memo: `Staff loan/advance disbursement to ${opts.employeeName}`,
    createdBy: opts.createdBy,
    lines: [
      {
        account_code:
          opts.receivableAccountCode || PAYROLL_ACCOUNT_CODES.STAFF_LOANS_RECEIVABLE,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Staff loan receivable (${opts.employeeName})`,
      },
      {
        account_code: opts.disbursementAccountCode || PAYROLL_ACCOUNT_CODES.MPESA,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Staff loan disbursed via ${opts.disbursementAccountCode}`,
      },
    ],
  });
}

export function buildStatutoryRemittanceJournalInput(opts: {
  journalId: string;
  businessId: string;
  legalEntityId?: string;
  branchId?: string;
  payrollRunId: string;
  periodYm: string;
  entryDate: string;
  returnType: StatutoryReturnType;
  amountMinor: number;
  settlementAccountCode: string;
  createdBy?: string;
}): PostingJournalInput {
  const amt = Math.trunc(opts.amountMinor);
  if (amt <= 0) {
    throw new PayrollEngineError(
      'ZERO_STATUTORY_REMITTANCE',
      `Remittance amount for ${opts.returnType} must be positive.`,
      400
    );
  }
  const liabilityAccountMap: Record<StatutoryReturnType, string> = {
    PAYE: PAYROLL_ACCOUNT_CODES.PAYE_PAYABLE,
    NSSF: PAYROLL_ACCOUNT_CODES.NSSF_PAYABLE,
    SHIF: PAYROLL_ACCOUNT_CODES.SHIF_PAYABLE,
    HOUSING_LEVY: PAYROLL_ACCOUNT_CODES.HOUSING_LEVY_PAYABLE,
    NITA: PAYROLL_ACCOUNT_CODES.NITA_PAYABLE,
  };
  const liabilityAccount = liabilityAccountMap[opts.returnType];
  return validateJournalLinesViaErp({
    id: opts.journalId,
    businessId: opts.businessId,
    legalEntityId: opts.legalEntityId,
    branchId: opts.branchId,
    entryDate: opts.entryDate,
    sourceId: `${opts.payrollRunId}:remit:${opts.returnType}`,
    memo: `Statutory remittance ${opts.returnType} (${opts.periodYm})`,
    createdBy: opts.createdBy,
    lines: [
      {
        account_code: liabilityAccount,
        debit_minor: amt,
        credit_minor: 0,
        line_memo: `Remit ${opts.returnType} (${opts.periodYm})`,
        dimension_tag: `statutory:${opts.returnType}`,
      },
      {
        account_code: opts.settlementAccountCode || PAYROLL_ACCOUNT_CODES.BANK,
        debit_minor: 0,
        credit_minor: amt,
        line_memo: `Paid ${opts.returnType} from ${opts.settlementAccountCode}`,
        dimension_tag: `statutory:${opts.returnType}`,
      },
    ],
  });
}

export function buildP9AnnualTaxCard(opts: {
  year: number;
  employee: HrEmployeeRow;
  employerName: string;
  employerKraPin?: string | null;
  payslips: readonly StoredPayslipRow[];
}): P9AnnualTaxCard {
  const yearPrefix = `${opts.year}-`;
  const byMonth = new Map<string, StoredPayslipRow[]>();
  for (const ps of opts.payslips) {
    if (ps.employee_id !== opts.employee.id || !ps.period_ym.startsWith(yearPrefix)) continue;
    const list = byMonth.get(ps.period_ym) || [];
    list.push(ps);
    byMonth.set(ps.period_ym, list);
  }

  const months: P9MonthlyRow[] = [];
  const totals = {
    basic_salary_minor: 0,
    total_gross_pay_minor: 0,
    defined_contribution_minor: 0,
    shif_minor: 0,
    housing_levy_minor: 0,
    chargeable_pay_minor: 0,
    tax_charged_minor: 0,
    personal_relief_minor: 0,
    insurance_relief_minor: 0,
    housing_levy_relief_minor: 0,
    paye_tax_minor: 0,
  };

  for (let m = 1; m <= 12; m += 1) {
    const ym = `${opts.year}-${String(m).padStart(2, '0')}`;
    const list = byMonth.get(ym) || [];
    const row: P9MonthlyRow = {
      month_index: m,
      period_ym: ym,
      basic_salary_minor: 0,
      benefits_non_cash_minor: 0,
      value_of_quarters_minor: 0,
      total_gross_pay_minor: 0,
      defined_contribution_minor: 0,
      shif_minor: 0,
      housing_levy_minor: 0,
      chargeable_pay_minor: 0,
      tax_charged_minor: 0,
      personal_relief_minor: 0,
      insurance_relief_minor: 0,
      housing_levy_relief_minor: 0,
      paye_tax_minor: 0,
    };
    for (const ps of list) {
      row.basic_salary_minor +=
        ps.basic_pay_minor +
        ps.housing_allowance_minor +
        ps.transport_allowance_minor +
        ps.other_allowances_minor +
        ps.overtime_pay_minor;
      row.total_gross_pay_minor += ps.gross_pay_minor;
      row.defined_contribution_minor += ps.nssf_employee_minor;
      row.shif_minor += ps.shif_minor;
      row.housing_levy_minor += ps.housing_levy_employee_minor;
      row.chargeable_pay_minor += ps.taxable_pay_minor;
      row.tax_charged_minor += ps.gross_tax_minor;
      row.personal_relief_minor += ps.personal_relief_minor;
      row.insurance_relief_minor += ps.insurance_relief_minor;
      row.housing_levy_relief_minor += ps.housing_levy_relief_minor;
      row.paye_tax_minor += ps.paye_minor;
    }
    months.push(row);
    totals.basic_salary_minor += row.basic_salary_minor;
    totals.total_gross_pay_minor += row.total_gross_pay_minor;
    totals.defined_contribution_minor += row.defined_contribution_minor;
    totals.shif_minor += row.shif_minor;
    totals.housing_levy_minor += row.housing_levy_minor;
    totals.chargeable_pay_minor += row.chargeable_pay_minor;
    totals.tax_charged_minor += row.tax_charged_minor;
    totals.personal_relief_minor += row.personal_relief_minor;
    totals.insurance_relief_minor += row.insurance_relief_minor;
    totals.housing_levy_relief_minor += row.housing_levy_relief_minor;
    totals.paye_tax_minor += row.paye_tax_minor;
  }

  return {
    year: opts.year,
    employee_id: opts.employee.id,
    employee_name: opts.employee.full_name,
    employee_code: opts.employee.employee_code,
    kra_pin: opts.employee.kra_pin || null,
    employer_name: opts.employerName,
    employer_kra_pin: opts.employerKraPin || null,
    months,
    totals,
  };
}

function csvEscape(val: string | number | null | undefined): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function formatMinorKesDecimal(minor: number): string {
  return (Math.trunc(minor || 0) / 100).toFixed(2);
}

export function buildStatutoryReturnExport(opts: {
  returnType: StatutoryReturnType;
  periodYm: string;
  payslips: readonly StoredPayslipRow[];
}): StatutoryReturnExport {
  const periodSlips = opts.payslips.filter((p) => p.period_ym === opts.periodYm);
  const rows: Array<Record<string, string | number>> = [];
  let totalEmp = 0;
  let totalEmpr = 0;
  let headers: string[] = [];

  if (opts.returnType === 'PAYE') {
    headers = [
      'Employee Code',
      'Employee Name',
      'KRA PIN',
      'Gross Pay (KES)',
      'Taxable Pay (KES)',
      'Personal Relief (KES)',
      'Insurance Relief (KES)',
      'Housing Relief (KES)',
      'PAYE Payable (KES)',
    ];
    for (const p of periodSlips) {
      totalEmp += p.paye_minor;
      rows.push({
        'Employee Code': p.employee_code,
        'Employee Name': p.employee_name,
        'KRA PIN': p.kra_pin || 'NEEDS_VERIFICATION',
        'Gross Pay (KES)': formatMinorKesDecimal(p.gross_pay_minor),
        'Taxable Pay (KES)': formatMinorKesDecimal(p.taxable_pay_minor),
        'Personal Relief (KES)': formatMinorKesDecimal(p.personal_relief_minor),
        'Insurance Relief (KES)': formatMinorKesDecimal(p.insurance_relief_minor),
        'Housing Relief (KES)': formatMinorKesDecimal(p.housing_levy_relief_minor),
        'PAYE Payable (KES)': formatMinorKesDecimal(p.paye_minor),
      });
    }
  } else if (opts.returnType === 'NSSF') {
    headers = [
      'Employee Code',
      'Employee Name',
      'NSSF No',
      'Gross Pay (KES)',
      'Employee NSSF (KES)',
      'Employer NSSF (KES)',
      'Total NSSF (KES)',
    ];
    for (const p of periodSlips) {
      totalEmp += p.nssf_employee_minor;
      totalEmpr += p.nssf_employer_minor;
      rows.push({
        'Employee Code': p.employee_code,
        'Employee Name': p.employee_name,
        'NSSF No': p.nssf_no || 'NEEDS_VERIFICATION',
        'Gross Pay (KES)': formatMinorKesDecimal(p.gross_pay_minor),
        'Employee NSSF (KES)': formatMinorKesDecimal(p.nssf_employee_minor),
        'Employer NSSF (KES)': formatMinorKesDecimal(p.nssf_employer_minor),
        'Total NSSF (KES)': formatMinorKesDecimal(
          p.nssf_employee_minor + p.nssf_employer_minor
        ),
      });
    }
  } else if (opts.returnType === 'SHIF') {
    headers = [
      'Employee Code',
      'Employee Name',
      'SHIF No',
      'Gross Pay (KES)',
      'SHIF Contribution (KES)',
    ];
    for (const p of periodSlips) {
      totalEmp += p.shif_minor;
      rows.push({
        'Employee Code': p.employee_code,
        'Employee Name': p.employee_name,
        'SHIF No': p.shif_no || 'NEEDS_VERIFICATION',
        'Gross Pay (KES)': formatMinorKesDecimal(p.gross_pay_minor),
        'SHIF Contribution (KES)': formatMinorKesDecimal(p.shif_minor),
      });
    }
  } else if (opts.returnType === 'HOUSING_LEVY') {
    headers = [
      'Employee Code',
      'Employee Name',
      'KRA PIN',
      'Gross Pay (KES)',
      'Employee Levy (KES)',
      'Employer Levy (KES)',
      'Total Housing Levy (KES)',
    ];
    for (const p of periodSlips) {
      totalEmp += p.housing_levy_employee_minor;
      totalEmpr += p.housing_levy_employer_minor;
      rows.push({
        'Employee Code': p.employee_code,
        'Employee Name': p.employee_name,
        'KRA PIN': p.kra_pin || 'NEEDS_VERIFICATION',
        'Gross Pay (KES)': formatMinorKesDecimal(p.gross_pay_minor),
        'Employee Levy (KES)': formatMinorKesDecimal(p.housing_levy_employee_minor),
        'Employer Levy (KES)': formatMinorKesDecimal(p.housing_levy_employer_minor),
        'Total Housing Levy (KES)': formatMinorKesDecimal(
          p.housing_levy_employee_minor + p.housing_levy_employer_minor
        ),
      });
    }
  } else {
    headers = [
      'Employee Code',
      'Employee Name',
      'Gross Pay (KES)',
      'Employer NITA Levy (KES)',
    ];
    for (const p of periodSlips) {
      totalEmpr += p.nita_minor;
      rows.push({
        'Employee Code': p.employee_code,
        'Employee Name': p.employee_name,
        'Gross Pay (KES)': formatMinorKesDecimal(p.gross_pay_minor),
        'Employer NITA Levy (KES)': formatMinorKesDecimal(p.nita_minor),
      });
    }
  }

  const csvLines = [
    headers.map(csvEscape).join(','),
    ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(',')),
  ];

  return {
    return_type: opts.returnType,
    period_ym: opts.periodYm,
    employee_count: periodSlips.length,
    total_employee_minor: totalEmp,
    total_employer_minor: totalEmpr,
    total_remittance_minor: totalEmp + totalEmpr,
    filename: `maze_${opts.returnType.toLowerCase()}_return_${opts.periodYm}.csv`,
    csv: csvLines.join('\n'),
    rows,
  };
}

export function comparePayrollToBudget(opts: {
  periodYm: string;
  budgets: readonly PayrollBudgetRow[];
  payslips: readonly Pick<
    StoredPayslipRow,
    'period_ym' | 'department' | 'gross_pay_minor' | 'employer_total_cost_minor'
  >[];
}): PayrollBudgetComparisonReport {
  const periodSlips = opts.payslips.filter((p) => p.period_ym === opts.periodYm);
  const periodBudgets = opts.budgets.filter((b) => b.period_ym === opts.periodYm);

  const actualByDept = new Map<
    string,
    { gross: number; cost: number; headcount: number }
  >();
  for (const ps of periodSlips) {
    const dept = (ps.department || 'Operations').trim() || 'Operations';
    const cur = actualByDept.get(dept) || { gross: 0, cost: 0, headcount: 0 };
    cur.gross += Math.trunc(ps.gross_pay_minor || 0);
    cur.cost += Math.trunc(ps.employer_total_cost_minor || 0);
    cur.headcount += 1;
    actualByDept.set(dept, cur);
  }

  const budgetByDept = new Map<string, PayrollBudgetRow>();
  for (const b of periodBudgets) {
    budgetByDept.set(b.department, b);
  }

  const allDepts = new Set<string>([
    ...Array.from(actualByDept.keys()),
    ...Array.from(budgetByDept.keys()).filter((d) => d !== 'ALL'),
  ]);

  const departments: PayrollBudgetVarianceRow[] = [];
  let sumBudgetGross = 0;
  let sumActualGross = 0;
  let sumBudgetCost = 0;
  let sumActualCost = 0;
  let sumBudgetHeadcount = 0;
  let sumActualHeadcount = 0;

  for (const dept of Array.from(allDepts).sort()) {
    const b = budgetByDept.get(dept);
    const a = actualByDept.get(dept) || { gross: 0, cost: 0, headcount: 0 };
    const bGross = Math.trunc(b?.budget_gross_minor || 0);
    const bCost = Math.trunc(b?.budget_employer_cost_minor || 0);
    const bHc = Math.trunc(b?.budget_headcount || 0);
    const utilPct =
      bCost > 0
        ? Math.round((a.cost / bCost) * 1000) / 10
        : bGross > 0
          ? Math.round((a.gross / bGross) * 1000) / 10
          : 0;

    departments.push({
      period_ym: opts.periodYm,
      department: dept,
      budget_headcount: bHc,
      actual_headcount: a.headcount,
      headcount_variance: a.headcount - bHc,
      budget_gross_minor: bGross,
      actual_gross_minor: a.gross,
      gross_variance_minor: bGross - a.gross,
      budget_employer_cost_minor: bCost,
      actual_employer_cost_minor: a.cost,
      employer_cost_variance_minor: bCost - a.cost,
      utilization_pct: utilPct,
    });

    sumBudgetGross += bGross;
    sumActualGross += a.gross;
    sumBudgetCost += bCost;
    sumActualCost += a.cost;
    sumBudgetHeadcount += bHc;
    sumActualHeadcount += a.headcount;
  }

  // If an explicit ALL-level budget was configured without departmental breakdown, include it in totals
  const allRow = budgetByDept.get('ALL');
  if (allRow && departments.every((d) => d.budget_gross_minor === 0 && d.budget_employer_cost_minor === 0)) {
    sumBudgetGross = Math.trunc(allRow.budget_gross_minor || 0);
    sumBudgetCost = Math.trunc(allRow.budget_employer_cost_minor || 0);
    sumBudgetHeadcount = Math.trunc(allRow.budget_headcount || 0);
    if (departments.length === 0) {
      departments.push({
        period_ym: opts.periodYm,
        department: 'ALL',
        budget_headcount: sumBudgetHeadcount,
        actual_headcount: 0,
        headcount_variance: -sumBudgetHeadcount,
        budget_gross_minor: sumBudgetGross,
        actual_gross_minor: 0,
        gross_variance_minor: sumBudgetGross,
        budget_employer_cost_minor: sumBudgetCost,
        actual_employer_cost_minor: 0,
        employer_cost_variance_minor: sumBudgetCost,
        utilization_pct: 0,
      });
    }
  }

  return {
    period_ym: opts.periodYm,
    totals: {
      budget_gross_minor: sumBudgetGross,
      actual_gross_minor: sumActualGross,
      gross_variance_minor: sumBudgetGross - sumActualGross,
      budget_employer_cost_minor: sumBudgetCost,
      actual_employer_cost_minor: sumActualCost,
      employer_cost_variance_minor: sumBudgetCost - sumActualCost,
      budget_headcount: sumBudgetHeadcount,
      actual_headcount: sumActualHeadcount,
    },
    departments,
  };
}

export { periodYmFromDate };
