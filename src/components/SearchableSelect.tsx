import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';

export interface SearchableOption {
  value: string;
  label: string;
  /** Extra text matched by the search (for example a phone number). */
  searchText?: string;
}

/** Filters options by a case-insensitive query over label and searchText. The empty option leads when included. */
export function filterSearchableOptions(
  options: readonly SearchableOption[],
  query: string,
  opts: { emptyLabel: string; includeEmpty: boolean }
): SearchableOption[] {
  const q = query.trim().toLowerCase();
  const base: SearchableOption[] = opts.includeEmpty ? [{ value: '', label: opts.emptyLabel }] : [];
  const matches = options.filter((o) => !q || `${o.label} ${o.searchText ?? ''}`.toLowerCase().includes(q));
  return [...base, ...matches];
}

interface SearchableSelectProps {
  ariaLabel: string;
  value: string;
  options: readonly SearchableOption[];
  onChange: (value: string) => void;
  /** Label shown for the empty value, and as the input placeholder when nothing is selected. */
  emptyLabel: string;
  placeholder?: string;
  className?: string;
  /** Show the empty option in the list too (for example "Walk-in"). Defaults to true. */
  includeEmpty?: boolean;
}

/**
 * A select that can be searched by typing. Keyboard: Arrow keys move, Enter picks, Escape closes.
 * Filtering is case-insensitive and matches the label and searchText of every option.
 */
export function SearchableSelect({
  ariaLabel,
  value,
  options,
  onChange,
  emptyLabel,
  placeholder,
  className,
  includeEmpty = true,
}: SearchableSelectProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const selected = options.find((o) => o.value === value);
  const shown = useMemo(
    () => filterSearchableOptions(options, query, { emptyLabel, includeEmpty }),
    [options, query, emptyLabel, includeEmpty]
  );

  const pick = (option: SearchableOption) => {
    onChange(option.value);
    setQuery('');
    setOpen(false);
    inputRef.current?.blur();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, Math.max(shown.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && open && shown[active]) {
      e.preventDefault();
      pick(shown[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setQuery('');
    }
  };

  return (
    <div className={`relative ${className ?? ''}`}>
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
        value={open ? query : selected ? selected.label : ''}
        placeholder={placeholder ?? emptyLabel}
        onFocus={() => {
          setOpen(true);
          setActive(0);
        }}
        onBlur={() => {
          // Let a click on an option register before closing.
          window.setTimeout(() => {
            setOpen(false);
            setQuery('');
          }, 120);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
      />
      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={ariaLabel}
          className="absolute z-30 mt-1 max-h-60 w-full overflow-auto rounded-lg border border-slate-200 bg-white text-xs shadow-lg"
        >
          {shown.length === 0 && <li className="px-2.5 py-2 text-slate-500">No match</li>}
          {shown.map((o, i) => (
            <li
              key={`${o.value}-${i}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-2.5 py-1.5 ${i === active ? 'bg-slate-100' : ''} ${o.value === value ? 'font-semibold' : ''}`}
            >
              {o.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
