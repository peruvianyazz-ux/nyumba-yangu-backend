import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import {
  searchErpWorkspaceCommands,
  searchMazeNavigationCommands,
  type MazeSearchPortal,
} from '../lib/globalSearch.ts';
import { useLang, type I18nKey } from '../lib/i18n.ts';

interface GlobalSearchPaletteProps {
  open: boolean;
  availablePortals: readonly MazeSearchPortal[];
  onClose: () => void;
  onSelect: (target: string) => void;
}

function portalLabel(portal: MazeSearchPortal, t: (key: I18nKey) => string): string {
  if (portal === 'consumer') return t('search.portal.consumer');
  if (portal === 'business') return t('search.portal.business');
  if (portal === 'cross-portal') return t('search.portal.cross');
  return t('search.portal.shared');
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
  const { t } = useLang();
  const results = useMemo(() => {
    const base = searchMazeNavigationCommands(query, availablePortals);
    const erp = searchErpWorkspaceCommands(query, availablePortals, query.trim() ? 16 : 6);
    return [...base, ...erp];
  }, [query, availablePortals]);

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
      className="fixed inset-0 z-[100] flex items-start justify-center bg-[#0F172A]/35 dark:bg-black/75 px-3 pt-[12vh] sm:px-6"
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
        className="w-full max-w-[620px] overflow-hidden rounded-xl border border-slate-200 dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-[#2C2C2E] px-4 py-3.5">
          <div className="min-w-0">
            <h2 id="maze-global-search-title" className="text-sm font-bold text-slate-900 dark:text-white">{t('search.title')}</h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-[#B4B4BA]">{t('search.description')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('search.close')}
            title={t('search.close')}
            className="maze-tooltip-trigger inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-[#2C2C2E] text-slate-500 dark:text-[#B4B4BA] hover:bg-slate-50 dark:hover:bg-[#141414]"
            data-maze-tooltip={t('search.close')}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative border-b border-slate-200 dark:border-[#2C2C2E]">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-[#7A7A7E]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={t('search.placeholder')}
            aria-label={t('search.placeholder')}
            aria-controls="maze-global-search-results"
            aria-activedescendant={results[activeIndex] ? `maze-global-search-${results[activeIndex].id}` : undefined}
            autoComplete="off"
            spellCheck={false}
            className="min-h-[54px] w-full border-0 bg-white dark:bg-[#0A0A0A] py-3 pl-11 pr-4 text-base text-slate-900 dark:text-white outline-none placeholder:text-slate-400 dark:placeholder:text-[#7A7A7E] focus:ring-0"
          />
        </div>

        <div
          id="maze-global-search-results"
          role="listbox"
          aria-label={t('search.title')}
          className="max-h-[min(52vh,440px)] overflow-y-auto overscroll-contain p-2"
        >
          {results.length === 0 ? (
            <p className="px-3 py-8 text-center text-xs text-slate-500 dark:text-[#B4B4BA]">{t('search.empty')}</p>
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
                  index === activeIndex
                    ? 'bg-slate-100 dark:bg-[#1C1C1E]'
                    : 'bg-white dark:bg-[#0A0A0A] hover:bg-slate-50 dark:hover:bg-[#141414]'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-slate-900 dark:text-white">{item.label}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-slate-500 dark:text-[#B4B4BA]">{item.detail}</span>
                </span>
                <span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-[#7A7A7E]">
                  {portalLabel(item.portal, t)}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="border-t border-slate-200 dark:border-[#2C2C2E] bg-slate-50 dark:bg-[#141414] px-4 py-2.5 text-[10px] text-slate-500 dark:text-[#B4B4BA]">
          {t('search.footer')}
        </div>
      </section>
    </div>
  );
};
