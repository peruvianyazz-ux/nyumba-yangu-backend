import React from 'react';
import { NO_CATEGORY } from '../../shared/taxonomy/browse.ts';

interface Props {
  /** Department of every product in the list; undefined for a product with no category. */
  departments: Array<string | undefined>;
  value: string;
  onChange: (value: string) => void;
}

/** One row of department filters. Shows nothing until at least one product has a category. */
export const CategoryChips: React.FC<Props> = ({ departments, value, onChange }) => {
  const names = [...new Set(departments.filter((d): d is string => Boolean(d)))].sort();
  if (!names.length) return null;
  const options = ['', ...names, ...(departments.some((d) => !d) ? [NO_CATEGORY] : [])];
  if (value && !options.includes(value)) options.push(value);
  return (
    <div className="cat-chips" role="group" aria-label="Filter by category">
      {options.map((o) => (
        <button key={o || 'all'} type="button" aria-pressed={value === o} onClick={() => onChange(o)}>
          {o === '' ? 'All' : o === NO_CATEGORY ? 'No category' : o}
        </button>
      ))}
    </div>
  );
};
