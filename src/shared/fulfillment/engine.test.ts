import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDeliveryCogsJournalInput,
  buildDispatchGitJournalInput,
  resolveNextDeliveryStatus,
  validatePickQuantities,
} from './engine.ts';

test('validatePickQuantities enforces over-pick and reports partial vs full pick', () => {
  const lines = [
    {
      id: 'pkl_1',
      pick_list_id: 'pick_1',
      business_id: 'biz_1',
      line_no: 1,
      sku_id: 'sku_1',
      sku_code: 'SKU-1',
      sku_name: 'Cement Bag',
      unit: 'bag',
      requested_qty: 10,
      picked_qty: 0,
      created_at: '2026-12-08T00:00:00Z',
    },
  ];
  const partial = validatePickQuantities(lines, [{ line_id: 'pkl_1', picked_qty: 6 }]);
  assert.equal(partial.all_picked, false);
  assert.equal(partial.total_picked_qty, 6);

  const full = validatePickQuantities(lines, [{ line_id: 'pkl_1', picked_qty: 10 }]);
  assert.equal(full.all_picked, true);

  assert.throws(
    () => validatePickQuantities(lines, [{ line_id: 'pkl_1', picked_qty: 11 }]),
    /exceeds requested/
  );
});

test('dispatch tracking transitions & GIT -> COGS balanced journals in minor units', () => {
  assert.equal(resolveNextDeliveryStatus('DRAFT', 'DISPATCHED'), 'DISPATCHED');
  assert.equal(resolveNextDeliveryStatus('DISPATCHED', 'IN_TRANSIT'), 'IN_TRANSIT');
  assert.equal(resolveNextDeliveryStatus('IN_TRANSIT', 'DELIVERED'), 'DELIVERED');
  assert.throws(
    () => resolveNextDeliveryStatus('DRAFT', 'DELIVERED'),
    /Cannot record dispatch event/
  );

  const git = buildDispatchGitJournalInput({
    business_id: 'biz_1',
    branch_id: 'main',
    delivery_note_id: 'dn_1',
    dn_no: 'DN-001',
    entry_date: '2026-12-08',
    total_cost_minor: 125_000,
    created_by: 'u1',
  });
  assert.equal(git.journal_entry.total_debit_kes, 1250);
  assert.equal(git.journal_entry.total_credit_kes, 1250);

  const dlv = buildDeliveryCogsJournalInput({
    business_id: 'biz_1',
    branch_id: 'main',
    delivery_note_id: 'dn_1',
    dn_no: 'DN-001',
    entry_date: '2026-12-08',
    delivered_cost_minor: 100_000,
    returned_cost_minor: 25_000,
    created_by: 'u1',
  });
  assert.equal(dlv.journal_entry.total_debit_kes, 1250);
  assert.equal(dlv.journal_entry.total_credit_kes, 1250);
});
