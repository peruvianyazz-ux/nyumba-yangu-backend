import type { Env } from '../../index.ts';
import type { WorkerModule } from '../registry.ts';
import { jsonResponse, requireBusiness, requirePlatformAdmin } from '../_shared/guards.ts';
import { normalizeBusinessVerticalId } from '../../../src/shared/businessVerticals.ts';
import {
  GLOBAL_TAXONOMY,
  GLOBAL_TAXONOMY_VERSION,
  normalizeAlias,
  taxonomyChecksum,
  validateTaxonomy,
  type CategoryNode,
} from '../../../src/shared/taxonomy/globalTaxonomy.ts';

async function versionState(env: Env) {
  const row = await env.DB.prepare('SELECT status, checksum, published_at FROM taxonomy_versions WHERE version_id = ? LIMIT 1')
    .bind(GLOBAL_TAXONOMY_VERSION)
    .first<{ status: string; checksum: string; published_at: string | null }>();
  const checksum = await taxonomyChecksum();
  return {
    version: GLOBAL_TAXONOMY_VERSION,
    published: row?.status === 'PUBLISHED',
    published_at: row?.published_at ?? null,
    matches_app: row ? row.checksum === checksum : null,
    category_count: GLOBAL_TAXONOMY.categories.length,
    checksum,
  };
}

/** One atomic batch. Each list travels as a single JSON parameter, well under D1's parameter limit. */
async function publish(env: Env, adminUid: string, checksum: string): Promise<void> {
  const now = new Date().toISOString();
  const v = GLOBAL_TAXONOMY_VERSION;
  const categories = JSON.stringify(GLOBAL_TAXONOMY.categories);
  const aliases = JSON.stringify(GLOBAL_TAXONOMY.aliases.map(([id, locale, text]) => [id, locale, text, normalizeAlias(text)]));
  const col = (i: number) => `json_extract(value, '$[${i}]')`;
  await env.DB.batch!([
    env.DB.prepare(
      `INSERT INTO taxonomy_versions (version_id, version_label, status, checksum, created_at, created_by) VALUES (?, ?, 'DRAFT', ?, ?, ?)`
    ).bind(v, 'Standard categories 1', checksum, now, adminUid),
    env.DB.prepare(
      `INSERT OR IGNORE INTO global_categories (category_id, stable_code, created_at)
       SELECT ${col(0)}, ${col(0)}, ?2 FROM json_each(?1)`
    ).bind(categories, now),
    env.DB.prepare(
      `INSERT INTO taxonomy_category_revisions (taxonomy_version_id, category_id, parent_category_id, vertical_id, sort_order, item_type_hint, regulatory_group)
       SELECT ?2, ${col(0)}, ${col(1)}, ${col(2)}, ${col(4)}, ${col(5)}, ${col(6)} FROM json_each(?1)`
    ).bind(categories, v),
    env.DB.prepare(
      `INSERT INTO category_translations (taxonomy_version_id, category_id, locale, display_name)
       SELECT ?2, ${col(0)}, 'en', ${col(3)} FROM json_each(?1)`
    ).bind(categories, v),
    env.DB.prepare(
      `INSERT INTO category_aliases (taxonomy_version_id, category_id, locale, alias_text, normalized_alias)
       SELECT ?2, ${col(0)}, ${col(1)}, ${col(2)}, ${col(3)} FROM json_each(?1)`
    ).bind(aliases, v),
    env.DB.prepare(`UPDATE taxonomy_versions SET status = 'PUBLISHED', published_at = ? WHERE version_id = ?`).bind(now, v),
  ]);
}

export const taxonomyModule: WorkerModule = {
  name: 'taxonomy',
  register(router) {
    // Read only: the published categories for this business's type.
    router.get('/api/v2/business/taxonomy/categories', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const owner = await env.DB.prepare('SELECT vendor_profile FROM users WHERE uid = ? LIMIT 1')
        .bind(ctx.business_id)
        .first<{ vendor_profile: string | null }>();
      let businessType: unknown;
      try {
        businessType = JSON.parse(owner?.vendor_profile || '{}').business_type;
      } catch {
        businessType = undefined;
      }
      const vertical = normalizeBusinessVerticalId(businessType);
      const latest = await env.DB.prepare(
        `SELECT version_id FROM taxonomy_versions WHERE status = 'PUBLISHED' ORDER BY published_at DESC LIMIT 1`
      ).first<{ version_id: string }>();
      if (!latest) return jsonResponse({ published: false, vertical_id: vertical, categories: [] });
      const [rows, aliasRows] = await Promise.all([
        env.DB.prepare(
          `SELECT r.category_id AS id, r.parent_category_id AS parent_id, t.display_name AS name,
                  r.sort_order AS sort, r.item_type_hint AS item_type, r.regulatory_group
             FROM taxonomy_category_revisions r
             JOIN category_translations t
               ON t.taxonomy_version_id = r.taxonomy_version_id AND t.category_id = r.category_id AND t.locale = 'en'
            WHERE r.taxonomy_version_id = ? AND r.vertical_id = ?
            ORDER BY r.sort_order`
        ).bind(latest.version_id, vertical).all<Omit<CategoryNode, 'aliases'>>(),
        env.DB.prepare('SELECT category_id, alias_text FROM category_aliases WHERE taxonomy_version_id = ?')
          .bind(latest.version_id)
          .all<{ category_id: string; alias_text: string }>(),
      ]);
      const aliases = new Map<string, string[]>();
      for (const a of aliasRows.results || []) aliases.set(a.category_id, [...(aliases.get(a.category_id) || []), a.alias_text]);
      return jsonResponse({
        published: true,
        version: latest.version_id,
        vertical_id: vertical,
        categories: (rows.results || []).map((r) => ({ ...r, aliases: aliases.get(r.id) || [] })),
      });
    });

    router.get('/api/v2/admin/taxonomy', async ({ request, env }) => {
      await requirePlatformAdmin(request, env);
      return jsonResponse(await versionState(env));
    });

    router.post('/api/v2/admin/taxonomy/publish', async ({ request, env }) => {
      const admin = await requirePlatformAdmin(request, env);
      const problems = validateTaxonomy();
      if (problems.length) return jsonResponse({ error: 'The category list has errors.', problems: problems.slice(0, 20) }, 422);
      const before = await versionState(env);
      if (before.published) {
        if (before.matches_app) return jsonResponse(before);
        return jsonResponse({ error: 'This version is already published and cannot be changed. Publish a new version.' }, 409);
      }
      await publish(env, admin.uid, before.checksum);
      return jsonResponse(await versionState(env));
    });
  },
};
