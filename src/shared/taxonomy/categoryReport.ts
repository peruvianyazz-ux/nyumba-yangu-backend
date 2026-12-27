import { summarizeBusiness } from '../summaryCore.ts';
import type { EtimsVendorConfig, VendorRestockPurchase, VendorSale, VendorSku } from '../types.ts';

export const NO_CATEGORY = 'No category';

export interface CategorySalesRow {
  key: string;
  name: string;
  units: number;
  sales: number;
  returns: number;
  tax: number;
  profit: number;
}

export interface CategoryPurchaseRow {
  key: string;
  name: string;
  units: number;
  spent: number;
}

/** Group records by the category saved on each one, never by the product's category today. */
function groupByCategory<T extends { category_id?: string; category_name?: string; date: string }>(records: T[]) {
  const groups = new Map<string, { name: string; latest: string; records: T[] }>();
  for (const record of records) {
    const key = record.category_id || '';
    const group = groups.get(key) || { name: NO_CATEGORY, latest: '', records: [] };
    if (record.category_name && record.date >= group.latest) {
      group.name = record.category_name;
      group.latest = record.date;
    }
    group.records.push(record);
    groups.set(key, group);
  }
  return groups;
}

/** Sales, tax and profit per category, net of returns, using the same sums as the Summary. */
export function salesByCategory(
  skus: VendorSku[],
  sales: VendorSale[],
  etimsConfig?: Partial<EtimsVendorConfig> | null
): CategorySalesRow[] {
  return [...groupByCategory(sales)]
    .map(([key, group]) => {
      const totals = summarizeBusiness(skus, [], group.records, new Date(), { etimsConfig });
      const units = group.records.reduce(
        (sum, s) => sum + (s.rcpt_ty_cd === 'R' ? -1 : 1) * Math.abs(Number(s.qty) || 0),
        0
      );
      return {
        key,
        name: group.name,
        units: Math.round(units * 1000) / 1000,
        sales: totals.revenue_total,
        returns: totals.tax.credit_notes_total,
        tax: totals.tax.output_vat_total,
        profit: totals.gross_profit,
      };
    })
    .sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
}

export function purchasesByCategory(restocks: VendorRestockPurchase[]): CategoryPurchaseRow[] {
  // The legacy `category` text on a restock is a different field and is left alone.
  return [...groupByCategory(restocks)]
    .map(([key, group]) => ({
      key,
      name: group.name,
      units: Math.round(group.records.reduce((sum, r) => sum + (Number(r.qty) || 0), 0) * 1000) / 1000,
      spent:
        Math.round(
          group.records.reduce((sum, r) => sum + Number(r.total_cost || Number(r.qty || 0) * Number(r.unit_cost || 0)), 0) * 100
        ) / 100,
    }))
    .sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name));
}

function csvText(value: string): string {
  // A leading =, +, - or @ would be read as a formula by a spreadsheet.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function categoryReportCsv(sales: CategorySalesRow[], purchases: CategoryPurchaseRow[]): string {
  return [
    'Sales by category',
    'Category,Units sold,Sales (KES),Returns (KES),Tax (KES),Gross profit (KES)',
    ...sales.map((r) => [csvText(r.name), r.units, r.sales, r.returns, r.tax, r.profit].join(',')),
    '',
    'Purchases by category',
    'Category,Units bought,Spent (KES)',
    ...purchases.map((r) => [csvText(r.name), r.units, r.spent].join(',')),
  ].join('\r\n');
}
