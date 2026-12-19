import { deflate, inflate } from 'pako';
import {
  applyNormalizedMutationToBlob,
  buildRestockPostingFromNormalizedRows,
  buildSalePostingFromNormalizedRows,
  checkMutationConflict,
  cursorKeyFromDbRow,
  decodeSyncCursor,
  DEFAULT_SYNC_PAGE_LIMIT,
  encodeSyncCursor,
  isSyncTableName,
  MAX_PUSH_MUTATIONS,
  MAX_SYNC_PAGE_LIMIT,
  normalizePushRow,
  parseRequestedTables,
  rowKeyForTable,
  type AnyNormalizedRow,
  type PushAppliedDetail,
  type PushConflictDetail,
  type PushMutationInput,
  type SyncCursor,
  type SyncTableName,
} from '../../../src/shared/businessSync/syncEngine.ts';
import type {
  NormalizedB2bOrderLineRow,
  NormalizedB2bOrderRow,
  NormalizedRestockLineRow,
  NormalizedRestockRow,
  NormalizedSaleLineRow,
  NormalizedSaleRow,
  NormalizedSkuRow,
  NormalizedStockLevelRow,
  VendorStateBlobInput,
  VendorStateMode,
} from '../../../src/shared/migration/normalizeVendorState.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import type { CoaAccount, JournalEntryRecord } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import { loadBusinessCoaWithRoles } from '../accounting/coa.ts';
import {
  createAccountingPeriodGuard,
  prepareBalancedJournalRecordStatements,
} from '../accounting/posting.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import type { WorkerModule } from '../registry.ts';
import type { AnalyticsAggregateEventInput } from '../../../src/shared/analytics/types.ts';
import { enqueueAnalyticsAggregateJobsBatch } from '../analytics/aggregateJob.ts';

const MAX_D1_BATCH_STATEMENTS = 100;
const IDEMPOTENCY_TTL_SEC = 86_400;

type D1Statement = ReturnType<Env['DB']['prepare']>;

interface VendorStateMetaRow {
  uid: string;
  state_mode: VendorStateMode;
  sync_rev: number;
  updated: string;
}

interface IdempotencyRow {
  idempotency_key: string;
  result_json: string;
  expires_at: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function encodeVendorPayload(state: VendorStateBlobInput): string {
  const utf8 = new TextEncoder().encode(JSON.stringify(state));
  const deflated = deflate(utf8, { level: 6 });
  return `Z:${bytesToBase64(deflated)}`;
}

function decodeVendorPayload(raw: string): VendorStateBlobInput {
  if (!raw) return {};
  if (!raw.startsWith('Z:')) {
    return JSON.parse(raw) as VendorStateBlobInput;
  }
  const bytes = base64ToBytes(raw.slice(2));
  const inflated = inflate(bytes);
  return JSON.parse(new TextDecoder().decode(inflated)) as VendorStateBlobInput;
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

function resolveBusinessId(
  ctx: BusinessContext,
  requested: unknown
): string {
  return resolveTenantBusinessId(ctx, requested);
}

function assertMutationAllowed(
  ctx: BusinessContext,
  table: SyncTableName,
  op: 'upsert' | 'delete',
  row: Record<string, unknown>
): void {
  const rawBranch = resolveTenantBranchId(ctx, row.branch_id);
  if (op === 'delete') {
    requirePermission(ctx, 'sync:write', rawBranch);
    return;
  }
  if (
    table === 'vendor_sales' ||
    table === 'vendor_sale_lines' ||
    table === 'vendor_stock_levels'
  ) {
    requirePermission(ctx, 'sales:write', rawBranch);
    return;
  }
  requirePermission(ctx, 'sync:write', rawBranch);
}

async function executeD1Batches(
  db: Env['DB'],
  statements: D1Statement[]
): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_D1_BATCH_STATEMENTS) {
    const chunk = statements.slice(i, i + MAX_D1_BATCH_STATEMENTS);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

async function queryTableDelta(opts: {
  db: Env['DB'];
  businessId: string;
  table: SyncTableName;
  sinceRev: number;
  cursor: SyncCursor | null;
  useCursor: boolean;
  limit: number;
}): Promise<Record<string, unknown>[]> {
  const { db, businessId, table, sinceRev, cursor, useCursor, limit } = opts;
  const effectiveCursor =
    useCursor && cursor && cursor.rev >= sinceRev ? cursor : null;

  if (table === 'vendor_stock_levels') {
    if (effectiveCursor) {
      const parts = effectiveCursor.key.split('\u0000');
      const skuId = parts[0] || '';
      const branchId = parts[1] || 'main';
      const warehouseId = parts[2] || 'default';
      const res = await db
        .prepare(
          `SELECT * FROM vendor_stock_levels
           WHERE business_id = ?
             AND (
               rev > ?
               OR (
                 rev = ?
                 AND (
                   sku_id > ?
                   OR (sku_id = ? AND (branch_id > ? OR (branch_id = ? AND warehouse_id > ?)))
                 )
               )
             )
           ORDER BY rev ASC, sku_id ASC, branch_id ASC, warehouse_id ASC
           LIMIT ?`
        )
        .bind(
          businessId,
          effectiveCursor.rev,
          effectiveCursor.rev,
          skuId,
          skuId,
          branchId,
          branchId,
          warehouseId,
          limit
        )
        .all<Record<string, unknown>>();
      return res.results || [];
    }
    const res = await db
      .prepare(
        `SELECT * FROM vendor_stock_levels
         WHERE business_id = ? AND rev > ?
         ORDER BY rev ASC, sku_id ASC, branch_id ASC, warehouse_id ASC
         LIMIT ?`
      )
      .bind(businessId, sinceRev, limit)
      .all<Record<string, unknown>>();
    return res.results || [];
  }

  if (table === 'b2b_orders') {
    if (effectiveCursor) {
      const parts = effectiveCursor.key.split('\u0000');
      const id = parts[0] || '';
      const direction = parts[1] || 'OUTGOING';
      const res = await db
        .prepare(
          `SELECT * FROM b2b_orders
           WHERE business_id = ?
             AND (
               rev > ?
               OR (rev = ? AND (id > ? OR (id = ? AND direction > ?)))
             )
           ORDER BY rev ASC, id ASC, direction ASC
           LIMIT ?`
        )
        .bind(
          businessId,
          effectiveCursor.rev,
          effectiveCursor.rev,
          id,
          id,
          direction,
          limit
        )
        .all<Record<string, unknown>>();
      return res.results || [];
    }
    const res = await db
      .prepare(
        `SELECT * FROM b2b_orders
         WHERE business_id = ? AND rev > ?
         ORDER BY rev ASC, id ASC, direction ASC
         LIMIT ?`
      )
      .bind(businessId, sinceRev, limit)
      .all<Record<string, unknown>>();
    return res.results || [];
  }

  // Remaining tables all share PRIMARY KEY (business_id, id) and index (business_id, rev, id)
  if (effectiveCursor) {
    const res = await db
      .prepare(
        `SELECT * FROM ${table}
         WHERE business_id = ? AND (rev > ? OR (rev = ? AND id > ?))
         ORDER BY rev ASC, id ASC
         LIMIT ?`
      )
      .bind(businessId, effectiveCursor.rev, effectiveCursor.rev, effectiveCursor.key, limit)
      .all<Record<string, unknown>>();
    return res.results || [];
  }

  const res = await db
    .prepare(
      `SELECT * FROM ${table}
       WHERE business_id = ? AND rev > ?
       ORDER BY rev ASC, id ASC
       LIMIT ?`
    )
    .bind(businessId, sinceRev, limit)
    .all<Record<string, unknown>>();
  return res.results || [];
}

async function fetchExistingServerRowsForTable(
  db: Env['DB'],
  businessId: string,
  table: SyncTableName,
  rawRows: Record<string, unknown>[]
): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (rawRows.length === 0) return out;

  if (table === 'vendor_stock_levels') {
    const skuIds = Array.from(
      new Set(
        rawRows
          .map((r) => (typeof r.sku_id === 'string' ? r.sku_id.trim() : ''))
          .filter(Boolean)
      )
    );
    if (skuIds.length === 0) return out;
    const placeholders = skuIds.map(() => '?').join(', ');
    const res = await db
      .prepare(
        `SELECT * FROM vendor_stock_levels
         WHERE business_id = ? AND sku_id IN (${placeholders})
         LIMIT 100`
      )
      .bind(businessId, ...skuIds)
      .all<Record<string, unknown>>();
    for (const row of res.results || []) {
      out.set(rowKeyForTable('vendor_stock_levels', row), row);
    }
    return out;
  }

  const ids = Array.from(
    new Set(
      rawRows
        .map((r) => (typeof r.id === 'string' ? r.id.trim() : ''))
        .filter(Boolean)
    )
  );
  if (ids.length === 0) return out;
  const placeholders = ids.map(() => '?').join(', ');
  const rowCap = table === 'b2b_orders' ? 100 : MAX_PUSH_MUTATIONS;
  const res = await db
    .prepare(
      `SELECT * FROM ${table}
       WHERE business_id = ? AND id IN (${placeholders})
       LIMIT ${rowCap}`
    )
    .bind(businessId, ...ids)
    .all<Record<string, unknown>>();
  for (const row of res.results || []) {
    out.set(rowKeyForTable(table, row), row);
  }
  return out;
}

function buildNormalizedUpsertStatement(
  db: Env['DB'],
  table: SyncTableName,
  normRow: AnyNormalizedRow
): D1Statement {
  if (table === 'vendor_skus') {
    const r = normRow as NormalizedSkuRow;
    return db
      .prepare(
        `INSERT INTO vendor_skus (
          business_id, id, branch_id, sku_code, barcode, name, brand, category, unit,
          canonical_key, specs, item_mode, custom_fields_json, image_url,
          cost_price_minor, sell_price_minor, promo_price_minor, promo_label,
          reorder_level, published, contact_info, linked_event_id,
          tax_ty_cd, tax_override, item_cls_cd, kra_item_cd, pkg_unit_cd, qty_unit_cd,
          rev, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, id) DO UPDATE SET
          branch_id = excluded.branch_id,
          sku_code = excluded.sku_code,
          barcode = excluded.barcode,
          name = excluded.name,
          brand = excluded.brand,
          category = excluded.category,
          unit = excluded.unit,
          canonical_key = excluded.canonical_key,
          specs = excluded.specs,
          item_mode = excluded.item_mode,
          custom_fields_json = excluded.custom_fields_json,
          image_url = excluded.image_url,
          cost_price_minor = excluded.cost_price_minor,
          sell_price_minor = excluded.sell_price_minor,
          promo_price_minor = excluded.promo_price_minor,
          promo_label = excluded.promo_label,
          reorder_level = excluded.reorder_level,
          published = excluded.published,
          contact_info = excluded.contact_info,
          linked_event_id = excluded.linked_event_id,
          tax_ty_cd = excluded.tax_ty_cd,
          tax_override = excluded.tax_override,
          item_cls_cd = excluded.item_cls_cd,
          kra_item_cd = excluded.kra_item_cd,
          pkg_unit_cd = excluded.pkg_unit_cd,
          qty_unit_cd = excluded.qty_unit_cd,
          rev = excluded.rev,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .bind(
        r.business_id,
        r.id,
        r.branch_id,
        r.sku_code,
        r.barcode,
        r.name,
        r.brand,
        r.category,
        r.unit,
        r.canonical_key,
        r.specs,
        r.item_mode,
        r.custom_fields_json,
        r.image_url,
        r.cost_price_minor,
        r.sell_price_minor,
        r.promo_price_minor,
        r.promo_label,
        r.reorder_level,
        r.published,
        r.contact_info,
        r.linked_event_id,
        r.tax_ty_cd,
        r.tax_override,
        r.item_cls_cd,
        r.kra_item_cd,
        r.pkg_unit_cd,
        r.qty_unit_cd,
        r.rev,
        r.updated_at,
        r.deleted_at
      );
  }

  if (table === 'vendor_stock_levels') {
    const r = normRow as NormalizedStockLevelRow;
    return db
      .prepare(
        `INSERT INTO vendor_stock_levels (
          business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
          safety_buffer, reorder_level, rev, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, sku_id, branch_id, warehouse_id) DO UPDATE SET
          qty = excluded.qty,
          initial_qty = excluded.initial_qty,
          safety_buffer = excluded.safety_buffer,
          reorder_level = excluded.reorder_level,
          rev = excluded.rev,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .bind(
        r.business_id,
        r.sku_id,
        r.branch_id,
        r.warehouse_id,
        r.qty,
        r.initial_qty,
        r.safety_buffer,
        r.reorder_level,
        r.rev,
        r.updated_at,
        r.deleted_at
      );
  }

  if (table === 'vendor_sales') {
    const r = normRow as NormalizedSaleRow;
    return db
      .prepare(
        `INSERT INTO vendor_sales (
          business_id, id, legal_entity_id, branch_id, receipt_no, sale_uuid, channel, sale_date,
          created_at, shift_id, rcpt_ty_cd, rfd_rsn_cd, refund_restocked,
          credit_note_of_receipt_id, payment_method, capture_mode, c2b_trans_id,
          payment_provider, payment_reference, bank_rail, bank_account_id, settlement_status,
          cash_amount_minor, mpesa_amount_minor, card_amount_minor, wallet_amount_minor, bank_amount_minor,
          discount_amount_minor, taxable_amount_minor, tax_amount_minor, total_minor, profit_minor,
          customer_name, customer_phone, customer_kra_pin, paid, credit_due_date,
          credit_paid_amount_minor, credit_settled_at, credit_payments_json,
          cashier_id, cashier_name, note, etims_json, rev, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, id) DO UPDATE SET
          legal_entity_id = COALESCE(excluded.legal_entity_id, vendor_sales.legal_entity_id),
          branch_id = excluded.branch_id,
          receipt_no = excluded.receipt_no,
          sale_uuid = excluded.sale_uuid,
          channel = excluded.channel,
          sale_date = excluded.sale_date,
          created_at = excluded.created_at,
          shift_id = excluded.shift_id,
          rcpt_ty_cd = excluded.rcpt_ty_cd,
          rfd_rsn_cd = excluded.rfd_rsn_cd,
          refund_restocked = excluded.refund_restocked,
          credit_note_of_receipt_id = excluded.credit_note_of_receipt_id,
          payment_method = excluded.payment_method,
          capture_mode = excluded.capture_mode,
          c2b_trans_id = excluded.c2b_trans_id,
          payment_provider = excluded.payment_provider,
          payment_reference = excluded.payment_reference,
          bank_rail = excluded.bank_rail,
          bank_account_id = excluded.bank_account_id,
          settlement_status = excluded.settlement_status,
          cash_amount_minor = excluded.cash_amount_minor,
          mpesa_amount_minor = excluded.mpesa_amount_minor,
          card_amount_minor = excluded.card_amount_minor,
          wallet_amount_minor = excluded.wallet_amount_minor,
          bank_amount_minor = excluded.bank_amount_minor,
          discount_amount_minor = excluded.discount_amount_minor,
          taxable_amount_minor = excluded.taxable_amount_minor,
          tax_amount_minor = excluded.tax_amount_minor,
          total_minor = excluded.total_minor,
          profit_minor = excluded.profit_minor,
          customer_name = excluded.customer_name,
          customer_phone = excluded.customer_phone,
          customer_kra_pin = excluded.customer_kra_pin,
          paid = excluded.paid,
          credit_due_date = excluded.credit_due_date,
          credit_paid_amount_minor = excluded.credit_paid_amount_minor,
          credit_settled_at = excluded.credit_settled_at,
          credit_payments_json = excluded.credit_payments_json,
          cashier_id = excluded.cashier_id,
          cashier_name = excluded.cashier_name,
          note = excluded.note,
          etims_json = excluded.etims_json,
          rev = excluded.rev,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .bind(
        r.business_id,
        r.id,
        r.legal_entity_id ?? null,
        r.branch_id,
        r.receipt_no,
        r.sale_uuid,
        r.channel,
        r.sale_date,
        r.created_at,
        r.shift_id,
        r.rcpt_ty_cd,
        r.rfd_rsn_cd,
        r.refund_restocked,
        r.credit_note_of_receipt_id,
        r.payment_method,
        r.capture_mode,
        r.c2b_trans_id,
        r.payment_provider,
        r.payment_reference,
        r.bank_rail,
        r.bank_account_id,
        r.settlement_status,
        r.cash_amount_minor,
        r.mpesa_amount_minor,
        r.card_amount_minor,
        r.wallet_amount_minor,
        r.bank_amount_minor,
        r.discount_amount_minor,
        r.taxable_amount_minor,
        r.tax_amount_minor,
        r.total_minor,
        r.profit_minor,
        r.customer_name,
        r.customer_phone,
        r.customer_kra_pin,
        r.paid,
        r.credit_due_date,
        r.credit_paid_amount_minor,
        r.credit_settled_at,
        r.credit_payments_json,
        r.cashier_id,
        r.cashier_name,
        r.note,
        r.etims_json,
        r.rev,
        r.updated_at,
        r.deleted_at
      );
  }

  if (table === 'vendor_sale_lines') {
    const r = normRow as NormalizedSaleLineRow;
    return db
      .prepare(
        `INSERT INTO vendor_sale_lines (
          business_id, id, sale_id, legal_entity_id, branch_id, sku_id, sku_name, image_url, qty,
          unit_price_minor, catalog_unit_price_minor, discount_amount_minor, cost_price_minor,
          tax_ty_cd, taxable_amount_minor, tax_amount_minor, total_minor, profit_minor,
          credit_note_of_sale_id, rev, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, id) DO UPDATE SET
          sale_id = excluded.sale_id,
          legal_entity_id = COALESCE(excluded.legal_entity_id, vendor_sale_lines.legal_entity_id),
          branch_id = excluded.branch_id,
          sku_id = excluded.sku_id,
          sku_name = excluded.sku_name,
          image_url = excluded.image_url,
          qty = excluded.qty,
          unit_price_minor = excluded.unit_price_minor,
          catalog_unit_price_minor = excluded.catalog_unit_price_minor,
          discount_amount_minor = excluded.discount_amount_minor,
          cost_price_minor = excluded.cost_price_minor,
          tax_ty_cd = excluded.tax_ty_cd,
          taxable_amount_minor = excluded.taxable_amount_minor,
          tax_amount_minor = excluded.tax_amount_minor,
          total_minor = excluded.total_minor,
          profit_minor = excluded.profit_minor,
          credit_note_of_sale_id = excluded.credit_note_of_sale_id,
          rev = excluded.rev,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .bind(
        r.business_id,
        r.id,
        r.sale_id,
        r.legal_entity_id ?? null,
        r.branch_id,
        r.sku_id,
        r.sku_name,
        r.image_url,
        r.qty,
        r.unit_price_minor,
        r.catalog_unit_price_minor,
        r.discount_amount_minor,
        r.cost_price_minor,
        r.tax_ty_cd,
        r.taxable_amount_minor,
        r.tax_amount_minor,
        r.total_minor,
        r.profit_minor,
        r.credit_note_of_sale_id,
        r.rev,
        r.updated_at,
        r.deleted_at
      );
  }

  if (table === 'vendor_restocks') {
    const r = normRow as NormalizedRestockRow;
    return db
      .prepare(
        `INSERT INTO vendor_restocks (
          business_id, id, branch_id, supplier, supplier_kra_pin, etims_cu_invc_no,
          b2b_order_id, po_number, expense_mode, payment_status, paid, vat_eligible,
          input_vat_amount_minor, total_cost_minor, restock_date, note,
          verified_by, verified_at, rev, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, id) DO UPDATE SET
          branch_id = excluded.branch_id,
          supplier = excluded.supplier,
          supplier_kra_pin = excluded.supplier_kra_pin,
          etims_cu_invc_no = excluded.etims_cu_invc_no,
          b2b_order_id = excluded.b2b_order_id,
          po_number = excluded.po_number,
          expense_mode = excluded.expense_mode,
          payment_status = excluded.payment_status,
          paid = excluded.paid,
          vat_eligible = excluded.vat_eligible,
          input_vat_amount_minor = excluded.input_vat_amount_minor,
          total_cost_minor = excluded.total_cost_minor,
          restock_date = excluded.restock_date,
          note = excluded.note,
          verified_by = excluded.verified_by,
          verified_at = excluded.verified_at,
          rev = excluded.rev,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .bind(
        r.business_id,
        r.id,
        r.branch_id,
        r.supplier,
        r.supplier_kra_pin,
        r.etims_cu_invc_no,
        r.b2b_order_id,
        r.po_number,
        r.expense_mode,
        r.payment_status,
        r.paid,
        r.vat_eligible,
        r.input_vat_amount_minor,
        r.total_cost_minor,
        r.restock_date,
        r.note,
        r.verified_by,
        r.verified_at,
        r.rev,
        r.updated_at,
        r.deleted_at
      );
  }

  if (table === 'vendor_restock_lines') {
    const r = normRow as NormalizedRestockLineRow;
    return db
      .prepare(
        `INSERT INTO vendor_restock_lines (
          business_id, id, restock_id, branch_id, sku_id, item_name, category,
          qty, ordered_qty, actual_qty_received, damaged_short_qty,
          unit_cost_minor, total_cost_minor, tax_ty_cd, vat_eligible,
          input_vat_amount_minor, batch_no, expiry_date, wac_before_minor,
          wac_after_minor, short_delivery_flagged, short_delivery_resolved,
          short_delivery_note, custom_fields_json, rev, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, id) DO UPDATE SET
          restock_id = excluded.restock_id,
          branch_id = excluded.branch_id,
          sku_id = excluded.sku_id,
          item_name = excluded.item_name,
          category = excluded.category,
          qty = excluded.qty,
          ordered_qty = excluded.ordered_qty,
          actual_qty_received = excluded.actual_qty_received,
          damaged_short_qty = excluded.damaged_short_qty,
          unit_cost_minor = excluded.unit_cost_minor,
          total_cost_minor = excluded.total_cost_minor,
          tax_ty_cd = excluded.tax_ty_cd,
          vat_eligible = excluded.vat_eligible,
          input_vat_amount_minor = excluded.input_vat_amount_minor,
          batch_no = excluded.batch_no,
          expiry_date = excluded.expiry_date,
          wac_before_minor = excluded.wac_before_minor,
          wac_after_minor = excluded.wac_after_minor,
          short_delivery_flagged = excluded.short_delivery_flagged,
          short_delivery_resolved = excluded.short_delivery_resolved,
          short_delivery_note = excluded.short_delivery_note,
          custom_fields_json = excluded.custom_fields_json,
          rev = excluded.rev,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .bind(
        r.business_id,
        r.id,
        r.restock_id,
        r.branch_id,
        r.sku_id,
        r.item_name,
        r.category,
        r.qty,
        r.ordered_qty,
        r.actual_qty_received,
        r.damaged_short_qty,
        r.unit_cost_minor,
        r.total_cost_minor,
        r.tax_ty_cd,
        r.vat_eligible,
        r.input_vat_amount_minor,
        r.batch_no,
        r.expiry_date,
        r.wac_before_minor,
        r.wac_after_minor,
        r.short_delivery_flagged,
        r.short_delivery_resolved,
        r.short_delivery_note,
        r.custom_fields_json,
        r.rev,
        r.updated_at,
        r.deleted_at
      );
  }

  if (table === 'b2b_orders') {
    const r = normRow as NormalizedB2bOrderRow;
    return db
      .prepare(
        `INSERT INTO b2b_orders (
          business_id, id, direction, branch_id, order_code, po_number,
          buyer_business_id, buyer_business_name, buyer_location, buyer_phone,
          supplier_business_id, supplier_name, supplier_contact, supplier_kra_pin,
          supplier_payment_instructions, fulfillment_type, notes, linked_marketplace_order_code,
          status, payment_status, vat_eligible, etims_cu_invc_no, expected_date,
          accepted_at, supplier_modified_at, declined_at, decline_reason, completed_at,
          pos_receipt_id, pos_receipt_no, delivered_by_wholesaler_at,
          received_verified_at, received_verified_by, short_delivery_flagged,
          short_delivery_resolved, short_delivery_note, supplier_followup_status,
          supplier_followup_note, total_ordered_minor, total_received_minor,
          journal_id, created_at, rev, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, id, direction) DO UPDATE SET
          branch_id = excluded.branch_id,
          order_code = excluded.order_code,
          po_number = excluded.po_number,
          buyer_business_id = excluded.buyer_business_id,
          buyer_business_name = excluded.buyer_business_name,
          buyer_location = excluded.buyer_location,
          buyer_phone = excluded.buyer_phone,
          supplier_business_id = excluded.supplier_business_id,
          supplier_name = excluded.supplier_name,
          supplier_contact = excluded.supplier_contact,
          supplier_kra_pin = excluded.supplier_kra_pin,
          supplier_payment_instructions = excluded.supplier_payment_instructions,
          fulfillment_type = excluded.fulfillment_type,
          notes = excluded.notes,
          linked_marketplace_order_code = excluded.linked_marketplace_order_code,
          status = excluded.status,
          payment_status = excluded.payment_status,
          vat_eligible = excluded.vat_eligible,
          etims_cu_invc_no = excluded.etims_cu_invc_no,
          expected_date = excluded.expected_date,
          accepted_at = excluded.accepted_at,
          supplier_modified_at = excluded.supplier_modified_at,
          declined_at = excluded.declined_at,
          decline_reason = excluded.decline_reason,
          completed_at = excluded.completed_at,
          pos_receipt_id = excluded.pos_receipt_id,
          pos_receipt_no = excluded.pos_receipt_no,
          delivered_by_wholesaler_at = excluded.delivered_by_wholesaler_at,
          received_verified_at = excluded.received_verified_at,
          received_verified_by = excluded.received_verified_by,
          short_delivery_flagged = excluded.short_delivery_flagged,
          short_delivery_resolved = excluded.short_delivery_resolved,
          short_delivery_note = excluded.short_delivery_note,
          supplier_followup_status = excluded.supplier_followup_status,
          supplier_followup_note = excluded.supplier_followup_note,
          total_ordered_minor = excluded.total_ordered_minor,
          total_received_minor = excluded.total_received_minor,
          journal_id = excluded.journal_id,
          rev = excluded.rev,
          updated_at = excluded.updated_at,
          deleted_at = excluded.deleted_at`
      )
      .bind(
        r.business_id,
        r.id,
        r.direction,
        r.branch_id,
        r.order_code,
        r.po_number,
        r.buyer_business_id,
        r.buyer_business_name,
        r.buyer_location,
        r.buyer_phone,
        r.supplier_business_id,
        r.supplier_name,
        r.supplier_contact,
        r.supplier_kra_pin,
        r.supplier_payment_instructions,
        r.fulfillment_type,
        r.notes,
        r.linked_marketplace_order_code,
        r.status,
        r.payment_status,
        r.vat_eligible,
        r.etims_cu_invc_no,
        r.expected_date,
        r.accepted_at,
        r.supplier_modified_at,
        r.declined_at,
        r.decline_reason,
        r.completed_at,
        r.pos_receipt_id,
        r.pos_receipt_no,
        r.delivered_by_wholesaler_at,
        r.received_verified_at,
        r.received_verified_by,
        r.short_delivery_flagged,
        r.short_delivery_resolved,
        r.short_delivery_note,
        r.supplier_followup_status,
        r.supplier_followup_note,
        r.total_ordered_minor,
        r.total_received_minor,
        r.journal_id,
        r.created_at,
        r.rev,
        r.updated_at,
        r.deleted_at
      );
  }

  const r = normRow as NormalizedB2bOrderLineRow;
  return db
    .prepare(
      `INSERT INTO b2b_order_lines (
        business_id, id, order_id, direction, line_id, branch_id, sku_id, listing_id,
        item_name, brand, category, unit, units_per_case, moq, ordered_qty,
        unit_cost_minor, sell_price_minor, actual_qty_received, damaged_short_qty,
        verified_unit_cost_minor, batch_no, expiry_date, short_delivery_flagged,
        short_delivery_note, wac_before_minor, wac_after_minor, rev, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, id) DO UPDATE SET
        order_id = excluded.order_id,
        direction = excluded.direction,
        line_id = excluded.line_id,
        branch_id = excluded.branch_id,
        sku_id = excluded.sku_id,
        listing_id = excluded.listing_id,
        item_name = excluded.item_name,
        brand = excluded.brand,
        category = excluded.category,
        unit = excluded.unit,
        units_per_case = excluded.units_per_case,
        moq = excluded.moq,
        ordered_qty = excluded.ordered_qty,
        unit_cost_minor = excluded.unit_cost_minor,
        sell_price_minor = excluded.sell_price_minor,
        actual_qty_received = excluded.actual_qty_received,
        damaged_short_qty = excluded.damaged_short_qty,
        verified_unit_cost_minor = excluded.verified_unit_cost_minor,
        batch_no = excluded.batch_no,
        expiry_date = excluded.expiry_date,
        short_delivery_flagged = excluded.short_delivery_flagged,
        short_delivery_note = excluded.short_delivery_note,
        wac_before_minor = excluded.wac_before_minor,
        wac_after_minor = excluded.wac_after_minor,
        rev = excluded.rev,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at`
    )
    .bind(
      r.business_id,
      r.id,
      r.order_id,
      r.direction,
      r.line_id,
      r.branch_id,
      r.sku_id,
      r.listing_id,
      r.item_name,
      r.brand,
      r.category,
      r.unit,
      r.units_per_case,
      r.moq,
      r.ordered_qty,
      r.unit_cost_minor,
      r.sell_price_minor,
      r.actual_qty_received,
      r.damaged_short_qty,
      r.verified_unit_cost_minor,
      r.batch_no,
      r.expiry_date,
      r.short_delivery_flagged,
      r.short_delivery_note,
      r.wac_before_minor,
      r.wac_after_minor,
      r.rev,
      r.updated_at,
      r.deleted_at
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

type SyncSaleLineWithCategoryRow = NormalizedSaleLineRow & {
  sku_category?: string;
};

async function postFinancialJournalsForPush(opts: {
  db: Env['DB'];
  businessId: string;
  legalEntityId?: string;
  branchLegalEntityMap?: Record<string, string>;
  createdBy: string;
  saleIds: Set<string>;
  restockIds: Set<string>;
  saleHeadersMap: Map<string, NormalizedSaleRow>;
  saleLinesMap: Map<string, SyncSaleLineWithCategoryRow[]>;
  restockHeadersMap: Map<string, NormalizedRestockRow>;
  restockLinesMap: Map<string, NormalizedRestockLineRow[]>;
  checkedOpenPeriods?: Set<string>;
}): Promise<string[]> {
  if (opts.saleIds.size === 0 && opts.restockIds.size === 0) {
    return [];
  }

  const { coaByCode, coa, systemRoles, businessType } = await ensureBusinessCoa(
    opts.db,
    opts.businessId
  );

  const candidateEntries: JournalEntryRecord[] = [];

  for (const saleId of opts.saleIds) {
    const header = opts.saleHeadersMap.get(saleId);
    const lines = opts.saleLinesMap.get(saleId);
    if (!header || !lines || lines.length === 0) continue;

    const { entry } = buildSalePostingFromNormalizedRows({
      journalId: `j_sync_sale_${saleId}`,
      businessId: opts.businessId,
      legalEntityId:
        header.legal_entity_id ||
        opts.branchLegalEntityMap?.[header.branch_id] ||
        opts.legalEntityId,
      businessType,
      saleHeader: header,
      saleLines: lines,
      createdBy: opts.createdBy,
      systemRoles,
      coa,
    });
    if (entry) candidateEntries.push(entry);
  }

  for (const restockId of opts.restockIds) {
    const header = opts.restockHeadersMap.get(restockId);
    const lines = opts.restockLinesMap.get(restockId);
    if (!header || !lines || lines.length === 0) continue;

    const { entry } = buildRestockPostingFromNormalizedRows({
      journalId: `j_sync_rst_${restockId}`,
      businessId: opts.businessId,
      legalEntityId: opts.branchLegalEntityMap?.[header.branch_id] || opts.legalEntityId,
      restockHeader: header,
      restockLines: lines,
      createdBy: opts.createdBy,
      systemRoles,
      coa,
    });
    if (entry) candidateEntries.push(entry);
  }

  if (candidateEntries.length === 0) {
    return [];
  }

  // Batch-check existing journal_entries (avoid N+1 per-entry SELECT)
  const existingIds = new Set<string>();
  const existingIdemKeys = new Set<string>();
  const existingSources = new Set<string>();
  const SYNC_IN_CHUNK_SIZE = 25;
  for (let i = 0; i < candidateEntries.length; i += SYNC_IN_CHUNK_SIZE) {
    const chunk = candidateEntries.slice(i, i + SYNC_IN_CHUNK_SIZE);
    const entryIds = chunk.map((e) => e.id);
    const sourceIds = Array.from(
      new Set(chunk.map((e) => e.source_id).filter((v): v is string => Boolean(v)))
    );
    const idPlaceholders = entryIds.map(() => '?').join(', ');
    let sql = `SELECT id, idempotency_key, source_type, source_id FROM journal_entries WHERE business_id = ? AND (id IN (${idPlaceholders}) OR idempotency_key IN (${idPlaceholders})`;
    const params: unknown[] = [opts.businessId, ...entryIds, ...entryIds];
    if (sourceIds.length > 0) {
      const srcPlaceholders = sourceIds.map(() => '?').join(', ');
      sql += ` OR source_id IN (${srcPlaceholders})`;
      params.push(...sourceIds);
    }
    sql += ')';
    const existingRes = await opts.db
      .prepare(sql)
      .bind(...params)
      .all<{
        id: string;
        idempotency_key: string | null;
        source_type: string | null;
        source_id: string | null;
      }>()
      .catch(() => ({ results: [] }));
    for (const r of existingRes.results || []) {
      if (r.id) existingIds.add(r.id);
      if (r.idempotency_key) existingIdemKeys.add(r.idempotency_key);
      if (r.source_type && r.source_id) {
        existingSources.add(`${r.source_type}:${r.source_id}`);
      }
    }
  }

  const openPeriods = new Set<string>(opts.checkedOpenPeriods || []);
  const periodGuard = await createAccountingPeriodGuard(
    opts.db,
    opts.businessId,
    candidateEntries
      .filter((entry) => {
        const sourceKey = entry.source_id
          ? `${entry.source_type}:${entry.source_id}`
          : null;
        return !(
          existingIds.has(entry.id) ||
          existingIdemKeys.has(entry.id) ||
          (sourceKey && existingSources.has(sourceKey))
        );
      })
      .map((entry) => entry.period_ym || periodYmFromDate(entry.entry_date))
      .filter((periodYm) => !openPeriods.has(periodYm))
  );
  const stmts: D1Statement[] = [];
  const postedIds: string[] = [];

  for (const entry of candidateEntries) {
    const sourceKey = entry.source_id
      ? `${entry.source_type}:${entry.source_id}`
      : null;
    if (
      existingIds.has(entry.id) ||
      existingIdemKeys.has(entry.id) ||
      (sourceKey && existingSources.has(sourceKey))
    ) {
      continue;
    }

    const periodYm = entry.period_ym || periodYmFromDate(entry.entry_date);
    if (!openPeriods.has(periodYm)) {
      await periodGuard.assertOpen(periodYm);
      openPeriods.add(periodYm);
    }

    const prepared = prepareBalancedJournalRecordStatements(opts.db, entry, coaByCode);
    stmts.push(...prepared.statements);
    postedIds.push(entry.id);
    existingIds.add(entry.id);
    if (sourceKey) existingSources.add(sourceKey);
  }

  await executeD1Batches(opts.db, stmts);
  return postedIds;
}

export const businessSyncModule: WorkerModule = {
  name: 'business_sync',
  register(router) {
    router.get('/api/v2/business/sync', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync:read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const sinceRevRaw = url.searchParams.get('since_rev');
      const sinceRevParsed =
        sinceRevRaw === null || sinceRevRaw.trim() === ''
          ? 0
          : Number(sinceRevRaw);
      if (!Number.isInteger(sinceRevParsed) || sinceRevParsed < 0) {
        throw new GuardError(
          400,
          'INVALID_SINCE_REV',
          'since_rev must be a non-negative integer.'
        );
      }

      let requestedTables: SyncTableName[];
      try {
        requestedTables = parseRequestedTables(url.searchParams.get('tables'));
      } catch (err) {
        throw new GuardError(
          400,
          'INVALID_TABLES',
          err instanceof Error ? err.message : 'Invalid tables parameter.'
        );
      }

      const limitRaw = url.searchParams.get('limit');
      const parsedLimit =
        limitRaw === null || limitRaw.trim() === ''
          ? DEFAULT_SYNC_PAGE_LIMIT
          : Number(limitRaw);
      if (!Number.isInteger(parsedLimit) || parsedLimit < 1) {
        throw new GuardError(
          400,
          'INVALID_LIMIT',
          'limit must be a positive integer.'
        );
      }
      const pageLimit = Math.min(MAX_SYNC_PAGE_LIMIT, parsedLimit);

      const cursorRaw = url.searchParams.get('cursor');
      const cursor = decodeSyncCursor(cursorRaw);
      if (cursorRaw && cursorRaw.trim() && !cursor) {
        throw new GuardError(400, 'INVALID_CURSOR', 'Malformed sync cursor.');
      }

      const vsMeta = await env.DB.prepare(
        'SELECT uid, state_mode, sync_rev, updated FROM vendor_states WHERE uid = ? LIMIT 1'
      )
        .bind(businessId)
        .first<VendorStateMetaRow>();

      const changes: Partial<Record<SyncTableName, Record<string, unknown>[]>> = {};
      for (const tbl of requestedTables) {
        changes[tbl] = [];
      }

      if (!vsMeta) {
        return jsonResponse({
          ok: true,
          business_id: businessId,
          state_mode: 'json',
          since_rev: sinceRevParsed,
          sync_rev: 0,
          limit: pageLimit,
          count: 0,
          has_more: false,
          next_cursor: null,
          changes,
        });
      }

      const startIdx =
        cursor && cursor.tableIndex < requestedTables.length
          ? cursor.tableIndex
          : 0;
      let remaining = pageLimit;
      let totalCount = 0;
      let hasMore = false;
      let nextCursor: string | null = null;

      for (let i = startIdx; i < requestedTables.length; i += 1) {
        if (remaining <= 0) break;
        const table = requestedTables[i];
        const rows = await queryTableDelta({
          db: env.DB,
          businessId,
          table,
          sinceRev: sinceRevParsed,
          cursor,
          useCursor: Boolean(cursor && i === cursor.tableIndex),
          limit: remaining,
        });
        changes[table] = rows;
        totalCount += rows.length;
        remaining -= rows.length;

        if (remaining === 0 && rows.length > 0) {
          const lastRow = rows[rows.length - 1];
          hasMore = true;
          nextCursor = encodeSyncCursor({
            tableIndex: i,
            rev: Number(lastRow.rev || sinceRevParsed),
            key: cursorKeyFromDbRow(table, lastRow),
          });
          break;
        }
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        state_mode: vsMeta.state_mode || 'json',
        since_rev: sinceRevParsed,
        sync_rev: Number(vsMeta.sync_rev || 1),
        limit: pageLimit,
        count: totalCount,
        has_more: hasMore,
        next_cursor: nextCursor,
        changes,
      });
    });

    router.post('/api/v2/business/push', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.write');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);

      if (!Array.isArray(body.mutations)) {
        throw new GuardError(
          400,
          'INVALID_MUTATIONS',
          'mutations must be an array.'
        );
      }
      if (body.mutations.length > MAX_PUSH_MUTATIONS) {
        throw new GuardError(
          400,
          'BATCH_TOO_LARGE',
          `Push batch exceeds maximum of ${MAX_PUSH_MUTATIONS} mutations.`
        );
      }

      const vsMeta = await env.DB.prepare(
        'SELECT uid, state_mode, sync_rev, updated FROM vendor_states WHERE uid = ? LIMIT 1'
      )
        .bind(businessId)
        .first<VendorStateMetaRow>();

      if (!vsMeta) {
        throw new GuardError(
          404,
          'BUSINESS_NOT_FOUND',
          'Business vendor_states record not found.'
        );
      }

      const stateMode: VendorStateMode = vsMeta.state_mode || 'json';
      if (stateMode === 'json') {
        throw new GuardError(
          409,
          'STATE_MODE_JSON',
          "Business state_mode is 'json'; switch to 'dual' or 'tables' before pushing normalized mutations."
        );
      }

      if (body.mutations.length === 0) {
        return jsonResponse({
          ok: true,
          business_id: businessId,
          state_mode: stateMode,
          sync_rev: Number(vsMeta.sync_rev || 1),
          applied: [],
          conflicts: [],
          journal_ids: [],
        });
      }

      const mutations: PushMutationInput[] = [];
      for (let i = 0; i < body.mutations.length; i += 1) {
        const rawMut = body.mutations[i];
        if (!rawMut || typeof rawMut !== 'object' || Array.isArray(rawMut)) {
          throw new GuardError(
            400,
            'INVALID_MUTATION',
            `Mutation at index ${i} must be an object.`
          );
        }
        const m = rawMut as Record<string, unknown>;
        const idempotencyKey =
          typeof m.idempotency_key === 'string'
            ? m.idempotency_key.trim().slice(0, 128)
            : '';
        if (!idempotencyKey) {
          throw new GuardError(
            400,
            'MISSING_IDEMPOTENCY_KEY',
            `Mutation at index ${i} requires idempotency_key.`
          );
        }
        const tableRaw = typeof m.table === 'string' ? m.table.trim() : '';
        if (!isSyncTableName(tableRaw)) {
          throw new GuardError(
            400,
            'INVALID_TABLE',
            `Mutation at index ${i} has invalid table '${tableRaw}'.`
          );
        }
        const opRaw = typeof m.op === 'string' ? m.op.trim() : 'upsert';
        if (opRaw !== 'upsert' && opRaw !== 'delete') {
          throw new GuardError(
            400,
            'INVALID_OP',
            `Mutation at index ${i} has invalid op '${opRaw}'.`
          );
        }
        if (!m.row || typeof m.row !== 'object' || Array.isArray(m.row)) {
          throw new GuardError(
            400,
            'INVALID_ROW',
            `Mutation at index ${i} requires a row object.`
          );
        }
        const rowObj = m.row as Record<string, unknown>;
        assertMutationAllowed(ctx, tableRaw, opRaw, rowObj);

        const revVal =
          m.rev === null || m.rev === undefined || m.rev === ''
            ? null
            : Math.trunc(Number(m.rev));
        if (revVal !== null && (!Number.isFinite(revVal) || revVal < 0)) {
          throw new GuardError(
            400,
            'INVALID_REV',
            `Mutation at index ${i} has invalid rev.`
          );
        }

        mutations.push({
          idempotency_key: idempotencyKey,
          table: tableRaw,
          op: opRaw,
          rev: revVal,
          row: rowObj,
        });
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const uniqueKeys = Array.from(new Set(mutations.map((m) => m.idempotency_key)));
      const keyPlaceholders = uniqueKeys.map(() => '?').join(', ');
      const existingIdemRes = await env.DB.prepare(
        `SELECT idempotency_key, result_json, expires_at
         FROM sync_idempotency
         WHERE business_id = ? AND idempotency_key IN (${keyPlaceholders}) AND expires_at > ?
         LIMIT ${MAX_PUSH_MUTATIONS}`
      )
        .bind(businessId, ...uniqueKeys, nowSec)
        .all<IdempotencyRow>();

      const idemMap = new Map<string, PushAppliedDetail>();
      for (const row of existingIdemRes.results || []) {
        try {
          const parsed = JSON.parse(row.result_json) as PushAppliedDetail;
          idemMap.set(row.idempotency_key, parsed);
        } catch {
          // ignore malformed cached entry
        }
      }

      const applied: PushAppliedDetail[] = [];
      const conflicts: PushConflictDetail[] = [];
      const pendingEntries: Array<{ index: number; mut: PushMutationInput; key: string }> = [];
      const seenIdemInBatch = new Set<string>();

      for (let i = 0; i < mutations.length; i += 1) {
        const mut = mutations[i];
        const key = rowKeyForTable(mut.table, mut.row);
        if (seenIdemInBatch.has(mut.idempotency_key)) {
          conflicts.push({
            index: i,
            idempotency_key: mut.idempotency_key,
            table: mut.table,
            key,
            reason: 'DUPLICATE_IN_BATCH',
            expected_rev: mut.rev,
            server_rev: null,
            server_row: null,
          });
          continue;
        }
        seenIdemInBatch.add(mut.idempotency_key);

        const replay = idemMap.get(mut.idempotency_key);
        if (replay) {
          applied.push({
            ...replay,
            index: i,
            idempotent_replay: true,
          });
          continue;
        }
        pendingEntries.push({ index: i, mut, key });
      }

      const serverRowsByTable = new Map<
        SyncTableName,
        Map<string, Record<string, unknown>>
      >();
      const rowsByTable = new Map<SyncTableName, Record<string, unknown>[]>();
      for (const entry of pendingEntries) {
        const list = rowsByTable.get(entry.mut.table) || [];
        list.push(entry.mut.row);
        rowsByTable.set(entry.mut.table, list);
      }

      await Promise.all(
        Array.from(rowsByTable.entries()).map(async ([table, rawRows]) => {
          const map = await fetchExistingServerRowsForTable(
            env.DB,
            businessId,
            table,
            rawRows
          );
          serverRowsByTable.set(table, map);
        })
      );

      const currentSyncRev = Number(vsMeta.sync_rev || 1);
      const nextRev = currentSyncRev + 1;
      const nowIso = new Date().toISOString();
      const expiresAt = nowSec + IDEMPOTENCY_TTL_SEC;

      // Collect parent branch ownership for child line tables (in-batch + batched DB fallback)
      const saleParentBranch = new Map<string, string>();
      const restockParentBranch = new Map<string, string>();
      const b2bParentBranch = new Map<string, string>();
      const existingSalesServerMap = serverRowsByTable.get('vendor_sales');
      const existingRestocksServerMap = serverRowsByTable.get('vendor_restocks');
      const existingB2bServerMap = serverRowsByTable.get('b2b_orders');
      const fallbackBranch = ctx.branch_ids[0] || 'main';

      for (const entry of pendingEntries) {
        const { mut, key } = entry;
        if (mut.op !== 'upsert') continue;
        if (mut.table === 'vendor_sales') {
          const srv = existingSalesServerMap?.get(key);
          const br =
            (typeof mut.row.branch_id === 'string' && mut.row.branch_id.trim()) ||
            (typeof srv?.branch_id === 'string' && srv.branch_id.trim()) ||
            fallbackBranch;
          saleParentBranch.set(key, br);
        } else if (mut.table === 'vendor_restocks') {
          const srv = existingRestocksServerMap?.get(key);
          const br =
            (typeof mut.row.branch_id === 'string' && mut.row.branch_id.trim()) ||
            (typeof srv?.branch_id === 'string' && srv.branch_id.trim()) ||
            fallbackBranch;
          restockParentBranch.set(key, br);
        } else if (mut.table === 'b2b_orders') {
          const srv = existingB2bServerMap?.get(key);
          const br =
            (typeof mut.row.branch_id === 'string' && mut.row.branch_id.trim()) ||
            (typeof srv?.branch_id === 'string' && srv.branch_id.trim()) ||
            fallbackBranch;
          b2bParentBranch.set(key, br);
        }
      }

      const missingSaleParentIds = Array.from(
        new Set(
          pendingEntries
            .filter((e) => e.mut.op === 'upsert' && e.mut.table === 'vendor_sale_lines')
            .map((e) => (typeof e.mut.row.sale_id === 'string' ? e.mut.row.sale_id.trim() : ''))
            .filter((id) => Boolean(id) && !saleParentBranch.has(id))
        )
      );
      const missingRestockParentIds = Array.from(
        new Set(
          pendingEntries
            .filter((e) => e.mut.op === 'upsert' && e.mut.table === 'vendor_restock_lines')
            .map((e) =>
              typeof e.mut.row.restock_id === 'string'
                ? e.mut.row.restock_id.trim()
                : typeof e.mut.row.id === 'string'
                  ? e.mut.row.id.trim()
                  : ''
            )
            .filter((id) => Boolean(id) && !restockParentBranch.has(id))
        )
      );
      const missingB2bParentIds = Array.from(
        new Set(
          pendingEntries
            .filter((e) => e.mut.op === 'upsert' && e.mut.table === 'b2b_order_lines')
            .map((e) => (typeof e.mut.row.order_id === 'string' ? e.mut.row.order_id.trim() : ''))
            .filter((id) => {
              if (!id) return false;
              return !b2bParentBranch.has(`${id}\u0000OUTGOING`) && !b2bParentBranch.has(`${id}\u0000INCOMING`);
            })
        )
      );

      await Promise.all([
        missingSaleParentIds.length > 0
          ? (async () => {
              for (let i = 0; i < missingSaleParentIds.length; i += 50) {
                const chunk = missingSaleParentIds.slice(i, i + 50);
                const ph = chunk.map(() => '?').join(', ');
                const res = await env.DB.prepare(
                  `SELECT id, branch_id FROM vendor_sales WHERE business_id = ? AND id IN (${ph})`
                )
                  .bind(businessId, ...chunk)
                  .all<{ id: string; branch_id: string }>();
                for (const r of res.results || []) {
                  saleParentBranch.set(r.id, r.branch_id || 'main');
                }
              }
            })()
          : Promise.resolve(),
        missingRestockParentIds.length > 0
          ? (async () => {
              for (let i = 0; i < missingRestockParentIds.length; i += 50) {
                const chunk = missingRestockParentIds.slice(i, i + 50);
                const ph = chunk.map(() => '?').join(', ');
                const res = await env.DB.prepare(
                  `SELECT id, branch_id FROM vendor_restocks WHERE business_id = ? AND id IN (${ph})`
                )
                  .bind(businessId, ...chunk)
                  .all<{ id: string; branch_id: string }>();
                for (const r of res.results || []) {
                  restockParentBranch.set(r.id, r.branch_id || 'main');
                }
              }
            })()
          : Promise.resolve(),
        missingB2bParentIds.length > 0
          ? (async () => {
              for (let i = 0; i < missingB2bParentIds.length; i += 50) {
                const chunk = missingB2bParentIds.slice(i, i + 50);
                const ph = chunk.map(() => '?').join(', ');
                const res = await env.DB.prepare(
                  `SELECT id, direction, branch_id FROM b2b_orders WHERE business_id = ? AND id IN (${ph})`
                )
                  .bind(businessId, ...chunk)
                  .all<{ id: string; direction: string; branch_id: string }>();
                for (const r of res.results || []) {
                  b2bParentBranch.set(`${r.id}\u0000${r.direction || 'OUTGOING'}`, r.branch_id || 'main');
                }
              }
            })()
          : Promise.resolve(),
      ]);

      const writesToApply: Array<{
        index: number;
        mut: PushMutationInput;
        key: string;
        normRow: AnyNormalizedRow;
        appliedDetail: PushAppliedDetail;
      }> = [];
      const seenTargetKeysInBatch = new Set<string>();

      for (const entry of pendingEntries) {
        const { index, mut, key } = entry;
        const tableServerMap = serverRowsByTable.get(mut.table);
        const serverRow = tableServerMap?.get(key) || null;
        const targetCompositeKey = `${mut.table}:${key}`;

        if (!key) {
          conflicts.push({
            index,
            idempotency_key: mut.idempotency_key,
            table: mut.table,
            key: '',
            reason: 'INVALID_ROW',
            expected_rev: mut.rev,
            server_rev: serverRow ? Number(serverRow.rev || 0) : null,
            server_row: serverRow,
          });
          continue;
        }

        if (serverRow && typeof serverRow.branch_id === 'string' && serverRow.branch_id.trim()) {
          const existingBranch = resolveTenantBranchId(ctx, serverRow.branch_id);
          assertMutationAllowed(ctx, mut.table, mut.op, {
            ...mut.row,
            branch_id: existingBranch,
          });
          if (
            typeof mut.row.branch_id === 'string' &&
            mut.row.branch_id.trim() &&
            mut.row.branch_id.trim() !== existingBranch
          ) {
            throw new GuardError(
              403,
              'FORBIDDEN',
              'Cannot move an existing record to a different branch.'
            );
          }
        }

        let effectiveRowForNorm = mut.row;
        if (
          mut.op === 'upsert' &&
          (mut.table === 'vendor_sale_lines' ||
            mut.table === 'vendor_restock_lines' ||
            mut.table === 'b2b_order_lines')
        ) {
          let parentBranch: string | undefined;
          if (mut.table === 'vendor_sale_lines') {
            const saleId = typeof mut.row.sale_id === 'string' ? mut.row.sale_id.trim() : '';
            parentBranch = saleId ? saleParentBranch.get(saleId) : undefined;
          } else if (mut.table === 'vendor_restock_lines') {
            const restockId =
              typeof mut.row.restock_id === 'string'
                ? mut.row.restock_id.trim()
                : typeof mut.row.id === 'string'
                  ? mut.row.id.trim()
                  : '';
            parentBranch = restockId ? restockParentBranch.get(restockId) : undefined;
          } else {
            const orderId = typeof mut.row.order_id === 'string' ? mut.row.order_id.trim() : '';
            const dir =
              String(mut.row.direction || 'OUTGOING').trim().toUpperCase() === 'INCOMING'
                ? 'INCOMING'
                : 'OUTGOING';
            parentBranch = orderId ? b2bParentBranch.get(`${orderId}\u0000${dir}`) : undefined;
          }
          if (!parentBranch) {
            throw new GuardError(
              404,
              'PARENT_NOT_FOUND',
              `Parent record for ${mut.table} not found for this business.`
            );
          }
          const verifiedParentBranch = resolveTenantBranchId(ctx, parentBranch);
          assertMutationAllowed(ctx, mut.table, mut.op, {
            ...mut.row,
            branch_id: verifiedParentBranch,
          });
          if (
            typeof mut.row.branch_id === 'string' &&
            mut.row.branch_id.trim() &&
            mut.row.branch_id.trim() !== verifiedParentBranch
          ) {
            throw new GuardError(
              403,
              'FORBIDDEN',
              'Child line branch_id must match parent branch_id.'
            );
          }
          if (!(typeof mut.row.branch_id === 'string' && mut.row.branch_id.trim())) {
            effectiveRowForNorm = { ...mut.row, branch_id: verifiedParentBranch };
          }
        }

        if (seenTargetKeysInBatch.has(targetCompositeKey)) {
          conflicts.push({
            index,
            idempotency_key: mut.idempotency_key,
            table: mut.table,
            key,
            reason: 'DUPLICATE_IN_BATCH',
            expected_rev: mut.rev,
            server_rev: serverRow ? Number(serverRow.rev || 0) : null,
            server_row: serverRow,
          });
          continue;
        }

        const revConflict = checkMutationConflict({
          index,
          mutation: mut,
          key,
          serverRow,
        });
        if (revConflict) {
          conflicts.push(revConflict);
          continue;
        }

        let normRow: AnyNormalizedRow;
        try {
          normRow = normalizePushRow({
            table: mut.table,
            businessId,
            allowedBranchIds: ctx.branch_ids,
            rawRow:
              mut.table === 'vendor_sales' || mut.table === 'vendor_sale_lines'
                ? {
                    ...effectiveRowForNorm,
                    legal_entity_id:
                      effectiveRowForNorm.legal_entity_id ||
                      ctx.branch_legal_entity_map[
                        typeof effectiveRowForNorm.branch_id === 'string' &&
                        effectiveRowForNorm.branch_id.trim()
                          ? effectiveRowForNorm.branch_id.trim()
                          : ctx.branch_ids[0] || 'main'
                      ] ||
                      ctx.legal_entity_id,
                  }
                : effectiveRowForNorm,
            nextRev,
            nowIso,
            isDelete: mut.op === 'delete',
            existingServerRow: serverRow,
          }).row;
        } catch {
          conflicts.push({
            index,
            idempotency_key: mut.idempotency_key,
            table: mut.table,
            key,
            reason: 'INVALID_ROW',
            expected_rev: mut.rev,
            server_rev: serverRow ? Number(serverRow.rev || 0) : null,
            server_row: serverRow,
          });
          continue;
        }

        seenTargetKeysInBatch.add(targetCompositeKey);
        const detail: PushAppliedDetail = {
          index,
          idempotency_key: mut.idempotency_key,
          table: mut.table,
          key,
          op: mut.op,
          rev: nextRev,
          updated_at: nowIso,
        };
        writesToApply.push({
          index,
          mut,
          key,
          normRow,
          appliedDetail: detail,
        });
      }

      let finalSyncRev = currentSyncRev;
      let journalIds: string[] = [];

      if (writesToApply.length > 0) {
        const pushPeriods = new Set<string>();
        for (const w of writesToApply) {
          if (w.mut.op !== 'upsert') continue;
          if (w.mut.table === 'vendor_sales') {
            const d = (w.normRow as NormalizedSaleRow).sale_date;
            if (d) pushPeriods.add(periodYmFromDate(d));
          } else if (w.mut.table === 'vendor_restocks') {
            const d = (w.normRow as NormalizedRestockRow).restock_date;
            if (d) pushPeriods.add(periodYmFromDate(d));
          }
        }
        const periodGuard = await createAccountingPeriodGuard(
          env.DB,
          businessId,
          [...pushPeriods]
        );
        for (const pYm of pushPeriods) {
          await periodGuard.assertOpen(pYm);
        }

        if (stateMode === 'dual') {
          const blobRow = await env.DB.prepare(
            'SELECT payload, sync_rev FROM vendor_states WHERE uid = ? LIMIT 1'
          )
            .bind(businessId)
            .first<{ payload: string; sync_rev: number }>();
          if (!blobRow || Number(blobRow.sync_rev || 1) !== currentSyncRev) {
            throw new GuardError(
              409,
              'CONCURRENT_WRITE',
              'Concurrent business state update detected; please retry push.'
            );
          }

          let decodedState: VendorStateBlobInput;
          try {
            decodedState = decodeVendorPayload(blobRow.payload);
          } catch {
            throw new GuardError(
              422,
              'CORRUPT_VENDOR_STATE',
              'Failed to decode vendor_states payload during dual write.'
            );
          }

          for (const w of writesToApply) {
            applyNormalizedMutationToBlob(
              decodedState,
              w.mut.table,
              w.mut.op,
              w.normRow
            );
          }
          (decodedState as VendorStateBlobInput & { updated?: string }).updated = nowIso;
          const nextPayload = encodeVendorPayload(decodedState);

          const casRow = await env.DB.prepare(
            `UPDATE vendor_states
             SET payload = ?, updated = ?, sync_rev = ?
             WHERE uid = ? AND sync_rev = ?
             RETURNING sync_rev`
          )
            .bind(nextPayload, nowIso, nextRev, businessId, currentSyncRev)
            .first<{ sync_rev: number }>();
          if (!casRow) {
            throw new GuardError(
              409,
              'CONCURRENT_WRITE',
              'Concurrent business state update detected; please retry push.'
            );
          }
        } else {
          const casRow = await env.DB.prepare(
            `UPDATE vendor_states
             SET updated = ?, sync_rev = ?
             WHERE uid = ? AND sync_rev = ?
             RETURNING sync_rev`
          )
            .bind(nowIso, nextRev, businessId, currentSyncRev)
            .first<{ sync_rev: number }>();
          if (!casRow) {
            throw new GuardError(
              409,
              'CONCURRENT_WRITE',
              'Concurrent business state update detected; please retry push.'
            );
          }
        }

        finalSyncRev = nextRev;
        const batchStatements: D1Statement[] = [];
        for (const w of writesToApply) {
          batchStatements.push(
            buildNormalizedUpsertStatement(env.DB, w.mut.table, w.normRow)
          );
          batchStatements.push(
            env.DB.prepare(
              `INSERT INTO sync_idempotency (
                business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
                status = excluded.status,
                result_json = excluded.result_json,
                expires_at = excluded.expires_at`
            ).bind(
              businessId,
              w.mut.idempotency_key,
              w.mut.table,
              w.key,
              'applied',
              JSON.stringify(w.appliedDetail),
              nowIso,
              expiresAt
            )
          );
          applied.push(w.appliedDetail);
        }

        await executeD1Batches(env.DB, batchStatements);

        const pushedSaleIds = new Set<string>();
        const pushedRestockIds = new Set<string>();
        const saleHeadersMap = new Map<string, NormalizedSaleRow>();
        const saleLinesMap = new Map<string, SyncSaleLineWithCategoryRow[]>();
        const restockHeadersMap = new Map<string, NormalizedRestockRow>();
        const restockLinesMap = new Map<string, NormalizedRestockLineRow[]>();

        for (const w of writesToApply) {
          if (w.mut.op !== 'upsert') continue;
          if (w.mut.table === 'vendor_sales') {
            const saleHdr = w.normRow as NormalizedSaleRow;
            pushedSaleIds.add(saleHdr.id);
            saleHeadersMap.set(saleHdr.id, saleHdr);
          } else if (w.mut.table === 'vendor_sale_lines') {
            pushedSaleIds.add((w.normRow as NormalizedSaleLineRow).sale_id);
          } else if (w.mut.table === 'vendor_restocks') {
            const rstHdr = w.normRow as NormalizedRestockRow;
            pushedRestockIds.add(rstHdr.id);
            restockHeadersMap.set(rstHdr.id, rstHdr);
          } else if (w.mut.table === 'vendor_restock_lines') {
            pushedRestockIds.add((w.normRow as NormalizedRestockLineRow).restock_id);
          }
        }

        const SYNC_IN_CHUNK_SIZE = 50;
        const allSaleIds = Array.from(pushedSaleIds);
        const missingSaleHeaderIds = allSaleIds.filter((id) => !saleHeadersMap.has(id));
        const allRestockIds = Array.from(pushedRestockIds);
        const missingRestockHeaderIds = allRestockIds.filter((id) => !restockHeadersMap.has(id));

        await Promise.all([
          (async () => {
            for (let i = 0; i < missingSaleHeaderIds.length; i += SYNC_IN_CHUNK_SIZE) {
              const chunk = missingSaleHeaderIds.slice(i, i + SYNC_IN_CHUNK_SIZE);
              const placeholders = chunk.map(() => '?').join(', ');
              const hdrRes = await env.DB.prepare(
                `SELECT business_id, id, legal_entity_id, branch_id, receipt_no, sale_uuid, channel, sale_date,
                        created_at, shift_id, rcpt_ty_cd, rfd_rsn_cd, refund_restocked,
                        credit_note_of_receipt_id, payment_method, capture_mode, c2b_trans_id,
                        payment_provider, payment_reference, bank_rail, bank_account_id, settlement_status,
                        cash_amount_minor, mpesa_amount_minor, card_amount_minor, wallet_amount_minor, bank_amount_minor,
                        discount_amount_minor, taxable_amount_minor, tax_amount_minor, total_minor, profit_minor,
                        customer_name, customer_phone, customer_kra_pin, paid, credit_due_date,
                        credit_paid_amount_minor, credit_settled_at, credit_payments_json,
                        cashier_id, cashier_name, note, etims_json, rev, updated_at, deleted_at
                 FROM vendor_sales
                 WHERE business_id = ? AND id IN (${placeholders}) AND deleted_at IS NULL`
              )
                .bind(businessId, ...chunk)
                .all<NormalizedSaleRow>();
              for (const row of hdrRes.results || []) {
                saleHeadersMap.set(row.id, row);
              }
            }
          })(),
          (async () => {
            for (let i = 0; i < allSaleIds.length; i += SYNC_IN_CHUNK_SIZE) {
              const chunk = allSaleIds.slice(i, i + SYNC_IN_CHUNK_SIZE);
              const placeholders = chunk.map(() => '?').join(', ');
              const lnsRes = await env.DB.prepare(
                `SELECT l.business_id, l.id, l.sale_id, l.legal_entity_id, l.branch_id, l.sku_id, l.sku_name,
                        l.image_url, l.qty, l.unit_price_minor, l.catalog_unit_price_minor,
                        l.discount_amount_minor, l.cost_price_minor, l.tax_ty_cd,
                        l.taxable_amount_minor, l.tax_amount_minor, l.total_minor, l.profit_minor,
                        l.credit_note_of_sale_id, l.rev, l.updated_at, l.deleted_at,
                        COALESCE(k.category, 'General') AS sku_category
                 FROM vendor_sale_lines l
                 LEFT JOIN vendor_skus k ON k.business_id = l.business_id AND k.id = l.sku_id
                 WHERE l.business_id = ? AND l.sale_id IN (${placeholders}) AND l.deleted_at IS NULL`
              )
                .bind(businessId, ...chunk)
                .all<SyncSaleLineWithCategoryRow>();
              for (const ln of lnsRes.results || []) {
                const arr = saleLinesMap.get(ln.sale_id);
                if (arr) {
                  if (arr.length < 100) arr.push(ln);
                } else {
                  saleLinesMap.set(ln.sale_id, [ln]);
                }
              }
            }
          })(),
          (async () => {
            for (let i = 0; i < missingRestockHeaderIds.length; i += SYNC_IN_CHUNK_SIZE) {
              const chunk = missingRestockHeaderIds.slice(i, i + SYNC_IN_CHUNK_SIZE);
              const placeholders = chunk.map(() => '?').join(', ');
              const hdrRes = await env.DB.prepare(
                `SELECT business_id, id, branch_id, supplier, supplier_kra_pin, etims_cu_invc_no,
                        b2b_order_id, po_number, expense_mode, payment_status, paid, vat_eligible,
                        input_vat_amount_minor, total_cost_minor, restock_date, note,
                        verified_by, verified_at, rev, updated_at, deleted_at
                 FROM vendor_restocks
                 WHERE business_id = ? AND id IN (${placeholders}) AND deleted_at IS NULL`
              )
                .bind(businessId, ...chunk)
                .all<NormalizedRestockRow>();
              for (const row of hdrRes.results || []) {
                restockHeadersMap.set(row.id, row);
              }
            }
          })(),
          (async () => {
            for (let i = 0; i < allRestockIds.length; i += SYNC_IN_CHUNK_SIZE) {
              const chunk = allRestockIds.slice(i, i + SYNC_IN_CHUNK_SIZE);
              const placeholders = chunk.map(() => '?').join(', ');
              const lnsRes = await env.DB.prepare(
                `SELECT business_id, id, restock_id, branch_id, sku_id, item_name, category, qty,
                        ordered_qty, actual_qty_received, damaged_short_qty, unit_cost_minor,
                        total_cost_minor, tax_ty_cd, vat_eligible, input_vat_amount_minor,
                        batch_no, expiry_date, wac_before_minor, wac_after_minor,
                        short_delivery_flagged, short_delivery_resolved, short_delivery_note,
                        custom_fields_json, rev, updated_at, deleted_at
                 FROM vendor_restock_lines
                 WHERE business_id = ? AND restock_id IN (${placeholders}) AND deleted_at IS NULL`
              )
                .bind(businessId, ...chunk)
                .all<NormalizedRestockLineRow>();
              for (const ln of lnsRes.results || []) {
                const arr = restockLinesMap.get(ln.restock_id);
                if (arr) {
                  if (arr.length < 100) arr.push(ln);
                } else {
                  restockLinesMap.set(ln.restock_id, [ln]);
                }
              }
            }
          })(),
        ]);

        journalIds = await postFinancialJournalsForPush({
          db: env.DB,
          businessId,
          legalEntityId: ctx.legal_entity_id,
          branchLegalEntityMap: ctx.branch_legal_entity_map,
          createdBy: ctx.username || ctx.uid,
          saleIds: pushedSaleIds,
          restockIds: pushedRestockIds,
          saleHeadersMap,
          saleLinesMap,
          restockHeadersMap,
          restockLinesMap,
          checkedOpenPeriods: pushPeriods,
        });

        const analyticsEvents: AnalyticsAggregateEventInput[] = [];

        for (const sId of pushedSaleIds) {
          const hdr = saleHeadersMap.get(sId);
          const lns = saleLinesMap.get(sId);
          if (!hdr || !lns || lns.length === 0) continue;
          const totalMinor = Math.max(0, Number(hdr.total_minor || 0));
          const method = String(hdr.payment_method || 'cash').toLowerCase();
          const splitSum =
            Number(hdr.cash_amount_minor || 0) +
            Number(hdr.mpesa_amount_minor || 0) +
            Number(hdr.card_amount_minor || 0) +
            Number(hdr.wallet_amount_minor || 0) +
            Number(hdr.bank_amount_minor || 0);
          analyticsEvents.push({
            event_type: 'SALE_POSTED',
            event_id: hdr.id,
            business_id: businessId,
            branch_id: hdr.branch_id || 'main',
            business_date: hdr.sale_date,
            lines: lns.map((ln) => ({
              sku_id: ln.sku_id,
              sku_name: ln.sku_name,
              category: ln.sku_category || 'General',
              qty: Number(ln.qty || 0),
              revenue_minor: Number(ln.total_minor || 0),
              cogs_minor: Math.round(Number(ln.cost_price_minor || 0) * Number(ln.qty || 0)),
              discount_minor: Number(ln.discount_amount_minor || 0),
              tax_minor: Number(ln.tax_amount_minor || 0),
              gross_profit_minor: Number(ln.profit_minor || 0),
            })),
            cash:
              splitSum > 0
                ? {
                    cash_in_minor: Number(hdr.cash_amount_minor || 0),
                    mpesa_in_minor: Number(hdr.mpesa_amount_minor || 0),
                    card_in_minor: Number(hdr.card_amount_minor || 0),
                    wallet_in_minor: Number(hdr.wallet_amount_minor || 0),
                    bank_in_minor: Number(hdr.bank_amount_minor || 0),
                    credit_issued_minor: method === 'credit' ? totalMinor : 0,
                  }
                : {
                    cash_in_minor: method === 'cash' ? totalMinor : 0,
                    mpesa_in_minor: method === 'mpesa' ? totalMinor : 0,
                    card_in_minor: method === 'card' ? totalMinor : 0,
                    wallet_in_minor: method === 'wallet' ? totalMinor : 0,
                    bank_in_minor: method === 'bank' ? totalMinor : 0,
                    credit_issued_minor: method === 'credit' ? totalMinor : 0,
                  },
          });
        }

        for (const rId of pushedRestockIds) {
          const hdr = restockHeadersMap.get(rId);
          const lns = restockLinesMap.get(rId);
          if (!hdr || !lns || lns.length === 0) continue;
          const totalCost = Math.max(0, Number(hdr.total_cost_minor || 0));
          const isPaid = Boolean(hdr.paid);
          analyticsEvents.push({
            event_type: 'RESTOCK_POSTED',
            event_id: hdr.id,
            business_id: businessId,
            branch_id: hdr.branch_id || 'main',
            business_date: hdr.restock_date,
            lines: lns.map((ln) => ({
              sku_id: ln.sku_id || ln.item_name,
              sku_name: ln.item_name,
              category: ln.category || 'General',
              qty: 0,
              restocked_qty: Number(ln.actual_qty_received || ln.qty || 0),
            })),
            cash: isPaid && totalCost > 0 ? { cash_out_minor: totalCost } : undefined,
          });
        }

        if (analyticsEvents.length > 0) {
          await enqueueAnalyticsAggregateJobsBatch(env.DB, analyticsEvents);
        }
      }

      applied.sort((a, b) => a.index - b.index);
      conflicts.sort((a, b) => a.index - b.index);

      const statusCode = conflicts.length > 0 && applied.length === 0 ? 409 : 200;
      return jsonResponse(
        {
          ok: conflicts.length === 0,
          business_id: businessId,
          state_mode: stateMode,
          sync_rev: finalSyncRev,
          applied,
          conflicts,
          journal_ids: journalIds,
        },
        statusCode
      );
    });
  },
};
