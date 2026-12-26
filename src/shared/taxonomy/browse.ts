import type { TaxonomyCategory } from './types.ts';

export interface CategoryIndex {
  departments: TaxonomyCategory[];
  children: Map<string, TaxonomyCategory[]>;
  byId: Map<string, TaxonomyCategory>;
}

export function indexCategories(list: TaxonomyCategory[]): CategoryIndex {
  const children = new Map<string, TaxonomyCategory[]>();
  const byId = new Map(list.map((c) => [c.id, c]));
  const sorted = [...list].sort((a, b) => a.sort - b.sort);
  for (const c of sorted) {
    if (c.parent_id) children.set(c.parent_id, [...(children.get(c.parent_id) || []), c]);
  }
  return { departments: sorted.filter((c) => !c.parent_id), children, byId };
}

export function categoryPath(index: CategoryIndex, id: string): string {
  const names: string[] = [];
  for (let c = index.byId.get(id); c; c = c.parent_id ? index.byId.get(c.parent_id) : undefined) names.unshift(c.name);
  return names.join(' / ');
}

/** Matches names and local names such as "ndengu". */
export function searchCategories(list: TaxonomyCategory[], query: string, limit = 200): TaxonomyCategory[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return list
    .filter((c) => c.name.toLowerCase().includes(q) || c.aliases.some((a) => a.toLowerCase().includes(q)))
    .slice(0, limit);
}

export const NO_CATEGORY = '~none';

/** True when a product's department passes the chosen filter ('' means all). */
export function matchesDepartment(department: string | undefined, filter: string): boolean {
  if (!filter) return true;
  return filter === NO_CATEGORY ? !department : department === filter;
}
