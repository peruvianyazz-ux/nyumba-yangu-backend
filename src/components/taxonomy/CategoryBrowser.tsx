import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, X } from 'lucide-react';
import { api } from '../../lib/api.ts';
import { categoryPath, indexCategories, searchCategories } from '../../shared/taxonomy/browse.ts';
import type { TaxonomyCategoriesResponse, TaxonomyCategory } from '../../shared/taxonomy/types.ts';

const RESTRICTION_LABELS: Record<string, string> = {
  ALCOHOL: 'Licence required',
  TOBACCO: 'Licence required',
  PRESCRIPTION: 'Prescription rules',
  MEDICINE: 'Medicine rules',
  VETERINARY: 'Veterinary rules',
  AGROCHEMICAL: 'Registered products only',
  FUEL: 'Licence required',
  LPG: 'Licence required',
};

interface Props {
  token: string | null;
  businessKey: string;
  businessTypeName: string;
  onClose: () => void;
  /** Given when the screen is used to choose a category for products. */
  onPick?: (categoryId: string) => void;
}

/** Keeps the last published list on the device so it can be read without a connection. */
export function useCategories(token: string | null, businessKey: string) {
  const storageKey = `maze.categories.${businessKey}`;
  const [data, setData] = useState<TaxonomyCategoriesResponse | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) || 'null');
    } catch {
      return null;
    }
  });
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    api
      .taxonomyCategories(token)
      .then((fresh) => {
        if (!live) return;
        setData(fresh);
        try {
          if (fresh.published) localStorage.setItem(storageKey, JSON.stringify(fresh));
        } catch {
          /* Storage is full or blocked; the list still shows. */
        }
      })
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [token, storageKey, attempt]);
  return { data, error, retry: () => setAttempt((n) => n + 1) };
}

export const CategoryBrowser: React.FC<Props> = ({ token, businessKey, businessTypeName, onClose, onPick }) => {
  const { data, error, retry } = useCategories(token, businessKey);
  const index = useMemo(() => indexCategories(data?.categories || []), [data]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const results = searchCategories(data?.categories || [], query);
  const searching = query.trim().length > 0;

  const restriction = (c: TaxonomyCategory) =>
    c.regulatory_group ? <span className="tx-flag">{RESTRICTION_LABELS[c.regulatory_group] || 'Restricted'}</span> : null;

  const cell = (c: TaxonomyCategory, title: string) => {
    const subs = index.children.get(c.id) || [];
    return (
      <li key={c.id} className="tx-cell">
        <h3>{title}</h3>
        {c.aliases.length > 0 && <p className="tx-muted">Also called {c.aliases.join(', ')}</p>}
        {subs.length > 0 && !onPick && <p className="tx-muted">{subs.map((s) => s.name).join(', ')}</p>}
        {restriction(c)}
        {onPick && (
          <div className="tx-picks">
            <button type="button" className="tx-button tx-primary" onClick={() => onPick(c.id)}>
              Choose {c.name}
            </button>
            {subs.map((s) => (
              <button key={s.id} type="button" className="tx-button" onClick={() => onPick(s.id)}>
                {s.name}
              </button>
            ))}
          </div>
        )}
      </li>
    );
  };

  let body: React.ReactNode;
  if (!data?.published) {
    body = (
      <div className="tx-message">
        <p>{error || (data ? 'Maze has not published the category list yet.' : 'Loading categories.')}</p>
        {(error || data) && (
          <button type="button" className="tx-button" onClick={retry}>
            Try again
          </button>
        )}
      </div>
    );
  } else if (searching) {
    body = results.length ? (
      <div className="tx-main">
        <ul className="tx-grid">{results.map((c) => cell(c, categoryPath(index, c.id)))}</ul>
      </div>
    ) : (
      <div className="tx-message">
        <p>No category matches “{query.trim()}”.</p>
      </div>
    );
  } else {
    const current = currentId || index.departments[0]?.id;
    const jump = (id: string) => {
      const section = document.getElementById(`tx-${id}`);
      if (section && listRef.current) listRef.current.scrollTop = section.offsetTop;
    };
    /* Marks the department now at the top of the list and keeps its button in view. */
    const follow = () => {
      const list = listRef.current;
      if (!list) return;
      const atEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
      const sections = Array.from(list.querySelectorAll('section'));
      const top = atEnd ? sections.at(-1) : sections.filter((s) => s.offsetTop <= list.scrollTop + 8).at(-1);
      const id = top?.id.slice(3);
      if (!id || id === current) return;
      setCurrentId(id);
      navRef.current?.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    body = (
      <div className="tx-panes">
        <nav ref={navRef} aria-label="Departments" className="tx-rail">
          {index.departments.map((d) => (
            <button key={d.id} type="button" data-id={d.id} aria-current={d.id === current ? 'true' : undefined} onClick={() => jump(d.id)}>
              <span>{d.name}</span>
              <span className="tx-count">{index.children.get(d.id)?.length || 0}</span>
            </button>
          ))}
        </nav>
        <div ref={listRef} className="tx-main" onScroll={follow}>
          {index.departments.map((d) => (
            <section key={d.id} id={`tx-${d.id}`} aria-label={d.name}>
              <div className="tx-main-head">
                <h2>{d.name}</h2>
                {restriction(d)}
                {onPick && (
                  <button type="button" className="tx-button tx-head-pick" onClick={() => onPick(d.id)}>
                    Choose all of this group
                  </button>
                )}
              </div>
              <ul className="tx-grid">{(index.children.get(d.id) || []).map((c) => cell(c, c.name))}</ul>
            </section>
          ))}
        </div>
      </div>
    );
  }

  /* Rendered on the body so no parent can shrink the full-screen view. */
  return createPortal(
    <div className="tx" role="dialog" aria-modal="true" aria-label={onPick ? 'Choose a category' : 'Categories'}>
      <header className="tx-head">
        <div className="min-w-0">
          <h1>{onPick ? 'Choose a category' : 'Categories'}</h1>
          <p className="tx-muted">{businessTypeName}</p>
        </div>
        <label className="tx-search">
          <Search aria-hidden className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span className="sr-only">Search categories</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search categories" />
        </label>
        <button type="button" className="tx-icon" onClick={onClose} aria-label="Close categories">
          <X className="w-5 h-5" strokeWidth={1.5} />
        </button>
      </header>
      {body}
    </div>,
    document.body,
  );
};
