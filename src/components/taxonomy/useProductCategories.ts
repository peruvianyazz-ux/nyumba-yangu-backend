import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../../lib/api.ts';
import type { ProductCategory } from '../../shared/taxonomy/types.ts';

const CHANGED = 'maze:product-categories';

/** Which category each product is filed under. A copy stays on the device for offline use. */
export function useProductCategories(token: string | null, businessKey: string) {
  const storageKey = `maze.productCategories.${businessKey}`;
  const [assignments, setAssignments] = useState<ProductCategory[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || '[]');
    } catch {
      return [];
    }
  });
  // True once the server has answered, so a new device is not mistaken for an unsorted shop.
  const [loaded, setLoaded] = useState(false);
  const load = useCallback(() => {
    if (!token) return;
    api
      .productCategories(token)
      .then((res) => {
        setAssignments(res.assignments);
        setLoaded(true);
        try {
          localStorage.setItem(storageKey, JSON.stringify(res.assignments));
        } catch {
          /* Storage is full or blocked; the screen still works. */
        }
      })
      .catch(() => {
        /* Offline: keep the saved copy. */
      });
  }, [token, storageKey]);
  useEffect(() => {
    load();
    window.addEventListener(CHANGED, load);
    return () => window.removeEventListener(CHANGED, load);
  }, [load]);
  const bySku = useMemo(() => new Map(assignments.map((a) => [a.sku_id, a])), [assignments]);
  const assign = useCallback(
    async (skuIds: string[], categoryId: string | null) => {
      for (let i = 0; i < skuIds.length; i += 500) {
        await api.setProductCategory(token, skuIds.slice(i, i + 500), categoryId);
      }
      window.dispatchEvent(new Event(CHANGED));
    },
    [token]
  );
  return { bySku, assign, loaded };
}
