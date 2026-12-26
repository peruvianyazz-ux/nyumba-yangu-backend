import type { Env } from '../../index.ts';
import type { ModuleRouter } from '../registry.ts';
import { GuardError, jsonResponse, requireBusiness, requirePermission } from '../_shared/guards.ts';
import {
  cleanFieldValue,
  FIELD_TYPES,
  fieldsForCategory,
  type FieldType,
  type ProductField,
} from '../../../src/shared/taxonomy/productFields.ts';

const MAX_OWN_FIELDS = 200;
const MAX_VALUES = 5000;

const readBody = async (request: Request) => ((await request.json().catch(() => ({}))) || {}) as Record<string, unknown>;

async function ownFields(env: Env, businessId: string): Promise<ProductField[]> {
  const rows = await env.DB.prepare(
    `SELECT attribute_id, category_id, label, data_type, unit_code, options_json, is_required
       FROM business_attribute_definitions WHERE business_id = ? AND status = 'ACTIVE' ORDER BY created_at LIMIT ${MAX_OWN_FIELDS}`
  )
    .bind(businessId)
    .all<{
      attribute_id: string;
      category_id: string;
      label: string;
      data_type: FieldType;
      unit_code: string | null;
      options_json: string | null;
      is_required: number;
    }>();
  return (rows.results || []).map((r) => ({
    id: r.attribute_id,
    category_id: r.category_id,
    label: r.label,
    type: r.data_type,
    ...(r.unit_code ? { unit: r.unit_code } : {}),
    ...(r.options_json ? { options: JSON.parse(r.options_json) as string[] } : {}),
    required: r.is_required === 1,
  }));
}

export function registerProductFieldRoutes(router: ModuleRouter): void {
  router.get('/api/v2/business/fields', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    const [fields, values] = await Promise.all([
      ownFields(env, ctx.business_id),
      env.DB.prepare(
        `SELECT sku_id, attribute_id AS field_id, value_text AS value FROM attribute_values WHERE business_id = ? LIMIT ${MAX_VALUES}`
      )
        .bind(ctx.business_id)
        .all<{ sku_id: string; field_id: string; value: string }>(),
    ]);
    return jsonResponse({ fields, values: values.results || [] });
  });

  router.post('/api/v2/business/fields', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    const body = await readBody(request);
    const label = String(body.label ?? '').replace(/\s+/g, ' ').trim();
    const categoryId = String(body.category_id ?? '').trim();
    const type = String(body.type ?? '') as FieldType;
    if (!label || label.length > 40) throw new GuardError(400, 'INVALID_FIELD', 'Name the field in 40 characters or fewer.');
    if (!Object.hasOwn(FIELD_TYPES, type)) throw new GuardError(400, 'INVALID_FIELD', 'Choose what kind of field it is.');
    const options = Array.isArray(body.options)
      ? [...new Set(body.options.map((o) => String(o ?? '').trim()).filter((o) => o && o.length <= 40))]
      : [];
    const listed = type === 'choice' || type === 'choices';
    if (listed && (options.length < 2 || options.length > 30)) {
      throw new GuardError(400, 'INVALID_FIELD', 'Give between 2 and 30 choices.');
    }
    // The category must be one this business already files products under.
    const used = await env.DB.prepare('SELECT 1 AS x FROM business_categories WHERE business_id = ? AND global_category_id = ?')
      .bind(ctx.business_id, categoryId)
      .first();
    if (!used) throw new GuardError(400, 'UNKNOWN_CATEGORY', 'File a product under that category first.');
    const existing = await ownFields(env, ctx.business_id);
    if (existing.length >= MAX_OWN_FIELDS) throw new GuardError(400, 'TOO_MANY_FIELDS', `A business can add ${MAX_OWN_FIELDS} fields.`);
    if (fieldsForCategory(categoryId, existing).some((f) => f.label.toLowerCase() === label.toLowerCase())) {
      throw new GuardError(409, 'FIELD_EXISTS', 'That category already has a field with this name.');
    }
    const id = `own.${crypto.randomUUID()}`;
    await env.DB.prepare(
      `INSERT INTO business_attribute_definitions
         (business_id, attribute_id, category_id, label, data_type, unit_code, options_json, is_required, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        ctx.business_id,
        id,
        categoryId,
        label,
        type,
        type === 'number' ? String(body.unit ?? '').trim().slice(0, 12) || null : null,
        listed ? JSON.stringify(options) : null,
        body.required === true ? 1 : 0,
        new Date().toISOString()
      )
      .run();
    return jsonResponse({ id }, 201);
  });

  // Hides a field. Values already entered are kept.
  router.delete('/api/v2/business/fields/:id', async ({ request, env, params }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    await env.DB.prepare("UPDATE business_attribute_definitions SET status = 'ARCHIVED' WHERE business_id = ? AND attribute_id = ?")
      .bind(ctx.business_id, params.id)
      .run();
    return jsonResponse({ removed: true });
  });

  router.put('/api/v2/business/fields/values', async ({ request, env }) => {
    const ctx = await requireBusiness(request, env);
    requirePermission(ctx, 'inventory.adjust');
    const body = await readBody(request);
    const skuId = String(body.sku_id ?? '').trim();
    const given = (body.values && typeof body.values === 'object' ? body.values : {}) as Record<string, unknown>;
    if (!skuId || skuId.length > 80) throw new GuardError(400, 'INVALID_PRODUCTS', 'Choose a product.');
    const category = await env.DB.prepare(
      `SELECT b.global_category_id AS id FROM business_sku_categories s
         JOIN business_categories b ON b.business_id = s.business_id AND b.business_category_id = s.business_category_id
        WHERE s.business_id = ? AND s.sku_id = ? AND s.is_primary = 1`
    )
      .bind(ctx.business_id, skuId)
      .first<{ id: string }>();
    if (!category) throw new GuardError(400, 'NO_CATEGORY', 'Set this product’s category first.');
    const fields = new Map(fieldsForCategory(category.id, await ownFields(env, ctx.business_id)).map((f) => [f.id, f]));
    const save: Array<[string, string]> = [];
    const clear: string[] = [];
    for (const [fieldId, raw] of Object.entries(given)) {
      const field = fields.get(fieldId);
      if (!field) throw new GuardError(400, 'UNKNOWN_FIELD', 'That field does not belong to this category.');
      let value: string | null;
      try {
        value = cleanFieldValue(field, raw);
      } catch (err) {
        throw new GuardError(400, 'INVALID_VALUE', (err as Error).message);
      }
      if (value !== null) save.push([fieldId, value]);
      else if (field.required) throw new GuardError(400, 'REQUIRED_FIELD', `${field.label} is needed.`);
      else clear.push(fieldId);
    }
    if (save.length) {
      await env.DB.prepare(
        `INSERT OR REPLACE INTO attribute_values (business_id, sku_id, attribute_id, value_text, updated_at)
         SELECT ?1, ?2, json_extract(value, '$[0]'), json_extract(value, '$[1]'), ?3 FROM json_each(?4)`
      )
        .bind(ctx.business_id, skuId, new Date().toISOString(), JSON.stringify(save))
        .run();
    }
    if (clear.length) {
      await env.DB.prepare(
        'DELETE FROM attribute_values WHERE business_id = ? AND sku_id = ? AND attribute_id IN (SELECT value FROM json_each(?))'
      )
        .bind(ctx.business_id, skuId, JSON.stringify(clear))
        .run();
    }
    return jsonResponse({ saved: save.length });
  });
}
