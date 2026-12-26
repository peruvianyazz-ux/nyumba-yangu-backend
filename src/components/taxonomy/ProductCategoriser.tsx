import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { matchesDepartment } from '../../shared/taxonomy/browse.ts';
import { CategoryBrowser } from './CategoryBrowser.tsx';
import { CategoryChips } from './CategoryChips.tsx';
import { useProductCategories } from './useProductCategories.ts';

interface Props {
  token: string | null;
  businessKey: string;
  businessTypeName: string;
  products: Array<{ id: string; name: string; sku_code?: string }>;
  onClose: () => void;
}

/** File many products at once: tick them, then choose one category. */
export const ProductCategoriser: React.FC<Props> = ({ token, businessKey, businessTypeName, products, onClose }) => {
  const { bySku, assign } = useProductCategories(token, businessKey);
  const [query, setQuery] = useState('');
  const [department, setDepartment] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const q = query.trim().toLowerCase();
  const shown = products.filter(
    (p) =>
      matchesDepartment(bySku.get(p.id)?.department, department) &&
      (!q || `${p.name} ${p.sku_code || ''}`.toLowerCase().includes(q))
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

  return createPortal(
    <div className="tx" role="dialog" aria-modal="true" aria-label="Product categories">
      <header className="tx-head">
        <div className="min-w-0">
          <h1>Product categories</h1>
          <p className="tx-muted">Tick products, then choose where they belong.</p>
        </div>
        <label className="tx-search">
          <Search aria-hidden className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span className="sr-only">Search products</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search products" />
        </label>
        <button type="button" className="tx-icon" onClick={onClose} aria-label="Close">
          <X className="w-5 h-5" strokeWidth={1.5} />
        </button>
      </header>
      <CategoryChips departments={products.map((p) => bySku.get(p.id)?.department)} value={department} onChange={setDepartment} />
      <div className="tx-main">
        {shown.length ? (
          <ul className="tx-grid">
            {shown.map((p) => (
              <li key={p.id} className="tx-cell tx-pickable">
                <label>
                  <input type="checkbox" checked={picked.has(p.id)} onChange={(e) => toggle([p.id], e.target.checked)} />
                  <span className="min-w-0">
                    <strong>{p.name}</strong>
                    <span className="tx-muted">{bySku.get(p.id)?.name || 'No category'}</span>
                  </span>
                </label>
              </li>
            ))}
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
