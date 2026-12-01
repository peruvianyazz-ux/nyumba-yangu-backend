import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, LayoutGrid } from 'lucide-react';
import { BUSINESS_VERTICALS } from '../shared/businessVerticals.ts';
import type { MarketplaceDepartment } from '../lib/extraCatalog.ts';

interface CategoryPickerButtonProps {
  department: 'All' | MarketplaceDepartment;
  departmentCounts: Record<'All' | MarketplaceDepartment, number>;
  accentTone?: 'blue' | 'emerald';
  onSelect: (nextDept: 'All' | MarketplaceDepartment) => void;
}

export const CategoryPickerButton: React.FC<CategoryPickerButtonProps> = ({
  department,
  departmentCounts,
  accentTone = 'blue',
  onSelect,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [alignRight, setAlignRight] = useState(false);
  const [shiftX, setShiftX] = useState(0);

  useEffect(() => {
    if (!open) return;
    const recalc = () => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const vw = window.innerWidth;
      const panelWidth = Math.min(vw < 640 ? 340 : 440, vw - 24);
      const willOverflowRight = rect.left + panelWidth > vw - 12;
      const shouldAlignRight = willOverflowRight && rect.right - panelWidth >= 12;
      setAlignRight(shouldAlignRight);
      if (!shouldAlignRight && rect.left + panelWidth > vw - 12) {
        setShiftX(vw - 12 - (rect.left + panelWidth));
      } else {
        setShiftX(0);
      }
    };
    recalc();
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', recalc);
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', recalc);
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeVertical =
    department !== 'All'
      ? BUSINESS_VERTICALS.find((v) => v.id === department)
      : undefined;

  return (
    <div ref={containerRef} className="relative inline-block shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label="Select marketplace category"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold min-h-[36px] whitespace-nowrap transition-all duration-150 shadow-xs ${
          department !== 'All'
            ? accentTone === 'emerald'
              ? 'border-[#BCE6C6] bg-[#ECF9F0]/95 text-[#248F3B] hover:bg-[#DCF5E4]'
              : 'border-sky-300/80 bg-sky-50/90 text-[#0369A1] hover:bg-sky-100/90'
            : 'border-white/85 bg-white/85 backdrop-blur-md text-slate-700 hover:bg-white'
        }`}
      >
        <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
        <span>{department === 'All' ? 'Categories' : activeVertical?.shortLabel || department}</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="All 15 marketplace categories"
          className={`absolute ${alignRight ? 'right-0 left-auto' : 'left-0 right-auto'} mt-2 w-[340px] sm:w-[440px] max-w-[calc(100vw-1.5rem)] z-40 rounded-3xl p-3 shadow-[0_18px_48px_rgba(15,23,42,0.16)] border border-white/80`}
          style={{
            background: 'rgba(255, 255, 255, 0.94)',
            backdropFilter: 'blur(22px)',
            WebkitBackdropFilter: 'blur(22px)',
            transform: shiftX ? `translateX(${shiftX}px)` : undefined,
          }}
        >
          <div className="flex items-center justify-between px-1 pb-2 border-b border-slate-200/70 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Browse 15 Kenyan Categories
            </span>
            <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
              {Math.max(1075, departmentCounts.All).toLocaleString()}+ items
            </span>
          </div>

          <div className="max-h-[340px] overflow-y-auto pr-0.5 space-y-1.5">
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
                  ? 'border-[#0284c7] bg-sky-50/90 text-[#0369A1]'
                  : 'border-slate-200/70 bg-white/80 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <LayoutGrid className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-bold">All Categories</p>
                  <p className="text-[10px] text-slate-500">Everything across Kenya</p>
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
                            background: v.theme.tintBgCss,
                            borderColor: v.theme.primaryHex,
                          }
                        : undefined
                    }
                    className={`flex items-center gap-2.5 p-2 rounded-2xl border text-left transition-all ${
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
                        style={{ background: v.theme.primaryHex }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
