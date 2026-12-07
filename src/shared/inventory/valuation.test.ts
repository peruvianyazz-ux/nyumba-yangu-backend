import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CONSIGNMENT_OUT_ASSET_CODE,
  CONSIGNOR_PAYABLE_CODE,
  GOODS_IN_TRANSIT_CODE,
  INVENTORY_GAIN_RECOVERY_CODE,
  INVENTORY_IMPAIRMENT_EXPENSE_CODE,
  INVENTORY_WRITEDOWN_EXPENSE_CODE,
  JournalPostingError,
  LANDED_COST_CLEARING_CODE,
  OWNER_CAPITAL_CODE,
  prepareJournalPosting,
  PURCHASE_PRICE_VARIANCE_CODE,
  seedExtendedAccountingCoa,
  type CoaAccountPostable,
} from '../accounting/posting.ts';
import { postJournal } from '../../../worker/modules/accounting/posting.ts';
import {
  allocateIntegerByWeights,
  allocateLandedCosts,
  applyImpairmentToState,
  applyIssueToValuationState,
  applyNrvWriteDownToState,
  applyReceiptToValuationState,
  applyStockAdjustmentToState,
  buildConsignmentInSaleJournalInput,
  buildConsignmentOutDispatchJournalInput,
  buildConsignmentOutReturnJournalInput,
  buildConsignmentOutSaleJournalInput,
  buildGoodsInTransitDispatchJournalInput,
  buildGoodsInTransitReceiveJournalInput,
  buildPurchasePriceVarianceJournalInput,
  buildValuationPolicyChange,
  computePurchasePriceVariance,
  createEmptySkuValuationState,
  INVENTORY_VALUATION_METHODS,
  InventoryValuationError,
  resolveEffectiveStandardCost,
  resolveEffectiveValuationPolicy,
  simulateValuationDataset,
  type InventoryValuationPolicyRecord,
  type StandardCostRuleRecord,
  type ValuationSimulationEvent,
} from './valuation.ts';

function createInMemoryPostingDb(coa: CoaAccountPostable[]) {
  const journalEntries = new Map<string, Record<string, unknown>>();
  const journalLines: Array<Record<string, unknown>> = [];
  const accountBalances = new Map<string, Record<string, unknown>>();
  const idempotencyKeys = new Set<string>();

  function runSql(sql: string, args: unknown[]) {
    const clean = sql.replace(/\s+/g, ' ').trim();

    if (clean.startsWith('SELECT vendor_profile FROM users')) {
      return { first: null, results: [] };
    }
    if (clean.includes('FROM coa_accounts WHERE business_id = ?')) {
      return { first: null, results: coa };
    }
    if (clean.includes('FROM accounting_periods WHERE business_id = ? AND period_ym = ?')) {
      return { first: null, results: [] };
    }
    if (clean.includes('FROM journal_entries WHERE business_id = ? AND idempotency_key = ?')) {
      const biz = String(args[0]);
      const idem = String(args[1]);
      for (const row of journalEntries.values()) {
        if (row.business_id === biz && row.idempotency_key === idem) {
          return { first: { id: row.id }, results: [] };
        }
      }
      return { first: null, results: [] };
    }
    if (clean.startsWith('INSERT INTO journal_entries')) {
      const [
        id,
        business_id,
        legal_entity_id,
        branch_id,
        entry_date,
        period_ym,
        source_type,
        source_id,
        memo,
        currency,
        fx_rate,
        total_debit_kes,
        total_credit_kes,
        total_debit_minor,
        total_credit_minor,
        idempotency_key,
      ] = args;
      const idemKey = `${String(business_id)}::${String(idempotency_key)}`;
      if (idempotencyKeys.has(idemKey)) {
        throw new Error('UNIQUE constraint failed: journal_entries.business_id, journal_entries.idempotency_key');
      }
      idempotencyKeys.add(idemKey);
      journalEntries.set(String(id), {
        id,
        business_id,
        legal_entity_id,
        branch_id,
        entry_date,
        period_ym,
        source_type,
        source_id,
        memo,
        currency,
        fx_rate,
        total_debit_kes,
        total_credit_kes,
        total_debit_minor,
        total_credit_minor,
        idempotency_key,
      });
      return { first: null, results: [] };
    }
    if (clean.startsWith('INSERT INTO journal_lines')) {
      const [
        line_id,
        journal_id,
        business_id,
        period_ym,
        branch_id,
        account_code,
        debit_kes,
        credit_kes,
        debit_minor,
        credit_minor,
        line_memo,
        dimension_tag,
      ] = args;
      journalLines.push({
        id: line_id,
        journal_id,
        business_id,
        period_ym,
        branch_id,
        account_code,
        debit_kes,
        credit_kes,
        debit_minor,
        credit_minor,
        line_memo,
        dimension_tag,
      });
      return { first: null, results: [] };
    }
    if (clean.startsWith('INSERT INTO account_balances')) {
      const [
        business_id,
        account_code,
        period_ym,
        _dKes,
        _cKes,
        _nKes,
        debit_minor,
        credit_minor,
        net_minor,
      ] = args;
      const key = `${String(business_id)}::${String(account_code)}::${String(period_ym)}`;
      const existing = accountBalances.get(key) || {
        business_id,
        account_code,
        period_ym,
        debit_total_minor: 0,
        credit_total_minor: 0,
        net_balance_minor: 0,
      };
      accountBalances.set(key, {
        ...existing,
        debit_total_minor: Number(existing.debit_total_minor) + Number(debit_minor),
        credit_total_minor: Number(existing.credit_total_minor) + Number(credit_minor),
        net_balance_minor: Number(existing.net_balance_minor) + Number(net_minor),
      });
      return { first: null, results: [] };
    }
    return { first: null, results: [] };
  }

  const db = {
    prepare(sql: string) {
      let bound: unknown[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          bound = args;
          return stmt;
        },
        async first<T>() {
          return runSql(sql, bound).first as T | null;
        },
        async all<T>() {
          return { results: runSql(sql, bound).results as T[] };
        },
        async run() {
          runSql(sql, bound);
          return { success: true };
        },
      };
      return stmt;
    },
    async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
      const out = [];
      for (const s of stmts) {
        out.push(await s.run());
      }
      return out;
    },
  };

  return {
    db: db as unknown as Parameters<typeof postJournal>[0],
    journalEntries,
    journalLines,
    accountBalances,
  };
}

// Fixed comparative dataset shared across all 5 inventory valuation methods:
// R1: 3 units @ KES 100.00 (10_000 minor) on LOT-A -> total 30_000 minor
// R2: 4 units @ KES 133.33 (13_333 minor) on LOT-B -> total 53_332 minor
// I1: 2 units (LOT-B for Specific ID)
// R3: 3 units @ KES 150.00 (15_000 minor) on LOT-C -> total 45_000 minor
// I2: 4 units (LOT-C x2 + LOT-A x2; Specific ID targets LOT-C for 3? Let's issue 3 from LOT-C so Specific ID stays clean!)
const FIXED_DATASET_EVENTS: readonly ValuationSimulationEvent[] = [
  {
    kind: 'RECEIPT',
    id: 'rcpt_1',
    date: '2026-03-01',
    qty: 3,
    unit_cost_minor: 10_000,
    lot_or_serial: 'LOT-A',
  },
  {
    kind: 'RECEIPT',
    id: 'rcpt_2',
    date: '2026-03-05',
    qty: 4,
    unit_cost_minor: 13_333,
    lot_or_serial: 'LOT-B',
  },
  {
    kind: 'ISSUE',
    id: 'iss_1',
    date: '2026-03-10',
    qty: 2,
    lot_or_serial: 'LOT-B',
  },
  {
    kind: 'RECEIPT',
    id: 'rcpt_3',
    date: '2026-03-15',
    qty: 3,
    unit_cost_minor: 15_000,
    lot_or_serial: 'LOT-C',
  },
  {
    kind: 'ISSUE',
    id: 'iss_2',
    date: '2026-03-20',
    qty: 3,
    lot_or_serial: 'LOT-C',
  },
];

test('compares FIFO, WEIGHTED_AVERAGE, MOVING_AVERAGE, SPECIFIC_IDENTIFICATION, and STANDARD_COST on one fixed dataset', () => {
  const coa = seedExtendedAccountingCoa('biz_cmp', 'Retail');
  const results = Object.fromEntries(
    INVENTORY_VALUATION_METHODS.map((method) => [
      method,
      simulateValuationDataset({
        business_id: 'biz_cmp',
        sku_id: 'SKU-RICE-5KG',
        category: 'Grains',
        method,
        standard_cost_minor: method === 'STANDARD_COST' ? 11_000 : null,
        events: FIXED_DATASET_EVENTS,
      }),
    ])
  );

  // Total purchased = 30_000 + 53_332 + 45_000 = 128_332 minor across 10 units; total issued = 5 units; ending qty = 5 units
  for (const method of INVENTORY_VALUATION_METHODS) {
    const r = results[method];
    assert.equal(r.ending_qty, 5);
    assert.equal(r.total_receipts_actual_minor, 128_332);
    assert.equal(r.journals.length, 5);
    for (const j of r.journals) {
      assert.equal(j.total_debit_kes, j.total_credit_kes);
    }
  }

  // 1. FIFO: consumes LOT-A (3*10000 = 30000) then 2 from LOT-B (2*13333 = 26666)
  // COGS = 20_000 (iss_1) + (10_000 + 26_666) (iss_2) = 56_666; Ending = 2*13_333 + 3*15_000 = 71_666
  assert.equal(results.FIFO.total_cogs_minor, 56_666);
  assert.equal(results.FIFO.ending_value_minor, 71_666);
  assert.equal(
    results.FIFO.total_cogs_minor + results.FIFO.ending_value_minor,
    results.FIFO.total_receipts_actual_minor
  );

  // 2. SPECIFIC_IDENTIFICATION: issues LOT-B x2 (26_666) then LOT-C x3 (45_000) -> COGS = 71_666; Ending = LOT-A x3 + LOT-B x2 = 56_666
  assert.equal(results.SPECIFIC_IDENTIFICATION.total_cogs_minor, 71_666);
  assert.equal(results.SPECIFIC_IDENTIFICATION.ending_value_minor, 56_666);
  assert.equal(
    results.SPECIFIC_IDENTIFICATION.total_cogs_minor +
      results.SPECIFIC_IDENTIFICATION.ending_value_minor,
    results.SPECIFIC_IDENTIFICATION.total_receipts_actual_minor
  );

  // 3. WEIGHTED_AVERAGE (default using existing computeWeightedAverageCost KES round2):
  // After R1+R2: (3*100 + 4*133.33)/7 = 119.0457 -> 119.05 KES (11_905 minor); I1 = 2*11905 = 23_810
  // R3: avg becomes computeWeightedAverageCost(5, 119.05, 3, 150) = 1045.25 / 8 = 130.65625 -> 130.66 KES (13_066 minor); I2 = 3*13066 = 39_198
  assert.equal(results.WEIGHTED_AVERAGE.total_cogs_minor, 23_810 + 39_198);
  assert.equal(
    results.WEIGHTED_AVERAGE.total_cogs_minor + results.WEIGHTED_AVERAGE.ending_value_minor,
    results.WEIGHTED_AVERAGE.total_receipts_actual_minor
  );

  // 4. MOVING_AVERAGE (exact minor-unit pool average):
  // Pool after R1+R2: 83_332 / 7 -> 11_905 -> I1 = 23_810 -> Pool = 59_522 across 5 units
  // Pool after R3: 59_522 + 45_000 = 104_522 across 8 units -> round(104522/8) = 13_065 minor -> I2 = 3*13065 = 39_195
  assert.equal(results.MOVING_AVERAGE.total_cogs_minor, 23_810 + 39_195);
  assert.equal(results.MOVING_AVERAGE.ending_value_minor, 128_332 - (23_810 + 39_195));
  assert.notEqual(
    results.MOVING_AVERAGE.total_cogs_minor,
    results.WEIGHTED_AVERAGE.total_cogs_minor
  );

  // 5. STANDARD_COST (std = 11_000 minor/unit):
  // Standard value of 10 units = 110_000; PPV = 128_332 - 110_000 = 18_332 minor
  // COGS = 5 * 11_000 = 55_000 minor; Ending = 5 * 11_000 = 55_000 minor
  assert.equal(results.STANDARD_COST.total_cogs_minor, 55_000);
  assert.equal(results.STANDARD_COST.ending_value_minor, 55_000);
  assert.equal(results.STANDARD_COST.total_ppv_minor, 18_332);
  assert.equal(
    results.STANDARD_COST.total_cogs_minor +
      results.STANDARD_COST.ending_value_minor +
      results.STANDARD_COST.total_ppv_minor,
    results.STANDARD_COST.total_receipts_actual_minor
  );

  // Verify COA compatibility via prepareJournalPosting on a direct receipt under Standard Cost
  const stdState = createEmptySkuValuationState({
    business_id: 'biz_cmp',
    sku_id: 'SKU-STD',
    method: 'STANDARD_COST',
    standard_cost_minor: 11_000,
  });
  const stdRcpt = applyReceiptToValuationState(stdState, {
    receipt_id: 'rcpt_std_1',
    receipt_date: '2026-03-05',
    qty: 4,
    unit_cost_minor: 13_333,
  });
  const prepared = prepareJournalPosting({
    input: stdRcpt.journal_input,
    idempotencyKey: 'idem_std_1',
    coa,
    duplicateKeyExists: false,
  });
  assert.equal(prepared.total_debit_minor, 53_332);
  assert.equal(prepared.total_credit_minor, 53_332);
});

test('resolves effective-dated business and category valuation policies with audit record', () => {
  const defaultRes = resolveEffectiveValuationPolicy([], {
    business_id: 'biz_1',
    category: 'Dairy',
    as_of_date: '2026-03-01',
  });
  assert.equal(defaultRes.method, 'WEIGHTED_AVERAGE');
  assert.equal(defaultRes.scope, 'SYSTEM_DEFAULT');

  const seedBizPolicy: InventoryValuationPolicyRecord = {
    id: 'ivp_biz_1',
    business_id: 'biz_1',
    category: '*',
    method: 'WEIGHTED_AVERAGE',
    effective_from: '2025-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
    reason: 'Initial default',
    created_by: 'owner_1',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
  };

  const { policy: dairyFifo, audit: dairyAudit } = buildValuationPolicyChange({
    business_id: 'biz_1',
    category: 'Dairy',
    new_method: 'FIFO',
    effective_from: '2026-02-01',
    existing_policies: [seedBizPolicy],
    reason: 'Perishable cold-chain FEFO/FIFO compliance',
    changed_by: 'acct_1',
  });

  assert.equal(dairyAudit.previous_method, 'WEIGHTED_AVERAGE');
  assert.equal(dairyAudit.new_method, 'FIFO');
  assert.equal(dairyAudit.effective_from, '2026-02-01');
  assert.equal(dairyPolicyScope(seedBizPolicy, dairyFifo, 'Dairy', '2026-01-31'), 'WEIGHTED_AVERAGE');
  assert.equal(dairyPolicyScope(seedBizPolicy, dairyFifo, 'Dairy', '2026-02-01'), 'FIFO');
  assert.equal(dairyPolicyScope(seedBizPolicy, dairyFifo, 'Electronics', '2026-02-15'), 'WEIGHTED_AVERAGE');

  assert.throws(
    () =>
      buildValuationPolicyChange({
        business_id: 'biz_1',
        category: 'Dairy',
        new_method: 'FIFO',
        effective_from: '2026-03-01',
        reason: '   ',
        changed_by: 'acct_1',
      }),
    (err: unknown) => err instanceof InventoryValuationError && err.code === 'MISSING_REASON'
  );

  // Standard cost effective-date resolution
  const stdRules: StandardCostRuleRecord[] = [
    {
      id: 'isc_1',
      business_id: 'biz_1',
      sku_id: 'SKU-1',
      standard_cost_minor: 9_500,
      effective_from: '2026-01-01',
      effective_to: '2026-02-28',
      verification_status: 'NEEDS_VERIFICATION',
      created_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'isc_2',
      business_id: 'biz_1',
      sku_id: 'SKU-1',
      standard_cost_minor: 10_250,
      effective_from: '2026-03-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      created_at: '2026-03-01T00:00:00Z',
    },
  ];
  assert.equal(
    resolveEffectiveStandardCost(stdRules, {
      business_id: 'biz_1',
      sku_id: 'SKU-1',
      as_of_date: '2026-02-15',
    })?.standard_cost_minor,
    9_500
  );
  assert.equal(
    resolveEffectiveStandardCost(stdRules, {
      business_id: 'biz_1',
      sku_id: 'SKU-1',
      as_of_date: '2026-03-01',
    })?.standard_cost_minor,
    10_250
  );
});

function dairyPolicyScope(
  p1: InventoryValuationPolicyRecord,
  p2: InventoryValuationPolicyRecord,
  category: string,
  date: string
) {
  return resolveEffectiveValuationPolicy([p1, p2], {
    business_id: 'biz_1',
    category,
    as_of_date: date,
  }).method;
}

test('allocates landed costs (freight, customs, handling) exact to the minor unit and routes standard-cost add-ons to PPV', () => {
  const shares = allocateIntegerByWeights(1_000, [1, 1, 1]);
  assert.equal(shares.reduce((s, x) => s + x, 0), 1_000);
  assert.deepEqual(shares, [334, 333, 333]);

  const alloc = allocateLandedCosts({
    allocation_id: 'lnd_101',
    business_id: 'biz_1',
    allocation_date: '2026-03-10',
    basis: 'VALUE',
    freight_minor: 15_001,
    customs_minor: 27_503,
    handling_minor: 5_000,
    lines: [
      { line_id: 'ln_1', sku_id: 'SKU-A', qty: 10, base_value_minor: 100_000 },
      { line_id: 'ln_2', sku_id: 'SKU-B', qty: 5, base_value_minor: 50_000 },
      {
        line_id: 'ln_3',
        sku_id: 'SKU-STD',
        qty: 5,
        base_value_minor: 50_000,
        is_standard_cost: true,
        standard_cost_minor: 10_000,
      },
    ],
  });

  const sumF = alloc.lines.reduce((s, l) => s + l.allocated_freight_minor, 0);
  const sumC = alloc.lines.reduce((s, l) => s + l.allocated_customs_minor, 0);
  const sumH = alloc.lines.reduce((s, l) => s + l.allocated_handling_minor, 0);
  assert.equal(sumF, 15_001);
  assert.equal(sumC, 27_503);
  assert.equal(sumH, 5_000);
  assert.equal(alloc.total_landed_minor, 47_504);
  assert.equal(
    alloc.inventory_capitalized_minor + alloc.ppv_total_minor,
    alloc.total_landed_minor
  );
  // SKU-STD carrying value stays at 50_000 minor; its landed portion went to PPV (5110)
  const stdLine = alloc.lines.find((l) => l.sku_id === 'SKU-STD')!;
  assert.equal(stdLine.new_total_value_minor, 50_000);
  assert.equal(stdLine.ppv_minor, stdLine.allocated_total_minor);

  // Verify balanced journal lines
  const invDebit = alloc.journal_input.lines
    .filter((l) => l.account_code === '1300')
    .reduce((s, l) => s + (l.debit_minor || 0), 0);
  const ppvDebit = alloc.journal_input.lines
    .filter((l) => l.account_code === PURCHASE_PRICE_VARIANCE_CODE)
    .reduce((s, l) => s + (l.debit_minor || 0), 0);
  const clearingCredit = alloc.journal_input.lines
    .filter((l) => l.account_code === LANDED_COST_CLEARING_CODE)
    .reduce((s, l) => s + (l.credit_minor || 0), 0);
  assert.equal(invDebit + ppvDebit, clearingCredit);
});

test('computes PPV, NRV write-downs, and impairments with balanced journals', () => {
  const ppv = computePurchasePriceVariance({
    qty: 10,
    actual_total_minor: 95_000,
    standard_unit_cost_minor: 10_000,
  });
  assert.equal(ppv.variance_minor, -5_000);
  assert.equal(ppv.favorable, true);

  const favPpvJournal = buildPurchasePriceVarianceJournalInput({
    business_id: 'biz_1',
    entry_date: '2026-03-11',
    ppv_id: 'ppv_1',
    sku_id: 'SKU-1',
    qty: 10,
    standard_unit_cost_minor: 10_000,
    actual_total_minor: 95_000,
  });
  assert.equal(favPpvJournal.ppv_minor, -5_000);
  assert.ok(favPpvJournal.journal_input);
  assert.equal(
    favPpvJournal.journal_input.lines.find(
      (l) => l.account_code === PURCHASE_PRICE_VARIANCE_CODE
    )?.credit_minor,
    5_000
  );

  // Start FIFO SKU with 10 units @ 12_000 = 120_000 minor
  let state = createEmptySkuValuationState({
    business_id: 'biz_1',
    sku_id: 'SKU-PERISH',
    method: 'FIFO',
  });
  state = applyReceiptToValuationState(state, {
    receipt_id: 'rcpt_p1',
    receipt_date: '2026-03-01',
    qty: 10,
    unit_cost_minor: 12_000,
  }).next_state;

  // Selling price 10_500 - costs to sell 1_000 = NRV 9_500/unit -> NRV total 95_000 -> write-down 25_000 minor
  const nrvRes = applyNrvWriteDownToState(state, {
    writedown_id: 'nrv_1',
    entry_date: '2026-03-12',
    estimated_selling_price_per_unit_minor: 10_500,
    estimated_costs_to_sell_per_unit_minor: 1_000,
  });
  assert.equal(nrvRes.write_down_minor, 25_000);
  assert.equal(nrvRes.carrying_after_minor, 95_000);
  assert.equal(
    nrvRes.journal_input?.lines.find(
      (l) => l.account_code === INVENTORY_WRITEDOWN_EXPENSE_CODE
    )?.debit_minor,
    25_000
  );

  // Further water damage lowers recoverable amount to 40_000 -> impairment 55_000 minor
  const impRes = applyImpairmentToState(nrvRes.next_state, {
    impairment_id: 'imp_1',
    entry_date: '2026-03-14',
    recoverable_amount_minor: 40_000,
    reason: 'Warehouse flood damage on remaining stock',
  });
  assert.equal(impRes.impairment_minor, 55_000);
  assert.equal(impRes.carrying_after_minor, 40_000);
  assert.equal(impRes.next_state.layers[0].status, 'IMPAIRED');
  assert.equal(
    impRes.journal_input?.lines.find(
      (l) => l.account_code === INVENTORY_IMPAIRMENT_EXPENSE_CODE
    )?.debit_minor,
    55_000
  );
});

test('handles Goods in Transit (dispatch + receive with shortage), Consignment Out/In, and Stock Adjustments with reasons', () => {
  // 1. Goods in Transit dispatch + partial/shortage receipt
  const gitDisp = buildGoodsInTransitDispatchJournalInput({
    business_id: 'biz_1',
    git_id: 'git_1',
    shipment_ref: 'MSA-NBO-009',
    sku_id: 'SKU-TEA',
    dispatch_date: '2026-03-02',
    qty: 10,
    unit_cost_minor: 5_000,
    freight_minor: 6_000,
    customs_minor: 4_000,
  });
  assert.equal(gitDisp.total_transit_minor, 60_000); // 50k + 10k landed -> 6_000/unit in transit
  assert.equal(
    gitDisp.journal_input.lines.find(
      (l) => l.account_code === GOODS_IN_TRANSIT_CODE
    )?.debit_minor,
    60_000
  );

  const fifoState = createEmptySkuValuationState({
    business_id: 'biz_1',
    sku_id: 'SKU-TEA',
    method: 'FIFO',
  });
  const gitRecv = buildGoodsInTransitReceiveJournalInput({
    state: fifoState,
    git_id: 'git_1',
    shipment_ref: 'MSA-NBO-009',
    receive_date: '2026-03-06',
    qty_received: 9,
    qty_short: 1,
    transit_unit_cost_minor: 6_000,
  });
  assert.equal(gitRecv.received_value_minor, 54_000);
  assert.equal(gitRecv.shortage_loss_minor, 6_000);
  assert.equal(gitRecv.next_state.qty_on_hand, 9);
  assert.equal(
    gitRecv.journal_input.lines.find(
      (l) => l.account_code === GOODS_IN_TRANSIT_CODE
    )?.credit_minor,
    60_000
  );

  // 2. Consignment Out: dispatch 4 -> 1330 (24_000), sell 3 -> COGS 18_000, return 1 -> 1300 (6_000)
  const coutDisp = buildConsignmentOutDispatchJournalInput({
    state: gitRecv.next_state,
    consignment_id: 'cns_out_1',
    lot_ref: 'CON-OUT-1',
    dispatch_date: '2026-03-08',
    qty: 4,
  });
  assert.equal(coutDisp.transferred_value_minor, 24_000);
  assert.equal(coutDisp.next_state.qty_on_hand, 5);
  assert.equal(
    coutDisp.journal_input.lines.find(
      (l) => l.account_code === CONSIGNMENT_OUT_ASSET_CODE
    )?.debit_minor,
    24_000
  );

  const coutSale = buildConsignmentOutSaleJournalInput({
    business_id: 'biz_1',
    consignment_id: 'cns_out_1',
    lot_ref: 'CON-OUT-1',
    sale_date: '2026-03-10',
    sku_id: 'SKU-TEA',
    qty: 3,
    unit_cost_minor: 6_000,
  });
  assert.equal(coutSale.cogs_minor, 18_000);
  assert.equal(
    coutSale.journal_input.lines.find(
      (l) => l.account_code === CONSIGNMENT_OUT_ASSET_CODE
    )?.credit_minor,
    18_000
  );

  const coutRet = buildConsignmentOutReturnJournalInput({
    state: coutDisp.next_state,
    consignment_id: 'cns_out_1',
    lot_ref: 'CON-OUT-1',
    return_date: '2026-03-12',
    qty: 1,
    unit_cost_minor: 6_000,
  });
  assert.equal(coutRet.returned_value_minor, 6_000);
  assert.equal(coutRet.next_state.qty_on_hand, 6);

  // 3. Consignment In Sale: recognizes 5010 COGS and 2020 Consignor Payable (never inflates 1300)
  const cinSale = buildConsignmentInSaleJournalInput({
    business_id: 'biz_1',
    consignment_id: 'cns_in_1',
    lot_ref: 'CON-IN-1',
    sale_date: '2026-03-13',
    sku_id: 'SKU-CONSIGNOR',
    qty: 5,
    agreed_remit_unit_minor: 8_000,
  });
  assert.equal(cinSale.remit_total_minor, 40_000);
  assert.equal(
    cinSale.journal_input.lines.find(
      (l) => l.account_code === CONSIGNOR_PAYABLE_CODE
    )?.credit_minor,
    40_000
  );

  // 4. Stock Adjustments require reason_note and post to gain/loss/capital accounts
  assert.throws(
    () =>
      applyStockAdjustmentToState(coutRet.next_state, {
        adjustment_id: 'adj_bad',
        entry_date: '2026-03-15',
        qty_delta: 2,
        reason_code: 'CYCLE_COUNT_GAIN',
        reason_note: '',
      }),
    (err: unknown) => err instanceof InventoryValuationError && err.code === 'MISSING_REASON'
  );

  const gainAdj = applyStockAdjustmentToState(coutRet.next_state, {
    adjustment_id: 'adj_gain',
    entry_date: '2026-03-15',
    qty_delta: 2,
    unit_cost_minor: 6_000,
    reason_code: 'CYCLE_COUNT_GAIN',
    reason_note: 'Found 2 extra sealed tins during shelf cycle count',
  });
  assert.equal(gainAdj.adjustment_minor, 12_000);
  assert.equal(gainAdj.next_state.qty_on_hand, 8);
  assert.equal(
    gainAdj.journal_input.lines.find(
      (l) => l.account_code === INVENTORY_GAIN_RECOVERY_CODE
    )?.credit_minor,
    12_000
  );

  const openAdj = applyStockAdjustmentToState(
    createEmptySkuValuationState({
      business_id: 'biz_1',
      sku_id: 'SKU-NEW',
      method: 'WEIGHTED_AVERAGE',
    }),
    {
      adjustment_id: 'adj_open',
      entry_date: '2026-03-01',
      qty_delta: 5,
      unit_cost_minor: 4_000,
      reason_code: 'OPENING_BALANCE',
      reason_note: 'Cutover opening balance count',
    }
  );
  assert.equal(
    openAdj.journal_input.lines.find(
      (l) => l.account_code === OWNER_CAPITAL_CODE
    )?.credit_minor,
    20_000
  );
});

test('posts inventory valuation movements atomically through Worker postJournal and enforces idempotency', async () => {
  const coa = seedExtendedAccountingCoa('biz_1', 'Retail');
  const { db, journalEntries, journalLines, accountBalances } =
    createInMemoryPostingDb(coa);

  // 1. Standard Cost receipt with PPV posted through postJournal
  const stdState = createEmptySkuValuationState({
    business_id: 'biz_1',
    sku_id: 'SKU-FLOUR',
    method: 'STANDARD_COST',
    standard_cost_minor: 20_000,
  });
  const rcpt = applyReceiptToValuationState(stdState, {
    receipt_id: 'rcpt_flour_1',
    receipt_date: '2026-03-01',
    qty: 5,
    unit_cost_minor: 22_000,
  });

  const posted1 = await postJournal(db, rcpt.journal_input, 'idem_flour_rcpt_1');
  assert.equal(posted1.total_debit_minor, 110_000);
  assert.equal(posted1.total_credit_minor, 110_000);
  assert.equal(journalEntries.size, 1);
  assert.equal(journalLines.length, 3); // 1300 Dr 100k, 5110 Dr 10k, 2010 Cr 110k

  const invBal = accountBalances.get('biz_1::1300::2026-03');
  const ppvBal = accountBalances.get('biz_1::5110::2026-03');
  assert.equal(invBal?.net_balance_minor, 100_000);
  assert.equal(ppvBal?.net_balance_minor, 10_000);

  // Replay with same Idempotency-Key rejects duplicate journal creation
  await assert.rejects(
    () => postJournal(db, rcpt.journal_input, 'idem_flour_rcpt_1'),
    (err: unknown) =>
      err instanceof JournalPostingError &&
      err.code === 'DUPLICATE_IDEMPOTENCY_KEY'
  );

  // 2. Post NRV write-down through postJournal
  const nrv = applyNrvWriteDownToState(rcpt.next_state, {
    writedown_id: 'nrv_flour_1',
    entry_date: '2026-03-05',
    estimated_selling_price_per_unit_minor: 18_500,
    estimated_costs_to_sell_per_unit_minor: 500,
  });
  assert.ok(nrv.journal_input);
  await postJournal(db, nrv.journal_input, 'idem_flour_nrv_1');

  const invBalAfterNrv = accountBalances.get('biz_1::1300::2026-03');
  const nrvExpBal = accountBalances.get('biz_1::5115::2026-03');
  assert.equal(invBalAfterNrv?.net_balance_minor, 90_000);
  assert.equal(nrvExpBal?.net_balance_minor, 10_000);
});
