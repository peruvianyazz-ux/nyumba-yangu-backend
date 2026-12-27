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

const words = (text: string) =>
  (text.toLowerCase().match(/\p{L}+/gu) || []).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));

/**
 * The category a product name points to, or null when the name fits none or fits
 * two equally well. Only ever a suggestion: a person confirms it.
 */
export function categorySuggester(list: TaxonomyCategory[]): (productName: string) => TaxonomyCategory | null {
  const byId = new Map(list.map((c) => [c.id, c]));
  const named = list.map((c) => ({
    category: c,
    phrases: [c.name, ...c.aliases].map(words).filter((p) => p.length),
  }));
  const phrasesById = new Map(named.map((n) => [n.category.id, n.phrases]));
  return (productName) => {
    const have = new Set(words(productName));
    const hit = (phrases: string[][]) => Math.max(0, ...phrases.filter((p) => p.every((w) => have.has(w))).map((p) => p.length));
    let best: TaxonomyCategory | null = null;
    let bestScore = 0;
    let tied = false;
    for (const { category, phrases } of named) {
      const own = hit(phrases);
      if (!own) continue;
      // "Maize flour" is Flour > Maize: the parents named in the product count too.
      let score = own * 2;
      for (let p = category.parent_id ? byId.get(category.parent_id) : undefined; p; p = p.parent_id ? byId.get(p.parent_id) : undefined) {
        score += hit(phrasesById.get(p.id) || []) * 2;
      }
      if (score > bestScore) [best, bestScore, tied] = [category, score, false];
      else if (score === bestScore) tied = true;
    }
    return tied ? null : best;
  };
}

/** "Flour: Maize" rather than a bare "Maize". */
export function suggestionLabel(category: TaxonomyCategory, list: TaxonomyCategory[]): string {
  const parent = list.find((c) => c.id === category.parent_id);
  return parent?.parent_id ? `${parent.name}: ${category.name}` : category.name;
}

export interface SortGroup {
  /** The suggested category, or null for names that point nowhere. */
  category: TaxonomyCategory | null;
  ids: string[];
}

/** Products grouped by the category their names suggest, biggest first; no suggestion comes last. */
export function sortGroups(products: Array<{ id: string; name: string }>, list: TaxonomyCategory[]): SortGroup[] {
  const suggest = categorySuggester(list);
  const groups = new Map<string, SortGroup>();
  for (const p of products) {
    const category = suggest(p.name);
    const key = category?.id || '';
    const group = groups.get(key) || { category, ids: [] };
    group.ids.push(p.id);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(!a.category) - Number(!b.category) || b.ids.length - a.ids.length);
}
