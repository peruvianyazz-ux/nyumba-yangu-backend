import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, LayoutGrid } from 'lucide-react';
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
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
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
    const gutter = vw < 640 ? 10 : 12;
    const maxPreferredWidth = vw < 640 ? 360 : 440;
    const panelWidth = Math.max(240, Math.min(maxPreferredWidth, vw - gutter * 2));
    const left = Math.max(gutter, Math.min(rect.left, vw - panelWidth - gutter));

    const spaceBelow = vh - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    const openUpwards = spaceBelow < 240 && spaceAbove > spaceBelow;
    const availableHeight = openUpwards ? spaceAbove : spaceBelow;
    const maxBodyHeight = Math.max(180, Math.min(340, availableHeight - 58));

    if (openUpwards) {
      setCoords({
        left,
        width: panelWidth,
        bottom: Math.max(10, vh - rect.top + 8),
        maxBodyHeight,
      });
    } else {
      setCoords({
        left,
        width: panelWidth,
        top: Math.max(10, rect.bottom + 8),
        maxBodyHeight,
      });
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    recalc();

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    const onViewportChange = () => recalc();

    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('scroll', onViewportChange, true);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, recalc]);

  const activeVertical =
    department !== 'All'
      ? BUSINESS_VERTICALS.find((v) => v.id === department)
      : undefined;

  const panelNode =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={panelRef}
            role="listbox"
            aria-label={`All ${BUSINESS_VERTICALS.length} marketplace categories`}
            className="fixed z-[90] rounded-3xl p-3 shadow-[0_20px_50px_rgba(15,23,42,0.22)] border border-slate-200/90 box-border"
            style={{
              left: `${coords.left}px`,
              width: `${coords.width}px`,
              ...(coords.top !== undefined ? { top: `${coords.top}px` } : {}),
              ...(coords.bottom !== undefined ? { bottom: `${coords.bottom}px` } : {}),
              background: 'rgba(255, 255, 255, 0.97)',
              backdropFilter: 'blur(22px)',
              WebkitBackdropFilter: 'blur(22px)',
            }}
          >
            <div className="flex items-center justify-between gap-2 px-1 pb-2 border-b border-slate-200/80 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600 truncate">
                {BUSINESS_VERTICALS.length} Kenyan Categories
              </span>
              <span className="text-[11px] font-semibold text-slate-500 tabular-nums shrink-0">
                {Math.max(1075, departmentCounts.All).toLocaleString()}+ items
              </span>
            </div>

            <div
              className="overflow-y-auto pr-0.5 space-y-1.5"
              style={{ maxHeight: `${coords.maxBodyHeight}px` }}
            >
              <button
                type="button"
                role="option"
                aria-selected={department === 'All'}
                onClick={() => {
                  onSelect('All');
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-2xl border text-left transition-all ${
                  department === 'All'
                    ? accentTone === 'neutral'
                      ? 'border-[#141414] bg-[#F0F0F2] text-[#141414]'
                      : accentTone === 'emerald'
                        ? 'border-[#0F5132] bg-[#ECFDF5] text-[#0F5132]'
                        : 'border-[#0284c7] bg-sky-50/90 text-[#0369A1]'
                    : 'border-slate-200/70 bg-white/80 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className={`w-8 h-8 rounded-xl ${accentTone === "neutral" ? "bg-[#141414]" : "bg-slate-900"} text-white flex items-center justify-center shrink-0`}>
                    <LayoutGrid className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold truncate">All Categories</p>
                    <p className="text-[10px] text-slate-500 truncate">Everything across Kenya</p>
                  </div>
                </div>
                {department === 'All' && <Check className="w-4 h-4 shrink-0" />}
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                {BUSINESS_VERTICALS.map((v) => {
                  const selected = department === v.id;
                  const count = departmentCounts[v.id] ?? 0;
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        onSelect(v.id);
                        setOpen(false);
                      }}
                      style={
                        selected
                          ? {
                              background: '#F0F0F2',
                              borderColor: '#141414',
                            }
                          : undefined
                      }
                      className={`flex items-center gap-2.5 p-2 rounded-2xl border text-left transition-all min-w-0 ${
                        selected
                          ? 'shadow-xs'
                          : 'border-slate-200/75 bg-white/85 hover:bg-white hover:border-slate-300'
                      }`}
                    >
                      <img
                        src={v.heroImage}
                        alt={v.shortLabel}
                        className="w-9 h-9 rounded-xl object-cover border border-white shadow-xs shrink-0"
                        referrerPolicy="no-referrer"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 truncate">{v.shortLabel}</p>
                        <p className="text-[10px] text-slate-500 truncate tabular-nums">
                          {count.toLocaleString()} items
                        </p>
                      </div>
                      {selected && (
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ background: accentTone === "neutral" ? "#141414" : "#0284c7" }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="relative inline-block shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label="Select marketplace category"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold min-h-[36px] whitespace-nowrap transition-all duration-150 shadow-xs ${
          department !== 'All'
            ? accentTone === 'neutral'
              ? 'border-[#141414] bg-[#141414] text-white hover:bg-black/90'
              : accentTone === 'emerald'
                ? 'border-[#BCE6C6] bg-[#ECF9F0]/95 text-[#248F3B] hover:bg-[#DCF5E4]'
                : 'border-sky-300/80 bg-sky-50/90 text-[#0369A1] hover:bg-sky-100/90'
            : 'border-white/85 bg-white/85 backdrop-blur-md text-slate-700 hover:bg-white'
        }`}
      >
        <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
        <span>{department === 'All' ? 'Categories' : activeVertical?.shortLabel || department}</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {panelNode}
    </div>
  );
};
