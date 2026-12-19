import {
  BookshopDomainError,
  buildConsignmentSaleJournal,
  buildConsignmentSettlementJournal,
  buildObsolescenceWritedownJournal,
  buildSchoolOrderDepositJournal,
  buildSchoolOrderFulfillmentJournal,
  computeBookshopReport,
  computeConsignmentBatchMetrics,
  computeSchoolOrderTotals,
  normalizeAcademicLevel,
  normalizeIsbnPair,
  normalizeObsolescenceStatus,
  normalizeTermMarker,
  resolveEffectiveBookshopPolicy,
} from '../../../src/shared/schoolBookshop/engine.ts';
import type {
  BookshopImportBatchRecord,
  BookshopPaymentMethod,
  BookshopPolicyRuleKey,
  BookshopPolicyRuleRecord,
  ConsignmentBatchRecord,
  ConsignmentEventRecord,
  ConsignmentSettlementRecord,
  CourseCatalogueItemRecord,
  CourseCatalogueRecord,
  EditionObsolescenceStatus,
  IsbnCatalogueRecord,
  SchoolOrderLineRecord,
  SchoolOrderRecord,
  SchoolOrderStatus,
  StationeryCategory,
  StationeryItemRecord,
} from '../../../src/shared/schoolBookshop/types.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  resolveLegalEntityId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

function genCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

function scopeBookshopIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  const op = (cleanText(operation, 160) || 'operation').replace(/[^a-zA-Z0-9:_-]/g, '_');
  const branch = (cleanText(branchId, 48) || 'main').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `bookshop:${op}:${branch}:${rawKey}`;
}

function handleDomainError(err: unknown): never {
  if (err instanceof BookshopDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set(['cash', 'mpesa', 'bank', 'credit']);
function parsePaymentMethod(val: unknown, fallback: BookshopPaymentMethod = 'mpesa'): BookshopPaymentMethod {
  const s = String(val || fallback).trim().toLowerCase();
  return VALID_PAYMENT_METHODS.has(s) ? (s as BookshopPaymentMethod) : fallback;
}

function mapIsbnRow(row: Record<string, unknown>): IsbnCatalogueRecord {
  return {
    id: String(row.id),
    business_id: String(row.business_id),
    branch_id: String(row.branch_id || 'main'),
    isbn_13: String(row.isbn_13),
    isbn_10: row.isbn_10 ? String(row.isbn_10) : null,
    sku_id: row.sku_id ? String(row.sku_id) : null,
    title: String(row.title),
    publisher: String(row.publisher),
    author: String(row.author),
    edition: String(row.edition),
    publication_year: row.publication_year !== null && row.publication_year !== undefined ? Number(row.publication_year) : null,
    academic_level: normalizeAcademicLevel(row.academic_level),
    cbc_grade: String(row.cbc_grade || 'All Grades'),
    subject: String(row.subject || 'General'),
    curriculum: String(row.curriculum || 'CBC'),
    unit_cost_minor: Number(row.unit_cost_minor || 0),
    sell_price_minor: Number(row.sell_price_minor || 0),
    stock_qty: Number(row.stock_qty || 0),
    reorder_level: Number(row.reorder_level || 5),
    is_consignment: Number(row.is_consignment || 0) === 1,
    term_demand_marker: normalizeTermMarker(row.term_demand_marker),
    term_demand_multiplier_bps: Number(row.term_demand_multiplier_bps || 10000),
    obsolescence_status: normalizeObsolescenceStatus(row.obsolescence_status),
    superseded_by_isbn: row.superseded_by_isbn ? String(row.superseded_by_isbn) : null,
    obsolescence_reason: row.obsolescence_reason ? String(row.obsolescence_reason) : null,
    obsolete_since_date: row.obsolete_since_date ? String(row.obsolete_since_date) : null,
    import_batch_id: row.import_batch_id ? String(row.import_batch_id) : null,
    source_origin: String(row.source_origin || 'IMPORT_FILE') === 'MANUAL' ? 'MANUAL' : 'IMPORT_FILE',
    created_by: row.created_by ? String(row.created_by) : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

const VALID_POLICY_KEYS: ReadonlySet<BookshopPolicyRuleKey> = new Set([
  'STATIONERY_TAX_RATE_BPS',
  'TEXTBOOK_TAX_RATE_BPS',
  'CONSIGNMENT_DEFAULT_FEE_BPS',
  'SCHOOL_ORDER_MIN_DEPOSIT_BPS',
  'TERM_1_PEAK_START_MMDD',
  'TERM_2_PEAK_START_MMDD',
  'TERM_3_PEAK_START_MMDD',
  'OBSOLESCENCE_WRITEDOWN_BPS',
]);

const VALID_STATIONERY_CATEGORIES: ReadonlySet<StationeryCategory> = new Set([
  'EXERCISE_BOOKS',
  'WRITING_INSTRUMENTS',
  'GEOMETRY_MATH',
  'LAB_ART',
  'BAGS_LUNCHBOXES',
  'OFFICE_PAPER',
  'OTHER',
]);

function requireBookshopConsolidatedScope(ctx: Parameters<typeof resolveConsolidatedOrBranchScope>[0]): void {
  if (resolveConsolidatedOrBranchScope(ctx, undefined) !== '__consolidated__') {
    throw new GuardError(403, 'FORBIDDEN', 'The ISBN catalogue and its stock balance are business-wide; consolidated access is required.');
  }
}

async function assertBookshopStationeryInBranch(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  itemId: string
): Promise<void> {
  const row = await db.prepare(
    'SELECT id FROM bookshop_stationery_items WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
  ).bind(businessId, branchId, itemId).first<{ id: string }>();
  if (!row) throw new GuardError(404, 'STATIONERY_NOT_FOUND', 'Stationery item not found in this branch.');
}

async function loadBookshopLinkedItemReferences(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  items: Array<Record<string, unknown>>
): Promise<{ consignmentBatchesById: Map<string, ConsignmentBatchRecord> }> {
  const stationeryIds = [...new Set(
    items.map((item) => cleanText(item.stationery_item_id, 64)).filter((id): id is string => Boolean(id))
  )];
  const isbnEntryIds = [...new Set(
    items.map((item) => cleanText(item.isbn_entry_id, 64)).filter((id): id is string => Boolean(id))
  )];
  const consignmentBatchIds = [...new Set(
    items.map((item) => cleanText(item.consignment_batch_id, 64)).filter((id): id is string => Boolean(id))
  )];

  const stationeryFound = new Set<string>();
  const stationeryErrors = new Map<string, unknown>();
  for (let offset = 0; offset < stationeryIds.length; offset += 80) {
    const chunk = stationeryIds.slice(offset, offset + 80);
    try {
      const rows = await db.prepare(
        `SELECT id FROM bookshop_stationery_items
         WHERE business_id = ? AND branch_id = ?
           AND id IN (${chunk.map(() => '?').join(', ')})`
      ).bind(businessId, branchId, ...chunk).all<{ id: string }>();
      for (const row of rows.results || []) stationeryFound.add(row.id);
    } catch {
      // Preserve the original per-item lookup only if the bounded query fails.
      for (const id of chunk) {
        try {
          await assertBookshopStationeryInBranch(db, businessId, branchId, id);
          stationeryFound.add(id);
        } catch (err) {
          stationeryErrors.set(id, err);
        }
      }
    }
  }

  const isbnFound = new Set<string>();
  const isbnErrors = new Map<string, unknown>();
  for (let offset = 0; offset < isbnEntryIds.length; offset += 80) {
    const chunk = isbnEntryIds.slice(offset, offset + 80);
    try {
      const rows = await db.prepare(
        `SELECT id FROM bookshop_isbn_catalogue
         WHERE business_id = ?
           AND id IN (${chunk.map(() => '?').join(', ')})`
      ).bind(businessId, ...chunk).all<{ id: string }>();
      for (const row of rows.results || []) isbnFound.add(row.id);
    } catch {
      // Preserve the original per-item lookup only if the bounded query fails.
      for (const id of chunk) {
        try {
          await assertBookshopIsbnExists(db, businessId, id);
          isbnFound.add(id);
        } catch (err) {
          isbnErrors.set(id, err);
        }
      }
    }
  }

  const consignmentBatchesById = new Map<string, ConsignmentBatchRecord>();
  const consignmentErrors = new Map<string, unknown>();
  for (let offset = 0; offset < consignmentBatchIds.length; offset += 80) {
    const chunk = consignmentBatchIds.slice(offset, offset + 80);
    try {
      const rows = await db.prepare(
        `SELECT * FROM bookshop_consignment_batches
         WHERE business_id = ? AND branch_id = ?
           AND id IN (${chunk.map(() => '?').join(', ')})`
      ).bind(businessId, branchId, ...chunk).all<ConsignmentBatchRecord>();
      for (const row of rows.results || []) consignmentBatchesById.set(row.id, row);
    } catch {
      // Preserve the original per-item lookup only if the bounded query fails.
      for (const id of chunk) {
        try {
          consignmentBatchesById.set(
            id,
            await assertBookshopConsignmentInBranch(db, businessId, branchId, id)
          );
        } catch (err) {
          consignmentErrors.set(id, err);
        }
      }
    }
  }

  // Preserve input order and the original stationery -> ISBN -> consignment error precedence.
  for (const item of items) {
    const stationeryId = cleanText(item.stationery_item_id, 64);
    const isbnEntryId = cleanText(item.isbn_entry_id, 64);
    const consignmentBatchId = cleanText(item.consignment_batch_id, 64);
    if (stationeryId && !stationeryFound.has(stationeryId)) {
      throw stationeryErrors.get(stationeryId) ||
        new GuardError(404, 'STATIONERY_NOT_FOUND', 'Stationery item not found in this branch.');
    }
    if (isbnEntryId && !isbnFound.has(isbnEntryId)) {
      throw isbnErrors.get(isbnEntryId) ||
        new GuardError(404, 'ISBN_NOT_FOUND', 'ISBN entry not found in this business catalogue.');
    }
    if (consignmentBatchId && !consignmentBatchesById.has(consignmentBatchId)) {
      throw consignmentErrors.get(consignmentBatchId) ||
        new GuardError(404, 'BATCH_NOT_FOUND', 'Consignment batch not found in this branch.');
    }
  }

  return { consignmentBatchesById };
}

async function assertBookshopConsignmentInBranch(
  db: Env['DB'],
  businessId: string,
  branchId: string,
  batchId: string
): Promise<ConsignmentBatchRecord> {
  const row = await db.prepare(
    'SELECT * FROM bookshop_consignment_batches WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
  ).bind(businessId, branchId, batchId).first<ConsignmentBatchRecord>();
  if (!row) throw new GuardError(404, 'BATCH_NOT_FOUND', 'Consignment batch not found in this branch.');
  return row;
}

async function assertBookshopIsbnExists(
  db: Env['DB'],
  businessId: string,
  entryId: string
): Promise<void> {
  const row = await db.prepare(
    'SELECT id FROM bookshop_isbn_catalogue WHERE business_id = ? AND id = ? LIMIT 1'
  ).bind(businessId, entryId).first<{ id: string }>();
  if (!row) throw new GuardError(404, 'ISBN_NOT_FOUND', 'ISBN entry not found in this business catalogue.');
}

async function ensureBookshopCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['1210', 'Textbooks, Uniforms & Stationery Stock', 'ASSET', 'DEBIT', '1300', 'inventory'],
    ['2015', 'Publisher Consignment Payable', 'LIABILITY', 'CREDIT', '2010', 'consignment_payable'],
    ['2310', 'School Term Book-List Deposits Held', 'LIABILITY', 'CREDIT', '2300', 'deposit'],
    ['4025', 'Bulk Institutional & Term Supply Sales', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['5105', 'Edition Obsolescence, Breakage & Shrinkage Loss', 'EXPENSE', 'DEBIT', '5005', 'cogs'],
  ];
  await runBatches(
    db,
    accts.map(([code, name, acctType, side, parentCode, subtype]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'school', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureBookshopPolicySeeds(
  db: Env['DB'],
  businessId: string,
  actorUid: string
): Promise<BookshopPolicyRuleRecord[]> {
  const nowIso = new Date().toISOString();
  const defaults: Array<[string, BookshopPolicyRuleKey, number, string, string]> = [
    [`${businessId}_sch_stat_vat`, 'STATIONERY_TAX_RATE_BPS', 1600, 'bps', 'Default Kenya VAT rate on stationery/supplies (1600 bps) - verify KRA regime before filing (NEEDS_VERIFICATION).'],
    [`${businessId}_sch_book_vat`, 'TEXTBOOK_TAX_RATE_BPS', 0, 'bps', 'Default tax rate on printed textbooks (0 bps) - verify KRA VAT Act schedule (NEEDS_VERIFICATION).'],
    [`${businessId}_sch_cons_fee`, 'CONSIGNMENT_DEFAULT_FEE_BPS', 2000, 'bps', 'Default consignment commission margin in bps (2000 = 20%) (NEEDS_VERIFICATION).'],
    [`${businessId}_sch_ord_dep`, 'SCHOOL_ORDER_MIN_DEPOSIT_BPS', 4000, 'bps', 'Recommended minimum school bulk order deposit (4000 = 40%) (NEEDS_VERIFICATION).'],
    [`${businessId}_sch_t1_mmdd`, 'TERM_1_PEAK_START_MMDD', 1215, 'mmdd', 'Term 1 back-to-school stock surge marker (Dec 15) (NEEDS_VERIFICATION).'],
    [`${businessId}_sch_t2_mmdd`, 'TERM_2_PEAK_START_MMDD', 415, 'mmdd', 'Term 2 opening peak marker (Apr 15) (NEEDS_VERIFICATION).'],
    [`${businessId}_sch_t3_mmdd`, 'TERM_3_PEAK_START_MMDD', 815, 'mmdd', 'Term 3 opening peak marker (Aug 15) (NEEDS_VERIFICATION).'],
    [`${businessId}_sch_obs_bps`, 'OBSOLESCENCE_WRITEDOWN_BPS', 10000, 'bps', 'Default obsolescence write-down proportion in bps (10000 = 100%) (NEEDS_VERIFICATION).'],
  ];
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit, effective_from,
              effective_to, verification_status, notes, created_by, created_at, updated_at
       FROM bookshop_policy_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 120`
    )
    .bind(businessId)
    .all<BookshopPolicyRuleRecord>()
    .catch(() => ({ results: [] as BookshopPolicyRuleRecord[] }));
  const mainKeys = new Set((existing.results || []).filter((row) => row.branch_id === 'main').map((row) => row.rule_key));
  const seedStatements = defaults
    .filter(([, ruleKey]) => !mainKeys.has(ruleKey))
    .map(([id, ruleKey, valueInt, unit, notes]) =>
      db.prepare(
        `INSERT OR IGNORE INTO bookshop_policy_rules (
          id, business_id, branch_id, rule_key, value_int, unit, effective_from,
          verification_status, notes, created_by, created_at, updated_at
        ) VALUES (?, ?, 'main', ?, ?, ?, '1970-01-01', 'NEEDS_VERIFICATION', ?, ?, ?, ?)`
      ).bind(id, businessId, ruleKey, valueInt, unit, notes, actorUid, nowIso, nowIso)
    );
  if (seedStatements.length) await runBatches(db, seedStatements);
  const refreshed = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit, effective_from,
              effective_to, verification_status, notes, created_by, created_at, updated_at
       FROM bookshop_policy_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 120`
    )
    .bind(businessId)
    .all<BookshopPolicyRuleRecord>()
    .catch(() => ({ results: [] as BookshopPolicyRuleRecord[] }));
  return refreshed.results || [];
}

async function loadBookshopPolicyRules(
  db: Env['DB'],
  businessId: string,
  actorUid: string,
  branchId: string,
  allowGlobalSeed: boolean
): Promise<BookshopPolicyRuleRecord[]> {
  if (allowGlobalSeed) return ensureBookshopPolicySeeds(db, businessId, actorUid);
  const result = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, unit, effective_from,
              effective_to, verification_status, notes, created_by, created_at, updated_at
       FROM bookshop_policy_rules
       WHERE business_id = ? AND branch_id IN (?, 'main', '*')
       ORDER BY effective_from DESC
       LIMIT 120`
    )
    .bind(businessId, branchId)
    .all<BookshopPolicyRuleRecord>()
    .catch(() => ({ results: [] as BookshopPolicyRuleRecord[] }));
  return result.results || [];
}

async function loadBookshopState(
  db: Env['DB'],
  businessId: string,
  actorUid: string,
  branchFilter: string | null
) {
  const scopedParams = branchFilter ? [businessId, branchFilter] : [businessId];
  const [
    allPolicies,
    importBatchesRes,
    isbnRes,
    coursesRes,
    courseItemsRes,
    stationeryRes,
    consBatchesRes,
    consEventsRes,
    settlementsRes,
    ordersRes,
    orderLinesRes,
    skusRes,
    branchesRes,
  ] = await Promise.all([
    branchFilter
      ? db.prepare(`SELECT id, business_id, branch_id, rule_key, value_int, unit, effective_from,
              effective_to, verification_status, notes, created_by, created_at, updated_at
         FROM bookshop_policy_rules
         WHERE business_id = ? AND branch_id IN (?, 'main', '*')
         ORDER BY effective_from DESC LIMIT 120`)
          .bind(businessId, branchFilter)
          .all<BookshopPolicyRuleRecord>()
          .then((result) => result.results || [])
          .catch(() => [] as BookshopPolicyRuleRecord[])
      : ensureBookshopPolicySeeds(db, businessId, actorUid),
    db
      .prepare(`SELECT * FROM bookshop_import_batches WHERE business_id = ? ${branchFilter ? 'AND branch_id = ?' : ''} ORDER BY created_at DESC LIMIT 40`)
      .bind(...scopedParams)
      .all<BookshopImportBatchRecord>()
      .catch(() => ({ results: [] as BookshopImportBatchRecord[] })),
    // ISBN metadata and its stock balance form one business-wide catalogue in this schema
    // (UNIQUE business_id + isbn_13); keep it visible across branches.
    db
      .prepare('SELECT * FROM bookshop_isbn_catalogue WHERE business_id = ? ORDER BY updated_at DESC LIMIT 400')
      .bind(businessId)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(`SELECT * FROM bookshop_course_catalogues WHERE business_id = ? ${branchFilter ? 'AND branch_id = ?' : ''} ORDER BY updated_at DESC LIMIT 120`)
      .bind(...scopedParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(`SELECT i.* FROM bookshop_course_catalogue_items i
        INNER JOIN bookshop_course_catalogues c
          ON c.business_id = i.business_id AND c.id = i.catalogue_id
        WHERE i.business_id = ? ${branchFilter ? 'AND c.branch_id = ?' : ''}
        ORDER BY i.created_at ASC LIMIT 400`)
      .bind(...scopedParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    db
      .prepare(`SELECT * FROM bookshop_stationery_items WHERE business_id = ? ${branchFilter ? 'AND branch_id = ?' : ''} ORDER BY updated_at DESC LIMIT 300`)
      .bind(...scopedParams)
      .all<StationeryItemRecord>()
      .catch(() => ({ results: [] as StationeryItemRecord[] })),
    db
      .prepare(`SELECT * FROM bookshop_consignment_batches WHERE business_id = ? ${branchFilter ? 'AND branch_id = ?' : ''} ORDER BY received_date DESC, created_at DESC LIMIT 150`)
      .bind(...scopedParams)
      .all<ConsignmentBatchRecord>()
      .catch(() => ({ results: [] as ConsignmentBatchRecord[] })),
    db
      .prepare(`SELECT e.* FROM bookshop_consignment_events e
        INNER JOIN bookshop_consignment_batches b
          ON b.business_id = e.business_id AND b.id = e.batch_id
        WHERE e.business_id = ? ${branchFilter ? 'AND b.branch_id = ?' : ''}
        ORDER BY e.event_date DESC, e.created_at DESC LIMIT 200`)
      .bind(...scopedParams)
      .all<ConsignmentEventRecord>()
      .catch(() => ({ results: [] as ConsignmentEventRecord[] })),
    db
      .prepare(`SELECT s.* FROM bookshop_consignment_settlements s
        INNER JOIN bookshop_consignment_batches b
          ON b.business_id = s.business_id AND b.id = s.batch_id
        WHERE s.business_id = ? ${branchFilter ? 'AND b.branch_id = ?' : ''}
        ORDER BY s.settlement_date DESC, s.created_at DESC LIMIT 120`)
      .bind(...scopedParams)
      .all<ConsignmentSettlementRecord>()
      .catch(() => ({ results: [] as ConsignmentSettlementRecord[] })),
    db
      .prepare(`SELECT * FROM bookshop_school_orders WHERE business_id = ? ${branchFilter ? 'AND branch_id = ?' : ''} ORDER BY quote_date DESC, created_at DESC LIMIT 150`)
      .bind(...scopedParams)
      .all<SchoolOrderRecord>()
      .catch(() => ({ results: [] as SchoolOrderRecord[] })),
    db
      .prepare(`SELECT l.* FROM bookshop_school_order_lines l
        INNER JOIN bookshop_school_orders o
          ON o.business_id = l.business_id AND o.id = l.order_id
        WHERE l.business_id = ? ${branchFilter ? 'AND o.branch_id = ?' : ''}
        ORDER BY l.line_no ASC LIMIT 500`)
      .bind(...scopedParams)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    // vendor_skus is the shared business-wide SKU catalogue; total_stock_qty is its aggregate balance.
    db
      .prepare(
        `SELECT id, sku_code, name, category, unit, sell_price_minor, cost_price_minor, total_stock_qty
         FROM vendor_skus
         WHERE business_id = ? AND active = 1
         ORDER BY name ASC
         LIMIT 250`
      )
      .bind(businessId)
      .all<{
        id: string;
        sku_code: string;
        name: string;
        category: string;
        unit: string;
        sell_price_minor: number;
        cost_price_minor: number;
        total_stock_qty: number;
      }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(`SELECT id, name, branch_code FROM branches WHERE business_id = ? ${branchFilter ? 'AND id = ?' : ''} ORDER BY name ASC LIMIT 40`)
      .bind(...scopedParams)
      .all<{ id: string; name: string; branch_code?: string }>()
      .catch(() => ({ results: [] })),
  ]);

  const policies = branchFilter
    ? (allPolicies || []).filter((rule) => rule.branch_id === branchFilter || rule.branch_id === 'main' || rule.branch_id === '*')
    : allPolicies || [];
  const isbnEntries = (isbnRes.results || []).map(mapIsbnRow);
  const stationeryItems = stationeryRes.results || [];
  const consignmentBatches = consBatchesRes.results || [];
  const settlements = settlementsRes.results || [];

  const itemsByCatalogue = new Map<string, CourseCatalogueItemRecord[]>();
  for (const r of courseItemsRes.results || []) {
    const catId = String(r.catalogue_id);
    const list = itemsByCatalogue.get(catId) || [];
    list.push({
      id: String(r.id),
      business_id: String(r.business_id),
      catalogue_id: catId,
      item_kind: String(r.item_kind) === 'STATIONERY' ? 'STATIONERY' : 'ISBN_BOOK',
      isbn_entry_id: r.isbn_entry_id ? String(r.isbn_entry_id) : null,
      stationery_item_id: r.stationery_item_id ? String(r.stationery_item_id) : null,
      item_label: String(r.item_label),
      isbn_13: r.isbn_13 ? String(r.isbn_13) : null,
      subject: r.subject ? String(r.subject) : null,
      qty_per_student: Number(r.qty_per_student || 1),
      is_mandatory: Number(r.is_mandatory || 1) === 1,
      unit_price_minor: Number(r.unit_price_minor || 0),
      notes: r.notes ? String(r.notes) : null,
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    });
    itemsByCatalogue.set(catId, list);
  }

  const courses: CourseCatalogueRecord[] = (coursesRes.results || []).map((course) => ({
    id: String(course.id),
    business_id: String(course.business_id),
    branch_id: String(course.branch_id || 'main'),
    catalogue_code: String(course.catalogue_code),
    title: String(course.title),
    school_name: course.school_name ? String(course.school_name) : null,
    academic_level: normalizeAcademicLevel(course.academic_level),
    class_or_course_name: String(course.class_or_course_name),
    term_label: String(course.term_label || 'Term 1'),
    academic_year: String(course.academic_year || '2026'),
    student_headcount_est: Number(course.student_headcount_est || 30),
    notes: course.notes ? String(course.notes) : null,
    active: Number(course.active || 1) === 1,
    created_by: course.created_by ? String(course.created_by) : null,
    created_at: String(course.created_at),
    updated_at: String(course.updated_at),
    items: itemsByCatalogue.get(String(course.id)) || [],
  }));

  const linesByOrder = new Map<string, SchoolOrderLineRecord[]>();
  for (const line of orderLinesRes.results || []) {
    const orderId = String(line.order_id);
    const list = linesByOrder.get(orderId) || [];
    list.push({
      id: String(line.id),
      business_id: String(line.business_id),
      order_id: orderId,
      line_no: Number(line.line_no || 1),
      item_kind: String(line.item_kind) === 'STATIONERY' ? 'STATIONERY' : 'ISBN_BOOK',
      isbn_entry_id: line.isbn_entry_id ? String(line.isbn_entry_id) : null,
      stationery_item_id: line.stationery_item_id ? String(line.stationery_item_id) : null,
      isbn_13: line.isbn_13 ? String(line.isbn_13) : null,
      description: String(line.description),
      qty_ordered: Number(line.qty_ordered || 1),
      qty_delivered: Number(line.qty_delivered || 0),
      unit_price_minor: Number(line.unit_price_minor || 0),
      unit_cost_minor: Number(line.unit_cost_minor || 0),
      tax_rate_bps: Number(line.tax_rate_bps || 0),
      line_tax_minor: Number(line.line_tax_minor || 0),
      line_total_minor: Number(line.line_total_minor || 0),
      is_consignment: Number(line.is_consignment || 0) === 1,
      consignment_batch_id: line.consignment_batch_id ? String(line.consignment_batch_id) : null,
    });
    linesByOrder.set(orderId, list);
  }

  const schoolOrders: SchoolOrderRecord[] = (ordersRes.results || []).map((order) => ({
    ...order,
    lines: linesByOrder.get(order.id) || [],
  }));

  const report = computeBookshopReport({
    as_of_date: todayIsoDate(),
    isbn_entries: isbnEntries,
    stationery_items: stationeryItems,
    consignment_batches: consignmentBatches,
    settlements,
    school_orders: schoolOrders,
  });

  return {
    policies,
    import_batches: importBatchesRes.results || [],
    isbn_catalogue: isbnEntries,
    course_catalogues: courses,
    stationery_items: stationeryItems,
    consignment_batches: consignmentBatches,
    consignment_events: consEventsRes.results || [],
    consignment_settlements: settlements,
    school_orders: schoolOrders,
    skus: skusRes.results || [],
    branches: branchesRes.results || [],
    report,
  };
}

export const schoolBookshopModule: WorkerModule = {
  name: 'school_bookshop',
  register(router) {
    // -------------------------------------------------------------------------
    // BOOTSTRAP
    // -------------------------------------------------------------------------
    router.get('/api/v2/school-bookshop/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchFilter = scope === '__consolidated__' ? null : scope;
      requirePermission(ctx, 'reports.view', branchFilter || undefined);
      const actorUid = effectiveActorUid(ctx);
      await ensureBookshopCoaAccounts(env.DB, businessId);
      const state = await loadBookshopState(env.DB, businessId, actorUid, branchFilter);
      return jsonResponse({ ok: true, business_id: businessId, ...state });
    });

    // -------------------------------------------------------------------------
    // EFFECTIVE-DATED POLICIES
    // -------------------------------------------------------------------------
    router.post('/api/v2/school-bookshop/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'branches.manage', branchId);
      const id = cleanText(body.id, 64) || nextId('schpol');
      const idemKey = scopeBookshopIdempotencyKey(`policies:${cleanText(body.id, 64) || 'create'}`, branchId, requireIdempotencyKey(request, body));
      const existingPolicy = await env.DB.prepare(
        'SELECT business_id, branch_id FROM bookshop_policy_rules WHERE id = ? LIMIT 1'
      ).bind(id).first<{ business_id: string; branch_id: string }>();
      if (existingPolicy && (existingPolicy.business_id !== businessId || existingPolicy.branch_id !== branchId)) {
        throw new GuardError(409, 'POLICY_ID_SCOPE_CONFLICT', 'Policy ID is already assigned to another business or branch.');
      }
      if (existingPolicy) resolveBranchId(ctx, existingPolicy.branch_id);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const ruleKey = String(body.rule_key || '').trim() as BookshopPolicyRuleKey;
      if (!VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', `Invalid bookshop policy key '${ruleKey}'.`);
      }

      const valueInt = Math.round(Number(body.value_int ?? 0));
      if (!Number.isFinite(valueInt) || valueInt < 0) {
        throw new GuardError(400, 'INVALID_RULE_VALUE', 'Policy value_int must be non-negative.');
      }

      const verificationStatus =
        String(body.verification_status || 'VERIFIED').trim().toUpperCase() === 'NEEDS_VERIFICATION'
          ? 'NEEDS_VERIFICATION'
          : 'VERIFIED';
      const nowIso = new Date().toISOString();
      const unit = cleanText(body.unit, 20) || 'bps';
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      const notes = cleanText(body.notes, 300);
      const actorUid = effectiveActorUid(ctx);

      const policy: BookshopPolicyRuleRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: valueInt,
        unit,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        notes,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const res = { ok: true, policy };
      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO bookshop_policy_rules (
              id, business_id, branch_id, rule_key, value_int, unit, effective_from,
              effective_to, verification_status, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              value_int = excluded.value_int,
              unit = excluded.unit,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              notes = excluded.notes,
              updated_at = excluded.updated_at
            WHERE bookshop_policy_rules.business_id = excluded.business_id
              AND bookshop_policy_rules.branch_id = excluded.branch_id`
          )
          .bind(
            policy.id,
            businessId,
            branchId,
            policy.rule_key,
            policy.value_int,
            policy.unit,
            policy.effective_from,
            policy.effective_to,
            policy.verification_status,
            policy.notes,
            actorUid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_policy_rules', policy.id, res, nowIso),
      ]);

      return jsonResponse(res, 201);
    });

    // -------------------------------------------------------------------------
    // ISBN IMPORT FILE BATCH (ONLY FROM PARSED FILE ROWS - NO SCRAPING/FABRICATION)
    // -------------------------------------------------------------------------
    router.post('/api/v2/school-bookshop/isbn/import', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireBookshopConsolidatedScope(ctx);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const idemKey = scopeBookshopIdempotencyKey('isbn-import', branchId, requireIdempotencyKey(request, body));

      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const filename = cleanText(body.filename, 140);
      if (!filename) {
        throw new GuardError(400, 'MISSING_FILENAME', 'Import filename is required.');
      }
      const rawFormat = String(body.file_format || 'CSV').trim().toUpperCase();
      const fileFormat = rawFormat === 'TSV' || rawFormat === 'JSON' ? rawFormat : 'CSV';
      const rows = Array.isArray(body.rows) ? (body.rows as Array<Record<string, unknown>>) : [];
      if (rows.length === 0) {
        throw new GuardError(400, 'NO_VALID_ROWS', 'Provide at least one validated ISBN row from the import file.');
      }
      if (rows.length > 500) {
        throw new GuardError(400, 'IMPORT_BATCH_TOO_LARGE', 'Maximum 500 ISBN rows per import request to protect worker CPU.');
      }

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const batchId = nextId('isbnimp');
      const skippedRows = Math.max(0, Math.round(Number(body.skipped_rows || 0)));
      const totalRows = Math.max(rows.length + skippedRows, Math.round(Number(body.total_rows || rows.length)));
      const stmts: D1Statement[] = [];
      let importedCount = 0;

      for (const raw of rows) {
        const pair = normalizeIsbnPair(String(raw.isbn_13 || raw.isbn || ''), String(raw.isbn_10 || ''));
        const title = cleanText(raw.title, 200);
        const publisher = cleanText(raw.publisher, 140);
        const author = cleanText(raw.author, 140);
        const edition = cleanText(raw.edition, 80);
        if (!pair || !title || !publisher || !author || !edition) continue;

        const id = nextId('isbn');
        const pubYearRaw = raw.publication_year !== undefined && raw.publication_year !== null ? Number(raw.publication_year) : null;
        const pubYear = pubYearRaw && Number.isInteger(pubYearRaw) && pubYearRaw >= 1900 && pubYearRaw <= 2100 ? pubYearRaw : null;
        const level = normalizeAcademicLevel(raw.academic_level || raw.cbc_grade);
        const cbcGrade = cleanText(raw.cbc_grade, 60) || 'All Grades';
        const subject = cleanText(raw.subject, 80) || 'General';
        const curriculum = cleanText(raw.curriculum, 40) || 'CBC';
        const costMinor = Math.max(0, Math.round(Number(raw.unit_cost_minor || 0)));
        const priceMinor = Math.max(0, Math.round(Number(raw.sell_price_minor || 0)));
        const stockQty = Math.max(0, Number(raw.stock_qty || 0));
        const reorderLevel = Math.max(0, Number(raw.reorder_level ?? 5));
        const isCons = raw.is_consignment === true || Number(raw.is_consignment || 0) === 1 ? 1 : 0;
        const termMarker = normalizeTermMarker(raw.term_demand_marker);
        const multBps = Math.max(0, Math.round(Number(raw.term_demand_multiplier_bps || 10000)));
        const obsStatus = normalizeObsolescenceStatus(raw.obsolescence_status);
        const supIsbnRaw = cleanText(raw.superseded_by_isbn, 32);
        const supPair = supIsbnRaw ? normalizeIsbnPair(supIsbnRaw) : null;
        const obsReason = cleanText(raw.obsolescence_reason, 220);

        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO bookshop_isbn_catalogue (
                id, business_id, branch_id, isbn_13, isbn_10, sku_id, title, publisher, author,
                edition, publication_year, academic_level, cbc_grade, subject, curriculum,
                unit_cost_minor, sell_price_minor, stock_qty, reorder_level, is_consignment,
                term_demand_marker, term_demand_multiplier_bps, obsolescence_status,
                superseded_by_isbn, obsolescence_reason, obsolete_since_date,
                import_batch_id, source_origin, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'IMPORT_FILE', ?, ?, ?)
              ON CONFLICT(business_id, isbn_13) DO UPDATE SET
                isbn_10 = COALESCE(excluded.isbn_10, bookshop_isbn_catalogue.isbn_10),
                title = excluded.title,
                publisher = excluded.publisher,
                author = excluded.author,
                edition = excluded.edition,
                publication_year = COALESCE(excluded.publication_year, bookshop_isbn_catalogue.publication_year),
                academic_level = excluded.academic_level,
                cbc_grade = excluded.cbc_grade,
                subject = excluded.subject,
                curriculum = excluded.curriculum,
                unit_cost_minor = CASE WHEN excluded.unit_cost_minor > 0 THEN excluded.unit_cost_minor ELSE bookshop_isbn_catalogue.unit_cost_minor END,
                sell_price_minor = CASE WHEN excluded.sell_price_minor > 0 THEN excluded.sell_price_minor ELSE bookshop_isbn_catalogue.sell_price_minor END,
                stock_qty = CASE WHEN excluded.stock_qty > 0 THEN excluded.stock_qty ELSE bookshop_isbn_catalogue.stock_qty END,
                reorder_level = excluded.reorder_level,
                is_consignment = excluded.is_consignment,
                term_demand_marker = excluded.term_demand_marker,
                term_demand_multiplier_bps = excluded.term_demand_multiplier_bps,
                obsolescence_status = excluded.obsolescence_status,
                superseded_by_isbn = COALESCE(excluded.superseded_by_isbn, bookshop_isbn_catalogue.superseded_by_isbn),
                obsolescence_reason = COALESCE(excluded.obsolescence_reason, bookshop_isbn_catalogue.obsolescence_reason),
                import_batch_id = excluded.import_batch_id,
                updated_at = excluded.updated_at`
            )
            .bind(
              id,
              businessId,
              branchId,
              pair.isbn_13,
              pair.isbn_10,
              title,
              publisher,
              author,
              edition,
              pubYear,
              level,
              cbcGrade,
              subject,
              curriculum,
              costMinor,
              priceMinor,
              stockQty,
              reorderLevel,
              isCons,
              termMarker,
              multBps,
              obsStatus,
              supPair ? supPair.isbn_13 : null,
              obsReason,
              obsStatus === 'CURRENT' ? null : todayIsoDate(),
              batchId,
              actorUid,
              nowIso,
              nowIso
            )
        );
        importedCount += 1;
      }

      if (importedCount === 0) {
        throw new GuardError(400, 'NO_VALID_ISBN_ROWS', 'No rows had valid ISBN checksums + title/publisher/author/edition.');
      }

      const batch: BookshopImportBatchRecord = {
        id: batchId,
        business_id: businessId,
        branch_id: branchId,
        filename,
        file_format: fileFormat,
        total_rows: totalRows,
        imported_rows: importedCount,
        skipped_rows: skippedRows,
        notes: cleanText(body.notes, 240),
        idempotency_key: idemKey,
        imported_by: actorUid,
        created_at: nowIso,
      };

      const res = { ok: true, batch, imported_count: importedCount };
      stmts.unshift(
        env.DB
          .prepare(
            `INSERT INTO bookshop_import_batches (
              id, business_id, branch_id, filename, file_format, total_rows,
              imported_rows, skipped_rows, notes, idempotency_key, imported_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            batch.id,
            businessId,
            branchId,
            batch.filename,
            batch.file_format,
            batch.total_rows,
            batch.imported_rows,
            batch.skipped_rows,
            batch.notes,
            idemKey,
            actorUid,
            nowIso
          )
      );
      stmts.push(buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_import_batches', batch.id, res, nowIso));
      await runBatches(env.DB, stmts);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'bookshop.isbn_import',
        entityType: 'bookshop_import_batches',
        entityId: batch.id,
        actorUid,
        payload: { filename: batch.filename, imported_rows: importedCount },
      }).catch(() => undefined);

      return jsonResponse(res, 201);
    });

    // -------------------------------------------------------------------------
    // UPDATE ISBN METADATA / TERM DEMAND MARKER / EDITION OBSOLESCENCE FLAG
    // -------------------------------------------------------------------------
    router.post('/api/v2/school-bookshop/isbn/entry', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'inventory.adjust');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireBookshopConsolidatedScope(ctx);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const entryId = cleanText(body.id, 64);
      if (!entryId) {
        throw new GuardError(
          400,
          'ISBN_IMPORT_REQUIRED',
          'New ISBN books must be added via an ISBN import file; provide an existing entry id to update term markers, stock, or obsolescence flags.'
        );
      }

      const idemKey = scopeBookshopIdempotencyKey(`isbn-entry:${entryId}`, '__consolidated__', rawIdemKey);
      const existing = await env.DB
        .prepare('SELECT * FROM bookshop_isbn_catalogue WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, entryId)
        .first<Record<string, unknown>>();
      if (!existing) {
        throw new GuardError(404, 'ISBN_NOT_FOUND', `ISBN entry '${entryId}' not found.`);
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const current = mapIsbnRow(existing);
      const obsStatus = body.obsolescence_status
        ? normalizeObsolescenceStatus(body.obsolescence_status)
        : current.obsolescence_status;
      const supRaw = body.superseded_by_isbn !== undefined ? cleanText(body.superseded_by_isbn, 32) : current.superseded_by_isbn;
      const supPair = supRaw ? normalizeIsbnPair(supRaw) : null;
      if (supRaw && !supPair) {
        throw new GuardError(400, 'INVALID_REPLACEMENT_ISBN', 'Replacement ISBN must have a valid ISBN-10 or ISBN-13 checksum.');
      }

      const termMarker = body.term_demand_marker
        ? normalizeTermMarker(body.term_demand_marker)
        : current.term_demand_marker;
      const multBps =
        body.term_demand_multiplier_bps !== undefined
          ? Math.max(0, Math.round(Number(body.term_demand_multiplier_bps)))
          : current.term_demand_multiplier_bps;
      const stockQty =
        body.stock_qty !== undefined ? Math.max(0, Number(body.stock_qty)) : current.stock_qty;
      const reorderLevel =
        body.reorder_level !== undefined ? Math.max(0, Number(body.reorder_level)) : current.reorder_level;
      const unitCostMinor =
        body.unit_cost_minor !== undefined ? Math.max(0, Math.round(Number(body.unit_cost_minor))) : current.unit_cost_minor;
      const sellPriceMinor =
        body.sell_price_minor !== undefined ? Math.max(0, Math.round(Number(body.sell_price_minor))) : current.sell_price_minor;
      const obsReason =
        body.obsolescence_reason !== undefined ? cleanText(body.obsolescence_reason, 220) : current.obsolescence_reason;
      const obsoleteSinceDate =
        obsStatus === 'CURRENT'
          ? null
          : cleanText(body.obsolete_since_date, 16) || current.obsolete_since_date || todayIsoDate();

      const nowIso = new Date().toISOString();
      const updated: IsbnCatalogueRecord = {
        ...current,
        branch_id: current.branch_id,
        academic_level: body.academic_level ? normalizeAcademicLevel(body.academic_level) : current.academic_level,
        cbc_grade: cleanText(body.cbc_grade, 60) || current.cbc_grade,
        edition: cleanText(body.edition, 80) || current.edition,
        stock_qty: stockQty,
        reorder_level: reorderLevel,
        unit_cost_minor: unitCostMinor,
        sell_price_minor: sellPriceMinor,
        term_demand_marker: termMarker,
        term_demand_multiplier_bps: multBps,
        obsolescence_status: obsStatus,
        superseded_by_isbn: supPair ? supPair.isbn_13 : null,
        obsolescence_reason: obsReason,
        obsolete_since_date: obsoleteSinceDate,
        updated_at: nowIso,
      };

      const res = { ok: true, entry: updated };
      await runBatches(env.DB, [
        env.DB
          .prepare(
            `UPDATE bookshop_isbn_catalogue
             SET academic_level = ?, cbc_grade = ?, edition = ?, stock_qty = ?, reorder_level = ?,
                 unit_cost_minor = ?, sell_price_minor = ?, term_demand_marker = ?,
                 term_demand_multiplier_bps = ?, obsolescence_status = ?, superseded_by_isbn = ?,
                 obsolescence_reason = ?, obsolete_since_date = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          )
          .bind(
            updated.academic_level,
            updated.cbc_grade,
            updated.edition,
            updated.stock_qty,
            updated.reorder_level,
            updated.unit_cost_minor,
            updated.sell_price_minor,
            updated.term_demand_marker,
            updated.term_demand_multiplier_bps,
            updated.obsolescence_status,
            updated.superseded_by_isbn,
            updated.obsolescence_reason,
            updated.obsolete_since_date,
            nowIso,
            businessId,
            updated.id
          ),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_isbn_catalogue', updated.id, res, nowIso),
      ]);

      return jsonResponse(res);
    });

    // -------------------------------------------------------------------------
    // EDITION OBSOLESCENCE STOCK WRITE-DOWN (BALANCED GL 5105 / 1300)
    // -------------------------------------------------------------------------
    router.post('/api/v2/school-bookshop/isbn/:id/obsolescence-writedown', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requireBookshopConsolidatedScope(ctx);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const existing = await env.DB
        .prepare('SELECT * FROM bookshop_isbn_catalogue WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<Record<string, unknown>>();
      if (!existing) {
        throw new GuardError(404, 'ISBN_NOT_FOUND', 'ISBN entry not found.');
      }
      const entry = mapIsbnRow(existing);
      const branchId = resolveBranchId(ctx, entry.branch_id);
      const idemKey = scopeBookshopIdempotencyKey(`isbn-obsolescence:${params.id}`, '__consolidated__', rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);
      if (entry.is_consignment) {
        throw new GuardError(409, 'CONSIGNMENT_NOT_OWNED', 'Consignment titles belong to the publisher; return unsold copies instead of writing down owned stock.');
      }

      const actorUid = effectiveActorUid(ctx);
      await ensureBookshopCoaAccounts(env.DB, businessId);
      const policies = await loadBookshopPolicyRules(env.DB, businessId, actorUid, branchId, resolveConsolidatedOrBranchScope(ctx, body.branch_id) === '__consolidated__');
      const today = todayIsoDate();
      const wdRule = resolveEffectiveBookshopPolicy(policies, {
        branch_id: entry.branch_id,
        rule_key: 'OBSOLESCENCE_WRITEDOWN_BPS',
        as_of_date: today,
      });
      const wdBps = body.writedown_bps !== undefined
        ? Math.min(10_000, Math.max(100, Math.round(Number(body.writedown_bps))))
        : wdRule ? wdRule.value_int : 10_000;

      const qtyToWriteOff = body.qty !== undefined
        ? Math.min(entry.stock_qty, Math.max(0, Number(body.qty)))
        : entry.stock_qty;
      const baseValueMinor = Math.round(qtyToWriteOff * entry.unit_cost_minor);
      const writedownMinor = Math.round((baseValueMinor * wdBps) / 10_000);

      try {
        const writedownId = nextId('obswd');
        const journalInput = buildObsolescenceWritedownJournal({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, entry.branch_id),
          branch_id: entry.branch_id,
          entry_date: today,
          writedown_id: writedownId,
          isbn_13: entry.isbn_13,
          title: entry.title,
          writedown_minor: writedownMinor,
          created_by: actorUid,
        });
        const { journal_id, statements } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          journalInput,
          `${idemKey}:jrn`
        );

        const nowIso = new Date().toISOString();
        const nextStockQty = Math.max(0, entry.stock_qty - qtyToWriteOff);
        const obsStatus: EditionObsolescenceStatus =
          entry.obsolescence_status === 'CURRENT' ? 'OBSOLETE' : entry.obsolescence_status;

        const res = {
          ok: true,
          isbn_entry_id: entry.id,
          writedown_minor: writedownMinor,
          remaining_stock_qty: nextStockQty,
          journal_id,
        };

        await runBatches(env.DB, [
          ...statements,
          env.DB
            .prepare(
              `UPDATE bookshop_isbn_catalogue
               SET stock_qty = ?, obsolescence_status = ?, obsolete_since_date = COALESCE(obsolete_since_date, ?),
                   obsolescence_reason = COALESCE(?, obsolescence_reason), updated_at = ?
               WHERE business_id = ? AND id = ?`
            )
            .bind(
              nextStockQty,
              obsStatus,
              today,
              cleanText(body.reason, 220),
              nowIso,
              businessId,
              entry.id
            ),
          buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_isbn_catalogue', entry.id, res, nowIso),
        ]);

        return jsonResponse(res, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // -------------------------------------------------------------------------
    // COURSE / CLASS / CBC GRADE CATALOGUES
    // -------------------------------------------------------------------------
    router.post('/api/v2/school-bookshop/courses', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const id = cleanText(body.id, 64) || nextId('ccat');
      const idemKey = scopeBookshopIdempotencyKey(`courses:${cleanText(body.id, 64) || 'create'}`, branchId, requireIdempotencyKey(request, body));
      const existingCourse = await env.DB.prepare(
        'SELECT business_id, branch_id FROM bookshop_course_catalogues WHERE id = ? LIMIT 1'
      ).bind(id).first<{ business_id: string; branch_id: string }>();
      if (existingCourse && (existingCourse.business_id !== businessId || existingCourse.branch_id !== branchId)) {
        throw new GuardError(409, 'COURSE_ID_SCOPE_CONFLICT', 'Course catalogue ID is already assigned to another business or branch.');
      }
      if (existingCourse) resolveBranchId(ctx, existingCourse.branch_id);
      const title = cleanText(body.title, 140);
      const classOrCourseName = cleanText(body.class_or_course_name, 100);
      if (!title || !classOrCourseName) {
        throw new GuardError(400, 'MISSING_COURSE_FIELDS', 'title and class_or_course_name are required.');
      }

      const code = cleanText(body.catalogue_code, 48) || genCode('LIST');
      const academicLevel = normalizeAcademicLevel(body.academic_level || classOrCourseName);
      const schoolName = cleanText(body.school_name, 140);
      const termLabel = cleanText(body.term_label, 40) || 'Term 1';
      const academicYear = cleanText(body.academic_year, 16) || String(new Date().getFullYear());
      const headcount = Math.max(0, Math.round(Number(body.student_headcount_est ?? 30)));
      const notes = cleanText(body.notes, 240);
      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      const itemsRaw = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
      await loadBookshopLinkedItemReferences(env.DB, businessId, branchId, itemsRaw.slice(0, 80));
      const codeOwner = await env.DB.prepare(
        'SELECT id, branch_id FROM bookshop_course_catalogues WHERE business_id = ? AND catalogue_code = ? LIMIT 1'
      ).bind(businessId, code).first<{ id: string; branch_id: string }>();
      if (codeOwner && codeOwner.id !== id) {
        throw new GuardError(409, 'COURSE_CODE_CONFLICT', 'Catalogue code is already in use by another course catalogue.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);
      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO bookshop_course_catalogues (
              id, business_id, branch_id, catalogue_code, title, school_name, academic_level,
              class_or_course_name, term_label, academic_year, student_headcount_est,
              notes, active, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title,
              school_name = excluded.school_name,
              academic_level = excluded.academic_level,
              class_or_course_name = excluded.class_or_course_name,
              term_label = excluded.term_label,
              academic_year = excluded.academic_year,
              student_headcount_est = excluded.student_headcount_est,
              notes = excluded.notes,
              updated_at = excluded.updated_at
            WHERE bookshop_course_catalogues.business_id = excluded.business_id
              AND bookshop_course_catalogues.branch_id = excluded.branch_id`
          )
          .bind(
            id,
            businessId,
            branchId,
            code,
            title,
            schoolName,
            academicLevel,
            classOrCourseName,
            termLabel,
            academicYear,
            headcount,
            notes,
            actorUid,
            nowIso,
            nowIso
          ),
      ];

      const savedItems: CourseCatalogueItemRecord[] = [];
      if (itemsRaw.length > 0) {
        stmts.push(
          env.DB
            .prepare('DELETE FROM bookshop_course_catalogue_items WHERE business_id = ? AND catalogue_id = ?')
            .bind(businessId, id)
        );
        for (const item of itemsRaw.slice(0, 80)) {
          const label = cleanText(item.item_label, 180);
          if (!label) continue;
          const itemId = nextId('ccit');
          const kind = String(item.item_kind) === 'STATIONERY' ? 'STATIONERY' : 'ISBN_BOOK';
          const itemRec: CourseCatalogueItemRecord = {
            id: itemId,
            business_id: businessId,
            catalogue_id: id,
            item_kind: kind,
            isbn_entry_id: cleanText(item.isbn_entry_id, 64),
            stationery_item_id: cleanText(item.stationery_item_id, 64),
            item_label: label,
            isbn_13: cleanText(item.isbn_13, 32),
            subject: cleanText(item.subject, 80),
            qty_per_student: Math.max(0.1, Number(item.qty_per_student || 1)),
            is_mandatory: item.is_mandatory !== false && Number(item.is_mandatory ?? 1) === 1,
            unit_price_minor: Math.max(0, Math.round(Number(item.unit_price_minor || 0))),
            notes: cleanText(item.notes, 180),
            created_at: nowIso,
            updated_at: nowIso,
          };
          savedItems.push(itemRec);
          stmts.push(
            env.DB
              .prepare(
                `INSERT INTO bookshop_course_catalogue_items (
                  id, business_id, catalogue_id, item_kind, isbn_entry_id, stationery_item_id,
                  item_label, isbn_13, subject, qty_per_student, is_mandatory, unit_price_minor,
                  notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
              .bind(
                itemRec.id,
                businessId,
                id,
                itemRec.item_kind,
                itemRec.isbn_entry_id,
                itemRec.stationery_item_id,
                itemRec.item_label,
                itemRec.isbn_13,
                itemRec.subject,
                itemRec.qty_per_student,
                itemRec.is_mandatory ? 1 : 0,
                itemRec.unit_price_minor,
                itemRec.notes,
                nowIso,
                nowIso
              )
          );
        }
      }

      const course: CourseCatalogueRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        catalogue_code: code,
        title,
        school_name: schoolName,
        academic_level: academicLevel,
        class_or_course_name: classOrCourseName,
        term_label: termLabel,
        academic_year: academicYear,
        student_headcount_est: headcount,
        notes,
        active: true,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
        items: savedItems,
      };

      const res = { ok: true, course };
      stmts.push(buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_course_catalogues', id, res, nowIso));
      await runBatches(env.DB, stmts);

      return jsonResponse(res, 201);
    });

    // -------------------------------------------------------------------------
    // STATIONERY STOCK
    // -------------------------------------------------------------------------
    router.post('/api/v2/school-bookshop/stationery', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const id = cleanText(body.id, 64) || nextId('stat');
      const idemKey = scopeBookshopIdempotencyKey(`stationery:${cleanText(body.id, 64) || 'create'}`, branchId, requireIdempotencyKey(request, body));
      const existingItem = await env.DB.prepare(
        'SELECT business_id, branch_id FROM bookshop_stationery_items WHERE id = ? LIMIT 1'
      ).bind(id).first<{ business_id: string; branch_id: string }>();
      if (existingItem && (existingItem.business_id !== businessId || existingItem.branch_id !== branchId)) {
        throw new GuardError(409, 'STATIONERY_ID_SCOPE_CONFLICT', 'Stationery item ID is already assigned to another business or branch.');
      }
      if (existingItem) resolveBranchId(ctx, existingItem.branch_id);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const name = cleanText(body.name, 140);
      if (!name) {
        throw new GuardError(400, 'MISSING_NAME', 'Stationery item name is required.');
      }

      const rawCat = String(body.category || 'EXERCISE_BOOKS').trim().toUpperCase() as StationeryCategory;
      const category = VALID_STATIONERY_CATEGORIES.has(rawCat) ? rawCat : 'OTHER';
      const itemCode = cleanText(body.item_code, 48) || genCode('STN');
      const unit = cleanText(body.unit, 24) || 'piece';
      const packSize = Math.max(1, Math.round(Number(body.pack_size || 1)));
      const stockQty = Math.max(0, Number(body.stock_qty || 0));
      const reorderLevel = Math.max(0, Number(body.reorder_level ?? 10));
      const unitCostMinor = Math.max(0, Math.round(Number(body.unit_cost_minor || 0)));
      const sellPriceMinor = Math.max(0, Math.round(Number(body.sell_price_minor || 0)));
      const termMarker = normalizeTermMarker(body.term_demand_marker);
      const multBps = Math.max(0, Math.round(Number(body.term_demand_multiplier_bps || 10000)));
      const taxCategory = String(body.tax_category || 'STANDARD').trim().toUpperCase() === 'EXEMPT' ? 'EXEMPT' : 'STANDARD';
      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      const item: StationeryItemRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        item_code: itemCode,
        sku_id: cleanText(body.sku_id, 64),
        name,
        category,
        brand: cleanText(body.brand, 80),
        unit,
        pack_size: packSize,
        stock_qty: stockQty,
        reorder_level: reorderLevel,
        unit_cost_minor: unitCostMinor,
        sell_price_minor: sellPriceMinor,
        term_demand_marker: termMarker,
        term_demand_multiplier_bps: multBps,
        tax_category: taxCategory,
        notes: cleanText(body.notes, 240),
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const res = { ok: true, item };
      await runBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO bookshop_stationery_items (
              id, business_id, branch_id, item_code, sku_id, name, category, brand, unit,
              pack_size, stock_qty, reorder_level, unit_cost_minor, sell_price_minor,
              term_demand_marker, term_demand_multiplier_bps, tax_category, notes,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              name = excluded.name,
              category = excluded.category,
              brand = excluded.brand,
              unit = excluded.unit,
              pack_size = excluded.pack_size,
              stock_qty = excluded.stock_qty,
              reorder_level = excluded.reorder_level,
              unit_cost_minor = excluded.unit_cost_minor,
              sell_price_minor = excluded.sell_price_minor,
              term_demand_marker = excluded.term_demand_marker,
              term_demand_multiplier_bps = excluded.term_demand_multiplier_bps,
              tax_category = excluded.tax_category,
              notes = excluded.notes,
              updated_at = excluded.updated_at
            WHERE bookshop_stationery_items.business_id = excluded.business_id
              AND bookshop_stationery_items.branch_id = excluded.branch_id`
          )
          .bind(
            item.id,
            businessId,
            branchId,
            item.item_code,
            item.sku_id,
            item.name,
            item.category,
            item.brand,
            item.unit,
            item.pack_size,
            item.stock_qty,
            item.reorder_level,
            item.unit_cost_minor,
            item.sell_price_minor,
            item.term_demand_marker,
            item.term_demand_multiplier_bps,
            item.tax_category,
            item.notes,
            actorUid,
            nowIso,
            nowIso
          ),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_stationery_items', item.id, res, nowIso),
      ]);

      return jsonResponse(res, 201);
    });

    router.post('/api/v2/school-bookshop/stationery/:id/adjust', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const existing = await env.DB
        .prepare('SELECT * FROM bookshop_stationery_items WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<StationeryItemRecord>();
      if (!existing) {
        throw new GuardError(404, 'STATIONERY_NOT_FOUND', 'Stationery item not found.');
      }
      const branchId = resolveBranchId(ctx, existing.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idemKey = scopeBookshopIdempotencyKey(`stationery-adjust:${params.id}`, branchId, rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const deltaQty = Number(body.delta_qty ?? 0);
      if (!Number.isFinite(deltaQty) || deltaQty === 0) {
        throw new GuardError(400, 'INVALID_QTY_DELTA', 'delta_qty must be non-zero.');
      }
      const nextQty = Math.max(0, Number(existing.stock_qty || 0) + deltaQty);
      const nowIso = new Date().toISOString();

      const res = { ok: true, id: existing.id, stock_qty: nextQty };
      await runBatches(env.DB, [
        env.DB
          .prepare('UPDATE bookshop_stationery_items SET stock_qty = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?')
          .bind(nextQty, nowIso, businessId, branchId, existing.id),
        buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_stationery_items', existing.id, res, nowIso),
      ]);
      return jsonResponse(res);
    });

    // -------------------------------------------------------------------------
    // CONSIGNMENT STOCK & PUBLISHER SETTLEMENTS
    // -------------------------------------------------------------------------
    router.post('/api/v2/school-bookshop/consignment/batches', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idemKey = scopeBookshopIdempotencyKey('consignment-batches', branchId, requireIdempotencyKey(request, body));

      const isbnEntryId = cleanText(body.isbn_entry_id, 64);
      if (isbnEntryId) await assertBookshopIsbnExists(env.DB, businessId, isbnEntryId);
      const isbnPair = normalizeIsbnPair(String(body.isbn_13 || body.isbn || ''));
      const publisherName = cleanText(body.publisher_name, 140);
      const bookTitle = cleanText(body.book_title, 200);
      const qtyReceived = Math.round(Number(body.qty_received || 0));

      if (!isbnPair || !publisherName || !bookTitle || qtyReceived <= 0) {
        throw new GuardError(400, 'INVALID_CONSIGNMENT_BATCH', 'Valid ISBN, publisher_name, book_title, and positive qty_received are required.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const actorUid = effectiveActorUid(ctx);
      const policies = await loadBookshopPolicyRules(env.DB, businessId, actorUid, branchId, resolveConsolidatedOrBranchScope(ctx, branchId) === '__consolidated__');
      const today = todayIsoDate();
      const feeRule = resolveEffectiveBookshopPolicy(policies, {
        branch_id: branchId,
        rule_key: 'CONSIGNMENT_DEFAULT_FEE_BPS',
        as_of_date: today,
      });

      const retailUnitMinor = Math.max(0, Math.round(Number(body.retail_unit_price_minor || 0)));
      const commissionBps = body.commission_bps !== undefined
        ? Math.max(0, Math.min(9500, Math.round(Number(body.commission_bps))))
        : feeRule ? feeRule.value_int : 2000;
      const pubCostMinor =
        body.publisher_unit_cost_minor !== undefined && Number(body.publisher_unit_cost_minor) > 0
          ? Math.round(Number(body.publisher_unit_cost_minor))
          : Math.round((retailUnitMinor * (10_000 - commissionBps)) / 10_000);

      const nowIso = new Date().toISOString();
      const batch: ConsignmentBatchRecord = {
        id: nextId('cbat'),
        business_id: businessId,
        branch_id: branchId,
        batch_no: cleanText(body.batch_no, 48) || genCode('CON'),
        publisher_name: publisherName,
        publisher_supplier_id: cleanText(body.publisher_supplier_id, 64),
        publisher_contact: cleanText(body.publisher_contact, 120),
        isbn_entry_id: isbnEntryId,
        isbn_13: isbnPair.isbn_13,
        book_title: bookTitle,
        received_date: cleanText(body.received_date, 16) || today,
        return_deadline_date: cleanText(body.return_deadline_date, 16),
        qty_received: qtyReceived,
        qty_sold: 0,
        qty_returned: 0,
        qty_settled: 0,
        publisher_unit_cost_minor: pubCostMinor,
        retail_unit_price_minor: retailUnitMinor,
        commission_bps: commissionBps,
        status: 'OPEN',
        notes: cleanText(body.notes, 240),
        idempotency_key: idemKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO bookshop_consignment_batches (
              id, business_id, branch_id, batch_no, publisher_name, publisher_supplier_id,
              publisher_contact, isbn_entry_id, isbn_13, book_title, received_date,
              return_deadline_date, qty_received, qty_sold, qty_returned, qty_settled,
              publisher_unit_cost_minor, retail_unit_price_minor, commission_bps,
              status, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?)`
          )
          .bind(
            batch.id,
            businessId,
            branchId,
            batch.batch_no,
            batch.publisher_name,
            batch.publisher_supplier_id,
            batch.publisher_contact,
            batch.isbn_entry_id,
            batch.isbn_13,
            batch.book_title,
            batch.received_date,
            batch.return_deadline_date,
            batch.qty_received,
            batch.publisher_unit_cost_minor,
            batch.retail_unit_price_minor,
            batch.commission_bps,
            batch.notes,
            idemKey,
            actorUid,
            nowIso,
            nowIso
          ),
      ];

      if (isbnEntryId) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE bookshop_isbn_catalogue
               SET stock_qty = stock_qty + ?, is_consignment = 1, updated_at = ?
               WHERE business_id = ? AND id = ?`
            )
            .bind(qtyReceived, nowIso, businessId, isbnEntryId)
        );
      }

      const res = { ok: true, batch };
      stmts.push(buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_consignment_batches', batch.id, res, nowIso));
      await runBatches(env.DB, stmts);

      return jsonResponse(res, 201);
    });

    router.post('/api/v2/school-bookshop/consignment/batches/:id/sale-return', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const batch = await env.DB
        .prepare('SELECT * FROM bookshop_consignment_batches WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<ConsignmentBatchRecord>();
      if (!batch) {
        throw new GuardError(404, 'BATCH_NOT_FOUND', 'Consignment batch not found.');
      }
      const branchId = resolveBranchId(ctx, batch.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idemKey = scopeBookshopIdempotencyKey(`consignment-sale-return:${params.id}`, branchId, rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const eventType = String(body.event_type || 'SALE').trim().toUpperCase() === 'RETURN' ? 'RETURN' : 'SALE';
      const qty = Math.round(Number(body.qty || 0));
      const metricsBefore = computeConsignmentBatchMetrics(batch);
      if (qty <= 0 || qty > metricsBefore.qty_on_hand) {
        throw new GuardError(409, 'INSUFFICIENT_CONSIGNMENT_QTY', `Requested qty (${qty}) exceeds available consignment stock (${metricsBefore.qty_on_hand}).`);
      }

      const actorUid = effectiveActorUid(ctx);
      const eventDate = cleanText(body.event_date, 16) || todayIsoDate();
      const nowIso = new Date().toISOString();
      const eventId = nextId('cevt');
      const payMethod = parsePaymentMethod(body.payment_method, 'mpesa');

      const saleRevenueMinor = eventType === 'SALE'
        ? Math.max(0, Math.round(Number(body.sale_revenue_minor ?? qty * batch.retail_unit_price_minor)))
        : 0;
      const pubPayableMinor = eventType === 'SALE'
        ? Math.max(0, qty * batch.publisher_unit_cost_minor)
        : 0;

      const stmts: D1Statement[] = [];
      let journalId: string | null = null;

      try {
        if (eventType === 'SALE' && (saleRevenueMinor > 0 || pubPayableMinor > 0)) {
          await ensureBookshopCoaAccounts(env.DB, businessId);
          const jrnInput = buildConsignmentSaleJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, batch.branch_id),
            branch_id: batch.branch_id,
            entry_date: eventDate,
            event_id: eventId,
            batch_no: batch.batch_no,
            publisher_name: batch.publisher_name,
            sale_revenue_minor: saleRevenueMinor,
            publisher_payable_minor: pubPayableMinor,
            payment_method: payMethod,
            created_by: actorUid,
          });
          const built = await buildJournalStatementsForBusiness(env.DB, businessId, jrnInput, `${idemKey}:jrn`);
          journalId = built.journal_id;
          stmts.push(...built.statements);
        }
      } catch (err) {
        handleDomainError(err);
      }

      const nextSold = batch.qty_sold + (eventType === 'SALE' ? qty : 0);
      const nextReturned = batch.qty_returned + (eventType === 'RETURN' ? qty : 0);
      const nextMetrics = computeConsignmentBatchMetrics({
        ...batch,
        qty_sold: nextSold,
        qty_returned: nextReturned,
      });

      const evt: ConsignmentEventRecord = {
        id: eventId,
        business_id: businessId,
        branch_id: batch.branch_id,
        batch_id: batch.id,
        event_type: eventType,
        event_date: eventDate,
        qty,
        sale_revenue_minor: saleRevenueMinor,
        publisher_payable_minor: pubPayableMinor,
        payment_method: eventType === 'SALE' ? payMethod : null,
        journal_id: journalId,
        notes: cleanText(body.notes, 240),
        idempotency_key: idemKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO bookshop_consignment_events (
              id, business_id, branch_id, batch_id, event_type, event_date, qty,
              sale_revenue_minor, publisher_payable_minor, payment_method, journal_id,
              notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            evt.id,
            businessId,
            evt.branch_id,
            evt.batch_id,
            evt.event_type,
            evt.event_date,
            evt.qty,
            evt.sale_revenue_minor,
            evt.publisher_payable_minor,
            evt.payment_method,
            evt.journal_id,
            evt.notes,
            idemKey,
            actorUid,
            nowIso
          ),
        env.DB
          .prepare(
            `UPDATE bookshop_consignment_batches
             SET qty_sold = ?, qty_returned = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          )
          .bind(nextSold, nextReturned, nextMetrics.next_status, nowIso, businessId, branchId, batch.id)
      );

      if (batch.isbn_entry_id) {
        stmts.push(
          env.DB
            .prepare(
              `UPDATE bookshop_isbn_catalogue
               SET stock_qty = MAX(0, stock_qty - ?), updated_at = ?
               WHERE business_id = ? AND id = ?`
            )
            .bind(qty, nowIso, businessId, batch.isbn_entry_id)
        );
      }

      const res = {
        ok: true,
        event: evt,
        batch_status: nextMetrics.next_status,
        qty_on_hand: nextMetrics.qty_on_hand,
        publisher_payable_due_minor: nextMetrics.publisher_payable_due_minor,
        journal_id: journalId,
      };
      stmts.push(buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_consignment_events', evt.id, res, nowIso));
      await runBatches(env.DB, stmts);

      return jsonResponse(res, 201);
    });

    router.post('/api/v2/school-bookshop/consignment/settlements', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const batchId = cleanText(body.batch_id, 64);
      if (!batchId) {
        throw new GuardError(400, 'MISSING_BATCH_ID', 'batch_id is required to settle a publisher.');
      }

      const batch = await env.DB
        .prepare('SELECT * FROM bookshop_consignment_batches WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, batchId)
        .first<ConsignmentBatchRecord>();
      if (!batch) {
        throw new GuardError(404, 'BATCH_NOT_FOUND', 'Consignment batch not found.');
      }
      const branchId = resolveBranchId(ctx, batch.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idemKey = scopeBookshopIdempotencyKey(`consignment-settlement:${batchId}`, branchId, rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const metrics = computeConsignmentBatchMetrics(batch);
      if (metrics.qty_sold_unsettled <= 0) {
        throw new GuardError(409, 'NOTHING_TO_SETTLE', 'No unsettled consignment sales remaining on this batch.');
      }

      const qtyToSettle = body.qty_settled !== undefined
        ? Math.min(metrics.qty_sold_unsettled, Math.max(1, Math.round(Number(body.qty_settled))))
        : metrics.qty_sold_unsettled;
      const amountMinor = body.gross_publisher_amount_minor !== undefined
        ? Math.max(1, Math.round(Number(body.gross_publisher_amount_minor)))
        : qtyToSettle * batch.publisher_unit_cost_minor;

      const payMethod = parsePaymentMethod(body.payment_method, 'bank');
      const settlementDate = cleanText(body.settlement_date, 16) || todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const settlementId = nextId('cset');
      const settlementNo = cleanText(body.settlement_no, 48) || genCode('PUBSET');

      try {
        await ensureBookshopCoaAccounts(env.DB, businessId);
        const jrnInput = buildConsignmentSettlementJournal({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, batch.branch_id),
          branch_id: batch.branch_id,
          entry_date: settlementDate,
          settlement_id: settlementId,
          settlement_no: settlementNo,
          publisher_name: batch.publisher_name,
          amount_minor: amountMinor,
          payment_method: payMethod,
          created_by: actorUid,
        });
        const { journal_id, statements } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jrnInput,
          `${idemKey}:jrn`
        );

        const nextSettledQty = batch.qty_settled + qtyToSettle;
        const nextMetrics = computeConsignmentBatchMetrics({
          ...batch,
          qty_settled: nextSettledQty,
        });

        const settlement: ConsignmentSettlementRecord = {
          id: settlementId,
          business_id: businessId,
          branch_id: batch.branch_id,
          settlement_no: settlementNo,
          publisher_name: batch.publisher_name,
          batch_id: batch.id,
          settlement_date: settlementDate,
          qty_settled: qtyToSettle,
          gross_publisher_amount_minor: amountMinor,
          payment_method: payMethod,
          payment_reference: cleanText(body.payment_reference, 80),
          journal_id,
          notes: cleanText(body.notes, 240),
          idempotency_key: idemKey,
          created_by: actorUid,
          created_at: nowIso,
        };

        const res = {
          ok: true,
          settlement,
          batch_status: nextMetrics.next_status,
          remaining_payable_minor: nextMetrics.publisher_payable_due_minor,
        };

        await runBatches(env.DB, [
          ...statements,
          env.DB
            .prepare(
              `INSERT INTO bookshop_consignment_settlements (
                id, business_id, branch_id, settlement_no, publisher_name, batch_id,
                settlement_date, qty_settled, gross_publisher_amount_minor, payment_method,
                payment_reference, journal_id, notes, idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              settlement.id,
              businessId,
              settlement.branch_id,
              settlement.settlement_no,
              settlement.publisher_name,
              settlement.batch_id,
              settlement.settlement_date,
              settlement.qty_settled,
              settlement.gross_publisher_amount_minor,
              settlement.payment_method,
              settlement.payment_reference,
              settlement.journal_id,
              settlement.notes,
              idemKey,
              actorUid,
              nowIso
            ),
          env.DB
            .prepare(
              `UPDATE bookshop_consignment_batches
               SET qty_settled = ?, status = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(nextSettledQty, nextMetrics.next_status, nowIso, businessId, branchId, batch.id),
          buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_consignment_settlements', settlement.id, res, nowIso),
        ]);

        return jsonResponse(res, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    // -------------------------------------------------------------------------
    // BULK SCHOOL ORDERS & QUOTATIONS
    // -------------------------------------------------------------------------
    router.post('/api/v2/school-bookshop/school-orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idemKey = scopeBookshopIdempotencyKey('school-orders', branchId, requireIdempotencyKey(request, body));

      const schoolName = cleanText(body.school_name, 140);
      const rawLines = Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : [];
      if (!schoolName || rawLines.length === 0) {
        throw new GuardError(400, 'INVALID_SCHOOL_ORDER', 'school_name and at least one order line are required.');
      }

      const actorUid = effectiveActorUid(ctx);
      await ensureBookshopCoaAccounts(env.DB, businessId);
      const policies = await loadBookshopPolicyRules(env.DB, businessId, actorUid, branchId, resolveConsolidatedOrBranchScope(ctx, branchId) === '__consolidated__');
      const quoteDate = cleanText(body.quote_date, 16) || todayIsoDate();

      const bookTaxRule = resolveEffectiveBookshopPolicy(policies, {
        branch_id: branchId,
        rule_key: 'TEXTBOOK_TAX_RATE_BPS',
        as_of_date: quoteDate,
      });
      const statTaxRule = resolveEffectiveBookshopPolicy(policies, {
        branch_id: branchId,
        rule_key: 'STATIONERY_TAX_RATE_BPS',
        as_of_date: quoteDate,
      });

      const catalogueId = cleanText(body.catalogue_id, 64);
      if (catalogueId) {
        const catalogue = await env.DB.prepare(
          'SELECT id FROM bookshop_course_catalogues WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, catalogueId).first<{ id: string }>();
        if (!catalogue) throw new GuardError(404, 'COURSE_CATALOGUE_NOT_FOUND', 'Course catalogue not found in this branch.');
      }
      const normalizedInputLines = rawLines.slice(0, 120).map((l) => ({
        item_kind: (String(l.item_kind) === 'STATIONERY' ? 'STATIONERY' : 'ISBN_BOOK') as 'ISBN_BOOK' | 'STATIONERY',
        isbn_entry_id: cleanText(l.isbn_entry_id, 64),
        stationery_item_id: cleanText(l.stationery_item_id, 64),
        isbn_13: cleanText(l.isbn_13, 32),
        description: cleanText(l.description, 180) || 'School Supply Item',
        qty_ordered: Math.max(0.1, Number(l.qty_ordered || 1)),
        unit_price_minor: Math.max(0, Math.round(Number(l.unit_price_minor || 0))),
        unit_cost_minor: Math.max(0, Math.round(Number(l.unit_cost_minor || 0))),
        tax_rate_bps: l.tax_rate_bps !== undefined ? Math.max(0, Math.round(Number(l.tax_rate_bps))) : undefined,
        tax_exempt: l.tax_exempt === true,
        is_consignment: l.is_consignment === true || Number(l.is_consignment || 0) === 1,
        consignment_batch_id: cleanText(l.consignment_batch_id, 64),
      }));

      const linkedItemRefs = await loadBookshopLinkedItemReferences(env.DB, businessId, branchId, normalizedInputLines);
      for (const line of normalizedInputLines) {
        if (line.consignment_batch_id) {
          const batch = linkedItemRefs.consignmentBatchesById.get(line.consignment_batch_id)!;
          if (!line.is_consignment) throw new GuardError(400, 'CONSIGNMENT_FLAG_REQUIRED', 'Consignment batch lines must be marked as consignment.');
          if (line.isbn_entry_id && batch.isbn_entry_id && line.isbn_entry_id !== batch.isbn_entry_id) {
            throw new GuardError(409, 'CONSIGNMENT_ISBN_MISMATCH', 'Consignment batch does not match the selected ISBN entry.');
          }
          const lineIsbn = line.isbn_13 ? normalizeIsbnPair(line.isbn_13)?.isbn_13 : null;
          if (lineIsbn && batch.isbn_13 !== lineIsbn) {
            throw new GuardError(409, 'CONSIGNMENT_ISBN_MISMATCH', 'Consignment batch does not match the selected ISBN.');
          }
        }
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);

      const discountMinor = Math.max(0, Math.round(Number(body.discount_minor || 0)));
      const totals = computeSchoolOrderTotals({
        lines: normalizedInputLines,
        discount_minor: discountMinor,
        textbook_tax_rate_bps: bookTaxRule ? bookTaxRule.value_int : 0,
        stationery_tax_rate_bps: statTaxRule ? statTaxRule.value_int : 1600,
      });

      const depositPaidMinor = Math.min(
        totals.quoted_total_minor,
        Math.max(0, Math.round(Number(body.deposit_paid_minor || 0)))
      );
      const balanceDueMinor = Math.max(0, totals.quoted_total_minor - depositPaidMinor);
      const payMethod = parsePaymentMethod(body.payment_method, 'bank');
      const status: SchoolOrderStatus =
        depositPaidMinor > 0
          ? 'DEPOSIT_PAID'
          : String(body.status || 'QUOTATION').toUpperCase() === 'CONFIRMED'
            ? 'CONFIRMED'
            : 'QUOTATION';

      const orderId = nextId('schord');
      const orderNo = cleanText(body.order_no, 48) || genCode('SCHQ');
      const nowIso = new Date().toISOString();
      const stmts: D1Statement[] = [];
      let depositJournalId: string | null = null;

      try {
        if (depositPaidMinor > 0) {
          const jrnInput = buildSchoolOrderDepositJournal({
            business_id: businessId,
            legal_entity_id: resolveLegalEntityId(ctx, branchId),
            branch_id: branchId,
            entry_date: quoteDate,
            deposit_event_id: `${orderId}_init`,
            order_id: orderId,
            order_no: orderNo,
            school_name: schoolName,
            deposit_minor: depositPaidMinor,
            payment_method: payMethod,
            created_by: actorUid,
          });
          const built = await buildJournalStatementsForBusiness(env.DB, businessId, jrnInput, `${idemKey}:depjrn`);
          depositJournalId = built.journal_id;
          stmts.push(...built.statements);
        }
      } catch (err) {
        handleDomainError(err);
      }

      const order: SchoolOrderRecord = {
        id: orderId,
        business_id: businessId,
        branch_id: branchId,
        order_no: orderNo,
        school_name: schoolName,
        contact_person: cleanText(body.contact_person, 100),
        contact_phone: cleanText(body.contact_phone, 40),
        school_kra_pin: cleanText(body.school_kra_pin, 24),
        catalogue_id: catalogueId,
        academic_term: cleanText(body.academic_term, 40) || 'Term 1',
        academic_year: cleanText(body.academic_year, 16) || String(new Date().getFullYear()),
        status,
        quote_date: quoteDate,
        valid_until_date: cleanText(body.valid_until_date, 16),
        expected_delivery_date: cleanText(body.expected_delivery_date, 16),
        subtotal_minor: totals.subtotal_minor,
        discount_minor: totals.discount_minor,
        tax_minor: totals.tax_minor,
        quoted_total_minor: totals.quoted_total_minor,
        deposit_paid_minor: depositPaidMinor,
        balance_due_minor: balanceDueMinor,
        payment_method: payMethod,
        deposit_journal_id: depositJournalId,
        fulfillment_journal_id: null,
        notes: cleanText(body.notes, 300),
        idempotency_key: idemKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
        lines: [],
      };

      stmts.push(
        env.DB
          .prepare(
            `INSERT INTO bookshop_school_orders (
              id, business_id, branch_id, order_no, school_name, contact_person, contact_phone,
              school_kra_pin, catalogue_id, academic_term, academic_year, status, quote_date,
              valid_until_date, expected_delivery_date, subtotal_minor, discount_minor,
              tax_minor, quoted_total_minor, deposit_paid_minor, balance_due_minor,
              payment_method, deposit_journal_id, fulfillment_journal_id, notes,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
          )
          .bind(
            order.id,
            businessId,
            branchId,
            order.order_no,
            order.school_name,
            order.contact_person,
            order.contact_phone,
            order.school_kra_pin,
            order.catalogue_id,
            order.academic_term,
            order.academic_year,
            order.status,
            order.quote_date,
            order.valid_until_date,
            order.expected_delivery_date,
            order.subtotal_minor,
            order.discount_minor,
            order.tax_minor,
            order.quoted_total_minor,
            order.deposit_paid_minor,
            order.balance_due_minor,
            order.payment_method,
            order.deposit_journal_id,
            order.notes,
            idemKey,
            actorUid,
            nowIso,
            nowIso
          )
      );

      const savedLines: SchoolOrderLineRecord[] = [];
      for (let i = 0; i < normalizedInputLines.length; i += 1) {
        const l = normalizedInputLines[i];
        const comp = totals.line_computations[i];
        const lineRec: SchoolOrderLineRecord = {
          id: nextId('schln'),
          business_id: businessId,
          order_id: orderId,
          line_no: i + 1,
          item_kind: l.item_kind,
          isbn_entry_id: l.isbn_entry_id,
          stationery_item_id: l.stationery_item_id,
          isbn_13: l.isbn_13,
          description: l.description,
          qty_ordered: l.qty_ordered,
          qty_delivered: 0,
          unit_price_minor: l.unit_price_minor,
          unit_cost_minor: l.unit_cost_minor,
          tax_rate_bps: comp.tax_rate_bps,
          line_tax_minor: comp.line_tax_minor,
          line_total_minor: comp.line_total_minor,
          is_consignment: l.is_consignment,
          consignment_batch_id: l.consignment_batch_id,
        };
        savedLines.push(lineRec);
        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO bookshop_school_order_lines (
                id, business_id, order_id, line_no, item_kind, isbn_entry_id, stationery_item_id,
                isbn_13, description, qty_ordered, qty_delivered, unit_price_minor, unit_cost_minor,
                tax_rate_bps, line_tax_minor, line_total_minor, is_consignment, consignment_batch_id
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
            )
            .bind(
              lineRec.id,
              businessId,
              orderId,
              lineRec.line_no,
              lineRec.item_kind,
              lineRec.isbn_entry_id,
              lineRec.stationery_item_id,
              lineRec.isbn_13,
              lineRec.description,
              lineRec.qty_ordered,
              lineRec.unit_price_minor,
              lineRec.unit_cost_minor,
              lineRec.tax_rate_bps,
              lineRec.line_tax_minor,
              lineRec.line_total_minor,
              lineRec.is_consignment ? 1 : 0,
              lineRec.consignment_batch_id
            )
        );
      }

      order.lines = savedLines;
      const res = { ok: true, order };
      stmts.push(buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_school_orders', order.id, res, nowIso));
      await runBatches(env.DB, stmts);

      return jsonResponse(res, 201);
    });

    router.post('/api/v2/school-bookshop/school-orders/:id/deposit', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const order = await env.DB
        .prepare('SELECT * FROM bookshop_school_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<SchoolOrderRecord>();
      if (!order) {
        throw new GuardError(404, 'ORDER_NOT_FOUND', 'School order not found.');
      }
      const branchId = resolveBranchId(ctx, order.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idemKey = scopeBookshopIdempotencyKey(`school-order-deposit:${params.id}`, branchId, rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);
      if (order.status === 'FULFILLED' || order.status === 'CANCELLED') {
        throw new GuardError(409, 'ORDER_CLOSED', `Cannot add deposit to order in status '${order.status}'.`);
      }

      const depositAddMinor = Math.max(0, Math.round(Number(body.deposit_minor || 0)));
      const payMethod = parsePaymentMethod(body.payment_method, order.payment_method);
      const entryDate = cleanText(body.payment_date, 16) || todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();

      try {
        await ensureBookshopCoaAccounts(env.DB, businessId);
        const depEvtId = nextId('schdep');
        const jrnInput = buildSchoolOrderDepositJournal({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, order.branch_id),
          branch_id: order.branch_id,
          entry_date: entryDate,
          deposit_event_id: depEvtId,
          order_id: order.id,
          order_no: order.order_no,
          school_name: order.school_name,
          deposit_minor: depositAddMinor,
          payment_method: payMethod,
          created_by: actorUid,
        });
        const { journal_id, statements } = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          jrnInput,
          `${idemKey}:jrn`
        );

        const nextDeposit = Math.min(order.quoted_total_minor, order.deposit_paid_minor + depositAddMinor);
        const nextBalance = Math.max(0, order.quoted_total_minor - nextDeposit);

        const res = {
          ok: true,
          order_id: order.id,
          deposit_paid_minor: nextDeposit,
          balance_due_minor: nextBalance,
          status: 'DEPOSIT_PAID',
          journal_id,
        };

        await runBatches(env.DB, [
          ...statements,
          env.DB
            .prepare(
              `UPDATE bookshop_school_orders
               SET deposit_paid_minor = ?, balance_due_minor = ?, status = 'DEPOSIT_PAID',
                   deposit_journal_id = COALESCE(deposit_journal_id, ?), updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(nextDeposit, nextBalance, journal_id, nowIso, businessId, branchId, order.id),
          buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_school_orders', order.id, res, nowIso),
        ]);

        return jsonResponse(res, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });

    router.post('/api/v2/school-bookshop/school-orders/:id/fulfill', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdemKey = requireIdempotencyKey(request, body);
      const order = await env.DB
        .prepare('SELECT * FROM bookshop_school_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<SchoolOrderRecord>();
      if (!order) {
        throw new GuardError(404, 'ORDER_NOT_FOUND', 'School order not found.');
      }
      const branchId = resolveBranchId(ctx, order.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idemKey = scopeBookshopIdempotencyKey(`school-order-fulfill:${params.id}`, branchId, rawIdemKey);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) return jsonResponse(replay);
      const linesRes = await env.DB
        .prepare('SELECT * FROM bookshop_school_order_lines WHERE business_id = ? AND order_id = ? ORDER BY line_no ASC LIMIT 120')
        .bind(businessId, params.id)
        .all<Record<string, unknown>>();
      if (order.status === 'FULFILLED' || order.status === 'CANCELLED') {
        throw new GuardError(409, 'ALREADY_CLOSED', `Order '${order.order_no}' is already ${order.status}.`);
      }

      const lines = linesRes.results || [];
      let ownedCogsMinor = 0;
      let consignmentPayableMinor = 0;
      const nowIso = new Date().toISOString();
      const fulfillDate = cleanText(body.fulfill_date, 16) || todayIsoDate();
      const actorUid = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];

      for (const l of lines) {
        const qtyOrdered = Math.max(0, Number(l.qty_ordered || 0));
        const unitCost = Math.max(0, Number(l.unit_cost_minor || 0));
        const isCons = Number(l.is_consignment || 0) === 1;
        const lineCost = Math.round(qtyOrdered * unitCost);

        if (isCons) {
          consignmentPayableMinor += lineCost;
        } else {
          ownedCogsMinor += lineCost;
        }

        if (l.isbn_entry_id) {
          stmts.push(
            env.DB
              .prepare(
                `UPDATE bookshop_isbn_catalogue
                 SET stock_qty = MAX(0, stock_qty - ?), updated_at = ?
                 WHERE business_id = ? AND id = ?`
              )
              .bind(qtyOrdered, nowIso, businessId, String(l.isbn_entry_id))
          );
        } else if (l.stationery_item_id) {
          stmts.push(
            env.DB
              .prepare(
                `UPDATE bookshop_stationery_items
                 SET stock_qty = MAX(0, stock_qty - ?), updated_at = ?
                 WHERE business_id = ? AND branch_id = ? AND id = ?`
              )
              .bind(qtyOrdered, nowIso, businessId, order.branch_id, String(l.stationery_item_id))
          );
        }

        stmts.push(
          env.DB
            .prepare('UPDATE bookshop_school_order_lines SET qty_delivered = qty_ordered WHERE business_id = ? AND id = ?')
            .bind(businessId, String(l.id))
        );
      }

      const linkedItemRefs = await loadBookshopLinkedItemReferences(
        env.DB,
        businessId,
        order.branch_id,
        lines.map((line) => ({
          stationery_item_id: line.stationery_item_id,
          isbn_entry_id: line.isbn_entry_id,
          consignment_batch_id: line.consignment_batch_id,
        }))
      );
      for (const line of lines) {
        const isbnEntryId = line.isbn_entry_id ? String(line.isbn_entry_id) : '';
        const consignmentBatchId = line.consignment_batch_id ? String(line.consignment_batch_id) : '';
        if (consignmentBatchId) {
          const batch = linkedItemRefs.consignmentBatchesById.get(consignmentBatchId)!;
          if (isbnEntryId && batch.isbn_entry_id && isbnEntryId !== batch.isbn_entry_id) {
            throw new GuardError(409, 'CONSIGNMENT_ISBN_MISMATCH', 'Consignment batch does not match the order line ISBN entry.');
          }
        }
      }

      const finalMethod = parsePaymentMethod(body.final_payment_method, order.payment_method || 'credit');

      try {
        await ensureBookshopCoaAccounts(env.DB, businessId);
        const jrnInput = buildSchoolOrderFulfillmentJournal({
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, order.branch_id),
          branch_id: order.branch_id,
          entry_date: fulfillDate,
          order,
          owned_cogs_minor: ownedCogsMinor,
          consignment_payable_minor: consignmentPayableMinor,
          final_payment_method: finalMethod,
          created_by: actorUid,
        });
        const built = await buildJournalStatementsForBusiness(env.DB, businessId, jrnInput, `${idemKey}:jrn`);
        const nextBalance = finalMethod === 'credit' ? Math.max(0, order.quoted_total_minor - order.deposit_paid_minor) : 0;

        const res = {
          ok: true,
          order_id: order.id,
          status: 'FULFILLED',
          fulfillment_journal_id: built.journal_id,
          owned_cogs_minor: ownedCogsMinor,
          consignment_payable_minor: consignmentPayableMinor,
        };

        await runBatches(env.DB, [
          ...built.statements,
          ...stmts,
          env.DB
            .prepare(
              `UPDATE bookshop_school_orders
               SET status = 'FULFILLED', balance_due_minor = ?, fulfillment_journal_id = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            )
            .bind(nextBalance, built.journal_id, nowIso, businessId, branchId, order.id),
          buildIdempotencyStatement(env.DB, businessId, idemKey, 'bookshop_school_orders', order.id, res, nowIso),
        ]);

        return jsonResponse(res, 201);
      } catch (err) {
        handleDomainError(err);
      }
    });
  },
};
