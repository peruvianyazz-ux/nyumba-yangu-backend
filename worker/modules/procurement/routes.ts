import {
  GRNI_CLEARING_CODE,
  JournalPostingError,
  PURCHASE_PRICE_VARIANCE_CODE,
  type CoaAccountPostable,
} from '../../../src/shared/accounting/posting.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  buildGrnJournalInput,
  buildReorderDraftPoSuggestions,
  buildSupplierPriceComparison,
  buildThreeWayMatchJournalInput,
  computePurchaseOrderLines,
  computeSupplierEvaluationScore,
  evaluatePoApprovalRequirement,
  evaluatePoHumanApproval,
  evaluatePoSubmitTransition,
  evaluateThreeWayMatch,
  ProcurementDomainError,
  resolveProcurementPolicyBundle,
  validateGrnReceiptLines,
  validateRequisitionLines,
} from '../../../src/shared/procurement/engine.ts';
import type {
  GoodsReceivedNoteRecord,
  GrnLineInput,
  GrnLineRecord,
  ProcurementPolicyBundle,
  ProcurementRuleKey,
  ProcurementRuleRecord,
  ProcurementRuleUnit,
  PurchaseOrderLineInput,
  PurchaseOrderLineRecord,
  PurchaseOrderRecord,
  PurchaseRequisitionLineInput,
  PurchaseRequisitionLineRecord,
  PurchaseRequisitionRecord,
  ReorderCandidateInput,
  SupplierPriceHistoryRecord,
  SupplierScoreSnapshot,
  ThreeWayMatchBillLineInput,
  ThreeWayMatchRecord,
} from '../../../src/shared/procurement/types.ts';
import type { Env } from '../../index.ts';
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
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const IDEMPOTENCY_TTL_SEC = 86_400;
const MAX_D1_BATCH = 100;

function nextId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function makeDocNo(prefix: string, dateStr: string): string {
  const ym = String(dateStr || '').replace(/-/g, '').slice(0, 8) || '2026';
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `${prefix}-${ym}-${rand}`;
}

function cleanText(val: unknown, maxLen = 160): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBranchId(ctx, requested);
}

function resolveLegalEntityId(ctx: BusinessContext, branchId: string): string {
  return ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
}

function effectiveActorUid(ctx: BusinessContext): string {
  return ctx.staff_id || ctx.uid;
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

function extractIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  return typeof body.idempotency_key === 'string'
    ? body.idempotency_key.trim().slice(0, 128)
    : '';
}

function requireIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const key = extractIdempotencyKey(request, body);
  if (!key) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return key;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ result_json: string }>()
    .catch(() => null);
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function checkBranchScopedProcurementReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  expectedTable: 'procurement_rules' | 'purchase_requisitions' | 'purchase_orders' | 'goods_received_notes' | 'procurement_three_way_matches' | 'supplier_price_history' | 'supplier_score_snapshots',
  branchId: string,
  expectedRowKey?: string
): Promise<Record<string, unknown> | null> {
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT table_name, row_key, result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ table_name: string; row_key: string; result_json: string }>()
    .catch(() => null);
  if (!row) return null;
  if (row.table_name !== expectedTable) {
    throw new GuardError(409, 'IDEMPOTENCY_KEY_CONFLICT', 'Idempotency key was already used for a different procurement operation.');
  }

  if (expectedTable === 'purchase_orders' && expectedRowKey) {
    if (row.row_key !== expectedRowKey) {
      throw new GuardError(403, 'FORBIDDEN', 'Idempotency key belongs to a different procurement branch or warehouse.');
    }
  } else if (expectedTable === 'supplier_score_snapshots') {
    if (row.row_key !== businessId) {
      throw new GuardError(403, 'FORBIDDEN', 'Idempotency key belongs to a different consolidated procurement operation.');
    }
  } else if (expectedTable === 'procurement_rules') {
    let resource = await db
      .prepare('SELECT branch_id FROM procurement_rules WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, row.row_key)
      .first<{ branch_id: string }>()
      .catch(() => null);
    if (!resource) {
      // Legacy procurement-rule idempotency rows used rule_key as row_key. Only replay when
      // exactly one branch owns that key; ambiguous multi-branch legacy rows are denied.
      const legacyRules = await db
        .prepare('SELECT DISTINCT branch_id FROM procurement_rules WHERE business_id = ? AND rule_key = ? LIMIT 10')
        .bind(businessId, row.row_key)
        .all<{ branch_id: string }>()
        .catch(() => ({ results: [] as Array<{ branch_id: string }> }));
      const legacyRuleRows = legacyRules.results || [];
      if (legacyRuleRows.length === 1) resource = legacyRuleRows[0];
    }
    if (!resource || (resource.branch_id !== branchId && resource.branch_id !== '*')) {
      throw new GuardError(403, 'FORBIDDEN', 'Idempotency key belongs to a different procurement branch.');
    }
  } else {
    const resource = await db
      .prepare(`SELECT branch_id FROM ${expectedTable} WHERE business_id = ? AND id = ? LIMIT 1`)
      .bind(businessId, row.row_key)
      .first<{ branch_id: string }>()
      .catch(() => null);
    if (!resource || (resource.branch_id !== branchId && resource.branch_id !== '*')) {
      throw new GuardError(403, 'FORBIDDEN', 'Idempotency key belongs to a different procurement branch.');
    }
  }

  try {
    const parsed = JSON.parse(row.result_json) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : null;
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
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)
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
      JSON.stringify(result),
      nowIso,
      expiresAt
    );
}

async function runBatches(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_D1_BATCH) {
    const chunk = statements.slice(i, i + MAX_D1_BATCH);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const stmt of chunk) {
        await stmt.run();
      }
    }
  }
}

function rethrowDomainOrGuard(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof ProcurementDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  if (err instanceof JournalPostingError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

const DEFAULT_SEED_RULES: ReadonlyArray<{
  key: ProcurementRuleKey;
  valueInt: number;
  unit: ProcurementRuleUnit;
  note: string;
}> = [
  {
    key: 'PO_APPROVAL_LIMIT_L1_MINOR',
    valueInt: 1_000_000,
    unit: 'minor',
    note: 'Default Level-1 PO approval limit (KES 10,000.00); POs above this require human approver sign-off.',
  },
  {
    key: 'PO_APPROVAL_LIMIT_L2_MINOR',
    valueInt: 5_000_000,
    unit: 'minor',
    note: 'Default Level-2 dual-signature PO approval limit (KES 50,000.00).',
  },
  {
    key: 'MATCH_QTY_TOLERANCE_BPS',
    valueInt: 200,
    unit: 'bps',
    note: 'Default 3-way match quantity tolerance (2.00% = 200 bps).',
  },
  {
    key: 'MATCH_PRICE_TOLERANCE_BPS',
    valueInt: 100,
    unit: 'bps',
    note: 'Default 3-way match unit price tolerance (1.00% = 100 bps).',
  },
  {
    key: 'SUPPLIER_WEIGHT_DELIVERY_BPS',
    valueInt: 3500,
    unit: 'bps',
    note: 'Supplier evaluation weight for on-time delivery (35.00%).',
  },
  {
    key: 'SUPPLIER_WEIGHT_ACCURACY_BPS',
    valueInt: 3500,
    unit: 'bps',
    note: 'Supplier evaluation weight for order/GRN/invoice accuracy (35.00%).',
  },
  {
    key: 'SUPPLIER_WEIGHT_PRICE_BPS',
    valueInt: 3000,
    unit: 'bps',
    note: 'Supplier evaluation weight for price competitiveness (30.00%).',
  },
  {
    key: 'REORDER_MAX_DRAFT_LINES',
    valueInt: 50,
    unit: 'count',
    note: 'Maximum lines included per reorder-driven draft PO batch.',
  },
];

async function ensureDefaultProcurementRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<ProcurementRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
       FROM procurement_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<ProcurementRuleRecord>();
  const rows = existing.results || [];
  if (rows.length > 0) return rows;

  const nowIso = new Date().toISOString();
  const stmts = DEFAULT_SEED_RULES.map((r) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO procurement_rules (
          id, business_id, branch_id, rule_key, value_int, unit,
          effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', ?, ?, ?, '2025-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `pr_seed_${businessId}_${r.key.toLowerCase()}`,
        businessId,
        r.key,
        r.valueInt,
        r.unit,
        r.note,
        actorUid,
        nowIso,
        nowIso
      )
  );
  await runBatches(db, stmts);

  const reloaded = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
       FROM procurement_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC, rule_key ASC
       LIMIT 100`
    )
    .bind(businessId)
    .all<ProcurementRuleRecord>();
  return reloaded.results || [];
}

async function loadTaxRateRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status, note
         FROM tax_rate_rules
         ORDER BY effective_from DESC
         LIMIT 50`
      )
      .all<TaxRateRuleRow>();
    return res.results || [];
  } catch {
    return [];
  }
}

async function ensureProcurementCoa(
  db: Env['DB'],
  businessId: string
): Promise<CoaAccountPostable[]> {
  const coa = await ensureBusinessCoa(db, businessId);
  const byCode = new Map(coa.map((a) => [a.account_code, a]));
  const missingStmts: D1Statement[] = [];
  const nowIso = new Date().toISOString();

  if (!byCode.has(GRNI_CLEARING_CODE)) {
    missingStmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, 'Goods Received Not Invoiced (GRNI)', 'LIABILITY', 'CREDIT', 'CREDIT', '2005', 3, 'accrual', 'core', '["core","procurement","grni"]', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, GRNI_CLEARING_CODE, nowIso, nowIso)
    );
  }
  if (!byCode.has(PURCHASE_PRICE_VARIANCE_CODE)) {
    missingStmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, 'Purchase Price Variance (PPV)', 'EXPENSE', 'DEBIT', 'DEBIT', '5005', 3, 'cogs', 'core', '["core","procurement","ppv"]', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, PURCHASE_PRICE_VARIANCE_CODE, nowIso, nowIso)
    );
  }

  if (missingStmts.length > 0) {
    await runBatches(db, missingStmts);
    return ensureBusinessCoa(db, businessId);
  }
  return coa;
}


async function assertProcurementWarehouseBranch(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  warehouseId: string
): Promise<void> {
  const warehouse = await db
    .prepare('SELECT branch_id, active FROM warehouses WHERE business_id = ? AND id = ? LIMIT 1')
    .bind(businessId, warehouseId)
    .first<{ branch_id: string; active: number }>();
  // "default" is a long-standing legacy warehouse key in procurement callers/tests.
  if (!warehouse && warehouseId === 'default') return;
  if (!warehouse || Number(warehouse.active) !== 1) {
    throw new GuardError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found.');
  }
  if (warehouse.branch_id !== branchId && warehouse.branch_id !== '*') {
    throw new GuardError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found.');
  }
}

async function assertProcurementSkusTenant(
  db: Env['DB'],
  businessId: string,
  skuIds: Array<string | null | undefined>
): Promise<void> {
  const orderedIds = skuIds.filter((id): id is string => Boolean(id));
  const uniqueIds = [...new Set(orderedIds)];
  if (uniqueIds.length === 0) return;

  const foundIds = new Set<string>();
  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const chunk = uniqueIds.slice(offset, offset + 80);
    const rows = await db.prepare(
      `SELECT id FROM vendor_skus
       WHERE business_id = ? AND deleted_at IS NULL
         AND id IN (${chunk.map(() => '?').join(', ')})`
    ).bind(businessId, ...chunk).all<{ id: string }>();
    for (const row of rows.results || []) foundIds.add(row.id);
  }

  for (const skuId of orderedIds) {
    if (!foundIds.has(skuId)) {
      throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found.');
    }
  }
}

async function assertProcurementSkuTenant(
  db: Env['DB'],
  businessId: string,
  skuId: string | null | undefined
): Promise<void> {
  return assertProcurementSkusTenant(db, businessId, [skuId]);
}

async function assertProcurementSuppliersBranch(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  supplierIds: Array<string | null | undefined>
): Promise<void> {
  const orderedIds = supplierIds.filter((id): id is string => Boolean(id));
  const uniqueIds = [...new Set(orderedIds)];
  if (uniqueIds.length === 0) return;

  const branchById = new Map<string, string>();
  for (let offset = 0; offset < uniqueIds.length; offset += 80) {
    const chunk = uniqueIds.slice(offset, offset + 80);
    const rows = await db.prepare(
      `SELECT id, branch_id FROM ap_suppliers
       WHERE business_id = ? AND id IN (${chunk.map(() => '?').join(', ')})`
    ).bind(businessId, ...chunk).all<{ id: string; branch_id: string }>();
    for (const row of rows.results || []) branchById.set(row.id, row.branch_id);
  }

  for (const supplierId of orderedIds) {
    const storedBranch = branchById.get(supplierId);
    if (!storedBranch || (storedBranch !== branchId && storedBranch !== '*')) {
      throw new GuardError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
    }
  }
}

async function assertProcurementSupplierBranch(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  supplierId: string | null | undefined
): Promise<void> {
  if (!supplierId) return;
  const supplier = await db
    .prepare('SELECT branch_id FROM ap_suppliers WHERE business_id = ? AND id = ? LIMIT 1')
    .bind(businessId, supplierId)
    .first<{ branch_id: string }>();
  if (!supplier || (supplier.branch_id !== branchId && supplier.branch_id !== '*')) {
    throw new GuardError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
  }
}

async function resolveProcurementParentBranch(
  db: Env['DB'],
  table: 'purchase_requisitions' | 'purchase_orders' | 'goods_received_notes',
  businessId: string,
  id: string
): Promise<string> {
  const row = await db
    .prepare(`SELECT branch_id FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, id)
    .first<{ branch_id: string }>();
  if (!row?.branch_id) {
    throw new GuardError(404, 'PROCUREMENT_RESOURCE_NOT_FOUND', 'Procurement resource not found.');
  }
  return row.branch_id;
}

async function resolveSupplierInfo(
  db: Env['DB'],
  businessId: string,
  supplierId: string,
  fallbackName?: string | null,
  branchId?: string
): Promise<{ id: string; name: string; payable_account_code: string; payment_terms_days: number }> {
  const sup = await db
    .prepare(
      `SELECT id, name, payable_account_code, payment_terms_days, status, branch_id
       FROM ap_suppliers
       WHERE business_id = ? AND id = ?
       LIMIT 1`
    )
    .bind(businessId, supplierId)
    .first<{
      id: string;
      name: string;
      payable_account_code: string;
      payment_terms_days: number;
      status: string;
      branch_id: string;
    }>()
    .catch(() => null);

  if (sup && branchId && sup.branch_id !== branchId && sup.branch_id !== '*') {
    throw new GuardError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
  }
  if (!sup && fallbackName) {
    const collision = await db
      .prepare('SELECT business_id, branch_id FROM ap_suppliers WHERE id = ? LIMIT 1')
      .bind(supplierId)
      .first<{ business_id: string; branch_id: string }>();
    if (collision) {
      throw new GuardError(404, 'SUPPLIER_NOT_FOUND', 'Supplier not found.');
    }
  }

  if (sup) {
    if (sup.status === 'BLOCKED') {
      throw new GuardError(
        409,
        'SUPPLIER_BLOCKED',
        `Supplier '${sup.name}' is currently BLOCKED for purchasing.`
      );
    }
    return {
      id: sup.id,
      name: sup.name,
      payable_account_code: sup.payable_account_code || '2010',
      payment_terms_days: Math.max(0, Number(sup.payment_terms_days || 30)),
    };
  }

  if (fallbackName && fallbackName.trim()) {
    return {
      id: supplierId,
      name: fallbackName.trim().slice(0, 120),
      payable_account_code: '2010',
      payment_terms_days: 30,
    };
  }

  throw new GuardError(
    404,
    'SUPPLIER_NOT_FOUND',
    `Supplier '${supplierId}' not found for this business.`
  );
}

async function computeAndPersistSupplierScore(
  db: Env['DB'],
  opts: {
    businessId: string;
    supplierId: string;
    supplierName: string;
    asOfDate: string;
    policy: ProcurementPolicyBundle;
  }
): Promise<SupplierScoreSnapshot> {
  const [grnAgg, matchAgg, priceAgg, marketAvgRow] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS grn_count,
                SUM(CASE WHEN promised_date IS NOT NULL AND received_date <= promised_date THEN 1 ELSE 0 END) AS on_time_count,
                COALESCE(SUM(total_received_qty), 0) AS total_delivered_qty,
                COALESCE(SUM(total_accepted_qty), 0) AS total_accepted_qty
         FROM goods_received_notes
         WHERE business_id = ? AND supplier_id = ? AND status != 'VOID'`
      )
      .bind(opts.businessId, opts.supplierId)
      .first<{
        grn_count: number;
        on_time_count: number;
        total_delivered_qty: number;
        total_accepted_qty: number;
      }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT COUNT(*) AS match_count,
                SUM(CASE WHEN match_status IN ('MATCHED', 'VARIANCE_WITHIN_TOLERANCE') THEN 1 ELSE 0 END) AS clean_match_count
         FROM procurement_three_way_matches
         WHERE business_id = ? AND supplier_id = ?`
      )
      .bind(opts.businessId, opts.supplierId)
      .first<{ match_count: number; clean_match_count: number }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT COALESCE(AVG(unit_cost_minor), 0) AS avg_unit_cost_minor
         FROM supplier_price_history
         WHERE business_id = ? AND supplier_id = ?`
      )
      .bind(opts.businessId, opts.supplierId)
      .first<{ avg_unit_cost_minor: number }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT COALESCE(AVG(unit_cost_minor), 0) AS market_avg_minor
         FROM supplier_price_history
         WHERE business_id = ?
           AND sku_id IN (
             SELECT DISTINCT sku_id FROM supplier_price_history WHERE business_id = ? AND supplier_id = ? LIMIT 100
           )`
      )
      .bind(opts.businessId, opts.businessId, opts.supplierId)
      .first<{ market_avg_minor: number }>()
      .catch(() => null),
  ]);

  const snapshot = computeSupplierEvaluationScore({
    business_id: opts.businessId,
    as_of_date: opts.asOfDate,
    policy: opts.policy,
    metrics: {
      supplier_id: opts.supplierId,
      supplier_name: opts.supplierName,
      grn_count: Number(grnAgg?.grn_count || 0),
      on_time_count: Number(grnAgg?.on_time_count || 0),
      total_delivered_qty: Number(grnAgg?.total_delivered_qty || 0),
      total_accepted_qty: Number(grnAgg?.total_accepted_qty || 0),
      match_count: Number(matchAgg?.match_count || 0),
      clean_match_count: Number(matchAgg?.clean_match_count || 0),
      avg_quoted_or_po_unit_cost_minor: Math.round(Number(priceAgg?.avg_unit_cost_minor || 0)),
      benchmark_avg_unit_cost_minor: Math.round(Number(marketAvgRow?.market_avg_minor || 0)),
    },
  });

  await db
    .prepare(
      `INSERT INTO supplier_score_snapshots (
        id, business_id, supplier_id, supplier_name, as_of_date,
        grn_count, on_time_count, total_delivered_qty, total_accepted_qty,
        match_count, clean_match_count, delivery_score_bps, accuracy_score_bps,
        price_score_bps, composite_score_bps, weights_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, supplier_id) DO UPDATE SET
        supplier_name = excluded.supplier_name,
        as_of_date = excluded.as_of_date,
        grn_count = excluded.grn_count,
        on_time_count = excluded.on_time_count,
        total_delivered_qty = excluded.total_delivered_qty,
        total_accepted_qty = excluded.total_accepted_qty,
        match_count = excluded.match_count,
        clean_match_count = excluded.clean_match_count,
        delivery_score_bps = excluded.delivery_score_bps,
        accuracy_score_bps = excluded.accuracy_score_bps,
        price_score_bps = excluded.price_score_bps,
        composite_score_bps = excluded.composite_score_bps,
        weights_json = excluded.weights_json,
        updated_at = excluded.updated_at`
    )
    .bind(
      snapshot.id,
      snapshot.business_id,
      snapshot.supplier_id,
      snapshot.supplier_name,
      snapshot.as_of_date,
      snapshot.grn_count,
      snapshot.on_time_count,
      snapshot.total_delivered_qty,
      snapshot.total_accepted_qty,
      snapshot.match_count,
      snapshot.clean_match_count,
      snapshot.delivery_score_bps,
      snapshot.accuracy_score_bps,
      snapshot.price_score_bps,
      snapshot.composite_score_bps,
      snapshot.weights_json,
      snapshot.updated_at
    )
    .run();

  return snapshot;
}


/**
 * Recompute supplier scores with a fixed number of grouped reads and bounded writes.
 * The single-supplier helper above remains in use by transactional GRN/match flows.
 */
async function recomputeSupplierScoresInBulk(
  db: Env['DB'],
  opts: {
    businessId: string;
    suppliers: Array<{ id: string; name: string }>;
    asOfDate: string;
    policy: ProcurementPolicyBundle;
  }
): Promise<SupplierScoreSnapshot[]> {
  if (opts.suppliers.length === 0) return [];
  const [grnRes, matchRes, priceRes, benchmarkRes] = await Promise.all([
    db.prepare(
      `SELECT supplier_id,
              COUNT(*) AS grn_count,
              SUM(CASE WHEN promised_date IS NOT NULL AND received_date <= promised_date THEN 1 ELSE 0 END) AS on_time_count,
              COALESCE(SUM(total_received_qty), 0) AS total_delivered_qty,
              COALESCE(SUM(total_accepted_qty), 0) AS total_accepted_qty
       FROM goods_received_notes
       WHERE business_id = ? AND status != 'VOID'
       GROUP BY supplier_id`
    ).bind(opts.businessId).all<{
      supplier_id: string; grn_count: number; on_time_count: number;
      total_delivered_qty: number; total_accepted_qty: number;
    }>(),
    db.prepare(
      `SELECT supplier_id,
              COUNT(*) AS match_count,
              SUM(CASE WHEN match_status IN ('MATCHED', 'VARIANCE_WITHIN_TOLERANCE') THEN 1 ELSE 0 END) AS clean_match_count
       FROM procurement_three_way_matches
       WHERE business_id = ?
       GROUP BY supplier_id`
    ).bind(opts.businessId).all<{
      supplier_id: string; match_count: number; clean_match_count: number;
    }>(),
    db.prepare(
      `SELECT supplier_id, COALESCE(AVG(unit_cost_minor), 0) AS avg_unit_cost_minor
       FROM supplier_price_history
       WHERE business_id = ?
       GROUP BY supplier_id`
    ).bind(opts.businessId).all<{ supplier_id: string; avg_unit_cost_minor: number }>(),
    db.prepare(
      `SELECT supplier.supplier_id,
              COALESCE(AVG(price.unit_cost_minor), 0) AS market_avg_minor
       FROM (
         SELECT DISTINCT supplier_id
         FROM supplier_price_history
         WHERE business_id = ?
       ) supplier
       LEFT JOIN supplier_price_history price
         ON price.business_id = ?
        AND price.sku_id IN (
          SELECT DISTINCT own.sku_id
          FROM supplier_price_history own
          WHERE own.business_id = ?
            AND own.supplier_id = supplier.supplier_id
          LIMIT 100
        )
       GROUP BY supplier.supplier_id`
    ).bind(opts.businessId, opts.businessId, opts.businessId)
      .all<{ supplier_id: string; market_avg_minor: number }>(),
  ]);

  const grnBySupplier = new Map((grnRes.results || []).map((row) => [row.supplier_id, row]));
  const matchBySupplier = new Map((matchRes.results || []).map((row) => [row.supplier_id, row]));
  const priceBySupplier = new Map((priceRes.results || []).map((row) => [row.supplier_id, row]));
  const benchmarkBySupplier = new Map((benchmarkRes.results || []).map((row) => [row.supplier_id, row]));
  const snapshots = opts.suppliers.map((supplier) => {
    const grn = grnBySupplier.get(supplier.id);
    const match = matchBySupplier.get(supplier.id);
    const price = priceBySupplier.get(supplier.id);
    const benchmark = benchmarkBySupplier.get(supplier.id);
    return computeSupplierEvaluationScore({
      business_id: opts.businessId,
      as_of_date: opts.asOfDate,
      policy: opts.policy,
      metrics: {
        supplier_id: supplier.id,
        supplier_name: supplier.name,
        grn_count: Number(grn?.grn_count || 0),
        on_time_count: Number(grn?.on_time_count || 0),
        total_delivered_qty: Number(grn?.total_delivered_qty || 0),
        total_accepted_qty: Number(grn?.total_accepted_qty || 0),
        match_count: Number(match?.match_count || 0),
        clean_match_count: Number(match?.clean_match_count || 0),
        avg_quoted_or_po_unit_cost_minor: Math.round(Number(price?.avg_unit_cost_minor || 0)),
        benchmark_avg_unit_cost_minor: Math.round(Number(benchmark?.market_avg_minor || 0)),
      },
    });
  });

  const statements = snapshots.map((snapshot) =>
    db.prepare(
      `INSERT INTO supplier_score_snapshots (
        id, business_id, supplier_id, supplier_name, as_of_date,
        grn_count, on_time_count, total_delivered_qty, total_accepted_qty,
        match_count, clean_match_count, delivery_score_bps, accuracy_score_bps,
        price_score_bps, composite_score_bps, weights_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(business_id, supplier_id) DO UPDATE SET
        supplier_name = excluded.supplier_name, as_of_date = excluded.as_of_date,
        grn_count = excluded.grn_count, on_time_count = excluded.on_time_count,
        total_delivered_qty = excluded.total_delivered_qty, total_accepted_qty = excluded.total_accepted_qty,
        match_count = excluded.match_count, clean_match_count = excluded.clean_match_count,
        delivery_score_bps = excluded.delivery_score_bps, accuracy_score_bps = excluded.accuracy_score_bps,
        price_score_bps = excluded.price_score_bps, composite_score_bps = excluded.composite_score_bps,
        weights_json = excluded.weights_json, updated_at = excluded.updated_at`
    ).bind(
      snapshot.id, snapshot.business_id, snapshot.supplier_id, snapshot.supplier_name,
      snapshot.as_of_date, snapshot.grn_count, snapshot.on_time_count,
      snapshot.total_delivered_qty, snapshot.total_accepted_qty, snapshot.match_count,
      snapshot.clean_match_count, snapshot.delivery_score_bps, snapshot.accuracy_score_bps,
      snapshot.price_score_bps, snapshot.composite_score_bps, snapshot.weights_json, snapshot.updated_at
    )
  );
  await runBatches(db, statements);
  return snapshots;
}

export const procurementModule: WorkerModule = {
  name: 'procurement',
  register(router) {
    // 1. Rules & Policy Bundle
    router.get('/api/v2/procurement/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const asOfDate =
        cleanText(url.searchParams.get('as_of_date'), 10) ||
        new Date().toISOString().slice(0, 10);

      try {
        const allRules = await ensureDefaultProcurementRulesSeeded(
          env.DB,
          businessId,
          effectiveActorUid(ctx)
        );
        const rules = allRules.filter((rule) => rule.branch_id === branchId || rule.branch_id === '*');
        const policy = resolveProcurementPolicyBundle(rules, {
          business_id: businessId,
          branch_id: branchId,
          as_of_date: asOfDate,
        });
        return jsonResponse({
          ok: true,
          business_id: businessId,
          branch_id: branchId,
          as_of_date: asOfDate,
          rules,
          policy,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    router.post('/api/v2/procurement/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId =
        typeof body.branch_id === 'string' && body.branch_id.trim() === '*'
          ? '*'
          : resolveBranchId(ctx, body.branch_id);
      if (branchId === '*') {
        resolveConsolidatedOrBranchScope(ctx, '*', { allowStar: true });
      }
      requirePermission(
        ctx,
        'purchases.approve',
        branchId === '*' ? undefined : branchId
      );
      const requestIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

      const prior =
        await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'procurement_rules', branchId) ??
        await checkBranchScopedProcurementReplay(env.DB, businessId, requestIdempotencyKey, 'procurement_rules', branchId);
      if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

      const ruleKey = String(body.rule_key || '').trim() as ProcurementRuleKey;
      const validRuleKeys: ProcurementRuleKey[] = [
        'PO_APPROVAL_LIMIT_L1_MINOR',
        'PO_APPROVAL_LIMIT_L2_MINOR',
        'MATCH_QTY_TOLERANCE_BPS',
        'MATCH_PRICE_TOLERANCE_BPS',
        'SUPPLIER_WEIGHT_DELIVERY_BPS',
        'SUPPLIER_WEIGHT_ACCURACY_BPS',
        'SUPPLIER_WEIGHT_PRICE_BPS',
        'REORDER_MAX_DRAFT_LINES',
      ];
      if (!validRuleKeys.includes(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', `Unsupported rule_key '${ruleKey}'.`);
      }

      const valueInt = Math.trunc(Number(body.value_int));
      if (!Number.isFinite(valueInt) || valueInt < 0) {
        throw new GuardError(400, 'INVALID_RULE_VALUE', 'value_int must be a non-negative integer.');
      }
      const unit: ProcurementRuleUnit =
        ruleKey.startsWith('PO_APPROVAL_LIMIT')
          ? 'minor'
          : ruleKey === 'REORDER_MAX_DRAFT_LINES'
            ? 'count'
            : 'bps';
      const effectiveFrom =
        cleanText(body.effective_from, 10) || new Date().toISOString().slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        String(body.verification_status || 'VERIFIED').toUpperCase() === 'NEEDS_VERIFICATION'
          ? 'NEEDS_VERIFICATION'
          : 'VERIFIED';
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const ruleId = nextId('pr');

      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO procurement_rules (
              id, business_id, branch_id, rule_key, value_int, unit,
              effective_from, effective_to, verification_status, active, note, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
              value_int = excluded.value_int,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = 1,
              note = excluded.note,
              updated_at = excluded.updated_at`
          )
          .bind(
            ruleId,
            businessId,
            branchId,
            ruleKey,
            valueInt,
            unit,
            effectiveFrom,
            effectiveTo,
            verificationStatus,
            cleanText(body.note, 200),
            actorUid,
            nowIso,
            nowIso
          ),
      ]);

      const allRules = await ensureDefaultProcurementRulesSeeded(env.DB, businessId, actorUid);
      const rules = branchId === '*'
        ? allRules
        : allRules.filter((rule) => rule.branch_id === branchId || rule.branch_id === '*');
      const policy = resolveProcurementPolicyBundle(rules, {
        business_id: businessId,
        branch_id: branchId === '*' ? 'main' : branchId,
        as_of_date: effectiveFrom,
      });

      const savedRule = await env.DB
        .prepare('SELECT id FROM procurement_rules WHERE business_id = ? AND branch_id = ? AND rule_key = ? AND effective_from = ? LIMIT 1')
        .bind(businessId, branchId, ruleKey, effectiveFrom)
        .first<{ id: string }>();
      const persistedRuleId = savedRule?.id || ruleId;
      const payload = { ok: true, business_id: businessId, branch_id: branchId, rule_id: persistedRuleId, rule_key: ruleKey, rules, policy };
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'procurement_rules',
          persistedRuleId,
          payload,
          nowIso
        ),
      ]);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: branchId === '*' ? 'main' : branchId,
        actorUid,
        actorRole: ctx.role,
        eventType: 'procurement.rule.upsert',
        entityType: 'procurement_rule',
        entityId: ruleKey,
        payload: {
          summary: `Updated procurement rule ${ruleKey} = ${valueInt} (${unit})`,
          after: { rule_key: ruleKey, value_int: valueInt, effective_from: effectiveFrom, verification_status: verificationStatus },
        },
      });
      return jsonResponse(payload, 200);
    });

    // 2. Purchase Requisitions
        router.get('/api/v2/procurement/requisitions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchFilter = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const status = cleanText(url.searchParams.get('status'), 32);

      const reqRes = status
        ? await env.DB.prepare(`SELECT * FROM purchase_requisitions
            WHERE business_id = ? AND status = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY req_date DESC, created_at DESC LIMIT 100`)
            .bind(businessId, status, branchFilter, branchFilter).all<PurchaseRequisitionRecord>()
        : await env.DB.prepare(`SELECT * FROM purchase_requisitions
            WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY req_date DESC, created_at DESC LIMIT 100`)
            .bind(businessId, branchFilter, branchFilter).all<PurchaseRequisitionRecord>();

      const lineRes = await env.DB.prepare(`SELECT * FROM purchase_requisition_lines
          WHERE business_id = ? AND requisition_id IN (
            SELECT id FROM purchase_requisitions
            WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
          ) ORDER BY line_no ASC LIMIT 500`)
        .bind(businessId, businessId, branchFilter, branchFilter).all<PurchaseRequisitionLineRecord>();
      const linesByReq = new Map<string, PurchaseRequisitionLineRecord[]>();
      for (const line of lineRes.results || []) {
        const values = linesByReq.get(line.requisition_id) || [];
        values.push(line);
        linesByReq.set(line.requisition_id, values);
      }
      const requisitions = (reqRes.results || []).map((row) => ({ ...row, lines: linesByReq.get(row.id) || [] }));
      return jsonResponse({ ok: true, business_id: businessId, branch_id: scope, requisitions });
    });
    router.post('/api/v2/procurement/requisitions', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_requisitions', branchId);
      if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

      try {
        const lineInputs = (Array.isArray(body.lines)
          ? body.lines
          : []) as PurchaseRequisitionLineInput[];
        const validated = validateRequisitionLines(lineInputs);
        const nowIso = new Date().toISOString();
        const reqDate = cleanText(body.req_date, 10) || nowIso.slice(0, 10);
        const reqId = nextId('prq');
        const reqNo = cleanText(body.req_no, 48) || makeDocNo('PR', reqDate);
        const status = body.submit_immediately === true ? 'SUBMITTED' : 'DRAFT';
        const actorUid = effectiveActorUid(ctx);
        const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
        await assertProcurementWarehouseBranch(env.DB, businessId, branchId, warehouseId);
        const preferredSupplierId = cleanText(body.preferred_supplier_id, 64);
        await assertProcurementSupplierBranch(env.DB, businessId, branchId, preferredSupplierId);
        await assertProcurementSkusTenant(env.DB, businessId, validated.lines.map((line) => line.sku_id));
        await assertProcurementSuppliersBranch(
          env.DB,
          businessId,
          branchId,
          validated.lines.map((line) => line.preferred_supplier_id)
        );

        const stmts: D1Statement[] = [
          env.DB
            .prepare(
              `INSERT INTO purchase_requisitions (
                id, business_id, branch_id, warehouse_id, req_no, req_date, needed_by_date,
                department, preferred_supplier_id, status, currency, estimated_total_minor,
                requested_by, notes, idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'KES', ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              reqId,
              businessId,
              branchId,
              warehouseId,
              reqNo,
              reqDate,
              cleanText(body.needed_by_date, 10),
              cleanText(body.department, 64),
              preferredSupplierId,
              status,
              validated.estimated_total_minor,
              actorUid,
              cleanText(body.notes, 240),
              idempotencyKey,
              nowIso,
              nowIso
            ),
        ];

        const lineRecords: PurchaseRequisitionLineRecord[] = validated.lines.map((ln) => {
          const lineId = nextId('prql');
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO purchase_requisition_lines (
                  id, requisition_id, business_id, line_no, sku_id, item_name,
                  qty_requested, estimated_unit_cost_minor, estimated_total_minor,
                  preferred_supplier_id, notes, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                lineId,
                reqId,
                businessId,
                ln.line_no,
                ln.sku_id,
                ln.item_name,
                ln.qty_requested,
                ln.estimated_unit_cost_minor,
                ln.estimated_total_minor,
                ln.preferred_supplier_id,
                ln.notes,
                nowIso
              )
          );
          return {
            id: lineId,
            requisition_id: reqId,
            business_id: businessId,
            line_no: ln.line_no,
            sku_id: ln.sku_id,
            item_name: ln.item_name,
            qty_requested: ln.qty_requested,
            estimated_unit_cost_minor: ln.estimated_unit_cost_minor,
            estimated_total_minor: ln.estimated_total_minor,
            preferred_supplier_id: ln.preferred_supplier_id,
            notes: ln.notes,
            created_at: nowIso,
          };
        });

        const requisition: PurchaseRequisitionRecord = {
          id: reqId,
          business_id: businessId,
          branch_id: branchId,
          warehouse_id: warehouseId,
          req_no: reqNo,
          req_date: reqDate,
          needed_by_date: cleanText(body.needed_by_date, 10),
          department: cleanText(body.department, 64),
          preferred_supplier_id: preferredSupplierId,
          status,
          currency: 'KES',
          estimated_total_minor: validated.estimated_total_minor,
          requested_by: actorUid,
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_at: nowIso,
          updated_at: nowIso,
          lines: lineRecords,
        };

        const payload = { ok: true, business_id: businessId, requisition };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'purchase_requisitions',
            reqId,
            payload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          actorUid,
          actorRole: ctx.role,
          eventType: 'procurement.requisition.create',
          entityType: 'purchase_requisition',
          entityId: reqId,
          payload: { summary: `Created PR ${reqNo} (${status}, est ${validated.estimated_total_minor} minor)` },
        });
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    router.post('/api/v2/procurement/requisitions/:id/decide', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const reqId = String(params.id || '').trim();
      const requestIdempotencyKey = requireIdempotencyKey(request, body);

      const reqRow = await env.DB
        .prepare('SELECT * FROM purchase_requisitions WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, reqId)
        .first<PurchaseRequisitionRecord>();
      if (!reqRow) {
        throw new GuardError(404, 'REQUISITION_NOT_FOUND', `Requisition '${reqId}' not found.`);
      }
      const branchId = resolveBranchId(ctx, reqRow.branch_id);

      const decision = String(body.decision || 'APPROVE').toUpperCase();
      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      if (decision === 'SUBMIT') {
        requirePermission(ctx, 'purchases.create', branchId);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_requisitions', branchId);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);
        if (reqRow.status !== 'DRAFT') {
          throw new GuardError(409, 'INVALID_PR_STATUS', 'Only DRAFT requisitions can be submitted.');
        }
        const updated = { ...reqRow, status: 'SUBMITTED' as const, updated_at: nowIso };
        const payload = { ok: true, business_id: businessId, requisition: updated };
        await runBatches(env.DB, [
          env.DB
            .prepare('UPDATE purchase_requisitions SET status = ?, updated_at = ? WHERE business_id = ? AND id = ? AND branch_id = ?')
            .bind('SUBMITTED', nowIso, businessId, reqId, branchId),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'purchase_requisitions', reqId, payload, nowIso),
        ]);
        return jsonResponse(payload, 200);
      }

      if (decision !== 'APPROVE' && decision !== 'REJECT') {
        throw new GuardError(400, 'INVALID_DECISION', 'decision must be SUBMIT, APPROVE, or REJECT.');
      }

      requirePermission(ctx, 'purchases.approve', branchId);
      const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
      const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_requisitions', branchId);
      if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);
      if (reqRow.status !== 'SUBMITTED' && reqRow.status !== 'DRAFT') {
        throw new GuardError(409, 'INVALID_PR_STATUS', `Requisition is ${reqRow.status} and cannot be decided.`);
      }

      const allowOwnerOverride =
        body.allow_owner_override === true && (ctx.role === 'owner' || ctx.role === 'admin');
      if (decision === 'APPROVE' && reqRow.requested_by === actorUid && !allowOwnerOverride) {
        throw new GuardError(
          403,
          'SELF_APPROVAL_FORBIDDEN',
          'Maker-checker policy: requester cannot approve their own purchase requisition.'
        );
      }

      const nextStatus = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const rejectionReason = decision === 'REJECT' ? cleanText(body.reason, 200) || 'Rejected' : null;
      const updated = {
        ...reqRow,
        status: nextStatus as PurchaseRequisitionRecord['status'],
        approved_by: decision === 'APPROVE' ? actorUid : reqRow.approved_by,
        approved_at: decision === 'APPROVE' ? nowIso : reqRow.approved_at,
        rejection_reason: rejectionReason,
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, requisition: updated };
      await runBatches(env.DB, [
        env.DB
          .prepare(
            `UPDATE purchase_requisitions
             SET status = ?,
                 approved_by = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_by END,
                 approved_at = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_at END,
                 rejection_reason = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          )
          .bind(
            nextStatus,
            nextStatus,
            actorUid,
            nextStatus,
            nowIso,
            rejectionReason,
            nowIso,
            businessId,
            reqId,
            branchId
          ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'purchase_requisitions', reqId, payload, nowIso),
      ]);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        actorUid,
        actorRole: ctx.role,
        eventType: `procurement.requisition.${nextStatus.toLowerCase()}`,
        entityType: 'purchase_requisition',
        entityId: reqId,
        payload: { summary: `Requisition ${reqRow.req_no} ${nextStatus}` },
      });
      return jsonResponse(payload, 200);
    });

    router.post('/api/v2/procurement/requisitions/:id/convert-to-po', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const reqId = String(params.id || '').trim();
      const requestIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const reqRow = await env.DB
          .prepare('SELECT * FROM purchase_requisitions WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, reqId)
          .first<PurchaseRequisitionRecord>();
        if (!reqRow) {
          throw new GuardError(404, 'REQUISITION_NOT_FOUND', `Requisition '${reqId}' not found.`);
        }
        const branchId = resolveBranchId(ctx, reqRow.branch_id);
        requirePermission(ctx, 'purchases.create', branchId);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_orders', branchId);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);
        await assertProcurementWarehouseBranch(env.DB, businessId, branchId, reqRow.warehouse_id);
        if (reqRow.status !== 'APPROVED') {
          throw new GuardError(
            409,
            'REQUISITION_NOT_APPROVED',
            `Requisition must be APPROVED before converting to a PO (current: ${reqRow.status}).`
          );
        }

        const lineRes = await env.DB
          .prepare(
            `SELECT * FROM purchase_requisition_lines
             WHERE business_id = ? AND requisition_id = ?
             ORDER BY line_no ASC LIMIT 200`
          )
          .bind(businessId, reqId)
          .all<PurchaseRequisitionLineRecord>();
        const reqLines = lineRes.results || [];
        if (reqLines.length === 0) {
          throw new GuardError(400, 'EMPTY_REQUISITION_LINES', 'Requisition has no lines to convert.');
        }
        await assertProcurementSkusTenant(env.DB, businessId, reqLines.map((line) => line.sku_id));

        const supplierId =
          cleanText(body.supplier_id, 64) || reqRow.preferred_supplier_id || '';
        if (!supplierId) {
          throw new GuardError(400, 'MISSING_SUPPLIER_ID', 'supplier_id is required to convert PR to PO.');
        }
        const supplier = await resolveSupplierInfo(env.DB, businessId, supplierId, null, branchId);
        const nowIso = new Date().toISOString();
        const poDate = cleanText(body.po_date, 10) || nowIso.slice(0, 10);
        const actorUid = effectiveActorUid(ctx);
        const [rules, taxRules] = await Promise.all([
          ensureDefaultProcurementRulesSeeded(env.DB, businessId, actorUid),
          loadTaxRateRules(env.DB),
        ]);
        const policy = resolveProcurementPolicyBundle(rules, {
          business_id: businessId,
          branch_id: reqRow.branch_id,
          as_of_date: poDate,
        });

        const poLineInputs: PurchaseOrderLineInput[] = reqLines.map((rl) => ({
          sku_id: rl.sku_id,
          item_name: rl.item_name,
          qty_ordered: rl.qty_requested,
          unit_cost_minor: rl.estimated_unit_cost_minor,
          tax_ty_cd: cleanText(body.default_tax_ty_cd, 4) || 'B',
          tax_inclusive: body.tax_inclusive === true,
        }));
        const poCalc = computePurchaseOrderLines({
          lines: poLineInputs,
          poDate,
          taxRules,
        });
        const approvalReq = evaluatePoApprovalRequirement({
          po_total_minor: poCalc.total_minor,
          source_mode: 'REQUISITION',
          policy,
        });

        const poId = nextId('po');
        const poNo = cleanText(body.po_no, 48) || makeDocNo('PO', poDate);
        const expectedDelivery =
          cleanText(body.expected_delivery_date, 10) || reqRow.needed_by_date || null;

        const poObj: PurchaseOrderRecord = {
          id: poId,
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, reqRow.branch_id),
          branch_id: reqRow.branch_id,
          warehouse_id: reqRow.warehouse_id,
          po_no: poNo,
          supplier_id: supplier.id,
          supplier_name: supplier.name,
          requisition_id: reqRow.id,
          source_mode: 'REQUISITION',
          po_date: poDate,
          expected_delivery_date: expectedDelivery,
          status: 'DRAFT',
          required_approvals: approvalReq.required_approvals,
          approval_count: 0,
          approval_id: null,
          approver_uids_json: '[]',
          currency: 'KES',
          fx_rate: 1,
          subtotal_minor: poCalc.subtotal_minor,
          tax_minor: poCalc.tax_minor,
          total_minor: poCalc.total_minor,
          received_value_minor: 0,
          billed_value_minor: 0,
          notes: cleanText(body.notes, 240) || reqRow.notes || null,
          created_by: actorUid,
          idempotency_key: idempotencyKey,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const stmts: D1Statement[] = [
          env.DB
            .prepare(
              `INSERT INTO purchase_orders (
                id, business_id, legal_entity_id, branch_id, warehouse_id, po_no,
                supplier_id, supplier_name, requisition_id, source_mode, po_date,
                expected_delivery_date, status, required_approvals, approval_count,
                approver_uids_json, currency, fx_rate, subtotal_minor, tax_minor, total_minor,
                received_value_minor, billed_value_minor, notes, created_by,
                idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'REQUISITION', ?, ?, 'DRAFT', ?, 0, '[]', 'KES', 1, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`
            )
            .bind(
              poObj.id,
              poObj.business_id,
              poObj.legal_entity_id,
              poObj.branch_id,
              poObj.warehouse_id,
              poObj.po_no,
              poObj.supplier_id,
              poObj.supplier_name,
              poObj.requisition_id,
              poObj.po_date,
              poObj.expected_delivery_date,
              poObj.required_approvals,
              poObj.subtotal_minor,
              poObj.tax_minor,
              poObj.total_minor,
              poObj.notes,
              poObj.created_by,
              idempotencyKey,
              nowIso,
              nowIso
            ),
          env.DB
            .prepare(
              `UPDATE purchase_requisitions
               SET status = 'CONVERTED', converted_po_id = ?, updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(poId, nowIso, businessId, reqId, branchId),
        ];

        const poLines: PurchaseOrderLineRecord[] = poCalc.lines.map((ln) => {
          const lineId = nextId('pol');
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO purchase_order_lines (
                  id, po_id, business_id, line_no, sku_id, item_name,
                  qty_ordered, qty_received, qty_rejected, qty_billed,
                  unit_cost_minor, tax_ty_cd, tax_inclusive, tax_rate_bps,
                  taxable_minor, tax_minor, line_total_minor, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                lineId,
                poId,
                businessId,
                ln.line_no,
                ln.sku_id,
                ln.item_name,
                ln.qty_ordered,
                ln.unit_cost_minor,
                ln.tax_ty_cd,
                ln.tax_inclusive ? 1 : 0,
                ln.tax_rate_bps,
                ln.taxable_minor,
                ln.tax_minor,
                ln.line_total_minor,
                nowIso,
                nowIso
              )
          );
          return {
            id: lineId,
            po_id: poId,
            business_id: businessId,
            line_no: ln.line_no,
            sku_id: ln.sku_id,
            item_name: ln.item_name,
            qty_ordered: ln.qty_ordered,
            qty_received: 0,
            qty_rejected: 0,
            qty_billed: 0,
            unit_cost_minor: ln.unit_cost_minor,
            tax_ty_cd: ln.tax_ty_cd,
            tax_inclusive: ln.tax_inclusive ? 1 : 0,
            tax_rate_bps: ln.tax_rate_bps,
            taxable_minor: ln.taxable_minor,
            tax_minor: ln.tax_minor,
            line_total_minor: ln.line_total_minor,
            created_at: nowIso,
            updated_at: nowIso,
          };
        });

        poObj.lines = poLines;
        const payload = { ok: true, business_id: businessId, purchase_order: poObj };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'purchase_orders',
            poId,
            payload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 3. Purchase Orders & Approval Limits
        router.get('/api/v2/procurement/purchase-orders', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchFilter = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const status = cleanText(url.searchParams.get('status'), 32);

      const poRes = status
        ? await env.DB.prepare(`SELECT * FROM purchase_orders
            WHERE business_id = ? AND status = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY po_date DESC, created_at DESC LIMIT 100`)
            .bind(businessId, status, branchFilter, branchFilter).all<PurchaseOrderRecord>()
        : await env.DB.prepare(`SELECT * FROM purchase_orders
            WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY po_date DESC, created_at DESC LIMIT 100`)
            .bind(businessId, branchFilter, branchFilter).all<PurchaseOrderRecord>();

      const lineRes = await env.DB.prepare(`SELECT * FROM purchase_order_lines
          WHERE business_id = ? AND po_id IN (
            SELECT id FROM purchase_orders
            WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
          ) ORDER BY line_no ASC LIMIT 500`)
        .bind(businessId, businessId, branchFilter, branchFilter).all<PurchaseOrderLineRecord>();
      const linesByPo = new Map<string, PurchaseOrderLineRecord[]>();
      for (const line of lineRes.results || []) {
        const values = linesByPo.get(line.po_id) || [];
        values.push(line);
        linesByPo.set(line.po_id, values);
      }
      const purchase_orders = (poRes.results || []).map((row) => ({ ...row, lines: linesByPo.get(row.id) || [] }));
      return jsonResponse({ ok: true, business_id: businessId, branch_id: scope, purchase_orders });
    });
    router.post('/api/v2/procurement/purchase-orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_orders', branchId);
      if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

      try {
        const supplierId = cleanText(body.supplier_id, 64);
        if (!supplierId) {
          throw new GuardError(400, 'MISSING_SUPPLIER_ID', 'supplier_id is required.');
        }
        const supplier = await resolveSupplierInfo(
          env.DB,
          businessId,
          supplierId,
          cleanText(body.supplier_name, 120),
          branchId
        );
        const nowIso = new Date().toISOString();
        const poDate = cleanText(body.po_date, 10) || nowIso.slice(0, 10);
        const actorUid = effectiveActorUid(ctx);
        const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
        await assertProcurementWarehouseBranch(env.DB, businessId, branchId, warehouseId);

        const [rules, taxRules] = await Promise.all([
          ensureDefaultProcurementRulesSeeded(env.DB, businessId, actorUid),
          loadTaxRateRules(env.DB),
        ]);
        const policy = resolveProcurementPolicyBundle(rules, {
          business_id: businessId,
          branch_id: branchId,
          as_of_date: poDate,
        });

        const lineInputs = (Array.isArray(body.lines) ? body.lines : []) as PurchaseOrderLineInput[];
        const poCalc = computePurchaseOrderLines({
          lines: lineInputs,
          poDate,
          taxRules,
        });

        await assertProcurementSkusTenant(env.DB, businessId, poCalc.lines.map((line) => line.sku_id));

        const approvalReq = evaluatePoApprovalRequirement({
          po_total_minor: poCalc.total_minor,
          source_mode: 'MANUAL',
          policy,
        });

        const poId = nextId('po');
        const poNo = cleanText(body.po_no, 48) || makeDocNo('PO', poDate);
        const expectedDelivery = cleanText(body.expected_delivery_date, 10);

        const poObj: PurchaseOrderRecord = {
          id: poId,
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, branchId),
          branch_id: branchId,
          warehouse_id: warehouseId,
          po_no: poNo,
          supplier_id: supplier.id,
          supplier_name: supplier.name,
          requisition_id: null,
          source_mode: 'MANUAL',
          po_date: poDate,
          expected_delivery_date: expectedDelivery,
          status: 'DRAFT',
          required_approvals: approvalReq.required_approvals,
          approval_count: 0,
          approval_id: null,
          approver_uids_json: '[]',
          currency: 'KES',
          fx_rate: 1,
          subtotal_minor: poCalc.subtotal_minor,
          tax_minor: poCalc.tax_minor,
          total_minor: poCalc.total_minor,
          received_value_minor: 0,
          billed_value_minor: 0,
          notes: cleanText(body.notes, 240),
          created_by: actorUid,
          idempotency_key: idempotencyKey,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const stmts: D1Statement[] = [
          env.DB
            .prepare(
              `INSERT INTO purchase_orders (
                id, business_id, legal_entity_id, branch_id, warehouse_id, po_no,
                supplier_id, supplier_name, requisition_id, source_mode, po_date,
                expected_delivery_date, status, required_approvals, approval_count,
                approver_uids_json, currency, fx_rate, subtotal_minor, tax_minor, total_minor,
                received_value_minor, billed_value_minor, notes, created_by,
                idempotency_key, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'MANUAL', ?, ?, 'DRAFT', ?, 0, '[]', 'KES', 1, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)`
            )
            .bind(
              poObj.id,
              poObj.business_id,
              poObj.legal_entity_id,
              poObj.branch_id,
              poObj.warehouse_id,
              poObj.po_no,
              poObj.supplier_id,
              poObj.supplier_name,
              poObj.po_date,
              poObj.expected_delivery_date,
              poObj.required_approvals,
              poObj.subtotal_minor,
              poObj.tax_minor,
              poObj.total_minor,
              poObj.notes,
              poObj.created_by,
              idempotencyKey,
              nowIso,
              nowIso
            ),
        ];

        const poLines: PurchaseOrderLineRecord[] = poCalc.lines.map((ln) => {
          const lineId = nextId('pol');
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO purchase_order_lines (
                  id, po_id, business_id, line_no, sku_id, item_name,
                  qty_ordered, qty_received, qty_rejected, qty_billed,
                  unit_cost_minor, tax_ty_cd, tax_inclusive, tax_rate_bps,
                  taxable_minor, tax_minor, line_total_minor, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                lineId,
                poId,
                businessId,
                ln.line_no,
                ln.sku_id,
                ln.item_name,
                ln.qty_ordered,
                ln.unit_cost_minor,
                ln.tax_ty_cd,
                ln.tax_inclusive ? 1 : 0,
                ln.tax_rate_bps,
                ln.taxable_minor,
                ln.tax_minor,
                ln.line_total_minor,
                nowIso,
                nowIso
              )
          );
          return {
            id: lineId,
            po_id: poId,
            business_id: businessId,
            line_no: ln.line_no,
            sku_id: ln.sku_id,
            item_name: ln.item_name,
            qty_ordered: ln.qty_ordered,
            qty_received: 0,
            qty_rejected: 0,
            qty_billed: 0,
            unit_cost_minor: ln.unit_cost_minor,
            tax_ty_cd: ln.tax_ty_cd,
            tax_inclusive: ln.tax_inclusive ? 1 : 0,
            tax_rate_bps: ln.tax_rate_bps,
            taxable_minor: ln.taxable_minor,
            tax_minor: ln.tax_minor,
            line_total_minor: ln.line_total_minor,
            created_at: nowIso,
            updated_at: nowIso,
          };
        });

        poObj.lines = poLines;
        const payload = {
          ok: true,
          business_id: businessId,
          purchase_order: poObj,
          approval_requirement: approvalReq,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'purchase_orders',
            poId,
            payload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          actorUid,
          actorRole: ctx.role,
          eventType: 'procurement.po.create',
          entityType: 'purchase_order',
          entityId: poId,
          payload: { summary: `Created PO ${poNo} for ${supplier.name} (${poCalc.total_minor} minor)` },
        });
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    router.post('/api/v2/procurement/purchase-orders/:id/submit', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const poId = String(params.id || '').trim();
      const requestIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const poRow = await env.DB
          .prepare('SELECT * FROM purchase_orders WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, poId)
          .first<PurchaseOrderRecord>();
        if (!poRow) {
          throw new GuardError(404, 'PO_NOT_FOUND', `Purchase order '${poId}' not found.`);
        }
        const branchId = resolveBranchId(ctx, poRow.branch_id);
        requirePermission(ctx, 'purchases.create', branchId);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_orders', branchId);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

        const actorUid = effectiveActorUid(ctx);
        const nowIso = new Date().toISOString();
        const rules = await ensureDefaultProcurementRulesSeeded(env.DB, businessId, actorUid);
        const policy = resolveProcurementPolicyBundle(rules, {
          business_id: businessId,
          branch_id: poRow.branch_id,
          as_of_date: poRow.po_date,
        });

        const transition = evaluatePoSubmitTransition({ po: poRow, policy });
        let approvalId: string | null = null;
        const stmts: D1Statement[] = [];

        if (transition.next_status === 'PENDING_APPROVAL') {
          approvalId = nextId('apr');
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO approvals (
                  id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
                  summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
                  required_approvals, approvals_json, status, created_at, updated_at
                ) VALUES (?, ?, ?, 'purchase_order', ?, 'po_approval', NULL, ?, ?, ?, ?, ?, ?, '[]', 'PENDING', ?, ?)`
              )
              .bind(
                approvalId,
                businessId,
                poRow.branch_id,
                poRow.id,
                `PO ${poRow.po_no} (${poRow.supplier_name}) - ${poRow.total_minor} minor`,
                poRow.total_minor,
                JSON.stringify({ po_id: poRow.id, po_no: poRow.po_no, source_mode: poRow.source_mode }),
                actorUid,
                ctx.username || actorUid,
                transition.required_approvals,
                nowIso,
                nowIso
              )
          );
        }

        stmts.push(
          env.DB
            .prepare(
              `UPDATE purchase_orders
               SET status = ?,
                   required_approvals = ?,
                   approval_id = ?,
                   submitted_by = ?,
                   submitted_at = ?,
                   approved_by = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_by END,
                   approved_at = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_at END,
                   updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(
              transition.next_status,
              transition.required_approvals,
              approvalId,
              actorUid,
              nowIso,
              transition.next_status,
              actorUid,
              transition.next_status,
              nowIso,
              nowIso,
              businessId,
              poId,
              branchId
            )
        );

        const updatedPo: PurchaseOrderRecord = {
          ...poRow,
          status: transition.next_status,
          required_approvals: transition.required_approvals,
          approval_id: approvalId,
          submitted_by: actorUid,
          submitted_at: nowIso,
          approved_by: transition.next_status === 'APPROVED' ? actorUid : poRow.approved_by,
          approved_at: transition.next_status === 'APPROVED' ? nowIso : poRow.approved_at,
          updated_at: nowIso,
        };
        const payload = {
          ok: true,
          business_id: businessId,
          purchase_order: updatedPo,
          tier: transition.tier,
        };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'purchase_orders', poId, payload, nowIso)
        );
        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          actorUid,
          actorRole: ctx.role,
          eventType: 'procurement.po.submit',
          entityType: 'purchase_order',
          entityId: poId,
          payload: { summary: `Submitted PO ${poRow.po_no} -> ${transition.next_status} (req approvals: ${transition.required_approvals})` },
        });
        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    router.post('/api/v2/procurement/purchase-orders/:id/approve', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const poId = String(params.id || '').trim();
      const requestIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const poRow = await env.DB
          .prepare('SELECT * FROM purchase_orders WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, poId)
          .first<PurchaseOrderRecord>();
        if (!poRow) {
          throw new GuardError(404, 'PO_NOT_FOUND', `Purchase order '${poId}' not found.`);
        }
        const branchId = resolveBranchId(ctx, poRow.branch_id);
        requirePermission(ctx, 'purchases.approve', branchId);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_orders', branchId);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

        const actorUid = effectiveActorUid(ctx);
        const nowIso = new Date().toISOString();
        const decision =
          String(body.decision || 'APPROVE').toUpperCase() === 'REJECT' ? 'REJECT' : 'APPROVE';
        const allowOwnerOverride =
          body.allow_owner_override === true && (ctx.role === 'owner' || ctx.role === 'admin');

        const outcome = evaluatePoHumanApproval({
          po: poRow,
          approver_uid: actorUid,
          decision,
          allow_owner_override: allowOwnerOverride,
        });

        const approverUidsJson = JSON.stringify(outcome.next_approver_uids);
        const stmts: D1Statement[] = [
          env.DB
            .prepare(
              `UPDATE purchase_orders
               SET status = ?,
                   approval_count = ?,
                   approver_uids_json = ?,
                   approved_by = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_by END,
                   approved_at = CASE WHEN ? = 'APPROVED' THEN ? ELSE approved_at END,
                   updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(
              outcome.next_status,
              outcome.next_approval_count,
              approverUidsJson,
              outcome.next_status,
              actorUid,
              outcome.next_status,
              nowIso,
              nowIso,
              businessId,
              poId,
              branchId
            ),
        ];

        if (poRow.approval_id) {
          const aprStatus =
            outcome.next_status === 'APPROVED'
              ? 'APPROVED'
              : outcome.next_status === 'CANCELLED'
                ? 'REJECTED'
                : 'PENDING';
          stmts.push(
            env.DB
              .prepare(
                `UPDATE approvals
                 SET status = ?, decided_by_uid = ?, decided_at = ?, updated_at = ?
                 WHERE business_id = ? AND id = ? AND branch_id = ?`
              )
              .bind(
                aprStatus,
                outcome.completed ? actorUid : null,
                outcome.completed ? nowIso : null,
                nowIso,
                businessId,
                poRow.approval_id,
                branchId
              )
          );
        }

        const updatedPo: PurchaseOrderRecord = {
          ...poRow,
          status: outcome.next_status,
          approval_count: outcome.next_approval_count,
          approver_uids_json: approverUidsJson,
          approved_by: outcome.next_status === 'APPROVED' ? actorUid : poRow.approved_by,
          approved_at: outcome.next_status === 'APPROVED' ? nowIso : poRow.approved_at,
          updated_at: nowIso,
        };
        const payload = {
          ok: true,
          business_id: businessId,
          purchase_order: updatedPo,
          completed: outcome.completed,
        };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'purchase_orders', poId, payload, nowIso)
        );
        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          actorUid,
          actorRole: ctx.role,
          eventType: decision === 'APPROVE' ? 'procurement.po.approve' : 'procurement.po.reject',
          entityType: 'purchase_order',
          entityId: poId,
          payload: { summary: `PO ${poRow.po_no} ${decision} (${outcome.next_approval_count}/${poRow.required_approvals}) -> ${outcome.next_status}` },
        });
        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    router.post('/api/v2/procurement/purchase-orders/:id/issue', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const poId = String(params.id || '').trim();
      const requestIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const poRow = await env.DB
          .prepare('SELECT * FROM purchase_orders WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, poId)
          .first<PurchaseOrderRecord>();
        if (!poRow) {
          throw new GuardError(404, 'PO_NOT_FOUND', `Purchase order '${poId}' not found.`);
        }
        const branchId = resolveBranchId(ctx, poRow.branch_id);
        requirePermission(ctx, 'purchases.approve', branchId);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_orders', branchId);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

        if (poRow.status !== 'APPROVED') {
          throw new GuardError(
            409,
            'PO_NOT_APPROVED',
            `PO ${poRow.po_no} must be APPROVED before issuance (current: ${poRow.status}).`
          );
        }

        await assertProcurementSupplierBranch(env.DB, businessId, branchId, poRow.supplier_id);
        const lineRes = await env.DB
          .prepare(
            'SELECT * FROM purchase_order_lines WHERE business_id = ? AND po_id = ? ORDER BY line_no ASC LIMIT 200'
          )
          .bind(businessId, poId)
          .all<PurchaseOrderLineRecord>();
        const poLines = lineRes.results || [];
        const actorUid = effectiveActorUid(ctx);
        const nowIso = new Date().toISOString();

        const stmts: D1Statement[] = [
          env.DB
            .prepare(
              `UPDATE purchase_orders
               SET status = 'ISSUED', issued_by = ?, issued_at = ?, updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(actorUid, nowIso, nowIso, businessId, poId, branchId),
        ];

        for (const ln of poLines) {
          if (ln.sku_id) {
            stmts.push(
              env.DB
                .prepare(
                  `INSERT INTO supplier_price_history (
                    id, business_id, branch_id, supplier_id, supplier_name, sku_id, item_name,
                    unit_cost_minor, currency, source_type, source_id, effective_date, created_by, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PO', ?, ?, ?, ?)`
                )
                .bind(
                  nextId('sph'),
                  businessId,
                  poRow.branch_id,
                  poRow.supplier_id,
                  poRow.supplier_name,
                  ln.sku_id,
                  ln.item_name,
                  ln.unit_cost_minor,
                  poRow.currency || 'KES',
                  poRow.id,
                  poRow.po_date,
                  actorUid,
                  nowIso
                )
            );
          }
        }

        const updatedPo: PurchaseOrderRecord = {
          ...poRow,
          status: 'ISSUED',
          issued_by: actorUid,
          issued_at: nowIso,
          updated_at: nowIso,
          lines: poLines,
        };
        const payload = { ok: true, business_id: businessId, purchase_order: updatedPo };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'purchase_orders', poId, payload, nowIso)
        );
        await runBatches(env.DB, stmts);
        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          actorUid,
          actorRole: ctx.role,
          eventType: 'procurement.po.issue',
          entityType: 'purchase_order',
          entityId: poId,
          payload: { summary: `Issued PO ${poRow.po_no} to ${poRow.supplier_name}` },
        });
        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    router.post('/api/v2/procurement/purchase-orders/:id/cancel', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const poId = String(params.id || '').trim();
      const requestIdempotencyKey = requireIdempotencyKey(request, body);

      const poRow = await env.DB
        .prepare('SELECT * FROM purchase_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, poId)
        .first<PurchaseOrderRecord>();
      if (!poRow) {
        throw new GuardError(404, 'PO_NOT_FOUND', `Purchase order '${poId}' not found.`);
      }
      const branchId = resolveBranchId(ctx, poRow.branch_id);
      requirePermission(ctx, 'purchases.approve', branchId);
      const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
      const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_orders', branchId);
      if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

      if (
        poRow.status !== 'DRAFT' &&
        poRow.status !== 'PENDING_APPROVAL' &&
        poRow.status !== 'APPROVED'
      ) {
        throw new GuardError(
          409,
          'PO_CANNOT_CANCEL',
          `Cannot cancel PO in status '${poRow.status}'.`
        );
      }

      const nowIso = new Date().toISOString();
      const updatedPo = { ...poRow, status: 'CANCELLED' as const, updated_at: nowIso };
      const payload = { ok: true, business_id: businessId, purchase_order: updatedPo };
      await runBatches(env.DB, [
        env.DB
          .prepare(`UPDATE purchase_orders SET status = 'CANCELLED', updated_at = ? WHERE business_id = ? AND id = ? AND branch_id = ?`)
          .bind(nowIso, businessId, poId, branchId),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'purchase_orders', poId, payload, nowIso),
      ]);
      return jsonResponse(payload, 200);
    });

    // 4. Goods Received Notes (GRN) with Partial Deliveries & GL Inventory/GRNI Posting
        router.get('/api/v2/procurement/grns', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchFilter = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const poId = cleanText(url.searchParams.get('po_id'), 64);
      if (poId) {
        const storedBranchId = await resolveProcurementParentBranch(env.DB, 'purchase_orders', businessId, poId);
        const authorizedBranchId = resolveBranchId(ctx, storedBranchId);
        if (branchFilter && authorizedBranchId !== branchFilter) {
          throw new GuardError(404, 'PURCHASE_ORDER_NOT_FOUND', 'Purchase order not found.');
        }
      }

      const grnRes = poId
        ? await env.DB.prepare(`SELECT * FROM goods_received_notes
            WHERE business_id = ? AND po_id = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY received_date DESC, created_at DESC LIMIT 100`)
            .bind(businessId, poId, branchFilter, branchFilter).all<GoodsReceivedNoteRecord>()
        : await env.DB.prepare(`SELECT * FROM goods_received_notes
            WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY received_date DESC, created_at DESC LIMIT 100`)
            .bind(businessId, branchFilter, branchFilter).all<GoodsReceivedNoteRecord>();

      const lineRes = await env.DB.prepare(`SELECT * FROM goods_received_note_lines
          WHERE business_id = ? AND grn_id IN (
            SELECT id FROM goods_received_notes
            WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
          ) ORDER BY line_no ASC LIMIT 500`)
        .bind(businessId, businessId, branchFilter, branchFilter).all<GrnLineRecord>();
      const linesByGrn = new Map<string, GrnLineRecord[]>();
      for (const line of lineRes.results || []) {
        const values = linesByGrn.get(line.grn_id) || [];
        values.push(line);
        linesByGrn.set(line.grn_id, values);
      }
      const grns = (grnRes.results || []).map((row) => ({ ...row, lines: linesByGrn.get(row.id) || [] }));
      return jsonResponse({ ok: true, business_id: businessId, branch_id: scope, grns });
    });
    router.post('/api/v2/procurement/grns', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const poId = cleanText(body.po_id, 64);
        if (!poId) {
          throw new GuardError(400, 'MISSING_PO_ID', 'po_id is required to record a GRN.');
        }

        const poRow = await env.DB
          .prepare('SELECT * FROM purchase_orders WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, poId)
          .first<PurchaseOrderRecord>();
        if (!poRow) {
          throw new GuardError(404, 'PO_NOT_FOUND', `Purchase order '${poId}' not found.`);
        }
        const branchId = resolveBranchId(ctx, poRow.branch_id);
        requirePermission(ctx, 'purchases.create', branchId);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'goods_received_notes', branchId);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);
        await assertProcurementWarehouseBranch(env.DB, businessId, branchId, poRow.warehouse_id);
        await assertProcurementSupplierBranch(env.DB, businessId, branchId, poRow.supplier_id);

        const poLinesRes = await env.DB
          .prepare('SELECT * FROM purchase_order_lines WHERE business_id = ? AND po_id = ? ORDER BY line_no ASC LIMIT 200')
          .bind(businessId, poId)
          .all<PurchaseOrderLineRecord>();
        const poLines = poLinesRes.results || [];
        const grnInputs = (Array.isArray(body.lines) ? body.lines : []) as GrnLineInput[];
        const validated = validateGrnReceiptLines({
          po: poRow,
          poLines,
          grnInputs,
        });

        const nowIso = new Date().toISOString();
        const receivedDate = cleanText(body.received_date, 10) || nowIso.slice(0, 10);
        const actorUid = effectiveActorUid(ctx);
        const grnId = nextId('grn');
        const grnNo = cleanText(body.grn_no, 48) || makeDocNo('GRN', receivedDate);
        const invAcct = cleanText(body.inventory_account_code, 16) || '1300';
        const grniAcct = cleanText(body.grni_account_code, 16) || GRNI_CLEARING_CODE;

        const [coa, rules] = await Promise.all([
          ensureProcurementCoa(env.DB, businessId),
          ensureDefaultProcurementRulesSeeded(env.DB, businessId, actorUid),
        ]);
        const policy = resolveProcurementPolicyBundle(rules, {
          business_id: businessId,
          branch_id: poRow.branch_id,
          as_of_date: receivedDate,
        });

        const journalInput = buildGrnJournalInput({
          grn_id: grnId,
          grn_no: grnNo,
          po_no: poRow.po_no,
          business_id: businessId,
          legal_entity_id: poRow.legal_entity_id,
          branch_id: poRow.branch_id,
          received_date: receivedDate,
          supplier_name: poRow.supplier_name,
          accepted_value_minor: validated.accepted_value_minor,
          inventory_account_code: invAcct,
          grni_account_code: grniAcct,
          currency: poRow.currency,
          created_by: actorUid,
        });

        const extraStatements: D1Statement[] = [
          env.DB
            .prepare(
              `INSERT INTO goods_received_notes (
                id, business_id, legal_entity_id, branch_id, warehouse_id, grn_no, po_id,
                supplier_id, supplier_name, received_date, promised_date, delivery_note_ref,
                is_partial, status, total_received_qty, total_accepted_qty, total_rejected_qty,
                accepted_value_minor, grni_account_code, inventory_account_code, journal_id,
                received_by, notes, idempotency_key, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'POSTED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              grnId,
              businessId,
              poRow.legal_entity_id || null,
              poRow.branch_id,
              poRow.warehouse_id,
              grnNo,
              poRow.id,
              poRow.supplier_id,
              poRow.supplier_name,
              receivedDate,
              poRow.expected_delivery_date || null,
              cleanText(body.delivery_note_ref, 64),
              validated.is_partial ? 1 : 0,
              validated.total_delivered_qty,
              validated.total_accepted_qty,
              validated.total_rejected_qty,
              validated.accepted_value_minor,
              grniAcct,
              invAcct,
              journalInput.id!,
              actorUid,
              cleanText(body.notes, 240),
              idempotencyKey,
              nowIso
            ),
          env.DB
            .prepare(
              `UPDATE purchase_orders
               SET status = ?,
                   received_value_minor = received_value_minor + ?,
                   updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(
              validated.next_po_status,
              validated.accepted_value_minor,
              nowIso,
              businessId,
              poRow.id,
              branchId
            ),
        ];

        await assertProcurementSkusTenant(env.DB, businessId, validated.lines.map((line) => line.sku_id));

        const grnLineRecords: GrnLineRecord[] = [];
        for (const ln of validated.lines) {
          const grnLineId = nextId('grnl');
          grnLineRecords.push({
            id: grnLineId,
            grn_id: grnId,
            po_id: poRow.id,
            po_line_id: ln.po_line_id,
            business_id: businessId,
            line_no: ln.line_no,
            sku_id: ln.sku_id,
            item_name: ln.item_name,
            qty_delivered: ln.qty_delivered,
            qty_accepted: ln.qty_accepted,
            qty_rejected: ln.qty_rejected,
            rejection_reason: ln.rejection_reason,
            unit_cost_minor: ln.unit_cost_minor,
            accepted_value_minor: ln.accepted_value_minor,
            qty_matched: 0,
            batch_no: ln.batch_no,
            expiry_date: ln.expiry_date,
            created_at: nowIso,
          });

          extraStatements.push(
            env.DB
              .prepare(
                `INSERT INTO goods_received_note_lines (
                  id, grn_id, po_id, po_line_id, business_id, line_no, sku_id, item_name,
                  qty_delivered, qty_accepted, qty_rejected, rejection_reason,
                  unit_cost_minor, accepted_value_minor, qty_matched, batch_no, expiry_date, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
              )
              .bind(
                grnLineId,
                grnId,
                poRow.id,
                ln.po_line_id,
                businessId,
                ln.line_no,
                ln.sku_id,
                ln.item_name,
                ln.qty_delivered,
                ln.qty_accepted,
                ln.qty_rejected,
                ln.rejection_reason,
                ln.unit_cost_minor,
                ln.accepted_value_minor,
                ln.batch_no,
                ln.expiry_date,
                nowIso
              ),
            env.DB
              .prepare(
                `UPDATE purchase_order_lines
                 SET qty_received = ?, qty_rejected = ?, updated_at = ?
                 WHERE business_id = ? AND id = ? AND po_id = ?`
              )
              .bind(
                ln.next_po_qty_received,
                ln.next_po_qty_rejected,
                nowIso,
                businessId,
                ln.po_line_id,
                poId
              )
          );

          if (ln.sku_id && ln.qty_accepted > 0) {
            extraStatements.push(
              env.DB
                .prepare(
                  `INSERT INTO vendor_stock_levels (
                    business_id, sku_id, branch_id, warehouse_id, qty, initial_qty,
                    safety_buffer, reorder_level, reserved_qty, rev, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, 1, ?)
                  ON CONFLICT(business_id, sku_id, branch_id, warehouse_id) DO UPDATE SET
                    qty = qty + excluded.qty,
                    rev = rev + 1,
                    updated_at = excluded.updated_at`
                )
                .bind(
                  businessId,
                  ln.sku_id,
                  poRow.branch_id,
                  poRow.warehouse_id,
                  ln.qty_accepted,
                  ln.qty_accepted,
                  nowIso
                ),
              env.DB
                .prepare(
                  `INSERT INTO supplier_price_history (
                    id, business_id, branch_id, supplier_id, supplier_name, sku_id, item_name,
                    unit_cost_minor, currency, source_type, source_id, effective_date, created_by, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'GRN', ?, ?, ?, ?)`
                )
                .bind(
                  nextId('sph'),
                  businessId,
                  poRow.branch_id,
                  poRow.supplier_id,
                  poRow.supplier_name,
                  ln.sku_id,
                  ln.item_name,
                  ln.unit_cost_minor,
                  poRow.currency || 'KES',
                  grnId,
                  receivedDate,
                  actorUid,
                  nowIso
                )
            );
          }
        }

        const grnRecord: GoodsReceivedNoteRecord = {
          id: grnId,
          business_id: businessId,
          legal_entity_id: poRow.legal_entity_id,
          branch_id: poRow.branch_id,
          warehouse_id: poRow.warehouse_id,
          grn_no: grnNo,
          po_id: poRow.id,
          supplier_id: poRow.supplier_id,
          supplier_name: poRow.supplier_name,
          received_date: receivedDate,
          promised_date: poRow.expected_delivery_date,
          delivery_note_ref: cleanText(body.delivery_note_ref, 64),
          is_partial: validated.is_partial ? 1 : 0,
          status: 'POSTED',
          total_received_qty: validated.total_delivered_qty,
          total_accepted_qty: validated.total_accepted_qty,
          total_rejected_qty: validated.total_rejected_qty,
          accepted_value_minor: validated.accepted_value_minor,
          grni_account_code: grniAcct,
          inventory_account_code: invAcct,
          journal_id: journalInput.id!,
          received_by: actorUid,
          notes: cleanText(body.notes, 240),
          idempotency_key: idempotencyKey,
          created_at: nowIso,
          lines: grnLineRecords,
        };

        const payload = {
          ok: true,
          business_id: businessId,
          grn: grnRecord,
          po_status: validated.next_po_status,
          journal_id: journalInput.id!,
        };

        extraStatements.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'goods_received_notes',
            grnId,
            payload,
            nowIso
          )
        );

        await postJournal(env.DB, journalInput, `j_grn_${idempotencyKey}`, {
          coa,
          extraStatements,
        });

        if (resolveConsolidatedOrBranchScope(ctx, null) === '__consolidated__') {
          await computeAndPersistSupplierScore(env.DB, {
            businessId,
            supplierId: poRow.supplier_id,
            supplierName: poRow.supplier_name,
            asOfDate: receivedDate,
            policy,
          });
        }

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          actorUid,
          actorRole: ctx.role,
          eventType: 'procurement.grn.post',
          entityType: 'goods_received_note',
          entityId: grnId,
          payload: { summary: `Posted GRN ${grnNo} for PO ${poRow.po_no} (${validated.total_accepted_qty} accepted, ${validated.accepted_value_minor} minor)` },
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 5. Three-Way Matching (PO <-> GRN <-> Supplier Bill)
        router.get('/api/v2/procurement/three-way-match', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchFilter = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const poId = cleanText(url.searchParams.get('po_id'), 64);
      if (poId) {
        const storedBranchId = await resolveProcurementParentBranch(env.DB, 'purchase_orders', businessId, poId);
        const authorizedBranchId = resolveBranchId(ctx, storedBranchId);
        if (branchFilter && authorizedBranchId !== branchFilter) {
          throw new GuardError(404, 'PURCHASE_ORDER_NOT_FOUND', 'Purchase order not found.');
        }
      }
      const matchRes = poId
        ? await env.DB.prepare(`SELECT * FROM procurement_three_way_matches
            WHERE business_id = ? AND po_id = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY match_date DESC, created_at DESC LIMIT 100`)
            .bind(businessId, poId, branchFilter, branchFilter).all<ThreeWayMatchRecord>()
        : await env.DB.prepare(`SELECT * FROM procurement_three_way_matches
            WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY match_date DESC, created_at DESC LIMIT 100`)
            .bind(businessId, branchFilter, branchFilter).all<ThreeWayMatchRecord>();
      return jsonResponse({ ok: true, business_id: businessId, branch_id: scope, matches: matchRes.results || [] });
    });
    router.post('/api/v2/procurement/three-way-match', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const requestIdempotencyKey = requireIdempotencyKey(request, body);

      try {
        const poId = cleanText(body.po_id, 64);
        const billNo = cleanText(body.bill_no, 64);
        if (!poId || !billNo) {
          throw new GuardError(
            400,
            'MISSING_MATCH_FIELDS',
            'po_id and bill_no are required for three-way matching.'
          );
        }

        // Resolve and authorize the stored PO branch before loading dependent rows or replaying a key.
        const poRow = await env.DB
          .prepare('SELECT * FROM purchase_orders WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, poId)
          .first<PurchaseOrderRecord>();
        if (!poRow) {
          throw new GuardError(404, 'PO_NOT_FOUND', `Purchase order '${poId}' not found.`);
        }
        const branchId = resolveBranchId(ctx, poRow.branch_id);
        requirePermission(ctx, 'purchases.approve', branchId);
        const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;
        const prior =
          await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'procurement_three_way_matches', branchId) ??
          await checkBranchScopedProcurementReplay(env.DB, businessId, requestIdempotencyKey, 'procurement_three_way_matches', branchId);
        if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

        await assertProcurementWarehouseBranch(env.DB, businessId, branchId, poRow.warehouse_id);
        await assertProcurementSupplierBranch(env.DB, businessId, branchId, poRow.supplier_id);
        const branchEntity = await env.DB
          .prepare('SELECT legal_entity_id FROM branches WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId)
          .first<{ legal_entity_id: string | null }>();
        const expectedLegalEntityId = poRow.legal_entity_id || branchEntity?.legal_entity_id || null;

        let linkedBillId = cleanText(body.bill_id, 64);
        if (linkedBillId) {
          const linkedBill = await env.DB
            .prepare('SELECT id, legal_entity_id, branch_id, supplier_id, bill_no, status FROM ap_bills WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, linkedBillId)
            .first<{ id: string; legal_entity_id: string | null; branch_id: string; supplier_id: string; bill_no: string; status: string }>();
          const normalizedBillNo = billNo.trim().replace(/\s+/g, ' ').toUpperCase();
          if (
            !linkedBill ||
            linkedBill.branch_id !== branchId ||
            linkedBill.supplier_id !== poRow.supplier_id ||
            (linkedBill.legal_entity_id && expectedLegalEntityId && linkedBill.legal_entity_id !== expectedLegalEntityId) ||
            linkedBill.bill_no.trim().replace(/\s+/g, ' ').toUpperCase() !== normalizedBillNo ||
            !['OPEN', 'PARTIAL'].includes(linkedBill.status)
          ) {
            throw new GuardError(404, 'BILL_NOT_FOUND', 'Supplier bill not found for this purchase order.');
          }
        }

        const [poLinesRes, grnsRes, grnLinesRes] = await Promise.all([
          env.DB
            .prepare(
              'SELECT * FROM purchase_order_lines WHERE business_id = ? AND po_id = ? ORDER BY line_no ASC LIMIT 200'
            )
            .bind(businessId, poId)
            .all<PurchaseOrderLineRecord>(),
          env.DB
            .prepare(
              `SELECT * FROM goods_received_notes
               WHERE business_id = ? AND po_id = ? AND branch_id = ? AND status != 'VOID'
               ORDER BY received_date ASC LIMIT 100`
            )
            .bind(businessId, poId, branchId)
            .all<GoodsReceivedNoteRecord>(),
          env.DB
            .prepare(
              `SELECT grnl.* FROM goods_received_note_lines grnl
               INNER JOIN goods_received_notes grn
                 ON grn.business_id = grnl.business_id AND grn.id = grnl.grn_id
               WHERE grnl.business_id = ? AND grnl.po_id = ? AND grn.branch_id = ?
               ORDER BY grnl.line_no ASC LIMIT 500`
            )
            .bind(businessId, poId, branchId)
            .all<GrnLineRecord>(),
        ]);

        const poLines = poLinesRes.results || [];
        const grns = grnsRes.results || [];
        const grnLines = grnLinesRes.results || [];
        if (grns.length === 0 || grnLines.length === 0) {
          throw new GuardError(
            409,
            'NO_GRN_FOR_PO',
            `Cannot perform 3-way match on PO ${poRow.po_no}: no Goods Received Notes recorded yet.`
          );
        }

        const nowIso = new Date().toISOString();
        const matchDate = cleanText(body.match_date, 10) || nowIso.slice(0, 10);
        const actorUid = effectiveActorUid(ctx);
        const matchId = nextId('twm');
        const matchNo = cleanText(body.match_no, 48) || makeDocNo('MATCH', matchDate);
        const allowOverride = body.allow_override === true;
        const varianceReason = cleanText(body.variance_reason, 240);

        const [coa, rules, taxRules, supplier] = await Promise.all([
          ensureProcurementCoa(env.DB, businessId),
          ensureDefaultProcurementRulesSeeded(env.DB, businessId, actorUid),
          loadTaxRateRules(env.DB),
          resolveSupplierInfo(env.DB, businessId, poRow.supplier_id, poRow.supplier_name, branchId),
        ]);
        const policy = resolveProcurementPolicyBundle(rules, {
          business_id: businessId,
          branch_id: poRow.branch_id,
          as_of_date: matchDate,
        });

        const billLineInputs = (Array.isArray(body.bill_lines)
          ? body.bill_lines
          : []) as ThreeWayMatchBillLineInput[];

        const evalResult = evaluateThreeWayMatch({
          match_id: matchId,
          business_id: businessId,
          po: poRow,
          poLines,
          grnLines,
          billLines: billLineInputs,
          matchDate,
          taxRules,
          policy,
          allowOverride,
          overrideApprovedBy: allowOverride ? actorUid : null,
          varianceReason,
        });

        const grnIdsJson = JSON.stringify(grns.map((g) => g.id));
        const baseStatements: D1Statement[] = [];
        for (const ln of evalResult.lines) {
          baseStatements.push(
            env.DB
              .prepare(
                `INSERT INTO procurement_three_way_match_lines (
                  id, match_id, business_id, po_line_id, grn_line_id, sku_id, item_name,
                  po_qty, grn_qty, bill_qty, qty_variance, po_unit_cost_minor, bill_unit_cost_minor,
                  price_variance_minor, bill_tax_minor, bill_line_total_minor, line_status, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                ln.id,
                matchId,
                businessId,
                ln.po_line_id,
                ln.grn_line_id,
                ln.sku_id,
                ln.item_name,
                ln.po_qty,
                ln.grn_qty,
                ln.bill_qty,
                ln.qty_variance,
                ln.po_unit_cost_minor,
                ln.bill_unit_cost_minor,
                ln.price_variance_minor,
                ln.bill_tax_minor,
                ln.bill_line_total_minor,
                ln.line_status,
                nowIso
              )
          );
        }

        if (!evalResult.should_post_journal) {
          const blockedMatch: ThreeWayMatchRecord = {
            id: matchId,
            business_id: businessId,
            legal_entity_id: poRow.legal_entity_id,
            branch_id: poRow.branch_id,
            match_no: matchNo,
            po_id: poRow.id,
            supplier_id: poRow.supplier_id,
            bill_id: linkedBillId,
            bill_no: billNo,
            match_date: matchDate,
            grn_ids_json: grnIdsJson,
            match_status: evalResult.match_status,
            qty_variance: evalResult.total_qty_variance,
            price_variance_minor: evalResult.total_price_variance_minor,
            tax_variance_minor: 0,
            grni_cleared_minor: evalResult.grni_cleared_minor,
            input_vat_minor: evalResult.input_vat_minor,
            ppv_minor: evalResult.ppv_minor,
            bill_total_minor: evalResult.bill_total_minor,
            variance_reason: varianceReason || 'Exceeded 3-way tolerance limits',
            override_approved_by: null,
            journal_id: null,
            created_by: actorUid,
            idempotency_key: idempotencyKey,
            created_at: nowIso,
            lines: evalResult.lines,
          };
          const payload = {
            ok: true,
            posted: false,
            business_id: businessId,
            match: blockedMatch,
          };
          baseStatements.unshift(
            env.DB
              .prepare(
                `INSERT INTO procurement_three_way_matches (
                  id, business_id, legal_entity_id, branch_id, match_no, po_id, supplier_id,
                  bill_id, bill_no, match_date, grn_ids_json, match_status, qty_variance,
                  price_variance_minor, tax_variance_minor, grni_cleared_minor, input_vat_minor,
                  ppv_minor, bill_total_minor, variance_reason, override_approved_by,
                  journal_id, created_by, idempotency_key, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'BLOCKED_VARIANCE', ?, ?, 0, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?)`
              )
              .bind(
                matchId,
                businessId,
                poRow.legal_entity_id || null,
                poRow.branch_id,
                matchNo,
                poRow.id,
                poRow.supplier_id,
                linkedBillId,
                billNo,
                matchDate,
                grnIdsJson,
                evalResult.total_qty_variance,
                evalResult.total_price_variance_minor,
                evalResult.grni_cleared_minor,
                evalResult.input_vat_minor,
                evalResult.ppv_minor,
                evalResult.bill_total_minor,
                blockedMatch.variance_reason,
                actorUid,
                idempotencyKey,
                nowIso
              )
          );
          baseStatements.push(
            buildIdempotencyStatement(
              env.DB,
              businessId,
              idempotencyKey,
              'procurement_three_way_matches',
              matchId,
              payload,
              nowIso
            )
          );
          await runBatches(env.DB, baseStatements);
          if (resolveConsolidatedOrBranchScope(ctx, null) === '__consolidated__') {
            await computeAndPersistSupplierScore(env.DB, {
              businessId,
              supplierId: poRow.supplier_id,
              supplierName: poRow.supplier_name,
              asOfDate: matchDate,
              policy,
            });
          }
          return jsonResponse(payload, 200);
        }

        // Build balanced 3-way clearing journal (DR GRNI + DR Input VAT + DR/CR PPV / CR AP)
        const journalInput = buildThreeWayMatchJournalInput({
          match_id: matchId,
          match_no: matchNo,
          bill_no: billNo,
          po_no: poRow.po_no,
          business_id: businessId,
          legal_entity_id: poRow.legal_entity_id,
          branch_id: poRow.branch_id,
          match_date: matchDate,
          supplier_name: supplier.name,
          grni_cleared_minor: evalResult.grni_cleared_minor,
          input_vat_minor: evalResult.input_vat_minor,
          ppv_minor: evalResult.ppv_minor,
          bill_total_minor: evalResult.bill_total_minor,
          payable_account_code: supplier.payable_account_code,
          currency: poRow.currency,
          created_by: actorUid,
        });

        // Create AP bill record if not linking an existing one
        if (!linkedBillId) {
          linkedBillId = nextId('apb');
          const dueDate =
            cleanText(body.due_date, 10) ||
            new Date(
              Date.parse(`${matchDate}T00:00:00Z`) + supplier.payment_terms_days * 86_400_000
            )
              .toISOString()
              .slice(0, 10);
          const normRef = billNo.trim().replace(/\s+/g, ' ').toUpperCase();
          baseStatements.push(
            env.DB
              .prepare(
                `INSERT INTO ap_bills (
                  id, business_id, legal_entity_id, branch_id, supplier_id, bill_no,
                  bill_reference_norm, bill_date, due_date, discount_bps, max_discount_minor,
                  currency, fx_rate, payable_account_code, expense_or_asset_account_code,
                  subtotal_minor, tax_minor, total_minor, paid_minor, discount_taken_minor,
                  credited_minor, balance_minor, status, journal_id, idempotency_key, notes, created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, 1, ?, ?, ?, ?, ?, 0, 0, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                linkedBillId,
                businessId,
                poRow.legal_entity_id || null,
                poRow.branch_id,
                poRow.supplier_id,
                billNo,
                normRef,
                matchDate,
                dueDate,
                poRow.currency || 'KES',
                supplier.payable_account_code,
                GRNI_CLEARING_CODE,
                evalResult.bill_subtotal_minor,
                evalResult.input_vat_minor,
                evalResult.bill_total_minor,
                evalResult.bill_total_minor,
                journalInput.id!,
                `apb_3way_${idempotencyKey}`,
                `3-way matched against PO ${poRow.po_no} (${matchNo})`,
                actorUid,
                nowIso,
                nowIso
              )
          );
        }

        // Track matched quantities on GRN lines & PO lines + supplier price history (BILL)
        const billedByPoLine = new Map<string, number>();
        for (const ln of evalResult.lines) {
          billedByPoLine.set(
            ln.po_line_id,
            (billedByPoLine.get(ln.po_line_id) ?? 0) + ln.bill_qty
          );
          if (ln.grn_line_id) {
            baseStatements.push(
              env.DB
                .prepare(
                  `UPDATE goods_received_note_lines
                   SET qty_matched = MIN(qty_accepted, qty_matched + ?)
                   WHERE business_id = ? AND id = ? AND po_id = ? AND grn_id IN (
                     SELECT id FROM goods_received_notes WHERE business_id = ? AND po_id = ? AND branch_id = ?
                   )`
                )
                .bind(ln.bill_qty, businessId, ln.grn_line_id, poRow.id, businessId, poRow.id, branchId)
            );
          }
          baseStatements.push(
            env.DB
              .prepare(
                `UPDATE purchase_order_lines
                 SET qty_billed = qty_billed + ?, updated_at = ?
                 WHERE business_id = ? AND id = ? AND po_id = ?`
              )
              .bind(ln.bill_qty, nowIso, businessId, ln.po_line_id, poRow.id)
          );
          if (ln.sku_id) {
            baseStatements.push(
              env.DB
                .prepare(
                  `INSERT INTO supplier_price_history (
                    id, business_id, branch_id, supplier_id, supplier_name, sku_id, item_name,
                    unit_cost_minor, currency, source_type, source_id, effective_date, created_by, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'BILL', ?, ?, ?, ?)`
                )
                .bind(
                  nextId('sph'),
                  businessId,
                  poRow.branch_id,
                  poRow.supplier_id,
                  poRow.supplier_name,
                  ln.sku_id,
                  ln.item_name,
                  ln.bill_unit_cost_minor,
                  poRow.currency || 'KES',
                  matchId,
                  matchDate,
                  actorUid,
                  nowIso
                )
            );
          }
        }

        const allPoLinesBilled =
          poRow.status === 'RECEIVED' &&
          poLines.every((pl) => {
            const added = billedByPoLine.get(pl.id) ?? 0;
            return Number(pl.qty_billed || 0) + added >= Number(pl.qty_ordered) - 0.001;
          });

        baseStatements.push(
          env.DB
            .prepare(
              `UPDATE purchase_orders
               SET billed_value_minor = billed_value_minor + ?,
                   status = CASE WHEN ? = 1 THEN 'CLOSED' ELSE status END,
                   updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            )
            .bind(
              evalResult.bill_total_minor,
              allPoLinesBilled ? 1 : 0,
              nowIso,
              businessId,
              poRow.id,
              branchId
            ),
          env.DB
            .prepare(
              `UPDATE goods_received_notes
               SET status = 'MATCHED'
               WHERE business_id = ? AND po_id = ? AND branch_id = ? AND status = 'POSTED'`
            )
            .bind(businessId, poRow.id, branchId)
        );

        baseStatements.unshift(
          env.DB
            .prepare(
              `INSERT INTO procurement_three_way_matches (
                id, business_id, legal_entity_id, branch_id, match_no, po_id, supplier_id,
                bill_id, bill_no, match_date, grn_ids_json, match_status, qty_variance,
                price_variance_minor, tax_variance_minor, grni_cleared_minor, input_vat_minor,
                ppv_minor, bill_total_minor, variance_reason, override_approved_by,
                journal_id, created_by, idempotency_key, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              matchId,
              businessId,
              poRow.legal_entity_id || null,
              poRow.branch_id,
              matchNo,
              poRow.id,
              poRow.supplier_id,
              linkedBillId,
              billNo,
              matchDate,
              grnIdsJson,
              evalResult.match_status,
              evalResult.total_qty_variance,
              evalResult.total_price_variance_minor,
              evalResult.grni_cleared_minor,
              evalResult.input_vat_minor,
              evalResult.ppv_minor,
              evalResult.bill_total_minor,
              varianceReason,
              evalResult.match_status === 'APPROVED_OVERRIDE' ? actorUid : null,
              journalInput.id!,
              actorUid,
              idempotencyKey,
              nowIso
            )
        );

        const matchRecord: ThreeWayMatchRecord = {
          id: matchId,
          business_id: businessId,
          legal_entity_id: poRow.legal_entity_id,
          branch_id: poRow.branch_id,
          match_no: matchNo,
          po_id: poRow.id,
          supplier_id: poRow.supplier_id,
          bill_id: linkedBillId,
          bill_no: billNo,
          match_date: matchDate,
          grn_ids_json: grnIdsJson,
          match_status: evalResult.match_status,
          qty_variance: evalResult.total_qty_variance,
          price_variance_minor: evalResult.total_price_variance_minor,
          tax_variance_minor: 0,
          grni_cleared_minor: evalResult.grni_cleared_minor,
          input_vat_minor: evalResult.input_vat_minor,
          ppv_minor: evalResult.ppv_minor,
          bill_total_minor: evalResult.bill_total_minor,
          variance_reason: varianceReason,
          override_approved_by: evalResult.match_status === 'APPROVED_OVERRIDE' ? actorUid : null,
          journal_id: journalInput.id!,
          created_by: actorUid,
          idempotency_key: idempotencyKey,
          created_at: nowIso,
          lines: evalResult.lines,
        };

        const payload = {
          ok: true,
          posted: true,
          business_id: businessId,
          match: matchRecord,
          bill_id: linkedBillId,
          journal_id: journalInput.id!,
        };

        baseStatements.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'procurement_three_way_matches',
            matchId,
            payload,
            nowIso
          )
        );

        await postJournal(env.DB, journalInput, `j_3way_${idempotencyKey}`, {
          coa,
          extraStatements: baseStatements,
        });

        if (resolveConsolidatedOrBranchScope(ctx, null) === '__consolidated__') {
          await computeAndPersistSupplierScore(env.DB, {
            businessId,
            supplierId: poRow.supplier_id,
            supplierName: poRow.supplier_name,
            asOfDate: matchDate,
            policy,
          });
        }

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId: poRow.branch_id,
          actorUid,
          actorRole: ctx.role,
          eventType: 'procurement.three_way_match.post',
          entityType: 'procurement_three_way_match',
          entityId: matchId,
          payload: { summary: `3-Way Match ${matchNo} (${evalResult.match_status}): PO ${poRow.po_no} vs Bill ${billNo}` },
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 6. Supplier Evaluation Scores
    router.get('/api/v2/procurement/suppliers/scores', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      if (scope !== '__consolidated__') throw new GuardError(403, 'CONSOLIDATED_ACCESS_REQUIRED', 'Supplier scores require consolidated access.');
      requirePermission(ctx, 'reports.view');
      const res = await env.DB
        .prepare(
          `SELECT * FROM supplier_score_snapshots
           WHERE business_id = ?
           ORDER BY composite_score_bps DESC, supplier_name ASC
           LIMIT 100`
        )
        .bind(businessId)
        .all<SupplierScoreSnapshot>();

      return jsonResponse({ ok: true, business_id: businessId, scores: res.results || [] });
    });

    router.post('/api/v2/procurement/suppliers/scores/recompute', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const scope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      if (scope !== '__consolidated__') throw new GuardError(403, 'CONSOLIDATED_ACCESS_REQUIRED', 'Supplier score recomputation requires consolidated access.');
      requirePermission(ctx, 'purchases.approve');
      const branchId = '__consolidated__';
      const idempotencyKey = requireIdempotencyKey(request, body);

      const prior = await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'supplier_score_snapshots', '__consolidated__');
      if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

      try {
        const actorUid = effectiveActorUid(ctx);
        const asOfDate = cleanText(body.as_of_date, 10) || new Date().toISOString().slice(0, 10);
        const rules = await ensureDefaultProcurementRulesSeeded(env.DB, businessId, actorUid);
        const policy = resolveProcurementPolicyBundle(rules, {
          business_id: businessId,
          branch_id: branchId,
          as_of_date: asOfDate,
        });

        const supRes = await env.DB
          .prepare('SELECT id, name FROM ap_suppliers WHERE business_id = ? LIMIT 100')
          .bind(businessId)
          .all<{ id: string; name: string }>();

        const snapshots = await recomputeSupplierScoresInBulk(env.DB, {
          businessId,
          suppliers: supRes.results || [],
          asOfDate,
          policy,
        });
        snapshots.sort((a, b) => b.composite_score_bps - a.composite_score_bps);

        const nowIso = new Date().toISOString();
        const payload = { ok: true, business_id: businessId, scores: snapshots };
        await runBatches(env.DB, [
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'supplier_score_snapshots',
            businessId,
            payload,
            nowIso
          ),
        ]);
        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 7. Supplier Price History & Cross-Supplier Comparison
        router.get('/api/v2/procurement/prices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchFilter = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const skuId = cleanText(url.searchParams.get('sku_id'), 64);
      const historyRes = skuId
        ? await env.DB.prepare(`SELECT * FROM supplier_price_history
            WHERE business_id = ? AND sku_id = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY effective_date DESC, created_at DESC LIMIT 200`)
            .bind(businessId, skuId, branchFilter, branchFilter).all<SupplierPriceHistoryRecord>()
        : await env.DB.prepare(`SELECT * FROM supplier_price_history
            WHERE business_id = ? AND (? IS NULL OR branch_id = ?)
            ORDER BY effective_date DESC, created_at DESC LIMIT 200`)
            .bind(businessId, branchFilter, branchFilter).all<SupplierPriceHistoryRecord>();
      const history = historyRes.results || [];
      const scoreRes = scope === '__consolidated__'
        ? await env.DB.prepare('SELECT supplier_id, composite_score_bps FROM supplier_score_snapshots WHERE business_id = ? LIMIT 100')
            .bind(businessId).all<{ supplier_id: string; composite_score_bps: number }>()
        : { results: [] as Array<{ supplier_id: string; composite_score_bps: number }> };
      const scoreMap = new Map((scoreRes.results || []).map((score) => [score.supplier_id, score.composite_score_bps]));
      const comparisons = buildSupplierPriceComparison({ history, scoresBySupplierId: scoreMap });
      return jsonResponse({ ok: true, business_id: businessId, branch_id: scope, history, comparisons });
    });
    router.post('/api/v2/procurement/prices', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const requestIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = `${branchId}:${requestIdempotencyKey}`;

      const prior =
        await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'supplier_price_history', branchId) ??
        await checkBranchScopedProcurementReplay(env.DB, businessId, requestIdempotencyKey, 'supplier_price_history', branchId);
      if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

      try {
        const supplierId = cleanText(body.supplier_id, 64);
        const skuId = cleanText(body.sku_id, 64);
        const itemName = cleanText(body.item_name, 160);
        const unitCostMinor = Math.trunc(Number(body.unit_cost_minor));
        if (!supplierId || !skuId || !itemName || !Number.isFinite(unitCostMinor) || unitCostMinor < 0) {
          throw new GuardError(
            400,
            'INVALID_PRICE_QUOTE',
            'supplier_id, sku_id, item_name, and non-negative unit_cost_minor are required.'
          );
        }

        await assertProcurementSkuTenant(env.DB, businessId, skuId);
        const supplier = await resolveSupplierInfo(
          env.DB,
          businessId,
          supplierId,
          cleanText(body.supplier_name, 120),
          branchId
        );
        const nowIso = new Date().toISOString();
        const effectiveDate = cleanText(body.effective_date, 10) || nowIso.slice(0, 10);
        const actorUid = effectiveActorUid(ctx);
        const id = nextId('sph');
        const leadTimeDays =
          body.lead_time_days !== undefined && body.lead_time_days !== null
            ? Math.max(0, Math.trunc(Number(body.lead_time_days)))
            : null;
        const minOrderQty =
          body.min_order_qty !== undefined && body.min_order_qty !== null
            ? Math.max(0, Number(body.min_order_qty))
            : null;

        const record: SupplierPriceHistoryRecord = {
          id,
          business_id: businessId,
          branch_id: branchId,
          supplier_id: supplier.id,
          supplier_name: supplier.name,
          sku_id: skuId,
          item_name: itemName,
          unit_cost_minor: unitCostMinor,
          currency: 'KES',
          source_type: 'QUOTE',
          source_id: cleanText(body.quote_ref, 64),
          effective_date: effectiveDate,
          lead_time_days: leadTimeDays,
          min_order_qty: minOrderQty,
          notes: cleanText(body.notes, 200),
          created_by: actorUid,
          idempotency_key: idempotencyKey,
          created_at: nowIso,
        };

        const payload = { ok: true, business_id: businessId, price_entry: record };
        await runBatches(env.DB, [
          env.DB
            .prepare(
              `INSERT INTO supplier_price_history (
                id, business_id, branch_id, supplier_id, supplier_name, sku_id, item_name,
                unit_cost_minor, currency, source_type, source_id, effective_date,
                lead_time_days, min_order_qty, notes, created_by, idempotency_key, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'KES', 'QUOTE', ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              record.id,
              businessId,
              branchId,
              record.supplier_id,
              record.supplier_name,
              record.sku_id,
              record.item_name,
              record.unit_cost_minor,
              record.source_id,
              record.effective_date,
              record.lead_time_days,
              record.min_order_qty,
              record.notes,
              actorUid,
              idempotencyKey,
              nowIso
            ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'supplier_price_history',
            record.id,
            payload,
            nowIso
          ),
        ]);

        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 8. Reorder-Driven Draft POs (Strictly Draft Only — Human Approval Required)
    router.get('/api/v2/procurement/reorder-drafts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = resolveBranchId(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const warehouseId = cleanText(url.searchParams.get('warehouse_id'), 48) || 'default';
      await assertProcurementWarehouseBranch(env.DB, businessId, branchId, warehouseId);
      const asOfDate =
        cleanText(url.searchParams.get('as_of_date'), 10) ||
        new Date().toISOString().slice(0, 10);

      try {
        const plans = await computeReorderPlansForWarehouse(env.DB, {
          businessId,
          branchId,
          warehouseId,
          asOfDate,
          actorUid: effectiveActorUid(ctx),
        });
        return jsonResponse({ ok: true, business_id: businessId, branch_id: branchId, warehouse_id: warehouseId, plans });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    router.post('/api/v2/procurement/reorder-drafts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const warehouseId = cleanText(body.warehouse_id, 48) || 'default';
      await assertProcurementWarehouseBranch(env.DB, businessId, branchId, warehouseId);
      const requestIdempotencyKey = requireIdempotencyKey(request, body);
      const idempotencyKey = `${branchId}:${warehouseId}:${requestIdempotencyKey}`;
      const expectedReorderRowKey = `reorder_${branchId}_${warehouseId}`;

      const prior =
        await checkBranchScopedProcurementReplay(env.DB, businessId, idempotencyKey, 'purchase_orders', branchId, expectedReorderRowKey) ??
        await checkBranchScopedProcurementReplay(env.DB, businessId, requestIdempotencyKey, 'purchase_orders', branchId, expectedReorderRowKey);
      if (prior) return jsonResponse({ ...prior, deduplicated: true }, 200);

      try {
        const nowIso = new Date().toISOString();
        const poDate = cleanText(body.as_of_date, 10) || nowIso.slice(0, 10);
        const actorUid = effectiveActorUid(ctx);

        const [plans, rules, taxRules] = await Promise.all([
          computeReorderPlansForWarehouse(env.DB, {
            businessId,
            branchId,
            warehouseId,
            asOfDate: poDate,
            actorUid,
          }),
          ensureDefaultProcurementRulesSeeded(env.DB, businessId, actorUid),
          loadTaxRateRules(env.DB),
        ]);

        const policy = resolveProcurementPolicyBundle(rules, {
          business_id: businessId,
          branch_id: branchId,
          as_of_date: poDate,
        });

        const createdDraftPos: PurchaseOrderRecord[] = [];
        const stmts: D1Statement[] = [];

        for (let idx = 0; idx < plans.length; idx++) {
          const plan = plans[idx];
          await assertProcurementSupplierBranch(env.DB, businessId, branchId, plan.supplier_id);
          await assertProcurementSkusTenant(env.DB, businessId, plan.lines.map((line) => line.sku_id));
          const poCalc = computePurchaseOrderLines({
            poDate,
            taxRules,
            lines: plan.lines.map((l) => ({
              sku_id: l.sku_id,
              item_name: l.item_name,
              qty_ordered: l.suggested_order_qty,
              unit_cost_minor: l.unit_cost_minor,
              tax_ty_cd: l.tax_ty_cd,
              tax_inclusive: false,
            })),
          });
          const approvalReq = evaluatePoApprovalRequirement({
            po_total_minor: poCalc.total_minor,
            source_mode: 'REORDER_DRAFT',
            policy,
          });

          const poId = nextId('po');
          const poNo = `${makeDocNo('PO-RDR', poDate)}-${idx + 1}`;
          const poIdemKey = `${idempotencyKey}_rdr_${idx + 1}`;

          const poObj: PurchaseOrderRecord = {
            id: poId,
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            warehouse_id: warehouseId,
            po_no: poNo,
            supplier_id: plan.supplier_id,
            supplier_name: plan.supplier_name,
            requisition_id: null,
            source_mode: 'REORDER_DRAFT',
            po_date: poDate,
            expected_delivery_date: plan.expected_delivery_date,
            status: 'DRAFT', // Strictly DRAFT: human must review, submit, and approve
            required_approvals: Math.max(1, approvalReq.required_approvals),
            approval_count: 0,
            approval_id: null,
            approver_uids_json: '[]',
            currency: 'KES',
            fx_rate: 1,
            subtotal_minor: poCalc.subtotal_minor,
            tax_minor: poCalc.tax_minor,
            total_minor: poCalc.total_minor,
            received_value_minor: 0,
            billed_value_minor: 0,
            notes: `Auto-drafted from reorder points by ${actorUid}; requires human approval before issuance.`,
            created_by: 'system:reorder',
            idempotency_key: poIdemKey,
            created_at: nowIso,
            updated_at: nowIso,
          };

          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO purchase_orders (
                  id, business_id, legal_entity_id, branch_id, warehouse_id, po_no,
                  supplier_id, supplier_name, requisition_id, source_mode, po_date,
                  expected_delivery_date, status, required_approvals, approval_count,
                  approver_uids_json, currency, fx_rate, subtotal_minor, tax_minor, total_minor,
                  received_value_minor, billed_value_minor, notes, created_by,
                  idempotency_key, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'REORDER_DRAFT', ?, ?, 'DRAFT', ?, 0, '[]', 'KES', 1, ?, ?, ?, 0, 0, ?, 'system:reorder', ?, ?, ?)`
              )
              .bind(
                poObj.id,
                poObj.business_id,
                poObj.legal_entity_id,
                poObj.branch_id,
                poObj.warehouse_id,
                poObj.po_no,
                poObj.supplier_id,
                poObj.supplier_name,
                poObj.po_date,
                poObj.expected_delivery_date,
                poObj.required_approvals,
                poObj.subtotal_minor,
                poObj.tax_minor,
                poObj.total_minor,
                poObj.notes,
                poIdemKey,
                nowIso,
                nowIso
              )
          );

          const poLines: PurchaseOrderLineRecord[] = poCalc.lines.map((ln) => {
            const lineId = nextId('pol');
            stmts.push(
              env.DB
                .prepare(
                  `INSERT INTO purchase_order_lines (
                    id, po_id, business_id, line_no, sku_id, item_name,
                    qty_ordered, qty_received, qty_rejected, qty_billed,
                    unit_cost_minor, tax_ty_cd, tax_inclusive, tax_rate_bps,
                    taxable_minor, tax_minor, line_total_minor, created_at, updated_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                .bind(
                  lineId,
                  poId,
                  businessId,
                  ln.line_no,
                  ln.sku_id,
                  ln.item_name,
                  ln.qty_ordered,
                  ln.unit_cost_minor,
                  ln.tax_ty_cd,
                  ln.tax_inclusive ? 1 : 0,
                  ln.tax_rate_bps,
                  ln.taxable_minor,
                  ln.tax_minor,
                  ln.line_total_minor,
                  nowIso,
                  nowIso
                )
            );
            return {
              id: lineId,
              po_id: poId,
              business_id: businessId,
              line_no: ln.line_no,
              sku_id: ln.sku_id,
              item_name: ln.item_name,
              qty_ordered: ln.qty_ordered,
              qty_received: 0,
              qty_rejected: 0,
              qty_billed: 0,
              unit_cost_minor: ln.unit_cost_minor,
              tax_ty_cd: ln.tax_ty_cd,
              tax_inclusive: ln.tax_inclusive ? 1 : 0,
              tax_rate_bps: ln.tax_rate_bps,
              taxable_minor: ln.taxable_minor,
              tax_minor: ln.tax_minor,
              line_total_minor: ln.line_total_minor,
              created_at: nowIso,
              updated_at: nowIso,
            };
          });

          poObj.lines = poLines;
          createdDraftPos.push(poObj);
        }

        const payload = {
          ok: true,
          business_id: businessId,
          drafted_count: createdDraftPos.length,
          purchase_orders: createdDraftPos,
        };
        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'purchase_orders',
            `reorder_${branchId}_${warehouseId}`,
            payload,
            nowIso
          )
        );
        await runBatches(env.DB, stmts);
        if (createdDraftPos.length > 0) {
          await appendAuditEventD1(env.DB, {
            businessId,
            branchId,
            actorUid,
            actorRole: ctx.role,
            eventType: 'procurement.reorder.draft_pos',
            entityType: 'purchase_order',
            entityId: createdDraftPos[0].id,
            payload: { summary: `Generated ${createdDraftPos.length} DRAFT reorder PO(s) (human approval pending)` },
          });
        }
        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });
  },
};

async function computeReorderPlansForWarehouse(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId: string;
    warehouseId: string;
    asOfDate: string;
    actorUid: string;
  }
) {
  const [rules, reorderRes, stockRes, skusRes, openPoLinesRes, histRes, suppliersRes] =
    await Promise.all([
      ensureDefaultProcurementRulesSeeded(db, opts.businessId, opts.actorUid),
      db
        .prepare(
          `SELECT sku_id, min_qty, reorder_point, reorder_qty, max_qty, preferred_supplier, lead_time_days
           FROM warehouse_reorder_rules
           WHERE business_id = ? AND branch_id = ? AND warehouse_id = ?
             AND active = 1
             AND effective_from <= ?
             AND (effective_to IS NULL OR effective_to >= ?)
           ORDER BY effective_from DESC
           LIMIT 200`
        )
        .bind(opts.businessId, opts.branchId, opts.warehouseId, opts.asOfDate, opts.asOfDate)
        .all<{
          sku_id: string;
          min_qty: number;
          reorder_point: number;
          reorder_qty: number;
          max_qty: number | null;
          preferred_supplier: string | null;
          lead_time_days: number;
        }>(),
      db
        .prepare(
          `SELECT sku_id, qty, reserved_qty, reorder_level
           FROM vendor_stock_levels
           WHERE business_id = ? AND branch_id = ? AND warehouse_id = ? AND deleted_at IS NULL
           LIMIT 300`
        )
        .bind(opts.businessId, opts.branchId, opts.warehouseId)
        .all<{ sku_id: string; qty: number; reserved_qty: number; reorder_level: number }>(),
      db
        .prepare(
          `SELECT id, name, cost_price_minor, tax_ty_cd
           FROM vendor_skus
           WHERE business_id = ? AND deleted_at IS NULL
           LIMIT 300`
        )
        .bind(opts.businessId)
        .all<{ id: string; name: string; cost_price_minor: number; tax_ty_cd: string | null }>(),
      db
        .prepare(
          `SELECT pol.sku_id, SUM(MAX(0, pol.qty_ordered - pol.qty_received)) AS open_qty
           FROM purchase_order_lines pol
           JOIN purchase_orders po ON po.id = pol.po_id AND po.business_id = pol.business_id
           WHERE pol.business_id = ?
             AND po.branch_id = ?
             AND po.warehouse_id = ?
             AND po.status IN ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'ISSUED', 'PARTIALLY_RECEIVED')
             AND pol.sku_id IS NOT NULL
           GROUP BY pol.sku_id
           LIMIT 300`
        )
        .bind(opts.businessId, opts.branchId, opts.warehouseId)
        .all<{ sku_id: string; open_qty: number }>(),
      db
        .prepare(
          `SELECT * FROM supplier_price_history
           WHERE business_id = ? AND branch_id = ?
           ORDER BY effective_date DESC, created_at DESC LIMIT 300`
        )
        .bind(opts.businessId, opts.branchId)
        .all<SupplierPriceHistoryRecord>(),
      db
        .prepare("SELECT id, name FROM ap_suppliers WHERE business_id = ? AND (branch_id = ? OR branch_id = '*') LIMIT 100")
        .bind(opts.businessId, opts.branchId)
        .all<{ id: string; name: string }>(),
    ]);

  const policy = resolveProcurementPolicyBundle(rules, {
    business_id: opts.businessId,
    branch_id: opts.branchId,
    as_of_date: opts.asOfDate,
  });

  const stockBySku = new Map((stockRes.results || []).map((s) => [s.sku_id, s]));
  const skuById = new Map((skusRes.results || []).map((s) => [s.id, s]));
  const openPoBySku = new Map((openPoLinesRes.results || []).map((o) => [o.sku_id, Number(o.open_qty || 0)]));
  const supById = new Map((suppliersRes.results || []).map((s) => [s.id, s.name]));
  const supByName = new Map((suppliersRes.results || []).map((s) => [s.name.toLowerCase(), s]));

  // Deduplicate latest effective reorder rule per SKU
  const ruleBySku = new Map<
    string,
    {
      sku_id: string;
      min_qty: number;
      reorder_point: number;
      reorder_qty: number;
      max_qty: number | null;
      preferred_supplier: string | null;
      lead_time_days: number;
    }
  >();
  for (const r of reorderRes.results || []) {
    if (!ruleBySku.has(r.sku_id)) {
      ruleBySku.set(r.sku_id, r);
    }
  }

  const candidates: ReorderCandidateInput[] = [];
  for (const rule of ruleBySku.values()) {
    const stock = stockBySku.get(rule.sku_id);
    const sku = skuById.get(rule.sku_id);
    if (!sku) continue;
    let prefSupId = rule.preferred_supplier || null;
    let prefSupName = prefSupId ? supById.get(prefSupId) || null : null;
    if (prefSupId && !prefSupName) {
      const byName = supByName.get(prefSupId.toLowerCase());
      if (byName) {
        prefSupId = byName.id;
        prefSupName = byName.name;
      } else {
        // A preferred supplier outside this branch must not flow into a branch-owned draft PO.
        prefSupId = null;
        prefSupName = null;
      }
    }
    candidates.push({
      sku_id: rule.sku_id,
      sku_name: sku.name,
      branch_id: opts.branchId,
      warehouse_id: opts.warehouseId,
      qty_on_hand: Number(stock?.qty || 0),
      reserved_qty: Number(stock?.reserved_qty || 0),
      min_qty: Number(rule.min_qty || 0),
      reorder_point: Number(rule.reorder_point || 0),
      reorder_qty: Number(rule.reorder_qty || 0),
      max_qty: rule.max_qty,
      open_po_qty: openPoBySku.get(rule.sku_id) ?? 0,
      preferred_supplier_id: prefSupId,
      preferred_supplier_name: prefSupName,
      fallback_unit_cost_minor: Number(sku.cost_price_minor || 0),
      lead_time_days: Number(rule.lead_time_days || 0),
      tax_ty_cd: sku.tax_ty_cd || 'B',
    });
  }

  // Supplier score snapshots are business-wide and consolidated-only; branch reorder suggestions
  // must not use them as a side channel for another branch's performance data.
  const comparisons = buildSupplierPriceComparison({
    history: histRes.results || [],
    scoresBySupplierId: new Map<string, number>(),
  });

  return buildReorderDraftPoSuggestions({
    candidates,
    priceComparisons: comparisons,
    policy,
    asOfDate: opts.asOfDate,
  });
}
