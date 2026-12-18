import React from 'react';

export interface PriceTagProps {
  /** Amount in minor units (cents). */
  amountMinor: number | null | undefined;
  /** Optional original price in minor units (cents), rendered with muted strikethrough. */
  oldAmountMinor?: number | null | undefined;
  /** Optional unit suffix, e.g. "/ kg". */
  unit?: string | null;
  className?: string;
}

const kshFormatter = new Intl.NumberFormat('en-KE', {
  maximumFractionDigits: 0,
});

/**
 * Converts integer minor units (cents) to whole Kenyan Shillings formatted as "KSh 28,500".
 * Never returns NaN or "undefined".
 */
export function formatKshFromMinor(amountMinor: number | null | undefined): string {
  const safeMinor =
    typeof amountMinor === 'number' && Number.isFinite(amountMinor) ? amountMinor : 0;
  const wholeShillings = Math.round(safeMinor / 100);
  return `KSh ${kshFormatter.format(wholeShillings)}`;
}

export const PriceTag: React.FC<PriceTagProps> = ({
  amountMinor,
  oldAmountMinor,
  unit,
  className = '',
}) => {
  const formattedPrice = formatKshFromMinor(amountMinor);
  const hasOldPrice =
    typeof oldAmountMinor === 'number' &&
    Number.isFinite(oldAmountMinor) &&
    oldAmountMinor > 0 &&
    (typeof amountMinor !== 'number' || !Number.isFinite(amountMinor) || oldAmountMinor > amountMinor);

  const formattedOldPrice = hasOldPrice ? formatKshFromMinor(oldAmountMinor) : null;
  const unitSuffix = typeof unit === 'string' && unit.trim().length > 0 ? unit.trim() : null;

  return (
    <span
      className={`inline-flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 tabular-nums ${className}`.trim()}
      style={{ fontVariantNumeric: 'tabular-nums' }}
    >
      <span className="font-semibold text-[var(--text-1)]">
        {formattedPrice}
        {unitSuffix ? (
          <span className="font-normal text-[var(--text-3)]"> {unitSuffix}</span>
        ) : null}
      </span>
      {formattedOldPrice ? (
        <span className="text-xs line-through text-[var(--text-3)]">
          {formattedOldPrice}
        </span>
      ) : null}
    </span>
  );
};
