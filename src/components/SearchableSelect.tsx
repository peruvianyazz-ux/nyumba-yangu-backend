import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';

export interface SearchableOption {
  value: string;
  label: string;
  /** Extra text matched by search (for example a phone number or country code). */
  searchText?: string;
  disabled?: boolean;
}

export function filterSearchableOptions(
  options: readonly SearchableOption[],
  query: string,
  opts: { emptyLabel: string; includeEmpty: boolean; maxResults?: number }
): SearchableOption[] {
  const q = query.trim().toLocaleLowerCase();
  const base: SearchableOption[] = opts.includeEmpty ? [{ value: '', label: opts.emptyLabel }] : [];
  const matches: SearchableOption[] = [];
  for (const option of options) {
    if (!q || `${option.label} ${option.searchText ?? ''}`.toLocaleLowerCase().includes(q)) {
      matches.push(option);
      if (opts.maxResults && matches.length >= opts.maxResults) break;
    }
  }
  return [...base, ...matches];
}

interface SearchableSelectProps {
  ariaLabel: string;
  value: string;
  options: readonly SearchableOption[];
  onChange: (value: string) => void;
  emptyLabel: string;
  placeholder?: string;
  className?: string;
  includeEmpty?: boolean;
  disabled?: boolean;
  name?: string;
  id?: string;
  maxResults?: number;
}

export function SearchableSelect({
  ariaLabel,
  value,
  options,
  onChange,
  emptyLabel,
  placeholder,
  className,
  includeEmpty = true,
  disabled = false,
  name,
  id,
  maxResults,
}: SearchableSelectProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const selected = options.find((option) => option.value === value);
  const shown = useMemo(
    () => filterSearchableOptions(options, query, { emptyLabel, includeEmpty, maxResults }),
    [options, query, emptyLabel, includeEmpty, maxResults]
  );
  const enabledIndexes = useMemo(
    () => shown.flatMap((option, index) => option.disabled ? [] : [index]),
    [shown]
  );

  const close = () => {
    setOpen(false);
    setQuery('');
  };

  const pick = (option: SearchableOption) => {
    if (option.disabled) return;
    onChange(option.value);
    close();
    inputRef.current?.blur();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (!enabledIndexes.length) return;
      const current = enabledIndexes.indexOf(active);
      const next = event.key === 'ArrowDown'
        ? enabledIndexes[Math.min(current < 0 ? 0 : current + 1, enabledIndexes.length - 1)]
        : enabledIndexes[Math.max(current < 0 ? enabledIndexes.length - 1 : current - 1, 0)];
      setActive(next);
    } else if (event.key === 'Enter' && open && shown[active] && !shown[active].disabled) {
      event.preventDefault();
      pick(shown[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  return (
    <div ref={rootRef} className={`relative min-w-0 ${className ?? ''}`}>
      {name && <input type="hidden" name={name} value={value} />}
      <input
        ref={inputRef}
        id={id}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        aria-haspopup="listbox"
        aria-disabled={disabled || undefined}
        disabled={disabled}
        value={open ? query : selected?.label ?? ''}
        placeholder={placeholder ?? emptyLabel}
        autoComplete="off"
        onFocus={() => {
          if (!disabled) {
            setOpen(true);
            setActive(enabledIndexes[0] ?? 0);
          }
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
          setActive(enabledIndexes[0] ?? 0);
        }}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (!rootRef.current?.contains(event.relatedTarget as Node | null)) close();
        }}
        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
      />
      {open && !disabled && (
        <ul id={listId} role="listbox" aria-label={ariaLabel}
          className="absolute z-50 mt-1 max-h-60 w-full min-w-[12rem] overflow-auto overscroll-contain rounded-lg border border-slate-200 bg-white text-xs shadow-xl">
          {shown.length === 0 && <li className="px-2.5 py-2 text-slate-500" role="status">No matching options</li>}
          {shown.map((option, index) => (
            <li key={`${option.value}-${index}`} id={`${listId}-${index}`} role="option"
              aria-selected={option.value === value} aria-disabled={option.disabled || undefined}
              onPointerDown={(event) => {
                if (event.pointerType === 'mouse') event.preventDefault();
                if (!option.disabled) pick(option);
              }}
              onMouseEnter={() => !option.disabled && setActive(index)}
              className={`px-2.5 py-2 ${option.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer'} ${index === active ? 'bg-slate-100' : ''} ${option.value === value ? 'font-semibold' : ''}`}>
              {option.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
