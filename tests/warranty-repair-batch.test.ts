import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('warranty repair completion batches SKU ownership checks and part valuation issues', () => {
  const source = readFileSync('worker/modules/warranty/routes.ts', 'utf8');
  assert.ok(source.includes('const warrantySkuIds = [...new Set('));
  assert.ok(source.includes('for (let offset = 0; offset < warrantySkuIds.length; offset += 80)'));
  assert.ok(source.includes('existingWarrantySkuIds.add(row.id)'));

  const completionStart = source.indexOf('// Deduct tracked repair parts through one ordered valuation batch.');
  const completionEnd = source.indexOf('let remainingPartsCost = totals.parts_cost_minor', completionStart);
  assert.ok(completionStart >= 0 && completionEnd > completionStart);
  const completion = source.slice(completionStart, completionEnd);
  assert.ok(completion.includes('issueSkuStockForOperations(env.DB'));
  assert.ok(completion.includes('operations: trackedPartLines.map'));
  assert.ok(!completion.includes('issueSkuStockForOperation(env.DB'));
  assert.ok(!completion.includes('SELECT id FROM vendor_skus'));
});
