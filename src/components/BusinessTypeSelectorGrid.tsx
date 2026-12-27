import React, { useMemo, useState } from 'react';
import { Check, ChevronRight, Search } from 'lucide-react';
import {
  BUSINESS_VERTICALS,
  type BusinessVerticalConfig,
  type BusinessVerticalId,
} from '../shared/businessVerticals.ts';

interface BusinessTypeSelectorGridProps {
  activeType: BusinessVerticalId | '' | null | undefined;
  saving?: boolean;
  variant?: 'light' | 'dark';
  compact?: boolean;
  defaultExpanded?: boolean;
  title?: string;
  subtitle?: string;
  onSelect: (nextType: BusinessVerticalId) => void;
}

export const VerticalIllustration: React.FC<{ id: BusinessVerticalId; accentHex: string }> = ({
  id,
  accentHex,
}) => {
  const props = {
    viewBox: '0 0 28 28',
    fill: 'none',
    stroke: accentHex,
    strokeWidth: 1.9,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className: 'w-6 h-6',
    'aria-hidden': true,
  };

  switch (id) {
    case 'Shopping':
      return (
        <svg {...props}>
          <path d="M5 7h2.5l2.2 10.2a1.4 1.4 0 0 0 1.37 1.1h8.8a1.4 1.4 0 0 0 1.35-1.02L23 10.5H8.3" />
          <circle cx="11.5" cy="22" r="1.4" fill={accentHex} stroke="none" />
          <circle cx="19.5" cy="22" r="1.4" fill={accentHex} stroke="none" />
          <path d="M13 6.5h6M16 4v5" />
        </svg>
      );
    case 'Services':
      // Salon scissors & comb / beauty brush silhouette
      return (
        <svg {...props}>
          <circle cx="8" cy="20" r="2.6" />
          <circle cx="19" cy="20" r="2.6" />
          <path d="M9.9 18.1 19 6.5" />
          <path d="M17.1 18.1 8 6.5" />
          <path d="M13.5 11.5v2" />
          <path d="M22.5 5.5c.8 1.6.8 3.4 0 5" />
        </svg>
      );
    case 'Travelling & Transport':
      // Bus / shuttle stage icon
      return (
        <svg {...props}>
          <rect x="5" y="5" width="18" height="15" rx="3.5" />
          <path d="M5 13h18" />
          <path d="M9 5v8" />
          <circle cx="8.5" cy="16.5" r="1.1" fill={accentHex} stroke="none" />
          <circle cx="19.5" cy="16.5" r="1.1" fill={accentHex} stroke="none" />
          <path d="M8 20v2.5M20 20v2.5" />
        </svg>
      );
    case 'Food':
      // Restaurant burger / dish cloche
      return (
        <svg {...props}>
          <path d="M6 12.5c0-4 3.5-6.5 8-6.5s8 2.5 8 6.5H6Z" />
          <path d="M4.8 16h18.4" />
          <path d="M6.5 19.2c.6 1.7 1.8 2.3 7.5 2.3s6.9-.6 7.5-2.3H6.5Z" />
          <circle cx="11" cy="9.5" r="0.8" fill={accentHex} stroke="none" />
          <circle cx="15.5" cy="8.8" r="0.8" fill={accentHex} stroke="none" />
        </svg>
      );
    case 'Groceries':
      // Fresh farm fruit & basket
      return (
        <svg {...props}>
          <path d="M14 6.5c1.8-2.3 4.2-2.2 5.2-1.5-.8 1.9-2.7 3-5.2 1.5Z" fill={accentHex} fillOpacity="0.22" />
          <path d="M6 12.5h16l-1.8 8.5a2 2 0 0 1-1.95 1.5H9.75a2 2 0 0 1-1.95-1.5L6 12.5Z" />
          <path d="M9.5 12.5 12.5 8M18.5 12.5 15.5 8" />
          <path d="M11 16v3M14 16v3M17 16v3" />
        </svg>
      );
    case 'Building & Construction':
      // Trowel & stacked bricks / roof beam
      return (
        <svg {...props}>
          <path d="M4.5 11.5 14 5l9.5 6.5" />
          <rect x="6" y="12.5" width="16" height="9.5" rx="1.5" />
          <path d="M6 17h16M14 12.5v4.5M10 17v5M18 17v5" />
        </svg>
      );
    case 'Electronics':
      // Smartphone & screen circuit
      return (
        <svg {...props}>
          <rect x="7.5" y="4" width="13" height="20" rx="2.6" />
          <path d="M12.5 7h3" />
          <circle cx="14" cy="20.5" r="1" fill={accentHex} stroke="none" />
          <path d="m12 13.5 1.6-2.5h2.2l-1.4 2.5h1.6L12.5 17l.6-3.5H12Z" fill={accentHex} fillOpacity="0.2" />
        </svg>
      );
    case 'Clothes & Shoes':
      // Sneaker / footwear profile
      return (
        <svg {...props}>
          <path d="M5 17.5V11l4.5 1.8c1.5.6 2.8-.2 3.8-1.8l1.2 1.8c1.6 2 3.6 2.7 6.8 3.2 1.1.2 1.7 1 1.7 2.2v1.3H5v-2Z" />
          <path d="M5 20.5h18M12 13l1.5 1.8M14.5 13.8l1.2 1.5" />
        </svg>
      );
    case 'Fashion':
      // Perfume bottle & diamond sparkle
      return (
        <svg {...props}>
          <rect x="11" y="4.5" width="6" height="3.2" rx="1" />
          <path d="M12.5 7.7v2M15.5 7.7v2" />
          <rect x="7" y="9.8" width="14" height="13" rx="3.2" />
          <path d="m14 13.2 2.2 3.1-2.2 3.1-2.2-3.1L14 13.2Z" fill={accentHex} fillOpacity="0.2" />
        </svg>
      );
    case 'Furniture':
      // Sofa silhouette
      return (
        <svg {...props}>
          <path d="M6.5 12V8.5A2.5 2.5 0 0 1 9 6h10a2.5 2.5 0 0 1 2.5 2.5V12" />
          <path d="M4.5 13.5A2 2 0 0 1 6.5 11.5h1a1.5 1.5 0 0 1 1.5 1.5v2.5h10V13a1.5 1.5 0 0 1 1.5-1.5h1a2 2 0 0 1 2 2v5.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5v-5.5Z" />
          <path d="M7 20.5v2M21 20.5v2" />
        </svg>
      );
    case 'Home Accessories':
      // Cozy bed / headboard & duvet
      return (
        <svg {...props}>
          <path d="M5 21v-9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v9" />
          <path d="M5 16.5h18" />
          <path d="M8 10V7.5A1.5 1.5 0 0 1 9.5 6h9A1.5 1.5 0 0 1 20 7.5V10" />
          <rect x="8.2" y="11.8" width="4.6" height="2.6" rx="1" />
          <rect x="15.2" y="11.8" width="4.6" height="2.6" rx="1" />
        </svg>
      );
    case 'Kitchen':
      // Cooking pot / sufuria with lid
      return (
        <svg {...props}>
          <path d="M12.2 6.5h3.6" />
          <path d="M7 10.5c0-2 3.1-3.2 7-3.2s7 1.2 7 3.2H7Z" />
          <path d="M7 12.5h14v6.5a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3v-6.5Z" />
          <path d="M4.2 13.5H7M21 13.5h2.8" />
        </svg>
      );
    case 'School':
      // Open textbook & pencil
      return (
        <svg {...props}>
          <path d="M4.5 7.5A2.5 2.5 0 0 1 7 5h5.5v16H7a2.5 2.5 0 0 0-2.5 2V7.5Z" />
          <path d="M23.5 7.5A2.5 2.5 0 0 0 21 5h-5.5v16H21a2.5 2.5 0 0 1 2.5 2V7.5Z" />
          <path d="M7.5 10h2.8M17.7 10h2.8M7.5 13.8h2.8M17.7 13.8h2.8" />
        </svg>
      );
    case 'Events & Planners':
      // Canopy marquee tent & celebration star
      return (
        <svg {...props}>
          <path d="M14 5 5.5 12.5h17L14 5Z" fill={accentHex} fillOpacity="0.16" />
          <path d="M7 12.5v9M21 12.5v9M14 12.5l-2.5 9M14 12.5l2.5 9" />
          <path d="M5 21.5h18" />
        </svg>
      );
    case 'Utilities & Tools':
      // Wrench & bolt
      return (
        <svg {...props}>
          <path d="M18.8 6.2a4.5 4.5 0 0 0-5.7 5.7L6.3 18.7a2 2 0 1 0 2.8 2.8l6.8-6.8a4.5 4.5 0 0 0 5.7-5.7l-2.6 2.6-2.8-2.8 2.6-2.6Z" />
        </svg>
      );
    case 'Real Estate':
      // Apartment / house keys & roofline
      return (
        <svg {...props}>
          <path d="M4.5 13 14 5.5 23.5 13" />
          <path d="M7.5 11.5V22h13V11.5" />
          <rect x="12" y="15.5" width="4" height="6.5" rx="1" fill={accentHex} fillOpacity="0.2" />
          <path d="M10.5 12.5h2M15.5 12.5h2" />
        </svg>
      );
    case 'ISPs':
      // Fiber & Wi-Fi broadcast tower / router arcs
      return (
        <svg {...props}>
          <path d="M7 10.5a10 10 0 0 1 14 0" />
          <path d="M9.8 13.5a6 6 0 0 1 8.4 0" />
          <circle cx="14" cy="17.5" r="1.7" fill={accentHex} stroke="none" />
          <rect x="6" y="20.5" width="16" height="3.5" rx="1.4" />
          <path d="M10 22.2h.01M14 22.2h4" />
        </svg>
      );
    case 'Energy':
      // Solar sun rays + clean energy lightning / panel
      return (
        <svg {...props}>
          <circle cx="14" cy="14" r="5" fill={accentHex} fillOpacity="0.18" />
          <path d="M14 4v2.5M14 21.5V24M4 14h2.5M21.5 14H24M7.2 7.2 9 9M19 19l1.8 1.8M20.8 7.2 19 9M9 19l-1.8 1.8" />
          <path d="m14.6 10.6-2.4 3.4h2.4l-1.2 3.4 2.6-3.6h-2.3l.9-3.2Z" fill={accentHex} stroke="none" />
        </svg>
      );
    case 'Wholesalers & Distributors':
      // Stacked wholesale cartons on pallet base
      return (
        <svg {...props}>
          <rect x="6" y="13" width="8" height="6.5" rx="1" fill={accentHex} fillOpacity="0.18" />
          <rect x="14" y="13" width="8" height="6.5" rx="1" />
          <rect x="10" y="6.5" width="8" height="6.5" rx="1" fill={accentHex} fillOpacity="0.28" />
          <path d="M4.5 21.5h19M7 21.5v2M14 21.5v2M21 21.5v2" />
        </svg>
      );
    case 'Agrovet & Farm':
      // Sprouting seedling & veterinary shield
      return (
        <svg {...props}>
          <path d="M14 23V12" />
          <path d="M14 14c-4.5 0-7-2.5-7-6.5 4.5 0 7 2.5 7 6.5Z" fill={accentHex} fillOpacity="0.24" />
          <path d="M14 11c0-3.8 2.4-6.2 6.8-6.2 0 3.8-2.4 6.2-6.8 6.2Z" fill={accentHex} fillOpacity="0.16" />
          <path d="M7.5 23h13" />
        </svg>
      );
    case 'Pharmacy & Chemists':
      // Medical cross inside rounded Rx badge
      return (
        <svg {...props}>
          <rect x="5" y="5" width="18" height="18" rx="4.5" fill={accentHex} fillOpacity="0.14" />
          <path d="M14 9v10M9 14h10" strokeWidth="2.4" />
        </svg>
      );
  }
};

export const BusinessTypeSelectorGrid: React.FC<BusinessTypeSelectorGridProps> = ({
  activeType,
  saving,
  variant = 'light',
  compact = false,
  title,
  subtitle,
  onSelect,
}) => {
  const [query, setQuery] = useState('');
  const isDark = variant === 'dark';
  const activeVertical = activeType
    ? BUSINESS_VERTICALS.find((vertical) => vertical.id === activeType) || null
    : null;
  const visibleList = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return BUSINESS_VERTICALS;
    return BUSINESS_VERTICALS.filter((vertical) =>
      [vertical.id, vertical.shortLabel, vertical.gridLabel, vertical.businessSubtitle]
        .some((part) => part.toLocaleLowerCase().includes(q)),
    );
  }, [query]);

  return (
    <section
      aria-label="Select business type mini-app"
      className={`rounded-lg border ${compact ? 'p-3 space-y-2.5' : 'p-3.5 sm:p-4 space-y-3'} ${
        isDark
          ? 'border-slate-700 bg-[#0F172A] text-white'
          : 'border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)]'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-sm font-semibold tracking-tight">{title || 'Business category'}</h3>
            {activeVertical ? (
              <span
                className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                style={{ background: activeVertical.theme.tintBgCss, color: activeVertical.theme.tintTextHex }}
              >
                {activeVertical.gridLabel}
              </span>
            ) : (
              <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                isDark ? 'bg-amber-950/60 text-amber-200' : 'bg-amber-50 text-amber-800'
              }`}>Required</span>
            )}
          </div>
          {subtitle && <p className={`mt-0.5 text-xs ${isDark ? 'text-slate-300' : 'text-[var(--maze-text-muted)]'}`}>{subtitle}</p>}
        </div>
        <span className={`shrink-0 text-[11px] tabular-nums ${isDark ? 'text-slate-300' : 'text-[var(--maze-text-muted)]'}`}>
          {visibleList.length} of {BUSINESS_VERTICALS.length}
        </span>
      </div>

      <label className={`flex min-h-9 items-center gap-2 rounded-md border px-2.5 ${
        isDark ? 'border-slate-700 bg-slate-900 text-slate-300' : 'border-[var(--maze-border)] bg-[var(--maze-surface-muted)] text-[var(--maze-text-muted)]'
      }`}>
        <Search aria-hidden className="h-3.5 w-3.5 shrink-0" />
        <span className="sr-only">Search business categories</span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search all 21 business categories"
          className={`w-full min-w-0 border-0 bg-transparent text-xs outline-none placeholder:opacity-70 ${
            isDark ? 'text-white' : 'text-[var(--maze-text)]'
          }`}
          autoComplete="off"
        />
        {query && (
          <button type="button" onClick={() => setQuery('')} className="shrink-0 px-1 text-[11px] font-semibold" aria-label="Clear category search">
            Clear
          </button>
        )}
      </label>

      {visibleList.length ? (
        <div className={`grid grid-cols-1 sm:grid-cols-2 ${compact ? 'lg:grid-cols-3' : 'md:grid-cols-3 lg:grid-cols-4'} gap-1.5`}>
          {visibleList.map((vertical) => {
            const isActive = activeVertical?.id === vertical.id;
            return (
              <button
                key={vertical.id}
                type="button"
                disabled={saving}
                onClick={() => onSelect(vertical.id)}
                aria-pressed={isActive}
                aria-label={`Select ${vertical.shortLabel} business category`}
                style={isActive ? {
                  borderColor: vertical.theme.primaryHex,
                  backgroundColor: isDark ? 'rgba(15, 81, 50, 0.22)' : vertical.theme.tintBgCss,
                } : undefined}
                className={`flex min-h-[38px] min-w-0 items-center gap-2 rounded-md border px-2 py-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current disabled:opacity-50 ${
                  isActive
                    ? ''
                    : isDark
                      ? 'border-slate-700 bg-slate-900 text-slate-100 hover:bg-slate-800'
                      : 'border-[var(--maze-border)] bg-[var(--maze-surface)] text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)]'
                }`}
              >
                <span
                  className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border ${
                    isDark ? 'border-slate-600 bg-slate-800' : 'border-[var(--maze-border)] bg-[var(--maze-surface-muted)]'
                  }`}
                >
                  <VerticalIllustration id={vertical.id} accentHex={vertical.theme.primaryHex} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium leading-tight">{vertical.gridLabel}</span>
                  <span className={`mt-0.5 block truncate text-[10px] leading-tight ${
                    isDark ? 'text-slate-400' : 'text-[var(--maze-text-muted)]'
                  }`}>{vertical.shortLabel}</span>
                </span>
                {isActive && (
                  <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-white" style={{ background: vertical.theme.primaryHex }}>
                    <Check aria-hidden className="h-2.5 w-2.5 stroke-[3]" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <p className={`py-5 text-center text-xs ${isDark ? 'text-slate-300' : 'text-[var(--maze-text-muted)]'}`}>
          No business categories match “{query.trim()}”.
        </p>
      )}

      <p className={`text-[11px] ${isDark ? 'text-slate-400' : 'text-[var(--maze-text-muted)]'}`} aria-live="polite">
        {activeVertical
          ? `Selected: ${activeVertical.shortLabel} · ${activeVertical.businessSubtitle}`
          : 'Choose the category that best describes this business.'}
      </p>
    </section>
  );
};
