import { buildPublicProfile, normalizeProfileSlug, validateProfilePage } from '../../../src/shared/orgRegistry/profilePage.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission } from '../_shared/guards.ts';
import { readJsonBody } from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

export const businessProfilePageModule: WorkerModule = {
  name: 'business_profile_page',
  register(router) {
    // Public: returns only what the owner marked public, for published pages of ACTIVE businesses.
    router.get('/api/v2/business/:slug/public', async ({ env, params }) => {
      const slug = normalizeProfileSlug(params.slug);
      if (!slug) throw new GuardError(404, 'NOT_FOUND', 'Page not found.');
      const row = await env.DB.prepare(
        `SELECT p.slug, p.headline, p.tagline, p.about, p.theme_json, p.sections_json, p.public_fields_json, p.company_name, p.logo, p.colors_json, p.details_json
         FROM business_profile_pages p
         JOIN businesses b ON b.id = p.business_id
         WHERE p.slug = ? AND p.business_id = b.id AND p.published = 1 AND UPPER(COALESCE(b.status, 'ACTIVE')) = 'ACTIVE'
         LIMIT 1`
      )
        .bind(slug)
        .first<Parameters<typeof buildPublicProfile>[0]>();
      if (!row) throw new GuardError(404, 'NOT_FOUND', 'Page not found.');
      return jsonResponse({ ok: true, page: buildPublicProfile(row) });
    });

    router.get('/api/v2/business/profile-page', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'staff.manage');
      const row = await env.DB.prepare(
        `SELECT slug, headline, tagline, about, theme_json, sections_json, public_fields_json, published, updated_at, company_name, logo, colors_json, details_json
         FROM business_profile_pages WHERE business_id = ? LIMIT 1`
      ).bind(ctx.business_id).first<Record<string, unknown>>();
      return jsonResponse({ ok: true, page: row ?? null });
    });

    router.put('/api/v2/business/profile-page', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'staff.manage');
      if (ctx.role !== 'owner' && ctx.role !== 'admin') {
        throw new GuardError(403, 'OWNER_ONLY', 'Only the owner can change the company dashboard.');
      }
      const checked = validateProfilePage(await readJsonBody(request));
      if (!checked.ok) throw new GuardError(400, checked.code, checked.message);
      const v = checked.value;
      if (v.slug) {
        const taken = await env.DB.prepare('SELECT business_id FROM business_profile_pages WHERE slug = ? AND business_id IS NOT NULL LIMIT 1')
          .bind(v.slug).first<{ business_id: string }>();
        if (taken && taken.business_id !== ctx.business_id) {
          throw new GuardError(409, 'SLUG_TAKEN', 'This address is already used.');
        }
      }
      if (v.published && !v.slug) throw new GuardError(400, 'SLUG_REQUIRED', 'Choose an address before publishing.');
      const now = new Date().toISOString();
      try {
        await env.DB.prepare(
          `INSERT INTO business_profile_pages
             (business_id, slug, headline, tagline, about, theme_json, sections_json, public_fields_json, published, created_at, updated_at,
              company_name, logo, colors_json, details_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(business_id) DO UPDATE SET
             slug = excluded.slug, headline = excluded.headline, tagline = excluded.tagline, about = excluded.about,
             theme_json = excluded.theme_json, sections_json = excluded.sections_json,
             public_fields_json = excluded.public_fields_json, published = excluded.published, updated_at = excluded.updated_at,
             company_name = excluded.company_name, logo = excluded.logo, colors_json = excluded.colors_json, details_json = excluded.details_json`
        )
          .bind(ctx.business_id, v.slug, v.headline, v.tagline, v.about, JSON.stringify(v.theme),
            JSON.stringify(v.sections), JSON.stringify(v.publicFields), v.published ? 1 : 0, now, now,
            v.companyName, v.logo, JSON.stringify(v.colors), JSON.stringify(v.details))
          .run();
      } catch (err) {
        if (/unique/i.test(err instanceof Error ? err.message : '')) {
          throw new GuardError(409, 'SLUG_TAKEN', 'This address is already used.');
        }
        throw err;
      }
      return jsonResponse({ ok: true });
    });
  },
};
