import React from 'react';

export interface PriceTagProps {
  amount: number;
  currency?: string;
  className?: string;
}

export function formatStorefrontPrice(amount: number, currency = 'KSh'): string {
  const safe = Number.isFinite(amount) ? Math.max(0, Math.round(amount)) : 0;
  return `${currency} ${safe.toLocaleString('en-KE')}`;
}

export const PriceTag: React.FC<PriceTagProps> = ({
  amount,
  currency = 'KSh',
  className = '',
}) => {
  return (
    <span className={`tabular-nums ${className}`.trim()}>
      {formatStorefrontPrice(amount, currency)}
    </span>
  );
};
