import React, { useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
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
  defaultExpanded = false,
  title,
  subtitle,
  onSelect,
}) => {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const isDark = variant === 'dark';
  const activeVertical = activeType
    ? BUSINESS_VERTICALS.find((v) => v.id === activeType) || null
    : null;

  const visibleList: readonly BusinessVerticalConfig[] = expanded
    ? BUSINESS_VERTICALS
    : BUSINESS_VERTICALS.slice(0, 8);

  return (
    <section
      aria-label="Select business type mini-app"
      className={
        isDark
          ? `rounded-2xl border border-white/25 bg-slate-950/45 backdrop-blur-md ${compact ? 'p-3 sm:p-3.5 space-y-3' : 'p-4 space-y-3.5'}`
          : 'bento-glass p-4 sm:p-5 space-y-4'
      }
      style={
        !isDark && activeVertical
          ? { borderColor: activeVertical.theme.tintBorderCss }
          : undefined
      }
    >
      {/* Header matching the clean Quick Actions card structure in our Apple-glass style */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h3
              className={`font-bold tracking-tight ${
                compact ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'
              } ${isDark ? 'text-white' : 'text-slate-900'}`}
            >
              {title || 'Select Business Type'}
            </h3>
            {activeVertical ? (
              <span
                className="px-2.5 py-0.5 rounded-full text-[11px] font-bold border"
                style={{
                  background: activeVertical.theme.tintBgCss,
                  borderColor: activeVertical.theme.tintBorderCss,
                  color: activeVertical.theme.tintTextHex,
                }}
              >
                {activeVertical.gridLabel}
              </span>
            ) : (
              <span
                className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${
                  isDark
                    ? 'bg-amber-400/20 border-amber-300/45 text-amber-200'
                    : 'bg-amber-50 border-amber-200 text-amber-800'
                }`}
              >
                Required
              </span>
            )}
          </div>
          <p
            className={`mt-0.5 ${compact ? 'text-[11px]' : 'text-xs'} ${
              isDark ? 'text-white/75' : 'text-slate-500'
            }`}
          >
            {subtitle ||
              'Open your industry mini-app with tailored inventory fields, units & theme while keeping every feature.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className={`inline-flex items-center gap-1 text-xs font-semibold hover:opacity-85 transition-opacity shrink-0 px-2.5 py-1.5 rounded-full border ${
            isDark
              ? 'bg-white/12 border-white/25 text-lime-300'
              : 'bg-white/80 border-white shadow-xs'
          }`}
          style={!isDark && activeVertical ? { color: activeVertical.theme.primaryHex } : undefined}
        >
          <span>{expanded ? 'Show top 8' : `View all (${BUSINESS_VERTICALS.length})`}</span>
          <ChevronRight
            className={`w-3.5 h-3.5 transition-transform ${expanded ? 'rotate-90' : ''}`}
          />
        </button>
      </div>

      {/* Apple-Bubble Circular Action Grid */}
      <div
        className={`grid ${
          compact
            ? 'grid-cols-3 sm:grid-cols-5 gap-x-2 gap-y-3'
            : 'grid-cols-4 sm:grid-cols-4 md:grid-cols-5 gap-x-2 gap-y-4'
        }`}
      >
        {visibleList.map((vertical) => {
          const isActive = activeVertical?.id === vertical.id;
          return (
            <button
              key={vertical.id}
              type="button"
              disabled={saving}
              onClick={() => onSelect(vertical.id)}
              aria-pressed={isActive}
              aria-label={`Select ${vertical.shortLabel} mini-app`}
              className="group flex flex-col items-center text-center gap-1.5 focus:outline-none disabled:opacity-60"
            >
              <div
                className={`relative ${
                  compact ? 'w-11 h-11 sm:w-12 sm:h-12' : 'w-13 h-13 sm:w-14 sm:h-14'
                } rounded-full flex items-center justify-center transition-all duration-150 ${
                  isActive
                    ? 'scale-105'
                    : 'group-hover:-translate-y-0.5 group-hover:scale-[1.03]'
                }`}
                style={{
                  background: isActive
                    ? vertical.theme.tintBgCss
                    : isDark
                      ? 'rgba(255, 255, 255, 0.94)'
                      : 'rgba(255, 255, 255, 0.88)',
                  backdropFilter: 'blur(14px)',
                  WebkitBackdropFilter: 'blur(14px)',
                  border: isActive
                    ? `2.5px solid ${vertical.theme.primaryHex}`
                    : `1.5px solid ${vertical.theme.tintBorderCss}`,
                  boxShadow: isActive
                    ? vertical.theme.activeShadowCss
                    : '0 4px 12px rgba(15, 23, 42, 0.08)',
                }}
              >
                <VerticalIllustration id={vertical.id} accentHex={vertical.theme.primaryHex} />
                {isActive && (
                  <span
                    className="absolute -top-0.5 -right-0.5 w-4.5 h-4.5 rounded-full flex items-center justify-center text-white shadow-xs border border-white"
                    style={{ background: vertical.theme.primaryHex }}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                )}
              </div>

              <span
                className={`${
                  compact ? 'text-[10.5px]' : 'text-[11px] sm:text-xs'
                } leading-tight max-w-[82px] line-clamp-2 ${
                  isDark
                    ? isActive
                      ? 'font-bold text-lime-300'
                      : 'font-medium text-white/90'
                    : isActive
                      ? 'font-bold text-slate-950'
                      : 'font-semibold text-slate-700'
                }`}
              >
                {vertical.gridLabel}
              </span>
            </button>
          );
        })}
      </div>

      {/* High-Resolution Industry Visual Showcase Strip */}
      {activeVertical ? (
        <div
          className={`rounded-2xl border p-2.5 sm:p-3 flex items-center gap-3 ${
            isDark
              ? 'border-white/25 bg-white/10 backdrop-blur-md text-white'
              : 'border-white/80 bg-white/75 backdrop-blur-md'
          }`}
        >
          <img
            src={activeVertical.heroImage}
            alt={activeVertical.heroAlt}
            className="w-16 h-12 sm:w-20 sm:h-14 rounded-xl object-cover border border-white/60 shadow-xs shrink-0"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`text-xs font-bold truncate ${
                  isDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                Default Workspace: {activeVertical.appTitle}
              </span>
              <span
                className={`text-[10px] font-semibold ${
                  isDark ? 'text-lime-200' : 'text-slate-500'
                }`}
              >
                · {activeVertical.businessSubtitle}
              </span>
            </div>
            <p
              className={`text-[11px] line-clamp-1 mt-0.5 ${
                isDark ? 'text-white/80' : 'text-slate-600'
              }`}
            >
              Tailored for{' '}
              <strong className={isDark ? 'text-white' : 'text-slate-800'}>
                {activeVertical.fields.nameLabel}
              </strong>
              ,{' '}
              <strong className={isDark ? 'text-white' : 'text-slate-800'}>
                {activeVertical.fields.priceLabel}
              </strong>{' '}
              &amp;{' '}
              <strong className={isDark ? 'text-white' : 'text-slate-800'}>
                {activeVertical.fields.stockLabel}
              </strong>{' '}
              ({activeVertical.fields.defaultUnit}).
            </p>
          </div>
        </div>
      ) : (
        <div
          className={`rounded-xl border px-3 py-2 text-xs ${
            isDark
              ? 'border-amber-300/35 bg-amber-500/15 text-amber-100'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          Tap your business category above to open your tailored workspace.
        </div>
      )}
    </section>
  );
};

