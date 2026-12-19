import React from 'react';
import { STOCK_LEVEL_COLOR_VAR, STOCK_LEVEL_LABEL, type StockLevel } from './stockLevel.ts';

/** Colour-only stock indicator: green = in stock, orange = low, red = out. No visible text; label is for assistive tech and tooltip. */
export const StockDot: React.FC<{ level: StockLevel; className?: string }> = ({ level, className = '' }) => (
  <span
    role="img"
    aria-label={STOCK_LEVEL_LABEL[level]}
    title={STOCK_LEVEL_LABEL[level]}
    data-stock-level={level}
    className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ring-2 ring-white/90 dark:ring-black/70 ${className}`}
    style={{ backgroundColor: STOCK_LEVEL_COLOR_VAR[level] }}
  />
);
