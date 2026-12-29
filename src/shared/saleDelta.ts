import type { VendorSale, VendorSku } from './types.ts';

export interface SaleResult {
  /** Set when skus and sales hold only what this sale changed. */
  delta?: boolean;
  skus?: VendorSku[];
  sales?: VendorSale[];
  /** Lines voided, for a reply that holds only changes. */
  removed_sale_ids?: string[];
  removed_sku_ids?: string[];
}

/** The full product list and sales history after a sale, whichever kind of reply came back. */
export function mergeSaleResult(
  current: { skus: VendorSku[]; sales: VendorSale[] },
  res: SaleResult
): { skus: VendorSku[]; sales: VendorSale[] } {
  // Some replies carry only one of the two lists; the other is kept.
  if (!res.delta) return { skus: res.skus || current.skus, sales: res.sales || current.sales };
  const skus = res.skus || [];
  const sales = res.sales || [];
  const changedSkus = new Map(skus.map((sku) => [sku.id, sku]));
  const changedSales = new Map(sales.map((sale) => [sale.id, sale]));
  const merge = <T extends { id: string }>(list: T[], changed: Map<string, T>) => {
    const next = list.map((item) => {
      const replacement = changed.get(item.id);
      changed.delete(item.id);
      return replacement || item;
    });
    return { next, added: [...changed.values()] };
  };
  const gone = new Set(res.removed_sku_ids || []);
  const mergedSkus = merge(current.skus.filter((sku) => !gone.has(sku.id)), changedSkus);
  const removed = new Set(res.removed_sale_ids || []);
  const mergedSales = merge(current.sales.filter((sale) => !removed.has(sale.id)), changedSales);
  return {
    // Both lists are newest first.
    skus: [...mergedSkus.added, ...mergedSkus.next],
    sales: [...mergedSales.added, ...mergedSales.next],
  };
}
