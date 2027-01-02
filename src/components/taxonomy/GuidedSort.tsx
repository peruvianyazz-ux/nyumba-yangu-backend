import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { sortGroups, suggestionLabel } from '../../shared/taxonomy/browse.ts';
import { CategoryBrowser, useCategories } from './CategoryBrowser.tsx';
import { useProductCategories } from './useProductCategories.ts';

interface Props {
  token: string | null;
  businessKey: string;
  businessTypeName: string;
  products: Array<{ id: string; name: string }>;
}

/**
 * Offers to sort products that have no category, one suggested category at a time.
 * Nothing is filed until the person confirms it.
 */
export const GuidedSort: React.FC<Props> = ({ token, businessKey, businessTypeName, products }) => {
  const { bySku, assign, loaded } = useProductCategories(token, businessKey);
  const { data } = useCategories(token, businessKey);
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  // Ticks the person changed: suggested products start ticked, the rest unticked.
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const groups = useMemo(() => sortGroups(products, data?.categories || []), [products, data]);
  const unsorted = products.filter((p) => !bySku.has(p.id));
  if (!loaded || !data?.published || (!unsorted.length && !open)) return null;

  const names = new Map(products.map((p) => [p.id, p.name]));
  const left = groups
    .map((g) => ({ ...g, key: g.category?.id || '', ids: g.ids.filter((id) => !bySku.has(id)) }))
    .filter((g) => g.ids.length && !skipped.has(g.key));
  const group = left[0];
  const ticked = group ? group.ids.filter((id) => flipped.has(id) !== Boolean(group.category)) : [];
  const count = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`;

  const start = () => {
    setSkipped(new Set());
    setFlipped(new Set());
    setMessage('');
    setOpen(true);
  };

  const save = async (categoryId: string) => {
    setChoosing(false);
    setBusy(true);
    setMessage('');
    try {
      await assign(ticked, categoryId);
      setMessage(`Saved ${count(ticked.length)}.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) =>
    setFlipped((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  return (
    <>
      {unsorted.length > 0 && (
        <button
          type="button"
          onClick={start}
          className="min-h-11 rounded-[8px] border border-[#141414] bg-[#141414] px-4 text-xs font-bold text-white"
        >
          Sort {count(unsorted.length)} without a category
        </button>
      )}
      {open &&
        createPortal(
          <div className="tx" role="dialog" aria-modal="true" aria-label="Sort products">
            <header className="tx-head">
              <div className="min-w-0">
                <h1>{group ? (group.category ? suggestionLabel(group.category, data.categories) : 'No suggestion') : 'Sort products'}</h1>
                <p className="tx-muted">
                  {products.length - unsorted.length} of {products.length} have a category.
                </p>
              </div>
              <button type="button" className="tx-icon" onClick={() => setOpen(false)} aria-label="Close">
                <X className="w-5 h-5" strokeWidth={1.5} />
              </button>
            </header>
            <div className="tx-main">
              {group ? (
                <>
                  <p className="px-4 py-3 border-b border-[#E2E2E2]">
                    {group.category
                      ? 'These names point to this category. Untick any that do not belong.'
                      : 'Tick the products that belong together, then choose their category.'}
                  </p>
                  <ul className="tx-grid">
                    {group.ids.map((id) => (
                      <li key={id} className="tx-cell tx-pickable">
                        <label>
                          <input type="checkbox" checked={ticked.includes(id)} onChange={() => toggle(id)} />
                          <span className="min-w-0">
                            <strong>{names.get(id)}</strong>
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <div className="tx-message">
                  <p>
                    {unsorted.length
                      ? `${count(unsorted.length)} still without a category. You can sort them later.`
                      : 'Every product has a category.'}
                  </p>
                </div>
              )}
            </div>
            <footer className="tx-foot">
              <p role="status">{message || (group ? `${ticked.length} ticked` : '')}</p>
              {group ? (
                <>
                  <button type="button" className="tx-button" disabled={busy} onClick={() => setSkipped((s) => new Set(s).add(group.key))}>
                    Skip
                  </button>
                  <button
                    type="button"
                    className={`tx-button ${group.category ? '' : 'tx-primary'}`}
                    disabled={!ticked.length || busy}
                    onClick={() => setChoosing(true)}
                  >
                    {group.category ? 'Choose another' : 'Choose category'}
                  </button>
                  {group.category && (
                    <button
                      type="button"
                      className="tx-button tx-primary"
                      disabled={!ticked.length || busy}
                      onClick={() => void save(group.category!.id)}
                    >
                      {busy ? 'Saving' : `Confirm ${count(ticked.length)}`}
                    </button>
                  )}
                </>
              ) : (
                <button type="button" className="tx-button tx-primary" onClick={() => setOpen(false)}>
                  Done
                </button>
              )}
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
        )}
    </>
  );
};
