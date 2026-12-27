import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Search, X } from 'lucide-react';
import { api } from '../../lib/api.ts';
import { categoryPath, indexCategories } from '../../shared/taxonomy/browse.ts';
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

interface CategoryTreeProps {
  category: TaxonomyCategory;
  index: ReturnType<typeof indexCategories>;
  depth: number;
  expanded: Set<string>;
  onToggle: (id: string) => void;
  onPick?: (id: string) => void;
}

function CategoryTreeRow({ category, index, depth, expanded, onToggle, onPick }: CategoryTreeProps) {
  const children = index.children.get(category.id) || [];
  const hasChildren = children.length > 0;
  const isExpanded = expanded.has(category.id);
  const restriction = category.regulatory_group
    ? RESTRICTION_LABELS[category.regulatory_group] || 'Restricted'
    : '';
  return (
    <li className="tx-category-node">
      <div className="tx-category-row" style={{ paddingLeft: `${10 + Math.min(depth, 5) * 14}px` }}>
        {hasChildren ? (
          <button
            type="button"
            className="tx-category-expand"
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${category.name}`}
            aria-expanded={isExpanded}
            onClick={() => onToggle(category.id)}
          >
            {isExpanded ? <ChevronDown aria-hidden className="h-3.5 w-3.5" /> : <ChevronRight aria-hidden className="h-3.5 w-3.5" />}
          </button>
        ) : <span className="tx-category-expand-placeholder" />}
        <span className="tx-category-name">{category.name}</span>
        {restriction && <span className="tx-category-flag">{restriction}</span>}
        {hasChildren && <span className="tx-category-count">{children.length}</span>}
        {onPick && (
          <button type="button" className="tx-category-select" onClick={() => onPick(category.id)}>
            Select
          </button>
        )}
      </div>
      {hasChildren && isExpanded && (
        <ul className="tx-category-children">
          {children.map((child) => (
            <CategoryTreeRow
              key={child.id}
              category={child}
              index={index}
              depth={depth + 1}
              expanded={expanded}
              onToggle={onToggle}
              onPick={onPick}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export const CategoryBrowser: React.FC<Props> = ({ token, businessKey, businessTypeName, onClose, onPick }) => {
  const { data, error, retry } = useCategories(token, businessKey);
  const index = useMemo(() => indexCategories(data?.categories || []), [data]);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const current = currentId || index.departments[0]?.id;
  const activeDepartment = index.byId.get(current || '');
  const children = current ? index.children.get(current) || [] : [];
  const results = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return [];
    return (data?.categories || [])
      .filter((category) =>
        [category.name, ...category.aliases, categoryPath(index, category.id)]
          .some((part) => part.toLocaleLowerCase().includes(q)),
      )
      .slice(0, 200);
  }, [data, index, query]);
  const searching = query.trim().length > 0;

  const toggleExpanded = (id: string) => setExpanded((previous) => {
    const next = new Set(previous);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const jump = (id: string) => {
    setCurrentId(id);
    setQuery('');
    setExpanded(new Set());
    if (listRef.current) listRef.current.scrollTop = 0;
  };

  const restriction = (category: TaxonomyCategory) =>
    category.regulatory_group
      ? <span className="tx-category-flag">{RESTRICTION_LABELS[category.regulatory_group] || 'Restricted'}</span>
      : null;

  let body: React.ReactNode;
  if (!data?.published) {
    body = (
      <div className="tx-message">
        <p>{error || (data ? 'Maze has not published the category list yet.' : 'Loading categories.')}</p>
        {(error || data) && <button type="button" className="tx-button" onClick={retry}>Try again</button>}
      </div>
    );
  } else if (searching) {
    body = results.length ? (
      <div className="tx-main">
        <ul className="tx-category-results">
          {results.map((category) => (
            <li key={category.id} className="tx-category-result">
              <div className="min-w-0 flex-1">
                <span className="tx-category-name">{category.name}</span>
                <span className="tx-category-path">{categoryPath(index, category.id)}</span>
                {category.aliases.length > 0 && <span className="tx-category-aliases">Also called {category.aliases.join(', ')}</span>}
              </div>
              {restriction(category)}
              {onPick && <button type="button" className="tx-category-select" onClick={() => onPick(category.id)}>Select</button>}
            </li>
          ))}
        </ul>
      </div>
    ) : (
      <div className="tx-message"><p>No category matches “{query.trim()}”. Try another name or local alias.</p></div>
    );
  } else {
    body = (
      <div className="tx-panes">
        <nav ref={navRef} aria-label="Departments" className="tx-rail">
          {index.departments.map((department) => (
            <button
              key={department.id}
              type="button"
              data-id={department.id}
              aria-current={department.id === current ? 'true' : undefined}
              onClick={() => jump(department.id)}
            >
              <span>{department.name}</span>
              <span className="tx-count">{index.children.get(department.id)?.length || 0}</span>
            </button>
          ))}
        </nav>
        <div ref={listRef} className="tx-main">
          {activeDepartment && (
            <>
              <div className="tx-main-head">
                <div className="min-w-0">
                  <h2>{activeDepartment.name}</h2>
                  <p className="tx-muted">{children.length} subcategories</p>
                </div>
                {restriction(activeDepartment)}
                {onPick && <button type="button" className="tx-button tx-head-pick" onClick={() => onPick(activeDepartment.id)}>Select department</button>}
              </div>
              <ul className="tx-category-tree">
                {children.map((category) => (
                  <CategoryTreeRow
                    key={category.id}
                    category={category}
                    index={index}
                    depth={0}
                    expanded={expanded}
                    onToggle={toggleExpanded}
                    onPick={onPick}
                  />
                ))}
              </ul>
              {!children.length && <div className="tx-message"><p>No subcategories in this department.</p></div>}
            </>
          )}
        </div>
      </div>
    );
  }

  return createPortal(
    <div className="tx tx-category-browser" role="dialog" aria-modal="true" aria-label={onPick ? 'Choose a category' : 'Categories'}>
      <header className="tx-head">
        <div className="min-w-0">
          <h1>{onPick ? 'Choose a category' : 'Categories'}</h1>
          <p className="tx-muted">{businessTypeName}</p>
        </div>
        <label className="tx-search">
          <Search aria-hidden className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span className="sr-only">Search categories</span>
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search names, aliases or category path" />
        </label>
        <button type="button" className="tx-icon" onClick={onClose} aria-label="Close categories">
          <X className="w-4 h-4" strokeWidth={1.5} />
        </button>
      </header>
      {body}
    </div>,
    document.body,
  );
};
