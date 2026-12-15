import { inflate } from 'pako';
import {
  normalizeVendorStateToRows,
  type NormalizedB2bOrderLineRow,
  type NormalizedB2bOrderRow,
  type NormalizedRestockLineRow,
  type NormalizedRestockRow,
  type NormalizedSaleLineRow,
  type NormalizedSaleRow,
  type NormalizedSkuRow,
  type NormalizedStockLevelRow,
  type VendorStateBlobInput,
  type VendorStateMode,
} from '../../../src/shared/migration/normalizeVendorState.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  requirePlatformAdmin,
  requireSessionIdentity,
  resolvePlatformTargetBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import type { WorkerModule } from '../registry.ts';

export const MAX_D1_BATCH_ROWS = 100;
const DEFAULT_BATCHES_PER_CALL = 10;
const MAX_BATCHES_PER_CALL = 25;
const IDEMPOTENCY_TTL_SEC = 86_400;

type MigrationPhase =
  | 'vendor_skus'
  | 'vendor_stock_levels'
  | 'vendor_sales'
  | 'vendor_sale_lines'
  | 'vendor_restocks'
  | 'vendor_restock_lines'
  | 'b2b_orders'
  | 'b2b_order_lines';

const PHASE_ORDER: readonly MigrationPhase[] = [
  'vendor_skus',
  'vendor_stock_levels',
  'vendor_sales',
  'vendor_sale_lines',
  'vendor_restocks',
  'vendor_restock_lines',
  'b2b_orders',
  'b2b_order_lines',
];

interface VendorStateRow {
  uid: string;
  payload: string;
  updated: string;
  state_mode?: VendorStateMode;
}

interface MigrationProgressRow {
  business_id: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
  phase: MigrationPhase;
  cursor_offset: number;
  rows_migrated: number;
  skus_total: number;
  stock_levels_total: number;
  sales_total: number;
  sale_lines_total: number;
  restocks_total: number;
  restock_lines_total: number;
  b2b_orders_total: number;
  b2b_order_lines_total: number;
  source_updated: string | null;
  last_error: string | null;
  started_at: string | null;
  completed_at: string | null;
  updated_at: string;
}

type D1Statement = ReturnType<Env['DB']['prepare']>;

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function decodeVendorPayload(raw: string): VendorStateBlobInput {
  if (!raw) return {};
  if (!raw.startsWith('Z:')) {
    return JSON.parse(raw) as VendorStateBlobInput;
  }
  const bytes = base64ToBytes(raw.slice(2));
  const inflated = inflate(bytes);
  const text = new TextDecoder().decode(inflated);
  return JSON.parse(text) as VendorStateBlobInput;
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

function resolveTargetBusinessId(
  ctx: BusinessContext,
  requestedId: unknown
): string | null {
  const cleanRequested =
    typeof requestedId === 'string' ? requestedId.trim() : '';
  if (ctx.role !== 'admin') {
    if (cleanRequested && cleanRequested !== ctx.business_id) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        'Tenancy violation: cannot access another business.'
      );
    }
    return ctx.business_id;
  }
  return cleanRequested || null;
}

function extractIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string | null {
  const hdr = (request.headers.get('idempotency-key') || '').trim();
  const bodyKey =
    typeof body.idempotency_key === 'string'
      ? body.idempotency_key.trim()
      : '';
  const key = (hdr || bodyKey).slice(0, 128);
  return key || null;
}

async function checkIdempotencyCache(
  db: Env['DB'],
  scopeKey: string
): Promise<Record<string, unknown> | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare('SELECT v, expires_at FROM kv_store WHERE k = ?')
    .bind(scopeKey)
    .first<{ v: string; expires_at: number | null }>();
  if (!row) return null;
  if (row.expires_at !== null && row.expires_at <= nowSec) return null;
  try {
    return JSON.parse(row.v) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function storeIdempotencyCache(
  db: Env['DB'],
  scopeKey: string,
  payload: Record<string, unknown>
): Promise<void> {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  await db
    .prepare(
      `INSERT INTO kv_store (k, v, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(k) DO UPDATE SET v = excluded.v, expires_at = excluded.expires_at`
    )
    .bind(scopeKey, JSON.stringify(payload), expiresAt)
    .run();
}

async function executeD1Chunk(
  db: Env['DB'],
  statements: D1Statement[]
): Promise<void> {
  if (statements.length === 0) return;
  if (statements.length > MAX_D1_BATCH_ROWS) {
    throw new Error(
      `D1 batch size ${statements.length} exceeds limit of ${MAX_D1_BATCH_ROWS}`
    );
  }
  if (typeof db.batch === 'function') {
    await db.batch(statements);
    return;
  }
  for (const stmt of statements) {
    await stmt.run();
  }
}

function buildSkuUpsert(db: Env['DB'], r: NormalizedSkuRow): D1Statement {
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
        rev = CASE WHEN vendor_skus.updated_at = excluded.updated_at THEN vendor_skus.rev ELSE vendor_skus.rev + 1 END,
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

function buildStockLevelUpsert(
  db: Env['DB'],
  r: NormalizedStockLevelRow
): D1Statement {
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
        rev = CASE WHEN vendor_stock_levels.updated_at = excluded.updated_at THEN vendor_stock_levels.rev ELSE vendor_stock_levels.rev + 1 END,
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

function buildSaleUpsert(db: Env['DB'], r: NormalizedSaleRow): D1Statement {
  return db
    .prepare(
      `INSERT INTO vendor_sales (
        business_id, id, branch_id, receipt_no, sale_uuid, channel, sale_date,
        created_at, shift_id, rcpt_ty_cd, rfd_rsn_cd, refund_restocked,
        credit_note_of_receipt_id, payment_method, capture_mode, c2b_trans_id,
        payment_provider, payment_reference, bank_rail, bank_account_id, settlement_status,
        cash_amount_minor, mpesa_amount_minor, card_amount_minor, wallet_amount_minor, bank_amount_minor,
        discount_amount_minor, taxable_amount_minor, tax_amount_minor, total_minor, profit_minor,
        customer_name, customer_phone, customer_kra_pin, paid, credit_due_date,
        credit_paid_amount_minor, credit_settled_at, credit_payments_json,
        cashier_id, cashier_name, note, etims_json, rev, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, id) DO UPDATE SET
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
        rev = CASE WHEN vendor_sales.updated_at = excluded.updated_at THEN vendor_sales.rev ELSE vendor_sales.rev + 1 END,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at`
    )
    .bind(
      r.business_id,
      r.id,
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

function buildSaleLineUpsert(
  db: Env['DB'],
  r: NormalizedSaleLineRow
): D1Statement {
  return db
    .prepare(
      `INSERT INTO vendor_sale_lines (
        business_id, id, sale_id, branch_id, sku_id, sku_name, image_url, qty,
        unit_price_minor, catalog_unit_price_minor, discount_amount_minor, cost_price_minor,
        tax_ty_cd, taxable_amount_minor, tax_amount_minor, total_minor, profit_minor,
        credit_note_of_sale_id, rev, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, id) DO UPDATE SET
        sale_id = excluded.sale_id,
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
        rev = CASE WHEN vendor_sale_lines.updated_at = excluded.updated_at THEN vendor_sale_lines.rev ELSE vendor_sale_lines.rev + 1 END,
        updated_at = excluded.updated_at,
        deleted_at = excluded.deleted_at`
    )
    .bind(
      r.business_id,
      r.id,
      r.sale_id,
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

function buildRestockUpsert(
  db: Env['DB'],
  r: NormalizedRestockRow
): D1Statement {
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
        rev = CASE WHEN vendor_restocks.updated_at = excluded.updated_at THEN vendor_restocks.rev ELSE vendor_restocks.rev + 1 END,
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

function buildRestockLineUpsert(
  db: Env['DB'],
  r: NormalizedRestockLineRow
): D1Statement {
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
        rev = CASE WHEN vendor_restock_lines.updated_at = excluded.updated_at THEN vendor_restock_lines.rev ELSE vendor_restock_lines.rev + 1 END,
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

function buildB2bOrderUpsert(
  db: Env['DB'],
  r: NormalizedB2bOrderRow
): D1Statement {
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
        rev = CASE WHEN b2b_orders.updated_at = excluded.updated_at THEN b2b_orders.rev ELSE b2b_orders.rev + 1 END,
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

function buildB2bOrderLineUpsert(
  db: Env['DB'],
  r: NormalizedB2bOrderLineRow
): D1Statement {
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
        rev = CASE WHEN b2b_order_lines.updated_at = excluded.updated_at THEN b2b_order_lines.rev ELSE b2b_order_lines.rev + 1 END,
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

async function upsertProgress(
  db: Env['DB'],
  p: MigrationProgressRow
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO migration_progress (
        business_id, status, phase, cursor_offset, rows_migrated,
        skus_total, stock_levels_total, sales_total, sale_lines_total,
        restocks_total, restock_lines_total, b2b_orders_total, b2b_order_lines_total,
        source_updated, last_error, started_at, completed_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id) DO UPDATE SET
        status = excluded.status,
        phase = excluded.phase,
        cursor_offset = excluded.cursor_offset,
        rows_migrated = excluded.rows_migrated,
        skus_total = excluded.skus_total,
        stock_levels_total = excluded.stock_levels_total,
        sales_total = excluded.sales_total,
        sale_lines_total = excluded.sale_lines_total,
        restocks_total = excluded.restocks_total,
        restock_lines_total = excluded.restock_lines_total,
        b2b_orders_total = excluded.b2b_orders_total,
        b2b_order_lines_total = excluded.b2b_order_lines_total,
        source_updated = excluded.source_updated,
        last_error = excluded.last_error,
        started_at = COALESCE(migration_progress.started_at, excluded.started_at),
        completed_at = excluded.completed_at,
        updated_at = excluded.updated_at`
    )
    .bind(
      p.business_id,
      p.status,
      p.phase,
      p.cursor_offset,
      p.rows_migrated,
      p.skus_total,
      p.stock_levels_total,
      p.sales_total,
      p.sale_lines_total,
      p.restocks_total,
      p.restock_lines_total,
      p.b2b_orders_total,
      p.b2b_order_lines_total,
      p.source_updated,
      p.last_error,
      p.started_at,
      p.completed_at,
      p.updated_at
    )
    .run();
}

export async function runBusinessBackfillStep(opts: {
  db: Env['DB'];
  businessId: string | null;
  branchId?: string;
  maxBatches?: number;
  reset?: boolean;
}): Promise<Record<string, unknown>> {
  const nowIso = new Date().toISOString();
  const maxBatches = Math.max(
    1,
    Math.min(MAX_BATCHES_PER_CALL, Math.trunc(opts.maxBatches ?? DEFAULT_BATCHES_PER_CALL))
  );

  let vendorRow: VendorStateRow | null = null;
  if (opts.businessId) {
    vendorRow = await opts.db
      .prepare(
        'SELECT uid, payload, updated, state_mode FROM vendor_states WHERE uid = ?'
      )
      .bind(opts.businessId)
      .first<VendorStateRow>();
  } else {
    vendorRow = await opts.db
      .prepare(
        `SELECT vs.uid, vs.payload, vs.updated, vs.state_mode
         FROM vendor_states vs
         LEFT JOIN migration_progress mp ON mp.business_id = vs.uid
         WHERE mp.business_id IS NULL OR mp.status != 'completed'
         ORDER BY vs.updated ASC
         LIMIT 1`
      )
      .first<VendorStateRow>();
  }

  if (!vendorRow) {
    if (!opts.businessId) {
      return {
        ok: true,
        business_id: null,
        done: true,
        message: 'No pending businesses remaining in vendor_states.',
      };
    }

    const emptyProgress: MigrationProgressRow = {
      business_id: opts.businessId,
      status: 'completed',
      phase: 'b2b_order_lines',
      cursor_offset: 0,
      rows_migrated: 0,
      skus_total: 0,
      stock_levels_total: 0,
      sales_total: 0,
      sale_lines_total: 0,
      restocks_total: 0,
      restock_lines_total: 0,
      b2b_orders_total: 0,
      b2b_order_lines_total: 0,
      source_updated: null,
      last_error: null,
      started_at: nowIso,
      completed_at: nowIso,
      updated_at: nowIso,
    };
    await upsertProgress(opts.db, emptyProgress);
    return {
      ok: true,
      business_id: opts.businessId,
      state_mode: 'json',
      done: true,
      progress: emptyProgress,
      batches_executed: 0,
    };
  }

  const businessId = vendorRow.uid;
  const existingProgress = await opts.db
    .prepare('SELECT * FROM migration_progress WHERE business_id = ?')
    .bind(businessId)
    .first<MigrationProgressRow>();

  const shouldRestart =
    Boolean(opts.reset) ||
    !existingProgress ||
    existingProgress.status === 'failed' ||
    (existingProgress.source_updated !== null &&
      existingProgress.source_updated !== vendorRow.updated);

  if (!shouldRestart && existingProgress?.status === 'completed') {
    return {
      ok: true,
      business_id: businessId,
      state_mode: vendorRow.state_mode || 'json',
      done: true,
      already_completed: true,
      progress: existingProgress,
      batches_executed: 0,
    };
  }

  let decoded: VendorStateBlobInput;
  try {
    decoded = decodeVendorPayload(vendorRow.payload);
  } catch (err) {
    const failedProgress: MigrationProgressRow = {
      business_id: businessId,
      status: 'failed',
      phase: existingProgress?.phase || 'vendor_skus',
      cursor_offset: existingProgress?.cursor_offset || 0,
      rows_migrated: existingProgress?.rows_migrated || 0,
      skus_total: existingProgress?.skus_total || 0,
      stock_levels_total: existingProgress?.stock_levels_total || 0,
      sales_total: existingProgress?.sales_total || 0,
      sale_lines_total: existingProgress?.sale_lines_total || 0,
      restocks_total: existingProgress?.restocks_total || 0,
      restock_lines_total: existingProgress?.restock_lines_total || 0,
      b2b_orders_total: existingProgress?.b2b_orders_total || 0,
      b2b_order_lines_total: existingProgress?.b2b_order_lines_total || 0,
      source_updated: vendorRow.updated,
      last_error: err instanceof Error ? err.message.slice(0, 240) : 'Payload decode failed',
      started_at: existingProgress?.started_at || nowIso,
      completed_at: null,
      updated_at: nowIso,
    };
    await upsertProgress(opts.db, failedProgress);
    throw new GuardError(422, 'CORRUPT_VENDOR_STATE', 'Failed to decode vendor_states payload.');
  }

  const bundle = normalizeVendorStateToRows({
    businessId,
    branchId: opts.branchId || 'main',
    state: decoded,
    fallbackTimestamp: nowIso,
  });

  const progress: MigrationProgressRow = {
    business_id: businessId,
    status: 'in_progress',
    phase: shouldRestart ? PHASE_ORDER[0] : existingProgress.phase,
    cursor_offset: shouldRestart ? 0 : Math.max(0, existingProgress.cursor_offset),
    rows_migrated: shouldRestart ? 0 : Math.max(0, existingProgress.rows_migrated),
    skus_total: bundle.skus.length,
    stock_levels_total: bundle.stock_levels.length,
    sales_total: bundle.sales.length,
    sale_lines_total: bundle.sale_lines.length,
    restocks_total: bundle.restocks.length,
    restock_lines_total: bundle.restock_lines.length,
    b2b_orders_total: bundle.b2b_orders.length,
    b2b_order_lines_total: bundle.b2b_order_lines.length,
    source_updated: vendorRow.updated,
    last_error: null,
    started_at: existingProgress?.started_at || nowIso,
    completed_at: null,
    updated_at: nowIso,
  };

  let batchesExecuted = 0;
  let phaseIdx = Math.max(0, PHASE_ORDER.indexOf(progress.phase));

  while (phaseIdx < PHASE_ORDER.length && batchesExecuted < maxBatches) {
    const phase = PHASE_ORDER[phaseIdx];
    progress.phase = phase;

    let statements: D1Statement[] = [];
    let phaseLen = 0;

    if (phase === 'vendor_skus') {
      phaseLen = bundle.skus.length;
      statements = bundle.skus
        .slice(progress.cursor_offset, progress.cursor_offset + MAX_D1_BATCH_ROWS)
        .map((r) => buildSkuUpsert(opts.db, r));
    } else if (phase === 'vendor_stock_levels') {
      phaseLen = bundle.stock_levels.length;
      statements = bundle.stock_levels
        .slice(progress.cursor_offset, progress.cursor_offset + MAX_D1_BATCH_ROWS)
        .map((r) => buildStockLevelUpsert(opts.db, r));
    } else if (phase === 'vendor_sales') {
      phaseLen = bundle.sales.length;
      statements = bundle.sales
        .slice(progress.cursor_offset, progress.cursor_offset + MAX_D1_BATCH_ROWS)
        .map((r) => buildSaleUpsert(opts.db, r));
    } else if (phase === 'vendor_sale_lines') {
      phaseLen = bundle.sale_lines.length;
      statements = bundle.sale_lines
        .slice(progress.cursor_offset, progress.cursor_offset + MAX_D1_BATCH_ROWS)
        .map((r) => buildSaleLineUpsert(opts.db, r));
    } else if (phase === 'vendor_restocks') {
      phaseLen = bundle.restocks.length;
      statements = bundle.restocks
        .slice(progress.cursor_offset, progress.cursor_offset + MAX_D1_BATCH_ROWS)
        .map((r) => buildRestockUpsert(opts.db, r));
    } else if (phase === 'vendor_restock_lines') {
      phaseLen = bundle.restock_lines.length;
      statements = bundle.restock_lines
        .slice(progress.cursor_offset, progress.cursor_offset + MAX_D1_BATCH_ROWS)
        .map((r) => buildRestockLineUpsert(opts.db, r));
    } else if (phase === 'b2b_orders') {
      phaseLen = bundle.b2b_orders.length;
      statements = bundle.b2b_orders
        .slice(progress.cursor_offset, progress.cursor_offset + MAX_D1_BATCH_ROWS)
        .map((r) => buildB2bOrderUpsert(opts.db, r));
    } else {
      phaseLen = bundle.b2b_order_lines.length;
      statements = bundle.b2b_order_lines
        .slice(progress.cursor_offset, progress.cursor_offset + MAX_D1_BATCH_ROWS)
        .map((r) => buildB2bOrderLineUpsert(opts.db, r));
    }

    if (statements.length === 0) {
      phaseIdx += 1;
      progress.cursor_offset = 0;
      continue;
    }

    await executeD1Chunk(opts.db, statements);
    batchesExecuted += 1;
    progress.cursor_offset += statements.length;
    progress.rows_migrated += statements.length;
    progress.updated_at = new Date().toISOString();

    if (progress.cursor_offset >= phaseLen) {
      phaseIdx += 1;
      progress.cursor_offset = 0;
    }
  }

  const done = phaseIdx >= PHASE_ORDER.length;
  if (done) {
    progress.status = 'completed';
    progress.phase = 'b2b_order_lines';
    progress.cursor_offset = 0;
    progress.completed_at = new Date().toISOString();
  }
  progress.updated_at = new Date().toISOString();
  await upsertProgress(opts.db, progress);

  return {
    ok: true,
    business_id: businessId,
    state_mode: vendorRow.state_mode || 'json',
    done,
    batches_executed: batchesExecuted,
    max_rows_per_batch: MAX_D1_BATCH_ROWS,
    progress,
  };
}

export const migrationBackfillModule: WorkerModule = {
  name: 'migration_backfill',
  register(router) {
    router.post('/api/v2/migration/backfill', async ({ request, env }) => {
      const identity = await requireSessionIdentity(request, env);
      const body = await readJsonBody(request);
      let targetBiz: string | null = null;
      let scopeBusinessId: string;
      let branchId: string;
      if (identity.is_platform_admin) {
        const adminCtx = await requirePlatformAdmin(request, env);
        targetBiz = typeof body.business_id === 'string' && body.business_id.trim() ? body.business_id.trim() : null;
        scopeBusinessId = targetBiz || adminCtx.uid;
        branchId =
          typeof body.branch_id === 'string' && body.branch_id.trim()
            ? body.branch_id.trim().slice(0, 48)
            : 'main';
      } else {
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'owner:migration:write');
        targetBiz = resolveTargetBusinessId(ctx, body.business_id);
        scopeBusinessId = targetBiz || ctx.business_id;
        branchId =
          typeof body.branch_id === 'string' && body.branch_id.trim()
            ? body.branch_id.trim().slice(0, 48)
            : ctx.branch_ids[0] || 'main';
        if (!ctx.branch_ids.includes(branchId) && branchId !== 'main') {
          throw new GuardError(403, 'FORBIDDEN', 'Branch does not belong to this business.');
        }
      }
      const idemKey = extractIdempotencyKey(request, body);
      const idemScope = idemKey
        ? `idem:mig:${scopeBusinessId}:backfill:${idemKey}`
        : null;

      if (idemScope) {
        const cached = await checkIdempotencyCache(env.DB, idemScope);
        if (cached) {
          return jsonResponse({ ...cached, idempotent_replay: true });
        }
      }

      const maxBatches =
        typeof body.max_batches === 'number' ? body.max_batches : undefined;
      const result = await runBusinessBackfillStep({
        db: env.DB,
        businessId: targetBiz,
        branchId,
        maxBatches,
        reset: body.reset === true,
      });

      if (idemScope) {
        await storeIdempotencyCache(env.DB, idemScope, result);
      }
      return jsonResponse(result);
    });

    router.get('/api/v2/migration/status', async ({ request, env, url }) => {
      const identity = await requireSessionIdentity(request, env);
      let targetBiz: string;
      if (identity.is_platform_admin) {
        const adminCtx = await requirePlatformAdmin(request, env);
        targetBiz = resolvePlatformTargetBusinessId(adminCtx, url.searchParams.get('business_id'));
      } else {
        const ctx = await requireBusiness(request, env);
        requirePermission(ctx, 'migration:read');
        targetBiz =
          resolveTargetBusinessId(ctx, url.searchParams.get('business_id')) ||
          ctx.business_id;
      }

      const [progress, vs] = await Promise.all([
        env.DB.prepare('SELECT * FROM migration_progress WHERE business_id = ?')
          .bind(targetBiz)
          .first<MigrationProgressRow>(),
        env.DB.prepare('SELECT state_mode, updated FROM vendor_states WHERE uid = ?')
          .bind(targetBiz)
          .first<{ state_mode: VendorStateMode; updated: string }>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: targetBiz,
        state_mode: vs?.state_mode || 'json',
        vendor_state_updated: vs?.updated || null,
        progress: progress || null,
      });
    });

    router.post('/api/v2/migration/state-mode', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'owner:migration:write');
      const body = await readJsonBody(request);
      const targetBiz =
        resolveTargetBusinessId(ctx, body.business_id) || ctx.business_id;
      const mode = String(body.state_mode || '').trim();
      if (mode !== 'json' && mode !== 'dual' && mode !== 'tables') {
        throw new GuardError(
          400,
          'INVALID_STATE_MODE',
          "state_mode must be 'json', 'dual', or 'tables'."
        );
      }

      const idemKey = extractIdempotencyKey(request, body);
      const idemScope = idemKey
        ? `idem:mig:${targetBiz}:state_mode:${idemKey}`
        : null;
      if (idemScope) {
        const cached = await checkIdempotencyCache(env.DB, idemScope);
        if (cached) {
          return jsonResponse({ ...cached, idempotent_replay: true });
        }
      }

      if (mode === 'tables') {
        const prog = await env.DB.prepare(
          'SELECT status FROM migration_progress WHERE business_id = ?'
        )
          .bind(targetBiz)
          .first<{ status: string }>();
        if (!prog || prog.status !== 'completed') {
          throw new GuardError(
            409,
            'MIGRATION_INCOMPLETE',
            'Complete backfill before switching state_mode to tables.'
          );
        }
      }

      const res = (await env.DB.prepare(
        'UPDATE vendor_states SET state_mode = ? WHERE uid = ?'
      )
        .bind(mode, targetBiz)
        .run()) as { meta?: { changes?: number } };

      if (res?.meta?.changes === 0) {
        throw new GuardError(404, 'NOT_FOUND', 'Business vendor_states row not found.');
      }

      const response = {
        ok: true,
        business_id: targetBiz,
        state_mode: mode as VendorStateMode,
      };
      if (idemScope) {
        await storeIdempotencyCache(env.DB, idemScope, response);
      }
      return jsonResponse(response);
    });
  },
};
