import React, { useState } from 'react';

export interface AgeingRow {
  label: string;
  current: number;
  days30: number;
  days60: number;
  days90Plus: number;
}

export interface StackedBarSvgProps {
  rows: AgeingRow[];
  ariaLabel: string;
}

export function StackedBarSvg({ rows, ariaLabel }: StackedBarSvgProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  if (!rows.length) return null;

  const width = 440;
  const rowH = 38;
  const height = rows.length * rowH + 12;
  const labelW = 96;
  const barW = width - labelW - 16;

  return (
    <div className="relative w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto min-w-[280px]"
        role="img"
        aria-label={ariaLabel}
      >
        {rows.map((r, i) => {
          const total = Math.max(1, r.current + r.days30 + r.days60 + r.days90Plus);
          const y = 8 + i * rowH;
          const w0 = (r.current / total) * barW;
          const w1 = (r.days30 / total) * barW;
          const w2 = (r.days60 / total) * barW;
          const w3 = (r.days90Plus / total) * barW;

          return (
            <g
              key={r.label}
              tabIndex={0}
              aria-label={`${r.label}: Current KSh ${Math.round(r.current).toLocaleString()}, 30d KSh ${Math.round(r.days30).toLocaleString()}, 60d KSh ${Math.round(r.days60).toLocaleString()}, 90+d KSh ${Math.round(r.days90Plus).toLocaleString()}`}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(i)}
              onBlur={() => setHovered(null)}
              className="cursor-pointer outline-none"
            >
              <text x={0} y={y + 16} fontSize={11} fill="var(--maze-text)">
                {r.label}
              </text>
              <rect x={labelW} y={y + 4} width={w0} height={16} fill="var(--maze-success)" />
              <rect x={labelW + w0} y={y + 4} width={w1} height={16} fill="var(--maze-info)" />
              <rect x={labelW + w0 + w1} y={y + 4} width={w2} height={16} fill="var(--maze-warning)" />
              <rect x={labelW + w0 + w1 + w2} y={y + 4} width={w3} height={16} fill="var(--maze-danger)" />
            </g>
          );
        })}
      </svg>
      {hovered !== null && rows[hovered] && (
        <div
          role="tooltip"
          className="mt-1 text-xs font-mono tabular-nums text-[var(--maze-text)]"
        >
          {rows[hovered].label}: Current KSh {Math.round(rows[hovered].current).toLocaleString()} · 30d KSh{' '}
          {Math.round(rows[hovered].days30).toLocaleString()} · 60d KSh{' '}
          {Math.round(rows[hovered].days60).toLocaleString()} · 90+d KSh{' '}
          {Math.round(rows[hovered].days90Plus).toLocaleString()}
        </div>
      )}
    </div>
  );
}
