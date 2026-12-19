import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GOODS_IN_TRANSIT_CODE,
  INTER_BRANCH_DUE_FROM_CODE,
  INTER_BRANCH_DUE_TO_CODE,
  INVENTORY_GAIN_RECOVERY_CODE,
  INVENTORY_IMPAIRMENT_EXPENSE_CODE,
  prepareJournalPosting,
  seedExtendedAccountingCoa,
} from '../accounting/posting.ts';
import {
  applyReceiptToValuationState,
  createEmptySkuValuationState,
} from '../inventory/valuation.ts';
import {
  buildStocktakePostingPlan,
  buildTransferDispatchPlan,
  buildTransferReceivePlan,
  computeStocktakeLineVariance,
  type StocktakeLineRecord,
  type StocktakeSessionRecord,
  type StockTransferLineRecord,
  type StockTransferOrderRecord,
  WarehouseDomainError,
} from './transfersAndStocktake.ts';

const BIZ_ID = 'biz_wh_test_1';
const NOW = '2026-04-02T10:00:00.000Z';

function seedCoa() {
  return seedExtendedAccountingCoa(BIZ_ID, 'Retail');
}

test('intra-branch transfer dispatch -> partial receive -> final receive with shortage posts exact balanced GIT minor-unit journals', () => {
  const coa = seedCoa();
  const emptySrc = createEmptySkuValuationState({
    business_id: BIZ_ID,
    branch_id: 'main',
    warehouse_id: 'wh_central',
    sku_id: 'sku_sugar',
    category: 'Pantry',
    method: 'WEIGHTED_AVERAGE',
  });
  const fundedSrc = applyReceiptToValuationState(
    emptySrc,
    {
      receipt_id: 'rcpt_1',
      receipt_date: '2026-04-01',
      qty: 100,
      unit_cost_minor: 14550, // KES 145.50
      credit_account_code: '2010',
    },
    { now_iso: NOW }
  ).next_state;

  const emptyDest = createEmptySkuValuationState({
    business_id: BIZ_ID,
    branch_id: 'main',
    warehouse_id: 'wh_retail',
    sku_id: 'sku_sugar',
    category: 'Pantry',
    method: 'WEIGHTED_AVERAGE',
  });

  const transfer: StockTransferOrderRecord = {
    id: 'trf_1',
    business_id: BIZ_ID,
    transfer_no: 'TRF-0001',
    transfer_scope: 'INTRA_BRANCH',
    from_branch_id: 'main',
    from_warehouse_id: 'wh_central',
    to_branch_id: 'main',
    to_warehouse_id: 'wh_retail',
    status: 'DRAFT',
    transfer_date: '2026-04-02',
    total_requested_qty: 20,
    total_dispatched_qty: 0,
    total_received_qty: 0,
    total_short_qty: 0,
    total_cost_minor: 0,
    received_cost_minor: 0,
    shortage_loss_minor: 0,
    idempotency_key: 'idem_trf_create_1',
    created_at: NOW,
    updated_at: NOW,
  };

  const line: StockTransferLineRecord = {
    id: 'trfl_1',
    transfer_id: 'trf_1',
    business_id: BIZ_ID,
    sku_id: 'sku_sugar',
    sku_name: 'Kabras Sugar 2kg',
    qty_requested: 20,
    qty_dispatched: 0,
    qty_received: 0,
    qty_short: 0,
    unit_cost_minor: 0,
    dispatched_value_minor: 0,
    received_value_minor: 0,
    shortage_value_minor: 0,
    updated_at: NOW,
  };

  // 1) Dispatch 20 units @ 14,550 minor = 291,000 minor
  const disp = buildTransferDispatchPlan({
    transfer,
    lines: [{ line, source_state: fundedSrc }],
    dispatch_date: '2026-04-02',
    created_by: 'user_ops',
    now_iso: NOW,
  });
  assert.equal(disp.transfer_scope, 'INTRA_BRANCH');
  assert.equal(disp.total_cost_minor, 291000);
  assert.equal(disp.line_results[0].next_source_state.qty_on_hand, 80);

  const postedDisp = prepareJournalPosting({
    input: disp.journal_input,
    idempotencyKey: 'idem_disp_1',
    coa,
  });
  assert.equal(postedDisp.total_debit_minor, 291000);
  assert.equal(postedDisp.total_credit_minor, 291000);
  assert.equal(postedDisp.lines[0].account_code, GOODS_IN_TRANSIT_CODE);
  assert.equal(postedDisp.lines[0].debit_minor, 291000);
  assert.equal(postedDisp.lines[1].account_code, '1300');
  assert.equal(postedDisp.lines[1].credit_minor, 291000);

  const inTransitOrder: StockTransferOrderRecord = {
    ...transfer,
    status: 'IN_TRANSIT',
    total_dispatched_qty: disp.total_dispatched_qty,
    total_cost_minor: disp.total_cost_minor,
  };
  const inTransitLine: StockTransferLineRecord = {
    ...line,
    qty_dispatched: disp.line_results[0].qty_dispatched,
    unit_cost_minor: disp.line_results[0].unit_cost_minor,
    dispatched_value_minor: disp.line_results[0].dispatched_value_minor,
  };

  // 2) Partial receive: 12 units received (8 still in transit)
  const partRecv = buildTransferReceivePlan({
    transfer: inTransitOrder,
    all_lines: [inTransitLine],
    receive_items: [{ line: inTransitLine, dest_state: emptyDest, qty_received: 12, qty_short: 0 }],
    receive_date: '2026-04-02',
    created_by: 'user_rcv',
    now_iso: NOW,
  });
  assert.equal(partRecv.next_status, 'PARTIALLY_RECEIVED');
  assert.equal(partRecv.received_value_minor, 174600);
  assert.equal(partRecv.shortage_loss_minor, 0);
  assert.equal(partRecv.journals.length, 1);

  const postedPart = prepareJournalPosting({
    input: partRecv.journals[0].journal_input,
    idempotencyKey: 'idem_part_1',
    coa,
  });
  assert.equal(postedPart.total_debit_minor, 174600);
  assert.equal(postedPart.total_credit_minor, 174600);

  const partialOrder: StockTransferOrderRecord = {
    ...inTransitOrder,
    status: 'PARTIALLY_RECEIVED',
    total_received_qty: 12,
    received_cost_minor: 174600,
  };
  const partialLine: StockTransferLineRecord = {
    ...inTransitLine,
    qty_received: 12,
    received_value_minor: 174600,
  };
  const destAfterPart = partRecv.line_updates[0].next_dest_state;

  // 3) Final receive: 6 units received, 2 short/damaged in transit -> clears remaining 116,400 minor of 1320 GIT
  const finalRecv = buildTransferReceivePlan({
    transfer: partialOrder,
    all_lines: [partialLine],
    receive_items: [{ line: partialLine, dest_state: destAfterPart, qty_received: 6, qty_short: 2 }],
    receive_date: '2026-04-02',
    created_by: 'user_rcv',
    now_iso: NOW,
  });
  assert.equal(finalRecv.next_status, 'RECEIVED');
  assert.equal(finalRecv.received_value_minor, 87300);
  assert.equal(finalRecv.shortage_loss_minor, 29100);
  assert.equal(finalRecv.line_updates[0].next_dest_state.qty_on_hand, 18);

  const postedFinal = prepareJournalPosting({
    input: finalRecv.journals[0].journal_input,
    idempotencyKey: 'idem_final_1',
    coa,
  });
  assert.equal(postedFinal.total_debit_minor, 116400);
  assert.equal(postedFinal.total_credit_minor, 116400);
  // Total GIT cleared across partial + final === initial dispatch (174600 + 116400 === 291000)
  assert.equal(partRecv.received_value_minor + finalRecv.received_value_minor + finalRecv.shortage_loss_minor, 291000);
});

test('inter-branch transfer posts balanced Due-From (1190) / GIT (1320) & Inventory (1300) / Due-To (2190) per branch', () => {
  const coa = seedCoa();
  const emptyDest = createEmptySkuValuationState({
    business_id: BIZ_ID,
    branch_id: 'br_mombasa',
    warehouse_id: 'wh_msa_1',
    sku_id: 'sku_oil',
    category: 'Pantry',
    method: 'WEIGHTED_AVERAGE',
  });

  const transfer: StockTransferOrderRecord = {
    id: 'trf_ib_1',
    business_id: BIZ_ID,
    transfer_no: 'TRF-IB-01',
    transfer_scope: 'INTER_BRANCH',
    from_branch_id: 'main',
    from_warehouse_id: 'default',
    to_branch_id: 'br_mombasa',
    to_warehouse_id: 'wh_msa_1',
    status: 'IN_TRANSIT',
    transfer_date: '2026-04-02',
    total_requested_qty: 10,
    total_dispatched_qty: 10,
    total_received_qty: 0,
    total_short_qty: 0,
    total_cost_minor: 50000,
    received_cost_minor: 0,
    shortage_loss_minor: 0,
    idempotency_key: 'idem_ib_1',
    created_at: NOW,
    updated_at: NOW,
  };

  const line: StockTransferLineRecord = {
    id: 'trfl_ib_1',
    transfer_id: 'trf_ib_1',
    business_id: BIZ_ID,
    sku_id: 'sku_oil',
    sku_name: 'Elianto 2L',
    qty_requested: 10,
    qty_dispatched: 10,
    qty_received: 0,
    qty_short: 0,
    unit_cost_minor: 5000,
    dispatched_value_minor: 50000,
    received_value_minor: 0,
    shortage_value_minor: 0,
    updated_at: NOW,
  };

  const recv = buildTransferReceivePlan({
    transfer,
    all_lines: [line],
    receive_items: [{ line, dest_state: emptyDest, qty_received: 9, qty_short: 1 }],
    receive_date: '2026-04-02',
    created_by: 'user_msa',
    now_iso: NOW,
  });

  assert.equal(recv.transfer_scope, 'INTER_BRANCH');
  assert.equal(recv.next_status, 'RECEIVED');
  assert.equal(recv.journals.length, 2);

  const srcPosted = prepareJournalPosting({
    input: recv.journals[0].journal_input,
    idempotencyKey: 'idem_ib_src',
    coa,
  });
  const dstPosted = prepareJournalPosting({
    input: recv.journals[1].journal_input,
    idempotencyKey: 'idem_ib_dst',
    coa,
  });

  // Source branch: Dr 1190 (45,000) + Dr 5105 (5,000) = Cr 1320 (50,000)
  assert.equal(srcPosted.entry.branch_id, 'main');
  assert.equal(srcPosted.total_debit_minor, 50000);
  assert.equal(srcPosted.total_credit_minor, 50000);
  assert.equal(srcPosted.lines.find((l) => l.account_code === INTER_BRANCH_DUE_FROM_CODE)?.debit_minor, 45000);
  assert.equal(srcPosted.lines.find((l) => l.account_code === GOODS_IN_TRANSIT_CODE)?.credit_minor, 50000);

  // Destination branch: Dr 1300 (45,000) = Cr 2190 (45,000)
  assert.equal(dstPosted.entry.branch_id, 'br_mombasa');
  assert.equal(dstPosted.total_debit_minor, 45000);
  assert.equal(dstPosted.total_credit_minor, 45000);
  assert.equal(dstPosted.lines.find((l) => l.account_code === '1300')?.debit_minor, 45000);
  assert.equal(dstPosted.lines.find((l) => l.account_code === INTER_BRANCH_DUE_TO_CODE)?.credit_minor, 45000);
});

test('stocktake variance rejects unapproved or self-approved posting and posts balanced gain/shrinkage/impairment journals when approved', () => {
  const coa = seedCoa();

  const s1 = applyReceiptToValuationState(
    createEmptySkuValuationState({
      business_id: BIZ_ID,
      branch_id: 'main',
      warehouse_id: 'default',
      sku_id: 'sku_a',
      category: 'General',
      method: 'WEIGHTED_AVERAGE',
    }),
    { receipt_id: 'r1', receipt_date: '2026-04-01', qty: 10, unit_cost_minor: 2500 },
    { now_iso: NOW }
  ).next_state;

  const s2 = applyReceiptToValuationState(
    createEmptySkuValuationState({
      business_id: BIZ_ID,
      branch_id: 'main',
      warehouse_id: 'default',
      sku_id: 'sku_b',
      category: 'General',
      method: 'WEIGHTED_AVERAGE',
    }),
    { receipt_id: 'r2', receipt_date: '2026-04-01', qty: 8, unit_cost_minor: 4000 },
    { now_iso: NOW }
  ).next_state;

  const v1 = computeStocktakeLineVariance({
    system_qty: 10,
    system_unit_cost_minor: 2500,
    counted_qty: 12, // +2 gain = +5,000 minor
  });
  const v2 = computeStocktakeLineVariance({
    system_qty: 8,
    system_unit_cost_minor: 4000,
    counted_qty: 5, // -3 damage = -12,000 minor
  });
  assert.equal(v1.variance_minor, 5000);
  assert.equal(v2.variance_minor, -12000);

  const lines: StocktakeLineRecord[] = [
    {
      id: 'stkl_1',
      session_id: 'stk_1',
      business_id: BIZ_ID,
      sku_id: 'sku_a',
      sku_name: 'SKU A',
      system_qty: 10,
      system_unit_cost_minor: 2500,
      system_value_minor: 25000,
      counted_qty: 12,
      variance_qty: v1.variance_qty,
      variance_minor: v1.variance_minor,
      reason_code: 'CYCLE_COUNT_GAIN',
      scan_count: 1,
      updated_at: NOW,
    },
    {
      id: 'stkl_2',
      session_id: 'stk_1',
      business_id: BIZ_ID,
      sku_id: 'sku_b',
      sku_name: 'SKU B',
      system_qty: 8,
      system_unit_cost_minor: 4000,
      system_value_minor: 32000,
      counted_qty: 5,
      variance_qty: v2.variance_qty,
      variance_minor: v2.variance_minor,
      reason_code: 'DAMAGE',
      scan_count: 1,
      updated_at: NOW,
    },
  ];

  const pendingSession: StocktakeSessionRecord = {
    id: 'stk_1',
    business_id: BIZ_ID,
    branch_id: 'main',
    warehouse_id: 'default',
    session_no: 'CC-2026-01',
    session_type: 'CYCLE_COUNT',
    blind_count: 1,
    status: 'PENDING_APPROVAL',
    count_date: '2026-04-02',
    requested_by: 'staff_counter',
    total_variance_qty: -1,
    total_gain_minor: 5000,
    total_loss_minor: 12000,
    net_variance_minor: -7000,
    idempotency_key: 'idem_stk_1',
    created_at: NOW,
    updated_at: NOW,
  };

  // Must fail before approval
  assert.throws(
    () =>
      buildStocktakePostingPlan({
        session: pendingSession,
        items: [
          { line: lines[0], current_state: s1 },
          { line: lines[1], current_state: s2 },
        ],
        actor_uid: 'manager_1',
      }),
    (err) => err instanceof WarehouseDomainError && err.code === 'STOCKTAKE_APPROVAL_REQUIRED'
  );

  // Must fail on self-approval
  assert.throws(
    () =>
      buildStocktakePostingPlan({
        session: {
          ...pendingSession,
          status: 'APPROVED',
          approved_by: 'staff_counter',
        },
        items: [
          { line: lines[0], current_state: s1 },
          { line: lines[1], current_state: s2 },
        ],
        actor_uid: 'staff_counter',
      }),
    (err) => err instanceof WarehouseDomainError && err.code === 'SELF_APPROVAL_FORBIDDEN'
  );

  // Approved by distinct checker -> balanced adjustment journal
  const plan = buildStocktakePostingPlan({
    session: {
      ...pendingSession,
      status: 'APPROVED',
      approved_by: 'manager_checker',
      approved_at: NOW,
    },
    items: [
      { line: lines[0], current_state: s1 },
      { line: lines[1], current_state: s2 },
    ],
    actor_uid: 'manager_checker',
    now_iso: NOW,
  });

  assert.equal(plan.total_gain_minor, 5000);
  assert.equal(plan.total_loss_minor, 12000);
  assert.equal(plan.journals.length, 1);

  const posted = prepareJournalPosting({
    input: plan.journals[0].journal_input,
    idempotencyKey: 'idem_stk_post_1',
    coa,
  });
  // Dr 1300 (5000) + Dr 5116 (12000) = 17,000 | Cr 4130 (5000) + Cr 1300 (12000) = 17,000
  assert.equal(posted.total_debit_minor, 17000);
  assert.equal(posted.total_credit_minor, 17000);
  assert.equal(
    posted.lines.find((l) => l.account_code === INVENTORY_GAIN_RECOVERY_CODE)?.credit_minor,
    5000
  );
  assert.equal(
    posted.lines.find((l) => l.account_code === INVENTORY_IMPAIRMENT_EXPENSE_CODE)?.debit_minor,
    12000
  );
});


test('transfer receive applies repeated SKU lines sequentially to one destination valuation state', () => {
  const transfer: StockTransferOrderRecord = {
    id: 'trf_repeat_sku',
    business_id: BIZ_ID,
    transfer_no: 'TRF-REPEAT',
    transfer_scope: 'INTRA_BRANCH',
    from_branch_id: 'main',
    from_warehouse_id: 'wh_source',
    to_branch_id: 'main',
    to_warehouse_id: 'wh_destination',
    status: 'IN_TRANSIT',
    transfer_date: '2026-04-02',
    total_requested_qty: 10,
    total_dispatched_qty: 10,
    total_received_qty: 0,
    total_short_qty: 0,
    total_cost_minor: 15000,
    received_cost_minor: 0,
    shortage_loss_minor: 0,
    idempotency_key: 'idem_repeat_sku',
    created_at: NOW,
    updated_at: NOW,
  };
  const lineA: StockTransferLineRecord = {
    id: 'trfl_repeat_a',
    transfer_id: transfer.id,
    business_id: BIZ_ID,
    sku_id: 'sku_repeat',
    sku_name: 'Repeated SKU',
    qty_requested: 5,
    qty_dispatched: 5,
    qty_received: 0,
    qty_short: 0,
    unit_cost_minor: 1000,
    dispatched_value_minor: 5000,
    received_value_minor: 0,
    shortage_value_minor: 0,
    updated_at: NOW,
  };
  const lineB: StockTransferLineRecord = {
    ...lineA,
    id: 'trfl_repeat_b',
    unit_cost_minor: 2000,
    dispatched_value_minor: 10000,
  };
  const emptyDestination = createEmptySkuValuationState({
    business_id: BIZ_ID,
    branch_id: 'main',
    warehouse_id: 'wh_destination',
    sku_id: 'sku_repeat',
    category: 'General',
    method: 'WEIGHTED_AVERAGE',
  });

  const plan = buildTransferReceivePlan({
    transfer,
    all_lines: [lineA, lineB],
    receive_items: [
      { line: lineA, dest_state: emptyDestination, qty_received: 2, qty_short: 0 },
      { line: lineB, dest_state: emptyDestination, qty_received: 3, qty_short: 0 },
    ],
    receive_date: '2026-04-02',
    created_by: 'warehouse_operator',
    now_iso: NOW,
  });

  assert.deepEqual(
    plan.line_updates.map((line) => line.next_dest_state.qty_on_hand),
    [2, 5]
  );
  assert.equal(plan.line_updates[1].next_dest_state.total_value_minor, 8000);
  assert.equal(plan.line_updates[1].next_dest_state.layers.length, 2);
});
