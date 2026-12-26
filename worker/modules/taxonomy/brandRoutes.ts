import type { Env } from '../../index.ts';
import type { ModuleRouter } from '../registry.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission, requirePlatformAdmin } from '../_shared/guards.ts';
import { normalizeAlias } from '../../../src/shared/taxonomy/globalTaxonomy.ts';

const MAX_PRODUCTS = 500;
const MAX_BRANDS = 500;

function brandName(raw: unknown): { name: string; normalized: string } {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  const normalized = normalizeAlias(name);
  if (!normalized || name.length > 60) throw new GuardError(400, 'INVALID_BRAND', 'Enter a brand name of up to 60 characters.');
  return { name, normalized };
}

const productIds = (raw: unknown): string[] => {
  const ids = Array.isArray(raw)
    ? [...new Set(raw.map((v) => String(v ?? '').trim()).filter((v) => v && v.length <= 80))]
    : [];
  if (!ids.length || ids.length > MAX_PRODUCTS) {
    throw new GuardError(400, 'INVALID_PRODUCTS', `Choose between 1 and ${MAX_PRODUCTS} products.`);
  }
  return ids;
};

const readBody = async (request: Request) => ((await request.json().catch(() => ({}))) || {}) as Record<string, unknown>;

/** A verified brand with this name or alias, if the platform already has one. */
function findGlobal(env: Env, normalized: string) {
  return env.DB.prepare(
    `SELECT brand_id FROM global_brands WHERE normalized_name = ?1 AND status = 'ACTIVE'
     UNION SELECT brand_id FROM global_brand_aliases WHERE normalized_alias = ?1 LIMIT 1`
  )
    .bind(normalized)
    .first<{ brand_id: string }>();
}

function event(env: Env, requestId: string, businessId: string, brandId: string, action: string, actor: string, at: string, detail: string) {
  return env.DB.prepare(
    `INSERT INTO brand_verification_events (event_id, request_id, business_id, business_brand_id, action, actor_uid, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(`bve_${crypto.randomUUID()}`, requestId, businessId, brandId, action, actor, detail, at);
}

export function registerBrandRoutes(router: ModuleRouter): void {
  router.get('/api/v2/business/brands', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const [brands, assignments] = await Promise.all([
      env.DB.prepare(
        `SELECT business_brand_id AS id, display_name AS name, status FROM business_brands
          WHERE business_id = ? AND status <> 'ARCHIVED' ORDER BY normalized_name LIMIT ${MAX_BRANDS}`
      )
        .bind(ctx.business_id)
        .all<{ id: string; name: string; status: string }>(),
      env.DB.prepare('SELECT sku_id, business_brand_id AS brand_id FROM business_sku_brands WHERE business_id = ?')
        .bind(ctx.business_id)
        .all<{ sku_id: string; brand_id: string }>(),
    ]);
    return jsonResponse({ brands: brands.results || [], assignments: assignments.results || [] });
  });

  // Adds a brand, usable at once. A name the platform already knows is verified straight away.
  router.post('/api/v2/business/brands', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    const { name, normalized } = brandName((await readBody(request)).name);
    const existing = () =>
      env.DB.prepare(
        'SELECT business_brand_id AS id, display_name AS name, status FROM business_brands WHERE business_id = ? AND normalized_name = ?'
      )
        .bind(ctx.business_id, normalized)
        .first<{ id: string; name: string; status: string }>();
    const found = await existing();
    if (found) return jsonResponse({ brand: found });
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM business_brands WHERE business_id = ?')
      .bind(ctx.business_id)
      .first<{ n: number }>();
    if (Number(count?.n || 0) >= MAX_BRANDS) throw new GuardError(400, 'TOO_MANY_BRANDS', `A business can list ${MAX_BRANDS} brands.`);
    const global = await findGlobal(env, normalized);
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO business_brands
         (business_id, business_brand_id, display_name, normalized_name, global_brand_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(ctx.business_id, `brd_${crypto.randomUUID()}`, name, normalized, global?.brand_id ?? null, global ? 'VERIFIED' : 'TEMPORARY', now, now)
      .run();
    return jsonResponse({ brand: await existing() }, 201);
  });

  // Sets or clears (brand_id: null) the brand of one or many products.
  router.put('/api/v2/business/brands/assignments', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    const body = await readBody(request);
    const ids = productIds(body.sku_ids);
    if (body.brand_id === null) {
      await env.DB.prepare('DELETE FROM business_sku_brands WHERE business_id = ? AND sku_id IN (SELECT value FROM json_each(?))')
        .bind(ctx.business_id, JSON.stringify(ids))
        .run();
    } else {
      const brandId = String(body.brand_id ?? '');
      const brand = await env.DB.prepare(
        "SELECT 1 AS x FROM business_brands WHERE business_id = ? AND business_brand_id = ? AND status <> 'ARCHIVED'"
      )
        .bind(ctx.business_id, brandId)
        .first();
      if (!brand) throw new GuardError(404, 'UNKNOWN_BRAND', 'That brand is not in your list.');
      await env.DB.prepare(
        `INSERT OR REPLACE INTO business_sku_brands (business_id, sku_id, business_brand_id, created_at)
         SELECT ?1, value, ?2, ?3 FROM json_each(?4)`
      )
        .bind(ctx.business_id, brandId, new Date().toISOString(), JSON.stringify(ids))
        .run();
    }
    return jsonResponse({ updated: ids.length });
  });

  router.post('/api/v2/business/brands/:id/verify', async ({ request, env, params }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    const brand = await env.DB.prepare(
      'SELECT display_name, status FROM business_brands WHERE business_id = ? AND business_brand_id = ?'
    )
      .bind(ctx.business_id, params.id)
      .first<{ display_name: string; status: string }>();
    if (!brand) throw new GuardError(404, 'UNKNOWN_BRAND', 'That brand is not in your list.');
    if (brand.status !== 'TEMPORARY' && brand.status !== 'REJECTED') {
      throw new GuardError(409, 'ALREADY_SENT', 'This brand is already verified or waiting for review.');
    }
    const now = new Date().toISOString();
    const requestId = `bvr_${crypto.randomUUID()}`;
    await env.DB.batch!([
      env.DB.prepare(
        `INSERT INTO brand_verification_requests (request_id, business_id, business_brand_id, proposed_name, created_at)
         VALUES (?, ?, ?, ?, ?)`
      ).bind(requestId, ctx.business_id, params.id, brand.display_name, now),
      env.DB.prepare("UPDATE business_brands SET status = 'PENDING', updated_at = ? WHERE business_id = ? AND business_brand_id = ?")
        .bind(now, ctx.business_id, params.id),
      event(env, requestId, ctx.business_id, params.id, 'REQUESTED', ctx.uid, now, brand.display_name),
    ]);
    return jsonResponse({ status: 'PENDING' });
  });

  router.get('/api/v2/admin/brands/requests', async ({ request, env }) => {
    await requirePlatformAdmin(request, env);
    const rows = await env.DB.prepare(
      `SELECT request_id, proposed_name, created_at FROM brand_verification_requests
        WHERE status = 'PENDING' ORDER BY created_at LIMIT 100`
    ).all<{ request_id: string; proposed_name: string; created_at: string }>();
    return jsonResponse({ requests: rows.results || [] });
  });

  // Approve (optionally under the brand's official spelling) or reject. The seller keeps their own spelling.
  router.post('/api/v2/admin/brands/requests/:id', async ({ request, env, params }) => {
    const admin = await requirePlatformAdmin(request, env);
    const body = await readBody(request);
    const action = body.action === 'approve' ? 'APPROVED' : body.action === 'reject' ? 'REJECTED' : null;
    if (!action) throw new GuardError(400, 'INVALID_ACTION', "Use 'approve' or 'reject'.");
    const req = await env.DB.prepare(
      "SELECT business_id, business_brand_id, proposed_name FROM brand_verification_requests WHERE request_id = ? AND status = 'PENDING'"
    )
      .bind(params.id)
      .first<{ business_id: string; business_brand_id: string; proposed_name: string }>();
    if (!req) throw new GuardError(404, 'NOT_PENDING', 'That request has already been decided.');
    const now = new Date().toISOString();
    const stmts = [];
    let globalId: string | null = null;
    if (action === 'APPROVED') {
      const official = brandName(body.name || req.proposed_name);
      const known = await findGlobal(env, official.normalized);
      globalId = known?.brand_id ?? `gbr_${crypto.randomUUID()}`;
      if (!known) {
        stmts.push(
          env.DB.prepare('INSERT INTO global_brands (brand_id, canonical_name, normalized_name, created_at, created_by) VALUES (?, ?, ?, ?, ?)')
            .bind(globalId, official.name, official.normalized, now, admin.uid)
        );
      }
      const spelling = normalizeAlias(req.proposed_name);
      if (spelling !== official.normalized) {
        stmts.push(
          env.DB.prepare('INSERT OR IGNORE INTO global_brand_aliases (brand_id, alias_text, normalized_alias) VALUES (?, ?, ?)')
            .bind(globalId, req.proposed_name, spelling)
        );
      }
    }
    stmts.push(
      env.DB.prepare("UPDATE brand_verification_requests SET status = ?, decided_at = ?, decided_by = ? WHERE request_id = ? AND business_id = ? AND status = 'PENDING'")
        .bind(action, now, admin.uid, params.id, req.business_id),
      env.DB.prepare('UPDATE business_brands SET status = ?, global_brand_id = ?, updated_at = ? WHERE business_id = ? AND business_brand_id = ?')
        .bind(action === 'APPROVED' ? 'VERIFIED' : 'REJECTED', globalId, now, req.business_id, req.business_brand_id),
      event(env, params.id, req.business_id, req.business_brand_id, action, admin.uid, now, String(body.name || req.proposed_name).slice(0, 60))
    );
    await env.DB.batch!(stmts);
    return jsonResponse({ status: action });
  });
}
