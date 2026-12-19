import React, { useEffect, useMemo, useState } from 'react';
import {
  Armchair,
  BookOpen,
  Briefcase,
  Calendar,
  Check,
  ChefHat,
  Cpu,
  Hammer,
  Home,
  Package,
  Pill,
  Search,
  Shirt,
  ShoppingBag,
  Sprout,
  Store,
  Truck,
  Utensils,
  Wifi,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { BusinessCategoryIllustration } from '../ui/BusinessCategoryIllustration.tsx';
import {
  filterBusinessVerticals,
  getBusinessVerticalOptions,
  MALL_LABELS,
  type BusinessVerticalOption,
} from '../../lib/mallFilters.ts';

function renderVerticalIcon(id: string) {
  const cls = 'w-4 h-4 shrink-0';
  const props = { className: cls, strokeWidth: 1.5 };
  switch (id) {
    case 'Shopping':
      return <ShoppingBag {...props} />;
    case 'Services':
      return <Briefcase {...props} />;
    case 'Travelling & Transport':
      return <Truck {...props} />;
    case 'Food':
      return <Utensils {...props} />;
    case 'Groceries':
      return <ShoppingBag {...props} />;
    case 'Building & Construction':
      return <Hammer {...props} />;
    case 'Electronics':
      return <Cpu {...props} />;
    case 'Clothes & Shoes':
    case 'Fashion':
      return <Shirt {...props} />;
    case 'Furniture':
      return <Armchair {...props} />;
    case 'Home Accessories':
    case 'Real Estate':
      return <Home {...props} />;
    case 'Kitchen':
      return <ChefHat {...props} />;
    case 'School':
      return <BookOpen {...props} />;
    case 'Events & Planners':
      return <Calendar {...props} />;
    case 'Utilities & Tools':
      return <Wrench {...props} />;
    case 'ISPs':
      return <Wifi {...props} />;
    case 'Energy':
      return <Zap {...props} />;
    case 'Wholesalers & Distributors':
      return <Package {...props} />;
    case 'Agrovet & Farm':
      return <Sprout {...props} />;
    case 'Pharmacy & Chemists':
      return <Pill {...props} />;
    default:
      return <Store {...props} />;
  }
}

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
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-[#E5E5E7] dark:border-[#2C2C2E]">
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

        <div className="px-4 py-3 border-b border-[#E5E5E7] dark:border-[#2C2C2E]">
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

        <div className="flex-1 overflow-y-auto p-3 space-y-1">
          <button
            type="button"
            onClick={() => {
              onSelect('All');
              onClose();
            }}
            title={MALL_LABELS.all}
            className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-[12px] text-left transition-colors motion-reduce:transition-none ${
              selectedCategory === 'All'
                ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
                : 'bg-[#F0F0F2] text-[#141414] hover:bg-black/10 dark:bg-[#141414] dark:text-white dark:hover:bg-neutral-800'
            }`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-[10px] bg-white/80 dark:bg-black/30 flex items-center justify-center shrink-0 text-[#141414] dark:text-white">
                <Store className="w-4 h-4" strokeWidth={1.5} />
              </span>
              <span className="text-xs font-semibold truncate whitespace-nowrap">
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
                  className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-[12px] text-left transition-colors motion-reduce:transition-none ${
                    isSelected
                      ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414]'
                      : 'hover:bg-[#F0F0F2] text-[#141414] dark:text-white dark:hover:bg-[#141414]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-white/20 text-white dark:bg-black/15 dark:text-[#141414]'
                          : 'bg-[#F0F0F2] text-[#141414] dark:bg-[#1C1C1E] dark:text-white'
                      }`}
                    >
                      <BusinessCategoryIllustration verticalId={item.id} size="sm" />
                    </span>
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
