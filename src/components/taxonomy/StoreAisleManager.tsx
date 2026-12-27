import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { api } from '../../lib/api.ts';
import { categoryPath, indexCategories } from '../../shared/taxonomy/browse.ts';
import type { StoreAisle } from '../../shared/taxonomy/types.ts';
import { useCategories } from './CategoryBrowser.tsx';

interface Props {
  token: string | null;
  businessKey: string;
  businessTypeName: string;
  onClose: () => void;
}

/** Configure the shop-floor aisle assigned to each standard product category. */
export function StoreAisleManager({ token, businessKey, businessTypeName, onClose }: Props) {
  const { data, error: categoryError, retry } = useCategories(token, businessKey);
  const [aisles, setAisles] = useState<StoreAisle[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [description, setDescription] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api.storeAisles(token);
      setAisles(result.aisles);
      if (!result.aisles.length) setFormOpen(true);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not load store aisles.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const index = useMemo(() => indexCategories(data?.categories || []), [data]);
  const shownCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.categories || []).filter((category) =>
      !q || categoryPath(index, category.id).toLowerCase().includes(q) ||
      category.aliases.some((alias) => alias.toLowerCase().includes(q))
    );
  }, [data, index, query]);

  const startNew = () => {
    setFormOpen(true);
    setEditingId(null);
    setName('');
    setCode('');
    setDescription('');
    setSelected(new Set());
    setQuery('');
    setMessage('');
  };

  const edit = (aisle: StoreAisle) => {
    setFormOpen(true);
    setEditingId(aisle.aisle_id);
    setName(aisle.name);
    setCode(aisle.code || '');
    setDescription(aisle.description || '');
    setSelected(new Set(aisle.categories.map((category) => category.category_id)));
    setQuery('');
    setMessage('');
  };

  const save = async () => {
    if (!name.trim()) {
      setMessage('Enter an aisle name first.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await api.saveStoreAisle(token, {
        ...(editingId ? { aisle_id: editingId } : {}),
        name: name.trim(),
        code: code.trim(),
        description: description.trim(),
        category_ids: [...selected],
      });
      await load();
      setEditingId(null);
      setFormOpen(false);
      setName('');
      setCode('');
      setDescription('');
      setSelected(new Set());
      setMessage('Aisle and category assignments saved.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save this aisle.');
    } finally {
      setBusy(false);
    }
  };

  const toggle = (id: string) => setSelected((previous) => {
    const next = new Set(previous);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const toggleVisible = () => setSelected((previous) => {
    const next = new Set(previous);
    const allSelected = shownCategories.length > 0 && shownCategories.every((category) => next.has(category.id));
    for (const category of shownCategories) {
      if (allSelected) next.delete(category.id);
      else next.add(category.id);
    }
    return next;
  });

  return createPortal(
    <div className="tx tx-aisle-manager" role="dialog" aria-modal="true" aria-label="Store aisle settings">
      <header className="tx-head">
        <div className="min-w-0">
          <h1>Store aisles</h1>
          <p className="tx-muted">{businessTypeName} · Assign product categories to physical aisles.</p>
        </div>
        <button type="button" className="tx-icon" onClick={onClose} aria-label="Close aisle settings">
          <X className="w-5 h-5" strokeWidth={1.5} />
        </button>
      </header>
      <div className="tx-main space-y-3 p-3 sm:p-4">
        {!formOpen && (
          <button type="button" className="tx-button tx-primary min-h-12 w-full sm:w-auto" onClick={startNew}>
            Add an aisle
          </button>
        )}
        {!formOpen && aisles.length > 0 && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {aisles.map((aisle) => (
              <article key={aisle.aisle_id} className="rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-semibold text-[var(--maze-text)]">{aisle.name}</h2>
                    {aisle.code && <p className="text-xs text-[var(--maze-text-muted)]">{aisle.code}</p>}
                    <p className="mt-1 text-xs text-[var(--maze-text-muted)]">
                      {aisle.categories.length ? aisle.categories.map((category) => category.name).join(' · ') : 'No categories assigned'}
                    </p>
                  </div>
                  <button type="button" className="tx-button shrink-0" onClick={() => edit(aisle)}>Edit</button>
                </div>
              </article>
            ))}
          </div>
        )}
        {formOpen && (
          <section className="space-y-3 rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] p-3 sm:p-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-semibold">{editingId ? 'Edit aisle' : 'New aisle'}</h2>
              {aisles.length > 0 && <button type="button" className="tx-button" onClick={startNew}>New</button>}
            </div>
            <label className="block space-y-1">
              <span className="text-sm font-medium">Aisle name</span>
              <input className="w-full min-h-10 rounded-lg border border-[var(--maze-border)] bg-[var(--maze-bg)] px-3 text-sm" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Aisle 2 — Dairy & Chilled" />
            </label>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-sm font-medium">Aisle code (optional)</span>
                <input className="w-full min-h-10 rounded-lg border border-[var(--maze-border)] bg-[var(--maze-bg)] px-3 text-sm" maxLength={24} value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. A02" />
              </label>
              <label className="block space-y-1">
                <span className="text-sm font-medium">Description (optional)</span>
                <input className="w-full min-h-10 rounded-lg border border-[var(--maze-border)] bg-[var(--maze-bg)] px-3 text-sm" maxLength={160} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Near the entrance, refrigerated" />
              </label>
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold">Categories in this aisle</h3>
                  <p className="text-xs text-[var(--maze-text-muted)]">{selected.size} selected · Each category has one default aisle.</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button type="button" className="tx-button" onClick={toggleVisible} disabled={!shownCategories.length}>
                    {shownCategories.length && shownCategories.every((category) => selected.has(category.id)) ? 'Unselect visible' : 'Select visible'}
                  </button>
                  <button type="button" className="tx-button" onClick={() => setSelected(new Set())} disabled={!selected.size}>Clear</button>
                </div>
              </div>
              <label className="tx-search w-full">
                <Search aria-hidden className="w-4 h-4 shrink-0" />
                <span className="sr-only">Search categories</span>
                <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a category" />
              </label>
              {categoryError ? (
                <div className="tx-message"><p>{categoryError}</p><button type="button" className="tx-button" onClick={retry}>Try again</button></div>
              ) : !data?.published ? (
                <p className="text-sm text-[var(--maze-text-muted)]">Published categories are not available yet.</p>
              ) : (
                <div className="tx-category-list">
                  {shownCategories.map((category) => (
                    <label key={category.id} className="tx-category-choice">
                      <input type="checkbox" className="h-5 w-5 shrink-0 accent-current" checked={selected.has(category.id)} onChange={() => toggle(category.id)} />
                      <span className="min-w-0">
                        <span className="block font-medium">{category.name}</span>
                        <span className="block truncate text-[11px] text-[var(--maze-text-muted)]">{categoryPath(index, category.id)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="tx-button tx-primary min-h-12" disabled={busy || !data?.published} onClick={() => void save()}>{busy ? 'Saving…' : 'Save aisle'}</button>
              <button type="button" className="tx-button min-h-12" onClick={() => { setFormOpen(false); setEditingId(null); setName(''); setSelected(new Set()); setMessage(''); }}>Cancel</button>
            </div>
          </section>
        )}
        {loading && <p className="text-sm text-[var(--maze-text-muted)]">Loading aisles…</p>}
        {message && <p role="status" className="text-sm text-[var(--maze-text-muted)]">{message}</p>}
      </div>
    </div>,
    document.body,
  );
}
