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
}

export const MallFilterBar: React.FC<MallFilterBarProps> = ({
  selectedCategory, onSelectCategory, onOpenBusinessTypePicker, storesCount,
  storesDropdownOpen, onToggleStoresDropdown, itemCount, verifiedStoresDropdown,
}) => (
  <div className="space-y-2">
    <div className="flex min-w-0 items-center gap-2">
      <button type="button" onClick={() => onSelectCategory('All')} title={MALL_LABELS.all}
        aria-pressed={selectedCategory === 'All'}
        className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors motion-reduce:transition-none ${selectedCategory === 'All' ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'}`}>
        <LayoutGrid className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />{MALL_LABELS.all}
      </button>
      <button type="button" onClick={onOpenBusinessTypePicker}
        title={selectedCategory !== 'All' ? `Filter: ${selectedCategory}` : 'Filter by business type'}
        aria-label="Filter"
        className={`inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-4 text-xs font-semibold transition-colors motion-reduce:transition-none sm:flex-none ${selectedCategory !== 'All' ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'}`}>
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        <span>Filter</span>{selectedCategory !== 'All' && <span className="max-w-28 truncate opacity-80">· {selectedCategory}</span>}
      </button>
      <div className="relative ml-auto hidden shrink-0 sm:block">
        <button type="button" onClick={onToggleStoresDropdown} aria-expanded={storesDropdownOpen} title={MALL_LABELS.verifiedStores}
          className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors motion-reduce:transition-none ${storesDropdownOpen ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]' : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-white dark:hover:bg-neutral-800'}`}>
          <Store className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} /><span>{MALL_LABELS.verifiedStores}</span>
          <span className="rounded-full bg-black/10 px-1.5 text-[10px] tabular-nums dark:bg-white/15">{storesCount}</span>
          <ChevronDown className={`h-3.5 w-3.5 transition-transform motion-reduce:transition-none ${storesDropdownOpen ? 'rotate-180' : ''}`} />
        </button>{verifiedStoresDropdown}
      </div>
    </div>
    <p className="text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA] tabular-nums"><strong className="text-[#141414] dark:text-white">{itemCount}</strong>{' '}{itemCount === 1 ? 'item' : 'items'}</p>
  </div>
);
