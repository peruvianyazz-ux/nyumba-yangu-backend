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
  (text.toLowerCase().match(/\\p{L}+/gu) || []).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));

export interface ProductCategorySignals {
  name: string;
  brand?: string;
  description?: string;
  /** Structured product details such as type, material, flavour or intended use. */
  attributes?: Record<string, string | number | boolean | null | undefined>;
}

/**
 * Ranks category candidates using product name first, then brand, description and
 * structured attributes. It never assigns a category; ties and weak matches stay
 * unclassified for a person to review. Barcodes require a verified catalogue match.
 */
export function categorySuggester(
  list: TaxonomyCategory[]
): (product: string | ProductCategorySignals) => TaxonomyCategory | null {
  const byId = new Map(list.map((c) => [c.id, c]));
  const named = list.map((c) => ({
    category: c,
    phrases: [c.name, ...c.aliases].map(words).filter((p) => p.length),
  }));
  const phrasesById = new Map(named.map((n) => [n.category.id, n.phrases]));
  return (input) => {
    const product = typeof input === 'string' ? { name: input } : input;
    const fields = [
      { text: product.name, weight: 5 },
      { text: product.brand || '', weight: 1 },
      { text: product.description || '', weight: 2 },
      ...Object.values(product.attributes || {}).map((value) => ({ text: String(value ?? ''), weight: 2 })),
    ].map((field) => ({ ...field, tokens: new Set(words(field.text)) }));
    const hit = (phrases: string[][], tokens: Set<string>) =>
      Math.max(0, ...phrases.filter((p) => p.every((w) => tokens.has(w))).map((p) => p.length));
    let best: TaxonomyCategory | null = null;
    let bestScore = 0;
    let tied = false;
    for (const { category, phrases } of named) {
      const own = fields.reduce((sum, field) => sum + hit(phrases, field.tokens) * field.weight, 0);
      if (!own) continue;
      // Parent terms add context: "maize flour" resolves to Flour > Maize.
      let score = own;
      for (let p = category.parent_id ? byId.get(category.parent_id) : undefined; p; p = p.parent_id ? byId.get(p.parent_id) : undefined) {
        score += fields.reduce((sum, field) => sum + hit(phrasesById.get(p.id) || [], field.tokens) * Math.max(1, field.weight - 1), 0);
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
