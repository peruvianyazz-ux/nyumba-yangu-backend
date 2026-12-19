import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('equipment rental checkout batches consumable SKU, stock and valuation reads', () => {
  const source = readFileSync('worker/modules/equipmentRental/routes.ts', 'utf8');
  const start = source.indexOf('// Optional initial consumables sold alongside checkout');
  const end = source.indexOf('const contract: RentalContractRecord', start);
  assert.ok(start >= 0 && end > start);
  const block = source.slice(start, end);
  assert.ok(block.includes('const consumableSkuIds = [...new Set('));
  assert.ok(block.indexOf('for (const plan of consumablePlans)') < block.indexOf('issueSkuStockForOperations(env.DB'));
  assert.ok(block.includes('FROM vendor_skus'));
  assert.ok(block.includes('FROM vendor_stock_levels'));
  assert.ok(block.includes('issueSkuStockForOperations(env.DB'));
  assert.ok(block.includes('operations: issueCandidates.map'));
  assert.ok(!block.includes('issueSkuStockForOperation(env.DB'));
  assert.ok(!block.includes('.first<{ qty: number }>()'));
});
