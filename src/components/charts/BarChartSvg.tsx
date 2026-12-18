import React, { useState } from 'react';

export interface BarSeriesDatum {
  label: string;
  primary: number;
  secondary?: number;
}

export interface BarChartSvgProps {
  data: BarSeriesDatum[];
  primaryLabel: string;
  secondaryLabel?: string;
  horizontal?: boolean;
  unitPrefix?: string;
  unitSuffix?: string;
}

export function BarChartSvg({
  data,
  primaryLabel,
  secondaryLabel,
  horizontal = false,
  unitPrefix = 'KSh ',
  unitSuffix = '',
}: BarChartSvgProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  if (!data.length) return null;

  const maxVal = Math.max(
    1,
    ...data.flatMap((d) => [d.primary, d.secondary ?? 0])
  );

  if (horizontal) {
    const rowH = 34;
    const width = 420;
    const height = data.length * rowH + 16;
    const labelW = 110;
    const barMaxW = width - labelW - 76;

    return (
      <div className="relative w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="w-full h-auto min-w-[280px]"
          role="img"
          aria-label={primaryLabel}
        >
          {data.map((d, i) => {
            const y = 8 + i * rowH;
            const w = Math.max(2, (d.primary / maxVal) * barMaxW);
            return (
              <g
                key={d.label}
                tabIndex={0}
                aria-label={`${d.label}: ${unitPrefix}${Math.round(d.primary).toLocaleString()}${unitSuffix}`}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(i)}
                onBlur={() => setHovered(null)}
                className="cursor-pointer outline-none"
              >
                <text
                  x={0}
                  y={y + 16}
                  fontSize={11}
                  fill="var(--maze-text-muted)"
                >
                  {d.label}
                </text>
                <rect
                  x={labelW}
                  y={y + 4}
                  width={w}
                  height={16}
                  rx={4}
                  fill="var(--maze-success)"
                  opacity={hovered === i ? 0.85 : 1}
                />
                <text
                  x={labelW + w + 6}
                  y={y + 16}
                  fontSize={11}
                  fill="var(--maze-text)"
                  className="tabular-nums"
                >
                  {unitPrefix}
                  {Math.round(d.primary).toLocaleString()}
                  {unitSuffix}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    );
  }

  const width = 460;
  const height = 180;
  const padB = 28;
  const padT = 16;
  const chartH = height - padB - padT;
  const groupW = (width - 24) / data.length;
  const barW = secondaryLabel ? Math.min(20, groupW * 0.34) : Math.min(28, groupW * 0.55);

  return (
    <div className="relative w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto min-w-[280px]"
        role="img"
        aria-label={primaryLabel}
      >
        {data.map((d, i) => {
          const x0 = 12 + i * groupW + (groupW - (secondaryLabel ? barW * 2 + 4 : barW)) / 2;
          const h1 = Math.max(2, (d.primary / maxVal) * chartH);
          const y1 = padT + chartH - h1;
          const h2 = d.secondary !== undefined ? Math.max(2, (d.secondary / maxVal) * chartH) : 0;
          const y2 = padT + chartH - h2;

          return (
            <g
              key={d.label}
              tabIndex={0}
              aria-label={`${d.label}: ${primaryLabel} ${unitPrefix}${Math.round(d.primary).toLocaleString()}${secondaryLabel && d.secondary !== undefined ? `, ${secondaryLabel} ${unitPrefix}${Math.round(d.secondary).toLocaleString()}` : ''}`}
              onMouseEnter={() => setHovered(i)}
              onMouseLeave={() => setHovered(null)}
              onFocus={() => setHovered(i)}
              onBlur={() => setHovered(null)}
              className="cursor-pointer outline-none"
            >
              <rect
                x={x0}
                y={y1}
                width={barW}
                height={h1}
                rx={4}
                fill="var(--maze-success)"
                opacity={hovered === i ? 0.85 : 1}
              />
              {secondaryLabel && d.secondary !== undefined && (
                <rect
                  x={x0 + barW + 4}
                  y={y2}
                  width={barW}
                  height={h2}
                  rx={4}
                  fill="var(--maze-warning)"
                  opacity={hovered === i ? 0.85 : 1}
                />
              )}
              <text
                x={12 + i * groupW + groupW / 2}
                y={height - 8}
                textAnchor="middle"
                fontSize={10}
                fill="var(--maze-text-muted)"
              >
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
      {hovered !== null && data[hovered] && (
        <div
          role="tooltip"
          className="mt-1 text-xs font-mono tabular-nums text-[var(--maze-text)]"
        >
          {data[hovered].label}: {primaryLabel} {unitPrefix}
          {Math.round(data[hovered].primary).toLocaleString()}
          {secondaryLabel && data[hovered].secondary !== undefined
            ? ` · ${secondaryLabel} ${unitPrefix}${Math.round(data[hovered].secondary!).toLocaleString()}`
            : ''}
        </div>
      )}
    </div>
  );
}
