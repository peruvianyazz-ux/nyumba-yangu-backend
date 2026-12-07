import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareJournalPosting, type CoaAccountPostable } from '../accounting/posting.ts';
import {
  buildReportingPackage,
  majorToMinorInt,
  minorToMajorNumber,
  resolveEffectiveAccountingPolicy,
  resolveEffectiveReportingRule,
  shouldUseIfrs18Presentation,
  type EntityAccountingPolicyRecord,
  type GlAccountMinorBalance,
  type ReportingPolicyRuleRecord,
} from './statementsAndRatios.ts';

function sampleCoa(businessId = 'biz_rep_1'): CoaAccountPostable[] {
  return [
    { business_id: businessId, account_code: '1010', name: 'Cash in Till', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '1030', name: 'Bank Account', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '1100', name: 'Accounts Receivable', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'receivable', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '1150', name: 'ECL Allowance', account_type: 'ASSET', normal_side: 'CREDIT', subtype: 'contra_receivable', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '1300', name: 'Inventory Asset', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'inventory', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '1500', name: 'Property Plant & Equipment', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'fixed_asset', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '1510', name: 'Accumulated Depreciation', account_type: 'ASSET', normal_side: 'CREDIT', subtype: 'contra_fixed_asset', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '2010', name: 'Accounts Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'payable', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '2140', name: 'Corporation Tax Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'tax_liability', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '2510', name: 'Lease Liability', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'lease_liability', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '3010', name: 'Owner Capital', account_type: 'EQUITY', normal_side: 'CREDIT', subtype: 'capital', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '3040', name: 'Revaluation Reserve (OCI)', account_type: 'EQUITY', normal_side: 'CREDIT', subtype: 'revaluation_reserve', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '4010', name: 'Sales Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'operating_revenue', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '4140', name: 'Gain on Asset Disposal', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'asset_disposal_gain', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '5010', name: 'Cost of Goods Sold', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'cogs', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '5230', name: 'Rent & Operating Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'fixed_opex', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '5240', name: 'Depreciation Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'non_cash_opex', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '5280', name: 'Lease Finance Interest', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'finance_cost', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '5295', name: 'Income Tax Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'income_tax', is_system: true, active: true, is_postable: true },
  ];
}

function samplePolicies(businessId = 'biz_rep_1'): EntityAccountingPolicyRecord[] {
  return [
    {
      id: 'pol_2025',
      business_id: businessId,
      legal_entity_id: 'ent_main',
      reporting_framework: 'IFRS_SME',
      ifrs18_preview_enabled: false,
      ifrs18_effective_from: '2027-01-01',
      fiscal_year_start_month: 1,
      presentation_currency: 'KES',
      cash_flow_default_method: 'INDIRECT',
      include_comparatives: true,
      effective_from: '2025-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
  ];
}

function sampleRules(businessId = 'biz_rep_1'): ReportingPolicyRuleRecord[] {
  return [
    {
      id: 'r_ifrs18',
      business_id: businessId,
      legal_entity_id: null,
      rule_code: 'IFRS18_EFFECTIVE_DATE',
      rule_value_text: '2027-01-01',
      rule_value_bps: null,
      rule_value_int: null,
      rule_json: null,
      effective_from: '2024-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
    {
      id: 'r_days',
      business_id: businessId,
      legal_entity_id: null,
      rule_code: 'DAY_COUNT_BASIS',
      rule_value_text: 'ACTUAL_365',
      rule_value_bps: null,
      rule_value_int: 365,
      rule_json: null,
      effective_from: '2024-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
    {
      id: 'r_tax_2026',
      business_id: businessId,
      legal_entity_id: null,
      rule_code: 'STATUTORY_INCOME_TAX_RATE_BPS',
      rule_value_text: 'PLACEHOLDER',
      rule_value_bps: 0,
      rule_value_int: null,
      rule_json: null,
      effective_from: '2024-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
    },
  ];
}

test('money minor-unit conversion and effective-dated policy/rule resolution work deterministically', () => {
  assert.equal(majorToMinorInt(125.45), 12545);
  assert.equal(minorToMajorNumber(12545), 125.45);

  const pol = resolveEffectiveAccountingPolicy(samplePolicies(), 'ent_main', '2026-06-30', 'biz_rep_1');
  assert.equal(pol.reporting_framework, 'IFRS_SME');
  assert.equal(pol.verification_status, 'NEEDS_VERIFICATION');

  const taxRule = resolveEffectiveReportingRule(sampleRules(), 'STATUTORY_INCOME_TAX_RATE_BPS', '2026-06-30', 'ent_main');
  assert.ok(taxRule);
  assert.equal(taxRule.rule_value_bps, 0);
  assert.equal(taxRule.verification_status, 'NEEDS_VERIFICATION');

  const pre2027 = shouldUseIfrs18Presentation({ policy: pol, periodEndDate: '2026-12-31', ifrs18EffectiveFromRule: '2027-01-01' });
  assert.equal(pre2027.active, false);

  const from2027 = shouldUseIfrs18Presentation({ policy: pol, periodEndDate: '2027-01-31', ifrs18EffectiveFromRule: '2027-01-01' });
  assert.equal(from2027.active, true);

  const previewOn2026 = shouldUseIfrs18Presentation({
    policy: { ...pol, ifrs18_preview_enabled: true },
    periodEndDate: '2026-06-30',
    ifrs18EffectiveFromRule: '2027-01-01',
  });
  assert.equal(previewOn2026.active, true);
});

test('posted journals aggregate into IFRS 18 subtotals, balanced comparative BS, and exact Direct & Indirect Cash Flow tie-out', () => {
  const coa = sampleCoa('biz_rep_1');
  const post = (
    id: string,
    date: string,
    lines: Array<{ account_code: string; debit_minor: number; credit_minor: number }>
  ) =>
    prepareJournalPosting({
      input: {
        id,
        business_id: 'biz_rep_1',
        legal_entity_id: 'ent_main',
        branch_id: 'main',
        entry_date: date,
        source_type: 'MANUAL',
        source_id: id,
        memo: id,
        lines,
      },
      idempotencyKey: `idem_${id}`,
      coa,
    });

  // Prior period (2026-12): Capital 1,000,000; Inventory purchase 400,000 on credit
  const p0 = [
    post('j_cap', '2026-12-01', [
      { account_code: '1030', debit_minor: 1_000_000, credit_minor: 0 },
      { account_code: '3010', debit_minor: 0, credit_minor: 1_000_000 },
    ]),
    post('j_inv0', '2026-12-10', [
      { account_code: '1300', debit_minor: 400_000, credit_minor: 0 },
      { account_code: '2010', debit_minor: 0, credit_minor: 400_000 },
    ]),
  ];

  // Current period (2027-01, triggers IFRS 18 automatically):
  // 1) Sale 600,000 (450,000 bank cash + 150,000 AR), COGS 250,000
  // 2) Operating rent 50,000 cash
  // 3) Buy PPE 200,000 cash; Depreciate 20,000; Dispose part with 10,000 gain (Investing)
  // 4) Lease finance interest 15,000 cash (Financing), Income tax accrual 30,000
  const p1 = [
    post('j_sale1', '2027-01-05', [
      { account_code: '1030', debit_minor: 450_000, credit_minor: 0 },
      { account_code: '1100', debit_minor: 150_000, credit_minor: 0 },
      { account_code: '4010', debit_minor: 0, credit_minor: 600_000 },
    ]),
    post('j_cogs1', '2027-01-05', [
      { account_code: '5010', debit_minor: 250_000, credit_minor: 0 },
      { account_code: '1300', debit_minor: 0, credit_minor: 250_000 },
    ]),
    post('j_rent1', '2027-01-12', [
      { account_code: '5230', debit_minor: 50_000, credit_minor: 0 },
      { account_code: '1030', debit_minor: 0, credit_minor: 50_000 },
    ]),
    post('j_ppe1', '2027-01-15', [
      { account_code: '1500', debit_minor: 200_000, credit_minor: 0 },
      { account_code: '1030', debit_minor: 0, credit_minor: 200_000 },
    ]),
    post('j_dep1', '2027-01-31', [
      { account_code: '5240', debit_minor: 20_000, credit_minor: 0 },
      { account_code: '1510', debit_minor: 0, credit_minor: 20_000 },
    ]),
    post('j_disp1', '2027-01-20', [
      { account_code: '1030', debit_minor: 60_000, credit_minor: 0 },
      { account_code: '1500', debit_minor: 0, credit_minor: 50_000 },
      { account_code: '4140', debit_minor: 0, credit_minor: 10_000 },
    ]),
    post('j_fin1', '2027-01-25', [
      { account_code: '5280', debit_minor: 15_000, credit_minor: 0 },
      { account_code: '1030', debit_minor: 0, credit_minor: 15_000 },
    ]),
    post('j_tax1', '2027-01-31', [
      { account_code: '5295', debit_minor: 30_000, credit_minor: 0 },
      { account_code: '2140', debit_minor: 0, credit_minor: 30_000 },
    ]),
  ];

  const aggregate = (journals: ReturnType<typeof post>[]): GlAccountMinorBalance[] => {
    const m = new Map<string, { dr: number; cr: number }>();
    for (const j of journals) {
      for (const ln of j.lines) {
        const cur = m.get(ln.account_code) || { dr: 0, cr: 0 };
        cur.dr += ln.debit_minor;
        cur.cr += ln.credit_minor;
        m.set(ln.account_code, cur);
      }
    }
    return Array.from(m.entries()).map(([account_code, v]) => ({
      account_code,
      debit_total_minor: v.dr,
      credit_total_minor: v.cr,
      net_balance_minor: v.dr - v.cr,
    }));
  };

  // Direct cash counterpart flows derived from p1 journals
  const cashFlowsMap = new Map<string, number>();
  for (const j of p1) {
    const cashDelta = j.lines
      .filter((l) => l.account_code.startsWith('10'))
      .reduce((s, l) => s + l.debit_minor - l.credit_minor, 0);
    if (cashDelta === 0) continue;
    for (const l of j.lines) {
      if (l.account_code.startsWith('10')) continue;
      cashFlowsMap.set(
        l.account_code,
        (cashFlowsMap.get(l.account_code) || 0) + (l.credit_minor - l.debit_minor)
      );
    }
  }
  const currentCashFlows = Array.from(cashFlowsMap.entries()).map(
    ([counterpart_account_code, cash_delta_minor]) => ({
      counterpart_account_code,
      cash_delta_minor,
    })
  );

  const report = buildReportingPackage({
    business_id: 'biz_rep_1',
    legal_entity_id: 'ent_main',
    legal_entity_name: 'Maze Retail Kenya Ltd',
    from_period_ym: '2027-01',
    to_period_ym: '2027-01',
    compare_from_period_ym: '2026-12',
    compare_to_period_ym: '2026-12',
    compare_mode: 'PRIOR_PERIOD',
    coa: coa as unknown as Partial<import('../types.ts').CoaAccount>[],
    policies: samplePolicies(),
    rules: sampleRules(),
    current_period_balances: aggregate(p1),
    comparative_period_balances: aggregate(p0),
    current_cumulative_balances: aggregate([...p0, ...p1]),
    prior_to_current_cumulative_balances: aggregate(p0),
    comparative_cumulative_balances: aggregate(p0),
    prior_to_comparative_cumulative_balances: [],
    current_cash_flows: currentCashFlows,
    comparative_cash_flows: [
      { counterpart_account_code: '3010', cash_delta_minor: 1_000_000 },
    ],
    period_days_override: 30,
  });

  // IFRS 18 active for 2027-01
  assert.equal(report.profit_and_loss.is_ifrs18_active, true);
  // Operating Profit = 600,000 - 250,000 - 50,000 - 20,000 = 280,000
  assert.equal(report.profit_and_loss.current_summary_minor.operating_profit_minor, 280_000);
  // Investing = +10,000 disposal gain => Profit Before Financing & Tax = 290,000
  assert.equal(
    report.profit_and_loss.current_summary_minor.profit_before_financing_and_tax_minor,
    290_000
  );
  // Financing = -15,000 => PBT = 275,000; Tax = 30,000 => Net Profit = 245,000
  assert.equal(report.profit_and_loss.current_summary_minor.profit_before_tax_minor, 275_000);
  assert.equal(report.profit_and_loss.current_summary_minor.net_profit_minor, 245_000);

  // Balance Sheet balanced to exact minor unit
  assert.equal(report.balance_sheet.current_summary_minor.balanced, true);
  assert.equal(report.balance_sheet.current_summary_minor.imbalance_minor, 0);

  // Indirect Cash Flow reconciles to 0 diff:
  // Opening cash: 1,000,000
  // Operating: +450k sales cash - 50k rent = +400,000
  // Investing: -200k PPE purchase + 60k disposal proceeds = -140,000
  // Wait: Lease interest 15k in indirect starts from Net Profit (245k) -> financing lease liability delta is 0 while 15k interest was paid in cash => operating cash = 400k - 15k = 385,000!
  // Closing cash = 1,000,000 + 385,000 - 140,000 = 1,245,000!
  assert.equal(report.cash_flow_indirect.current_summary_minor.reconciliation_diff_minor, 0);
  assert.equal(report.cash_flow_indirect.current_summary_minor.closing_cash_ledger_minor, 1_245_000);
  assert.equal(report.cash_flow_indirect.current_summary_minor.investing_cash_minor, -140_000);

  // Direct Cash Flow also reconciles to 0 diff and 1,245,000 closing cash!
  assert.equal(report.cash_flow_direct.current_summary_minor.reconciliation_diff_minor, 0);
  assert.equal(report.cash_flow_direct.current_summary_minor.closing_cash_computed_minor, 1_245_000);

  // Ratio Library checks (with 30-day period override):
  const byKey = new Map(report.ratios.map((r) => [r.key, r]));
  // Current Assets = Cash 1,245,000 + AR 150,000 + Inv 150,000 = 1,545,000
  // Current Liabilities = AP 400,000 + Tax 30,000 = 430,000
  // Current Ratio = 1,545,000 / 430,000 = 3.59
  assert.equal(byKey.get('current_ratio')?.current_value, 3.59);
  // Quick Ratio = (1,245,000 + 150,000) / 430,000 = 3.24
  assert.equal(byKey.get('quick_ratio')?.current_value, 3.24);
  // Gross Margin = (350,000 / 600,000) * 100 = 58.33%
  assert.equal(byKey.get('gross_margin_pct')?.current_value, 58.33);
  // Operating Margin = (280,000 / 600,000) * 100 = 46.67%
  assert.equal(byKey.get('operating_margin_pct')?.current_value, 46.67);
  // DIO = (150,000 / 250,000) * 30 = 18.0 days
  assert.equal(byKey.get('dio_days')?.current_value, 18);
  // DSO = (150,000 / 600,000) * 30 = 7.5 days
  assert.equal(byKey.get('dso_days')?.current_value, 7.5);
  // DPO = (400,000 / 250,000) * 30 = 48.0 days
  assert.equal(byKey.get('dpo_days')?.current_value, 48);
  // Cash Conversion Cycle = DIO + DSO - DPO = 18 + 7.5 - 48 = -22.5 days
  assert.equal(byKey.get('cash_conversion_cycle_days')?.current_value, -22.5);
});

test('zero denominators return null ratios cleanly and MANAGEMENT layout hides OCI', () => {
  const report = buildReportingPackage({
    business_id: 'biz_rep_2',
    legal_entity_id: 'ent_mgmt',
    from_period_ym: '2026-03',
    to_period_ym: '2026-03',
    compare_from_period_ym: '2026-02',
    compare_to_period_ym: '2026-02',
    compare_mode: 'PRIOR_PERIOD',
    coa: sampleCoa('biz_rep_2') as unknown as Partial<import('../types.ts').CoaAccount>[],
    policies: [],
    rules: sampleRules('biz_rep_2'),
    current_period_balances: [],
    comparative_period_balances: [],
    current_cumulative_balances: [],
    prior_to_current_cumulative_balances: [],
    comparative_cumulative_balances: [],
    prior_to_comparative_cumulative_balances: [],
    current_cash_flows: [],
    comparative_cash_flows: [],
    framework_override: 'MANAGEMENT',
  });

  assert.equal(report.profit_and_loss.framework, 'MANAGEMENT');
  assert.equal(report.profit_and_loss.lines.some((l) => l.section === 'OCI'), false);
  const currentRatio = report.ratios.find((r) => r.key === 'current_ratio');
  const ccc = report.ratios.find((r) => r.key === 'cash_conversion_cycle_days');
  assert.equal(currentRatio?.current_value, null);
  assert.equal(ccc?.current_value, null);
});
