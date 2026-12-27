import React, { useMemo } from 'react';
import { ChevronRight } from 'lucide-react';
import type { MallFacet } from '../../shared/taxonomy/mallFacets.ts';

interface Props {
  facets: MallFacet[];
  onSelect: (departmentId: string, categoryId?: string) => void;
}

/** Compact, scannable category navigation backed by live public listings. */
export function MallExploreCategories({ facets, onSelect }: Props) {
  const departments = useMemo(() => {
    const grouped = new Map<string, { id: string; name: string; categories: Map<string, string> }>();
    for (const facet of facets) {
      if (!facet.department_id || !facet.department) continue;
      let group = grouped.get(facet.department_id);
      if (!group) {
        group = { id: facet.department_id, name: facet.department, categories: new Map() };
        grouped.set(facet.department_id, group);
      }
      if (facet.category_id && facet.category && facet.category_id !== facet.department_id) {
        group.categories.set(facet.category_id, facet.category);
      }
    }
    return [...grouped.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [facets]);

  if (!departments.length) return null;

  return (
    <section aria-labelledby="mall-explore-categories" className="space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-[var(--maze-text-muted)]">Browse the Mall</p>
          <h2 id="mall-explore-categories" className="text-base font-semibold tracking-tight text-[var(--maze-text)]">Shop by category</h2>
        </div>
        <span className="shrink-0 text-[11px] text-[var(--maze-text-muted)]">Live vendor listings</span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {departments.map((department) => (
          <section key={department.id} className="maze-mall-category-group">
            <button type="button" onClick={() => onSelect(department.id)} className="maze-mall-category-heading">
              <span className="min-w-0 truncate">{department.name}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                <span className="text-[11px] font-normal text-[var(--maze-text-muted)]">{department.categories.size}</span>
                <ChevronRight aria-hidden className="h-3.5 w-3.5" />
              </span>
            </button>
            {department.categories.size > 0 && (
              <div className="maze-mall-category-options">
                {[...department.categories].sort((a, b) => a[1].localeCompare(b[1])).slice(0, 8).map(([id, name]) => (
                  <button key={id} type="button" onClick={() => onSelect(department.id, id)} className="maze-mall-category-option">
                    {name}
                  </button>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}
