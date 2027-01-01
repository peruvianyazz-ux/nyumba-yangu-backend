import { inflate } from 'pako';
import type {
  NormalizedSaleLineRow,
  NormalizedSaleRow,
  TaxRateRuleRow,
} from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  buildOfflineSaleWithEffectiveTaxAndPosting,
  type OfflineQueuedSaleInput,
} from '../../../src/shared/offlineSync/offlineSalePosting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import type { CoaAccount, JournalEntryRecord, SalePaymentMethod } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import { loadBusinessCoaWithRoles } from '../accounting/coa.ts';
import {
  createAccountingPeriodGuard,
  findExistingJournalIds,
  prepareBalancedJournalRecordStatements,
} from '../accounting/posting.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { appendAuditEventD1, ensureGovernanceTables } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';

const MAX_OFFLINE_SYNC_SALES = 25;
const MAX_D1_BATCH = 100;
const IDEMPOTENCY_TTL_SEC = 86_400;

type D1Statement = ReturnType<Env['DB']['prepare']>;

interface DeviceDbRow {
  business_id: string;
  device_id: string;
  branch_id: string;
  label: string;
  platform: string;
  last_seen: string;
  last_sync_at: string | null;
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
}

interface IdempotencyRow {
  idempotency_key: string;
  result_json: string;
  expires_at: number;
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new GuardError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  throw new GuardError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBranchId(ctx, requested);
}

function extractIdempotencyKey(request: Request, body: Record<string, unknown>): string | null {
  const headerKey = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (headerKey) return headerKey;
  const bodyKey =
    typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().slice(0, 128) : '';
  return bodyKey || null;
}

async function executeD1Batches(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_D1_BATCH) {
    const chunk = statements.slice(i, i + MAX_D1_BATCH);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string | null
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT idempotency_key, result_json, expires_at FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<IdempotencyRow>();
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function buildIdempotencyStatement(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: unknown,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  return db
    .prepare(
      `INSERT INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(
      businessId,
      idempotencyKey,
      tableName,
      rowKey,
      'applied',
      JSON.stringify(result),
      nowIso,
      expiresAt
    );
}

async function ensureBusinessCoa(
  db: Env['DB'],
  businessId: string
): Promise<{
  coaByCode: Map<string, CoaAccount>;
  coa: CoaAccount[];
  systemRoles: Record<string, string>;
  businessType: string | null;
}> {
  const { business_type, coa, system_roles } = await loadBusinessCoaWithRoles(db, businessId);
  return {
    coaByCode: new Map((coa as CoaAccount[]).map((c) => [c.account_code, c])),
    coa: coa as CoaAccount[],
    systemRoles: system_roles,
    businessType: business_type,
  };
}

function appendSaleStatements(
  db: Env['DB'],
  header: NormalizedSaleRow,
  lines: NormalizedSaleLineRow[],
  entry: JournalEntryRecord | null,
  coaByCode: Map<string, CoaAccount>,
  stmts: D1Statement[]
): void {
  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO vendor_sales (
          business_id, id, legal_entity_id, branch_id, receipt_no, sale_uuid, channel, sale_date,
          created_at, shift_id, rcpt_ty_cd, rfd_rsn_cd, refund_restocked,
          credit_note_of_receipt_id, payment_method, capture_mode, c2b_trans_id,
          payment_provider, payment_reference, bank_rail, bank_account_id, settlement_status,
          cash_amount_minor, mpesa_amount_minor, card_amount_minor, wallet_amount_minor, bank_amount_minor,
          discount_amount_minor, taxable_amount_minor, tax_amount_minor, total_minor, profit_minor,
          customer_name, customer_phone, customer_kra_pin, paid, credit_due_date,
          credit_paid_amount_minor, credit_settled_at, credit_payments_json,
          cashier_id, cashier_name, note, etims_json, rev, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        header.business_id,
        header.id,
        header.legal_entity_id ?? null,
        header.branch_id,
        header.receipt_no,
        header.sale_uuid,
        header.channel,
        header.sale_date,
        header.created_at,
        header.shift_id,
        header.rcpt_ty_cd,
        header.rfd_rsn_cd,
        header.refund_restocked,
        header.credit_note_of_receipt_id,
        header.payment_method,
        header.capture_mode,
        header.c2b_trans_id,
        header.payment_provider,
        header.payment_reference,
        header.bank_rail,
        header.bank_account_id,
        header.settlement_status,
        header.cash_amount_minor,
        header.mpesa_amount_minor,
        header.card_amount_minor,
        header.wallet_amount_minor,
        header.bank_amount_minor,
        header.discount_amount_minor,
        header.taxable_amount_minor,
        header.tax_amount_minor,
        header.total_minor,
        header.profit_minor,
        header.customer_name,
        header.customer_phone,
        header.customer_kra_pin,
        header.paid,
        header.credit_due_date,
        header.credit_paid_amount_minor,
        header.credit_settled_at,
        header.credit_payments_json,
        header.cashier_id,
        header.cashier_name,
        header.note,
        header.etims_json,
        header.rev,
        header.updated_at,
        header.deleted_at
      )
  );

  for (const ln of lines) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO vendor_sale_lines (
            business_id, id, sale_id, legal_entity_id, branch_id, sku_id, sku_name, image_url, qty,
            unit_price_minor, catalog_unit_price_minor, discount_amount_minor, cost_price_minor,
            tax_ty_cd, taxable_amount_minor, tax_amount_minor, total_minor, profit_minor,
            credit_note_of_sale_id, rev, updated_at, deleted_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          ln.business_id,
          ln.id,
          ln.sale_id,
          ln.legal_entity_id ?? null,
          ln.branch_id,
          ln.sku_id,
          ln.sku_name,
          ln.image_url,
          ln.qty,
          ln.unit_price_minor,
          ln.catalog_unit_price_minor,
          ln.discount_amount_minor,
          ln.cost_price_minor,
          ln.tax_ty_cd,
          ln.taxable_amount_minor,
          ln.tax_amount_minor,
          ln.total_minor,
          ln.profit_minor,
          ln.credit_note_of_sale_id,
          ln.rev,
          ln.updated_at,
          ln.deleted_at
        )
    );
  }

  if (!entry) return;

  const prepared = prepareBalancedJournalRecordStatements(db, entry, coaByCode);
  stmts.push(...prepared.statements);
}

export const devicesSyncModule: WorkerModule = {
  name: 'devices_sync',
  register(router) {
    router.get('/api/v2/devices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'devices.read', branchId || undefined);
      const branchClause = branchId ? ' AND branch_id = ?' : '';
      const bindings = branchId ? [businessId, branchId] : [businessId];

      const res = await env.DB.prepare(
        `SELECT business_id, device_id, branch_id, label, platform, last_seen, last_sync_at, created_at, updated_at, revoked_at
         FROM devices
         WHERE business_id = ?${branchClause}
         ORDER BY last_seen DESC
         LIMIT 50`
      )
        .bind(...bindings)
        .all<DeviceDbRow>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId || '__consolidated__',
        devices: res.results || [],
      });
    });

    router.post('/api/v2/devices/register', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'devices.register', branchId);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const deviceId =
        typeof body.device_id === 'string' ? body.device_id.trim().slice(0, 96) : '';
      const label =
        typeof body.label === 'string' ? body.label.trim().slice(0, 120) : 'POS Till';
      const platform =
        typeof body.platform === 'string' && body.platform.trim()
          ? body.platform.trim().toLowerCase().slice(0, 32)
          : 'web';

      if (!deviceId) {
        throw new GuardError(400, 'MISSING_DEVICE_ID', 'device_id is required.');
      }

      const existingDevice = await env.DB.prepare(
        'SELECT branch_id, revoked_at FROM devices WHERE business_id = ? AND device_id = ? LIMIT 1'
      )
        .bind(businessId, deviceId)
         .first<{ branch_id: string; revoked_at: string | null }>();
      if (existingDevice) {
        const existingBranchId = resolveTenantBranchId(ctx, existingDevice.branch_id);
        requirePermission(ctx, 'devices.register', existingBranchId);
        if (existingDevice.revoked_at) {
          throw new GuardError(410, 'DEVICE_REVOKED', 'This device has been revoked. Contact the business owner or IT administrator.');
        }
      }

      const scopedIdempotencyKey = idempotencyKey ? `${branchId}:${idempotencyKey}` : null;
      const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const nowIso = new Date().toISOString();
      const lastSyncAt =
        typeof body.last_sync_at === 'string' && body.last_sync_at.trim()
          ? body.last_sync_at.trim().slice(0, 40)
          : null;

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO devices (
            business_id, device_id, branch_id, label, platform, last_seen, last_sync_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, device_id) DO UPDATE SET
            branch_id = excluded.branch_id,
            label = excluded.label,
            platform = excluded.platform,
            last_seen = excluded.last_seen,
            last_sync_at = COALESCE(excluded.last_sync_at, devices.last_sync_at),
            updated_at = excluded.updated_at`
        ).bind(businessId, deviceId, branchId, label, platform, nowIso, lastSyncAt, nowIso, nowIso),
      ];

      const responsePayload = {
        ok: true,
        business_id: businessId,
        device: {
          business_id: businessId,
          device_id: deviceId,
          branch_id: branchId,
          label,
          platform,
          last_seen: nowIso,
          last_sync_at: lastSyncAt,
        },
      };

      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey!,
            'devices',
            deviceId,
            responsePayload,
            nowIso
          )
        );
      }

      await executeD1Batches(env.DB, stmts);
      if (!existingDevice) {
        await appendAuditEventD1(env.DB, {
          businessId, branchId, eventType: 'device.registered', entityType: 'device', entityId: deviceId,
          actorUid: ctx.staff_id || ctx.uid, actorRole: ctx.role,
          payload: { device_id: deviceId, platform },
        });
      }
      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/devices/heartbeat', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const deviceId =
        typeof body.device_id === 'string' ? body.device_id.trim().slice(0, 96) : '';
      if (!deviceId) {
        throw new GuardError(400, 'MISSING_DEVICE_ID', 'device_id is required.');
      }

      const existingDevice = await env.DB.prepare(
        'SELECT branch_id, revoked_at FROM devices WHERE business_id = ? AND device_id = ? LIMIT 1'
      )
        .bind(businessId, deviceId)
         .first<{ branch_id: string; revoked_at: string | null }>();
      if (!existingDevice) {
        throw new GuardError(404, 'DEVICE_NOT_FOUND', 'Device not found for this business.');
      }
      const branchId = resolveTenantBranchId(ctx, existingDevice.branch_id);
      requirePermission(ctx, 'devices.register', branchId);
      if (existingDevice.revoked_at) {
        throw new GuardError(410, 'DEVICE_REVOKED', 'This device has been revoked.');
      }

      const nowIso = new Date().toISOString();
      const lastSyncAt =
        typeof body.last_sync_at === 'string' && body.last_sync_at.trim()
          ? body.last_sync_at.trim().slice(0, 40)
          : null;

      await env.DB.prepare(
        `UPDATE devices
         SET last_seen = ?,
             last_sync_at = COALESCE(?, last_sync_at),
             updated_at = ?
         WHERE business_id = ? AND device_id = ? AND branch_id = ?`
      )
        .bind(nowIso, lastSyncAt, nowIso, businessId, deviceId, branchId)
        .run();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        device_id: deviceId,
        last_seen: nowIso,
      });
    });


    router.post('/api/v2/devices/revoke', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const deviceId = typeof body.device_id === 'string' ? body.device_id.trim().slice(0, 96) : '';
      if (!deviceId) throw new GuardError(400, 'MISSING_DEVICE_ID', 'device_id is required.');
      const existing = await env.DB.prepare(
        'SELECT branch_id, revoked_at FROM devices WHERE business_id = ? AND device_id = ? LIMIT 1'
      ).bind(businessId, deviceId).first<{ branch_id: string; revoked_at: string | null }>();
      if (!existing) throw new GuardError(404, 'DEVICE_NOT_FOUND', 'Device not found for this business.');
      const branchId = resolveTenantBranchId(ctx, existing.branch_id);
      requirePermission(ctx, 'devices.revoke', branchId);
      if (existing.revoked_at) return jsonResponse({ ok: true, device_id: deviceId, already_revoked: true, revoked_at: existing.revoked_at });
      const revokedAt = new Date().toISOString();
      await env.DB.prepare(
        'UPDATE devices SET revoked_at = ?, updated_at = ? WHERE business_id = ? AND device_id = ? AND branch_id = ? AND revoked_at IS NULL'
      ).bind(revokedAt, revokedAt, businessId, deviceId, branchId).run();
      await appendAuditEventD1(env.DB, {
        businessId, branchId, eventType: 'device.revoked', entityType: 'device', entityId: deviceId,
        actorUid: ctx.staff_id || ctx.uid, actorRole: ctx.role,
        payload: { device_id: deviceId, reason: String(body.reason || '').trim().slice(0, 160) || null },
      });
      return jsonResponse({ ok: true, device_id: deviceId, revoked_at: revokedAt });
    });

    router.get('/api/v2/it-admin/sync-health', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'sync.diagnostics', branchId || undefined);
      const branchClause = branchId ? ' AND branch_id = ?' : '';
      const bindings = branchId ? [businessId, branchId] : [businessId];
      const rows = await env.DB.prepare(
        `SELECT branch_id, status, COUNT(*) AS count, MAX(updated_at) AS latest_update
         FROM jobs WHERE business_id = ?${branchClause}
         GROUP BY branch_id, status ORDER BY branch_id, status LIMIT 100`
      ).bind(...bindings).all<{ branch_id: string; status: string; count: number; latest_update: string | null }>();
      return jsonResponse({ ok: true, business_id: businessId, branch_id: branchId || '__consolidated__', queues: rows.results || [] });
    });

    router.get('/api/v2/it-admin/security-events', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = branchScope === '__consolidated__' ? null : branchScope;
      requirePermission(ctx, 'security.monitor', branchId || undefined);
      await ensureGovernanceTables(env.DB, env);
      const branchClause = branchId ? ' AND branch_id = ?' : '';
      const rows = await env.DB.prepare(
        `SELECT event_type, entity_type, entity_id, actor_role, created_at
         FROM audit_events WHERE business_id = ? AND (event_type LIKE 'staff.%' OR event_type IN ('device.registered', 'device.revoked'))${branchClause}
         ORDER BY seq DESC LIMIT 50`
      ).bind(...(branchId ? [businessId, branchId] : [businessId])).all<{
        event_type: string; entity_type: string; entity_id: string; actor_role: string | null; created_at: string;
      }>();
      return jsonResponse({ ok: true, business_id: businessId, events: rows.results || [] });
    });

    router.get('/api/v2/it-admin/staff-sessions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      requirePermission(ctx, 'security.monitor');
      const nowSec = Math.floor(Date.now() / 1000);
      const rows = await env.DB.prepare(
        `SELECT s.id AS session_id, s.staff_id, s.staff_role, s.device_label, s.device_metadata_json,
                s.created, s.last_seen, s.expires, st.name AS staff_name
         FROM sessions s
         LEFT JOIN shop_staff st ON st.shop_uid = s.uid AND st.id = s.staff_id
         WHERE s.uid = ? AND s.staff_id IS NOT NULL AND s.expires > ?
           AND COALESCE(st.role, s.staff_role, '') NOT IN ('owner', 'admin')
         ORDER BY s.last_seen DESC LIMIT 100`
      ).bind(businessId, nowSec).all<{
        session_id: string; staff_id: string; staff_role: string | null; device_label: string;
        device_metadata_json: string | null; created: string; last_seen: string; expires: number; staff_name: string | null;
      }>();
      const sessions = (rows.results || []).map((row) => {
        let metadata: Record<string, unknown> = {};
        try { metadata = row.device_metadata_json ? JSON.parse(row.device_metadata_json) as Record<string, unknown> : {}; }
        catch { /* malformed optional metadata stays unavailable */ }
        return {
          session_id: row.session_id, staff_id: row.staff_id,
          staff_name: row.staff_name || 'Staff account', staff_role: row.staff_role || 'unknown',
          device_label: row.device_label || 'Maze device',
          device_id: typeof metadata.device_id === 'string' ? metadata.device_id : null,
          device_type: typeof metadata.device_type === 'string' ? metadata.device_type : null,
          device_name: typeof metadata.device_name === 'string' ? metadata.device_name : null,
          os: typeof metadata.os === 'string' ? metadata.os : null,
          os_version: typeof metadata.os_version === 'string' ? metadata.os_version : null,
          browser: typeof metadata.browser === 'string' ? metadata.browser : null,
          browser_version: typeof metadata.browser_version === 'string' ? metadata.browser_version : null,
          firmware: typeof metadata.firmware === 'string' ? metadata.firmware : null,
          created: row.created, last_seen: row.last_seen, expires: row.expires,
        };
      });
      return jsonResponse({ ok: true, business_id: businessId, sessions });
    });

    router.get('/api/v2/it-admin/integrations', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      requirePermission(ctx, 'integrations.health');
      const row = await env.DB.prepare('SELECT payload FROM vendor_states WHERE uid = ? LIMIT 1')
        .bind(businessId).first<{ payload: string }>();
      if (!row?.payload) return jsonResponse({ ok: true, business_id: businessId, integrations: { etims: 'not_configured', mpesa: 'not_configured', card: 'not_configured' } });
      try {
        let doc: Record<string, unknown>;
        if (row.payload.startsWith('Z:')) {
          const binary = atob(row.payload.slice(2));
          const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
          doc = JSON.parse(new TextDecoder().decode(inflate(bytes))) as Record<string, unknown>;
        } else {
          doc = JSON.parse(row.payload) as Record<string, unknown>;
        }
        const configured = (config: unknown, secret: unknown) => Boolean(config && typeof config === 'object' && secret);
        return jsonResponse({ ok: true, business_id: businessId, integrations: {
          etims: configured(doc.etims_config, doc.etims_secrets_enc) ? 'configured' : 'not_configured',
          mpesa: configured(doc.daraja_config, doc.daraja_secrets_enc) ? 'configured' : 'not_configured',
          card: configured(doc.card_ecr_config, doc.card_secrets_enc) ? 'configured' : 'not_configured',
        } });
      } catch {
        return jsonResponse({ ok: true, business_id: businessId, integrations: { etims: 'unknown', mpesa: 'unknown', card: 'unknown' } });
      }
    });

    router.post('/api/v2/business/offline-sales/sync', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales:write', branchId);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      if (!Array.isArray(body.sales)) {
        throw new GuardError(400, 'INVALID_SALES', 'sales must be an array.');
      }
      if (body.sales.length > MAX_OFFLINE_SYNC_SALES) {
        throw new GuardError(
          400,
          'BATCH_TOO_LARGE',
          `Maximum ${MAX_OFFLINE_SYNC_SALES} offline sales per request.`
        );
      }

      const deviceId =
        typeof body.device_id === 'string' ? body.device_id.trim().slice(0, 96) : '';
      const nowIso = new Date().toISOString();

      if (body.sales.length === 0) {
        return jsonResponse({
          ok: true,
          business_id: businessId,
          results: [],
          journal_ids: [],
          sync_status: { lastSyncAt: nowIso },
        });
      }

      const parsedSales: OfflineQueuedSaleInput[] = [];
      const saleUuids: string[] = [];

      for (let i = 0; i < body.sales.length; i += 1) {
        const raw = body.sales[i] as Record<string, unknown>;
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
          throw new GuardError(400, 'INVALID_SALE', `Sale at index ${i} must be an object.`);
        }
        const saleUuid =
          typeof raw.sale_uuid === 'string' ? raw.sale_uuid.trim().slice(0, 128) : '';
        if (!saleUuid) {
          throw new GuardError(400, 'MISSING_SALE_UUID', `Sale at index ${i} requires sale_uuid.`);
        }
        const rawLines = Array.isArray(raw.lines) ? raw.lines : [];
        if (rawLines.length === 0) {
          throw new GuardError(400, 'INVALID_SALE_LINES', `Sale ${saleUuid} requires lines.`);
        }
        const saleId =
          typeof raw.sale_id === 'string' && raw.sale_id.trim()
            ? raw.sale_id.trim().slice(0, 96)
            : `rcpt_${saleUuid.slice(0, 16)}`;
        const saleDate =
          typeof raw.sale_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(raw.sale_date)
            ? raw.sale_date.slice(0, 10)
            : nowIso.slice(0, 10);
        const paymentMethod = (
          typeof raw.payment_method === 'string' ? raw.payment_method.trim() : 'cash'
        ) as SalePaymentMethod;

        const saleBranchId = resolveBranchId(ctx, raw.branch_id ?? branchId);
        requirePermission(ctx, 'sales:write', saleBranchId);
        parsedSales.push({
          sale_id: saleId,
          sale_uuid: saleUuid,
          business_id: businessId,
          legal_entity_id:
            ctx.branch_legal_entity_map[saleBranchId] || ctx.legal_entity_id,
          branch_id: saleBranchId,
          receipt_no:
            typeof raw.receipt_no === 'string' ? raw.receipt_no.trim().slice(0, 64) : undefined,
          sale_date: saleDate,
          device_id: deviceId || undefined,
          payment_method: paymentMethod,
          cash_amount_minor:
            typeof raw.cash_amount_minor === 'number' ? raw.cash_amount_minor : undefined,
          mpesa_amount_minor:
            typeof raw.mpesa_amount_minor === 'number' ? raw.mpesa_amount_minor : undefined,
          card_amount_minor:
            typeof raw.card_amount_minor === 'number' ? raw.card_amount_minor : undefined,
          wallet_amount_minor:
            typeof raw.wallet_amount_minor === 'number' ? raw.wallet_amount_minor : undefined,
          bank_amount_minor:
            typeof raw.bank_amount_minor === 'number' ? raw.bank_amount_minor : undefined,
          paid: typeof raw.paid === 'boolean' ? raw.paid : undefined,
          customer_name: typeof raw.customer_name === 'string' ? raw.customer_name : undefined,
          customer_phone: typeof raw.customer_phone === 'string' ? raw.customer_phone : undefined,
          customer_kra_pin:
            typeof raw.customer_kra_pin === 'string' ? raw.customer_kra_pin : undefined,
          lines: rawLines.map((ln) => {
            const lineObj = ln as Record<string, unknown>;
            return {
              id: typeof lineObj.id === 'string' ? lineObj.id : undefined,
              sku_id: String(lineObj.sku_id || ''),
              sku_name: String(lineObj.sku_name || lineObj.sku_id || 'Item'),
              qty: Number(lineObj.qty || 0),
              unit_price_minor:
                typeof lineObj.unit_price_minor === 'number'
                  ? lineObj.unit_price_minor
                  : undefined,
              unit_price:
                typeof lineObj.unit_price === 'number' ? lineObj.unit_price : undefined,
              cost_price_minor:
                typeof lineObj.cost_price_minor === 'number'
                  ? lineObj.cost_price_minor
                  : undefined,
              cost_price:
                typeof lineObj.cost_price === 'number' ? lineObj.cost_price : undefined,
              discount_amount_minor:
                typeof lineObj.discount_amount_minor === 'number'
                  ? lineObj.discount_amount_minor
                  : undefined,
              discount_amount:
                typeof lineObj.discount_amount === 'number'
                  ? lineObj.discount_amount
                  : undefined,
              tax_ty_cd: typeof lineObj.tax_ty_cd === 'string' ? lineObj.tax_ty_cd : 'B',
              tax_inclusive: lineObj.tax_inclusive !== false,
            };
          }),
        });
        saleUuids.push(saleUuid);
      }

      const uniqueUuids = Array.from(new Set(saleUuids));
      const placeholders = uniqueUuids.map(() => '?').join(', ');

      const [existingSalesRes, existingDeviceRow, taxRulesRes, coaInfo] = await Promise.all([
        env.DB.prepare(
          `SELECT id, sale_uuid, branch_id FROM vendor_sales WHERE business_id = ? AND sale_uuid IN (${placeholders}) LIMIT ${MAX_OFFLINE_SYNC_SALES}`
        )
          .bind(businessId, ...uniqueUuids)
          .all<{ id: string; sale_uuid: string; branch_id: string }>(),
        deviceId
          ? env.DB.prepare(
              'SELECT branch_id FROM devices WHERE business_id = ? AND device_id = ? LIMIT 1'
            )
              .bind(businessId, deviceId)
              .first<{ branch_id: string }>()
          : Promise.resolve(null),
        env.DB.prepare(
          'SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status FROM tax_rate_rules ORDER BY effective_from DESC LIMIT 50'
        ).all<TaxRateRuleRow>(),
        ensureBusinessCoa(env.DB, businessId),
      ]);

      if (existingDeviceRow?.branch_id) {
        const deviceBranchId = resolveBranchId(ctx, existingDeviceRow.branch_id);
        requirePermission(ctx, 'sales:write', deviceBranchId);
        if (deviceBranchId !== branchId) {
          throw new GuardError(
            403,
            'FORBIDDEN',
            `Device '${deviceId}' belongs to branch '${deviceBranchId}'.`
          );
        }
      }

      const existingByUuid = new Map<string, { id: string; branch_id: string }>();
      for (const r of existingSalesRes.results || []) {
        if (r.sale_uuid) {
          existingByUuid.set(r.sale_uuid, { id: r.id, branch_id: r.branch_id || 'main' });
        }
      }
      const taxRules = taxRulesRes.results || [];
      const candidateSaleUuids = new Set<string>();
      const journalCandidates: Array<{
        id: string;
        business_id: string;
        source_type: 'POS_SALE';
        source_id: string;
      }> = [];
      for (const sale of parsedSales) {
        if (
          existingByUuid.has(sale.sale_uuid) ||
          candidateSaleUuids.has(sale.sale_uuid)
        ) {
          continue;
        }
        candidateSaleUuids.add(sale.sale_uuid);
        journalCandidates.push({
          id: `j_off_${sale.sale_id}`,
          business_id: businessId,
          source_type: 'POS_SALE',
          source_id: sale.sale_id,
        });
      }
      const existingJournalIds = await findExistingJournalIds(env.DB, journalCandidates);
      const periodGuard = await createAccountingPeriodGuard(
        env.DB,
        businessId,
        parsedSales
          .filter((sale) => candidateSaleUuids.has(sale.sale_uuid))
          .map((sale) => periodYmFromDate(sale.sale_date))
      );

      const results: Array<{
        sale_uuid: string;
        sale_id: string;
        status: 'synced' | 'duplicate';
        journal_id?: string | null;
      }> = [];
      const journalIds: string[] = [];
      const stmts: D1Statement[] = [];
      const seenInRequest = new Set<string>();
      const seenPeriods = new Set<string>();

      for (const sale of parsedSales) {
        const existingSale = existingByUuid.get(sale.sale_uuid);
        if (existingSale) {
          const existingBranch = resolveBranchId(ctx, existingSale.branch_id);
          if (existingBranch !== sale.branch_id) {
            throw new GuardError(
              403,
              'FORBIDDEN',
              `Sale '${sale.sale_uuid}' belongs to branch '${existingBranch}'.`
            );
          }
          results.push({
            sale_uuid: sale.sale_uuid,
            sale_id: existingSale.id,
            status: 'duplicate',
          });
          continue;
        }
        if (seenInRequest.has(sale.sale_uuid)) {
          results.push({
            sale_uuid: sale.sale_uuid,
            sale_id: sale.sale_id,
            status: 'duplicate',
          });
          continue;
        }
        seenInRequest.add(sale.sale_uuid);

        const posting = buildOfflineSaleWithEffectiveTaxAndPosting({
          sale,
          taxRules,
          businessType: coaInfo.businessType,
          journalId: `j_off_${sale.sale_id}`,
          createdBy: ctx.username || ctx.uid,
          nowIso,
          rev: 1,
          systemRoles: coaInfo.systemRoles,
          coa: coaInfo.coa,
        });

        let entryToPost = posting.entry;
        if (entryToPost) {
          if (existingJournalIds.has(entryToPost.id)) {
            entryToPost = null;
          } else {
            const pYm = entryToPost.period_ym || periodYmFromDate(entryToPost.entry_date);
            if (!seenPeriods.has(pYm)) {
              await periodGuard.assertOpen(pYm);
              seenPeriods.add(pYm);
            }
          }
        } else {
          const pYm = periodYmFromDate(posting.saleHeader.sale_date);
          if (!seenPeriods.has(pYm)) {
            await periodGuard.assertOpen(pYm);
            seenPeriods.add(pYm);
          }
        }

        appendSaleStatements(
          env.DB,
          posting.saleHeader,
          posting.saleLines,
          entryToPost,
          coaInfo.coaByCode,
          stmts
        );

        if (entryToPost) {
          journalIds.push(entryToPost.id);
        }
        results.push({
          sale_uuid: sale.sale_uuid,
          sale_id: posting.saleHeader.id,
          status: 'synced',
          journal_id: entryToPost?.id ?? null,
        });
      }

      if (deviceId) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO devices (
              business_id, device_id, branch_id, label, platform, last_seen, last_sync_at, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, device_id) DO UPDATE SET
              last_seen = excluded.last_seen,
              last_sync_at = excluded.last_sync_at,
              updated_at = excluded.updated_at`
          ).bind(businessId, deviceId, branchId, 'POS Till', 'web', nowIso, nowIso, nowIso, nowIso)
        );
      }

      const responsePayload = {
        ok: true,
        business_id: businessId,
        results,
        journal_ids: journalIds,
        sync_status: { lastSyncAt: nowIso },
      };

      if (idempotencyKey) {
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'vendor_sales',
            uniqueUuids[0] || businessId,
            responsePayload,
            nowIso
          )
        );
      }

      await executeD1Batches(env.DB, stmts);
      return jsonResponse(responsePayload);
    });
  },
};
