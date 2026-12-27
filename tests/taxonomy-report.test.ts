import assert from 'node:assert/strict';
import test from 'node:test';
import { categoryReportCsv, purchasesByCategory, salesByCategory } from '../src/shared/taxonomy/categoryReport.ts';
import { summarizeBusiness } from '../src/shared/summaryCore.ts';
import type { VendorRestockPurchase, VendorSale } from '../src/shared/types.ts';

const sale = (id: string, total: number, extra: Partial<VendorSale> = {}): VendorSale => ({
  id, sku_id: 's1', sku_name: 'Rice 1kg', qty: 1, unit_price: total, cost_price: 100, total, profit: total - 100,
  channel: 'pos', date: '2026-12-20', tax_ty_cd: 'B', ...extra,
});
const RICE = { category_id: 'rice', category_name: 'Rice' };
const FLOUR = { category_id: 'flour', category_name: 'Flour' };

test('a product moved to another category leaves past sales and tax where they were', () => {
  const rows = salesByCategory([], [sale('a', 232, RICE), sale('b', 116, { ...FLOUR, date: '2026-12-21' })]);
  assert.deepEqual(rows.map((r) => [r.name, r.sales, r.tax]), [['Rice', 232, 32], ['Flour', 116, 16]]);
});

test('a return is taken off the category its sale was in, and rows add up to the Summary', () => {
  const sales = [
    sale('a', 232, RICE),
    sale('b', 116, FLOUR),
    sale('r', 232, { ...RICE, rcpt_ty_cd: 'R', credit_note_of_sale_id: 'a' }),
    sale('old', 58),
  ];
  const rows = salesByCategory([], sales);
  const rice = rows.find((r) => r.key === 'rice')!;
  assert.deepEqual([rice.units, rice.sales, rice.returns, rice.tax, rice.profit], [0, 0, 232, 0, 0]);
  assert.equal(rows.find((r) => r.key === '')!.name, 'No category');
  const whole = summarizeBusiness([], [], sales);
  const sum = (pick: (r: (typeof rows)[number]) => number) => Math.round(rows.reduce((n, r) => n + pick(r), 0) * 100) / 100;
  assert.equal(sum((r) => r.sales), whole.revenue_total);
  assert.equal(sum((r) => r.tax), whole.tax.output_vat_total);
});

test('purchases group by the saved category, not the legacy text, and CSV names cannot run formulas', () => {
  const restock: VendorRestockPurchase = {
    id: 'p1', item_name: 'Rice', supplier: 'X', category: 'Shopping', qty: 4, unit_cost: 50, total_cost: 200,
    date: '2026-12-20', category_id: 'x', category_name: '=HYPERLINK("a")',
  };
  const rows = purchasesByCategory([restock, { ...restock, id: 'p2', category_id: undefined, category_name: undefined }]);
  assert.deepEqual(rows.map((r) => r.spent), [200, 200]);
  assert.match(categoryReportCsv([], rows), /"'=HYPERLINK\(""a""\)"/);
});
