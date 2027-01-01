import type { Env } from '../../index.ts';
import type { ModuleRouter } from '../registry.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission } from '../_shared/guards.ts';
import type { MallFacet, ShelfFilter } from '../../../src/shared/taxonomy/mallFacets.ts';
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
  standard_name: string;
  department_id: string;
  department: string;
  store_aisle?: string | null;
  store_aisle_code?: string | null;
}

/** Category of each classified product belonging to the given businesses. */
export async function shelfCategories(env: Env, businessIds: string[], skuIds?: string[]) {
  const res = await env.DB.prepare(
    `SELECT s.business_id, s.sku_id, b.global_category_id AS category_id,
            COALESCE(b.display_name_override, t.display_name) AS name,
            t.display_name AS standard_name,
            b.department_id, d.display_name AS department,
            a.name AS store_aisle, a.code AS store_aisle_code
       FROM business_sku_categories s
       JOIN business_categories b ON b.business_id = s.business_id AND b.business_category_id = s.business_category_id
       LEFT JOIN business_category_aisles ca
         ON ca.business_id = b.business_id AND ca.business_category_id = b.business_category_id
       LEFT JOIN business_store_aisles a
         ON a.business_id = ca.business_id AND a.aisle_id = ca.aisle_id AND a.active = 1
       JOIN category_translations t
         ON t.taxonomy_version_id = (${PUBLISHED}) AND t.category_id = b.global_category_id AND t.locale = 'en'
       JOIN category_translations d
         ON d.taxonomy_version_id = t.taxonomy_version_id AND d.category_id = b.department_id AND d.locale = 'en'
      WHERE s.is_primary = 1 AND s.business_id IN (SELECT value FROM json_each(?))${
        skuIds ? ' AND s.sku_id IN (SELECT value FROM json_each(?))' : ''
      }`
  )
    .bind(JSON.stringify(businessIds), ...(skuIds ? [JSON.stringify(skuIds)] : []))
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
    // Shoppers see the standard names only, never a business's own wording.
    return c
      ? {
          ...l,
          shelf_category: c.standard_name,
          shelf_category_id: c.category_id,
          department: c.department,
          department_id: c.department_id,
          ...(c.store_aisle ? { store_aisle: c.store_aisle, store_aisle_code: c.store_aisle_code || undefined } : {}),
        }
      : l;
  });
}

/** Every department, category and brand that has a public listing, however old the listing is. */
export async function mallFacets(env: Env): Promise<MallFacet[]> {
  try {
    const res = await env.DB.prepare(
      `SELECT DISTINCT b.department_id, d.display_name AS department, b.global_category_id AS category_id,
              t.display_name AS category, TRIM(COALESCE(l.brand, '')) AS brand
         FROM business_sku_categories s
         JOIN business_categories b ON b.business_id = s.business_id AND b.business_category_id = s.business_category_id
         JOIN vendor_listings l ON l.id = s.business_id || ':' || s.sku_id AND l.vendor_uid = s.business_id
         JOIN category_translations t
           ON t.taxonomy_version_id = (${PUBLISHED}) AND t.category_id = b.global_category_id AND t.locale = 'en'
         JOIN category_translations d
           ON d.taxonomy_version_id = t.taxonomy_version_id AND d.category_id = b.department_id AND d.locale = 'en'
        WHERE s.is_primary = 1
        LIMIT 2000`
    ).all<MallFacet>();
    return res.results || [];
  } catch (err) {
    console.error('[taxonomy] Mall filters unavailable', err instanceof Error ? err.message : err);
    return [];
  }
}

/**
 * Newest public listings, narrowed by shelf before the limit so older products are still found.
 * Newest means last published or edited: a rowid is assigned when a listing is saved, not when it sells,
 * and reading in rowid order needs no index and stops at the limit.
 * It reads the category links directly, so moving a product needs no copy or rebuild.
 */
export async function shelfListingRows<T>(env: Env, filter: ShelfFilter, limit: number): Promise<T[]> {
  const where: string[] = [];
  const binds: string[] = [];
  if (filter.department || filter.category) {
    const terms = ['s.is_primary = 1'];
    if (filter.department) {
      terms.push('b.department_id = ?');
      binds.push(filter.department);
    }
    if (filter.category) {
      terms.push('b.global_category_id = ?');
      binds.push(filter.category);
    }
    where.push(
      `id IN (SELECT s.business_id || ':' || s.sku_id
                FROM business_categories b
                JOIN business_sku_categories s
                  ON s.business_id = b.business_id AND s.business_category_id = b.business_category_id
               WHERE ${terms.join(' AND ')})`
    );
  }
  if (filter.brand) {
    where.push("LOWER(TRIM(COALESCE(brand, ''))) = LOWER(?)");
    binds.push(filter.brand.trim());
  }
  const res = await env.DB.prepare(
    `SELECT * FROM vendor_listings ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY rowid DESC LIMIT ?`
  )
    .bind(...binds, limit)
    .all<T>();
  return res.results || [];
}

export function registerProductCategoryRoutes(router: ModuleRouter): void {
  // Any signed-in person of the business can read: cashiers need it at the till.
  router.get('/api/v2/business/taxonomy/assignments', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const rows = await shelfCategories(env, [ctx.business_id]);
    return jsonResponse({ assignments: rows.map(({ business_id: _owner, standard_name: _standard, ...row }) => row) });
  });

  // Sets or clears (category_id: null) the category of one or many products.
  router.put('/api/v2/business/taxonomy/assignments', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    const body = (await request.json().catch(() => ({}))) as {
      sku_ids?: unknown;
      category_id?: unknown;
      assignments?: unknown;
    };
    if (Array.isArray(body.assignments)) {
      const raw = body.assignments as unknown[];
      const assignments = raw.map((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
        const row = item as Record<string, unknown>;
        const sku_id = String(row.sku_id ?? '').trim();
        const category_id = String(row.category_id ?? '').trim();
        return sku_id && sku_id.length <= 80 && category_id && category_id.length <= 160
          ? { sku_id, category_id }
          : null;
      });
      if (!raw.length || raw.length > MAX_PRODUCTS || assignments.some((item) => !item)) {
        throw new GuardError(400, 'INVALID_PRODUCTS', `Choose between 1 and ${MAX_PRODUCTS} valid product-category pairs.`);
      }
      const valid = assignments as Array<{ sku_id: string; category_id: string }>;
      if (new Set(valid.map((item) => item.sku_id)).size !== valid.length) {
        throw new GuardError(400, 'DUPLICATE_PRODUCTS', 'Each product can appear only once in a category update.');
      }
      const vertical = await businessVertical(env, ctx.business_id);
      const categoryIds = [...new Set(valid.map((item) => item.category_id))];
      const categoryJson = JSON.stringify(categoryIds);
      const found = await env.DB.prepare(
        `SELECT r.category_id
           FROM taxonomy_category_revisions r
          WHERE r.taxonomy_version_id = (${PUBLISHED}) AND r.vertical_id = ? AND r.is_selectable = 1
            AND r.category_id IN (SELECT value FROM json_each(?))`
      ).bind(vertical, categoryJson).all<{ category_id: string }>();
      if ((found.results || []).length !== categoryIds.length) {
        throw new GuardError(400, 'UNKNOWN_CATEGORY', 'One or more suggested categories are not available for your business type.');
      }
      const now = new Date().toISOString();
      await env.DB.batch!([
        env.DB.prepare(
          `INSERT OR IGNORE INTO business_categories
             (business_id, business_category_id, global_category_id, department_id, created_at)
           SELECT ?1, 'std:' || r.category_id, r.category_id, COALESCE(g.category_id, p.category_id, r.category_id), ?3
             FROM taxonomy_category_revisions r
             LEFT JOIN taxonomy_category_revisions p
               ON p.taxonomy_version_id = r.taxonomy_version_id AND p.category_id = r.parent_category_id
             LEFT JOIN taxonomy_category_revisions g
               ON g.taxonomy_version_id = r.taxonomy_version_id AND g.category_id = p.parent_category_id
            WHERE r.taxonomy_version_id = (${PUBLISHED}) AND r.vertical_id = ?2 AND r.is_selectable = 1
              AND r.category_id IN (SELECT value FROM json_each(?4))`
        ).bind(ctx.business_id, vertical, now, categoryJson),
        env.DB.prepare(
          `DELETE FROM business_sku_categories
            WHERE business_id = ? AND sku_id IN (SELECT json_extract(value, '$.sku_id') FROM json_each(?)) AND is_primary = 1`
        ).bind(ctx.business_id, JSON.stringify(valid)),
        env.DB.prepare(
          `INSERT OR REPLACE INTO business_sku_categories
             (business_id, sku_id, business_category_id, is_primary, source, created_at)
           SELECT ?1, json_extract(value, '$.sku_id'), 'std:' || json_extract(value, '$.category_id'), 1, 'manual', ?2
             FROM json_each(?3)`
        ).bind(ctx.business_id, now, JSON.stringify(valid)),
      ]);
      await env.DB.prepare(
        `INSERT INTO kv_store (k, v) VALUES ('vendor:rev', '2')
         ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(v AS INTEGER) + 1 AS TEXT)`
      ).run();
      return jsonResponse({ updated: valid.length });
    }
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
  // Physical aisle locations are business-owned and never change the product's category.
  router.get('/api/v2/business/taxonomy/aisles', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const [aisles, links] = await Promise.all([
      env.DB.prepare(
        `SELECT aisle_id, name, code, description, sort_order
           FROM business_store_aisles
          WHERE business_id = ? AND active = 1
          ORDER BY sort_order, name`
      ).bind(ctx.business_id).all<{ aisle_id: string; name: string; code: string | null; description: string | null; sort_order: number }>(),
      env.DB.prepare(
        `SELECT a.aisle_id, b.global_category_id AS category_id,
                COALESCE(b.display_name_override, t.display_name) AS name
           FROM business_category_aisles a
           JOIN business_categories b
             ON b.business_id = a.business_id AND b.business_category_id = a.business_category_id
           JOIN category_translations t
             ON t.taxonomy_version_id = (${PUBLISHED}) AND t.category_id = b.global_category_id AND t.locale = 'en'
          WHERE a.business_id = ?
          ORDER BY t.display_name`
      ).bind(ctx.business_id).all<{ aisle_id: string; category_id: string; name: string }>(),
    ]);
    const byAisle = new Map<string, Array<{ category_id: string; name: string }>>();
    for (const link of links.results || []) {
      byAisle.set(link.aisle_id, [...(byAisle.get(link.aisle_id) || []), { category_id: link.category_id, name: link.name }]);
    }
    return jsonResponse({
      aisles: (aisles.results || []).map((aisle) => ({ ...aisle, categories: byAisle.get(aisle.aisle_id) || [] })),
    });
  });

  // Create or edit an aisle and replace its category mapping in one atomic batch.
  router.put('/api/v2/business/taxonomy/aisles', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    const body = (await request.json().catch(() => ({}))) as {
      aisle_id?: unknown; name?: unknown; code?: unknown; description?: unknown; category_ids?: unknown;
    };
    const name = String(body.name ?? '').trim();
    const code = String(body.code ?? '').trim();
    const description = String(body.description ?? '').trim();
    const aisleId = String(body.aisle_id ?? crypto.randomUUID()).trim();
    const categoryIds = Array.isArray(body.category_ids)
      ? [...new Set(body.category_ids.map((v) => String(v ?? '').trim()).filter((v) => v && v.length <= 160))]
      : [];
    if (!name || name.length > 80 || aisleId.length > 80 || code.length > 24 || description.length > 160 || categoryIds.length > 100) {
      throw new GuardError(400, 'INVALID_AISLE', 'Enter an aisle name (up to 80 characters) and choose no more than 100 categories.');
    }
    const duplicateAisle = await env.DB.prepare(
      `SELECT aisle_id FROM business_store_aisles
        WHERE business_id = ? AND LOWER(name) = LOWER(?) AND aisle_id <> ? AND active = 1 LIMIT 1`
    ).bind(ctx.business_id, name, aisleId).first<{ aisle_id: string }>();
    if (duplicateAisle) {
      throw new GuardError(409, 'AISLE_NAME_EXISTS', 'An aisle with this name already exists in your shop.');
    }
    const vertical = await businessVertical(env, ctx.business_id);
    const found = categoryIds.length
      ? await env.DB.prepare(
          `SELECT r.category_id, COALESCE(g.category_id, p.category_id, r.category_id) AS department_id
             FROM taxonomy_category_revisions r
             LEFT JOIN taxonomy_category_revisions p
               ON p.taxonomy_version_id = r.taxonomy_version_id AND p.category_id = r.parent_category_id
             LEFT JOIN taxonomy_category_revisions g
               ON g.taxonomy_version_id = r.taxonomy_version_id AND g.category_id = p.parent_category_id
            WHERE r.taxonomy_version_id = (${PUBLISHED}) AND r.vertical_id = ? AND r.is_selectable = 1
              AND r.category_id IN (SELECT value FROM json_each(?))`
        ).bind(vertical, JSON.stringify(categoryIds)).all<{ category_id: string; department_id: string }>()
      : { results: [] as Array<{ category_id: string; department_id: string }> };
    if ((found.results || []).length !== categoryIds.length) {
      throw new GuardError(400, 'UNKNOWN_CATEGORY', 'One or more categories are unavailable for this business type.');
    }
    const now = new Date().toISOString();
    const categoryJson = JSON.stringify(categoryIds);
    const statements = [
      env.DB.prepare(
        `INSERT INTO business_store_aisles
           (business_id, aisle_id, name, code, description, sort_order, active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, 1, ?, ?)
         ON CONFLICT(business_id, aisle_id) DO UPDATE SET
           name = excluded.name, code = excluded.code, description = excluded.description,
           active = 1, updated_at = excluded.updated_at`
      ).bind(ctx.business_id, aisleId, name, code || null, description || null, now, now),
      env.DB.prepare('DELETE FROM business_category_aisles WHERE business_id = ? AND aisle_id = ?').bind(ctx.business_id, aisleId),
      env.DB.prepare(
        `INSERT OR IGNORE INTO business_categories
           (business_id, business_category_id, global_category_id, department_id, created_at)
         SELECT ?, 'std:' || r.category_id, r.category_id, COALESCE(g.category_id, p.category_id, r.category_id), ?
           FROM taxonomy_category_revisions r
           LEFT JOIN taxonomy_category_revisions p
             ON p.taxonomy_version_id = r.taxonomy_version_id AND p.category_id = r.parent_category_id
           LEFT JOIN taxonomy_category_revisions g
             ON g.taxonomy_version_id = r.taxonomy_version_id AND g.category_id = p.parent_category_id
          WHERE r.taxonomy_version_id = (${PUBLISHED}) AND r.vertical_id = ? AND r.is_selectable = 1
            AND r.category_id IN (SELECT value FROM json_each(?))`
      ).bind(ctx.business_id, now, vertical, categoryJson),
      env.DB.prepare(
        `INSERT OR REPLACE INTO business_category_aisles
           (business_id, business_category_id, aisle_id, created_at)
         SELECT ?, 'std:' || r.category_id, ?, ?
           FROM taxonomy_category_revisions r
          WHERE r.taxonomy_version_id = (${PUBLISHED}) AND r.vertical_id = ? AND r.is_selectable = 1
            AND r.category_id IN (SELECT value FROM json_each(?))`
      ).bind(ctx.business_id, aisleId, now, vertical, categoryJson),
    ];
    await env.DB.batch!(statements);
    return jsonResponse({ aisle_id: aisleId, saved: true, categories: categoryIds.length });
  });

}
