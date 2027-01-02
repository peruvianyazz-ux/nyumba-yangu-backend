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

/** Matches standard names and local names such as "ndengu", ignoring accents and punctuation. */
export function searchCategories(list: TaxonomyCategory[], query: string, limit = 200): TaxonomyCategory[] {
  const q = normalizeCategoryText(query);
  if (!q) return [];
  return list
    .filter((c) => [c.name, ...c.aliases].some((value) => normalizeCategoryText(value).includes(q)))
    .slice(0, limit);
}

export const NO_CATEGORY = '~none';

/** True when a product's department passes the chosen filter ('' means all). */
export function matchesDepartment(department: string | undefined, filter: string): boolean {
  if (!filter) return true;
  return filter === NO_CATEGORY ? !department : department === filter;
}

export function normalizeCategoryText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

const tokens = (value: string): string[] => normalizeCategoryText(value).split(' ').filter(Boolean);
const phrasePresent = (haystack: string[], phrase: string[]): boolean => {
  if (!phrase.length || phrase.length > haystack.length) return false;
  for (let i = 0; i <= haystack.length - phrase.length; i += 1) {
    if (phrase.every((word, offset) => haystack[i + offset] === word)) return true;
  }
  return false;
};

export interface ProductCategorySignals {
  name: string;
  brand?: string;
  description?: string;
  specs?: string;
  barcode?: string;
  /** Structured product details such as type, material, flavour or intended use. */
  attributes?: Record<string, string | number | boolean | null | undefined>;
}

export interface CategoryCandidate {
  category: TaxonomyCategory;
  score: number;
  confidence: 'high' | 'medium' | 'low';
  margin: number;
  matchedTerms: string[];
  matchedFields: string[];
}

interface PreparedCategory {
  category: TaxonomyCategory;
  phrases: Array<{ value: string; tokens: string[]; source: 'name' | 'alias' }>;
}

/**
 * Explainable, deterministic classification suggestions.
 *
 * Product name and seller-entered specifications carry most weight. Brand is weak
 * evidence because the same brand may sell unrelated products. Parent categories
 * provide context but are not allowed to overpower a more specific child match.
 * A barcode is deliberately not treated as proof without a verified catalogue.
 */
export function createCategoryRanker(
  list: TaxonomyCategory[]
): (input: string | ProductCategorySignals, limit?: number) => CategoryCandidate[] {
  const byId = new Map(list.map((category) => [category.id, category]));
  const prepared: PreparedCategory[] = list.map((category) => ({
    category,
    phrases: [category.name, ...category.aliases]
      .map((value, index) => ({
        value,
        tokens: tokens(value),
        source: index === 0 ? 'name' as const : 'alias' as const,
      }))
      .filter((phrase) => phrase.tokens.length > 0),
  }));

  return (input, limit = 3) => {
    const product = typeof input === 'string' ? { name: input } : input;
    const fields = [
      { key: 'name', value: product.name || '', weight: 10 },
      { key: 'description', value: product.description || '', weight: 2.5 },
      { key: 'specs', value: product.specs || '', weight: 3 },
      { key: 'attributes', value: Object.entries(product.attributes || {}).map(([key, value]) => `${key} ${String(value ?? '')}`).join(' '), weight: 3.5 },
      { key: 'brand', value: product.brand || '', weight: 0.75 },
    ].map((field) => ({ ...field, tokens: tokens(field.value) }));

    const scored = prepared.map(({ category, phrases }) => {
      let score = 0;
      const matchedTerms = new Set<string>();
      const matchedFields = new Set<string>();
      for (const field of fields) {
        let bestPhrase = 0;
        let bestTerm = '';
        for (const phrase of phrases) {
          if (!phrasePresent(field.tokens, phrase.tokens)) continue;
          const specificity = Math.min(phrase.tokens.length, 4) * 1.25;
          const canonicalBonus = phrase.source === 'name' ? 1.5 : 0;
          const value = field.weight + specificity + canonicalBonus;
          if (value > bestPhrase) {
            bestPhrase = value;
            bestTerm = phrase.value;
          }
        }
        if (bestPhrase > 0) {
          score += bestPhrase;
          matchedTerms.add(bestTerm);
          matchedFields.add(field.key);
        }
      }

      for (let parent = category.parent_id ? byId.get(category.parent_id) : undefined; parent; parent = parent.parent_id ? byId.get(parent.parent_id) : undefined) {
        const parentPhrases = [parent.name, ...parent.aliases].map(tokens);
        const parentHit = fields.some((field) => parentPhrases.some((phrase) => phrasePresent(field.tokens, phrase)));
        if (parentHit) score += 1.25;
      }
      return { category, score, matchedTerms: [...matchedTerms], matchedFields: [...matchedFields] };
    }).filter((candidate) => candidate.score > 0);

    for (const candidate of scored) {
      const hasMatchedDescendant = scored.some((other) => {
        if (other.category.id === candidate.category.id) return false;
        for (let parent = other.category.parent_id ? byId.get(other.category.parent_id) : undefined; parent; parent = parent.parent_id ? byId.get(parent.parent_id) : undefined) {
          if (parent.id === candidate.category.id) return true;
        }
        return false;
      });
      if (hasMatchedDescendant) candidate.score = Math.max(0, candidate.score - 8);
    }
    scored.sort((a, b) => b.score - a.score || a.category.sort - b.category.sort || a.category.id.localeCompare(b.category.id));
    if (!scored.length) return [];
    const best = scored[0];
    const second = scored[1];
    const margin = second ? best.score - second.score : best.score;
    const hasDirectNameEvidence = best.matchedFields.includes('name');
    const confidence: CategoryCandidate['confidence'] =
      hasDirectNameEvidence && best.score >= 14 ? 'high' :
      hasDirectNameEvidence && best.score >= 10 ? 'medium' :
      best.score >= 10 && margin >= 3 ? 'medium' : 'low';

    return scored.slice(0, Math.max(1, limit)).map((candidate, index) => ({
      ...candidate,
      margin: index === 0 ? margin : Math.max(0, best.score - candidate.score),
      confidence: index === 0 ? confidence : 'low',
    }));
  };
}

/** One-off ranking helper; use createCategoryRanker when classifying many products. */
export function rankCategoryCandidates(
  list: TaxonomyCategory[],
  input: string | ProductCategorySignals,
  limit = 3
): CategoryCandidate[] {
  return createCategoryRanker(list)(input, limit);
}

/**
 * Backwards-compatible convenience API. It returns only a sufficiently supported
 * suggestion; callers must still ask the seller to confirm before saving it.
 */
export function categorySuggester(
  list: TaxonomyCategory[]
): (product: string | ProductCategorySignals) => TaxonomyCategory | null {
  const rank = createCategoryRanker(list);
  return (input) => {
    const best = rank(input, 1)[0];
    return best && best.confidence !== 'low' ? best.category : null;
  };
}

/** "Flour: Maize" rather than a bare "Maize". */
export function suggestionLabel(category: TaxonomyCategory, list: TaxonomyCategory[]): string {
  const parent = list.find((c) => c.id === category.parent_id);
  return parent?.parent_id ? `${parent.name}: ${category.name}` : category.name;
}


export interface SortGroup {
  category: TaxonomyCategory | null;
  ids: string[];
}

/** Products grouped by the category their names suggest, biggest first; no suggestion comes last. */
export function sortGroups(products: Array<{ id: string; name: string }>, list: TaxonomyCategory[]): SortGroup[] {
  const suggest = categorySuggester(list);
  const groups = new Map<string, SortGroup>();
  for (const product of products) {
    const category = suggest(product.name);
    const key = category?.id || '';
    const group = groups.get(key) || { category, ids: [] };
    group.ids.push(product.id);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => Number(!a.category) - Number(!b.category) || b.ids.length - a.ids.length);
}
