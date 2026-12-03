import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { ChevronDown, MapPin, Search, X } from 'lucide-react';
import {
  ALL_KENYA_TOWNS,
  KENYA_COUNTIES,
  searchKenyaTowns,
  townsForCounty,
  type TownOption,
} from '../shared/kenyaLocations.ts';

export interface LocationSearchSelectProps {
  value: string;
  onChange: (town: string, matchedCounty?: string) => void;
  county?: string;
  placeholder?: string;
  ariaLabel?: string;
  variant?: 'light' | 'dark';
  size?: 'compact' | 'standard';
  allowCustom?: boolean;
  required?: boolean;
  className?: string;
  id?: string;
  name?: string;
}

export function LocationSearchSelect({
  value,
  onChange,
  county,
  placeholder = 'Search town, estate, or area...',
  ariaLabel = 'Search town or area',
  variant = 'light',
  size = 'standard',
  allowCustom = false,
  required = false,
  className = '',
  id,
  name,
}: LocationSearchSelectProps) {
  const autoId = useId();
  const listboxId = `${id || autoId}-listbox`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(0);

  const trimmedCounty = String(county || '').trim();

  const totalScopeCount = useMemo(() => {
    if (trimmedCounty) {
      return townsForCounty(trimmedCounty).length;
    }
    return ALL_KENYA_TOWNS.length;
  }, [trimmedCounty]);

  const options: TownOption[] = useMemo(() => {
    const q = query.trim();
    if (!q) {
      if (trimmedCounty) {
        return townsForCounty(trimmedCounty).map((t) => ({ town: t, county: trimmedCounty }));
      }
      return searchKenyaTowns('', '', 120);
    }
    return searchKenyaTowns(q, trimmedCounty || undefined, 120);
  }, [query, trimmedCounty]);

  const exactMatch = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return options.some((o) => o.town.toLowerCase() === q);
  }, [options, query]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [query, trimmedCounty, open]);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  const selectOption = (townName: string, matchedCounty?: string) => {
    onChange(townName, matchedCounty);
    setOpen(false);
    setQuery('');
  };

  const handleInputFocus = () => {
    setOpen(true);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      e.preventDefault();
      setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) => (options.length ? Math.min(options.length - 1, prev + 1) : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const picked = options[highlightedIdx];
      if (picked) {
        selectOption(picked.town, picked.county);
      } else if (allowCustom && query.trim()) {
        selectOption(query.trim(), trimmedCounty || undefined);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
      inputRef.current?.blur();
    }
  };

  const isDark = variant === 'dark';
  const isCompact = size === 'compact';

  const inputClass = isDark
    ? `w-full ${isCompact ? 'min-h-[36px] text-xs' : 'min-h-[40px] text-xs sm:text-sm'} rounded-xl border border-white/25 bg-white/15 pl-8 pr-12 text-white placeholder:text-white/55 focus:outline-none focus:border-white/55 transition-colors`
    : `w-full ${isCompact ? 'min-h-[36px] text-xs' : 'min-h-[42px] text-sm'} rounded-xl border border-slate-300 bg-white pl-8 pr-12 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 transition-colors`;

  const dropdownClass = isDark
    ? 'absolute left-0 right-0 mt-1.5 z-50 rounded-2xl border border-white/25 bg-slate-900/95 backdrop-blur-xl shadow-2xl overflow-hidden text-white'
    : 'absolute left-0 right-0 mt-1.5 z-50 rounded-2xl border border-slate-200/90 bg-white/95 backdrop-blur-xl shadow-xl overflow-hidden text-slate-900';

  const displayValue = open ? query : value;
  const effectivePlaceholder = open
    ? value
      ? `Current: ${value} — type to filter...`
      : placeholder
    : placeholder;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <div className="relative flex items-center">
        {open ? (
          <Search
            className={`w-3.5 h-3.5 absolute left-2.5 pointer-events-none ${
              isDark ? 'text-white/65' : 'text-slate-400'
            }`}
            aria-hidden="true"
          />
        ) : (
          <MapPin
            className={`w-3.5 h-3.5 absolute left-2.5 pointer-events-none ${
              isDark ? 'text-white/70' : 'text-slate-500'
            }`}
            aria-hidden="true"
          />
        )}
        <input
          ref={inputRef}
          id={id}
          name={name}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-label={ariaLabel}
          required={required}
          value={displayValue}
          onFocus={handleInputFocus}
          onClick={() => {
            if (!open) {
              setOpen(true);
              setQuery('');
            }
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            if (!open) setOpen(true);
            setQuery(nextVal);
            if (allowCustom) {
              onChange(nextVal, trimmedCounty || undefined);
            }
          }}
          onKeyDown={handleKeyDown}
          placeholder={effectivePlaceholder}
          autoComplete="off"
          className={inputClass}
        />
        <div className="absolute right-1.5 flex items-center gap-0.5">
          {(query || (open && value)) && (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Clear ${ariaLabel}`}
              onMouseDown={(e) => {
                e.preventDefault();
                setQuery('');
                if (allowCustom) onChange('', trimmedCounty || undefined);
                inputRef.current?.focus();
              }}
              className={`p-1 rounded-full transition-colors ${
                isDark ? 'text-white/65 hover:text-white hover:bg-white/15' : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
              }`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Toggle ${ariaLabel} list`}
            onMouseDown={(e) => {
              e.preventDefault();
              if (open) {
                setOpen(false);
                setQuery('');
              } else {
                setOpen(true);
                setQuery('');
                inputRef.current?.focus();
              }
            }}
            className={`p-1 rounded-full transition-colors ${
              isDark ? 'text-white/65 hover:text-white hover:bg-white/15' : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
            }`}
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {open && (
        <div id={listboxId} role="listbox" aria-label={ariaLabel} className={dropdownClass}>
          <div
            className={`px-3 py-1.5 text-[10px] font-semibold flex items-center justify-between border-b ${
              isDark
                ? 'border-white/10 bg-white/5 text-white/70'
                : 'border-slate-100 bg-slate-50/90 text-slate-500'
            }`}
          >
            <span>
              {query.trim()
                ? `${options.length} match${options.length === 1 ? '' : 'es'}${trimmedCounty ? ` in ${trimmedCounty}` : ' across Kenya'}`
                : trimmedCounty
                  ? `${totalScopeCount} areas in ${trimmedCounty} — type to filter`
                  : `${KENYA_COUNTIES.length} counties · ${totalScopeCount.toLocaleString()} areas`}
            </span>
          </div>

          <div className="max-h-56 overflow-y-auto overscroll-contain divide-y divide-transparent p-1 space-y-0.5">
            {options.length === 0 ? (
              <div className={`px-3 py-3 text-xs ${isDark ? 'text-white/65' : 'text-slate-500'}`}>
                No matching Kenyan town or area for &ldquo;{query.trim()}&rdquo;.
              </div>
            ) : (
              options.map((opt, idx) => {
                const isSelected = value.toLowerCase() === opt.town.toLowerCase();
                const isHighlighted = idx === highlightedIdx;
                return (
                  <button
                    key={`${opt.county}:${opt.town}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectOption(opt.town, opt.county);
                    }}
                    onMouseEnter={() => setHighlightedIdx(idx)}
                    className={`w-full text-left px-2.5 py-2 rounded-xl text-xs flex items-center justify-between gap-2 transition-colors ${
                      isSelected
                        ? isDark
                          ? 'bg-sky-500/35 text-white font-bold'
                          : 'bg-sky-50 text-sky-900 font-bold'
                        : isHighlighted
                          ? isDark
                            ? 'bg-white/15 text-white'
                            : 'bg-slate-100 text-slate-900'
                          : isDark
                            ? 'text-white/90 hover:bg-white/10'
                            : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{opt.town}</span>
                    {!trimmedCounty && (
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded-md shrink-0 ${
                          isDark ? 'bg-white/10 text-white/70' : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {opt.county}
                      </span>
                    )}
                  </button>
                );
              })
            )}

            {allowCustom && query.trim() && !exactMatch && (
              <button
                type="button"
                role="option"
                aria-selected={false}
                onMouseDown={(e) => {
                  e.preventDefault();
                  selectOption(query.trim(), trimmedCounty || undefined);
                }}
                className={`w-full text-left px-2.5 py-2 rounded-xl text-xs font-semibold border-t ${
                  isDark
                    ? 'border-white/10 text-sky-300 hover:bg-white/10'
                    : 'border-slate-100 text-sky-700 hover:bg-sky-50'
                }`}
              >
                Use &ldquo;{query.trim()}&rdquo; as custom town / estate
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
