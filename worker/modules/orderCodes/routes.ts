import { appendAuditEventD1 } from '../governance/enforce.ts';
import { archiveUsedCodes, unpackRetiredCodes, ARCHIVE_BATCH_SIZE } from './archive.ts';
import type { WorkerModule } from '../registry.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
} from '../_shared/guards.ts';

// Unambiguous characters only (no 0/O, 1/I/L), so a code can be read out or written down in store.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const MAX_CREATE_ATTEMPTS = 5;

function newCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(bytes);
  // 32 symbols and a 256-byte source: 256 is a multiple of 32, so the mapping has no modulo bias.
  let out = '';
  for (const b of bytes) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? '').trim().slice(0, max);
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  const parsed = await request.json().catch(() => null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new GuardError(400, 'INVALID_BODY', 'Request body must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

export const orderCodesModule: WorkerModule = {
  name: 'order_codes',
  register(router) {
    router.post('/api/v2/business/order-codes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readBody(request);
      const customerId = cleanText(body.customer_id, 96);
      if (!customerId) throw new GuardError(400, 'MISSING_FIELDS', 'customer_id is required.');
      const orderId = cleanText(body.order_id, 96) || null;
      const branchId = resolveTenantBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);

      if (orderId) {
        const order = await env.DB.prepare(
          'SELECT customer_id FROM sales_orders WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(ctx.business_id, orderId)
          .first<{ customer_id: string }>();
        if (!order) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Order not found for this business.');
        if (order.customer_id !== customerId) {
          throw new GuardError(400, 'ORDER_CUSTOMER_MISMATCH', 'That order belongs to a different customer.');
        }
      }

      const stamp = new Date().toISOString();
      for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt += 1) {
        const id = `oc_${crypto.randomUUID()}`;
        const code = newCode();
        try {
          await env.DB.prepare(
            `INSERT INTO customer_order_codes (id, business_id, branch_id, customer_id, order_id, code, status, created_by, created_at)
             VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
          )
            .bind(id, ctx.business_id, branchId, customerId, orderId, code, ctx.uid, stamp)
            .run();
        } catch (err) {
          // A collision on (business_id, code) is retried with a new code; anything else is a real failure.
          if (/UNIQUE/i.test(String(err)) && attempt < MAX_CREATE_ATTEMPTS - 1) continue;
          throw err;
        }
        await appendAuditEventD1(env.DB, {
          businessId: ctx.business_id,
          branchId,
          eventType: 'CUSTOMER_ORDER_CODE_CREATED',
          entityType: 'customer_order_code',
          entityId: id,
          actorUid: ctx.uid,
          actorRole: ctx.role,
          payload: { customer_id: customerId, order_id: orderId },
          createdAt: stamp,
        });
        return jsonResponse({ id, code, customer_id: customerId, order_id: orderId, status: 'ACTIVE', created_at: stamp }, 201);
      }
      throw new GuardError(503, 'CODE_GENERATION_FAILED', 'Could not generate a unique order code. Try again.');
    });

    router.get('/api/v2/business/order-codes', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const customerId = cleanText(url.searchParams.get('customer_id'), 96);
      if (!customerId) throw new GuardError(400, 'MISSING_FIELDS', 'customer_id is required.');
      const rows = await env.DB.prepare(
        `SELECT id, code, customer_id, order_id, status, created_at, last_used_at
         FROM customer_order_codes
         WHERE business_id = ? AND customer_id = ?
         ORDER BY created_at DESC LIMIT 100`
      )
        .bind(ctx.business_id, customerId)
        .all();
      return jsonResponse({ codes: rows.results || [] });
    });

    // Redeeming retires the code: it can never be used again, and is later packed into a compressed batch.
    router.post('/api/v2/business/order-codes/redeem', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readBody(request);
      const code = cleanText(body.code, 32).toUpperCase();
      if (!code) throw new GuardError(400, 'MISSING_FIELDS', 'code is required.');
      const stamp = new Date().toISOString();
      const res = await env.DB.prepare(
        `UPDATE customer_order_codes SET status = 'USED', last_used_at = ?
         WHERE business_id = ? AND code = ? AND status = 'ACTIVE'`
      )
        .bind(stamp, ctx.business_id, code)
        .run();
      if (!res.meta?.changes) {
        const exists = await env.DB.prepare('SELECT status FROM customer_order_codes WHERE business_id = ? AND code = ? LIMIT 1')
          .bind(ctx.business_id, code)
          .first<{ status: string }>();
        if (!exists) throw new GuardError(404, 'CODE_NOT_FOUND', 'No order code matches that value for this business.');
        throw new GuardError(409, 'CODE_RETIRED', 'This order code has already been used or voided.');
      }
      await appendAuditEventD1(env.DB, {
        businessId: ctx.business_id,
        eventType: 'CUSTOMER_ORDER_CODE_REDEEMED',
        entityType: 'customer_order_code',
        entityId: code,
        actorUid: ctx.uid,
        actorRole: ctx.role,
        payload: {},
        createdAt: stamp,
      });
      const archived = await archiveUsedCodes(env.DB, ctx.business_id, stamp, ARCHIVE_BATCH_SIZE);
      return jsonResponse({ code, status: 'USED', used_at: stamp, archived_batch: archived });
    });

    router.get('/api/v2/business/order-codes/archive', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const period = cleanText(url.searchParams.get('period'), 7);
      if (!/^\d{4}-\d{2}$/.test(period)) throw new GuardError(400, 'INVALID_PERIOD', 'period must be YYYY-MM.');
      const rows = await env.DB.prepare(
        'SELECT payload_gz_b64 FROM customer_order_code_archives WHERE business_id = ? AND period = ? ORDER BY created_at LIMIT 50'
      )
        .bind(ctx.business_id, period)
        .all<{ payload_gz_b64: string }>();
      const codes = [];
      for (const r of rows.results || []) codes.push(...(await unpackRetiredCodes(r.payload_gz_b64)));
      return jsonResponse({ period, codes });
    });

    router.get('/api/v2/business/order-codes/lookup', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const code = cleanText(url.searchParams.get('code'), 32).toUpperCase();
      if (!code) throw new GuardError(400, 'MISSING_FIELDS', 'code is required.');
      const row = await env.DB.prepare(
        `SELECT id, code, customer_id, order_id, status, created_at, last_used_at
         FROM customer_order_codes
         WHERE business_id = ? AND code = ? LIMIT 1`
      )
        .bind(ctx.business_id, code)
        .first();
      if (!row) throw new GuardError(404, 'CODE_NOT_FOUND', 'No order code matches that value for this business.');
      return jsonResponse(row);
    });
  },
};

