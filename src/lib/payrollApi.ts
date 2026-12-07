import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ComputedPayrollRunSummary,
  HrAttendanceLogRow,
  HrContractRow,
  HrEmployeeDeductionRow,
  HrEmployeeRow,
  HrLeaveBalanceRow,
  HrLeaveRequestRow,
  HrLeaveTypeRow,
  HrLoanAdvanceRow,
  HrPayChangeRequestRow,
  P9AnnualTaxCard,
  PayrollBudgetComparisonReport,
  PayrollBudgetRow,
  PayrollDeductionTypeRow,
  PayrollPayeBandRow,
  PayrollStatutoryRuleRow,
  PayrollVerificationStatus,
  StatutoryReturnExport,
  StatutoryReturnType,
  StoredPayrollRunRow,
  StoredPayslipRow,
} from '../shared/payroll/engine.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function payrollRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'pay'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix);
  }

  const res = await fetch(resolveApiUrl(path), {
    method,
    headers,
    credentials: 'include',
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { code?: string; message?: string })
        : null;
    const message =
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Request failed (${res.status})`;
    throw new ApiHttpError(
      res.status,
      message,
      errObj?.code || (typeof parsed.code === 'string' ? parsed.code : undefined)
    );
  }

  return parsed as unknown as T;
}

export interface PayrollOverviewResponse {
  ok: boolean;
  business_id: string;
  period_ym: string;
  leave_year: number;
  employees: HrEmployeeRow[];
  contracts: HrContractRow[];
  pay_change_requests: HrPayChangeRequestRow[];
  leave_types: HrLeaveTypeRow[];
  leave_balances: HrLeaveBalanceRow[];
  leave_requests: HrLeaveRequestRow[];
  attendance_logs: HrAttendanceLogRow[];
  statutory_rules: PayrollStatutoryRuleRow[];
  paye_bands: PayrollPayeBandRow[];
  deduction_types: PayrollDeductionTypeRow[];
  employee_deductions: HrEmployeeDeductionRow[];
  loans: HrLoanAdvanceRow[];
  payroll_runs: StoredPayrollRunRow[];
  payslips: StoredPayslipRow[];
  budgets: PayrollBudgetRow[];
  budget_comparison: PayrollBudgetComparisonReport;
}

export const payrollApi = {
  getOverview(token: string, periodYm: string) {
    return payrollRequest<PayrollOverviewResponse>(
      'GET',
      `/api/v2/payroll/overview?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  upsertEmployee(
    token: string,
    body: {
      id?: string;
      employee_code: string;
      full_name: string;
      department?: string;
      job_title?: string;
      employment_type?: string;
      payment_method?: string;
      mpesa_phone?: string;
      bank_name?: string;
      bank_account_no?: string;
      kra_pin?: string;
      nssf_no?: string;
      shif_no?: string;
      national_id?: string;
      hire_date?: string;
      verification_status?: PayrollVerificationStatus;
      staff_id?: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; employee_id: string }>(
      'POST',
      '/api/v2/payroll/employees',
      token,
      body,
      'emp'
    );
  },

  createContract(
    token: string,
    body: {
      employee_id: string;
      contract_no?: string;
      contract_type?: string;
      start_date: string;
      basic_salary_kes: number;
      housing_allowance_kes?: number;
      transport_allowance_kes?: number;
      other_taxable_allowance_kes?: number;
      non_taxable_allowance_kes?: number;
      working_days_per_month?: number;
      overtime_hourly_rate_kes?: number;
      activate?: boolean;
      note?: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; contract_id: string; status: string }>(
      'POST',
      '/api/v2/payroll/contracts',
      token,
      body,
      'ctr'
    );
  },

  requestPayChange(
    token: string,
    body: {
      employee_id: string;
      contract_id: string;
      effective_date: string;
      change_type?: string;
      new_basic_kes: number;
      new_housing_kes?: number;
      new_transport_kes?: number;
      reason: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; pay_change_request_id: string }>(
      'POST',
      '/api/v2/payroll/pay-changes',
      token,
      body,
      'pcr'
    );
  },

  decidePayChange(
    token: string,
    requestId: string,
    decision: 'APPROVE' | 'REJECT',
    note?: string
  ) {
    return payrollRequest<{ ok: boolean; status: string }>(
      'POST',
      `/api/v2/payroll/pay-changes/${encodeURIComponent(requestId)}/decide`,
      token,
      { decision, note },
      'pcr_dec'
    );
  },

  upsertLeaveType(
    token: string,
    body: {
      code: string;
      name: string;
      annual_entitlement_days: number;
      is_paid: boolean;
      verification_status: PayrollVerificationStatus;
      note?: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; leave_type_id: string }>(
      'POST',
      '/api/v2/payroll/leave/types',
      token,
      body,
      'lt'
    );
  },

  setLeaveBalance(
    token: string,
    body: {
      employee_id: string;
      leave_type_id: string;
      leave_year: number;
      entitled_days: number;
    }
  ) {
    return payrollRequest<{ ok: boolean; leave_balance_id: string }>(
      'POST',
      '/api/v2/payroll/leave/balances',
      token,
      body,
      'lb'
    );
  },

  submitLeaveRequest(
    token: string,
    body: {
      employee_id: string;
      leave_type_id: string;
      start_date: string;
      end_date: string;
      days: number;
      reason?: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; leave_request_id: string }>(
      'POST',
      '/api/v2/payroll/leave/requests',
      token,
      body,
      'lr'
    );
  },

  decideLeaveRequest(
    token: string,
    requestId: string,
    decision: 'APPROVE' | 'REJECT'
  ) {
    return payrollRequest<{ ok: boolean; status: string }>(
      'POST',
      `/api/v2/payroll/leave/requests/${encodeURIComponent(requestId)}/decide`,
      token,
      { decision },
      'lr_dec'
    );
  },

  logAttendance(
    token: string,
    body: {
      employee_id: string;
      work_date: string;
      worked_minutes: number;
      overtime_minutes: number;
      status: string;
      note?: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; attendance_id: string }>(
      'POST',
      '/api/v2/payroll/attendance',
      token,
      body,
      'att'
    );
  },

  syncPosShiftAttendance(token: string, periodYm: string) {
    return payrollRequest<{
      ok: boolean;
      shifts_scanned: number;
      synced_count: number;
      unmatched_count: number;
    }>(
      'POST',
      '/api/v2/payroll/attendance/sync-shifts',
      token,
      { period_ym: periodYm },
      'att_sync'
    );
  },

  upsertStatutoryRule(
    token: string,
    body: {
      id?: string;
      rule_code: string;
      rule_name: string;
      rule_family: string;
      rule_version?: string;
      rate_bps: number;
      fixed_kes: number;
      lower_limit_kes: number;
      upper_limit_kes: number | '' | null;
      relief_pct_bps: number;
      relief_cap_kes: number;
      employer_rate_bps: number;
      employer_fixed_kes: number;
      is_tax_deductible: boolean;
      effective_from: string;
      effective_to?: string | null;
      verification_status: PayrollVerificationStatus;
      note?: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; rule_id: string; rule_version: string }>(
      'POST',
      '/api/v2/payroll/statutory/rules',
      token,
      body,
      'psr'
    );
  },

  upsertPayeBands(
    token: string,
    body: {
      rule_version?: string;
      effective_from: string;
      effective_to?: string | null;
      verification_status: PayrollVerificationStatus;
      note?: string;
      bands: Array<{
        band_order: number;
        lower_kes: number;
        upper_kes: number | null;
        rate_bps: number;
      }>;
    }
  ) {
    return payrollRequest<{ ok: boolean; rule_version: string; bands_count: number }>(
      'POST',
      '/api/v2/payroll/statutory/paye-bands',
      token,
      body,
      'payeb'
    );
  },

  upsertDeductionType(
    token: string,
    body: {
      code: string;
      name: string;
      category: string;
      calc_mode: string;
      default_amount_kes: number;
      default_rate_bps: number;
      is_tax_deductible: boolean;
    }
  ) {
    return payrollRequest<{ ok: boolean; deduction_type_id: string }>(
      'POST',
      '/api/v2/payroll/deduction-types',
      token,
      body,
      'pdt'
    );
  },

  assignEmployeeDeduction(
    token: string,
    body: {
      employee_id: string;
      deduction_type_id: string;
      amount_kes: number;
      rate_bps?: number;
      effective_from: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; employee_deduction_id: string }>(
      'POST',
      '/api/v2/payroll/employee-deductions',
      token,
      body,
      'hed'
    );
  },

  createLoanAdvance(
    token: string,
    body: {
      employee_id: string;
      loan_type: 'SALARY_ADVANCE' | 'STAFF_LOAN';
      principal_kes: number;
      interest_rate_bps?: number;
      monthly_installment_kes: number;
      disbursement_date: string;
      start_recovery_period_ym: string;
      disbursement_account_code: string;
      disburse_now: boolean;
      note?: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; loan_id: string; disbursement_journal_id: string | null }>(
      'POST',
      '/api/v2/payroll/loans',
      token,
      body,
      'hln'
    );
  },

  disburseLoan(token: string, loanId: string) {
    return payrollRequest<{ ok: boolean; disbursement_journal_id: string }>(
      'POST',
      `/api/v2/payroll/loans/${encodeURIComponent(loanId)}/disburse`,
      token,
      {},
      'hln_disb'
    );
  },

  previewPayrollRun(token: string, periodYm: string, payDate: string) {
    return payrollRequest<{ ok: boolean; preview: ComputedPayrollRunSummary }>(
      'POST',
      '/api/v2/payroll/runs/preview',
      token,
      { period_ym: periodYm, pay_date: payDate },
      'pr_prev'
    );
  },

  createPayrollRun(token: string, periodYm: string, payDate: string) {
    return payrollRequest<{ ok: boolean; payroll_run_id: string; run_no: string }>(
      'POST',
      '/api/v2/payroll/runs',
      token,
      { period_ym: periodYm, pay_date: payDate },
      'pr_new'
    );
  },

  approvePayrollRun(token: string, runId: string) {
    return payrollRequest<{ ok: boolean; status: string }>(
      'POST',
      `/api/v2/payroll/runs/${encodeURIComponent(runId)}/approve`,
      token,
      {},
      'pr_app'
    );
  },

  postPayrollRun(token: string, runId: string) {
    return payrollRequest<{ ok: boolean; accrual_journal_id: string; status: string }>(
      'POST',
      `/api/v2/payroll/runs/${encodeURIComponent(runId)}/post`,
      token,
      {},
      'pr_post'
    );
  },

  payPayrollRun(token: string, runId: string, settlementAccountCode: string) {
    return payrollRequest<{ ok: boolean; payment_journal_id: string; status: string }>(
      'POST',
      `/api/v2/payroll/runs/${encodeURIComponent(runId)}/pay`,
      token,
      { settlement_account_code: settlementAccountCode },
      'pr_pay'
    );
  },

  remitStatutory(
    token: string,
    runId: string,
    returnType: StatutoryReturnType,
    settlementAccountCode: string
  ) {
    return payrollRequest<{ ok: boolean; journal_id: string; amount_minor: number }>(
      'POST',
      `/api/v2/payroll/runs/${encodeURIComponent(runId)}/remit-statutory`,
      token,
      { return_type: returnType, settlement_account_code: settlementAccountCode },
      'pr_remit'
    );
  },

  getP9Card(token: string, employeeId: string, year: number) {
    return payrollRequest<{ ok: boolean; p9: P9AnnualTaxCard }>(
      'GET',
      `/api/v2/payroll/p9?employee_id=${encodeURIComponent(employeeId)}&year=${year}`,
      token
    );
  },

  exportStatutoryReturn(token: string, periodYm: string, returnType: StatutoryReturnType) {
    return payrollRequest<{ ok: boolean; export: StatutoryReturnExport }>(
      'GET',
      `/api/v2/payroll/returns/export?period_ym=${encodeURIComponent(periodYm)}&return_type=${encodeURIComponent(returnType)}`,
      token
    );
  },

  upsertBudget(
    token: string,
    body: {
      period_ym: string;
      department: string;
      budget_gross_kes: number;
      budget_employer_cost_kes: number;
      budget_headcount: number;
      note?: string;
    }
  ) {
    return payrollRequest<{ ok: boolean; budget_id: string }>(
      'POST',
      '/api/v2/payroll/budgets',
      token,
      body,
      'pbd'
    );
  },
};
