import React from 'react';

export interface CategoryStripItem {
  id: string;
  label: string;
  icon: React.ReactNode;
}

export interface CategoryStripProps {
  items: CategoryStripItem[];
  activeId: string;
  onSelect: (id: string) => void;
  className?: string;
}

/**
 * Horizontal row of 48px category tiles (12px radius) with 1.5px stroke icons.
 * Labels appear under each tile on tablet and desktop (sm:block).
 * Scrolls horizontally with trailing padding so the last tile is partly visible.
 */
export const CategoryStrip: React.FC<CategoryStripProps> = ({
  items,
  activeId,
  onSelect,
  className = '',
}) => {
  return (
    <div
      role="tablist"
      aria-label="Categories"
      className={`flex items-start gap-3 overflow-x-auto no-scrollbar pb-1 pr-6 ${className}`.trim()}
    >
      {items.map((item) => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            aria-label={item.label}
            onClick={() => onSelect(item.id)}
            className="group flex flex-col items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white focus-visible:ring-offset-2 rounded-[12px]"
          >
            <span
              className={`w-12 h-12 rounded-[12px] flex items-center justify-center transition-colors motion-reduce:transition-none ${
                isActive
                  ? 'bg-[#E85D04] text-white border border-[#FDBA74] [box-shadow:inset_0_1px_0_rgba(255,255,255,0.45),inset_0_-1px_0_rgba(124,45,18,0.22)] dark:bg-[#E85D04] dark:text-white'
                  : 'bg-[#F0F0F2] text-[#141414] dark:bg-[#141414] dark:text-neutral-200 [@media(hover:hover)]:group-hover:bg-black/10 dark:[@media(hover:hover)]:group-hover:bg-neutral-800'
              }`}
            >
              {item.icon}
            </span>
            <span
              className={`hidden sm:block text-[11px] whitespace-nowrap max-w-[72px] truncate ${
                isActive
                  ? 'text-[#C94F03] dark:text-[#FDBA74] font-semibold'
                  : 'text-[#7A7A7E] dark:text-[#B4B4BA] font-medium'
              }`}
            >
              {item.label}
            </span>
          </button>
        );
      })}
    </div>
  );
};
