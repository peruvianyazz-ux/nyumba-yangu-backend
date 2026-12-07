import assert from 'node:assert/strict';
import test from 'node:test';
import {
  prepareJournalPosting,
  seedExtendedAccountingCoa,
} from '../accounting/posting.ts';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import {
  normalizeStatementCsv,
  parseDecimalToMinor,
} from './normalizer.ts';
import {
  buildFeeOrInterestJournalInput,
  buildUnreconciledReport,
  computeFuzzyNameScoreBps,
  computePeriodSignoffMetrics,
  runAutoMatch,
} from './reconcileEngine.ts';
import type {
  BankReconciliationRuleRow,
  BankStatementLineRecord,
  C2bPoolReconcileCandidate,
  LedgerReconcileCandidate,
} from './types.ts';

const COA = seedExtendedAccountingCoa('biz_recon_test', 'Retail & General');

const RULES: BankReconciliationRuleRow[] = [
  {
    id: 'r_win',
    business_id: 'biz_recon_test',
    rule_code: 'RECON_DATE_WINDOW_DAYS',
    rule_name: 'Window',
    numeric_value: 3,
    text_value: '3',
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
  {
    id: 'r_min',
    business_id: 'biz_recon_test',
    rule_code: 'RECON_AUTO_MATCH_MIN_BPS',
    rule_name: 'Auto Match Min',
    numeric_value: 8500,
    text_value: '85%',
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
  {
    id: 'r_fuz',
    business_id: 'biz_recon_test',
    rule_code: 'RECON_FUZZY_NAME_MIN_BPS',
    rule_name: 'Fuzzy Min',
    numeric_value: 5500,
    text_value: '55%',
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
  {
    id: 'r_fee',
    business_id: 'biz_recon_test',
    rule_code: 'RECON_FEE_EXPENSE_ACCOUNT',
    rule_name: 'Fee Account',
    numeric_value: 5270,
    text_value: '5270',
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
  {
    id: 'r_int',
    business_id: 'biz_recon_test',
    rule_code: 'RECON_INTEREST_INCOME_ACCOUNT',
    rule_name: 'Interest Account',
    numeric_value: 4120,
    text_value: '4120',
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
  {
    id: 'r_tax',
    business_id: 'biz_recon_test',
    rule_code: 'RECON_FEE_TAX_TY_CD',
    rule_name: 'Fee Tax',
    numeric_value: 0,
    text_value: 'E',
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
];

const TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'tax_e_2026',
    tax_ty_cd: 'E',
    rate_bps: 1600,
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'tax_d_2026',
    tax_ty_cd: 'D',
    rate_bps: 0,
    effective_from: '2026-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

test('normalises M-Pesa Till CSV and Kenyan bank CSV into exact integer minor units', () => {
  assert.equal(parseDecimalToMinor('KES 1,234.55'), 123455);
  assert.equal(parseDecimalToMinor('(450.25)'), -45025);

  const mpesaCsv = [
    'Receipt No.,Completion Time,Details,Transaction Status,Paid In,Withdrawn,Balance,Other Party Info',
    'UBK9X11223,2026-12-03 14:22:01,Customer Transfer from 254712345678 - JANE WANJIKU,Completed,"1,500.50",0,"45,200.50",JANE WANJIKU',
    'UBK9X11299,2026-12-03 18:00:00,Paybill Withdrawal Charge,Completed,0,33.00,"45,167.50",Safaricom',
  ].join('\n');

  const mpesaBatch = normalizeStatementCsv({
    csvText: mpesaCsv,
    accountCode: '1020',
    fileName: 'mpesa_till.csv',
  });
  assert.equal(mpesaBatch.format, 'MPESA_TILL_CSV');
  assert.equal(mpesaBatch.total_credit_minor, 150050);
  assert.equal(mpesaBatch.total_debit_minor, 3300);
  assert.equal(mpesaBatch.lines[0].external_ref, 'UBK9X11223');
  assert.equal(mpesaBatch.lines[0].tx_date, '2026-12-03');
  assert.equal(mpesaBatch.lines[0].running_balance_minor, 4520050);

  const bankCsv = [
    'Transaction Date,Value Date,Reference,Particulars,Debit,Credit,Balance',
    '03/12/2026,03/12/2026,FT26337001,RTGS BIDCO AFRICA LTD,,125000.00,525000.00',
    '04/12/2026,04/12/2026,CHG0091,Monthly Ledger Maintenance Fee,580.00,,524420.00',
  ].join('\n');

  const bankBatch = normalizeStatementCsv({
    csvText: bankCsv,
    accountCode: '1030',
    fileName: 'kcb_dec.csv',
  });
  assert.equal(bankBatch.format, 'KENYA_BANK_CSV');
  assert.equal(bankBatch.total_credit_minor, 12500000);
  assert.equal(bankBatch.total_debit_minor, 58000);
  assert.equal(bankBatch.lines[0].tx_date, '2026-12-03');
  assert.equal(bankBatch.lines[1].direction, 'DEBIT');
});

test('auto-matches exact reference, date-window amount + fuzzy name, and C2B pool with confidence scores', () => {
  const lines: BankStatementLineRecord[] = [
    {
      id: 'bsl_1',
      business_id: 'biz_recon_test',
      branch_id: 'main',
      import_id: 'imp_1',
      account_code: '1020',
      statement_format: 'MPESA_TILL_CSV',
      line_no: 1,
      tx_date: '2026-12-03',
      period_ym: '2026-12',
      external_ref: 'UBK9X11223',
      counterparty_name: 'JANE WANJIKU',
      description: 'Customer Transfer - JANE WANJIKU',
      direction: 'CREDIT',
      amount_minor: 150050,
      line_fingerprint: 'fp1',
      match_status: 'UNMATCHED',
      match_confidence_bps: 0,
      created_at: '2026-12-03T10:00:00Z',
      updated_at: '2026-12-03T10:00:00Z',
    },
    {
      id: 'bsl_2',
      business_id: 'biz_recon_test',
      branch_id: 'main',
      import_id: 'imp_1',
      account_code: '1020',
      statement_format: 'MPESA_TILL_CSV',
      line_no: 2,
      tx_date: '2026-12-04',
      period_ym: '2026-12',
      external_ref: null,
      counterparty_name: 'KAMAU HARDWARE ENTERPRISES',
      description: 'Transfer KAMAU HARDWARE ENTERPRISES',
      direction: 'CREDIT',
      amount_minor: 420000,
      line_fingerprint: 'fp2',
      match_status: 'UNMATCHED',
      match_confidence_bps: 0,
      created_at: '2026-12-04T10:00:00Z',
      updated_at: '2026-12-04T10:00:00Z',
    },
    {
      id: 'bsl_3',
      business_id: 'biz_recon_test',
      branch_id: 'main',
      import_id: 'imp_1',
      account_code: '1020',
      statement_format: 'MPESA_TILL_CSV',
      line_no: 3,
      tx_date: '2026-12-05',
      period_ym: '2026-12',
      external_ref: 'UC2B998877',
      counterparty_name: 'MARY AKINYI',
      description: 'Paybill from MARY AKINYI',
      direction: 'CREDIT',
      amount_minor: 85000,
      line_fingerprint: 'fp3',
      match_status: 'UNMATCHED',
      match_confidence_bps: 0,
      created_at: '2026-12-05T10:00:00Z',
      updated_at: '2026-12-05T10:00:00Z',
    },
  ];

  const ledger: LedgerReconcileCandidate[] = [
    {
      journal_line_id: 'jl_1',
      journal_id: 'j_1',
      entry_date: '2026-12-03',
      period_ym: '2026-12',
      branch_id: 'main',
      account_code: '1020',
      source_type: 'POS_SALE',
      source_id: 'UBK9X11223',
      memo: 'POS Sale Jane',
      direction: 'CREDIT',
      amount_minor: 150050,
    },
    {
      journal_line_id: 'jl_2',
      journal_id: 'j_2',
      entry_date: '2026-12-05',
      period_ym: '2026-12',
      branch_id: 'main',
      account_code: '1020',
      source_type: 'AR_RECEIPT',
      source_id: 'RCPT-008',
      memo: 'Receipt Kamau Hardware Enterprise',
      direction: 'CREDIT',
      amount_minor: 420000,
    },
  ];

  const c2bPool: C2bPoolReconcileCandidate[] = [
    {
      trans_id: 'UC2B998877',
      short_code: '174379',
      amount_minor: 85000,
      bill_ref: 'INV-11',
      payer_name: 'Mary Akinyi',
      trans_date: '2026-12-05',
      received_at: '2026-12-05T09:30:00Z',
      status: 'UNCLAIMED',
    },
  ];

  assert.ok(computeFuzzyNameScoreBps('KAMAU HARDWARE ENTERPRISES', 'Receipt Kamau Hardware Enterprise') >= 7500);

  const auto = runAutoMatch({
    statementLines: lines,
    ledgerCandidates: ledger,
    c2bPoolCandidates: c2bPool,
    rules: RULES,
    asOfDate: '2026-12-05',
  });

  assert.equal(auto.proposals.length, 3);
  assert.equal(auto.proposals[0].best_match.target_type, 'JOURNAL_LINE');
  assert.equal(auto.proposals[0].best_match.exact_ref_match, true);
  assert.ok(auto.proposals[0].best_match.confidence_bps >= 9900);
  assert.equal(auto.proposals[1].best_match.target_id, 'jl_2');
  assert.ok(auto.proposals[1].best_match.confidence_bps >= 8500);
  assert.equal(auto.proposals[2].best_match.target_type, 'C2B_POOL');
  assert.equal(auto.proposals[2].best_match.c2b_trans_id, 'UC2B998877');
});

test('builds balanced fee (with effective-dated DB tax split) and interest journals through posting engine and computes signoff variance', () => {
  const feeBuild = buildFeeOrInterestJournalInput({
    business_id: 'biz_recon_test',
    branch_id: 'main',
    statement_line: {
      id: 'bsl_fee_1',
      account_code: '1030',
      tx_date: '2026-12-04',
      direction: 'DEBIT',
      amount_minor: 58000,
      description: 'Monthly Bank Ledger Maintenance Fee',
      external_ref: 'CHG0091',
    },
    kind: 'BANK_FEE',
    coa: COA,
    rules: RULES,
    taxRules: TAX_RULES,
    created_by: 'biz_recon_test',
  });

  assert.equal(feeBuild.net_minor, 50000);
  assert.equal(feeBuild.tax_minor, 8000);
  assert.equal(feeBuild.total_minor, 58000);

  const feePosted = prepareJournalPosting({
    idempotencyKey: 'idem-fee-1',
    coa: COA,
    input: feeBuild.postingInput,
  });
  assert.equal(feePosted.total_debit_minor, 58000);
  assert.equal(feePosted.total_credit_minor, 58000);

  const interestBuild = buildFeeOrInterestJournalInput({
    business_id: 'biz_recon_test',
    branch_id: 'main',
    statement_line: {
      id: 'bsl_int_1',
      account_code: '1030',
      tx_date: '2026-12-31',
      direction: 'CREDIT',
      amount_minor: 24500,
      description: 'Bank Savings Interest Credit',
      external_ref: 'INT202612',
    },
    kind: 'BANK_INTEREST',
    coa: COA,
    rules: RULES,
    taxRules: TAX_RULES,
    created_by: 'biz_recon_test',
  });

  const intPosted = prepareJournalPosting({
    idempotencyKey: 'idem-int-1',
    coa: COA,
    input: interestBuild.postingInput,
  });
  assert.equal(intPosted.total_debit_minor, 24500);
  assert.equal(intPosted.total_credit_minor, 24500);
  assert.equal(intPosted.lines[0].account_code, '1030');
  assert.equal(intPosted.lines[1].account_code, '4120');

  const report = buildUnreconciledReport({
    business_id: 'biz_recon_test',
    account_code: '1020',
    period_ym: '2026-12',
    statement_lines: [],
    ledger_candidates: [],
    c2b_pool: [
      {
        trans_id: 'C2B_1',
        short_code: '174379',
        amount_minor: 15000,
        trans_date: '2026-12-20',
        received_at: '2026-12-20T12:00:00Z',
        status: 'UNCLAIMED',
      },
    ],
  });
  const signoff = computePeriodSignoffMetrics({
    statement_closing_minor: 52442000,
    gl_closing_minor: 52427000,
    report,
  });
  assert.equal(signoff.unclaimed_c2b_count, 1);
  assert.equal(signoff.unclaimed_c2b_minor, 15000);
  assert.equal(signoff.variance_minor, 15000);
});
