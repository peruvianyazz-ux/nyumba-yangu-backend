import React from 'react';
import { ChevronDown, SlidersHorizontal, Store, Tag } from 'lucide-react';
import {
  getPopularBusinessVerticalOptions,
  MALL_LABELS,
  MALL_SORT_OPTIONS,
  type MallSortValue,
} from '../../lib/mallFilters.ts';
import { StorefrontSelect } from './StorefrontSelect.tsx';

export interface MallFilterBarProps {
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
  onOpenBusinessTypePicker: () => void;
  storesCount: number;
  storesDropdownOpen: boolean;
  onToggleStoresDropdown: () => void;
  dealsOnly: boolean;
  onToggleDealsOnly: () => void;
  sortBy: MallSortValue;
  onChangeSortBy: (sort: MallSortValue) => void;
  itemCount: number;
  verifiedStoresDropdown?: React.ReactNode;
}

export const MallFilterBar: React.FC<MallFilterBarProps> = ({
  selectedCategory,
  onSelectCategory,
  onOpenBusinessTypePicker,
  storesCount,
  storesDropdownOpen,
  onToggleStoresDropdown,
  dealsOnly,
  onToggleDealsOnly,
  sortBy,
  onChangeSortBy,
  itemCount,
  verifiedStoresDropdown,
}) => {
  const popularVerticals = getPopularBusinessVerticalOptions();

  return (
    <div className="space-y-2.5">
      {/* Compact business type chips: All, 4 popular types, ... (More) */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        <button
          type="button"
          onClick={() => onSelectCategory('All')}
          title={MALL_LABELS.all}
          className={`inline-flex items-center h-8 px-3.5 rounded-full text-xs font-semibold shrink-0 whitespace-nowrap truncate max-w-[140px] transition-colors motion-reduce:transition-none ${
            selectedCategory === 'All'
              ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
              : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'
          }`}
        >
          <span className="truncate">{MALL_LABELS.all}</span>
        </button>

        {popularVerticals.map((v) => {
          const active = selectedCategory === v.id;
          return (
            <button
              key={v.id}
              type="button"
              onClick={() => onSelectCategory(v.id)}
              title={v.label}
              className={`inline-flex items-center h-8 px-3.5 rounded-full text-xs font-medium shrink-0 whitespace-nowrap truncate max-w-[150px] transition-colors motion-reduce:transition-none ${
                active
                  ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
                  : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'
              }`}
            >
              <span className="truncate">{v.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={onOpenBusinessTypePicker}
          aria-label="More business types"
          title="More business types"
          className="inline-flex items-center justify-center h-8 px-3 rounded-full bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800 text-xs font-semibold shrink-0 whitespace-nowrap"
        >
          {MALL_LABELS.more}
        </button>
      </div>

      {/* Line 1: [All] [Business type] [Verified stores] */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onSelectCategory('All')}
          title={MALL_LABELS.all}
          className={`inline-flex items-center h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap truncate max-w-[120px] transition-colors motion-reduce:transition-none ${
            selectedCategory === 'All'
              ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
              : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'
          }`}
        >
          <span className="truncate">{MALL_LABELS.all}</span>
        </button>

        <button
          type="button"
          onClick={onOpenBusinessTypePicker}
          title={
            selectedCategory !== 'All'
              ? `${MALL_LABELS.businessType}: ${selectedCategory}`
              : MALL_LABELS.businessType
          }
          className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap truncate max-w-[180px] transition-colors motion-reduce:transition-none ${
            selectedCategory !== 'All'
              ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
              : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-neutral-200 dark:hover:bg-neutral-800'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
          <span className="truncate">
            {selectedCategory !== 'All' ? selectedCategory : MALL_LABELS.businessType}
          </span>
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={onToggleStoresDropdown}
            aria-expanded={storesDropdownOpen}
            title={MALL_LABELS.verifiedStores}
            className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap truncate max-w-[190px] transition-colors motion-reduce:transition-none ${
              storesDropdownOpen
                ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
                : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-white dark:hover:bg-neutral-800'
            }`}
          >
            <Store className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
            <span className="truncate">{MALL_LABELS.verifiedStores}</span>
            <span className="px-1.5 py-0.2 rounded-full bg-black/10 dark:bg-white/15 text-[10px] font-semibold tabular-nums shrink-0">
              {storesCount}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 transition-transform motion-reduce:transition-none ${
                storesDropdownOpen ? 'rotate-180' : ''
              }`}
              strokeWidth={1.5}
            />
          </button>
          {verifiedStoresDropdown}
        </div>
      </div>

      {/* Line 2: [Promos & Offers] and sort control */}
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onToggleDealsOnly}
          title={MALL_LABELS.promosAndOffers}
          className={`inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap truncate max-w-[180px] transition-colors motion-reduce:transition-none ${
            dealsOnly
              ? 'bg-[#FFE4E6] text-[#BE123C] dark:bg-[#BE123C]/25 dark:text-[#FDA4AF]'
              : 'bg-[#F0F0F2] text-[#141414] dark:bg-[#141414] dark:text-neutral-200'
          }`}
        >
          <Tag className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
          <span className="truncate">{MALL_LABELS.promosAndOffers}</span>
        </button>

        <StorefrontSelect
          ariaLabel="Sort marketplace items"
          value={sortBy}
          options={MALL_SORT_OPTIONS}
          onChange={(val) => onChangeSortBy(val as MallSortValue)}
        />
      </div>

      {/* Item count line */}
      <p className="text-xs font-medium text-[#7A7A7E] dark:text-[#B4B4BA] tabular-nums">
        <strong className="text-[#141414] dark:text-white">{itemCount}</strong>{' '}
        {itemCount === 1 ? 'item' : 'items'}
      </p>
    </div>
  );
};
