import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareJournalPosting, type CoaAccountPostable } from '../accounting/posting.ts';
import {
  buildConsolidatedStatements,
  buildFxTransactionJournalInput,
  buildIntercompanyJournals,
  buildMonthEndRevaluationJournalInput,
  buildRealisedFxSettlementJournalInput,
  convertMinorByMicros,
  parseRateToMicros,
  RATE_MICROS_SCALE,
  resolveEffectiveFxRate,
  type FxRateRecord,
  type LegalEntityCurrencyConfig,
} from './engine.ts';

function sampleCoa(businessId = 'biz_1'): CoaAccountPostable[] {
  return [
    { business_id: businessId, account_code: '1030', name: 'Bank', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'cash', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '1100', name: 'Accounts Receivable', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'receivable', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '1195', name: 'Intercompany Due-From', account_type: 'ASSET', normal_side: 'DEBIT', subtype: 'intercompany', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '2010', name: 'Accounts Payable', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'payable', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '2195', name: 'Intercompany Due-To', account_type: 'LIABILITY', normal_side: 'CREDIT', subtype: 'intercompany', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '3010', name: 'Owner Capital', account_type: 'EQUITY', normal_side: 'CREDIT', subtype: 'capital', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '3050', name: 'Minority Interest (NCI)', account_type: 'EQUITY', normal_side: 'CREDIT', subtype: 'minority_interest', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '4010', name: 'Sales Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'operating_revenue', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '4020', name: 'Service Revenue', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'operating_revenue', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '4105', name: 'Realised FX Gain / (Loss)', account_type: 'REVENUE', normal_side: 'CREDIT', subtype: 'fx_realised', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '5010', name: 'COGS', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'cogs', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '5230', name: 'Operating Expense', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'fixed_opex', is_system: true, active: true, is_postable: true },
    { business_id: businessId, account_code: '5285', name: 'Unrealised FX Revaluation', account_type: 'EXPENSE', normal_side: 'DEBIT', subtype: 'fx_unrealised', is_system: true, active: true, is_postable: true },
  ];
}

test('convertMinorByMicros and effective-dated FX rate resolution calculate exact integer minor units', () => {
  const rates: FxRateRecord[] = [
    {
      id: 'r1',
      business_id: 'biz_1',
      base_currency: 'USD',
      quote_currency: 'KES',
      rate_micros: parseRateToMicros(128.5),
      rate_type: 'SPOT',
      effective_from: '2026-01-01',
      effective_to: '2026-01-31',
      verification_status: 'VERIFIED',
    },
    {
      id: 'r2',
      business_id: 'biz_1',
      base_currency: 'USD',
      quote_currency: 'KES',
      rate_micros: parseRateToMicros(130.25),
      rate_type: 'SPOT',
      effective_from: '2026-02-01',
      effective_to: null,
      verification_status: 'VERIFIED',
    },
  ];

  const jan = resolveEffectiveFxRate({ rates, fromCurrency: 'USD', toCurrency: 'KES', asOfDate: '2026-01-15' });
  const feb = resolveEffectiveFxRate({ rates, fromCurrency: 'USD', toCurrency: 'KES', asOfDate: '2026-02-10' });
  assert.ok(jan && feb);
  assert.equal(jan.rate_micros, 128_500_000);
  assert.equal(feb.rate_micros, 130_250_000);
  // $100.00 (10000 minor USD) @ 130.25 = KES 13,025.00 (1,302,500 minor KES)
  assert.equal(convertMinorByMicros(10_000, feb.rate_micros), 1_302_500);
});

test('per-transaction FX journal converts foreign minor lines and passes double-entry posting', () => {
  const coa = sampleCoa('biz_1');
  const { journalInput, trans_total_minor, functional_total_minor } = buildFxTransactionJournalInput({
    business_id: 'biz_1',
    legal_entity_id: 'ent_1',
    branch_id: 'main',
    entry_date: '2026-02-15',
    source_id: 'fx_tx_1',
    memo: 'USD invoice booked',
    trans_currency: 'USD',
    rate_micros: parseRateToMicros(130),
    lines: [
      { account_code: '1100', trans_debit_minor: 50_000, trans_credit_minor: 0 },
      { account_code: '4010', trans_debit_minor: 0, trans_credit_minor: 50_000 },
    ],
  });

  assert.equal(trans_total_minor, 50_000);
  assert.equal(functional_total_minor, 6_500_000);
  const prepared = prepareJournalPosting({ input: journalInput, idempotencyKey: 'idem_fx_1', coa });
  assert.equal(prepared.total_debit_minor, 6_500_000);
  assert.equal(prepared.total_credit_minor, 6_500_000);
});

test('realised FX settlement posts balanced gain on stronger receipt and balanced loss on weaker receipt', () => {
  const coa = sampleCoa('biz_1');
  const gain = buildRealisedFxSettlementJournalInput({
    business_id: 'biz_1',
    entry_date: '2026-02-20',
    source_id: 'settle_gain_1',
    settlement_direction: 'RECEIVABLE_COLLECTION',
    trans_currency: 'USD',
    trans_amount_minor: 100_000, // $1,000.00
    booked_rate_micros: parseRateToMicros(128),
    settled_rate_micros: parseRateToMicros(131),
    cash_account_code: '1030',
    counterparty_account_code: '1100',
    realised_fx_account_code: '4105',
  });

  assert.equal(gain.booked_functional_minor, 12_800_000);
  assert.equal(gain.settled_functional_minor, 13_100_000);
  assert.equal(gain.realised_delta_minor, 300_000); // KES 3,000.00 gain
  const prepGain = prepareJournalPosting({ input: gain.journalInput, idempotencyKey: 'idem_settle_g', coa });
  assert.equal(prepGain.total_debit_minor, 13_100_000);
  assert.equal(prepGain.total_credit_minor, 13_100_000);

  const loss = buildRealisedFxSettlementJournalInput({
    business_id: 'biz_1',
    entry_date: '2026-02-21',
    source_id: 'settle_loss_1',
    settlement_direction: 'PAYABLE_PAYMENT',
    trans_currency: 'USD',
    trans_amount_minor: 100_000,
    booked_rate_micros: parseRateToMicros(128),
    settled_rate_micros: parseRateToMicros(130),
    cash_account_code: '1030',
    counterparty_account_code: '2010',
    realised_fx_account_code: '4105',
  });

  assert.equal(loss.realised_delta_minor, -200_000); // KES 2,000.00 loss
  const prepLoss = prepareJournalPosting({ input: loss.journalInput, idempotencyKey: 'idem_settle_l', coa });
  assert.equal(prepLoss.total_debit_minor, 13_000_000);
  assert.equal(prepLoss.total_credit_minor, 13_000_000);
});

test('month-end unrealised FX revaluation computes asset gain + liability loss and balances', () => {
  const coa = sampleCoa('biz_1');
  const reval = buildMonthEndRevaluationJournalInput({
    business_id: 'biz_1',
    as_of_date: '2026-02-28',
    source_id: 'reval_2026_02',
    unrealised_fx_account_code: '5285',
    positions: [
      {
        account_code: '1030',
        account_type: 'ASSET',
        normal_side: 'DEBIT',
        currency: 'USD',
        foreign_balance_minor: 100_000, // $1,000
        carrying_functional_minor: 12_800_000,
        closing_rate_micros: parseRateToMicros(130), // 13,000,000 => +200,000 gain
      },
      {
        account_code: '2010',
        account_type: 'LIABILITY',
        normal_side: 'CREDIT',
        currency: 'USD',
        foreign_balance_minor: 50_000, // $500
        carrying_functional_minor: 6_400_000,
        closing_rate_micros: parseRateToMicros(130), // 6,500,000 => -100,000 loss
      },
    ],
  });

  assert.equal(reval.total_unrealised_delta_minor, 100_000);
  assert.ok(reval.journalInput);
  const prep = prepareJournalPosting({ input: reval.journalInput, idempotencyKey: 'idem_reval_1', coa });
  assert.equal(prep.total_debit_minor, 300_000);
  assert.equal(prep.total_credit_minor, 300_000);
});

test('intercompany recharge generates balanced source, mirror, and elimination journals', () => {
  const coa = sampleCoa('biz_1');
  const ic = buildIntercompanyJournals({
    business_id: 'biz_1',
    source_entity_id: 'ent_parent',
    target_entity_id: 'ent_sub',
    source_branch_id: 'main',
    target_branch_id: 'branch_2',
    entry_date: '2026-02-22',
    source_id: 'ic_1',
    tx_kind: 'EXPENSE_RECHARGE',
    description: 'Shared cloud infra recharge',
    trans_currency: 'USD',
    fx_rate_micros: parseRateToMicros(130),
    trans_amount_minor: 10_000, // $100 => 1,300,000 minor KES
  });

  assert.equal(ic.functional_amount_minor, 1_300_000);
  const srcPrep = prepareJournalPosting({ input: ic.sourceJournal, idempotencyKey: 'ic_src', coa });
  const mirPrep = prepareJournalPosting({ input: ic.mirrorJournal, idempotencyKey: 'ic_mir', coa });
  const elmPrep = prepareJournalPosting({ input: ic.eliminationJournal, idempotencyKey: 'ic_elm', coa });

  assert.equal(srcPrep.total_debit_minor, 1_300_000);
  assert.equal(mirPrep.total_debit_minor, 1_300_000);
  // Elimination clears both Due-To/Due-From AND Revenue/Expense recharge (2 x 1,300,000)
  assert.equal(elmPrep.total_debit_minor, 2_600_000);
  assert.equal(elmPrep.total_credit_minor, 2_600_000);
});

test('consolidated statements translate functional currencies and compute minority interest (NCI)', () => {
  const coa = sampleCoa('biz_1');
  const parent: LegalEntityCurrencyConfig = {
    id: 'ent_parent',
    organisation_id: 'org_1',
    business_id: 'biz_1',
    legal_name: 'Maze Holdings Ltd',
    functional_currency: 'KES',
    presentation_currency: 'KES',
    ownership_bps: 10_000,
    parent_entity_id: null,
    minority_interest_account_code: '3050',
    translation_reserve_account_code: '3060',
    is_consolidated: true,
    is_default: true,
  };
  const subsidiary: LegalEntityCurrencyConfig = {
    id: 'ent_ug',
    organisation_id: 'org_1',
    business_id: 'biz_1',
    legal_name: 'Maze Uganda Ltd',
    functional_currency: 'USD',
    presentation_currency: 'KES',
    ownership_bps: 7_500, // 75% parent, 25% minority interest
    parent_entity_id: 'ent_parent',
    minority_interest_account_code: '3050',
    translation_reserve_account_code: '3060',
    is_consolidated: true,
    is_default: false,
  };

  const rates: FxRateRecord[] = [
    {
      id: 'usd_close',
      business_id: 'biz_1',
      base_currency: 'USD',
      quote_currency: 'KES',
      rate_micros: 130 * RATE_MICROS_SCALE,
      rate_type: 'CLOSING',
      effective_from: '2026-02-01',
      effective_to: null,
      verification_status: 'VERIFIED',
    },
    {
      id: 'usd_avg',
      business_id: 'biz_1',
      base_currency: 'USD',
      quote_currency: 'KES',
      rate_micros: 128 * RATE_MICROS_SCALE,
      rate_type: 'AVERAGE',
      effective_from: '2026-02-01',
      effective_to: null,
      verification_status: 'VERIFIED',
    },
  ];

  const res = buildConsolidatedStatements({
    periodYm: '2026-02',
    presentationCurrency: 'KES',
    coa,
    rates,
    intercompanyEliminatedTotalMinor: 0,
    entitySlices: [
      {
        entity: parent,
        branch_ids: ['main'],
        balances: [
          { account_code: '1030', period_ym: '2026-02', debit_total_minor: 1_000_000, credit_total_minor: 0, net_balance_minor: 1_000_000 },
          { account_code: '4010', period_ym: '2026-02', debit_total_minor: 0, credit_total_minor: 1_000_000, net_balance_minor: 1_000_000 },
        ],
      },
      {
        entity: subsidiary,
        branch_ids: ['kampala'],
        balances: [
          // $100.00 (10,000 minor USD) Cash @ closing 130 = 1,300,000 minor KES
          { account_code: '1030', period_ym: '2026-02', debit_total_minor: 10_000, credit_total_minor: 0, net_balance_minor: 10_000 },
          // $100.00 (10,000 minor USD) Revenue @ average 128 = 1,280,000 minor KES
          { account_code: '4010', period_ym: '2026-02', debit_total_minor: 0, credit_total_minor: 10_000, net_balance_minor: 10_000 },
        ],
      },
    ],
  });

  assert.equal(res.entity_count, 2);
  assert.equal(res.branch_count, 2);
  // Total revenue = 1,000,000 (parent KES) + 1,280,000 (sub USD@128) = 2,280,000
  assert.equal(res.statements_minor.revenue_minor, 2_280_000);
  // Minority interest profit = 25% of 1,280,000 = 320,000
  assert.equal(res.statements_minor.minority_interest_profit_minor, 320_000);
  assert.equal(res.statements_minor.parent_attributable_profit_minor, 1_960_000);
  // Total assets = 1,000,000 + 1,300,000 = 2,300,000
  assert.equal(res.statements_minor.total_assets_minor, 2_300_000);
  // Translation reserve OCI diff on sub P&L (1,300,000 - 1,280,000) = 20,000
  assert.equal(res.statements_minor.translation_reserve_oci_minor, 20_000);
});
