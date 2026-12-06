import { seedChartOfAccountsForBusiness } from '../../../src/shared/erpAccounting.ts';
import type {
  NormalizedSaleLineRow,
  NormalizedSaleRow,
  TaxRateRuleRow,
} from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  buildOfflineSaleWithEffectiveTaxAndPosting,
  type OfflineQueuedSaleInput,
} from '../../../src/shared/offlineSync/offlineSalePosting.ts';
import type { CoaAccount, JournalEntryRecord, SalePaymentMethod } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  type BusinessContext,
} from '../_shared/guards.ts';
import { assertPosCreditLimitAllowed } from '../customerLedger/routes.ts';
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
  const clean = typeof requested === 'string' ? requested.trim() : '';
  if (ctx.role !== 'admin') {
    if (clean && clean !== ctx.business_id) {
      throw new GuardError(403, 'FORBIDDEN', 'Tenancy violation: cannot access another business.');
    }
    return ctx.business_id;
  }
  return clean || ctx.business_id;
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  const clean =
    typeof requested === 'string' && requested.trim()
      ? requested.trim().slice(0, 48)
      : ctx.branch_ids[0] || 'main';
  if (
    ctx.role !== 'admin' &&
    clean !== 'main' &&
    ctx.branch_ids.length > 0 &&
    !ctx.branch_ids.includes(clean)
  ) {
    throw new GuardError(403, 'FORBIDDEN', `Branch '${clean}' does not belong to this business.`);
  }
  return clean;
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
): Promise<{ coaByCode: Map<string, CoaAccount>; businessType: string | null }> {
  const [userRow, existingCoaRes] = await Promise.all([
    db
      .prepare('SELECT vendor_profile FROM users WHERE uid = ? LIMIT 1')
      .bind(businessId)
      .first<{ vendor_profile: string | null }>(),
    db
      .prepare('SELECT account_code, normal_side FROM coa_accounts WHERE business_id = ? LIMIT 200')
      .bind(businessId)
      .all<CoaAccount>(),
  ]);

  let businessType: string | null = null;
  if (userRow?.vendor_profile) {
    try {
      const parsed = JSON.parse(userRow.vendor_profile) as { business_type?: unknown };
      if (typeof parsed?.business_type === 'string' && parsed.business_type.trim()) {
        businessType = parsed.business_type.trim();
      }
    } catch {
      // ignore malformed vendor_profile JSON
    }
  }

  const existing = existingCoaRes.results || [];
  if (existing.length > 0) {
    return { coaByCode: new Map(existing.map((c) => [c.account_code, c])), businessType };
  }

  const seeded = seedChartOfAccountsForBusiness(businessId, businessType);
  const stamp = new Date().toISOString();
  const stmts = seeded.map((a) =>
    db
      .prepare(
        'INSERT OR IGNORE INTO coa_accounts (business_id, account_code, name, account_type, normal_side, subtype, vertical_tag, is_system, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        a.business_id,
        a.account_code,
        a.name,
        a.account_type,
        a.normal_side,
        a.subtype || null,
        a.vertical_tag || null,
        1,
        1,
        stamp
      )
  );
  await executeD1Batches(db, stmts);
  return { coaByCode: new Map(seeded.map((c) => [c.account_code, c])), businessType };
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

  stmts.push(
    db
      .prepare(
        'INSERT OR IGNORE INTO journal_entries (id, business_id, legal_entity_id, branch_id, entry_date, period_ym, source_type, source_id, memo, currency, fx_rate, total_debit_kes, total_credit_kes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .bind(
        entry.id,
        entry.business_id,
        entry.legal_entity_id || null,
        entry.branch_id || null,
        entry.entry_date,
        entry.period_ym,
        entry.source_type,
        entry.source_id || null,
        entry.memo,
        entry.currency || 'KES',
        entry.fx_rate || 1,
        entry.total_debit_kes,
        entry.total_credit_kes,
        entry.created_by || null,
        entry.created_at
      )
  );

  const journalLines = entry.lines || [];
  for (let i = 0; i < journalLines.length; i += 1) {
    const ln = journalLines[i];
    const acct = coaByCode.get(ln.account_code);
    const debitNormal = acct ? acct.normal_side === 'DEBIT' : true;
    const netDelta = debitNormal ? ln.debit_kes - ln.credit_kes : ln.credit_kes - ln.debit_kes;
    stmts.push(
      db
        .prepare(
          'INSERT OR IGNORE INTO journal_lines (id, journal_id, business_id, period_ym, account_code, debit_kes, credit_kes, line_memo, dimension_tag) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .bind(
          `${entry.id}_l${i + 1}`,
          entry.id,
          entry.business_id,
          entry.period_ym,
          ln.account_code,
          ln.debit_kes,
          ln.credit_kes,
          ln.line_memo || null,
          ln.dimension_tag || null
        )
    );
    stmts.push(
      db
        .prepare(
          `INSERT INTO account_balances (business_id, account_code, period_ym, debit_total, credit_total, net_balance, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(business_id, account_code, period_ym) DO UPDATE SET
             debit_total = debit_total + excluded.debit_total,
             credit_total = credit_total + excluded.credit_total,
             net_balance = net_balance + excluded.net_balance,
             updated_at = excluded.updated_at`
        )
        .bind(
          entry.business_id,
          ln.account_code,
          entry.period_ym,
          ln.debit_kes,
          ln.credit_kes,
          netDelta,
          entry.created_at
        )
    );
  }
}

export const devicesSyncModule: WorkerModule = {
  name: 'devices_sync',
  register(router) {
    router.get('/api/v2/devices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync:read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const res = await env.DB.prepare(
        `SELECT business_id, device_id, branch_id, label, platform, last_seen, last_sync_at, created_at, updated_at
         FROM devices
         WHERE business_id = ?
         ORDER BY last_seen DESC
         LIMIT 50`
      )
        .bind(businessId)
        .all<DeviceDbRow>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        devices: res.results || [],
      });
    });

    router.post('/api/v2/devices/register', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sync:write', branchId);
      const idempotencyKey = extractIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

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
            idempotencyKey,
            'devices',
            deviceId,
            responsePayload,
            nowIso
          )
        );
      }

      await executeD1Batches(env.DB, stmts);
      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/devices/heartbeat', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync:write');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const deviceId =
        typeof body.device_id === 'string' ? body.device_id.trim().slice(0, 96) : '';
      if (!deviceId) {
        throw new GuardError(400, 'MISSING_DEVICE_ID', 'device_id is required.');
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
         WHERE business_id = ? AND device_id = ?`
      )
        .bind(nowIso, lastSyncAt, nowIso, businessId, deviceId)
        .run();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        device_id: deviceId,
        last_seen: nowIso,
      });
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

      const [existingSalesRes, taxRulesRes, coaInfo] = await Promise.all([
        env.DB.prepare(
          `SELECT id, sale_uuid FROM vendor_sales WHERE business_id = ? AND sale_uuid IN (${placeholders}) LIMIT ${MAX_OFFLINE_SYNC_SALES}`
        )
          .bind(businessId, ...uniqueUuids)
          .all<{ id: string; sale_uuid: string }>(),
        env.DB.prepare(
          'SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status FROM tax_rate_rules ORDER BY effective_from DESC LIMIT 50'
        ).all<TaxRateRuleRow>(),
        ensureBusinessCoa(env.DB, businessId),
      ]);

      const existingByUuid = new Map<string, string>();
      for (const r of existingSalesRes.results || []) {
        if (r.sale_uuid) existingByUuid.set(r.sale_uuid, r.id);
      }
      const taxRules = taxRulesRes.results || [];

      const results: Array<{
        sale_uuid: string;
        sale_id: string;
        status: 'synced' | 'duplicate';
        journal_id?: string | null;
      }> = [];
      const journalIds: string[] = [];
      const stmts: D1Statement[] = [];
      const seenInRequest = new Set<string>();

      for (const sale of parsedSales) {
        if (seenInRequest.has(sale.sale_uuid) || existingByUuid.has(sale.sale_uuid)) {
          results.push({
            sale_uuid: sale.sale_uuid,
            sale_id: existingByUuid.get(sale.sale_uuid) || sale.sale_id,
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
        });

        if (sale.payment_method === 'credit' && !sale.paid) {
          await assertPosCreditLimitAllowed(env.DB, {
            businessId,
            branchId: sale.branch_id,
            customerName: sale.customer_name,
            customerPhone: sale.customer_phone,
            newCreditAmountMinor: posting.saleHeader.total_minor,
            asOfDate: sale.sale_date,
            actorUid: ctx.staff_id || ctx.uid,
            actorName: ctx.username,
            actorRole: ctx.role,
          });
        }

        appendSaleStatements(
          env.DB,
          posting.saleHeader,
          posting.saleLines,
          posting.entry,
          coaInfo.coaByCode,
          stmts
        );

        if (posting.entry) {
          journalIds.push(posting.entry.id);
        }
        results.push({
          sale_uuid: sale.sale_uuid,
          sale_id: posting.saleHeader.id,
          status: 'synced',
          journal_id: posting.entry?.id ?? null,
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
