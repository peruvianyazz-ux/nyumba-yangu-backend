import React from 'react';
import type { LucideIcon } from 'lucide-react';

export interface EmptyStateProps {
  icon: LucideIcon;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}

export function EmptyState({
  icon: Icon,
  message,
  actionLabel,
  onAction,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center gap-3 p-6 rounded-[var(--maze-radius-card)] border border-[var(--maze-border)] bg-[var(--maze-surface)] ${className}`}
    >
      <div className="w-10 h-10 rounded-[var(--maze-radius-pill)] bg-[var(--maze-surface-muted)] flex items-center justify-center text-[var(--maze-text-muted)]">
        <Icon className="w-5 h-5" strokeWidth={1.5} aria-hidden="true" />
      </div>
      <p className="text-sm text-[var(--maze-text-muted)] max-w-sm">{message}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="px-4 py-2 text-sm font-semibold rounded-[var(--maze-radius-tile)] bg-[var(--maze-accent)] text-[var(--maze-surface)] hover:opacity-90 transition-opacity"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}
