import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('home and kitchen production material issuance batches stock lookups and valuation issues', () => {
  const source = readFileSync('worker/modules/homeKitchenFurniture/routes.ts', 'utf8');
  const start = source.indexOf('// Material issuance (stocked SKUs or workshop timber/upholstery charge to WIP 1345)');
  const end = source.indexOf('if (matCostMinor > 0)', start);
  assert.ok(start >= 0 && end > start);
  const block = source.slice(start, end);
  assert.ok(block.includes('const stockSkuIds = [...new Set('));
  assert.ok(block.includes('for (let offset = 0; offset < stockSkuIds.length; offset += 80)'));
  assert.ok(block.includes('issueSkuStockForOperations(env.DB'));
  assert.ok(block.includes('operations: issueCandidates.map'));
  assert.ok(!block.includes('issueSkuStockForOperation(env.DB'));
  assert.ok(!block.includes('SELECT qty FROM vendor_stock_levels'));
});
