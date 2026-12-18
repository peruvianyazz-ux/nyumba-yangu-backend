import React from 'react';

export interface ChartCardProps {
  title: string;
  subtitle?: string;
  periodSelector?: React.ReactNode;
  children?: React.ReactNode;
  dataTableFallback?: React.ReactNode;
  className?: string;
}

export function ChartCard({
  title,
  subtitle,
  periodSelector,
  children,
  dataTableFallback,
  className = '',
}: ChartCardProps) {
  return (
    <section
      className={`rounded-[var(--maze-radius-card)] border border-[var(--maze-border)] bg-[var(--maze-surface)] p-4 sm:p-5 space-y-3 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[var(--maze-text)] truncate">{title}</h3>
          {subtitle && (
            <p className="text-xs text-[var(--maze-text-muted)] mt-0.5">{subtitle}</p>
          )}
        </div>
        {periodSelector && <div className="shrink-0">{periodSelector}</div>}
      </div>
      <figure className="m-0 w-full">{children}</figure>
      {dataTableFallback && <div className="sr-only">{dataTableFallback}</div>}
    </section>
  );
}
