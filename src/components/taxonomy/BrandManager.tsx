import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { api } from '../../lib/api.ts';
import type { BrandList } from '../../shared/taxonomy/types.ts';

interface Props {
  token: string | null;
  products: Array<{ id: string; name: string; sku_code?: string; brand?: string }>;
  onClose: () => void;
}

const STATUS = { TEMPORARY: 'Not verified', PENDING: 'Waiting for review', VERIFIED: 'Verified', REJECTED: 'Not accepted' } as const;
const count = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Give products a brand from the business's own list, and ask for brands to be verified. */
export const BrandManager: React.FC<Props> = ({ token, products, onClose }) => {
  const [data, setData] = useState<BrandList>({ brands: [], assignments: [] });
  const [view, setView] = useState<'products' | 'brands'>('products');
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const fail = (e: unknown) => setMessage(e instanceof Error ? e.message : 'Could not save. Check your connection and try again.');
  const load = useCallback(() => api.brands(token).then(setData).catch(fail), [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (task: () => Promise<string>) => {
    setBusy(true);
    setMessage('');
    try {
      const done = await task();
      await load();
      setMessage(done);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const assign = async (ids: string[], brandId: string | null) => {
    for (let i = 0; i < ids.length; i += 500) await api.setProductBrand(token, ids.slice(i, i + 500), brandId);
  };
  const give = (brandId: string | null) =>
    run(async () => {
      await assign([...picked], brandId);
      const n = picked.size;
      setPicked(new Set());
      setPicking(false);
      setQuery('');
      return `Saved ${count(n)}.`;
    });
  const addAndGive = (name: string) =>
    run(async () => {
      const { brand } = await api.addBrand(token, name);
      if (picked.size) await assign([...picked], brand.id);
      setPicked(new Set());
      setPicking(false);
      setQuery('');
      return `Added ${brand.name}.`;
    });

  const brandOf = new Map(data.assignments.map((a) => [a.sku_id, data.brands.find((b) => b.id === a.brand_id)?.name]));
  const q = query.trim().toLowerCase();
  const shownProducts = products.filter((p) => !q || `${p.name} ${p.sku_code || ''} ${p.brand || ''}`.toLowerCase().includes(q));
  const shownBrands = data.brands.filter((b) => !q || b.name.toLowerCase().includes(q));
  const allShown = shownProducts.length > 0 && shownProducts.every((p) => picked.has(p.id));
  const toggle = (ids: string[], on: boolean) =>
    setPicked((prev) => {
      const next = new Set(prev);
      for (const id of ids) on ? next.add(id) : next.delete(id);
      return next;
    });
  // Brand names already typed on products that are not in the list yet. Nothing changes until tapped.
  const typed = [...new Set(products.filter((p) => !brandOf.get(p.id)).map((p) => (p.brand || '').trim()).filter(Boolean))].filter(
    (name, i, all) => all.findIndex((other) => same(other, name)) === i && !data.brands.some((b) => same(b.name, name))
  );
  const addTyped = (name: string) =>
    run(async () => {
      const { brand } = await api.addBrand(token, name);
      const ids = products.filter((p) => !brandOf.get(p.id) && same(p.brand || '', name)).map((p) => p.id);
      await assign(ids, brand.id);
      return `Added ${brand.name} to ${count(ids.length)}.`;
    });
  const showBrands = picking || view === 'brands';

  return createPortal(
    <div className="tx" role="dialog" aria-modal="true" aria-label="Brands">
      <header className="tx-head">
        <div className="min-w-0">
          <h1>{picking ? 'Choose a brand' : 'Brands'}</h1>
          <p className="tx-muted">{picking ? 'Search, or type a new name to add it.' : 'Tick products, then set their brand.'}</p>
        </div>
        <label className="tx-search">
          <Search aria-hidden className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span className="sr-only">{showBrands ? 'Search or add a brand' : 'Search products'}</span>
          <input
            type="search"
            value={query}
            maxLength={60}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={showBrands ? 'Search or add a brand' : 'Search products'}
          />
        </label>
        <button type="button" className="tx-icon" onClick={picking ? () => setPicking(false) : onClose} aria-label={picking ? 'Back' : 'Close'}>
          <X className="w-5 h-5" strokeWidth={1.5} />
        </button>
      </header>
      {!picking && (
        <div className="tx-picks px-4 py-2 border-b border-[#E2E2E2]">
          {(['products', 'brands'] as const).map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              className={`tx-button ${view === v ? 'tx-primary' : ''}`}
              onClick={() => {
                setView(v);
                setQuery('');
              }}
            >
              {v === 'products' ? 'Products' : `My brands (${data.brands.length})`}
            </button>
          ))}
        </div>
      )}
      <div className="tx-main">
        {showBrands ? (
          <ul className="tx-grid">
            {q && !data.brands.some((b) => same(b.name, q)) && (
              <li className="tx-cell">
                <button type="button" className="tx-button tx-primary" disabled={busy} onClick={() => void addAndGive(query.trim())}>
                  Add “{query.trim()}”
                </button>
              </li>
            )}
            {shownBrands.map((b) => (
              <li key={b.id} className="tx-cell">
                <h3>{b.name}</h3>
                <p className="tx-muted">
                  {STATUS[b.status]} · {count(data.assignments.filter((a) => a.brand_id === b.id).length)}
                </p>
                {picking ? (
                  <button type="button" className="tx-button" disabled={busy} onClick={() => void give(b.id)}>
                    Use this brand
                  </button>
                ) : (
                  (b.status === 'TEMPORARY' || b.status === 'REJECTED') && (
                    <button
                      type="button"
                      className="tx-button"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api.verifyBrand(token, b.id);
                          return `Sent ${b.name} for review.`;
                        })
                      }
                    >
                      Ask to verify
                    </button>
                  )
                )}
              </li>
            ))}
            {!q &&
              !picking &&
              typed.map((name) => (
                <li key={name} className="tx-cell">
                  <h3>{name}</h3>
                  <p className="tx-muted">Typed on your products</p>
                  <button type="button" className="tx-button" disabled={busy} onClick={() => void addTyped(name)}>
                    Add to my brands
                  </button>
                </li>
              ))}
            {!q && !data.brands.length && (picking || !typed.length) && (
              <li className="tx-cell">
                <p>Type a brand name in the search box to add your first one.</p>
              </li>
            )}
          </ul>
        ) : shownProducts.length ? (
          <ul className="tx-grid">
            {shownProducts.map((p) => (
              <li key={p.id} className="tx-cell tx-pickable">
                <label>
                  <input type="checkbox" checked={picked.has(p.id)} onChange={(e) => toggle([p.id], e.target.checked)} />
                  <span className="min-w-0">
                    <strong>{p.name}</strong>
                    <span className="tx-muted">{brandOf.get(p.id) || 'No brand'}</span>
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
        {!showBrands && (
          <button
            type="button"
            className="tx-button"
            disabled={!shownProducts.length}
            onClick={() => toggle(shownProducts.map((p) => p.id), !allShown)}
          >
            {allShown ? 'Untick all' : 'Tick all'}
          </button>
        )}
        <p role="status">{message || `${picked.size} ticked`}</p>
        {!showBrands && (
          <>
            <button type="button" className="tx-button" disabled={!picked.size || busy} onClick={() => void give(null)}>
              Remove brand
            </button>
            <button
              type="button"
              className="tx-button tx-primary"
              disabled={!picked.size || busy}
              onClick={() => {
                setPicking(true);
                setQuery('');
              }}
            >
              Set brand
            </button>
          </>
        )}
      </footer>
    </div>,
    document.body
  );
};
