import data from './globalTaxonomy.v3.json' with { type: 'json' };
import { BUSINESS_VERTICALS } from '../businessVerticals.ts';

/**
 * Maze's standard categories. This file is the source a platform admin publishes into the database.
 * A category ID is permanent: rename the label freely, never change or reuse the ID.
 */
export const GLOBAL_TAXONOMY_VERSION = 'v3';

/** [category_id, parent_id, vertical_id, name, sort_order, item_type_hint, regulatory_group] */
export type CategoryRow = [string, string | null, string, string, number, string | null, string | null];
/** [category_id, locale, alias] */
export type AliasRow = [string, string, string];

export const GLOBAL_TAXONOMY = data as unknown as { categories: CategoryRow[]; aliases: AliasRow[] };

export interface CategoryNode {
  id: string;
  parent_id: string | null;
  name: string;
  sort: number;
  item_type: string | null;
  regulatory_group: string | null;
  aliases: string[];
}

export function normalizeAlias(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Returns every problem found; an empty list means the tree can be published. */
export function validateTaxonomy(tree: typeof GLOBAL_TAXONOMY = GLOBAL_TAXONOMY): string[] {
  const problems: string[] = [];
  const verticals = new Set<string>(BUSINESS_VERTICALS.map((v) => v.id));
  const byId = new Map<string, CategoryRow>();
  for (const row of tree.categories) {
    if (byId.has(row[0])) problems.push(`duplicate id ${row[0]}`);
    byId.set(row[0], row);
  }
  for (const [id, parent, vertical, name] of tree.categories) {
    if (!verticals.has(vertical)) problems.push(`unknown business type on ${id}`);
    if (!name.trim()) problems.push(`empty name on ${id}`);
    const seen = new Set([id]);
    for (let up = parent; up; up = byId.get(up)![1]) {
      const row = byId.get(up);
      if (!row || row[2] !== vertical || seen.has(up)) {
        problems.push(`broken parent chain on ${id}`);
        break;
      }
      seen.add(up);
    }
  }
  const aliasOwners = new Map<string, string>();
  for (const [id, locale, alias] of tree.aliases) {
    const row = byId.get(id);
    if (!row) {
      problems.push(`alias for unknown id ${id}`);
      continue;
    }
    const normalized = normalizeAlias(alias);
    if (!normalized) {
      problems.push(`empty alias on ${id}`);
      continue;
    }
    const key = `${row[2]}|${locale.toLowerCase()}|${normalized}`;
    const owner = aliasOwners.get(key);
    if (owner && owner !== id) problems.push(`ambiguous alias "${alias}" in ${row[2]} (${locale})`);
    else aliasOwners.set(key, id);
  }
  for (const v of verticals) {
    if (!tree.categories.some((r) => r[2] === v)) problems.push(`no categories for ${v}`);
  }
  return problems;
}

export async function taxonomyChecksum(tree: typeof GLOBAL_TAXONOMY = GLOBAL_TAXONOMY): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(tree)));
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
