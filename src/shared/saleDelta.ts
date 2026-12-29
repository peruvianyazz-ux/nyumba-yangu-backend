import type { VendorSale, VendorSku } from './types.ts';

export interface SaleResult {
  /** Set when skus and sales hold only what this sale changed. */
  delta?: boolean;
  skus?: VendorSku[];
  sales?: VendorSale[];
}

/** The full product list and sales history after a sale, whichever kind of reply came back. */
export function mergeSaleResult(
  current: { skus: VendorSku[]; sales: VendorSale[] },
  res: SaleResult
): { skus: VendorSku[]; sales: VendorSale[] } {
  const skus = res.skus || [];
  const sales = res.sales || [];
  if (!res.delta) return { skus, sales };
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
  const mergedSkus = merge(current.skus, changedSkus);
  const mergedSales = merge(current.sales, changedSales);
  return {
    skus: [...mergedSkus.next, ...mergedSkus.added],
    // Sales are listed newest first.
    sales: [...mergedSales.added, ...mergedSales.next],
  };
}
