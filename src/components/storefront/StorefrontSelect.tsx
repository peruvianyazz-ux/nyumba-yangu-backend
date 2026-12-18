import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface StorefrontSelectOption {
  value: string;
  label: string;
}

export interface StorefrontSelectProps {
  ariaLabel: string;
  value: string;
  options: readonly StorefrontSelectOption[];
  onChange: (value: string) => void;
  className?: string;
}

export const StorefrontSelect: React.FC<StorefrontSelectProps> = ({
  ariaLabel,
  value,
  options,
  onChange,
  className = '',
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`.trim()}>
      <button
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={current?.label ?? ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center justify-between gap-1.5 h-8 sm:h-9 px-3 rounded-full bg-[#F0F0F2] dark:bg-[#141414] text-xs font-medium text-[#141414] dark:text-neutral-200 max-w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#141414] dark:focus-visible:ring-white"
      >
        <span className="truncate whitespace-nowrap">{current?.label ?? ariaLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform motion-reduce:transition-none ${
            open ? 'rotate-180' : ''
          }`}
          strokeWidth={1.5}
        />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={ariaLabel}
          className="absolute right-0 mt-1.5 min-w-[180px] max-h-60 overflow-y-auto rounded-[16px] bg-white dark:bg-[#0A0A0A] border border-[#E5E5E7] dark:border-[#2C2C2E] p-1.5 z-40"
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={selected}>
                <button
                  type="button"
                  title={opt.label}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] text-xs text-left ${
                    selected
                      ? 'bg-[#141414] text-white dark:bg-white dark:text-[#141414] font-semibold'
                      : 'text-[#141414] dark:text-neutral-200 hover:bg-[#F0F0F2] dark:hover:bg-[#141414]'
                  }`}
                >
                  <span className="truncate whitespace-nowrap">{opt.label}</span>
                  {selected && <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
