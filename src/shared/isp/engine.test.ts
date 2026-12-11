import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildHotspotWebhookEnvelope,
  buildIspCpeIssueJournal,
  buildIspDeferredReleaseJournal,
  buildIspHotspotSaleJournal,
  buildIspInvoiceJournal,
  buildIspOutageCreditJournal,
  buildIspPaymentJournal,
  computeIspReports,
  computeOutageCustomerCredits,
  evaluateTicketSla,
  resolveEffectiveIspPolicy,
  signHotspotWebhookPayload,
  splitDeferredRevenueScheduleMinor,
} from './engine.ts';
import type {
  IspInvoiceRecord,
  IspPlanRecord,
  IspPolicyRuleRecord,
  IspSubscriberRecord,
} from './types.ts';

function sumJournalSides(lines: Array<{ debit_minor?: number; credit_minor?: number }>) {
  return lines.reduce(
    (acc, l) => ({
      dr: acc.dr + Number(l.debit_minor || 0),
      cr: acc.cr + Number(l.credit_minor || 0),
    }),
    { dr: 0, cr: 0 }
  );
}

test('resolveEffectiveIspPolicy respects effective dates, branch precedence, and NEEDS_VERIFICATION flags', () => {
  const rules: IspPolicyRuleRecord[] = [
    {
      id: 'p1',
      business_id: 'biz_1',
      branch_id: 'main',
      rule_key: 'ISP_VAT_RATE_BPS',
      value_int: 0,
      text_value: null,
      effective_from: '2026-01-01',
      effective_to: null,
      verification_status: 'NEEDS_VERIFICATION',
      active: 1,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'p2',
      business_id: 'biz_1',
      branch_id: 'branch_nairobi',
      rule_key: 'ISP_VAT_RATE_BPS',
      value_int: 1600,
      text_value: null,
      effective_from: '2026-07-01',
      effective_to: null,
      verification_status: 'VERIFIED',
      active: 1,
      created_at: '2026-07-01T00:00:00Z',
      updated_at: '2026-07-01T00:00:00Z',
    },
  ];

  const beforeJuly = resolveEffectiveIspPolicy(rules, 'biz_1', 'branch_nairobi', '2026-06-15');
  assert.equal(beforeJuly.isp_vat_rate_bps, 0);
  assert.equal(beforeJuly.has_unverified_tax_rules, true);

  const afterJuly = resolveEffectiveIspPolicy(rules, 'biz_1', 'branch_nairobi', '2026-07-10');
  assert.equal(afterJuly.isp_vat_rate_bps, 1600);
  assert.equal(afterJuly.rule_statuses.ISP_VAT_RATE_BPS, 'VERIFIED');
  assert.equal(afterJuly.has_unverified_tax_rules, true); // ISP_EXCISE_DUTY_BPS & TAX_TY_CD still unverified
});

test('splitDeferredRevenueScheduleMinor conserves exact integer minor units across periods', () => {
  const res = splitDeferredRevenueScheduleMinor({
    total_deferred_minor: 1_000_000, // KES 10,000.00 across 3 months
    start_date: '2026-07-01',
    cycle_days: 90,
    period_count: 3,
  });

  assert.equal(res.lines.length, 3);
  const sum = res.lines.reduce((s, l) => s + l.amount_minor, 0);
  assert.equal(sum, 1_000_000);
  assert.equal(res.lines[0].amount_minor, 333_334);
  assert.equal(res.lines[1].amount_minor, 333_333);
  assert.equal(res.lines[2].amount_minor, 333_333);
  assert.equal(res.end_date, '2026-09-29');
});

test('computeOutageCustomerCredits gates on threshold and prorates active matching-zone subscribers', () => {
  const plan: IspPlanRecord = {
    id: 'plan_50',
    business_id: 'biz_1',
    branch_id: 'main',
    plan_code: 'FIB50',
    name: 'Fibre 50 Mbps',
    connection_type: 'FIBER',
    download_mbps: 50,
    upload_mbps: 50,
    burst_mbps: 60,
    fup_gb: 0,
    billing_cycle_days: 30,
    recurring_fee_minor: 432_000, // divisible by 43,200 mins/month => 10 minor units/min
    installation_fee_minor: 300_000,
    router_deposit_minor: 0,
    sla_response_mins: 60,
    sla_resolution_hours: 12,
    tax_ty_cd: 'B',
    active: 1,
    created_by: 'u1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const subscribers: IspSubscriberRecord[] = [
    {
      id: 'sub_1',
      business_id: 'biz_1',
      branch_id: 'main',
      account_no: 'SUB-1',
      full_name: 'Alice',
      plan_id: 'plan_50',
      connection_type: 'FIBER',
      estate_zone: 'Kilimani',
      billing_day: 1,
      activation_date: '2026-01-01',
      status: 'ACTIVE',
      idempotency_key: 'k1',
      created_by: 'u1',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      id: 'sub_2',
      business_id: 'biz_1',
      branch_id: 'main',
      account_no: 'SUB-2',
      full_name: 'Bob',
      plan_id: 'plan_50',
      connection_type: 'FIBER',
      estate_zone: 'Westlands',
      billing_day: 1,
      activation_date: '2026-01-01',
      status: 'ACTIVE',
      idempotency_key: 'k2',
      created_by: 'u1',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  const openInv: IspInvoiceRecord = {
    id: 'inv_1',
    business_id: 'biz_1',
    branch_id: 'main',
    invoice_no: 'ISPINV-1',
    subscriber_id: 'sub_1',
    plan_id: 'plan_50',
    period_ym: '2026-07',
    issue_date: '2026-07-01',
    due_date: '2026-07-08',
    invoice_kind: 'RECURRING',
    subtotal_minor: 432_000,
    installation_minor: 0,
    recurring_minor: 432_000,
    tax_minor: 0,
    excise_minor: 0,
    total_minor: 432_000,
    credited_minor: 0,
    paid_minor: 0,
    balance_minor: 432_000,
    status: 'OPEN',
    idempotency_key: 'ik1',
    created_by: 'u1',
    created_at: '2026-07-01T00:00:00Z',
    updated_at: '2026-07-01T00:00:00Z',
  };

  const plansById = new Map([[plan.id, plan]]);
  const openMap = new Map([['sub_1', [openInv]]]);

  const below = computeOutageCustomerCredits({
    outage_minutes: 45,
    threshold_mins: 60,
    multiplier_bps: 10000,
    node_zone: 'Kilimani',
    subscribers,
    plansById,
    openInvoicesBySubscriberId: openMap,
  });
  assert.equal(below.total_credits_minor, 0);
  assert.equal(below.credits.length, 0);

  const above = computeOutageCustomerCredits({
    outage_minutes: 120,
    threshold_mins: 60,
    multiplier_bps: 20000, // 2.0x SLA credit
    node_zone: 'Kilimani',
    subscribers,
    plansById,
    openInvoicesBySubscriberId: openMap,
  });
  assert.equal(above.credits.length, 1);
  assert.equal(above.credits[0].subscriber_id, 'sub_1');
  assert.equal(above.credits[0].invoice_id, 'inv_1');
  assert.equal(above.credits[0].status, 'APPLIED_INVOICE');
  assert.equal(above.credits[0].credit_minor, 2400); // 120 * 10 * 2
});

test('evaluateTicketSla detects response and resolution SLA breaches', () => {
  const within = evaluateTicketSla(
    {
      opened_at: '2026-07-01T08:00:00.000Z',
      first_response_at: '2026-07-01T08:30:00.000Z',
      resolved_at: '2026-07-01T14:00:00.000Z',
      sla_response_mins: 60,
      sla_resolution_hours: 12,
      status: 'RESOLVED',
    },
    '2026-07-01T15:00:00.000Z'
  );
  assert.equal(within.response_breached, false);
  assert.equal(within.resolution_breached, false);

  const breached = evaluateTicketSla(
    {
      opened_at: '2026-07-01T08:00:00.000Z',
      first_response_at: '2026-07-01T10:00:00.000Z',
      resolved_at: null,
      sla_response_mins: 60,
      sla_resolution_hours: 8,
      status: 'IN_PROGRESS',
    },
    '2026-07-01T20:00:00.000Z'
  );
  assert.equal(breached.response_breached, true);
  assert.equal(breached.resolution_breached, true);
});

test('hotspot webhook envelope and HMAC-SHA256 signing produce deterministic verifiable signatures', async () => {
  const { envelope, raw_json } = buildHotspotWebhookEnvelope({
    event_type: 'voucher.provision',
    delivery_id: 'del_1',
    timestamp_iso: '2026-07-01T09:00:00.000Z',
    business_id: 'biz_1',
    branch_id: 'main',
    target_protocol: 'MIKROTIK_BRIDGE',
    data: { batch_code: 'HSB-1', vouchers: [{ voucher_code: 'ABCD-1234' }] },
  });
  assert.equal(envelope.schema_version, 'maze.isp.webhook.v1');
  const sig1 = await signHotspotWebhookPayload('secret_key_123', envelope.timestamp, raw_json);
  const sig2 = await signHotspotWebhookPayload('secret_key_123', envelope.timestamp, raw_json);
  const sigBad = await signHotspotWebhookPayload('wrong_secret', envelope.timestamp, raw_json);
  assert.ok(sig1.startsWith('sha256='));
  assert.equal(sig1, sig2);
  assert.notEqual(sig1, sigBad);
});

test('all ISP journal builders produce strictly balanced integer-minor-unit double entries', () => {
  const invJournal = buildIspInvoiceJournal({
    journal_id: 'j_inv',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-07-01',
    invoice_id: 'inv_1',
    invoice_no: 'ISPINV-1',
    subscriber_id: 'sub_1',
    installation_minor: 300_000,
    recurring_minor: 450_000,
    tax_minor: 120_000,
    excise_minor: 0,
    defer_recurring: true,
    deferred_account_code: '2300',
    created_by: 'u1',
  });
  assert.ok(invJournal);
  assert.deepEqual(sumJournalSides(invJournal.lines), { dr: 870_000, cr: 870_000 });

  const relJournal = buildIspDeferredReleaseJournal({
    journal_id: 'j_rel',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-07-15',
    schedule_id: 'sched_1',
    line_id: 'line_1',
    subscriber_id: 'sub_1',
    amount_minor: 150_000,
    deferred_account_code: '2300',
    revenue_account_code: '4035',
    created_by: 'u1',
  });
  assert.ok(relJournal);
  assert.deepEqual(sumJournalSides(relJournal.lines), { dr: 150_000, cr: 150_000 });

  const payJournal = buildIspPaymentJournal({
    journal_id: 'j_pay',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-07-02',
    payment_id: 'pay_1',
    receipt_no: 'ISPRCT-1',
    subscriber_id: 'sub_1',
    amount_minor: 500_000,
    payment_method: 'mpesa',
    created_by: 'u1',
  });
  assert.ok(payJournal);
  assert.deepEqual(sumJournalSides(payJournal.lines), { dr: 500_000, cr: 500_000 });

  const cpeJournal = buildIspCpeIssueJournal({
    journal_id: 'j_cpe',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-07-01',
    movement_id: 'mv_1',
    cpe_id: 'cpe_1',
    serial_no: 'HWTC-999',
    subscriber_id: 'sub_1',
    direction: 'ASSIGN',
    unit_cost_minor: 350_000,
    created_by: 'u1',
  });
  assert.ok(cpeJournal);
  assert.deepEqual(sumJournalSides(cpeJournal.lines), { dr: 350_000, cr: 350_000 });

  const hsJournal = buildIspHotspotSaleJournal({
    journal_id: 'j_hs',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-07-01',
    batch_code: 'HSB-1',
    subtotal_minor: 50_000,
    tax_minor: 8_000,
    payment_method: 'mpesa',
    created_by: 'u1',
  });
  assert.ok(hsJournal);
  assert.deepEqual(sumJournalSides(hsJournal.lines), { dr: 58_000, cr: 58_000 });

  const outJournal = buildIspOutageCreditJournal({
    journal_id: 'j_out',
    business_id: 'biz_1',
    branch_id: 'main',
    entry_date: '2026-07-05',
    outage_id: 'out_1',
    outage_no: 'OUT-1',
    total_credit_minor: 24_000,
    created_by: 'u1',
  });
  assert.ok(outJournal);
  assert.deepEqual(sumJournalSides(outJournal.lines), { dr: 24_000, cr: 24_000 });
});

test('computeIspReports calculates ARPU, cost per subscriber, churn rate, and POP utilisation', () => {
  const reports = computeIspReports({
    subscribers: [
      {
        id: 's1',
        business_id: 'b',
        branch_id: 'main',
        account_no: 'S1',
        full_name: 'Sub 1',
        plan_id: 'p1',
        connection_type: 'FIBER',
        billing_day: 1,
        activation_date: '2026-01-01',
        status: 'ACTIVE',
        idempotency_key: '1',
        created_by: 'u',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 's2',
        business_id: 'b',
        branch_id: 'main',
        account_no: 'S2',
        full_name: 'Sub 2',
        plan_id: 'p1',
        connection_type: 'FIBER',
        billing_day: 1,
        activation_date: '2026-01-01',
        status: 'ACTIVE',
        idempotency_key: '2',
        created_by: 'u',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
      {
        id: 's3',
        business_id: 'b',
        branch_id: 'main',
        account_no: 'S3',
        full_name: 'Sub 3',
        plan_id: 'p1',
        connection_type: 'FIBER',
        billing_day: 1,
        activation_date: '2026-01-01',
        churn_date: '2026-06-15',
        status: 'CHURNED',
        idempotency_key: '3',
        created_by: 'u',
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-06-15T00:00:00Z',
      },
    ],
    invoices: [
      {
        id: 'i1',
        business_id: 'b',
        branch_id: 'main',
        invoice_no: 'INV1',
        subscriber_id: 's1',
        plan_id: 'p1',
        period_ym: '2026-07',
        issue_date: '2026-07-01',
        due_date: '2026-07-08',
        invoice_kind: 'RECURRING',
        subtotal_minor: 800_000,
        installation_minor: 0,
        recurring_minor: 800_000,
        tax_minor: 0,
        excise_minor: 0,
        total_minor: 800_000,
        credited_minor: 0,
        paid_minor: 800_000,
        balance_minor: 0,
        status: 'PAID',
        idempotency_key: 'k1',
        created_by: 'u',
        created_at: '2026-07-01T00:00:00Z',
        updated_at: '2026-07-01T00:00:00Z',
      },
    ],
    payments: [],
    deferred_schedules: [],
    cpe_inventory: [],
    cpe_movements: [
      {
        id: 'm1',
        business_id: 'b',
        branch_id: 'main',
        cpe_id: 'c1',
        subscriber_id: 's1',
        movement_type: 'ASSIGN',
        unit_cost_minor: 200_000,
        idempotency_key: 'mk1',
        created_by: 'u',
        created_at: '2026-07-01T00:00:00Z',
      },
    ],
    vouchers: [],
    tickets: [],
    outages: [],
    outage_credits: [],
    utilisation_logs: [
      {
        id: 'u1',
        business_id: 'b',
        branch_id: 'main',
        period_ym: '2026-07',
        recorded_date: '2026-07-10',
        pop_node: 'Kilimani-POP-01',
        capacity_mbps: 1000,
        peak_throughput_mbps: 750,
        avg_throughput_mbps: 400,
        active_sessions: 120,
        upstream_bandwidth_cost_minor: 300_000,
        tower_opex_minor: 100_000,
        idempotency_key: 'uk1',
        created_by: 'u',
        created_at: '2026-07-10T00:00:00Z',
      },
    ],
  });

  assert.equal(reports.active_subscribers, 2);
  assert.equal(reports.churned_subscribers, 1);
  assert.equal(reports.churn_rate_pct, 33.33);
  assert.equal(reports.arpu_minor, 400_000); // 800,000 / 2 active
  assert.equal(reports.cost_per_subscriber_minor, 300_000); // (300k + 100k + 200k CPE) / 2 active
  assert.equal(reports.overall_peak_utilisation_pct, 75);
});
