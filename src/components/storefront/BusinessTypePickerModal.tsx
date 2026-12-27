import React, { useEffect, useMemo, useState } from 'react';
import { Check, Search, Store, X } from 'lucide-react';
import { BusinessCategoryIllustration } from '../ui/BusinessCategoryIllustration.tsx';
import {
  filterBusinessVerticals,
  getBusinessVerticalOptions,
  MALL_LABELS,
  type BusinessVerticalOption,
} from '../../lib/mallFilters.ts';

export interface BusinessTypePickerModalProps {
  open: boolean;
  selectedCategory: string;
  onSelect: (category: string) => void;
  onClose: () => void;
}

export const BusinessTypePickerModal: React.FC<BusinessTypePickerModalProps> = ({
  open,
  selectedCategory,
  onSelect,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const allOptions = useMemo<BusinessVerticalOption[]>(
    () => getBusinessVerticalOptions(),
    []
  );
  const filtered = useMemo(
    () => filterBusinessVerticals(allOptions, search),
    [allOptions, search]
  );

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={MALL_LABELS.businessType}
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-lg max-h-[82vh] flex flex-col rounded-t-[20px] sm:rounded-[20px] bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 px-3 py-2.5 border-b border-[#E5E5E7] dark:border-[#2C2C2E]">
          <h2
            className="text-sm font-bold text-[#141414] dark:text-white truncate whitespace-nowrap"
            title={MALL_LABELS.businessType}
          >
            {MALL_LABELS.businessType}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close business type picker"
            className="p-1.5 rounded-full text-[#7A7A7E] hover:text-[#141414] dark:text-[#B4B4BA] dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="px-3 py-2 border-b border-[#E5E5E7] dark:border-[#2C2C2E]">
          <div className="relative flex items-center">
            <Search
              className="w-4 h-4 text-[#7A7A7E] dark:text-[#B4B4BA] absolute left-3 pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search business types..."
              aria-label="Search business types"
              className="w-full h-9 pl-9 pr-3 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-sm text-[#141414] dark:text-white placeholder:text-[#7A7A7E] dark:placeholder:text-[#B4B4BA] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          <button
            type="button"
            onClick={() => {
              onSelect('All');
              onClose();
            }}
            title={MALL_LABELS.all}
            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 min-h-[36px] rounded-md text-left text-xs transition-colors motion-reduce:transition-none ${
              selectedCategory === 'All'
                ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
                : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-white dark:hover:bg-neutral-800'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="w-6 h-6 rounded-md bg-white/80 dark:bg-black/30 flex items-center justify-center shrink-0 text-[#141414] dark:text-white">
                <Store className="w-4 h-4" strokeWidth={1.5} />
              </span>
              <span className="text-xs font-medium truncate whitespace-nowrap">
                {MALL_LABELS.all}
              </span>
            </span>
            {selectedCategory === 'All' && (
              <Check className="w-4 h-4 shrink-0" strokeWidth={1.5} />
            )}
          </button>

          {filtered.length === 0 ? (
            <p className="py-6 text-center text-xs text-[#7A7A7E] dark:text-[#B4B4BA]">
              No matching business types.
            </p>
          ) : (
            filtered.map((item) => {
              const isSelected = selectedCategory === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    onSelect(item.id);
                    onClose();
                  }}
                  title={item.id}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 min-h-[36px] rounded-md text-left text-xs transition-colors motion-reduce:transition-none ${
                    isSelected
                      ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
                      : 'hover:bg-[#F0F0F2] text-[#141414] dark:text-white dark:hover:bg-[#141414]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <BusinessCategoryIllustration verticalId={item.id} size="xs" />
                    <span className="text-xs font-medium truncate whitespace-nowrap">
                      {item.label}
                    </span>
                  </span>
                  {isSelected && (
                    <Check className="w-4 h-4 shrink-0" strokeWidth={1.5} />
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
