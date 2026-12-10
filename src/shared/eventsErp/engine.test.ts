import assert from 'node:assert/strict';
import test from 'node:test';
import type { TaxRateRuleRow } from '../migration/normalizeVendorState.ts';
import {
  buildEventExpenseJournal,
  buildEventExpenseSettlementJournal,
  buildPromoCampaignSpendJournal,
  buildQrTicketPayload,
  buildSponsorCollectionJournal,
  buildSponsorPledgeJournal,
  buildTicketOrderDeferredJournal,
  buildTicketRefundJournal,
  buildVendorContractBillJournal,
  buildVendorSettlementJournal,
  computeEventReports,
  computeTicketOrderPricingMinor,
  evaluateOfflineQrCheckIns,
  evaluateTicketSaleWindow,
  EventsErpDomainError,
  parseQrScanInput,
  resolveEffectiveEventPolicy,
} from './engine.ts';
import type {
  ErpEventRecord,
  EventBudgetLineRecord,
  EventExpenseRecord,
  EventPolicyRuleRecord,
  EventPromoCampaignRecord,
  EventQrTicketRecord,
  EventRefundRecord,
  EventSponsorRecord,
  EventTicketCategoryRecord,
  EventTicketOrderRecord,
  EventVendorRecord,
} from './types.ts';

function assertJournalBalanced(journal: ReturnType<typeof buildTicketOrderDeferredJournal>) {
  assert.ok(journal !== null);
  const sumDebit = journal.lines.reduce((s, l) => s + Number(l.debit_minor || 0), 0);
  const sumCredit = journal.lines.reduce((s, l) => s + Number(l.credit_minor || 0), 0);
  assert.ok(sumDebit > 0);
  assert.equal(sumDebit, sumCredit);
}

const SAMPLE_TAX_RULES: TaxRateRuleRow[] = [
  {
    id: 'tax_b',
    tax_ty_cd: 'B',
    rate_bps: 1600,
    effective_from: '1970-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
  {
    id: 'tax_d',
    tax_ty_cd: 'D',
    rate_bps: 0,
    effective_from: '1970-01-01',
    effective_to: null,
    verification_status: 'NEEDS_VERIFICATION',
  },
];

test('resolveEffectiveEventPolicy selects branch-specific and date-effective policy rows', () => {
  const rules: EventPolicyRuleRecord[] = [
    {
      id: 'p1',
      business_id: 'b1',
      branch_id: 'main',
      rule_key: 'DEFAULT_REFUND_FEE_BPS',
      value_int: 500,
      text_value: null,
      unit: 'bps',
      effective_from: '1970-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      notes: null,
      created_by: 'sys',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'p2',
      business_id: 'b1',
      branch_id: 'branch_msa',
      rule_key: 'DEFAULT_REFUND_FEE_BPS',
      value_int: 250,
      text_value: null,
      unit: 'bps',
      effective_from: '2026-05-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      notes: null,
      created_by: 'owner',
      created_at: '2026-05-01T00:00:00Z',
      updated_at: '2026-05-01T00:00:00Z',
    },
  ];

  const mainRes = resolveEffectiveEventPolicy(rules, {
    branch_id: 'main',
    rule_key: 'DEFAULT_REFUND_FEE_BPS',
    as_of_date: '2026-06-01',
  });
  assert.equal(mainRes?.value_int, 500);

  const msaBefore = resolveEffectiveEventPolicy(rules, {
    branch_id: 'branch_msa',
    rule_key: 'DEFAULT_REFUND_FEE_BPS',
    as_of_date: '2026-04-15',
  });
  assert.equal(msaBefore?.value_int, 500);

  const msaAfter = resolveEffectiveEventPolicy(rules, {
    branch_id: 'branch_msa',
    rule_key: 'DEFAULT_REFUND_FEE_BPS',
    as_of_date: '2026-06-01',
  });
  assert.equal(msaAfter?.value_int, 250);
  assert.equal(msaAfter?.verification_status, 'VERIFIED');
});

test('evaluateTicketSaleWindow enforces UPCOMING, OPEN, CLOSED, INACTIVE, and capacity bounds', () => {
  const baseCat = {
    active: 1,
    capacity: 50,
    sold_count: 48,
    sale_window_start: '2026-07-01T08:00:00',
    sale_window_end: '2026-07-31T23:59:59',
  };

  assert.equal(
    evaluateTicketSaleWindow(baseCat, { qty: 1, nowIso: '2026-06-25T10:00:00' }).window_status,
    'UPCOMING'
  );
  assert.equal(
    evaluateTicketSaleWindow(baseCat, { qty: 1, nowIso: '2026-08-01T00:00:01' }).window_status,
    'CLOSED'
  );
  assert.equal(
    evaluateTicketSaleWindow({ ...baseCat, active: 0 }, { qty: 1, nowIso: '2026-07-10T10:00:00' })
      .window_status,
    'INACTIVE'
  );

  const overCap = evaluateTicketSaleWindow(baseCat, { qty: 3, nowIso: '2026-07-10T10:00:00' });
  assert.equal(overCap.allowed, false);
  assert.equal(overCap.remaining, 2);

  const ok = evaluateTicketSaleWindow(baseCat, { qty: 2, nowIso: '2026-07-10T10:00:00' });
  assert.equal(ok.allowed, true);
  assert.equal(ok.window_status, 'OPEN');
});

test('computeTicketOrderPricingMinor applies promo discount and database VAT rule accurately', () => {
  // 2 tickets @ KES 1,160 inclusive = KES 2,320 = 232,000 minor; 10% discount => 208,800 total minor
  // At 16% VAT inclusive: net = 180,000 minor, tax = 28,800 minor
  const pricing = computeTicketOrderPricingMinor({
    qty: 2,
    unit_price_minor: 116_000,
    discount_bps: 1000,
    tax_ty_cd: 'B',
    tax_inclusive: true,
    tax_rules: SAMPLE_TAX_RULES,
    as_of_date: '2026-07-10',
  });

  assert.equal(pricing.gross_before_discount_minor, 232_000);
  assert.equal(pricing.discount_minor, 23_200);
  assert.equal(pricing.total_minor, 208_800);
  assert.equal(pricing.net_minor + pricing.tax_minor, pricing.total_minor);
  assert.equal(pricing.net_minor, 180_000);
  assert.equal(pricing.tax_minor, 28_800);

  assert.throws(
    () =>
      computeTicketOrderPricingMinor({
        qty: 1,
        unit_price_minor: 100_000,
        tax_ty_cd: 'Z',
        tax_inclusive: true,
        tax_rules: SAMPLE_TAX_RULES,
        as_of_date: '2026-07-10',
      }),
    EventsErpDomainError
  );
});

test('evaluateOfflineQrCheckIns validates payloads, handles idempotent replay, rejects duplicates and refunded passes', () => {
  const ticket1: EventQrTicketRecord = {
    id: 'tkt_1',
    business_id: 'b1',
    branch_id: 'main',
    event_id: 'evt_1',
    category_id: 'cat_1',
    order_id: 'ord_1',
    ticket_code: 'TKT-001',
    qr_token: 'tok_alpha_111',
    holder_name: 'Amina Wanjiku',
    holder_phone: '0712000001',
    seat_label: 'VIP-1',
    status: 'VALID',
    issued_at: '2026-07-01T10:00:00Z',
    updated_at: '2026-07-01T10:00:00Z',
  };
  const ticketRefunded: EventQrTicketRecord = {
    ...ticket1,
    id: 'tkt_2',
    ticket_code: 'TKT-002',
    qr_token: 'tok_beta_222',
    holder_name: 'Brian Ochieng',
    status: 'REFUNDED',
  };
  const ticketOtherEvent: EventQrTicketRecord = {
    ...ticket1,
    id: 'tkt_3',
    event_id: 'evt_other',
    ticket_code: 'TKT-003',
    qr_token: 'tok_gamma_333',
  };

  const payload1 = buildQrTicketPayload(ticket1);
  const parsed1 = parseQrScanInput(payload1);
  assert.equal(parsed1.event_id, 'evt_1');
  assert.equal(parsed1.ticket_code, 'TKT-001');
  assert.equal(parsed1.qr_token, 'tok_alpha_111');

  const res = evaluateOfflineQrCheckIns([ticket1, ticketRefunded, ticketOtherEvent], [
    {
      idempotency_key: 'scan_1',
      event_id: 'evt_1',
      scan_input: payload1,
      scanned_at: '2026-07-20T18:05:00Z',
      device_id: 'gate_a',
      operator_name: 'Gate 1',
    },
    // Same idempotency key in a separate batch check should be replay-safe:
    {
      idempotency_key: 'scan_2_dup',
      event_id: 'evt_1',
      scan_input: 'TKT-001',
      scanned_at: '2026-07-20T18:06:00Z',
      device_id: 'gate_b',
    },
    {
      idempotency_key: 'scan_3_ref',
      event_id: 'evt_1',
      scan_input: 'TKT-002',
      scanned_at: '2026-07-20T18:07:00Z',
      device_id: 'gate_a',
    },
    {
      idempotency_key: 'scan_4_wrong_evt',
      event_id: 'evt_1',
      scan_input: 'TKT-003',
      scanned_at: '2026-07-20T18:08:00Z',
      device_id: 'gate_a',
    },
  ]);

  assert.equal(res.results[0].outcome, 'CHECKED_IN');
  assert.equal(res.results[1].outcome, 'ALREADY_CHECKED_IN');
  assert.equal(res.results[2].outcome, 'REFUNDED');
  assert.equal(res.results[3].outcome, 'NOT_FOUND');

  // Replay scan_1 against already-checked-in state preserves idempotent CHECKED_IN
  const replay = evaluateOfflineQrCheckIns(res.updated_tickets, [
    {
      idempotency_key: 'scan_1',
      event_id: 'evt_1',
      scan_input: payload1,
      scanned_at: '2026-07-20T18:05:00Z',
      device_id: 'gate_a',
    },
  ]);
  assert.equal(replay.results[0].outcome, 'CHECKED_IN');
});

test('all event financial journals balance cleanly (deferred sales, deferred/recognized refunds, sponsors, vendors, expenses, promo)', () => {
  const jOrder = buildTicketOrderDeferredJournal({
    journal_id: 'j_ord_1',
    business_id: 'b1',
    branch_id: 'main',
    order_id: 'ord_1',
    order_no: 'EV-001',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    entry_date: '2026-07-01',
    payment_method: 'mpesa',
    defer_account_code: '2300',
    net_minor: 100_000,
    tax_minor: 16_000,
    total_minor: 116_000,
    created_by: 'u1',
  });
  assertJournalBalanced(jOrder);
  assert.ok(jOrder!.lines.some((l) => l.account_code === '1020' && l.debit_minor === 116_000));
  assert.ok(jOrder!.lines.some((l) => l.account_code === '2300' && l.credit_minor === 100_000));
  assert.ok(jOrder!.lines.some((l) => l.account_code === '2100' && l.credit_minor === 16_000));

  const jRefundDeferred = buildTicketRefundJournal({
    journal_id: 'j_ref_1',
    business_id: 'b1',
    branch_id: 'main',
    refund_id: 'ref_1',
    order_no: 'EV-001',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    refund_date: '2026-07-05',
    payment_method: 'mpesa',
    was_deferred: true,
    defer_account_code: '2300',
    net_reversed_minor: 100_000,
    tax_reversed_minor: 16_000,
    fee_retained_minor: 5_000,
    refund_minor: 111_000,
    created_by: 'u1',
  });
  assertJournalBalanced(jRefundDeferred);
  assert.ok(jRefundDeferred!.lines.some((l) => l.account_code === '2300' && l.debit_minor === 100_000));
  assert.ok(jRefundDeferred!.lines.some((l) => l.account_code === '4020' && l.credit_minor === 5_000));

  const jRefundRecognized = buildTicketRefundJournal({
    journal_id: 'j_ref_2',
    business_id: 'b1',
    branch_id: 'main',
    refund_id: 'ref_2',
    order_no: 'EV-002',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    refund_date: '2026-07-22',
    payment_method: 'cash',
    was_deferred: false,
    defer_account_code: '2300',
    net_reversed_minor: 100_000,
    tax_reversed_minor: 16_000,
    fee_retained_minor: 0,
    refund_minor: 116_000,
    created_by: 'u1',
  });
  assertJournalBalanced(jRefundRecognized);
  assert.ok(jRefundRecognized!.lines.some((l) => l.account_code === '4030' && l.debit_minor === 100_000));

  const jSponsorPledge = buildSponsorPledgeJournal({
    journal_id: 'j_sp_1',
    business_id: 'b1',
    branch_id: 'main',
    sponsor_id: 'sp_1',
    sponsor_name: 'Kili Brew',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    entry_date: '2026-07-01',
    pledged_minor: 500_000,
    defer_revenue: true,
    defer_account_code: '2300',
    created_by: 'u1',
  });
  assertJournalBalanced(jSponsorPledge);

  const jSponsorCollect = buildSponsorCollectionJournal({
    journal_id: 'j_sp_2',
    business_id: 'b1',
    branch_id: 'main',
    sponsor_id: 'sp_1',
    sponsor_name: 'Kili Brew',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    entry_date: '2026-07-04',
    amount_minor: 500_000,
    payment_method: 'bank',
    created_by: 'u1',
  });
  assertJournalBalanced(jSponsorCollect);

  const jVendorBill = buildVendorContractBillJournal({
    journal_id: 'j_vn_1',
    business_id: 'b1',
    branch_id: 'main',
    vendor_id: 'vn_1',
    vendor_name: 'Nairobi Rigging',
    service_category: 'Sound',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    entry_date: '2026-07-10',
    contracted_minor: 300_000,
    created_by: 'u1',
  });
  assertJournalBalanced(jVendorBill);

  const jVendorPay = buildVendorSettlementJournal({
    journal_id: 'j_vn_2',
    business_id: 'b1',
    branch_id: 'main',
    vendor_id: 'vn_1',
    vendor_name: 'Nairobi Rigging',
    event_id: 'evt_1',
    entry_date: '2026-07-18',
    amount_minor: 300_000,
    payment_method: 'mpesa',
    created_by: 'u1',
  });
  assertJournalBalanced(jVendorPay);

  const jExpense = buildEventExpenseJournal({
    journal_id: 'j_ex_1',
    business_id: 'b1',
    branch_id: 'main',
    expense_id: 'ex_1',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    category: 'Security',
    description: 'Gate Security Guard Shift',
    expense_date: '2026-07-19',
    net_minor: 50_000,
    input_vat_minor: 8_000,
    total_minor: 58_000,
    payment_method: 'mpesa',
    created_by: 'u1',
  });
  assertJournalBalanced(jExpense);
  assert.ok(jExpense!.lines.some((l) => l.account_code === '1350' && l.debit_minor === 8_000));

  const jPostExpense = buildEventExpenseJournal({
    journal_id: 'j_ex_post',
    business_id: 'b1',
    branch_id: 'main',
    expense_id: 'ex_post',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    category: 'Emergency Cleanup',
    description: 'Storm damage generator hire',
    expense_date: '2026-07-21',
    net_minor: 25_000,
    input_vat_minor: 0,
    total_minor: 25_000,
    payment_method: 'credit',
    expense_stage: 'POST_EVENT',
    is_unprecedented: true,
    created_by: 'u1',
  });
  assertJournalBalanced(jPostExpense);
  assert.ok(jPostExpense!.memo.includes('[Post-Event]'));
  assert.ok(jPostExpense!.memo.includes('[Unprecedented]'));
  assert.ok(jPostExpense!.lines.some((l) => l.account_code === '2010' && l.credit_minor === 25_000));

  const jSettleExpense = buildEventExpenseSettlementJournal({
    journal_id: 'j_ex_settle',
    business_id: 'b1',
    branch_id: 'main',
    expense_id: 'ex_post',
    event_id: 'evt_1',
    event_title: 'Jazz Night',
    description: 'Storm damage generator hire',
    entry_date: '2026-07-23',
    amount_minor: 25_000,
    payment_method: 'mpesa',
    created_by: 'u1',
  });
  assertJournalBalanced(jSettleExpense);
  assert.ok(jSettleExpense!.lines.some((l) => l.account_code === '2010' && l.debit_minor === 25_000));
  assert.ok(jSettleExpense!.lines.some((l) => l.account_code === '1020' && l.credit_minor === 25_000));

  const jPromo = buildPromoCampaignSpendJournal({
    journal_id: 'j_pr_1',
    business_id: 'b1',
    branch_id: 'main',
    campaign_id: 'cmp_1',
    campaign_name: 'IG Reels',
    event_id: 'evt_1',
    entry_date: '2026-07-02',
    spend_minor: 45_000,
    payment_method: 'mpesa',
    created_by: 'u1',
  });
  assertJournalBalanced(jPromo);
});

test('computeEventReports produces accurate Profitability, Ticket Sales Velocity, Sponsorship Return, and Budget Variance', () => {
  const evt: ErpEventRecord = {
    id: 'evt_1',
    business_id: 'b1',
    branch_id: 'main',
    event_code: 'EVT-101',
    title: 'Savannah Sounds',
    event_type: 'Concert',
    category: 'Music',
    venue: 'Uhuru Gardens',
    county: 'Nairobi',
    event_date: '2026-08-15',
    start_time: '16:00',
    capacity: 100,
    budget_minor: 1_000_000,
    currency: 'KES',
    consumer_published: 1,
    consumer_featured: 1,
    revenue_recognized: 1,
    recognized_at: '2026-08-15T20:00:00Z',
    status: 'COMPLETED',
    idempotency_key: 'k1',
    created_by: 'u1',
    created_at: '2026-07-01T00:00:00Z',
    updated_at: '2026-08-15T20:00:00Z',
  };

  const cat: EventTicketCategoryRecord = {
    id: 'cat_1',
    business_id: 'b1',
    branch_id: 'main',
    event_id: 'evt_1',
    code: 'VIP',
    name: 'VIP Pass',
    tier_group: 'VIP',
    price_minor: 500_000,
    capacity: 100,
    sold_count: 20,
    refunded_count: 2,
    sale_window_start: '2026-07-01T00:00:00',
    sale_window_end: '2026-08-15T23:59:59',
    tax_ty_cd: 'B',
    tax_inclusive: 1,
    sort_order: 1,
    active: 1,
    idempotency_key: 'k2',
    created_at: '2026-07-01T00:00:00Z',
    updated_at: '2026-07-01T00:00:00Z',
  };

  const orders: EventTicketOrderRecord[] = [
    {
      id: 'ord_1',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      category_id: 'cat_1',
      order_no: 'ORD-1',
      buyer_name: 'Buyer 1',
      qty: 10,
      unit_price_minor: 500_000,
      discount_minor: 0,
      net_minor: 4_310_345,
      tax_minor: 689_655,
      total_minor: 5_000_000,
      refunded_minor: 0,
      refunded_qty: 0,
      tax_ty_cd: 'B',
      payment_method: 'mpesa',
      promo_campaign_id: 'cmp_1',
      promo_code: 'VIP10',
      deferred_status: 'RECOGNIZED',
      order_date: '2026-07-10',
      status: 'PAID',
      idempotency_key: 'k3',
      created_by: 'u1',
      created_at: '2026-07-10T10:00:00Z',
      updated_at: '2026-08-15T20:00:00Z',
    },
    {
      id: 'ord_2',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      category_id: 'cat_1',
      order_no: 'ORD-2',
      buyer_name: 'Buyer 2',
      qty: 12,
      unit_price_minor: 500_000,
      discount_minor: 0,
      net_minor: 5_172_414,
      tax_minor: 827_586,
      total_minor: 6_000_000,
      refunded_minor: 1_000_000,
      refunded_qty: 2,
      tax_ty_cd: 'B',
      payment_method: 'mpesa',
      deferred_status: 'RECOGNIZED',
      order_date: '2026-07-12',
      status: 'PARTIALLY_REFUNDED',
      idempotency_key: 'k4',
      created_by: 'u1',
      created_at: '2026-07-12T10:00:00Z',
      updated_at: '2026-08-15T20:00:00Z',
    },
  ];

  const refunds: EventRefundRecord[] = [
    {
      id: 'ref_1',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      order_id: 'ord_2',
      qty_refunded: 2,
      net_reversed_minor: 862_069,
      tax_reversed_minor: 137_931,
      fee_retained_minor: 0,
      refund_minor: 1_000_000,
      payment_method: 'mpesa',
      reason: 'Schedule conflict',
      refund_date: '2026-07-14',
      was_deferred: 1,
      idempotency_key: 'k5',
      created_by: 'u1',
      created_at: '2026-07-14T10:00:00Z',
    },
  ];

  const campaigns: EventPromoCampaignRecord[] = [
    {
      id: 'cmp_1',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      campaign_name: 'Featured Boost',
      channel: 'Consumer App',
      promo_code: 'VIP10',
      discount_bps: 0,
      budget_minor: 200_000,
      spend_minor: 100_000,
      boost_requested: 1,
      boost_fee_minor: 100_000,
      boost_status: 'FEATURED',
      clicks: 250,
      attributed_orders: 1,
      attributed_revenue_minor: 5_000_000,
      status: 'ACTIVE',
      idempotency_key: 'k6',
      created_by: 'u1',
      created_at: '2026-07-05T00:00:00Z',
      updated_at: '2026-07-05T00:00:00Z',
    },
  ];

  const sponsors: EventSponsorRecord[] = [
    {
      id: 'sp_1',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      sponsor_name: 'Safaricom Jazz Partner',
      tier: 'Title',
      pledged_minor: 2_000_000,
      collected_minor: 1_500_000,
      promo_campaign_id: 'cmp_1',
      deliverables_completed_pct: 85,
      payment_status: 'PARTIAL',
      idempotency_key: 'k7',
      created_by: 'u1',
      created_at: '2026-07-02T00:00:00Z',
      updated_at: '2026-07-02T00:00:00Z',
    },
  ];

  const vendors: EventVendorRecord[] = [
    {
      id: 'vn_1',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      vendor_name: 'StageCraft KE',
      service_category: 'Stage & Sound',
      contracted_minor: 400_000,
      paid_minor: 400_000,
      delivery_status: 'VERIFIED',
      payment_status: 'PAID',
      idempotency_key: 'k8',
      created_by: 'u1',
      created_at: '2026-07-03T00:00:00Z',
      updated_at: '2026-07-03T00:00:00Z',
    },
  ];

  const budgetLines: EventBudgetLineRecord[] = [
    {
      id: 'bl_1',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      category: 'Venue & Staging',
      line_name: 'Main Stage Rig',
      planned_minor: 500_000,
      actual_minor: 450_000,
      idempotency_key: 'k9',
      created_by: 'u1',
      created_at: '2026-07-01T00:00:00Z',
      updated_at: '2026-07-15T00:00:00Z',
    },
  ];

  const expenses: EventExpenseRecord[] = [
    {
      id: 'ex_1',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      budget_line_id: 'bl_1',
      vendor_id: 'vn_1',
      category: 'Venue & Staging',
      description: 'Sound & Stage invoice',
      expense_date: '2026-07-15',
      tax_ty_cd: 'B',
      net_minor: 387_931,
      input_vat_minor: 62_069,
      total_minor: 450_000,
      payment_method: 'mpesa',
      status: 'POSTED',
      idempotency_key: 'k10',
      created_by: 'u1',
      created_at: '2026-07-15T00:00:00Z',
      updated_at: '2026-07-15T00:00:00Z',
    },
  ];

  const tickets: EventQrTicketRecord[] = [
    {
      id: 'tkt_1',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_1',
      category_id: 'cat_1',
      order_id: 'ord_1',
      ticket_code: 'TKT-1',
      qr_token: 'tok1',
      holder_name: 'Guest 1',
      status: 'CHECKED_IN',
      issued_at: '2026-07-10T10:00:00Z',
      updated_at: '2026-08-15T16:30:00Z',
    },
  ];

  const bundle = computeEventReports({
    events: [evt],
    categories: [cat],
    orders,
    tickets,
    sponsors,
    vendors,
    budget_lines: budgetLines,
    expenses,
    refunds,
    campaigns,
    nowIso: '2026-07-20T10:00:00',
  });

  // Profitability checks
  assert.equal(bundle.profitability.length, 1);
  const prof = bundle.profitability[0];
  assert.equal(prof.tickets_sold, 20);
  assert.equal(prof.tickets_refunded, 2);
  assert.equal(prof.sponsor_pledged_minor, 2_000_000);
  assert.equal(prof.promo_spend_minor, 200_000); // 100k spend + 100k featured boost fee
  assert.ok(prof.net_profit_minor > 0);

  // Ticket Sales Velocity checks
  const vel = bundle.sales_velocity[0];
  assert.equal(vel.sold_count, 20);
  assert.equal(vel.remaining_capacity, 80);
  assert.equal(vel.daily_series.length, 2);
  assert.equal(vel.daily_series[1].cumulative_sold, 20);
  assert.equal(vel.avg_daily_tickets, 10);
  assert.equal(vel.projected_days_to_sellout, 8);
  assert.equal(vel.categories[0].window_status, 'OPEN');

  // Sponsorship Return checks
  const spRet = bundle.sponsorship_return[0];
  assert.equal(spRet.outstanding_minor, 500_000);
  assert.equal(spRet.attributed_revenue_minor, 5_000_000);
  assert.equal(spRet.net_return_minor, 6_400_000); // 1.5M collected + 5M attr - 100k campaign spend

  // Budget Variance checks
  const bv = bundle.budget_variance[0];
  assert.equal(bv.event_budget_minor, 1_000_000);
  assert.equal(bv.total_actual_expenses_minor, 450_000);
  assert.equal(bv.over_budget, false);
  assert.equal(bv.lines[0].variance_minor, 50_000);
});

test('computeEventReports incorporates unprecedented post-event expenses on completed events into P&L and unbudgeted variance lines', () => {
  const evt: ErpEventRecord = {
    id: 'evt_done',
    business_id: 'b1',
    branch_id: 'main',
    event_code: 'EVT-DONE',
    title: 'Coastal Gala',
    event_type: 'Gala',
    category: 'Corporate',
    venue: 'Diani',
    county: 'Kwale',
    event_date: '2026-08-01',
    start_time: '19:00',
    capacity: 100,
    budget_minor: 500_000,
    currency: 'KES',
    consumer_published: 1,
    consumer_featured: 0,
    revenue_recognized: 1,
    recognized_at: '2026-08-01T23:00:00Z',
    status: 'COMPLETED',
    idempotency_key: 'k_evt_done',
    created_by: 'u1',
    created_at: '2026-07-01T00:00:00Z',
    updated_at: '2026-08-05T00:00:00Z',
  };

  const budgetLines: EventBudgetLineRecord[] = [
    {
      id: 'bl_planned',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_done',
      category: 'Catering',
      line_name: 'Dinner Buffet',
      planned_minor: 500_000,
      actual_minor: 450_000,
      idempotency_key: 'k_bl',
      created_by: 'u1',
      created_at: '2026-07-01T00:00:00Z',
      updated_at: '2026-08-01T00:00:00Z',
    },
  ];

  const expenses: EventExpenseRecord[] = [
    {
      id: 'ex_planned',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_done',
      budget_line_id: 'bl_planned',
      category: 'Catering',
      description: 'Initial Buffet Deposit',
      expense_date: '2026-07-25',
      tax_ty_cd: 'D',
      net_minor: 450_000,
      input_vat_minor: 0,
      total_minor: 450_000,
      payment_method: 'mpesa',
      expense_stage: 'PRE_EVENT',
      is_unprecedented: 0,
      payment_status: 'PAID',
      status: 'POSTED',
      idempotency_key: 'k_ex1',
      created_by: 'u1',
      created_at: '2026-07-25T00:00:00Z',
      updated_at: '2026-07-25T00:00:00Z',
    },
    {
      id: 'ex_unplanned',
      business_id: 'b1',
      branch_id: 'main',
      event_id: 'evt_done',
      budget_line_id: null,
      category: 'Overtime & Repairs',
      description: 'Post-event venue cleanup & generator fuel',
      expense_date: '2026-08-03',
      tax_ty_cd: 'D',
      net_minor: 200_000,
      input_vat_minor: 0,
      total_minor: 200_000,
      payment_method: 'credit',
      expense_stage: 'POST_EVENT',
      is_unprecedented: 1,
      payment_status: 'UNPAID',
      status: 'POSTED',
      idempotency_key: 'k_ex2',
      created_by: 'u1',
      created_at: '2026-08-03T00:00:00Z',
      updated_at: '2026-08-03T00:00:00Z',
    },
  ];

  const bundle = computeEventReports({
    events: [evt],
    categories: [],
    orders: [],
    tickets: [],
    sponsors: [],
    vendors: [],
    budget_lines: budgetLines,
    expenses,
    refunds: [],
    campaigns: [],
    nowIso: '2026-08-05T10:00:00',
  });

  const prof = bundle.profitability[0];
  assert.equal(prof.expenses_net_minor, 650_000);
  assert.equal(prof.post_event_expenses_minor, 200_000);
  assert.equal(prof.unprecedented_expenses_minor, 200_000);
  assert.equal(prof.total_cost_minor, 650_000);
  assert.equal(prof.net_profit_minor, -650_000);

  const bv = bundle.budget_variance[0];
  assert.equal(bv.total_actual_expenses_minor, 650_000);
  assert.equal(bv.unbudgeted_expenses_minor, 200_000);
  assert.equal(bv.post_event_expenses_minor, 200_000);
  assert.equal(bv.unprecedented_expenses_minor, 200_000);
  assert.equal(bv.over_budget, true);
  assert.equal(bv.variance_vs_event_budget_minor, -150_000);
  const unbudgetedLine = bv.lines.find((l) => l.is_unbudgeted);
  assert.ok(unbudgetedLine);
  assert.equal(unbudgetedLine.actual_minor, 200_000);
  assert.equal(unbudgetedLine.planned_minor, 0);
  assert.equal(unbudgetedLine.over_budget, true);
});

