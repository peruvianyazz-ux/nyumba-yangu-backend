import React from 'react';
import {
  Building2,
  ClipboardList,
  Ruler,
  Scissors,
  TrendingUp,
  Truck,
} from 'lucide-react';
import type { BusinessVerticalTheme } from '../../shared/businessVerticals.ts';
import type { HardwareSubTab } from './BuildingHardwareConsole.tsx';

export const HARDWARE_SHORTCUT_LINKS: ReadonlyArray<{
  subTab: HardwareSubTab;
  label: string;
  shortLabel: string;
}> = [
  { subTab: 'items_units', label: 'Units & Pricing', shortLabel: 'Units (m/sqm/kg)' },
  { subTab: 'cutting_offcuts', label: 'Cutting & Offcuts', shortLabel: 'Cutting & Offcuts' },
  { subTab: 'contractors_boq', label: 'Contractors & BOQ', shortLabel: 'BOQ & Contractors' },
  { subTab: 'quotes_deliveries', label: 'Quotes & Delivery', shortLabel: 'Quotes & Delivery' },
  { subTab: 'suppliers', label: 'Supplier Compare', shortLabel: 'Supplier Compare' },
  { subTab: 'billing_profit', label: 'Progress Billing & Margin', shortLabel: 'Progress & Margin' },
];

function renderShortcutIcon(subTab: HardwareSubTab) {
  switch (subTab) {
    case 'items_units':
      return <Ruler className="w-3.5 h-3.5 shrink-0" />;
    case 'cutting_offcuts':
      return <Scissors className="w-3.5 h-3.5 shrink-0" />;
    case 'contractors_boq':
      return <ClipboardList className="w-3.5 h-3.5 shrink-0" />;
    case 'quotes_deliveries':
      return <Truck className="w-3.5 h-3.5 shrink-0" />;
    case 'suppliers':
      return <Building2 className="w-3.5 h-3.5 shrink-0" />;
    case 'billing_profit':
      return <TrendingUp className="w-3.5 h-3.5 shrink-0" />;
  }
}

interface HardwareQuickAccessBarProps {
  compact?: boolean;
  onOpenDesk: (subTab?: HardwareSubTab) => void;
}

/**
 * Matches the existing Maze BusinessApp card & button styling (clean #FFFFFF + #E5E7EB 1px borders)
 * so Building & Construction businesses reach dimensional pricing, cutting, BOQs, quotes,
 * deliveries, supplier compare, and progress billing in one tap from Inventory, POS, or Purchases.
 */
export const HardwareQuickAccessBar: React.FC<HardwareQuickAccessBarProps> = ({
  compact = false,
  onOpenDesk,
}) => {
  return (
    <section
      aria-label="Building and construction hardware tools"
      className={
        compact
          ? 'rounded-2xl border border-slate-300/80 bg-slate-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-800'
          : 'bg-[#FFFFFF] border border-[#E5E7EB] rounded-[8px] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3'
      }
    >
      <div className="min-w-0 space-y-0.5">
        <p className="text-xs font-semibold text-[#111827]">
          Hardware, BOQ &amp; Contractor Desk
        </p>
        <p className="text-xs text-[#6B7280]">
          Length/area/volume/weight pricing, cutting &amp; offcuts, contractor credit, BOQs, quotes, stock holds, deliveries &amp; progress billing.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {HARDWARE_SHORTCUT_LINKS.map((link, idx) => (
          <button
            key={link.subTab}
            type="button"
            onClick={() => onOpenDesk(link.subTab)}
            className={
              idx === 2
                ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#111827] text-white text-xs font-semibold hover:bg-[#1F2937] transition-colors'
                : 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] text-xs font-semibold hover:bg-[#F6F6F4] transition-colors'
            }
          >
            {renderShortcutIcon(link.subTab)}
            <span>{link.shortLabel}</span>
          </button>
        ))}
      </div>
    </section>
  );
};

interface HardwareMoreGridCardProps {
  theme: BusinessVerticalTheme;
  onOpenDesk: () => void;
}

/**
 * Matches the Store Management card tile in BusinessApp "More" tab using the active vertical theme.
 */
export const HardwareMoreGridCard: React.FC<HardwareMoreGridCardProps> = ({
  theme,
  onOpenDesk,
}) => {
  return (
    <button
      type="button"
      onClick={onOpenDesk}
      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] hover:border-[#0F5132] p-3.5 flex flex-col items-start gap-2 text-left transition-colors"
    >
      <div
        className="w-8 h-8 rounded-[6px] border flex items-center justify-center"
        style={{
          background: theme.tintBgCss,
          borderColor: theme.tintBorderCss,
        }}
      >
        <Ruler className="w-4 h-4" style={{ color: theme.primaryHex }} />
      </div>
      <span className="text-xs font-semibold text-[#0F172A] leading-snug">
        BOQ, Cutting &amp; Contractors
      </span>
    </button>
  );
};

interface HardwareErpQuickStripProps {
  onSelectSubTab: (subTab: HardwareSubTab) => void;
}

/**
 * Shown in ERP Overview for Building & Construction businesses using the native BusinessErpPanel styling.
 */
export const HardwareErpQuickStrip: React.FC<HardwareErpQuickStripProps> = ({
  onSelectSubTab,
}) => {
  return (
    <section
      aria-label="Building and Construction Workspace Shortcuts"
      className="rounded-[8px] border border-[#E2E8F0] bg-[#FFFFFF] p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
    >
      <div className="min-w-0 space-y-0.5">
        <h3 className="text-sm font-bold text-[#0F172A]">
          Building &amp; Construction Operations
        </h3>
        <p className="text-xs text-[#64748B]">
          Jump straight into dimensional units, cutting &amp; offcuts, contractor credit, BOQs, quotes, deliveries, supplier comparison, or project billing.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {HARDWARE_SHORTCUT_LINKS.map((link) => (
          <button
            key={link.subTab}
            type="button"
            onClick={() => onSelectSubTab(link.subTab)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[6px] border border-[#E2E8F0] bg-[#FFFFFF] hover:bg-[#ECFDF5] hover:border-[#0F5132] text-xs font-semibold text-[#0F172A] hover:text-[#0F5132] transition-colors"
          >
            {renderShortcutIcon(link.subTab)}
            <span>{link.label}</span>
          </button>
        ))}
      </div>
    </section>
  );
};
