import type { Env } from '../../index.ts';
import type { ModuleRouter } from '../registry.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission } from '../_shared/guards.ts';
import { normalizeBusinessVerticalId } from '../../../src/shared/businessVerticals.ts';

const MAX_PRODUCTS = 500;

const PUBLISHED = `SELECT version_id FROM taxonomy_versions WHERE status = 'PUBLISHED' ORDER BY published_at DESC LIMIT 1`;

export async function businessVertical(env: Env, businessId: string): Promise<string> {
  const owner = await env.DB.prepare('SELECT vendor_profile FROM users WHERE uid = ? LIMIT 1')
    .bind(businessId)
    .first<{ vendor_profile: string | null }>();
  let businessType: unknown;
  try {
    businessType = JSON.parse(owner?.vendor_profile || '{}').business_type;
  } catch {
    businessType = undefined;
  }
  return normalizeBusinessVerticalId(businessType);
}

export interface ShelfCategory {
  category_id: string;
  name: string;
  department_id: string;
  department: string;
}

/** Category of each classified product belonging to the given businesses. */
export async function shelfCategories(env: Env, businessIds: string[]) {
  const res = await env.DB.prepare(
    `SELECT s.business_id, s.sku_id, b.global_category_id AS category_id,
            COALESCE(b.display_name_override, t.display_name) AS name,
            b.department_id, d.display_name AS department
       FROM business_sku_categories s
       JOIN business_categories b ON b.business_id = s.business_id AND b.business_category_id = s.business_category_id
       JOIN category_translations t
         ON t.taxonomy_version_id = (${PUBLISHED}) AND t.category_id = b.global_category_id AND t.locale = 'en'
       JOIN category_translations d
         ON d.taxonomy_version_id = t.taxonomy_version_id AND d.category_id = b.department_id AND d.locale = 'en'
      WHERE s.is_primary = 1 AND s.business_id IN (SELECT value FROM json_each(?))`
  )
    .bind(JSON.stringify(businessIds))
    .all<ShelfCategory & { business_id: string; sku_id: string }>();
  return res.results || [];
}

/** Adds the seller's standard category to public listings (listing id is "<business>:<product>"). */
export async function attachShelfCategories<T extends { id: string; vendor_uid: string }>(env: Env, listings: T[]) {
  if (!listings.length) return listings;
  let rows: Awaited<ReturnType<typeof shelfCategories>>;
  try {
    rows = await shelfCategories(env, [...new Set(listings.map((l) => l.vendor_uid))]);
  } catch (err) {
    console.error('[taxonomy] listing categories unavailable', err instanceof Error ? err.message : err);
    return listings;
  }
  const byListing = new Map(rows.map((r) => [`${r.business_id}:${r.sku_id}`, r]));
  return listings.map((l) => {
    const c = byListing.get(l.id);
    return c ? { ...l, shelf_category: c.name, department: c.department } : l;
  });
}

export function registerProductCategoryRoutes(router: ModuleRouter): void {
  // Any signed-in person of the business can read: cashiers need it at the till.
  router.get('/api/v2/business/taxonomy/assignments', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const rows = await shelfCategories(env, [ctx.business_id]);
    return jsonResponse({ assignments: rows.map(({ business_id: _owner, ...row }) => row) });
  });

  // Sets or clears (category_id: null) the category of one or many products.
  router.put('/api/v2/business/taxonomy/assignments', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    const body = (await request.json().catch(() => ({}))) as { sku_ids?: unknown; category_id?: unknown };
    const skuIds = Array.isArray(body.sku_ids)
      ? [...new Set(body.sku_ids.map((v) => String(v ?? '').trim()).filter((v) => v && v.length <= 80))]
      : [];
    if (!skuIds.length || skuIds.length > MAX_PRODUCTS) {
      throw new GuardError(400, 'INVALID_PRODUCTS', `Choose between 1 and ${MAX_PRODUCTS} products.`);
    }
    const categoryId = body.category_id === null ? null : String(body.category_id ?? '').trim();
    const ids = JSON.stringify(skuIds);
    const clear = env.DB.prepare(
      'DELETE FROM business_sku_categories WHERE business_id = ? AND sku_id IN (SELECT value FROM json_each(?)) AND is_primary = 1'
    ).bind(ctx.business_id, ids);

    if (categoryId === null) {
      await clear.run();
    } else {
      const vertical = await businessVertical(env, ctx.business_id);
      const found = await env.DB.prepare(
        `SELECT COALESCE(g.category_id, p.category_id, r.category_id) AS department_id
           FROM taxonomy_category_revisions r
           LEFT JOIN taxonomy_category_revisions p
             ON p.taxonomy_version_id = r.taxonomy_version_id AND p.category_id = r.parent_category_id
           LEFT JOIN taxonomy_category_revisions g
             ON g.taxonomy_version_id = r.taxonomy_version_id AND g.category_id = p.parent_category_id
          WHERE r.taxonomy_version_id = (${PUBLISHED}) AND r.category_id = ? AND r.vertical_id = ? AND r.is_selectable = 1`
      )
        .bind(categoryId, vertical)
        .first<{ department_id: string }>();
      if (!found) throw new GuardError(400, 'UNKNOWN_CATEGORY', 'That category is not available for your business type.');
      const localId = `std:${categoryId}`;
      const now = new Date().toISOString();
      await env.DB.batch!([
        env.DB.prepare(
          `INSERT OR IGNORE INTO business_categories
             (business_id, business_category_id, global_category_id, department_id, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).bind(ctx.business_id, localId, categoryId, found.department_id, now),
        clear,
        env.DB.prepare(
          `INSERT OR REPLACE INTO business_sku_categories (business_id, sku_id, business_category_id, is_primary, source, created_at)
           SELECT ?1, value, ?2, 1, 'manual', ?3 FROM json_each(?4)`
        ).bind(ctx.business_id, localId, now, ids),
      ]);
    }
    // Public price feeds are cached by revision; move it so shoppers see the change.
    await env.DB.prepare(
      `INSERT INTO kv_store (k, v) VALUES ('vendor:rev', '2')
       ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)`
    ).run();
    return jsonResponse({ updated: skuIds.length });
  });
}
