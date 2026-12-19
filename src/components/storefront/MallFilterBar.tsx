import React from 'react';
import { ChevronDown, LayoutGrid, SlidersHorizontal, Store } from 'lucide-react';
import { MALL_LABELS } from '../../lib/mallFilters.ts';

export interface MallFilterBarProps {
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  onOpenBusinessTypePicker: () => void;
  storesCount: number;
  storesDropdownOpen: boolean;
  onToggleStoresDropdown: () => void;
  dealsOnly: boolean;
  onToggleDealsOnly: () => void;
  itemCount: number;
  verifiedStoresDropdown?: React.ReactNode;
  /** Sort chip (rendered after Filter), bound to the mall's existing sort state. */
  sortControl?: React.ReactNode;
}

export const MallFilterBar: React.FC<MallFilterBarProps> = ({
  selectedCategory, onSelectCategory, onOpenBusinessTypePicker, storesCount,
  storesDropdownOpen, onToggleStoresDropdown, itemCount, verifiedStoresDropdown,
  dealsOnly = false, onToggleDealsOnly, sortControl,
}) => (
  <div className="sticky top-14 z-30 -mx-3.5 bg-[#F8F8F8] px-3.5 py-2 dark:bg-black sm:static sm:mx-0 sm:bg-transparent sm:px-0 sm:py-0">
    <div className="flex min-w-0 items-center gap-2 overflow-x-auto [scrollbar-width:none] sm:overflow-visible [&::-webkit-scrollbar]:hidden">
      <button type="button" onClick={() => onSelectCategory('All')} title={MALL_LABELS.all}
        aria-pressed={selectedCategory === 'All' && !dealsOnly}
        className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors motion-reduce:transition-none ${selectedCategory === 'All' && !dealsOnly ? 'maze-specular bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'}`}>
        <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />{MALL_LABELS.all}
      </button>
      {onToggleDealsOnly ? (
        <button type="button" onClick={onToggleDealsOnly} aria-pressed={dealsOnly} data-chip="promos"
          className={`inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full px-4 text-xs font-semibold transition-colors motion-reduce:transition-none ${dealsOnly ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'}`}>
          Promos &amp; Offers
        </button>
      ) : null}
      <button type="button" onClick={onOpenBusinessTypePicker}
        title={selectedCategory !== 'All' ? `Filter: ${selectedCategory}` : 'Filter by business type'}
        aria-label="Filter"
        className={`inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold transition-colors motion-reduce:transition-none sm:flex-none ${selectedCategory !== 'All' ? 'maze-specular bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'}`}>
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        <span>Filter</span>{selectedCategory !== 'All' && <span className="max-w-28 truncate opacity-80">· {selectedCategory}</span>}
      </button>
      {sortControl ? <div data-chip="sort" className="shrink-0">{sortControl}</div> : null}
      <div className="relative ml-auto hidden shrink-0 sm:block">
        <button type="button" onClick={onToggleStoresDropdown} aria-expanded={storesDropdownOpen} title={MALL_LABELS.verifiedStores}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors motion-reduce:transition-none ${storesDropdownOpen ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-white dark:hover:bg-neutral-800'}`}>
          <Store className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} /><span>{MALL_LABELS.verifiedStores}</span>
          <span className="rounded-full bg-black/10 px-1.5 text-[10px] tabular-nums dark:bg-white/15">{storesCount}</span>
          <ChevronDown className={`h-3.5 w-3.5 transition-transform motion-reduce:transition-none ${storesDropdownOpen ? 'rotate-180' : ''}`} />
        </button>{verifiedStoresDropdown}
      </div>
    </div>
  </div>
);
