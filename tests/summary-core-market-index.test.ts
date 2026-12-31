import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeSkuIntelligence } from '../src/shared/summaryCore.ts';
import type { VendorSku, VendorListing } from '../src/shared/types.ts';

const sku = (id: string, name: string): VendorSku => ({
  id, name, sku_code: id, barcode: '', brand: '', specs: '', category: 'Grocery',
  unit: 'unit(s)', cost_price: 60, sell_price: 100, units_remaining: 5, reorder_level: 5,
  published: true, contact_info: '',
}) as VendorSku;

const listing = (product: string, price: number): VendorListing =>
  ({ id: `listing-${product}-${price}`, product, price, shop_name: 'Market', county: 'Nairobi' }) as unknown as VendorListing;

test('SKU intelligence preserves exact and partial market benchmark matching', () => {
  const result = analyzeSkuIntelligence(
    [sku('exact', 'Pishori Rice 2kg'), sku('prefix', 'Pishori Rice'), sku('contains', 'Pishori Rice Premium'), sku('none', 'Unrelated Soap')],
    [],
    [],
    [listing('Pishori Rice 2kg', 100), listing('Pishori Rice 2kg', 120), listing('Rice', 60)]
  );

  assert.equal(result.exact.marketAvgPrice, 110);
  // Preserve the prior bidirectional substring fallback: the shorter "Rice"
  // listing also matches "Pishori Rice", so all three samples are averaged.
  assert.equal(result.prefix.marketAvgPrice, 93.33);
  assert.equal(result.contains.marketAvgPrice, 60);
  assert.equal(result.none.marketAvgPrice, null);
});

test('SKU intelligence handles a 4,000-item catalogue without scanning unrelated market keys', () => {
  const skus = Array.from({ length: 4_000 }, (_, i) => sku(`sku-${i}`, `catalogue item ${i}`));
  const listings = Array.from({ length: 4_000 }, (_, i) => listing(`market row ${i}`, 100 + i));
  const result = analyzeSkuIntelligence(skus, [], [], listings);

  assert.equal(Object.keys(result).length, 4_000);
  assert.equal(result['sku-3999'].marketAvgPrice, null);
});
