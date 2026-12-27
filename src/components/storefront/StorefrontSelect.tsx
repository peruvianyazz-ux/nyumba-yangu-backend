import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface StorefrontSelectOption {
  value: string;
  label: string;
}

export interface StorefrontSelectProps {
  ariaLabel: string;
  value: string;
  options: readonly StorefrontSelectOption[];
  onChange: (value: string) => void;
  className?: string;
}

export const StorefrontSelect: React.FC<StorefrontSelectProps> = ({
  ariaLabel, value, options, onChange, className = '',
}) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const searchId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const current = options.find((option) => option.value === value) ?? options[0];
  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase();
    return options.filter((option) =>
      !normalized || option.label.toLocaleLowerCase().includes(normalized)
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const select = (option: StorefrontSelectOption) => {
    onChange(option.value);
    setOpen(false);
    setQuery('');
  };

  return (
    <div ref={rootRef} className={`relative inline-block min-w-0 ${className}`.trim()}>
      <button type="button" aria-label={ariaLabel} aria-haspopup="listbox" aria-expanded={open}
        title={current?.label ?? ariaLabel} onClick={() => setOpen((previous) => !previous)}
        className="inline-flex items-center justify-between gap-1.5 h-8 sm:h-9 px-3 rounded-full bg-[var(--maze-surface-muted)] hover:bg-[var(--maze-border)] text-[var(--maze-text)] border border-[var(--maze-border)] text-xs font-medium max-w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-text)]">
        <span className="truncate whitespace-nowrap">{current?.label ?? ariaLabel}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} strokeWidth={1.5} />
      </button>
      {open && (
        <div className="absolute right-0 mt-1.5 min-w-[200px] max-w-[min(22rem,calc(100vw-24px))] rounded-[16px] bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] p-2 z-50 shadow-xl">
          <label htmlFor={searchId} className="sr-only">Search {ariaLabel}</label>
          <div className="relative mb-1.5">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <input ref={searchRef} id={searchId} type="search" role="combobox"
              aria-label={`Search ${ariaLabel}`} aria-expanded="true" aria-controls={`${searchId}-options`}
              aria-autocomplete="list" value={query} onChange={(event) => { setQuery(event.target.value); setActive(0); }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') { event.preventDefault(); setActive((index) => Math.min(index + 1, filtered.length - 1)); }
                if (event.key === 'ArrowUp') { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
                if (event.key === 'Enter' && filtered[active]) { event.preventDefault(); select(filtered[active]); }
              }}
              placeholder="Search options…" autoComplete="off"
              className="w-full h-9 rounded-xl border border-slate-200 bg-white dark:bg-[#141414] dark:border-[#333] pl-8 pr-3 text-xs text-slate-900 dark:text-neutral-100 outline-none focus:ring-2 focus:ring-slate-300" />
          </div>
          <ul id={`${searchId}-options`} role="listbox" aria-label={ariaLabel}
            className="max-h-60 overflow-y-auto overscroll-contain space-y-0.5">
            {filtered.length === 0 && <li role="status" className="px-3 py-3 text-xs text-slate-500">No matching options</li>}
            {filtered.map((option, index) => {
              const selected = option.value === value;
              return <li key={option.value} role="option" aria-selected={selected}>
                <button type="button" title={option.label} onClick={() => select(option)}
                  onMouseEnter={() => setActive(index)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] text-xs text-left ${selected ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414] font-semibold' : index === active ? 'bg-[#F0F0F2] dark:bg-[#222] text-[#141414] dark:text-neutral-200' : 'text-[#141414] dark:text-neutral-200 hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'}`}>
                  <span className="truncate whitespace-nowrap">{option.label}</span>
                  {selected && <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />}
                </button>
              </li>;
            })}
          </ul>
        </div>
      )}
    </div>
  );
};
