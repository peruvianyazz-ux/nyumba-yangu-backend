import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { api } from '../../lib/api.ts';
import { FIELD_TYPES, fieldsForCategory, type FieldType, type ProductField } from '../../shared/taxonomy/productFields.ts';
import type { ProductFieldData } from '../../shared/taxonomy/types.ts';
import { useProductCategories } from './useProductCategories.ts';

interface Props {
  token: string | null;
  businessKey: string;
  products: Array<{ id: string; name: string; sku_code?: string }>;
  onClose: () => void;
}

type Draft = Record<string, string | string[]>;
const input = 'w-full min-h-[44px] rounded-[8px] border border-[#141414] bg-white px-3 text-base';

/** Fill in the fields that belong to each product's category, and add the business's own. */
export const ProductDetails: React.FC<Props> = ({ token, businessKey, products, onClose }) => {
  const { bySku } = useProductCategories(token, businessKey);
  const [data, setData] = useState<ProductFieldData>({ fields: [], values: [] });
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({});
  const [adding, setAdding] = useState<{ label: string; type: FieldType; unit: string; options: string; required: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const fail = (e: unknown) => setMessage(e instanceof Error ? e.message : 'Could not save. Check your connection and try again.');
  const load = useCallback(() => api.productFields(token).then(setData).catch(fail), [token]);
  useEffect(() => {
    void load();
  }, [load]);

  const product = products.find((p) => p.id === open);
  const category = open ? bySku.get(open) : undefined;
  const fields = category ? fieldsForCategory(category.category_id, data.fields) : [];
  const stored = (skuId: string) => new Map(data.values.filter((v) => v.sku_id === skuId).map((v) => [v.field_id, v.value]));

  const start = (skuId: string) => {
    const saved = stored(skuId);
    const cat = bySku.get(skuId);
    const next: Draft = {};
    for (const f of cat ? fieldsForCategory(cat.category_id, data.fields) : []) {
      const value = saved.get(f.id) || '';
      next[f.id] = f.type === 'choices' ? (value ? (JSON.parse(value) as string[]) : []) : value;
    }
    setDraft(next);
    setMessage('');
    setOpen(skuId);
  };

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

  const save = () =>
    run(async () => {
      const had = stored(open!);
      // Send what is filled in, and blanks only where something is being cleared or is needed.
      const values = Object.fromEntries(
        fields.map((f) => [f.id, draft[f.id] ?? '']).filter(([id, v]) => v.length || had.has(id as string) || fields.find((f) => f.id === id)?.required)
      );
      await api.saveProductFields(token, open!, values);
      return 'Saved.';
    });

  const addField = () =>
    run(async () => {
      await api.addProductField(token, {
        category_id: category!.category_id,
        label: adding!.label,
        type: adding!.type,
        unit: adding!.unit,
        options: adding!.options.split(',').map((o) => o.trim()).filter(Boolean),
        required: adding!.required,
      });
      setAdding(null);
      return 'Field added.';
    });

  const set = (id: string, value: string | string[]) => setDraft((d) => ({ ...d, [id]: value }));
  const pick = (f: ProductField, options: Array<[value: string, label: string]>) => (
    <div className="tx-picks" role="group" aria-label={f.label}>
      {options.map(([value, label]) => {
        const current = draft[f.id];
        const on = Array.isArray(current) ? current.includes(value) : current === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            className={`tx-button ${on ? 'tx-primary' : ''}`}
            onClick={() => {
              if (f.type === 'choices') {
                const list = (current as string[]) || [];
                set(f.id, on ? list.filter((v) => v !== value) : [...list, value]);
              } else set(f.id, on ? '' : value);
            }}
          >
            {label}
          </button>
        );
      })}
    </div>
  );

  const q = query.trim().toLowerCase();
  const shown = products.filter((p) => !q || `${p.name} ${p.sku_code || ''}`.toLowerCase().includes(q));
  const back = () => {
    setMessage('');
    if (adding) setAdding(null);
    else if (open) setOpen(null);
    else onClose();
  };

  return createPortal(
    <div className="tx" role="dialog" aria-modal="true" aria-label="Product details">
      <header className="tx-head">
        <div className="min-w-0">
          <h1>{adding ? 'Add a field' : product ? product.name : 'Product details'}</h1>
          <p className="tx-muted">
            {adding
              ? `Applies to every product in ${category?.name}.`
              : product
                ? category?.name || 'No category'
                : 'Choose a product to fill in its details.'}
          </p>
        </div>
        {!open && (
          <label className="tx-search">
            <Search aria-hidden className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            <span className="sr-only">Search products</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search products" />
          </label>
        )}
        <button type="button" className="tx-icon" onClick={back} aria-label={open ? 'Back' : 'Close'}>
          <X className="w-5 h-5" strokeWidth={1.5} />
        </button>
      </header>
      <div className="tx-main">
        {!open ? (
          shown.length ? (
            <ul className="tx-grid">
              {shown.map((p) => {
                const cat = bySku.get(p.id);
                const list = cat ? fieldsForCategory(cat.category_id, data.fields) : [];
                const saved = stored(p.id);
                const missing = list.filter((f) => f.required && !saved.has(f.id)).length;
                return (
                  <li key={p.id} className="tx-cell tx-pickable">
                    <button type="button" className="w-full text-left min-h-[56px] px-4 py-3" onClick={() => start(p.id)}>
                      <strong className="block">{p.name}</strong>
                      <span className="tx-muted block">
                        {!cat ? 'No category' : `${list.filter((f) => saved.has(f.id)).length} of ${list.length} filled`}
                        {missing ? ` · ${missing} needed` : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="tx-message">
              <p>{products.length ? 'No products match.' : 'Add products in Inventory first.'}</p>
            </div>
          )
        ) : !category ? (
          <div className="tx-message">
            <p>Set this product’s category first, under Set categories.</p>
          </div>
        ) : adding ? (
          <div className="p-4 space-y-4">
            <label className="block space-y-1">
              <span className="font-semibold">Name</span>
              <input className={input} maxLength={40} value={adding.label} onChange={(e) => setAdding({ ...adding, label: e.target.value })} />
            </label>
            <div className="space-y-1">
              <span className="font-semibold">Kind</span>
              <div className="tx-picks">
                {(Object.keys(FIELD_TYPES) as FieldType[]).map((type) => (
                  <button
                    key={type}
                    type="button"
                    aria-pressed={adding.type === type}
                    className={`tx-button ${adding.type === type ? 'tx-primary' : ''}`}
                    onClick={() => setAdding({ ...adding, type })}
                  >
                    {FIELD_TYPES[type]}
                  </button>
                ))}
              </div>
            </div>
            {adding.type === 'number' && (
              <label className="block space-y-1">
                <span className="font-semibold">Unit, if any</span>
                <input className={input} maxLength={12} value={adding.unit} onChange={(e) => setAdding({ ...adding, unit: e.target.value })} />
              </label>
            )}
            {(adding.type === 'choice' || adding.type === 'choices') && (
              <label className="block space-y-1">
                <span className="font-semibold">Choices, separated by commas</span>
                <input className={input} value={adding.options} onChange={(e) => setAdding({ ...adding, options: e.target.value })} />
              </label>
            )}
            <label className="flex items-center gap-3 min-h-[44px]">
              <input type="checkbox" className="w-5 h-5 accent-[#141414]" checked={adding.required} onChange={(e) => setAdding({ ...adding, required: e.target.checked })} />
              <span>Must be filled in</span>
            </label>
          </div>
        ) : (
          <div className="p-4 flex flex-wrap items-start gap-4">
            {!fields.length && <p>This category has no fields yet. Add one below.</p>}
            {fields.map((f) => (
              <div key={f.id} className="flex-[1_1_280px] space-y-1">
                <div className="flex items-center justify-between gap-3 min-h-[44px]">
                  <span className="font-semibold">
                    {f.label}
                    {f.unit ? ` (${f.unit})` : ''}
                    {f.required ? ' · needed' : ''}
                  </span>
                  {f.id.startsWith('own.') && (
                    <button
                      type="button"
                      className="tx-muted underline min-h-[44px]"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Remove the field "${f.label}" from ${category.name}?`)) {
                          void run(async () => {
                            await api.removeProductField(token, f.id);
                            return 'Field removed.';
                          });
                        }
                      }}
                    >
                      Remove field
                    </button>
                  )}
                </div>
                {f.type === 'yesno' ? (
                  pick(f, [['yes', 'Yes'], ['no', 'No']])
                ) : f.type === 'choice' || f.type === 'choices' ? (
                  pick(f, (f.options || []).map((o) => [o, o]))
                ) : (
                  <input
                    className={input}
                    aria-label={f.label}
                    type={f.type === 'date' ? 'date' : 'text'}
                    inputMode={f.type === 'number' ? 'decimal' : undefined}
                    maxLength={200}
                    value={(draft[f.id] as string) || ''}
                    onChange={(e) => set(f.id, e.target.value)}
                  />
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <footer className="tx-foot">
        <p role="status">{message || (open ? '' : `${products.length} products`)}</p>
        {adding ? (
          <button type="button" className="tx-button tx-primary" disabled={busy || !adding.label.trim()} onClick={() => void addField()}>
            Add field
          </button>
        ) : (
          category && (
            <>
              <button type="button" className="tx-button" onClick={() => setAdding({ label: '', type: 'text', unit: '', options: '', required: false })}>
                Add a field
              </button>
              <button type="button" className="tx-button tx-primary" disabled={busy || !fields.length} onClick={() => void save()}>
                {busy ? 'Saving' : 'Save'}
              </button>
            </>
          )
        )}
      </footer>
    </div>,
    document.body
  );
};
