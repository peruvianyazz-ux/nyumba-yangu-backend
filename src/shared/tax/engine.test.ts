import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTaxAdjustmentOrProvisionJournalInput,
  buildTaxExceptionReport,
  buildTaxReturnNettingJournalInput,
  buildWithholdingTaxJournalInput,
  calculateCorporationTaxEstimate,
  calculateTaxDocument,
  calculateTaxLine,
  calculateTurnoverTaxEstimate,
  prepareVatReturn,
  reconcileTaxLedgerVsEtims,
  resolveProductTaxRule,
  seedTaxCoaAccounts,
  type StoredTransactionTaxRecord,
  type TaxRegistryBundle,
} from './engine.ts';
import { seedExtendedAccountingCoa, type CoaAccountPostable } from '../accounting/posting.ts';
import { postJournal } from '../../../worker/modules/accounting/posting.ts';

const BIZ_ID = 'biz_tax_1';
const JUR_ID = 'jur_ke_1';

function buildFixtureRegistry(): TaxRegistryBundle {
  return {
    jurisdictions: [
      {
        id: JUR_ID,
        business_id: BIZ_ID,
        code: 'KE-MAIN',
        name: 'Kenya Jurisdiction',
        country_code: 'KE',
        currency: 'KES',
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
    ],
    tax_categories: [
      {
        id: 'cat_std',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'VAT_STD',
        name: 'Standard VAT',
        tax_family: 'VAT',
        supply_type: 'STANDARD',
        kra_tax_ty_cd: 'B',
        is_input_claimable: 1,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cat_zero',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'VAT_ZERO',
        name: 'Zero-Rated VAT',
        tax_family: 'VAT',
        supply_type: 'ZERO_RATED',
        kra_tax_ty_cd: 'C',
        is_input_claimable: 1,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cat_exempt',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'VAT_EXEMPT',
        name: 'Exempt Supply',
        tax_family: 'VAT',
        supply_type: 'EXEMPT',
        kra_tax_ty_cd: 'A',
        is_input_claimable: 0,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cat_nonvat',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'VAT_NON',
        name: 'Non-VAT',
        tax_family: 'VAT',
        supply_type: 'NON_VAT',
        kra_tax_ty_cd: 'D',
        is_input_claimable: 0,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cat_excise',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'EXCISE_BEV',
        name: 'Excise Duty Compound',
        tax_family: 'EXCISE',
        supply_type: 'STANDARD',
        kra_tax_ty_cd: 'B',
        is_input_claimable: 0,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cat_wht',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'WHT_SVC',
        name: 'Withholding Tax Services',
        tax_family: 'WHT',
        supply_type: 'NON_VAT',
        kra_tax_ty_cd: 'D',
        is_input_claimable: 0,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cat_whvat',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'WHVAT_STD',
        name: 'Withholding VAT',
        tax_family: 'WHVAT',
        supply_type: 'STANDARD',
        kra_tax_ty_cd: 'B',
        is_input_claimable: 0,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cat_tot',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'TOT_STD',
        name: 'Turnover Tax',
        tax_family: 'TOT',
        supply_type: 'NON_VAT',
        kra_tax_ty_cd: 'D',
        is_input_claimable: 0,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cat_corp',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        code: 'CORP_STD',
        name: 'Corporation Tax',
        tax_family: 'CORP_TAX',
        supply_type: 'NON_VAT',
        kra_tax_ty_cd: 'D',
        is_input_claimable: 0,
        verification_status: 'VERIFIED',
        active: 1,
      },
    ],
    tax_rates: [
      {
        id: 'rate_std_v1',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_std',
        rule_version: 'vat-v1-2025',
        rate_bps: 1600,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2025-01-01',
        effective_to: '2026-06-30',
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_std_v2',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_std',
        rule_version: 'vat-v2-2026-07',
        rate_bps: 1800,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2026-07-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_zero',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_zero',
        rule_version: 'zero-v1',
        rate_bps: 0,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_exempt',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_exempt',
        rule_version: 'exempt-v1',
        rate_bps: 0,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_nonvat',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_nonvat',
        rule_version: 'nonvat-v1',
        rate_bps: 0,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_excise',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_excise',
        rule_version: 'excise-v1',
        rate_bps: 1000,
        specific_minor_per_unit: 500,
        calculation_method: 'COMPOUND',
        compound_on_excise: 1,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_wht',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_wht',
        rule_version: 'wht-v1',
        rate_bps: 500,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_whvat',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_whvat',
        rule_version: 'whvat-v1',
        rate_bps: 200,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_tot',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_tot',
        rule_version: 'tot-v1',
        rate_bps: 150,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'rate_corp',
        business_id: BIZ_ID,
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_corp',
        rule_version: 'corp-v1',
        rate_bps: 3000,
        specific_minor_per_unit: 0,
        calculation_method: 'PERCENTAGE',
        compound_on_excise: 0,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
    ],
    product_classifications: [
      {
        id: 'cls_std_incl',
        business_id: BIZ_ID,
        branch_id: 'main',
        sku_id: 'sku_soap',
        product_name: 'Standard Soap',
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_std',
        tax_inclusive: 1,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cls_zero',
        business_id: BIZ_ID,
        branch_id: 'main',
        sku_id: 'sku_maize',
        product_name: 'Zero-Rated Maize Flour',
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_zero',
        tax_inclusive: 1,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cls_exempt',
        business_id: BIZ_ID,
        branch_id: 'main',
        sku_id: 'sku_med',
        product_name: 'Exempt Medicine',
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_exempt',
        tax_inclusive: 1,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cls_nonvat',
        business_id: BIZ_ID,
        branch_id: 'main',
        sku_id: 'sku_stamp',
        product_name: 'Non-VAT Government Stamp',
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_nonvat',
        tax_inclusive: 1,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
      {
        id: 'cls_excise',
        business_id: BIZ_ID,
        branch_id: 'main',
        sku_id: 'sku_juice',
        product_name: 'Excise Juice 1L',
        jurisdiction_id: JUR_ID,
        tax_category_id: 'cat_std',
        excise_category_id: 'cat_excise',
        wht_category_id: 'cat_wht',
        tax_inclusive: 0,
        effective_from: '2025-01-01',
        effective_to: null,
        verification_status: 'VERIFIED',
        active: 1,
      },
    ],
    exemptions: [
      {
        id: 'ex_ngo_cert',
        business_id: BIZ_ID,
        branch_id: 'main',
        jurisdiction_id: JUR_ID,
        exemption_type: 'CERTIFICATE',
        subject_id: 'cust_ngo',
        certificate_ref: 'KRA-EX-2026-099',
        exemption_rate_bps: 0,
        effective_from: '2026-01-01',
        effective_to: '2026-12-31',
        verification_status: 'VERIFIED',
        active: 1,
      },
    ],
  };
}

function createInMemoryTaxPostingDb(coa: CoaAccountPostable[]) {
  const journalEntries = new Map<string, Record<string, unknown>>();
  const journalLines: Array<Record<string, unknown>> = [];
  const accountBalances = new Map<string, Record<string, unknown>>();
  const idempotencyKeys = new Set<string>();

  function runSql(sql: string, args: unknown[]) {
    const clean = sql.replace(/\s+/g, ' ').trim();
    if (clean.startsWith('SELECT vendor_profile FROM users')) return { first: null, results: [] };
    if (clean.includes('FROM coa_accounts WHERE business_id = ?')) return { first: null, results: coa };
    if (clean.includes('FROM accounting_periods')) return { first: null, results: [] };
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
      journalEntries.set(String(id), { id, business_id, source_type, source_id, total_debit_minor, total_credit_minor, idempotency_key });
      return { meta: { changes: 1 } };
    }
    if (clean.startsWith('INSERT INTO journal_lines')) {
      const [id, journal_id, business_id, period_ym, branch_id, account_code, debit_kes, credit_kes, debit_minor, credit_minor] = args;
      journalLines.push({ id, journal_id, business_id, period_ym, branch_id, account_code, debit_kes, credit_kes, debit_minor, credit_minor });
      return { meta: { changes: 1 } };
    }
    if (clean.startsWith('INSERT INTO account_balances')) {
      const [business_id, account_code, period_ym, , , , debit_total_minor, credit_total_minor, net_balance_minor] = args;
      const key = `${String(business_id)}::${String(account_code)}::${String(period_ym)}`;
      const cur = accountBalances.get(key) || { debit_total_minor: 0, credit_total_minor: 0, net_balance_minor: 0 };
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

test('per-product classification rejects category-only inference & pins historical rule versions', () => {
  const reg = buildFixtureRegistry();

  // Unclassified SKU must surface UNCLASSIFIED_PRODUCT instead of falling back to category
  const unclassified = resolveProductTaxRule(reg, {
    businessId: BIZ_ID,
    skuId: 'sku_unmapped',
    asOfDate: '2026-03-15',
  });
  assert.ok(unclassified.issues.includes('UNCLASSIFIED_PRODUCT'));
  assert.equal(unclassified.snapshot.rate_bps, 0);
  assert.equal(unclassified.snapshot.verification_status, 'NEEDS_VERIFICATION');

  // Effective-dated lookup: 2026-03-15 resolves v1 (1600 bps), 2026-07-15 resolves v2 (1800 bps)
  const v1Resolved = resolveProductTaxRule(reg, {
    businessId: BIZ_ID,
    skuId: 'sku_soap',
    asOfDate: '2026-03-15',
  });
  assert.equal(v1Resolved.snapshot.rate_bps, 1600);
  assert.match(v1Resolved.snapshot.rule_version, /^vat-v1-2025/);

  const v2Resolved = resolveProductTaxRule(reg, {
    businessId: BIZ_ID,
    skuId: 'sku_soap',
    asOfDate: '2026-07-15',
  });
  assert.equal(v2Resolved.snapshot.rate_bps, 1800);
  assert.match(v2Resolved.snapshot.rule_version, /^vat-v2-2026-07/);

  // Historical transaction / credit note evaluated in 2026-08 with v1 pinned snapshot keeps 1600 bps
  const cnAgainstHistorical = calculateTaxLine(
    {
      sku_id: 'sku_soap',
      qty: 1,
      unit_price_minor: 11_600,
      adjustment_kind: 'CREDIT_NOTE',
      pinned_snapshot: v1Resolved.snapshot,
    },
    v2Resolved
  );
  assert.equal(cnAgainstHistorical.rate_bps, 1600);
  assert.equal(cnAgainstHistorical.taxable_minor, 10_000);
  assert.equal(cnAgainstHistorical.vat_minor, 1_600);
  assert.equal(cnAgainstHistorical.signed_vat_minor, -1_600);
});

test('calculates inclusive/exclusive minor units across standard, zero-rated, exempt, non-VAT, excise compound, WHT, WHVAT & exemptions', () => {
  const reg = buildFixtureRegistry();

  // 1. Tax-inclusive Standard VAT: KES 116.00 (11,600 minor) => 10,000 taxable + 1,600 VAT
  const stdIncl = calculateTaxDocument({
    registry: reg,
    businessId: BIZ_ID,
    asOfDate: '2026-03-15',
    direction: 'OUTPUT',
    lines: [{ sku_id: 'sku_soap', qty: 1, unit_price_minor: 11_600, tax_inclusive: true }],
  });
  assert.equal(stdIncl.taxable_minor, 10_000);
  assert.equal(stdIncl.vat_minor, 1_600);
  assert.equal(stdIncl.total_minor, 11_600);

  // 2. Tax-exclusive Compound Excise + VAT: 2 units * 10,000 = 20,000 net;
  // Specific excise = 2 * 500 = 1,000; Ad valorem excise = 10% * 20,000 = 2,000 => Excise = 3,000;
  // Compound VAT base = 23,000 => 16% VAT = 3,680; Total = 26,680;
  // WHT 5% on net (20,000) = 1,000; WHVAT 2% on taxable (23,000) = 460; Net payable = 25,220.
  const compoundRes = calculateTaxDocument({
    registry: reg,
    businessId: BIZ_ID,
    asOfDate: '2026-03-15',
    direction: 'INPUT',
    lines: [
      {
        sku_id: 'sku_juice',
        qty: 2,
        unit_price_minor: 10_000,
        tax_inclusive: false,
        apply_wht: true,
        apply_whvat: true,
      },
    ],
  });
  assert.equal(compoundRes.net_before_tax_minor, 20_000);
  assert.equal(compoundRes.excise_duty_minor, 3_000);
  assert.equal(compoundRes.taxable_minor, 23_000);
  assert.equal(compoundRes.vat_minor, 3_680);
  assert.equal(compoundRes.claimable_input_vat_minor, 3_680);
  assert.equal(compoundRes.wht_minor, 1_000);
  assert.equal(compoundRes.whvat_minor, 460);
  assert.equal(compoundRes.total_minor, 26_680);
  assert.equal(compoundRes.net_payable_after_withholding_minor, 25_220);

  // 3. Certificate exemption overrides standard VAT down to 0% EXEMPT
  const exemptRes = calculateTaxDocument({
    registry: reg,
    businessId: BIZ_ID,
    asOfDate: '2026-03-15',
    certificateRef: 'KRA-EX-2026-099',
    lines: [{ sku_id: 'sku_soap', qty: 1, unit_price_minor: 10_000, tax_inclusive: false }],
  });
  assert.equal(exemptRes.vat_minor, 0);
  assert.equal(exemptRes.lines[0].supply_type, 'EXEMPT');
  assert.equal(exemptRes.total_minor, 10_000);

  // 4. Input VAT on EXEMPT SKU is non-claimable
  const inputExempt = calculateTaxDocument({
    registry: reg,
    businessId: BIZ_ID,
    asOfDate: '2026-03-15',
    direction: 'INPUT',
    lines: [
      { sku_id: 'sku_med', qty: 1, unit_price_minor: 5_000 },
      { sku_id: 'sku_maize', qty: 1, unit_price_minor: 4_000 },
      { sku_id: 'sku_stamp', qty: 1, unit_price_minor: 1_000 },
    ],
  });
  assert.equal(inputExempt.vat_minor, 0);
  assert.equal(inputExempt.claimable_input_vat_minor, 0);
  assert.equal(inputExempt.total_minor, 10_000);

  // 5. Turnover Tax & Corporation Tax estimates from DB effective-dated rules
  const totRate = reg.tax_rates.find((r) => r.id === 'rate_tot')!;
  const totEst = calculateTurnoverTaxEstimate({
    grossTurnoverMinor: 1_000_000,
    exemptTurnoverMinor: 200_000,
    totRateRule: totRate,
  });
  assert.equal(totEst.eligible_turnover_minor, 800_000);
  assert.equal(totEst.turnover_tax_minor, 12_000); // 1.5% of 800,000

  const corpRate = reg.tax_rates.find((r) => r.id === 'rate_corp')!;
  const corpEst = calculateCorporationTaxEstimate({
    accountingProfitMinor: 500_000,
    nonDeductibleExpensesMinor: 50_000,
    capitalAllowancesMinor: 100_000,
    taxLossBroughtForwardMinor: 50_000,
    installmentTaxPaidMinor: 30_000,
    corpTaxRateRule: corpRate,
  });
  assert.equal(corpEst.taxable_profit_minor, 400_000);
  assert.equal(corpEst.gross_corp_tax_minor, 120_000); // 30% of 400,000
  assert.equal(corpEst.net_corp_tax_payable_minor, 90_000);
});

test('VAT return preparation, eTIMS reconciliation, and exception reports work deterministically', () => {
  const reg = buildFixtureRegistry();
  const baseSnap = resolveProductTaxRule(reg, {
    businessId: BIZ_ID,
    skuId: 'sku_soap',
    asOfDate: '2026-03-15',
  }).snapshot;

  const records: StoredTransactionTaxRecord[] = [
    {
      id: 'tx1',
      business_id: BIZ_ID,
      branch_id: 'main',
      tx_date: '2026-03-10',
      period_ym: '2026-03',
      direction: 'OUTPUT',
      doc_type: 'POS_SALE',
      source_type: 'POS_SALE',
      source_id: 'sale_1',
      sku_id: 'sku_soap',
      counterparty_pin: 'P051234567A',
      etims_invc_no: '101',
      jurisdiction_id: JUR_ID,
      tax_category_id: 'cat_std',
      tax_rate_id: 'rate_std_v1',
      classification_id: 'cls_std_incl',
      rule_version: baseSnap.rule_version,
      supply_type: 'STANDARD',
      tax_inclusive: 1,
      rate_bps: 1600,
      excise_rate_bps: 0,
      taxable_minor: 100_000,
      tax_minor: 16_000,
      claimable_input_vat_minor: 0,
      non_claimable_input_vat_minor: 0,
      excise_minor: 0,
      wht_minor: 0,
      whvat_minor: 2_000,
      total_minor: 116_000,
      verification_status: 'VERIFIED',
      snapshot_json: JSON.stringify(baseSnap),
      created_at: '2026-03-10T10:00:00Z',
    },
    {
      id: 'tx2',
      business_id: BIZ_ID,
      branch_id: 'main',
      tx_date: '2026-03-12',
      period_ym: '2026-03',
      direction: 'OUTPUT',
      doc_type: 'CREDIT_NOTE',
      source_type: 'CREDIT_NOTE',
      source_id: 'cn_1',
      sku_id: 'sku_soap',
      etims_invc_no: '102',
      jurisdiction_id: JUR_ID,
      tax_category_id: 'cat_std',
      tax_rate_id: 'rate_std_v1',
      classification_id: 'cls_std_incl',
      rule_version: baseSnap.rule_version,
      supply_type: 'STANDARD',
      tax_inclusive: 1,
      rate_bps: 1600,
      excise_rate_bps: 0,
      taxable_minor: 20_000,
      tax_minor: 3_200,
      claimable_input_vat_minor: 0,
      non_claimable_input_vat_minor: 0,
      excise_minor: 0,
      wht_minor: 0,
      whvat_minor: 0,
      total_minor: 23_200,
      verification_status: 'VERIFIED',
      snapshot_json: JSON.stringify(baseSnap),
      created_at: '2026-03-12T10:00:00Z',
    },
    {
      id: 'tx3',
      business_id: BIZ_ID,
      branch_id: 'main',
      tx_date: '2026-03-14',
      period_ym: '2026-03',
      direction: 'INPUT',
      doc_type: 'BILL',
      source_type: 'BILL',
      source_id: 'bill_1',
      sku_id: 'sku_soap',
      counterparty_pin: '', // Missing PIN triggers exception
      etims_invc_no: null,  // Missing eTIMS invoice triggers exception
      jurisdiction_id: JUR_ID,
      tax_category_id: 'cat_std',
      tax_rate_id: 'rate_std_v1',
      classification_id: 'cls_std_incl',
      rule_version: baseSnap.rule_version,
      supply_type: 'STANDARD',
      tax_inclusive: 1,
      rate_bps: 1600,
      excise_rate_bps: 0,
      taxable_minor: 50_000,
      tax_minor: 8_000,
      claimable_input_vat_minor: 8_000,
      non_claimable_input_vat_minor: 0,
      excise_minor: 0,
      wht_minor: 0,
      whvat_minor: 0,
      total_minor: 58_000,
      verification_status: 'NEEDS_VERIFICATION',
      snapshot_json: JSON.stringify(baseSnap),
      created_at: '2026-03-14T10:00:00Z',
    },
  ];

  const vatReturn = prepareVatReturn({
    periodYm: '2026-03',
    jurisdictionId: JUR_ID,
    records,
  });
  assert.equal(vatReturn.net_output_vat_minor, 12_800); // 16,000 - 3,200
  assert.equal(vatReturn.input_vat_claimable_minor, 8_000);
  assert.equal(vatReturn.whvat_credit_minor, 2_000);
  assert.equal(vatReturn.net_vat_payable_minor, 2_800); // 12,800 - 8,000 - 2,000

  const recon = reconcileTaxLedgerVsEtims({
    periodYm: '2026-03',
    ledgerRows: [
      { source_id: 'sale_1', tx_date: '2026-03-10', doc_type: 'POS_SALE', taxable_minor: 100_000, tax_minor: 16_000, total_minor: 116_000 },
      { source_id: 'cn_1', tx_date: '2026-03-12', doc_type: 'CREDIT_NOTE', taxable_minor: 20_000, tax_minor: 3_200, total_minor: 23_200 },
    ],
    etimsRows: [
      { receipt_id: 'sale_1', invc_no: 101, rcpt_ty_cd: 'S', status: 'CONFIRMED', tot_taxbl_minor: 100_000, tot_tax_minor: 16_000, tot_amt_minor: 116_000 },
      { receipt_id: 'cn_1', invc_no: 102, rcpt_ty_cd: 'R', status: 'CONFIRMED', tot_taxbl_minor: 20_000, tot_tax_minor: 2_000, tot_amt_minor: 22_000 },
    ],
  });
  assert.equal(recon.matched_count, 1);
  assert.equal(recon.mismatch_count, 1);
  assert.equal(recon.variance_minor, -1_200); // -3,200 ledger vs -2,000 etims

  const excReport = buildTaxExceptionReport({
    periodYm: '2026-03',
    asOfDate: '2026-03-20',
    skus: [
      { id: 'sku_soap', sku_code: 'SP1', name: 'Standard Soap' },
      { id: 'sku_missing', sku_code: 'MS1', name: 'Unclassified Item' },
    ],
    classifications: reg.product_classifications,
    exemptions: reg.exemptions,
    records,
  });
  assert.equal(excReport.by_code.UNCLASSIFIED_PRODUCT, 1);
  assert.equal(excReport.by_code.UNVERIFIED_RULE_USED, 1);
  assert.equal(excReport.by_code.MISSING_KRA_PIN, 1);
  assert.equal(excReport.by_code.MISSING_ETIMS_INVOICE, 1);
});

test('tax settlement, WHT/WHVAT, and tax adjustment journals post balanced integer minor-unit lines idempotently', async () => {
  const coa: CoaAccountPostable[] = [
    ...seedExtendedAccountingCoa(BIZ_ID, 'Retail'),
    ...seedTaxCoaAccounts(BIZ_ID),
  ];
  const db = createInMemoryTaxPostingDb(coa);

  const settlementInput = buildTaxReturnNettingJournalInput({
    journalId: 'jrn_vat_202603',
    businessId: BIZ_ID,
    entryDate: '2026-03-31',
    vatReturnId: 'vatr_1',
    periodYm: '2026-03',
    netOutputVatMinor: 12_800,
    claimableInputVatMinor: 8_000,
    whvatCreditMinor: 2_000,
    createdBy: 'tester',
  });
  const postedSettlement = await postJournal(
    db as unknown as Parameters<typeof postJournal>[0],
    settlementInput,
    'idem_vat_net_1'
  );
  assert.equal(postedSettlement.total_debit_minor, 12_800);
  assert.equal(postedSettlement.total_credit_minor, 12_800);

  const whtInput = buildWithholdingTaxJournalInput({
    journalId: 'jrn_wht_1',
    businessId: BIZ_ID,
    entryDate: '2026-03-15',
    sourceId: 'bill_1',
    role: 'WITHHELD_FROM_SUPPLIER',
    whtMinor: 1_000,
    whvatMinor: 460,
    createdBy: 'tester',
  });
  const postedWht = await postJournal(
    db as unknown as Parameters<typeof postJournal>[0],
    whtInput,
    'idem_wht_1'
  );
  assert.equal(postedWht.total_debit_minor, 1_460);
  assert.equal(postedWht.total_credit_minor, 1_460);

  const exciseInput = buildTaxAdjustmentOrProvisionJournalInput({
    journalId: 'jrn_excise_1',
    businessId: BIZ_ID,
    entryDate: '2026-03-15',
    sourceId: 'tx_juice_1',
    kind: 'EXCISE_DUTY',
    taxMinor: 3_000,
    createdBy: 'tester',
  });
  const postedExcise = await postJournal(
    db as unknown as Parameters<typeof postJournal>[0],
    exciseInput,
    'idem_excise_1'
  );
  assert.equal(postedExcise.total_debit_minor, 3_000);
  assert.equal(postedExcise.total_credit_minor, 3_000);

  // Duplicate idempotency key must reject
  await assert.rejects(
    () =>
      postJournal(
        db as unknown as Parameters<typeof postJournal>[0],
        exciseInput,
        'idem_excise_1'
      ),
    /DUPLICATE_IDEMPOTENCY_KEY|Duplicate/i
  );
});
