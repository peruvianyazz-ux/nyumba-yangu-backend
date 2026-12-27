import { useMemo } from 'react';
import { NO_SHELF_FILTER, shelfOptions, type FacetOption, type MallFacet, type ShelfFilter } from '../../shared/taxonomy/mallFacets.ts';

interface Props {
  facets: MallFacet[];
  value: ShelfFilter;
  onChange: (value: ShelfFilter) => void;
}

function Row({ label, all, options, value, onChange }: {
  label: string;
  all: string;
  options: FacetOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="mall-chips" role="group" aria-label={label}>
      <button type="button" aria-pressed={!value} onClick={() => onChange('')}>{all}</button>
      {options.map((o) => (
        <button key={o.id} type="button" aria-pressed={value === o.id} onClick={() => onChange(value === o.id ? '' : o.id)}>
          {o.name}
        </button>
      ))}
    </div>
  );
}

/** Department chips, then category and brand chips. Shows nothing until a listed product has a category. */
export function MallShelfFilters({ facets, value, onChange }: Props) {
  const { departments, categories, brands } = useMemo(() => shelfOptions(facets, value), [facets, value]);
  if (!departments.length && !value.department) return null;
  return (
    <div className="min-w-0">
      <Row label="Department" all="All" options={departments} value={value.department}
        onChange={(department) => onChange({ ...NO_SHELF_FILTER, department })} />
      {value.department && categories.length > 0 ? (
        <Row label="Category" all="All categories" options={categories} value={value.category}
          onChange={(category) => onChange({ ...value, category, brand: '' })} />
      ) : null}
      {value.department && brands.length > 0 ? (
        <Row label="Brand" all="All brands" options={brands.map((b) => ({ id: b.name, name: b.name }))} value={value.brand}
          onChange={(brand) => onChange({ ...value, brand })} />
      ) : null}
    </div>
  );
}
