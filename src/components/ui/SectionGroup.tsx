import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface SectionGroupProps {
  id: string;
  title: string;
  count?: number;
  defaultOpen?: boolean;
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
  children,
  className = '',
}: SectionGroupProps) {
  const [isOpen, setIsOpen] = useState<boolean>(() => readStoredOpen(id, defaultOpen));

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(`${STORAGE_PREFIX}${id}`, String(isOpen));
      }
    } catch {
      // Ignore storage errors
    }
  }, [id, isOpen]);

  const bodyId = `maze-section-body-${id}`;

  return (
    <section
      aria-labelledby={`maze-section-heading-${id}`}
      className={`rounded-[var(--maze-radius-tile)] border border-[var(--maze-border)] bg-[var(--maze-surface)] ${className}`}
    >
      <button
        type="button"
        id={`maze-section-heading-${id}`}
        aria-expanded={isOpen}
        aria-controls={bodyId}
        onClick={() => setIsOpen((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-4 py-3 text-left text-sm font-semibold text-[var(--maze-text)] hover:bg-[var(--maze-surface-muted)] rounded-[var(--maze-radius-tile)] transition-colors"
      >
        <span className="flex items-center gap-2 min-w-0">
          {isOpen ? (
            <ChevronDown className="w-4 h-4 shrink-0 text-[var(--maze-text-muted)]" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <ChevronRight className="w-4 h-4 shrink-0 text-[var(--maze-text-muted)]" strokeWidth={1.5} aria-hidden="true" />
          )}
          <span className="truncate">{title}</span>
        </span>
        {typeof count === 'number' && (
          <span className="px-2 py-0.5 text-xs font-semibold rounded-[var(--maze-radius-pill)] bg-[var(--maze-surface-muted)] text-[var(--maze-text-muted)] tabular-nums shrink-0">
            {count}
          </span>
        )}
      </button>
      {isOpen && (
        <div id={bodyId} className="px-4 pb-4 pt-1 border-t border-[var(--maze-border)]">
          {children}
        </div>
      )}
    </section>
  );
}
