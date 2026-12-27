import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, LayoutGrid, Search } from 'lucide-react';
import { BUSINESS_VERTICALS } from '../shared/businessVerticals.ts';
import type { MarketplaceDepartment } from '../lib/extraCatalog.ts';

interface CategoryPickerButtonProps {
  department: 'All' | MarketplaceDepartment;
  departmentCounts: Record<'All' | MarketplaceDepartment, number>;
  accentTone?: 'blue' | 'emerald' | 'neutral';
  onSelect: (nextDept: 'All' | MarketplaceDepartment) => void;
}

interface PopoverCoords {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxBodyHeight: number;
}

export const CategoryPickerButton: React.FC<CategoryPickerButtonProps> = ({
  department,
  departmentCounts,
  accentTone = 'blue',
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [coords, setCoords] = useState<PopoverCoords>({
    left: 12,
    width: 320,
    top: 120,
    maxBodyHeight: 320,
  });

  const recalc = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight || 720;
    const gutter = 10;
    const panelWidth = Math.max(240, Math.min(vw < 640 ? 360 : 440, vw - gutter * 2));
    const left = Math.max(gutter, Math.min(rect.left, vw - panelWidth - gutter));
    const spaceBelow = vh - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    const openUpwards = spaceBelow < 240 && spaceAbove > spaceBelow;
    const availableHeight = openUpwards ? spaceAbove : spaceBelow;
    const maxBodyHeight = Math.max(140, Math.min(360, availableHeight - 112));
    setCoords(openUpwards
      ? { left, width: panelWidth, bottom: Math.max(10, vh - rect.top + 8), maxBodyHeight }
      : { left, width: panelWidth, top: Math.max(10, rect.bottom + 8), maxBodyHeight });
  }, []);

  useEffect(() => {
    if (!open) return;
    recalc();
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', recalc);
    window.addEventListener('scroll', recalc, true);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', recalc);
      window.removeEventListener('scroll', recalc, true);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, recalc]);

  const activeVertical = department !== 'All'
    ? BUSINESS_VERTICALS.find((vertical) => vertical.id === department)
    : undefined;
  const filteredVerticals = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return BUSINESS_VERTICALS.filter((vertical) =>
      !q || [vertical.shortLabel, vertical.gridLabel, vertical.id, vertical.businessSubtitle]
        .some((part) => part.toLocaleLowerCase().includes(q)),
    );
  }, [query]);
  const matchesAll = !query.trim() || ['all', 'everything', 'all categories'].some((term) => term.includes(query.trim().toLocaleLowerCase()));

  const choose = (next: 'All' | MarketplaceDepartment) => {
    onSelect(next);
    setOpen(false);
    setQuery('');
  };

  const panelNode = open && typeof document !== 'undefined'
    ? createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Choose a marketplace category"
          className="maze-category-popover fixed z-[90] overflow-hidden rounded-xl border"
          style={{
            left: `${coords.left}px`,
            width: `${coords.width}px`,
            ...(coords.top !== undefined ? { top: `${coords.top}px` } : {}),
            ...(coords.bottom !== undefined ? { bottom: `${coords.bottom}px` } : {}),
          }}
        >
          <div className="maze-category-popover-head">
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-xs font-semibold">Marketplace categories</span>
              <span className="text-[11px] text-[var(--maze-text-muted)]">{BUSINESS_VERTICALS.length}</span>
            </div>
            <span className="text-[11px] text-[var(--maze-text-muted)] tabular-nums">
              {Math.max(1075, departmentCounts.All).toLocaleString()}+ items
            </span>
          </div>
          <label className="maze-category-search">
            <Search aria-hidden className="h-3.5 w-3.5 shrink-0" />
            <span className="sr-only">Search marketplace categories</span>
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search categories"
              autoComplete="off"
            />
          </label>
          <div className="maze-category-options" style={{ maxHeight: `${coords.maxBodyHeight}px` }} role="listbox" aria-label="Marketplace categories">
            {matchesAll && (
              <button type="button" role="option" aria-selected={department === 'All'} onClick={() => choose('All')} className="maze-category-option">
                <span className="maze-category-option-icon"><LayoutGrid aria-hidden className="h-3.5 w-3.5" /></span>
                <span className="min-w-0 flex-1 text-left">
                  <span className="block text-xs font-semibold">All categories</span>
                  <span className="block text-[11px] text-[var(--maze-text-muted)]">Everything across the marketplace</span>
                </span>
                {department === 'All' && <Check aria-hidden className="h-4 w-4 shrink-0" />}
              </button>
            )}
            {filteredVerticals.map((vertical) => {
              const selected = department === vertical.id;
              const count = departmentCounts[vertical.id] ?? 0;
              return (
                <button
                  key={vertical.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => choose(vertical.id)}
                  className="maze-category-option"
                >
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block text-xs font-semibold">{vertical.shortLabel}</span>
                    <span className="block text-[11px] text-[var(--maze-text-muted)]">{vertical.gridLabel}</span>
                  </span>
                  <span className="text-[11px] text-[var(--maze-text-muted)] tabular-nums">{count.toLocaleString()}</span>
                  {selected && <Check aria-hidden className="h-4 w-4 shrink-0" />}
                </button>
              );
            })}
            {!filteredVerticals.length && !matchesAll && (
              <p className="px-3 py-4 text-center text-xs text-[var(--maze-text-muted)]">No matching categories.</p>
            )}
          </div>
        </div>,
        document.body,
      )
    : null;

  return (
    <div className="relative inline-block shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="Select marketplace category"
        onClick={() => {
          setQuery('');
          setOpen((value) => !value);
        }}
        className={`maze-category-trigger ${department !== 'All' ? 'is-selected' : ''} tone-${accentTone}`}
      >
        <LayoutGrid aria-hidden className="h-3.5 w-3.5 shrink-0" />
        <span>{department === 'All' ? 'Categories' : activeVertical?.shortLabel || department}</span>
        <ChevronDown aria-hidden className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {panelNode}
    </div>
  );
};
