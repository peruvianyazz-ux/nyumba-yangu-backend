import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface SectionGroupProps {
  id: string;
  title: string;
  count?: number;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: React.ReactNode;
  className?: string;
}

const STORAGE_PREFIX = 'maze:section:';

function readStoredOpen(id: string, fallback: boolean): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${id}`);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // Ignore storage errors in restricted contexts
  }
  return fallback;
}

export function SectionGroup({
  id,
  title,
  count,
  defaultOpen = false,
  open: controlledOpen,
  onOpenChange,
  children,
  className = '',
}: SectionGroupProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState<boolean>(() =>
    readStoredOpen(id, defaultOpen)
  );
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  useEffect(() => {
    if (isControlled) return;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(`${STORAGE_PREFIX}${id}`, String(uncontrolledOpen));
      }
    } catch {
      // Ignore storage errors
    }
  }, [id, uncontrolledOpen, isControlled]);

  const handleToggle = () => {
    const next = !isOpen;
    if (!isControlled) {
      setUncontrolledOpen(next);
    }
    onOpenChange?.(next);
  };

  const bodyId = `maze-section-body-${id}`;

  return (
    <section
      aria-labelledby={`maze-section-heading-${id}`}
      className={`rounded-[10px] border border-[#E2E8F0] dark:border-[#2C2C2E] bg-[#FFFFFF] dark:bg-[#0A0A0A] ${className}`}
    >
      <button
        type="button"
        id={`maze-section-heading-${id}`}
        aria-expanded={isOpen}
        aria-controls={bodyId}
        onClick={handleToggle}
        className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left text-xs font-bold text-[#0F172A] dark:text-white hover:bg-[#F8FAFC] dark:hover:bg-[#141414] rounded-[10px] transition-colors"
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {isOpen ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 shrink-0 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
          )}
          <span className="truncate">{title}</span>
        </span>
        {typeof count === 'number' && (
          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded-full bg-[#F1F5F9] dark:bg-[#1C1C1E] text-[#64748B] dark:text-[#B4B4BA] tabular-nums shrink-0">
            {count}
          </span>
        )}
      </button>
      {isOpen && (
        <div id={bodyId} className="px-1.5 pb-1.5 pt-1 border-t border-[#E2E8F0] dark:border-[#2C2C2E]">
          {children}
        </div>
      )}
    </section>
  );
}
