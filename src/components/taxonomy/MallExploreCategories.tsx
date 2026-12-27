import React, { useMemo } from 'react';
import type { MallFacet } from '../../shared/taxonomy/mallFacets.ts';

interface Props {
  facets: MallFacet[];
  onSelect: (departmentId: string, categoryId?: string) => void;
}

/** Category navigation for Mall Explore. Every destination is backed by live public listings. */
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
    <section aria-labelledby="mall-explore-categories" className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--maze-text-muted)]">Browse the Mall</p>
          <h2 id="mall-explore-categories" className="text-lg font-bold tracking-tight text-[var(--maze-text)]">Shop by category</h2>
        </div>
        <span className="shrink-0 text-xs text-[var(--maze-text-muted)]">Live vendor listings</span>
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
        {departments.map((department) => (
          <article key={department.id} className="min-w-0 rounded-2xl border border-[var(--maze-border)] bg-[var(--maze-surface)] p-3 sm:p-4">
            <button
              type="button"
              onClick={() => onSelect(department.id)}
              className="flex min-h-12 w-full items-center justify-between gap-2 text-left"
            >
              <span className="text-sm font-bold leading-snug text-[var(--maze-text)]">{department.name}</span>
              <span aria-hidden="true" className="text-lg text-[var(--maze-text-muted)]">→</span>
            </button>
            {department.categories.size > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[...department.categories].sort((a, b) => a[1].localeCompare(b[1])).slice(0, 6).map(([id, name]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelect(department.id, id)}
                    className="min-h-9 rounded-full border border-[var(--maze-border)] px-2.5 text-[11px] font-medium text-[var(--maze-text)] hover:bg-[var(--maze-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--maze-text)]"
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
