import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  searchMazeNavigationCommands,
  type MazeSearchPortal,
} from '../lib/globalSearch.ts';
import { useMazeUiPreferences } from '../lib/uiPreferences.ts';

interface GlobalSearchPaletteProps {
  open: boolean;
  availablePortals: readonly MazeSearchPortal[];
  onClose: () => void;
  onSelect: (target: string) => void;
}

const copy = {
  en: {
    title: 'Search Maze',
    description: 'Find a section or action. Search matches names and common terms.',
    placeholder: 'Search sections and actions…',
    empty: 'No matching sections or actions.',
    consumer: 'Household',
    business: 'Business',
    shared: 'Maze',
    cross: 'Workspace',
    footer: 'Use ↑ ↓ to move · Enter to open · Esc to close',
    close: 'Close search',
  },
  sw: {
    title: 'Tafuta Maze',
    description: 'Tafuta sehemu au kitendo kwa jina au maneno yanayotumika mara nyingi.',
    placeholder: 'Tafuta sehemu na vitendo…',
    empty: 'Hakuna sehemu au kitendo kinacholingana.',
    consumer: 'Nyumbani',
    business: 'Biashara',
    shared: 'Maze',
    cross: 'Nafasi ya kazi',
    footer: 'Tumia ↑ ↓ kuchagua · Enter kufungua · Esc kufunga',
    close: 'Funga utafutaji',
  },
} as const;

type SearchCopy = (typeof copy)[keyof typeof copy];

function portalLabel(portal: MazeSearchPortal, labels: SearchCopy): string {
  if (portal === 'consumer') return labels.consumer;
  if (portal === 'business') return labels.business;
  if (portal === 'cross-portal') return labels.cross;
  return labels.shared;
}

export const GlobalSearchPalette: React.FC<GlobalSearchPaletteProps> = ({
  open,
  availablePortals,
  onClose,
  onSelect,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const [preferences] = useMazeUiPreferences();
  const t = copy[preferences.language];
  const results = useMemo(
    () => searchMazeNavigationCommands(query, availablePortals),
    [query, availablePortals]
  );

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = 'hidden';
    setQuery('');
    setActiveIndex(0);
    inputRef.current?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocusRef.current?.focus({ preventScroll: true });
      previousFocusRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    setActiveIndex((current) => Math.min(current, Math.max(0, results.length - 1)));
  }, [results.length]);

  if (!open) return null;

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((current) => results.length ? (current + 1) % results.length : 0);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => results.length ? (current - 1 + results.length) % results.length : 0);
    } else if (event.key === 'Enter' && results[activeIndex]) {
      event.preventDefault();
      onSelect(results[activeIndex].target);
    }
  };

  const handleDialogKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusable = dialogRef.current?.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
    );
    if (!focusable?.length) {
      event.preventDefault();
      inputRef.current?.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-start justify-center bg-[#0F172A]/35 px-3 pt-[12vh] sm:px-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
        onKeyDown={handleDialogKeyDown}
        role="dialog"
        aria-modal="true"
        aria-labelledby="maze-global-search-title"
        className="w-full max-w-[620px] overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3.5">
          <div className="min-w-0">
            <h2 id="maze-global-search-title" className="text-sm font-bold text-slate-900">{t.title}</h2>
            <p className="mt-1 text-xs text-slate-500">{t.description}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            title={t.close}
            className="maze-tooltip-trigger inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
            data-maze-tooltip={t.close}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative border-b border-slate-200">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t.placeholder}
            aria-label={t.placeholder}
            aria-controls="maze-global-search-results"
            aria-activedescendant={results[activeIndex] ? `maze-global-search-${results[activeIndex].id}` : undefined}
            autoComplete="off"
            spellCheck={false}
            className="min-h-[54px] w-full border-0 bg-white py-3 pl-11 pr-4 text-base text-slate-900 outline-none placeholder:text-slate-400 focus:ring-0"
          />
        </div>

        <div
          id="maze-global-search-results"
          role="listbox"
          aria-label={t.title}
          className="max-h-[min(52vh,440px)] overflow-y-auto overscroll-contain p-2"
        >
          {results.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-slate-500">{t.empty}</p>
          ) : (
            results.map((item, index) => (
              <button
                key={item.id}
                id={`maze-global-search-${item.id}`}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => onSelect(item.target)}
                className={`flex min-h-[52px] w-full items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-left transition-colors ${
                  index === activeIndex ? 'bg-slate-100' : 'bg-white hover:bg-slate-50'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-slate-900">{item.label}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-slate-500">{item.detail}</span>
                </span>
                <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  {portalLabel(item.portal, t)}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-[10px] text-slate-500">
          {t.footer}
        </div>
      </section>
    </div>
  );
};
