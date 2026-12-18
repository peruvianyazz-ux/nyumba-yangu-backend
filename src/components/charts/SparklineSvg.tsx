import React, { useState } from 'react';

export interface SparklineSvgProps {
  values: number[];
  label: string;
  strokeColor?: string;
}

export function SparklineSvg({
  values,
  label,
  strokeColor = 'var(--maze-accent)',
}: SparklineSvgProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  if (!values.length) return null;

  const width = 96;
  const height = 28;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;

  const points = values.map((v, i) => {
    const x = values.length === 1 ? width / 2 : (i / (values.length - 1)) * (width - 8) + 4;
    const y = height - 4 - ((v - min) / range) * (height - 8);
    return { x, y, v };
  });

  const pathD = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  return (
    <div className="relative inline-flex items-center">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={label}
        className="overflow-visible"
      >
        <path
          d={pathD}
          fill="none"
          stroke={strokeColor}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {points.map((p, i) => (
          <circle
            key={i}
            cx={p.x}
            cy={p.y}
            r={activeIndex === i ? 3.5 : 2}
            fill={strokeColor}
            tabIndex={0}
            aria-label={`Point ${i + 1}: KSh ${Math.round(p.v).toLocaleString()}`}
            onMouseEnter={() => setActiveIndex(i)}
            onMouseLeave={() => setActiveIndex(null)}
            onFocus={() => setActiveIndex(i)}
            onBlur={() => setActiveIndex(null)}
          />
        ))}
      </svg>
      {activeIndex !== null && points[activeIndex] && (
        <span
          role="tooltip"
          className="pointer-events-none absolute -top-7 right-0 z-20 rounded-[var(--maze-radius-tile)] bg-[var(--maze-text)] px-2 py-0.5 text-[11px] font-mono tabular-nums text-[var(--maze-surface)] whitespace-nowrap"
        >
          KSh {Math.round(points[activeIndex].v).toLocaleString()}
        </span>
      )}
    </div>
  );
}
