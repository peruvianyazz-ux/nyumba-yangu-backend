import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLoanDisbursementJournalInput,
  buildP9AnnualTaxCard,
  buildPayrollAccrualJournalInput,
  buildPayrollPaymentJournalInput,
  buildStatutoryRemittanceJournalInput,
  calculateEmployeePayslip,
  comparePayrollToBudget,
  computePayrollRun,
  computeProgressivePaye,
  resolveEffectivePayeBands,
  resolveEffectiveRule,
  seedPayrollCoaAccounts,
  type HrAttendanceLogRow,
  type HrContractRow,
  type HrEmployeeDeductionRow,
  type HrEmployeeRow,
  type HrLoanAdvanceRow,
  type PayrollDeductionTypeRow,
  type PayrollPayeBandRow,
  type PayrollStatutoryRuleRow,
  type StoredPayslipRow,
} from './engine.ts';
import { seedExtendedAccountingCoa, type CoaAccountPostable } from '../accounting/posting.ts';
import { postJournal } from '../../../worker/modules/accounting/posting.ts';

const BIZ_ID = 'biz_payroll_test';

function buildTestRules(): {
  rules: PayrollStatutoryRuleRow[];
  bands: PayrollPayeBandRow[];
  deductionTypes: PayrollDeductionTypeRow[];
} {
  const rules: PayrollStatutoryRuleRow[] = [
    {
      id: 'r_t1_v1',
      business_id: BIZ_ID,
      rule_code: 'NSSF_TIER_1',
      rule_name: 'NSSF Tier 1 (Test)',
      rule_family: 'NSSF',
      rule_version: 'nssf-2026-t1',
      rate_bps: 600,
      fixed_minor: 0,
      lower_limit_minor: 0,
      upper_limit_minor: 800_000, // 8,000 KES
      relief_pct_bps: 0,
      relief_cap_minor: 0,
      employer_rate_bps: 600,
      employer_fixed_minor: 0,
      is_tax_deductible: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'r_t2_v1',
      business_id: BIZ_ID,
      rule_code: 'NSSF_TIER_2',
      rule_name: 'NSSF Tier 2 (Test)',
      rule_family: 'NSSF',
      rule_version: 'nssf-2026-t2',
      rate_bps: 600,
      fixed_minor: 0,
      lower_limit_minor: 800_000,
      upper_limit_minor: 7_200_000, // 72,000 KES
      relief_pct_bps: 0,
      relief_cap_minor: 0,
      employer_rate_bps: 600,
      employer_fixed_minor: 0,
      is_tax_deductible: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'r_shif_v1',
      business_id: BIZ_ID,
      rule_code: 'SHIF',
      rule_name: 'SHIF 2.75% min 300 (Test)',
      rule_family: 'SHIF',
      rule_version: 'shif-2026-v1',
      rate_bps: 275,
      fixed_minor: 30_000, // 300 KES floor
      lower_limit_minor: 0,
      upper_limit_minor: null,
      relief_pct_bps: 0,
      relief_cap_minor: 0,
      employer_rate_bps: 0,
      employer_fixed_minor: 0,
      is_tax_deductible: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'r_ahl_v1',
      business_id: BIZ_ID,
      rule_code: 'HOUSING_LEVY',
      rule_name: 'AHL 1.5% + 1.5% (Test)',
      rule_family: 'HOUSING_LEVY',
      rule_version: 'ahl-2026-v1',
      rate_bps: 150,
      fixed_minor: 0,
      lower_limit_minor: 0,
      upper_limit_minor: null,
      relief_pct_bps: 0,
      relief_cap_minor: 0,
      employer_rate_bps: 150,
      employer_fixed_minor: 0,
      is_tax_deductible: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'r_nita_v1',
      business_id: BIZ_ID,
      rule_code: 'NITA_LEVY',
      rule_name: 'NITA KES 50 (Test)',
      rule_family: 'NITA',
      rule_version: 'nita-2026-v1',
      rate_bps: 0,
      fixed_minor: 0,
      lower_limit_minor: 0,
      upper_limit_minor: null,
      relief_pct_bps: 0,
      relief_cap_minor: 0,
      employer_rate_bps: 0,
      employer_fixed_minor: 5_000, // 50 KES
      is_tax_deductible: 0,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'r_pers_v1',
      business_id: BIZ_ID,
      rule_code: 'PAYE_PERSONAL_RELIEF',
      rule_name: 'Personal Relief KES 2,400 (Test)',
      rule_family: 'PAYE_RELIEF',
      rule_version: 'pers-2026-v1',
      rate_bps: 0,
      fixed_minor: 240_000,
      lower_limit_minor: 0,
      upper_limit_minor: null,
      relief_pct_bps: 0,
      relief_cap_minor: 0,
      employer_rate_bps: 0,
      employer_fixed_minor: 0,
      is_tax_deductible: 0,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'r_ins_v1',
      business_id: BIZ_ID,
      rule_code: 'PAYE_INSURANCE_RELIEF',
      rule_name: 'Insurance Relief 15% cap 5,000 (Test)',
      rule_family: 'PAYE_RELIEF',
      rule_version: 'ins-2026-v1',
      rate_bps: 0,
      fixed_minor: 0,
      lower_limit_minor: 0,
      upper_limit_minor: null,
      relief_pct_bps: 1500,
      relief_cap_minor: 500_000,
      employer_rate_bps: 0,
      employer_fixed_minor: 0,
      is_tax_deductible: 0,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'r_ahlr_v1',
      business_id: BIZ_ID,
      rule_code: 'PAYE_HOUSING_LEVY_RELIEF',
      rule_name: 'Housing Levy Relief 0 (Test)',
      rule_family: 'PAYE_RELIEF',
      rule_version: 'ahlr-2026-v1',
      rate_bps: 0,
      fixed_minor: 0,
      lower_limit_minor: 0,
      upper_limit_minor: null,
      relief_pct_bps: 0,
      relief_cap_minor: 0,
      employer_rate_bps: 0,
      employer_fixed_minor: 0,
      is_tax_deductible: 0,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    // Future dated rule to test effective-date selection
    {
      id: 'r_ahl_v2',
      business_id: BIZ_ID,
      rule_code: 'HOUSING_LEVY',
      rule_name: 'AHL Future 2.0%',
      rule_family: 'HOUSING_LEVY',
      rule_version: 'ahl-2027-v2',
      rate_bps: 200,
      fixed_minor: 0,
      lower_limit_minor: 0,
      upper_limit_minor: null,
      relief_pct_bps: 0,
      relief_cap_minor: 0,
      employer_rate_bps: 200,
      employer_fixed_minor: 0,
      is_tax_deductible: 1,
      effective_from: '2027-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
  ];

  const bands: PayrollPayeBandRow[] = [
    {
      id: 'b1',
      business_id: BIZ_ID,
      rule_version: 'paye-2026-v1',
      band_order: 1,
      lower_minor: 0,
      upper_minor: 2_400_000, // 24,000 KES
      rate_bps: 1000, // 10%
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'b2',
      business_id: BIZ_ID,
      rule_version: 'paye-2026-v1',
      band_order: 2,
      lower_minor: 2_400_000,
      upper_minor: 3_233_300, // 32,333 KES
      rate_bps: 2500, // 25%
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
    {
      id: 'b3',
      business_id: BIZ_ID,
      rule_version: 'paye-2026-v1',
      band_order: 3,
      lower_minor: 3_233_300,
      upper_minor: 50_000_000, // 500,000 KES
      rate_bps: 3000, // 30%
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
    },
  ];

  const deductionTypes: PayrollDeductionTypeRow[] = [
    {
      id: 'dt_sacco',
      business_id: BIZ_ID,
      code: 'SACCO',
      name: 'Staff SACCO Savings',
      category: 'SACCO',
      calc_mode: 'FIXED_MINOR',
      default_amount_minor: 200_000,
      default_rate_bps: 0,
      is_tax_deductible: 0,
      liability_account_code: '2248',
      active: 1,
    },
    {
      id: 'dt_ins',
      business_id: BIZ_ID,
      code: 'LIFE_INSURANCE',
      name: 'Life Insurance Premium',
      category: 'WELFARE',
      calc_mode: 'FIXED_MINOR',
      default_amount_minor: 100_000,
      default_rate_bps: 0,
      is_tax_deductible: 0,
      liability_account_code: '2248',
      active: 1,
    },
  ];

  return { rules, bands, deductionTypes };
}

function buildEmployeeFixture(overrides?: Partial<HrEmployeeRow>): HrEmployeeRow {
  return {
    id: 'emp_1',
    business_id: BIZ_ID,
    branch_id: 'main',
    staff_id: 'stf_1',
    user_uid: null,
    employee_code: 'EMP-001',
    full_name: 'Wanjiku Kamau',
    national_id: null,
    kra_pin: null,
    nssf_no: null,
    shif_no: null,
    phone: '0712000001',
    email: null,
    department: 'Sales',
    job_title: 'Supervisor',
    employment_type: 'PERMANENT',
    payment_method: 'MPESA',
    hire_date: '2026-01-01',
    status: 'ACTIVE',
    verification_status: 'NEEDS_VERIFICATION',
    created_by: 'owner_1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function buildContractFixture(overrides?: Partial<HrContractRow>): HrContractRow {
  return {
    id: 'ctr_1',
    business_id: BIZ_ID,
    branch_id: 'main',
    employee_id: 'emp_1',
    contract_no: 'CTR-001',
    contract_type: 'PERMANENT',
    start_date: '2026-01-01',
    end_date: null,
    pay_frequency: 'MONTHLY',
    basic_salary_minor: 8_000_000, // 80,000 KES
    housing_allowance_minor: 1_500_000, // 15,000 KES
    transport_allowance_minor: 500_000, // 5,000 KES
    other_taxable_allowance_minor: 0,
    non_taxable_allowance_minor: 0,
    working_days_per_month: 26,
    overtime_hourly_rate_minor: 50_000, // 500 KES/hr
    status: 'ACTIVE',
    requested_by_uid: 'manager_1',
    approved_by_uid: 'owner_1',
    approved_at: '2026-01-01T00:00:00Z',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function createInMemoryPayrollPostingDb(coa: CoaAccountPostable[]) {
  const journalEntries = new Map<string, Record<string, unknown>>();
  const journalLines: Array<Record<string, unknown>> = [];
  const accountBalances = new Map<string, Record<string, unknown>>();
  const idempotencyKeys = new Set<string>();

  function runSql(sql: string, args: unknown[]) {
    const clean = sql.replace(/\s+/g, ' ').trim();
    if (clean.includes('FROM coa_accounts WHERE business_id = ?')) {
      return { first: null, results: coa };
    }
    if (clean.includes('FROM accounting_periods')) {
      return { first: null, results: [] };
    }
    if (clean.includes('FROM journal_entries WHERE business_id = ? AND idempotency_key = ?')) {
      for (const row of journalEntries.values()) {
        if (row.business_id === args[0] && row.idempotency_key === args[1]) {
          return { first: { id: row.id }, results: [] };
        }
      }
      return { first: null, results: [] };
    }
    if (clean.startsWith('INSERT INTO journal_entries')) {
      const [id, business_id, , , , , source_type, source_id, , , , , , total_debit_minor, total_credit_minor, idempotency_key] = args;
      const key = `${String(business_id)}::${String(idempotency_key)}`;
      if (idempotencyKeys.has(key)) throw new Error('UNIQUE constraint failed');
      idempotencyKeys.add(key);
      journalEntries.set(String(id), {
        id,
        business_id,
        source_type,
        source_id,
        total_debit_minor,
        total_credit_minor,
        idempotency_key,
      });
      return { meta: { changes: 1 } };
    }
    if (clean.startsWith('INSERT INTO journal_lines')) {
      const [id, journal_id, business_id, period_ym, branch_id, account_code, debit_kes, credit_kes, debit_minor, credit_minor] = args;
      journalLines.push({
        id,
        journal_id,
        business_id,
        period_ym,
        branch_id,
        account_code,
        debit_kes,
        credit_kes,
        debit_minor,
        credit_minor,
      });
      return { meta: { changes: 1 } };
    }
    if (clean.startsWith('INSERT INTO account_balances')) {
      const [business_id, account_code, period_ym, , , , debit_total_minor, credit_total_minor, net_balance_minor] = args;
      const key = `${String(business_id)}::${String(account_code)}::${String(period_ym)}`;
      const cur = accountBalances.get(key) || {
        debit_total_minor: 0,
        credit_total_minor: 0,
        net_balance_minor: 0,
      };
      cur.debit_total_minor = Number(cur.debit_total_minor) + Number(debit_total_minor);
      cur.credit_total_minor = Number(cur.credit_total_minor) + Number(credit_total_minor);
      cur.net_balance_minor = Number(cur.net_balance_minor) + Number(net_balance_minor);
      accountBalances.set(key, cur);
      return { meta: { changes: 1 } };
    }
    return { meta: { changes: 0 }, first: null, results: [] };
  }

  return {
    journalEntries,
    journalLines,
    accountBalances,
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            _sql: sql,
            _args: args,
            first: async <T>() => runSql(sql, args).first as T | null,
            all: async <T>() => ({ results: (runSql(sql, args).results || []) as T[] }),
            run: async () => runSql(sql, args),
          };
        },
      };
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
  };
}

test('resolves effective-dated statutory rules and computes progressive PAYE, NSSF, SHIF, Housing Levy, and NITA in minor units', () => {
  const { rules, bands, deductionTypes } = buildTestRules();

  // Effective-date lookup checks
  const ahl2026 = resolveEffectiveRule(rules, 'HOUSING_LEVY', '2026-04-28');
  assert.equal(ahl2026?.rate_bps, 150);
  const ahl2027 = resolveEffectiveRule(rules, 'HOUSING_LEVY', '2027-02-01');
  assert.equal(ahl2027?.rate_bps, 200);

  const activeBands = resolveEffectivePayeBands(bands, '2026-04-28');
  assert.equal(activeBands.length, 3);
  // Progressive PAYE check on KES 50,000 (5,000,000 minor):
  // Band 1: 2,400,000 * 10% = 240,000
  // Band 2: (3,233,300 - 2,400,000) = 833,300 * 25% = 208,325
  // Band 3: (5,000,000 - 3,233,300) = 1,766,700 * 30% = 530,010
  // Total = 978,335 minor
  assert.equal(computeProgressivePaye(5_000_000, activeBands), 978_335);

  const emp = buildEmployeeFixture();
  const ctr = buildContractFixture(); // Gross = 80k + 15k + 5k = 100k (10,000,000 minor)
  const empDeductions: HrEmployeeDeductionRow[] = [
    {
      id: 'ed_1',
      business_id: BIZ_ID,
      employee_id: emp.id,
      deduction_type_id: 'dt_sacco',
      amount_minor: 200_000, // 2,000 KES
      rate_bps: 0,
      effective_from: '2026-01-01',
      active: 1,
    },
    {
      id: 'ed_2',
      business_id: BIZ_ID,
      employee_id: emp.id,
      deduction_type_id: 'dt_ins',
      amount_minor: 100_000, // 1,000 KES -> 15% insurance relief = 15,000 minor (KES 150)
      rate_bps: 0,
      effective_from: '2026-01-01',
      active: 1,
    },
  ];
  const loans: HrLoanAdvanceRow[] = [
    {
      id: 'ln_1',
      business_id: BIZ_ID,
      branch_id: 'main',
      employee_id: emp.id,
      loan_type: 'STAFF_LOAN',
      principal_minor: 1_000_000,
      interest_rate_bps: 0,
      total_repayable_minor: 1_000_000,
      monthly_installment_minor: 350_000,
      balance_minor: 500_000,
      disbursement_date: '2026-03-01',
      start_recovery_period_ym: '2026-04',
      disbursement_account_code: '1020',
      receivable_account_code: '1140',
      status: 'ACTIVE',
      requested_by_uid: 'owner_1',
    },
  ];

  const slip = calculateEmployeePayslip({
    employee: emp,
    contract: ctr,
    periodYm: '2026-04',
    payDate: '2026-04-30',
    rules,
    payeBands: bands,
    deductionTypes,
    employeeDeductions: empDeductions,
    activeLoans: loans,
  });

  // Gross = 10,000,000 minor
  assert.equal(slip.gross_pay_minor, 10_000_000);
  // NSSF T1 = 6% of 800,000 = 48,000; T2 = 6% of (7,200,000 - 800,000) = 384,000 => 432,000 minor
  assert.equal(slip.nssf_employee_minor, 432_000);
  assert.equal(slip.nssf_employer_minor, 432_000);
  // SHIF = 2.75% of 10,000,000 = 275,000 minor
  assert.equal(slip.shif_minor, 275_000);
  // Housing Levy = 1.5% of 10,000,000 = 150,000 minor (emp & empr)
  assert.equal(slip.housing_levy_employee_minor, 150_000);
  assert.equal(slip.housing_levy_employer_minor, 150_000);
  // NITA = 5,000 minor
  assert.equal(slip.nita_minor, 5_000);
  // Taxable = 10,000,000 - (432,000 + 275,000 + 150,000) = 9,143,000 minor
  assert.equal(slip.taxable_pay_minor, 9_143_000);
  // Gross Tax on 9,143,000 = 240,000 + 208,325 + 30%*(9,143,000 - 3,233,300 = 5,909,700 -> 1,772,910) = 2,221,235
  assert.equal(slip.gross_tax_minor, 2_221_235);
  assert.equal(slip.personal_relief_minor, 240_000);
  assert.equal(slip.insurance_relief_minor, 15_000);
  assert.equal(slip.paye_minor, 2_221_235 - 240_000 - 15_000);
  assert.equal(slip.other_deductions_minor, 300_000);
  assert.equal(slip.loan_recovery_minor, 350_000);

  // Conservation of minor units: gross === total_deductions + net_pay
  assert.equal(slip.gross_pay_minor, slip.total_deductions_minor + slip.net_pay_minor);
  assert.equal(
    slip.employer_total_cost_minor,
    slip.gross_pay_minor +
      slip.nssf_employer_minor +
      slip.housing_levy_employer_minor +
      slip.nita_minor
  );
});

test('handles unpaid leave proration, overtime, SHIF floor, and loan recovery balance capping', () => {
  const { rules, bands, deductionTypes } = buildTestRules();
  const emp = buildEmployeeFixture({ id: 'emp_low', employee_code: 'EMP-002', full_name: 'Juma Otieno' });
  const ctr = buildContractFixture({
    id: 'ctr_low',
    employee_id: 'emp_low',
    basic_salary_minor: 520_000, // 5,200 KES (200 KES/day for 26 days)
    housing_allowance_minor: 0,
    transport_allowance_minor: 0,
    working_days_per_month: 26,
    overtime_hourly_rate_minor: 30_000, // 300 KES/hr
  });
  const logs: HrAttendanceLogRow[] = [
    {
      id: 'att_1',
      business_id: BIZ_ID,
      branch_id: 'main',
      employee_id: 'emp_low',
      work_date: '2026-04-10',
      period_ym: '2026-04',
      source: 'POS_SHIFT',
      pos_shift_id: 'sh_1',
      worked_minutes: 540,
      overtime_minutes: 60, // +30,000 minor overtime
      status: 'PRESENT',
      idempotency_key: 'att_sh_1',
    },
  ];
  const smallLoan: HrLoanAdvanceRow[] = [
    {
      id: 'ln_small',
      business_id: BIZ_ID,
      branch_id: 'main',
      employee_id: 'emp_low',
      loan_type: 'SALARY_ADVANCE',
      principal_minor: 50_000,
      interest_rate_bps: 0,
      total_repayable_minor: 50_000,
      monthly_installment_minor: 100_000, // Installment exceeds remaining balance
      balance_minor: 25_000,
      disbursement_date: '2026-04-01',
      start_recovery_period_ym: '2026-04',
      disbursement_account_code: '1010',
      receivable_account_code: '1140',
      status: 'ACTIVE',
      requested_by_uid: 'owner_1',
    },
  ];

  const slip = calculateEmployeePayslip({
    employee: emp,
    contract: ctr,
    periodYm: '2026-04',
    payDate: '2026-04-30',
    rules,
    payeBands: bands,
    deductionTypes,
    employeeDeductions: [],
    activeLoans: smallLoan,
    attendanceLogs: logs,
    approvedUnpaidLeaveDaysMilli: 2_000, // 2 unpaid days -> 24/26 * 520,000 = 480,000 minor
  });

  assert.equal(slip.basic_pay_minor, 480_000);
  assert.equal(slip.overtime_pay_minor, 30_000);
  assert.equal(slip.gross_pay_minor, 510_000);
  // 2.75% of 510,000 = 14,025 < floor 30,000 -> SHIF floor applies
  assert.equal(slip.shif_minor, 30_000);
  // Personal relief exceeds gross PAYE -> PAYE clamped at 0
  assert.equal(slip.paye_minor, 0);
  // Loan recovery capped to remaining balance 25,000
  assert.equal(slip.loan_recovery_minor, 25_000);
  assert.equal(slip.loan_recovery_lines[0].remaining_balance_after_minor, 0);
});

test('posts balanced PAYROLL accrual, net pay settlement, statutory remittance, and loan disbursement journals via postJournal', async () => {
  const { rules, bands, deductionTypes } = buildTestRules();
  const emp = buildEmployeeFixture();
  const ctr = buildContractFixture();
  const loans: HrLoanAdvanceRow[] = [
    {
      id: 'ln_post_1',
      business_id: BIZ_ID,
      branch_id: 'main',
      employee_id: emp.id,
      loan_type: 'SALARY_ADVANCE',
      principal_minor: 500_000,
      interest_rate_bps: 0,
      total_repayable_minor: 500_000,
      monthly_installment_minor: 200_000,
      balance_minor: 500_000,
      disbursement_date: '2026-04-05',
      start_recovery_period_ym: '2026-04',
      disbursement_account_code: '1020',
      receivable_account_code: '1140',
      status: 'ACTIVE',
      requested_by_uid: 'owner_1',
    },
  ];

  const runSummary = computePayrollRun({
    periodYm: '2026-04',
    payDate: '2026-04-30',
    employees: [emp],
    contracts: [ctr],
    rules,
    payeBands: bands,
    deductionTypes,
    employeeDeductions: [],
    activeLoans: loans,
  });

  const coa: CoaAccountPostable[] = [
    ...seedExtendedAccountingCoa(BIZ_ID, 'Retail'),
    ...seedPayrollCoaAccounts(BIZ_ID),
  ];
  const db = createInMemoryPayrollPostingDb(coa);

  // 1. Loan disbursement journal
  const loanJrnInput = buildLoanDisbursementJournalInput({
    journalId: 'jrn_loan_1',
    businessId: BIZ_ID,
    loanId: 'ln_post_1',
    employeeName: emp.full_name,
    entryDate: '2026-04-05',
    principalMinor: 500_000,
    disbursementAccountCode: '1020',
    createdBy: 'owner_1',
  });
  const postedLoan = await postJournal(
    db as unknown as Parameters<typeof postJournal>[0],
    loanJrnInput,
    'idem_loan_disb_1'
  );
  assert.equal(postedLoan.total_debit_minor, 500_000);
  assert.equal(postedLoan.total_credit_minor, 500_000);

  // 2. Payroll accrual journal (must balance exactly to the minor unit)
  const accrualInput = buildPayrollAccrualJournalInput({
    journalId: 'jrn_pay_accrual_1',
    businessId: BIZ_ID,
    payrollRunId: 'pr_202604',
    runNo: 'PR-202604-01',
    periodYm: '2026-04',
    entryDate: '2026-04-30',
    totalGrossMinor: runSummary.total_gross_minor,
    totalPayeMinor: runSummary.total_paye_minor,
    totalNssfEmployeeMinor: runSummary.total_nssf_employee_minor,
    totalNssfEmployerMinor: runSummary.total_nssf_employer_minor,
    totalShifMinor: runSummary.total_shif_minor,
    totalHousingLevyEmployeeMinor: runSummary.total_housing_levy_employee_minor,
    totalHousingLevyEmployerMinor: runSummary.total_housing_levy_employer_minor,
    totalNitaMinor: runSummary.total_nita_minor,
    totalOtherDeductionsMinor: runSummary.total_other_deductions_minor,
    totalLoanRecoveryMinor: runSummary.total_loan_recovery_minor,
    totalNetPayMinor: runSummary.total_net_pay_minor,
    createdBy: 'owner_1',
  });
  const postedAccrual = await postJournal(
    db as unknown as Parameters<typeof postJournal>[0],
    accrualInput,
    'idem_pr_accrual_1'
  );
  assert.equal(postedAccrual.total_debit_minor, runSummary.total_employer_cost_minor);
  assert.equal(postedAccrual.total_credit_minor, runSummary.total_employer_cost_minor);

  // 3. Net pay settlement journal
  const paymentInput = buildPayrollPaymentJournalInput({
    journalId: 'jrn_pay_settle_1',
    businessId: BIZ_ID,
    payrollRunId: 'pr_202604',
    runNo: 'PR-202604-01',
    periodYm: '2026-04',
    entryDate: '2026-04-30',
    netPayMinor: runSummary.total_net_pay_minor,
    settlementAccountCode: '1030',
    createdBy: 'owner_1',
  });
  const postedPayment = await postJournal(
    db as unknown as Parameters<typeof postJournal>[0],
    paymentInput,
    'idem_pr_pay_1'
  );
  assert.equal(postedPayment.total_debit_minor, runSummary.total_net_pay_minor);
  assert.equal(postedPayment.total_credit_minor, runSummary.total_net_pay_minor);

  // 4. Statutory remittance journal (PAYE)
  const remitInput = buildStatutoryRemittanceJournalInput({
    journalId: 'jrn_paye_remit_1',
    businessId: BIZ_ID,
    payrollRunId: 'pr_202604',
    periodYm: '2026-04',
    entryDate: '2026-05-09',
    returnType: 'PAYE',
    amountMinor: runSummary.total_paye_minor,
    settlementAccountCode: '1030',
    createdBy: 'owner_1',
  });
  const postedRemit = await postJournal(
    db as unknown as Parameters<typeof postJournal>[0],
    remitInput,
    'idem_pr_remit_paye_1'
  );
  assert.equal(postedRemit.total_debit_minor, runSummary.total_paye_minor);
  assert.equal(postedRemit.total_credit_minor, runSummary.total_paye_minor);

  // 5. P9 annual tax card & budget comparison math
  const storedSlip: StoredPayslipRow = {
    id: 'ps_1',
    business_id: BIZ_ID,
    branch_id: 'main',
    payroll_run_id: 'pr_202604',
    employee_id: emp.id,
    contract_id: ctr.id,
    period_ym: '2026-04',
    pay_date: '2026-04-30',
    employee_name: emp.full_name,
    employee_code: emp.employee_code,
    department: emp.department,
    kra_pin: emp.kra_pin,
    nssf_no: emp.nssf_no,
    shif_no: emp.shif_no,
    days_worked_milli: runSummary.payslips[0].days_worked_milli,
    unpaid_leave_days_milli: 0,
    overtime_minutes: 0,
    basic_pay_minor: runSummary.payslips[0].basic_pay_minor,
    housing_allowance_minor: runSummary.payslips[0].housing_allowance_minor,
    transport_allowance_minor: runSummary.payslips[0].transport_allowance_minor,
    other_allowances_minor: runSummary.payslips[0].other_allowances_minor,
    overtime_pay_minor: 0,
    gross_pay_minor: runSummary.payslips[0].gross_pay_minor,
    nssf_employee_minor: runSummary.payslips[0].nssf_employee_minor,
    nssf_employer_minor: runSummary.payslips[0].nssf_employer_minor,
    shif_minor: runSummary.payslips[0].shif_minor,
    housing_levy_employee_minor: runSummary.payslips[0].housing_levy_employee_minor,
    housing_levy_employer_minor: runSummary.payslips[0].housing_levy_employer_minor,
    nita_minor: runSummary.payslips[0].nita_minor,
    taxable_pay_minor: runSummary.payslips[0].taxable_pay_minor,
    gross_tax_minor: runSummary.payslips[0].gross_tax_minor,
    personal_relief_minor: runSummary.payslips[0].personal_relief_minor,
    insurance_relief_minor: runSummary.payslips[0].insurance_relief_minor,
    housing_levy_relief_minor: runSummary.payslips[0].housing_levy_relief_minor,
    paye_minor: runSummary.payslips[0].paye_minor,
    other_deductions_minor: runSummary.payslips[0].other_deductions_minor,
    loan_recovery_minor: runSummary.payslips[0].loan_recovery_minor,
    total_deductions_minor: runSummary.payslips[0].total_deductions_minor,
    net_pay_minor: runSummary.payslips[0].net_pay_minor,
    employer_total_cost_minor: runSummary.payslips[0].employer_total_cost_minor,
    rule_versions_json: '{}',
    lines_json: '{}',
    created_at: '2026-04-30T00:00:00Z',
  };

  const p9 = buildP9AnnualTaxCard({
    year: 2026,
    employee: emp,
    employerName: 'Maze Test Shop',
    payslips: [storedSlip],
  });
  assert.equal(p9.months.length, 12);
  assert.equal(p9.totals.paye_tax_minor, runSummary.total_paye_minor);
  assert.equal(p9.totals.chargeable_pay_minor, runSummary.total_taxable_minor);

  const budgetCmp = comparePayrollToBudget({
    periodYm: '2026-04',
    budgets: [
      {
        id: 'bdg_1',
        business_id: BIZ_ID,
        branch_id: 'main',
        period_ym: '2026-04',
        department: 'Sales',
        budget_gross_minor: 12_000_000,
        budget_employer_cost_minor: 13_000_000,
        budget_headcount: 2,
      },
    ],
    payslips: [storedSlip],
  });
  assert.equal(budgetCmp.totals.gross_variance_minor, 2_000_000);
  assert.equal(
    budgetCmp.totals.employer_cost_variance_minor,
    13_000_000 - runSummary.total_employer_cost_minor
  );
});
