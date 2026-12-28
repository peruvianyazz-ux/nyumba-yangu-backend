import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { createCategoryRanker, matchesDepartment, suggestionLabel, type CategoryCandidate } from '../../shared/taxonomy/browse.ts';
import { CategoryBrowser, useCategories } from './CategoryBrowser.tsx';
import { CategoryChips } from './CategoryChips.tsx';
import { StoreAisleManager } from './StoreAisleManager.tsx';
import { useProductCategories } from './useProductCategories.ts';

const MATCH_FIELD_LABELS: Record<string, string> = {
  name: 'product name',
  description: 'description',
  specs: 'specifications',
  attributes: 'product details',
  brand: 'brand',
};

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
  const [reviewingSuggestions, setReviewingSuggestions] = useState<string[] | null>(null);

  const { data } = useCategories(token, businessKey);
  const rankCategory = useMemo(() => createCategoryRanker(data?.categories || []), [data]);
  const suggestions = useMemo(() => {
    const ranked = new Map<string, CategoryCandidate>();
    for (const product of products) {
      const best = rankCategory({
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
  }, [products, bySku, rankCategory]);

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

  // Bulk suggestions are reviewed in Maze's own dialog; no native confirmation popup.
  const applySuggestions = async (ids: string[]) => {
    const valid = ids.filter((id) => suggestions.has(id));
    if (!valid.length) return;
    setBusy(true);
    setMessage('');
    try {
      await assignMany(valid.map((id) => ({
        sku_id: id,
        category_id: suggestions.get(id)!.category.id,
      })));
      setMessage(`Saved ${valid.length} ${valid.length === 1 ? 'product' : 'products'} in one validated batch. Review any remaining suggestions individually.`);
      setReviewingSuggestions(null);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const accept = (ids: string[]) => {
    const valid = ids.filter((id) => suggestions.has(id));
    if (!valid.length) return;
    if (valid.length > 1) setReviewingSuggestions(valid);
    else void applySuggestions(valid);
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
                        {' in '}{candidate.matchedFields.map((field) => MATCH_FIELD_LABELS[field] || field).join(', ')}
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
      {reviewingSuggestions && (
        <div className="fixed inset-0 z-[10050] flex items-center justify-center bg-black/45 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label="Review category suggestions">
          <section className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900">Review category suggestions</h2>
                <p className="mt-1 text-xs text-slate-600">Nothing changes until you confirm. Check the suggested category and its matching evidence.</p>
              </div>
              <button type="button" className="tx-icon shrink-0" onClick={() => setReviewingSuggestions(null)} aria-label="Close review">
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100">
              {reviewingSuggestions.map((id) => {
                const product = products.find((item) => item.id === id);
                const candidate = suggestions.get(id);
                if (!product || !candidate) return null;
                return (
                  <div key={id} className="space-y-1 px-4 py-3">
                    <p className="text-sm font-semibold text-slate-900">{product.name}</p>
                    <p className="text-xs text-slate-600">Current: {bySku.get(id)?.name || 'No category'}</p>
                    <p className="text-sm text-slate-800">Suggested: <strong>{suggestionLabel(candidate.category, data?.categories || [])}</strong></p>
                    <p className="text-xs text-slate-500">
                      {candidate.confidence} confidence · matched {candidate.matchedTerms.slice(0, 2).join(', ')} in {candidate.matchedFields.map((field) => MATCH_FIELD_LABELS[field] || field).join(', ')}
                    </p>
                  </div>
                );
              })}
            </div>
            <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-4 py-3">
              <button type="button" className="tx-button" disabled={busy} onClick={() => setReviewingSuggestions(null)}>Cancel</button>
              <button type="button" className="tx-button tx-primary" disabled={busy} onClick={() => void applySuggestions(reviewingSuggestions)}>
                {busy ? 'Saving' : `Confirm ${reviewingSuggestions.length} classifications`}
              </button>
            </footer>
          </section>
        </div>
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
