import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { matchesDepartment, rankCategoryCandidates, suggestionLabel, type CategoryCandidate } from '../../shared/taxonomy/browse.ts';
import { CategoryBrowser, useCategories } from './CategoryBrowser.tsx';
import { CategoryChips } from './CategoryChips.tsx';
import { StoreAisleManager } from './StoreAisleManager.tsx';
import { useProductCategories } from './useProductCategories.ts';

interface Props {
  token: string | null;
  businessKey: string;
  businessTypeName: string;
  canManageAisles: boolean;
  products: Array<{ id: string; name: string; sku_code?: string; brand?: string; description?: string; specs?: string; barcode?: string; custom_fields?: Record<string, string> }>;
  onClose: () => void;
}

/** Review and file both new and already-published seller products without silently changing them. */
export const ProductCategoriser: React.FC<Props> = ({ token, businessKey, businessTypeName, canManageAisles, products, onClose }) => {
  const { bySku, assign, assignMany } = useProductCategories(token, businessKey);
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [choosing, setChoosing] = useState(false);
  const [aislesOpen, setAislesOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const { data } = useCategories(token, businessKey);
  const suggestions = useMemo(() => {
    const categories = data?.categories || [];
    const ranked = new Map<string, CategoryCandidate>();
    for (const product of products) {
      const best = rankCategoryCandidates(categories, {
        name: product.name,
        brand: product.brand,
        description: product.description,
        specs: product.specs,
        barcode: product.barcode,
        attributes: product.custom_fields,
      }, 1)[0];
      const current = bySku.get(product.id);
      if (best && best.confidence !== 'low' && best.category.id !== current?.category_id) ranked.set(product.id, best);
    }
    return ranked;
  }, [products, bySku, data]);

  const q = query.trim().toLowerCase();
  const shown = products.filter(
    (p) =>
      matchesDepartment(bySku.get(p.id)?.department, department) &&
      (!q || `${p.name} ${p.sku_code || ''} ${p.brand || ''}`.toLowerCase().includes(q))
  );
  const allShown = shown.length > 0 && shown.every((p) => picked.has(p.id));

  const toggle = (ids: string[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });

  const save = async (categoryId: string | null) => {
    setChoosing(false);
    setBusy(true);
    setMessage('');
    try {
      await assign([...picked], categoryId);
      setMessage(`Saved ${picked.size} ${picked.size === 1 ? 'product' : 'products'}.`);
      setPicked(new Set());
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  // Every suggested change is seller-confirmed; bulk acceptance shows the proposed mapping first.
  const accept = async (ids: string[]) => {
    const valid = ids.filter((id) => suggestions.has(id));
    if (!valid.length) return;
    if (valid.length > 1) {
      const lines = valid.slice(0, 12).map((id) => {
        const product = products.find((p) => p.id === id);
        const candidate = suggestions.get(id)!;
        return `${product?.name}: ${suggestionLabel(candidate.category, data!.categories)} (${candidate.confidence} confidence)`;
      });
      const more = valid.length > 12 ? `\nand ${valid.length - 12} more` : '';
      if (!window.confirm(`Review these category suggestions before saving?\n\n${lines.join('\n')}${more}`)) return;
    }
    setBusy(true);
    setMessage('');
    try {
      await assignMany(valid.map((id) => ({
        sku_id: id,
        category_id: suggestions.get(id)!.category.id,
      })));
      setMessage(`Saved ${valid.length} ${valid.length === 1 ? 'product' : 'products'} in one validated batch. Review any remaining suggestions individually.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="tx tx-product-categoriser" role="dialog" aria-modal="true" aria-label="Product categories">
      <header className="tx-head">
        <div className="min-w-0">
          <h1>Product categories</h1>
          <p className="tx-muted">Review suggested categories for new and already-listed products.</p>
        </div>
        <label className="tx-search">
          <Search aria-hidden className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span className="sr-only">Search products</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search products, SKU or brand" />
        </label>
        {canManageAisles && (
          <button type="button" className="tx-button min-h-11 shrink-0" onClick={() => setAislesOpen(true)}>
            Store aisles
          </button>
        )}
        <button type="button" className="tx-icon" onClick={onClose} aria-label="Close">
          <X className="w-5 h-5" strokeWidth={1.5} />
        </button>
      </header>
      <CategoryChips departments={products.map((p) => bySku.get(p.id)?.department)} value={department} onChange={setDepartment} />
      {suggestions.size > 0 && (
        <div className="tx-picks px-4 py-2 border-b border-[#E2E2E2] flex flex-wrap items-center gap-2">
          <span className="text-xs text-slate-600">{suggestions.size} suggested reclassifications</span>
          <button type="button" className="tx-button" disabled={busy} onClick={() => void accept([...suggestions.keys()])}>
            Review and use suggestions
          </button>
        </div>
      )}
      <div className="tx-main">
        {shown.length ? (
          <ul className="tx-grid">
            {shown.map((p) => {
              const candidate = suggestions.get(p.id);
              return (
                <li key={p.id} className="tx-cell tx-pickable">
                  <label>
                    <input type="checkbox" checked={picked.has(p.id)} onChange={(e) => toggle([p.id], e.target.checked)} />
                    <span className="min-w-0">
                      <strong>{p.name}</strong>
                      <span className="tx-muted">Current: {bySku.get(p.id)?.name || 'No category'}</span>
                    </span>
                  </label>
                  {candidate && (
                    <div className="mx-4 mb-3 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-slate-600">
                        Suggested: {suggestionLabel(candidate.category, data?.categories || [])}
                        {' · '}{candidate.confidence} confidence
                        {' · Matched '}{candidate.matchedTerms.slice(0, 2).join(', ')}
                        {' in '}{candidate.matchedFields.map((field) => ({
                          name: 'product name',
                          description: 'description',
                          specs: 'specifications',
                          attributes: 'product details',
                          brand: 'brand',
                        }[field] || field)).join(', ')}
                      </span>
                      <button type="button" className="tx-button" disabled={busy} onClick={() => void accept([p.id])}>
                        Confirm category
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="tx-message">
            <p>{products.length ? 'No products match.' : 'Add products in Inventory first.'}</p>
          </div>
        )}
      </div>
      <footer className="tx-foot">
        <button type="button" className="tx-button" onClick={() => toggle(shown.map((p) => p.id), !allShown)} disabled={!shown.length}>
          {allShown ? 'Untick all' : 'Tick all'}
        </button>
        <p role="status">{message || `${picked.size} ticked`}</p>
        <button type="button" className="tx-button" disabled={!picked.size || busy} onClick={() => void save(null)}>
          Remove category
        </button>
        <button type="button" className="tx-button tx-primary" disabled={!picked.size || busy} onClick={() => setChoosing(true)}>
          {busy ? 'Saving' : 'Choose category'}
        </button>
      </footer>
      {aislesOpen && canManageAisles && (
        <StoreAisleManager
          token={token}
          businessKey={businessKey}
          businessTypeName={businessTypeName}
          onClose={() => setAislesOpen(false)}
        />
      )}
      {choosing && (
        <CategoryBrowser
          token={token}
          businessKey={businessKey}
          businessTypeName={businessTypeName}
          onPick={(id) => void save(id)}
          onClose={() => setChoosing(false)}
        />
      )}
    </div>,
    document.body
  );
};
