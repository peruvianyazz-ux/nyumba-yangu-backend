import React, { useState } from 'react';

export interface LineDatum {
  label: string;
  value: number;
}

export interface LineChartSvgProps {
  data: LineDatum[];
  ariaLabel: string;
}

export function LineChartSvg({ data, ariaLabel }: LineChartSvgProps) {
  const [hovered, setHovered] = useState<number | null>(null);
  if (!data.length) return null;

  const width = 460;
  const height = 170;
  const padX = 24;
  const padY = 18;
  const padB = 28;
  const min = Math.min(...data.map((d) => d.value));
  const max = Math.max(...data.map((d) => d.value));
  const range = max - min || 1;

  const pts = data.map((d, i) => {
    const x =
      data.length === 1
        ? width / 2
        : padX + (i / (data.length - 1)) * (width - padX * 2);
    const y =
      padY + (height - padY - padB) - ((d.value - min) / range) * (height - padY - padB);
    return { ...d, x, y };
  });

  const pathD = pts
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  return (
    <div className="relative w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto min-w-[280px]"
        role="img"
        aria-label={ariaLabel}
      >
        <path
          d={pathD}
          fill="none"
          stroke="var(--maze-info)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {pts.map((p, i) => (
          <g
            key={p.label}
            tabIndex={0}
            aria-label={`${p.label}: KSh ${Math.round(p.value).toLocaleString()}`}
            onMouseEnter={() => setHovered(i)}
            onMouseLeave={() => setHovered(null)}
            onFocus={() => setHovered(i)}
            onBlur={() => setHovered(null)}
            className="cursor-pointer outline-none"
          >
            <circle
              cx={p.x}
              cy={p.y}
              r={hovered === i ? 5 : 3.5}
              fill="var(--maze-info)"
            />
            <text
              x={p.x}
              y={height - 8}
              textAnchor="middle"
              fontSize={10}
              fill="var(--maze-text-muted)"
            >
              {p.label}
            </text>
          </g>
        ))}
      </svg>
      {hovered !== null && pts[hovered] && (
        <div
          role="tooltip"
          className="mt-1 text-xs font-mono tabular-nums text-[var(--maze-text)]"
        >
          {pts[hovered].label}: KSh {Math.round(pts[hovered].value).toLocaleString()}
        </div>
      )}
    </div>
  );
}
