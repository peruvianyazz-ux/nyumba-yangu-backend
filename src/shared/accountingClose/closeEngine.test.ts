import assert from 'node:assert/strict';
import test from 'node:test';
import {
  JournalPostingError,
  prepareJournalPosting,
  RETAINED_EARNINGS_CODE,
  seedExtendedAccountingCoa,
  type AccountingPeriodRecord,
} from '../accounting/posting.ts';
import {
  buildAnnualCloseJournalInput,
  buildEquityTransactionJournalInput,
  buildPriorPeriodAdjustmentJournalInput,
  buildProvisionMovementJournalInput,
  buildScheduleOriginJournalInput,
  buildScheduleReleaseJournalInput,
  computeScheduleTaxSplitMinor,
  evaluateClosingChecklist,
  generateScheduleLines,
  listFiscalYearPeriods,
  shouldRecognizeProvisionOnBalanceSheet,
  validatePeriodTransition,
  type AccountingCloseRuleRow,
} from './closeEngine.ts';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';

const COA = seedExtendedAccountingCoa('biz_close_1', 'Retail');

const SAMPLE_CLOSE_RULES: AccountingCloseRuleRow[] = [
  {
    id: 'acr_fy',
    business_id: 'biz_close_1',
    rule_code: 'FISCAL_YEAR_END_MONTH',
    rule_name: 'FY End Month',
    numeric_value: 12,
    effective_from: '2025-01-01',
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
  {
    id: 'acr_chk',
    business_id: 'biz_close_1',
    rule_code: 'REQUIRE_CHECKLIST_ZERO_BLOCKERS',
    rule_name: 'Strict Checklist',
    numeric_value: 1,
    effective_from: '2025-01-01',
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
  {
    id: 'acr_prov',
    business_id: 'biz_close_1',
    rule_code: 'PROVISION_RECOGNITION_MIN_BPS',
    rule_name: 'IAS 37 Recognition Min Bps',
    numeric_value: 5000,
    effective_from: '2025-01-01',
    verification_status: 'NEEDS_VERIFICATION',
    active: 1,
  },
];

const SAMPLE_TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'tax_b_16',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

test('generateScheduleLines distributes integer minor units without remainder drift', () => {
  const lines = generateScheduleLines({
    total_minor: 10000, // 100.00 KES across 3 months => 3334, 3333, 3333
    periods_total: 3,
    start_period_ym: '2026-01',
    release_day: 31,
    cadence: 'monthly',
  });

  assert.equal(lines.length, 3);
  assert.deepEqual(
    lines.map((l) => l.amount_minor),
    [3334, 3333, 3333]
  );
  assert.equal(
    lines.reduce((s, l) => s + l.amount_minor, 0),
    10000
  );
  // Clamps day 31 safely per month (Jan 31, Feb 28, Mar 31)
  assert.equal(lines[0].release_date, '2026-01-31');
  assert.equal(lines[1].release_date, '2026-02-28');
  assert.equal(lines[2].release_date, '2026-03-31');
});

test('computeScheduleTaxSplitMinor applies effective-dated DB tax rules in minor units', () => {
  const split = computeScheduleTaxSplitMinor({
    grossOrNetMinor: 116000,
    taxInclusive: true,
    taxTyCd: 'B',
    taxRules: SAMPLE_TAX_RULES,
    asOfDate: '2026-06-01',
  });
  assert.equal(split.net_minor, 100000);
  assert.equal(split.tax_minor, 16000);
  assert.equal(split.total_minor, 116000);
});

test('buildScheduleOriginJournalInput and buildScheduleReleaseJournalInput balance through prepareJournalPosting', () => {
  const origin = buildScheduleOriginJournalInput({
    scheduleId: 'sch_1',
    business_id: 'biz_close_1',
    schedule_type: 'DEFERRED_REVENUE',
    entry_date: '2026-06-01',
    title: 'Annual Fiber Subscription',
    source_account_code: '2300',
    settlement_account_code: '1020',
    net_minor: 100000,
    tax_minor: 16000,
  });
  const validatedOrigin = prepareJournalPosting({
    input: origin,
    idempotencyKey: 'idem_sch_origin',
    coa: COA,
  });
  assert.equal(validatedOrigin.total_debit_minor, 116000);
  assert.equal(validatedOrigin.total_credit_minor, 116000);

  const release = buildScheduleReleaseJournalInput({
    scheduleId: 'sch_1',
    lineId: 'sch_1_l1',
    seq: 1,
    business_id: 'biz_close_1',
    schedule_type: 'DEFERRED_REVENUE',
    title: 'Annual Fiber Subscription',
    source_account_code: '2300',
    recognition_account_code: '4020',
    release_date: '2026-06-28',
    amount_minor: 25000,
  });
  const softLockedPeriod: AccountingPeriodRecord = {
    business_id: 'biz_close_1',
    period_ym: '2026-06',
    status: 'SOFT_LOCKED',
  };
  const validatedRelease = prepareJournalPosting({
    input: release,
    idempotencyKey: 'idem_sch_rel_1',
    coa: COA,
    period: softLockedPeriod,
    allowAdjustingInSoftLock: true,
  });
  assert.equal(validatedRelease.total_debit_minor, 25000);
  assert.equal(validatedRelease.lines[0].account_code, '2300');
  assert.equal(validatedRelease.lines[1].account_code, '4020');

  const lockedPeriod: AccountingPeriodRecord = {
    business_id: 'biz_close_1',
    period_ym: '2026-06',
    status: 'LOCKED',
  };
  assert.throws(
    () =>
      prepareJournalPosting({
        input: release,
        idempotencyKey: 'idem_sch_rel_locked',
        coa: COA,
        period: lockedPeriod,
        allowAdjustingInSoftLock: true,
      }),
    (err) => err instanceof JournalPostingError && err.code === 'PERIOD_LOCKED'
  );
});

test('evaluateClosingChecklist and validatePeriodTransition block close on unresolved items', () => {
  const blocked = evaluateClosingChecklist({
    periodYm: '2026-05',
    counts: {
      unreconciled_bank_count: 2,
      unreconciled_c2b_count: 1,
      unposted_invoices_count: 1,
      unposted_expenses_count: 0,
      unposted_sales_count: 0,
      unapproved_approvals_count: 1,
      unapproved_invoices_count: 0,
      unapproved_expenses_count: 0,
      open_suspense_count: 1,
    },
    rules: SAMPLE_CLOSE_RULES,
  });
  assert.equal(blocked.ready_to_close, false);
  assert.equal(blocked.blocker_count, 3);
  assert.throws(
    () =>
      validatePeriodTransition({
        currentStatus: 'OPEN',
        targetStatus: 'LOCKED',
        checklist: blocked,
      }),
    (err) => err instanceof JournalPostingError && err.code === 'PERIOD_LOCKED'
  );

  const clean = evaluateClosingChecklist({
    periodYm: '2026-05',
    counts: {
      unreconciled_bank_count: 0,
      unreconciled_c2b_count: 0,
      unposted_invoices_count: 0,
      unposted_expenses_count: 0,
      unposted_sales_count: 0,
      unapproved_approvals_count: 0,
      unapproved_invoices_count: 0,
      unapproved_expenses_count: 0,
      open_suspense_count: 0,
    },
    rules: SAMPLE_CLOSE_RULES,
  });
  assert.equal(clean.ready_to_close, true);
  assert.doesNotThrow(() =>
    validatePeriodTransition({
      currentStatus: 'OPEN',
      targetStatus: 'SOFT_LOCKED',
      checklist: clean,
    })
  );
});

test('buildAnnualCloseJournalInput rolls net profit/loss into Retained Earnings 3020 and generates next year periods', () => {
  const plan = buildAnnualCloseJournalInput({
    business_id: 'biz_close_1',
    fiscal_year: 2026,
    close_date: '2026-12-31',
    coa: COA,
    balances: [
      { account_code: '4010', debit_total_minor: 0, credit_total_minor: 500000 },
      { account_code: '4030', debit_total_minor: 20000, credit_total_minor: 0 }, // credit notes
      { account_code: '5010', debit_total_minor: 250000, credit_total_minor: 0 },
      { account_code: '5230', debit_total_minor: 80000, credit_total_minor: 0 },
    ],
  });

  // Net revenue = 500,000 - 20,000 = 480,000; Expenses = 330,000; Net Profit = 150,000
  assert.equal(plan.total_revenue_minor, 480000);
  assert.equal(plan.total_expense_minor, 330000);
  assert.equal(plan.net_profit_minor, 150000);
  assert.ok(plan.journalInput);

  const validated = prepareJournalPosting({
    input: plan.journalInput,
    idempotencyKey: 'annual_2026',
    coa: COA,
  });
  assert.equal(validated.total_debit_minor, 500000);
  assert.equal(validated.total_credit_minor, 500000);
  const reLine = validated.lines.find((l) => l.account_code === RETAINED_EARNINGS_CODE);
  assert.ok(reLine);
  assert.equal(reLine.credit_minor, 150000);

  const fy2027 = listFiscalYearPeriods(2027, 12);
  assert.equal(fy2027[0], '2027-01');
  assert.equal(fy2027[11], '2027-12');
});

test('prior-period adjustments, provisions (create/utilise/release), and equity transactions post balanced journals', () => {
  // Prior-period adjustment
  const ppa = buildPriorPeriodAdjustmentJournalInput({
    adjustmentId: 'ppa_1',
    business_id: 'biz_close_1',
    target_period_ym: '2025-12',
    adjustment_date: '2026-01-15',
    adjustment_type: 'RETAINED_EARNINGS_RESTATEMENT',
    debit_account_code: '3020',
    credit_account_code: '2010',
    amount_minor: 45000,
    description: 'Omitted 2025 utility bill',
  });
  const valPpa = prepareJournalPosting({
    input: ppa,
    idempotencyKey: 'ppa_idem_1',
    coa: COA,
  });
  assert.equal(valPpa.total_debit_minor, 45000);

  // Provision recognition rule + create / utilise / release
  assert.equal(
    shouldRecognizeProvisionOnBalanceSheet({
      kind: 'PROVISION',
      probability_bps: 7500,
      rules: SAMPLE_CLOSE_RULES,
      asOfDate: '2026-06-01',
    }),
    true
  );
  assert.equal(
    shouldRecognizeProvisionOnBalanceSheet({
      kind: 'CONTINGENT_LIABILITY',
      probability_bps: 7500,
      rules: SAMPLE_CLOSE_RULES,
      asOfDate: '2026-06-01',
    }),
    false
  );

  const provCreate = buildProvisionMovementJournalInput({
    provisionId: 'prov_1',
    movementId: 'pmov_1',
    business_id: 'biz_close_1',
    movement_type: 'CREATE',
    provision_title: 'Warranty reserve',
    amount_minor: 60000,
    movement_date: '2026-06-01',
  });
  const valCreate = prepareJournalPosting({ input: provCreate, idempotencyKey: 'p1', coa: COA });
  assert.equal(valCreate.total_debit_minor, 60000);

  assert.throws(
    () =>
      buildProvisionMovementJournalInput({
        provisionId: 'prov_1',
        movementId: 'pmov_over',
        business_id: 'biz_close_1',
        movement_type: 'UTILISE',
        provision_title: 'Warranty reserve',
        amount_minor: 70000,
        remaining_minor: 60000,
        movement_date: '2026-06-15',
      }),
    (err) => err instanceof JournalPostingError
  );

  const provRelease = buildProvisionMovementJournalInput({
    provisionId: 'prov_1',
    movementId: 'pmov_2',
    business_id: 'biz_close_1',
    movement_type: 'RELEASE',
    provision_title: 'Warranty reserve',
    amount_minor: 20000,
    remaining_minor: 60000,
    movement_date: '2026-06-20',
  });
  const valRel = prepareJournalPosting({ input: provRelease, idempotencyKey: 'p2', coa: COA });
  assert.equal(valRel.total_credit_minor, 20000);

  // Equity: capital contribution, owner drawing, reserve transfer
  const cap = buildEquityTransactionJournalInput({
    txId: 'eq_1',
    business_id: 'biz_close_1',
    tx_type: 'CAPITAL_CONTRIBUTION',
    amount_minor: 500000,
    tx_date: '2026-06-02',
    memo: 'Owner equity injection',
  });
  assert.equal(
    prepareJournalPosting({ input: cap, idempotencyKey: 'eq1', coa: COA }).total_credit_minor,
    500000
  );

  const draw = buildEquityTransactionJournalInput({
    txId: 'eq_2',
    business_id: 'biz_close_1',
    tx_type: 'OWNER_DRAWING',
    amount_minor: 100000,
    tx_date: '2026-06-10',
    memo: 'Owner drawings',
  });
  assert.equal(
    prepareJournalPosting({ input: draw, idempotencyKey: 'eq2', coa: COA }).total_debit_minor,
    100000
  );

  const resTx = buildEquityTransactionJournalInput({
    txId: 'eq_3',
    business_id: 'biz_close_1',
    tx_type: 'RESERVE_TRANSFER',
    amount_minor: 75000,
    tx_date: '2026-06-25',
    memo: 'Statutory reserve appropriation',
  });
  const valRes = prepareJournalPosting({ input: resTx, idempotencyKey: 'eq3', coa: COA });
  assert.equal(valRes.lines[0].account_code, '3020');
  assert.equal(valRes.lines[1].account_code, '3030');
});
