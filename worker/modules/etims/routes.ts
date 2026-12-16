import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import { buildKraItemCode, mapUnitToKraPkgUnitCd, mapUnitToKraQtyUnitCd } from '../../../src/shared/etims.ts';
import { decryptEtimsCmcKey, transmitOscuSalesReceipt } from '../../../src/shared/etimsCrypto.ts';
import { isStrictSecretsEnvironment, SecuritySecretError } from '../../../src/shared/runtimeEnv.ts';
import {
  assertValidSubmissionTransition,
  buildBuyerInitiatedTrnsPurchasePayload,
  buildEtimsStockMovementJournalInput,
  buildKraStockIoPayload,
  buildKraStockMasterPayload,
  buildReverseInvoiceJournalInput,
  calculateReverseInvoiceMinor,
  computeMovementCostMinor,
  computeNextRetryIso,
  getEtimsComplianceBadge,
  getKraStockMovementSpec,
  normalizeSubmissionStatus,
  reconcileEtimsSubmissionsAgainstLedger,
  type EtimsResolutionStatus,
  type EtimsSubmissionDocKind,
  type EtimsSubmissionStatus,
  type KraStockMovementCode,
  type LedgerTaxRowForEtimsRecon,
  type ReverseInvoiceLineInput,
  type ReverseInvoiceType,
  type ReverseSettlementMode,
  type SmallSupplierStatus,
  type SubmissionReconcileRecord,
} from '../../../src/shared/etims/compliance.ts';
import type { TaxCategoryRow, TaxRateRow } from '../../../src/shared/tax/engine.ts';
import type { KraTaxTypeCode, VendorSku } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  assertPlatformAdmin,
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { postJournal } from '../accounting/posting.ts';
import { ensureTaxRegistrySeed } from '../tax/routes.ts';
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const MAX_D1_BATCH = 100;
const IDEMPOTENCY_TTL_SEC = 86_400;

function nextId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function cleanText(val: unknown, maxLen = 160): string | null {
  if (typeof val !== 'string') return null;
  const t = val.trim().slice(0, maxLen);
  return t.length > 0 ? t : null;
}

function parseIntSafe(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function assertBranchBelongsToBusiness(
  ctx: BusinessContext,
  requestedBranch: unknown
): string {
  return resolveTenantBranchId(ctx, requestedBranch);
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

function requireIdempotencyKey(
  request: Request,
  body: Record<string, unknown>
): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const b = typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().slice(0, 128) : '';
  if (!b) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return b;
}

async function checkIdempotency(
  db: Env['DB'],
  businessId: string,
  tableName: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  const row = await db
    .prepare(
      `SELECT result_json FROM sync_idempotency
       WHERE business_id = ? AND idempotency_key = ? AND table_name = ?
       LIMIT 1`
    )
    .bind(businessId, idempotencyKey, tableName)
    .first<{ result_json: string | null }>()
    .catch(() => null);
  if (!row) return null;
  if (row.result_json) {
    try {
      return JSON.parse(row.result_json) as Record<string, unknown>;
    } catch {
      return { deduplicated: true };
    }
  }
  return { deduplicated: true };
}

function buildIdempotencyStmt(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: Record<string, unknown>,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  return db
    .prepare(
      `INSERT OR IGNORE INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)`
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

async function execBatches(db: Env['DB'], stmts: D1Statement[]): Promise<void> {
  if (stmts.length === 0) return;
  for (let i = 0; i < stmts.length; i += MAX_D1_BATCH) {
    const chunk = stmts.slice(i, i + MAX_D1_BATCH);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

interface RegulatoryRuleRow {
  id: string;
  business_id: string;
  rule_code: string;
  effective_from: string;
  effective_to: string | null;
  int_value: number;
  text_value: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  active: number;
  note: string | null;
}

async function ensureEtimsRegulatoryRulesSeed(
  db: Env['DB'],
  businessId: string,
  nowIso: string
): Promise<RegulatoryRuleRow[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, rule_code, effective_from, effective_to,
              int_value, text_value, verification_status, active, note
       FROM etims_regulatory_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC LIMIT 50`
    )
    .bind(businessId)
    .all<RegulatoryRuleRow>()
    .catch(() => ({ results: [] as RegulatoryRuleRow[] }));

  if ((existing.results || []).length > 0) {
    return existing.results || [];
  }

  const seeds: Array<{
    code: string;
    intVal: number;
    textVal: string | null;
    note: string;
  }> = [
    {
      code: 'MAX_RETRY_ATTEMPTS',
      intVal: 5,
      textVal: null,
      note: 'Placeholder retry limit before manual review. Verify operational policy.',
    },
    {
      code: 'RETRY_BACKOFF_BASE_SECONDS',
      intVal: 60,
      textVal: null,
      note: 'Exponential backoff base interval (seconds). Verify SLA.',
    },
    {
      code: 'OFFLINE_SYNC_SLA_HOURS',
      intVal: 24,
      textVal: null,
      note: 'Placeholder offline eTIMS transmission SLA (hours). Verify KRA eTIMS regulation.',
    },
    {
      code: 'SMALL_SUPPLIER_THRESHOLD_MINOR',
      intVal: 0,
      textVal: 'KES_MINOR_NEEDS_VERIFICATION',
      note: 'Placeholder threshold (0 minor). Verify statutory KRA small-supplier buyer-initiated limit.',
    },
    {
      code: 'BUYER_INITIATED_ENABLED',
      intVal: 1,
      textVal: 'REQUIRE_SUPPLIER_PIN_OR_ID',
      note: 'Require supplier KRA PIN or National ID on buyer-initiated/reverse invoices. Verify KRA rule.',
    },
  ];

  const stmts = seeds.map((s) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO etims_regulatory_rules (
          id, business_id, rule_code, effective_from, effective_to, int_value, text_value,
          verification_status, active, note, created_at, updated_at
        ) VALUES (?, ?, ?, '2025-01-01', NULL, ?, ?, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
      )
      .bind(
        `erule_${s.code.toLowerCase()}_${businessId}`,
        businessId,
        s.code,
        s.intVal,
        s.textVal,
        s.note,
        nowIso,
        nowIso
      )
  );
  await execBatches(db, stmts);

  const reloaded = await db
    .prepare(
      `SELECT id, business_id, rule_code, effective_from, effective_to,
              int_value, text_value, verification_status, active, note
       FROM etims_regulatory_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC LIMIT 50`
    )
    .bind(businessId)
    .all<RegulatoryRuleRow>()
    .catch(() => ({ results: [] as RegulatoryRuleRow[] }));
  return reloaded.results || [];
}

function getEffectiveRuleInt(
  rules: readonly RegulatoryRuleRow[],
  code: string,
  asOfDate: string,
  fallback: number
): number {
  const target = asOfDate.slice(0, 10);
  const match = rules.find(
    (r) =>
      r.rule_code === code &&
      Boolean(r.active) &&
      r.effective_from <= target &&
      (!r.effective_to || r.effective_to >= target)
  );
  return match ? Math.trunc(match.int_value) : fallback;
}

async function syncLegacyQueueIntoSubmissions(
  db: Env['DB'],
  businessId: string,
  nowIso: string
): Promise<void> {
  // Bounded bridge (max 40 rows per call) for legacy etims_queue rows keyed by uid = businessId
  const legacyRows = await db
    .prepare(
      `SELECT q.id, q.receipt_id, q.invc_no, q.org_invc_no, q.rcpt_ty_cd, q.mode,
              q.payload_json, q.status, q.attempts, q.last_error, q.created, q.updated
       FROM etims_queue q
       LEFT JOIN etims_submissions s
         ON s.business_id = ? AND s.receipt_id = q.receipt_id
       WHERE q.uid = ? AND s.id IS NULL
       ORDER BY q.created DESC
       LIMIT 40`
    )
    .bind(businessId, businessId)
    .all<{
      id: string;
      receipt_id: string;
      invc_no: number;
      org_invc_no: number | null;
      rcpt_ty_cd: string;
      mode: string;
      payload_json: string;
      status: string;
      attempts: number;
      last_error: string | null;
      created: string;
      updated: string;
    }>()
    .catch(() => ({ results: [] }));

  const rows = legacyRows.results || [];
  if (rows.length === 0) return;

  const stmts: D1Statement[] = [];
  for (const r of rows) {
    let salesDate = String(r.created || nowIso).slice(0, 10);
    let taxableMinor = 0;
    let taxMinor = 0;
    let totalMinor = 0;
    let cuInvcNo: string | null = null;
    try {
      const p = JSON.parse(r.payload_json || '{}') as Record<string, unknown>;
      const rawDt = String(p.salesDt || '').replace(/[^0-9]/g, '');
      if (rawDt.length >= 8) {
        salesDate = `${rawDt.slice(0, 4)}-${rawDt.slice(4, 6)}-${rawDt.slice(6, 8)}`;
      }
      taxableMinor = Math.round(Number(p.totTaxblAmt || 0) * 100);
      taxMinor = Math.round(Number(p.totTaxAmt || 0) * 100);
      totalMinor = Math.round(Number(p.totAmt || 0) * 100);
      if (typeof p.cuInvcNo === 'string' && p.cuInvcNo.trim()) {
        cuInvcNo = p.cuInvcNo.trim();
      }
    } catch {
      // ignore malformed payload
    }

    const modeClean = r.mode === 'vscu' ? 'vscu' : 'oscu';
    const normStatus = normalizeSubmissionStatus(r.status);
    const badge = getEtimsComplianceBadge({
      mode: modeClean,
      status: normStatus,
      cuInvcNo,
      rcptTyCd: r.rcpt_ty_cd,
      queuedOffline: normStatus !== 'accepted',
    });
    const docKind: EtimsSubmissionDocKind = r.rcpt_ty_cd === 'R' ? 'CREDIT_NOTE' : 'POS_SALE';
    const subId = `esub_${r.id}`;

    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO etims_submissions (
            id, business_id, branch_id, receipt_id, receipt_no, invc_no, org_invc_no,
            doc_kind, rcpt_ty_cd, mode, status, attempts, max_attempts, next_retry_at,
            kra_result_cd, kra_result_msg, rejection_reason, cu_invc_no, sdc_id, rcpt_sign, qr_url,
            is_compliant_tax_invoice, compliance_label, sales_date, period_ym,
            taxable_minor, tax_minor, total_minor, payload_json, resolution_status,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, ?, ?, ?, ?, ?, ?, ?, ?, 5, NULL,
            NULL, ?, ?, ?, NULL, NULL, NULL,
            ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, 'legacy_queue_bridge', ?, ?)`
        )
        .bind(
          subId,
          businessId,
          r.receipt_id,
          r.receipt_id,
          parseIntSafe(r.invc_no, 0),
          r.org_invc_no ?? null,
          docKind,
          r.rcpt_ty_cd === 'R' ? 'R' : 'S',
          modeClean,
          normStatus,
          parseIntSafe(r.attempts, 0),
          r.last_error || null,
          normStatus === 'rejected' ? r.last_error || 'Legacy queue failure' : null,
          cuInvcNo,
          badge.isCompliantTaxInvoice ? 1 : 0,
          badge.documentTitle,
          salesDate,
          periodYmFromDate(salesDate),
          taxableMinor,
          taxMinor,
          totalMinor,
          r.payload_json || '{}',
          `legacy:${r.id}`,
          r.created || nowIso,
          r.updated || nowIso
        )
    );
  }
  await execBatches(db, stmts);
}

async function loadEtimsConfigForBusiness(
  db: Env['DB'],
  env: Env,
  businessId: string
): Promise<{
  mode: 'oscu' | 'vscu' | 'disabled';
  tin: string;
  bhfId: string;
  envMode: 'sandbox' | 'production';
  cmcKey: string | null;
}> {
  const vsRow = await db
    .prepare('SELECT payload FROM vendor_states WHERE uid = ? LIMIT 1')
    .bind(businessId)
    .first<{ payload: string }>()
    .catch(() => null);
  let rawCfg: Record<string, unknown> = {};
  if (vsRow?.payload) {
    try {
      const parsed = JSON.parse(vsRow.payload) as { etims_config?: Record<string, unknown> };
      rawCfg = parsed.etims_config || {};
    } catch {
      rawCfg = {};
    }
  }
  const kekSecret = String(env.ETIMS_KEK_SECRET || '').trim();
  const cmcEncrypted =
    typeof rawCfg.cmc_key_encrypted === 'string' && rawCfg.cmc_key_encrypted.trim()
      ? rawCfg.cmc_key_encrypted.trim()
      : null;
  const strictSecrets = isStrictSecretsEnvironment(env);
  if (cmcEncrypted && !kekSecret && strictSecrets) {
    throw new SecuritySecretError('ETIMS_KEK_SECRET');
  }
  const cmcKey = cmcEncrypted
    ? decryptEtimsCmcKey(cmcEncrypted, kekSecret, { requireExplicitKek: strictSecrets })
    : null;
  const mode = rawCfg.mode === 'oscu' || rawCfg.mode === 'vscu' ? rawCfg.mode : 'disabled';
  return {
    mode,
    tin: String(rawCfg.tin || '').trim().toUpperCase(),
    bhfId: String(rawCfg.bhf_id || '00').trim().padStart(2, '0'),
    envMode: rawCfg.env === 'production' || env.KRA_ETIMS_ENV === 'production' ? 'production' : 'sandbox',
    cmcKey,
  };
}

interface StoredSubmissionRow {
  id: string;
  business_id: string;
  branch_id: string;
  receipt_id: string;
  receipt_no: string | null;
  invc_no: number;
  org_invc_no: number | null;
  doc_kind: EtimsSubmissionDocKind;
  rcpt_ty_cd: string;
  mode: string;
  status: EtimsSubmissionStatus;
  attempts: number;
  max_attempts: number;
  next_retry_at: string | null;
  kra_result_cd: string | null;
  kra_result_msg: string | null;
  rejection_reason: string | null;
  cu_invc_no: string | null;
  sdc_id: string | null;
  rcpt_sign: string | null;
  qr_url: string | null;
  is_compliant_tax_invoice: number;
  compliance_label: string;
  sales_date: string;
  period_ym: string;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  tax_rule_version: string | null;
  counterparty_name: string | null;
  counterparty_pin: string | null;
  counterparty_id_no: string | null;
  journal_id: string | null;
  resolution_status: EtimsResolutionStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
}

export const etimsComplianceModule: WorkerModule = {
  name: 'etims_compliance',
  register(router) {
    // 1. GET /api/v2/etims/submissions — Per-invoice submission status tracker
    router.get('/api/v2/etims/submissions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const nowIso = new Date().toISOString();

      await syncLegacyQueueIntoSubmissions(env.DB, businessId, nowIso);
      const rules = await ensureEtimsRegulatoryRulesSeed(env.DB, businessId, nowIso);

      const statusFilter = cleanText(url.searchParams.get('status'), 20);
      const periodYm = cleanText(url.searchParams.get('period_ym'), 7);
      const limit = Math.max(1, Math.min(200, parseIntSafe(url.searchParams.get('limit'), 100)));

      let sql = `SELECT id, business_id, branch_id, receipt_id, receipt_no, invc_no, org_invc_no,
                        doc_kind, rcpt_ty_cd, mode, status, attempts, max_attempts, next_retry_at,
                        kra_result_cd, kra_result_msg, rejection_reason, cu_invc_no, sdc_id, rcpt_sign, qr_url,
                        is_compliant_tax_invoice, compliance_label, sales_date, period_ym,
                        taxable_minor, tax_minor, total_minor, tax_rule_version,
                        counterparty_name, counterparty_pin, counterparty_id_no, journal_id,
                        resolution_status, resolved_by, resolved_at, resolution_note,
                        created_at, updated_at
                 FROM etims_submissions
                 WHERE business_id = ?`;
      const binds: Array<string | number> = [businessId];
      if (statusFilter) {
        sql += ' AND status = ?';
        binds.push(statusFilter);
      }
      if (periodYm) {
        sql += ' AND period_ym = ?';
        binds.push(periodYm);
      }
      sql += ' ORDER BY updated_at DESC LIMIT ?';
      binds.push(limit);

      const [rowsRes, countsRes] = await Promise.all([
        env.DB.prepare(sql).bind(...binds).all<StoredSubmissionRow>(),
        env.DB.prepare(
          `SELECT status, COUNT(*) AS cnt
           FROM etims_submissions
           WHERE business_id = ?
           GROUP BY status
           LIMIT 10`
        )
          .bind(businessId)
          .all<{ status: string; cnt: number }>(),
      ]);

      const counts: Record<EtimsSubmissionStatus, number> = {
        queued: 0,
        sent: 0,
        accepted: 0,
        rejected: 0,
        retrying: 0,
      };
      for (const c of countsRes.results || []) {
        const k = normalizeSubmissionStatus(c.status);
        counts[k] = (counts[k] || 0) + parseIntSafe(c.cnt, 0);
      }

      const submissions = (rowsRes.results || []).map((row) => ({
        ...row,
        compliance: getEtimsComplianceBadge({
          mode: row.mode,
          status: row.status,
          cuInvcNo: row.cu_invc_no,
          rcptTyCd: row.rcpt_ty_cd,
          queuedOffline: row.status !== 'accepted',
        }),
      }));

      return jsonResponse({
        ok: true,
        business_id: businessId,
        counts,
        submissions,
        regulatory_rules: rules,
      });
    });

    // 2. POST /api/v2/etims/submissions/track — Register/queue a tracked submission idempotently
    router.post('/api/v2/etims/submissions/track', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const scopedIdempotencyKey = `${branchId}:${idempotencyKey}`;

      const replay = await checkIdempotency(env.DB, businessId, 'etims_submissions', scopedIdempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const nowIso = new Date().toISOString();
      const receiptId = cleanText(body.receipt_id, 96);
      if (!receiptId) {
        throw new GuardError(400, 'MISSING_RECEIPT_ID', 'receipt_id is required.');
      }
      const sale = await env.DB.prepare(
        `SELECT id, receipt_no, sale_date, rcpt_ty_cd FROM vendor_sales
         WHERE business_id = ? AND branch_id = ? AND id = ? AND deleted_at IS NULL
         LIMIT 1`
      )
        .bind(businessId, branchId, receiptId)
        .first<{ id: string; receipt_no: string | null; sale_date: string; rcpt_ty_cd: string }>();
      if (!sale) {
        throw new GuardError(404, 'SALE_NOT_FOUND', 'Receipt does not belong to this business and branch.');
      }
      const journalId = cleanText(body.journal_id, 64);
      if (journalId) {
        const journal = await env.DB.prepare(
          'SELECT id FROM journal_entries WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, branchId, journalId)
          .first<{ id: string }>();
        if (!journal) {
          throw new GuardError(404, 'JOURNAL_NOT_FOUND', 'Journal entry does not belong to this business and branch.');
        }
      }
      const salesDate = (cleanText(sale.sale_date, 10) || nowIso.slice(0, 10)).slice(0, 10);
      const rules = await ensureEtimsRegulatoryRulesSeed(env.DB, businessId, nowIso);
      const maxAttempts = getEffectiveRuleInt(rules, 'MAX_RETRY_ATTEMPTS', salesDate, 5);
      const mode =
        body.mode === 'vscu' || body.mode === 'manual_offline' ? body.mode : 'oscu';
      const rcptTyCd = sale.rcpt_ty_cd === 'R' ? 'R' : sale.rcpt_ty_cd === 'P' ? 'P' : 'S';
      const docKind: EtimsSubmissionDocKind =
        body.doc_kind === 'CREDIT_NOTE' ||
        body.doc_kind === 'BUYER_INITIATED' ||
        body.doc_kind === 'REVERSE_INVOICE'
          ? body.doc_kind
          : rcptTyCd === 'R'
            ? 'CREDIT_NOTE'
            : 'POS_SALE';

      const reqStatus = normalizeSubmissionStatus(body.status || 'queued');
      const cuInvcNo = cleanText(body.cu_invc_no, 80);
      const badge = getEtimsComplianceBadge({
        mode,
        status: reqStatus,
        cuInvcNo,
        rcptTyCd,
        queuedOffline: reqStatus !== 'accepted',
      });

      const subId = nextId('esub');
      const evId = nextId('esev');
      const resultPayload = {
        submission_id: subId,
        status: reqStatus,
        is_compliant_tax_invoice: badge.isCompliantTaxInvoice,
        compliance_label: badge.documentTitle,
      };

      await execBatches(env.DB, [
        env.DB
          .prepare(
            `INSERT INTO etims_submissions (
              id, business_id, branch_id, receipt_id, receipt_no, invc_no, org_invc_no,
              doc_kind, rcpt_ty_cd, mode, status, attempts, max_attempts, next_retry_at,
              kra_result_cd, kra_result_msg, rejection_reason, cu_invc_no, sdc_id, rcpt_sign, qr_url,
              is_compliant_tax_invoice, compliance_label, sales_date, period_ym,
              taxable_minor, tax_minor, total_minor, tax_rule_version,
              counterparty_name, counterparty_pin, counterparty_id_no, journal_id,
              payload_json, resolution_status, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?)`
          )
          .bind(
            subId,
            businessId,
            branchId,
            receiptId,
            cleanText(sale.receipt_no, 80) || receiptId,
            parseIntSafe(body.invc_no, 0),
            body.org_invc_no ? parseIntSafe(body.org_invc_no, 0) : null,
            docKind,
            rcptTyCd,
            mode,
            reqStatus,
            reqStatus === 'queued' ? 0 : 1,
            maxAttempts,
            cleanText(body.kra_result_cd, 24),
            cleanText(body.kra_result_msg, 240),
            cleanText(body.rejection_reason, 240),
            cuInvcNo,
            cleanText(body.sdc_id, 48),
            cleanText(body.rcpt_sign, 128),
            cleanText(body.qr_url, 320),
            badge.isCompliantTaxInvoice ? 1 : 0,
            badge.documentTitle,
            salesDate,
            periodYmFromDate(salesDate),
            parseIntSafe(body.taxable_minor, 0),
            parseIntSafe(body.tax_minor, 0),
            parseIntSafe(body.total_minor, 0),
            cleanText(body.tax_rule_version, 64),
            cleanText(body.counterparty_name, 120),
            cleanText(body.counterparty_pin, 20),
            cleanText(body.counterparty_id_no, 30),
            journalId,
            JSON.stringify(body.payload && typeof body.payload === 'object' ? body.payload : {}),
            scopedIdempotencyKey,
            ctx.staff_id || ctx.uid,
            nowIso,
            nowIso
          ),
        env.DB
          .prepare(
            `INSERT INTO etims_submission_events (
              id, submission_id, business_id, branch_id, from_status, to_status, kra_result_cd, reason, actor_uid, created_at
            ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
          )
          .bind(
            evId,
            subId,
            businessId,
            branchId,
            reqStatus,
            cleanText(body.kra_result_cd, 24),
            cleanText(body.reason, 240) || 'Initial submission recorded',
            ctx.staff_id || ctx.uid,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, businessId, scopedIdempotencyKey, 'etims_submissions', subId, resultPayload, nowIso),
      ]);

      return jsonResponse({ ok: true, ...resultPayload }, 201);
    });

    // 3. POST /api/v2/etims/submissions/:id/transition — Update status or dispatch OSCU retry
    router.post('/api/v2/etims/submissions/:id/transition', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const idempotencyKey = requireIdempotencyKey(request, body);
      const subId = cleanText(params.id, 96);
      if (!subId) throw new GuardError(400, 'MISSING_ID', 'Submission ID required.');

      const row = await env.DB
        .prepare(
          `SELECT s.*, s.payload_json
           FROM etims_submissions s
           WHERE s.id = ? AND s.business_id = ?
           LIMIT 1`
        )
        .bind(subId, businessId)
        .first<StoredSubmissionRow & { payload_json: string }>();

      if (!row) {
        throw new GuardError(404, 'NOT_FOUND', 'Submission record not found.');
      }
      requirePermission(ctx, 'ledger.post', row.branch_id);
      const scopedIdempotencyKey = `${row.branch_id}:${idempotencyKey}`;
      const replay = await checkIdempotency(env.DB, businessId, 'etims_submission_events', scopedIdempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const nowIso = new Date().toISOString();
      const rules = await ensureEtimsRegulatoryRulesSeed(env.DB, businessId, nowIso);
      const backoffSec = getEffectiveRuleInt(rules, 'RETRY_BACKOFF_BASE_SECONDS', row.sales_date, 60);

      let nextStatus = normalizeSubmissionStatus(body.to_status || row.status);
      let kraCd = cleanText(body.kra_result_cd, 24) || row.kra_result_cd;
      let kraMsg = cleanText(body.kra_result_msg, 240) || row.kra_result_msg;
      let rejectionReason = cleanText(body.rejection_reason, 240) || row.rejection_reason;
      let cuInvcNo = cleanText(body.cu_invc_no, 80) || row.cu_invc_no;
      let sdcId = cleanText(body.sdc_id, 48) || row.sdc_id;
      let rcptSign = cleanText(body.rcpt_sign, 128) || row.rcpt_sign;
      let qrUrl = cleanText(body.qr_url, 320) || row.qr_url;
      let nextAttempts = row.attempts;
      let nextRetryAt: string | null = row.next_retry_at;
      let responseJson: string | null = null;

      if (body.action === 'transmit_oscu') {
        const cfg = await loadEtimsConfigForBusiness(env.DB, env, businessId);
        let parsedPayload: Record<string, unknown> = {};
        try {
          parsedPayload = JSON.parse(row.payload_json || '{}') as Record<string, unknown>;
        } catch {
          parsedPayload = {};
        }
        nextAttempts += 1;
        const txRes = await transmitOscuSalesReceipt({
          baseUrlOverride: env.KRA_ETIMS_OSCU_BASE_URL,
          env: cfg.envMode,
          tin: cfg.tin,
          bhfId: cfg.bhfId,
          cmcKey: cfg.cmcKey,
          receiptId: row.receipt_id,
          receiptNo: row.receipt_no || undefined,
          invcNo: row.invc_no,
          orgInvcNo: row.org_invc_no || undefined,
          rcptTyCd: row.rcpt_ty_cd === 'R' ? 'R' : 'S',
          payload: parsedPayload,
          nowIso,
        });
        responseJson = JSON.stringify(txRes.metadata);
        if (txRes.fiscalized) {
          nextStatus = 'accepted';
          kraCd = '000';
          kraMsg = 'Accepted by KRA OSCU';
          rejectionReason = null;
          cuInvcNo = txRes.metadata.cu_invc_no || cuInvcNo;
          sdcId = txRes.metadata.sdc_id || sdcId;
          rcptSign = txRes.metadata.rcpt_sign || rcptSign;
          qrUrl = txRes.metadata.qr_url || qrUrl;
          nextRetryAt = null;
        } else if (txRes.metadata.status === 'failed') {
          nextStatus = nextAttempts >= row.max_attempts ? 'rejected' : 'retrying';
          rejectionReason = txRes.errorMessage || 'KRA OSCU rejected receipt';
          kraMsg = rejectionReason;
          nextRetryAt = nextStatus === 'retrying' ? computeNextRetryIso(nextAttempts, backoffSec) : null;
        } else {
          nextStatus = 'retrying';
          kraMsg = txRes.errorMessage || 'KRA OSCU queued for retry';
          nextRetryAt = computeNextRetryIso(nextAttempts, backoffSec);
        }
      } else {
        try {
          assertValidSubmissionTransition(row.status, nextStatus);
        } catch (err) {
          throw new GuardError(409, 'INVALID_TRANSITION', err instanceof Error ? err.message : 'Invalid status transition.');
        }
        if (nextStatus === 'accepted' && !cuInvcNo) {
          throw new GuardError(
            400,
            'MISSING_CU_INVOICE_NO',
            'Cannot mark submission as accepted without a KRA CU Invoice Number (cu_invc_no).'
          );
        }
        if (nextStatus === 'sent' || nextStatus === 'retrying') {
          nextAttempts += 1;
          nextRetryAt = nextStatus === 'retrying' ? computeNextRetryIso(nextAttempts, backoffSec) : null;
        }
        if (nextStatus === 'rejected') {
          rejectionReason = rejectionReason || kraMsg || 'Rejected by KRA eTIMS validation';
        }
        if (nextStatus === 'accepted') {
          rejectionReason = null;
          nextRetryAt = null;
        }
      }

      const badge = getEtimsComplianceBadge({
        mode: row.mode,
        status: nextStatus,
        cuInvcNo,
        rcptTyCd: row.rcpt_ty_cd,
        queuedOffline: nextStatus !== 'accepted',
      });

      const evId = nextId('esev');
      const resultPayload = {
        submission_id: subId,
        from_status: row.status,
        to_status: nextStatus,
        attempts: nextAttempts,
        next_retry_at: nextRetryAt,
        cu_invc_no: cuInvcNo,
        is_compliant_tax_invoice: badge.isCompliantTaxInvoice,
        compliance_label: badge.documentTitle,
        rejection_reason: rejectionReason,
      };

      await execBatches(env.DB, [
        env.DB
          .prepare(
            `UPDATE etims_submissions
             SET status = ?, attempts = ?, next_retry_at = ?, kra_result_cd = ?, kra_result_msg = ?,
                 rejection_reason = ?, cu_invc_no = ?, sdc_id = ?, rcpt_sign = ?, qr_url = ?,
                 is_compliant_tax_invoice = ?, compliance_label = ?,
                 response_json = COALESCE(?, response_json),
                 resolution_status = CASE WHEN ? = 'accepted' THEN 'RESOLVED' ELSE resolution_status END,
                 updated_at = ?
             WHERE id = ? AND business_id = ?`
          )
          .bind(
            nextStatus,
            nextAttempts,
            nextRetryAt,
            kraCd,
            kraMsg,
            rejectionReason,
            cuInvcNo,
            sdcId,
            rcptSign,
            qrUrl,
            badge.isCompliantTaxInvoice ? 1 : 0,
            badge.documentTitle,
            responseJson,
            nextStatus,
            nowIso,
            subId,
            businessId
          ),
        env.DB
          .prepare(
            `INSERT INTO etims_submission_events (
              id, submission_id, business_id, branch_id, from_status, to_status, kra_result_cd, reason, actor_uid, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            evId,
            subId,
            businessId,
            row.branch_id,
            row.status,
            nextStatus,
            kraCd,
            rejectionReason || kraMsg || `Transition ${row.status} -> ${nextStatus}`,
            ctx.staff_id || ctx.uid,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, businessId, scopedIdempotencyKey, 'etims_submission_events', evId, resultPayload, nowIso),
      ]);

      return jsonResponse({ ok: true, ...resultPayload });
    });

    // 4. GET /api/v2/etims/reconciliation — Submission tracker vs Ledger reconciliation
    router.get('/api/v2/etims/reconciliation', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const periodYm = cleanText(url.searchParams.get('period_ym'), 7) || new Date().toISOString().slice(0, 7);
      const nowIso = new Date().toISOString();

      await syncLegacyQueueIntoSubmissions(env.DB, businessId, nowIso);

      const [subsRes, taxRecRes, salesRes] = await Promise.all([
        env.DB
          .prepare(
            `SELECT id, receipt_id, receipt_no, invc_no, doc_kind, rcpt_ty_cd, status,
                    cu_invc_no, sales_date, taxable_minor, tax_minor, total_minor,
                    journal_id, kra_result_cd, rejection_reason
             FROM etims_submissions
             WHERE business_id = ? AND period_ym = ?
             ORDER BY sales_date DESC LIMIT 250`
          )
          .bind(businessId, periodYm)
          .all<SubmissionReconcileRecord>(),
        env.DB
          .prepare(
            `SELECT source_id, source_id AS receipt_no, tx_date, doc_type, direction,
                    taxable_minor, tax_minor, total_minor, journal_id
             FROM transaction_tax_records
             WHERE business_id = ? AND period_ym = ? AND direction = 'OUTPUT'
             ORDER BY tx_date DESC LIMIT 250`
          )
          .bind(businessId, periodYm)
          .all<LedgerTaxRowForEtimsRecon>(),
        env.DB
          .prepare(
            `SELECT id, receipt_no, sale_date, rcpt_ty_cd, taxable_amount_minor, tax_amount_minor, total_minor
             FROM vendor_sales
             WHERE business_id = ? AND sale_date LIKE ? AND deleted_at IS NULL
             ORDER BY sale_date DESC LIMIT 250`
          )
          .bind(businessId, `${periodYm}%`)
          .all<{
            id: string;
            receipt_no: string | null;
            sale_date: string;
            rcpt_ty_cd: string;
            taxable_amount_minor: number;
            tax_amount_minor: number;
            total_minor: number;
          }>(),
      ]);

      const ledgerById = new Map<string, LedgerTaxRowForEtimsRecon>();
      for (const r of taxRecRes.results || []) {
        ledgerById.set(r.source_id, r);
      }
      for (const s of salesRes.results || []) {
        if (ledgerById.has(s.id)) continue;
        ledgerById.set(s.id, {
          source_id: s.id,
          receipt_no: s.receipt_no || s.id,
          tx_date: String(s.sale_date || '').slice(0, 10),
          doc_type: s.rcpt_ty_cd === 'R' ? 'CREDIT_NOTE' : 'POS_SALE',
          direction: 'OUTPUT',
          taxable_minor: parseIntSafe(s.taxable_amount_minor, 0),
          tax_minor: parseIntSafe(s.tax_amount_minor, 0),
          total_minor: parseIntSafe(s.total_minor, 0),
          journal_id: null,
        });
      }

      const report = reconcileEtimsSubmissionsAgainstLedger({
        periodYm,
        submissions: subsRes.results || [],
        ledgerRows: Array.from(ledgerById.values()),
      });

      return jsonResponse({ ok: true, business_id: businessId, report });
    });

    // 5. GET /api/v2/etims/reverse-invoices & POST /api/v2/etims/reverse-invoices
    router.get('/api/v2/etims/reverse-invoices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const nowIso = new Date().toISOString();
      await ensureTaxRegistrySeed(env.DB, businessId, nowIso);
      const periodYm = cleanText(url.searchParams.get('period_ym'), 7);

      const [invRes, catRes, rateRes] = await Promise.all([
        env.DB
          .prepare(
            `SELECT r.*, s.status AS submission_status, s.cu_invc_no, s.is_compliant_tax_invoice, s.compliance_label
             FROM etims_reverse_invoices r
             LEFT JOIN etims_submissions s ON s.id = r.submission_id AND s.business_id = r.business_id AND s.branch_id = r.branch_id
             WHERE r.business_id = ? ${periodYm ? 'AND r.period_ym = ?' : ''}
             ORDER BY r.tx_date DESC, r.created_at DESC LIMIT 150`
          )
          .bind(...(periodYm ? [businessId, periodYm] : [businessId]))
          .all<Record<string, unknown>>(),
        env.DB
          .prepare(
            `SELECT id, jurisdiction_id, code, name, tax_family, supply_type, kra_tax_ty_cd,
                    is_input_claimable, verification_status, active
             FROM tax_categories
             WHERE business_id = ? AND active = 1
             ORDER BY tax_family ASC LIMIT 60`
          )
          .bind(businessId)
          .all<TaxCategoryRow>(),
        env.DB
          .prepare(
            `SELECT id, jurisdiction_id, tax_category_id, rule_version, rate_bps,
                    effective_from, effective_to, verification_status, active
             FROM tax_rates
             WHERE business_id = ? AND active = 1
             ORDER BY effective_from DESC LIMIT 120`
          )
          .bind(businessId)
          .all<TaxRateRow>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        reverse_invoices: invRes.results || [],
        tax_categories: catRes.results || [],
        tax_rates: rateRes.results || [],
      });
    });

    router.post('/api/v2/etims/reverse-invoices', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotency(env.DB, businessId, 'etims_reverse_invoices', idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const nowIso = new Date().toISOString();
      await ensureTaxRegistrySeed(env.DB, businessId, nowIso);
      const rules = await ensureEtimsRegulatoryRulesSeed(env.DB, businessId, nowIso);

      const supplierName = cleanText(body.supplier_name, 120);
      if (!supplierName) {
        throw new GuardError(400, 'MISSING_SUPPLIER', 'supplier_name is required.');
      }
      const supplierPin = cleanText(body.supplier_pin, 20);
      const supplierIdNo = cleanText(body.supplier_id_no, 30);
      const biRuleReq = rules.find((r) => r.rule_code === 'BUYER_INITIATED_ENABLED');
      if (biRuleReq?.text_value === 'REQUIRE_SUPPLIER_PIN_OR_ID' && !supplierPin && !supplierIdNo) {
        throw new GuardError(
          400,
          'MISSING_SUPPLIER_IDENTIFIER',
          'Supplier KRA PIN or National ID is required for Buyer-Initiated / Reverse Invoicing.'
        );
      }

      const invoiceType: ReverseInvoiceType =
        body.invoice_type === 'REVERSE_INVOICE' ? 'REVERSE_INVOICE' : 'BUYER_INITIATED';
      const smallStatus: SmallSupplierStatus =
        body.small_supplier_status === 'NON_VAT_PRESUMPTIVE' ||
        body.small_supplier_status === 'TOT_REGISTERED' ||
        body.small_supplier_status === 'NEEDS_VERIFICATION'
          ? body.small_supplier_status
          : 'UNREGISTERED_SMALL';
      const settlementMode: ReverseSettlementMode =
        body.settlement_mode === 'CASH' ||
        body.settlement_mode === 'MPESA' ||
        body.settlement_mode === 'BANK'
          ? body.settlement_mode
          : 'AP_CREDIT';
      const txDate = (cleanText(body.tx_date, 10) || nowIso.slice(0, 10)).slice(0, 10);
      const periodYm = periodYmFromDate(txDate);

      const rawLines = Array.isArray(body.lines) ? body.lines : [];
      if (rawLines.length === 0) {
        throw new GuardError(400, 'EMPTY_LINES', 'At least one purchase line item is required.');
      }
      const lines: ReverseInvoiceLineInput[] = rawLines.slice(0, 50).map((l) => {
        const rec = (l && typeof l === 'object' ? l : {}) as Record<string, unknown>;
        return {
          sku_id: cleanText(rec.sku_id, 64) || undefined,
          item_cd: cleanText(rec.item_cd, 20) || undefined,
          item_nm: cleanText(rec.item_nm, 140) || 'Small Supplier Purchase',
          qty: Math.max(0.001, Number(rec.qty || 1)),
          unit_price_minor: Math.max(0, parseIntSafe(rec.unit_price_minor, 0)),
          pkg_unit_cd: cleanText(rec.pkg_unit_cd, 5) || undefined,
          qty_unit_cd: cleanText(rec.qty_unit_cd, 5) || undefined,
          item_cls_cd: cleanText(rec.item_cls_cd, 10) || undefined,
        };
      });

      const requestedSkuIds = Array.from(new Set(lines.map((line) => line.sku_id).filter((id): id is string => Boolean(id))));
      if (requestedSkuIds.length > 0) {
        const placeholders = requestedSkuIds.map(() => '?').join(', ');
        const skuRows = await env.DB.prepare(
          `SELECT id FROM vendor_skus
           WHERE business_id = ? AND branch_id = ? AND deleted_at IS NULL
             AND id IN (${placeholders})`
        )
          .bind(businessId, branchId, ...requestedSkuIds)
          .all<{ id: string }>();
        const ownedSkuIds = new Set((skuRows.results || []).map((row) => row.id));
        if (requestedSkuIds.some((id) => !ownedSkuIds.has(id))) {
          throw new GuardError(404, 'SKU_NOT_FOUND', 'One or more purchase line SKUs do not belong to this business and branch.');
        }
      }

      // Resolve effective-dated DB tax rate & optional WHT rate (never hardcoded)
      const taxCategoryId =
        cleanText(body.tax_category_id, 80) || `tcat_vat_std_${businessId}`;
      const whtCategoryId = cleanText(body.wht_category_id, 80);

      const [catRow, vatRateRow, whtRateRow, cfg] = await Promise.all([
        env.DB
          .prepare(
            `SELECT id, jurisdiction_id, kra_tax_ty_cd, is_input_claimable, supply_type
             FROM tax_categories
             WHERE id = ? AND business_id = ?
             LIMIT 1`
          )
          .bind(taxCategoryId, businessId)
          .first<{
            id: string;
            jurisdiction_id: string;
            kra_tax_ty_cd: KraTaxTypeCode;
            is_input_claimable: number;
            supply_type: 'STANDARD' | 'ZERO_RATED' | 'EXEMPT' | 'NON_VAT';
          }>(),
        env.DB
          .prepare(
            `SELECT id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps,
                    specific_minor_per_unit, calculation_method, compound_on_excise,
                    effective_from, effective_to, verification_status, active, note
             FROM tax_rates
             WHERE business_id = ? AND tax_category_id = ? AND active = 1
               AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
             ORDER BY effective_from DESC, updated_at DESC
             LIMIT 1`
          )
          .bind(businessId, taxCategoryId, txDate, txDate)
          .first<TaxRateRow>(),
        whtCategoryId
          ? env.DB
              .prepare(
                `SELECT id, business_id, jurisdiction_id, tax_category_id, rule_version, rate_bps,
                        specific_minor_per_unit, calculation_method, compound_on_excise,
                        effective_from, effective_to, verification_status, active, note
                 FROM tax_rates
                 WHERE business_id = ? AND tax_category_id = ? AND active = 1
                   AND effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)
                 ORDER BY effective_from DESC, updated_at DESC
                 LIMIT 1`
              )
              .bind(businessId, whtCategoryId, txDate, txDate)
              .first<TaxRateRow>()
          : Promise.resolve(null),
        loadEtimsConfigForBusiness(env.DB, env, businessId),
      ]);

      if (!catRow) {
        throw new GuardError(400, 'UNKNOWN_TAX_CATEGORY', 'Tax category not found in tax registry.');
      }

      const calc = calculateReverseInvoiceMinor({
        invoiceType,
        txDate,
        vatRateRow: vatRateRow || null,
        whtRateRow: whtRateRow || null,
        taxInclusive: body.tax_inclusive === true,
        isVatClaimable: Boolean(catRow.is_input_claimable),
        lines,
      });

      const invId = nextId('rev_inv');
      const subId = nextId('esub');
      const evId = nextId('esev');
      const taxRecId = nextId('trec');
      const invoiceNo =
        cleanText(body.invoice_no, 40) ||
        `${invoiceType === 'REVERSE_INVOICE' ? 'RI' : 'BI'}-${txDate.replace(/-/g, '')}-${invId.slice(-4).toUpperCase()}`;

      const invcSeqRow = await env.DB
        .prepare('SELECT COALESCE(MAX(invc_no), 0) AS max_no FROM etims_submissions WHERE business_id = ?')
        .bind(businessId)
        .first<{ max_no: number }>()
        .catch(() => ({ max_no: 0 }));
      const nextInvcNo = parseIntSafe(invcSeqRow?.max_no, 0) + 1;

      const kraPayload = buildBuyerInitiatedTrnsPurchasePayload({
        tin: cfg.tin || 'UNVERIFIED_TIN',
        bhfId: cfg.bhfId,
        invcNo: nextInvcNo,
        supplierName,
        supplierPin,
        supplierIdNo,
        invoiceType,
        taxTyCd: catRow.kra_tax_ty_cd,
        calc,
        cashierName: ctx.username,
      });

      const journalInput = buildReverseInvoiceJournalInput({
        businessId,
        legalEntityId: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
        branchId,
        invoiceId: invId,
        invoiceNo,
        supplierName,
        settlementMode,
        calculation: calc,
        isStockPurchase: body.is_stock_purchase !== false,
        isVatClaimable: Boolean(catRow.is_input_claimable),
        actorUid: ctx.staff_id || ctx.uid,
      });

      const badge = getEtimsComplianceBadge({
        mode: cfg.mode === 'disabled' ? 'oscu' : cfg.mode,
        status: 'queued',
        cuInvcNo: null,
        rcptTyCd: 'P',
        queuedOffline: true,
      });

      const resultPayload = {
        reverse_invoice_id: invId,
        invoice_no: invoiceNo,
        submission_id: subId,
        submission_status: 'queued',
        compliance_label: badge.documentTitle,
        taxable_minor: calc.taxable_minor,
        tax_minor: calc.tax_minor,
        wht_minor: calc.wht_minor,
        total_minor: calc.total_minor,
        net_payable_minor: calc.net_payable_minor,
        verification_status: calc.verification_status,
      };

      const journalIdPlaceholder = `jrn_${invId}`;

      const extraStatements: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO etims_submissions (
              id, business_id, branch_id, receipt_id, receipt_no, invc_no, org_invc_no,
              doc_kind, rcpt_ty_cd, mode, status, attempts, max_attempts, next_retry_at,
              kra_result_cd, kra_result_msg, rejection_reason, cu_invc_no, sdc_id, rcpt_sign, qr_url,
              is_compliant_tax_invoice, compliance_label, sales_date, period_ym,
              taxable_minor, tax_minor, total_minor, tax_rule_version,
              counterparty_name, counterparty_pin, counterparty_id_no, journal_id,
              payload_json, resolution_status, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'P', ?, 'queued', 0, 5, NULL,
              NULL, 'Queued for KRA eTIMS buyer-initiated submission', NULL, NULL, NULL, NULL, NULL,
              0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?, ?, ?)`
          )
          .bind(
            subId,
            businessId,
            branchId,
            invId,
            invoiceNo,
            nextInvcNo,
            invoiceType,
            cfg.mode === 'vscu' ? 'vscu' : 'oscu',
            badge.documentTitle,
            txDate,
            periodYm,
            calc.taxable_minor,
            calc.tax_minor,
            calc.total_minor,
            calc.rule_version,
            supplierName,
            supplierPin,
            supplierIdNo,
            journalIdPlaceholder,
            JSON.stringify(kraPayload),
            `sub_${idempotencyKey}`,
            ctx.staff_id || ctx.uid,
            nowIso,
            nowIso
          ),
        env.DB
          .prepare(
            `INSERT INTO etims_submission_events (
              id, submission_id, business_id, branch_id, from_status, to_status, kra_result_cd, reason, actor_uid, created_at
            ) VALUES (?, ?, ?, ?, NULL, 'queued', NULL, ?, ?, ?)`
          )
          .bind(
            evId,
            subId,
            businessId,
            branchId,
            `${invoiceType} queued for eTIMS transmission`,
            ctx.staff_id || ctx.uid,
            nowIso
          ),
        env.DB
          .prepare(
            `INSERT INTO etims_reverse_invoices (
              id, business_id, branch_id, invoice_no, invoice_type, tx_date, period_ym,
              supplier_name, supplier_pin, supplier_id_no, supplier_phone, small_supplier_status,
              jurisdiction_id, tax_category_id, tax_rate_id, rule_version, rate_bps, wht_rate_bps,
              tax_inclusive, taxable_minor, tax_minor, wht_minor, total_minor, net_payable_minor,
              settlement_mode, tax_verification_status, lines_json, submission_id, journal_id, note,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            invId,
            businessId,
            branchId,
            invoiceNo,
            invoiceType,
            txDate,
            periodYm,
            supplierName,
            supplierPin,
            supplierIdNo,
            cleanText(body.supplier_phone, 24),
            smallStatus,
            catRow.jurisdiction_id,
            catRow.id,
            calc.tax_rate_id,
            calc.rule_version,
            calc.rate_bps,
            calc.wht_rate_bps,
            calc.tax_inclusive ? 1 : 0,
            calc.taxable_minor,
            calc.tax_minor,
            calc.wht_minor,
            calc.total_minor,
            calc.net_payable_minor,
            settlementMode,
            calc.verification_status,
            JSON.stringify(calc.lines),
            subId,
            journalIdPlaceholder,
            cleanText(body.note, 200),
            idempotencyKey,
            ctx.staff_id || ctx.uid,
            nowIso,
            nowIso
          ),
        env.DB
          .prepare(
            `INSERT INTO transaction_tax_records (
              id, business_id, branch_id, tx_date, period_ym, direction, doc_type,
              source_type, source_id, line_id, sku_id, counterparty_id, counterparty_pin, etims_invc_no,
              jurisdiction_id, tax_category_id, tax_rate_id, classification_id, exemption_id,
              rule_version, supply_type, tax_inclusive, rate_bps, excise_rate_bps,
              taxable_minor, tax_minor, claimable_input_vat_minor, non_claimable_input_vat_minor,
              excise_minor, wht_minor, whvat_minor, total_minor, verification_status,
              snapshot_json, journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, 'INPUT', 'BILL', ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, NULL, NULL,
              ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            taxRecId,
            businessId,
            branchId,
            txDate,
            periodYm,
            invoiceType,
            invId,
            supplierIdNo || supplierName,
            supplierPin,
            String(nextInvcNo),
            catRow.jurisdiction_id,
            catRow.id,
            calc.tax_rate_id,
            calc.rule_version,
            catRow.supply_type,
            calc.tax_inclusive ? 1 : 0,
            calc.rate_bps,
            calc.taxable_minor,
            calc.tax_minor,
            catRow.is_input_claimable ? calc.tax_minor : 0,
            catRow.is_input_claimable ? 0 : calc.tax_minor,
            calc.wht_minor,
            calc.total_minor,
            calc.verification_status,
            JSON.stringify(calc),
            journalIdPlaceholder,
            `trec_${idempotencyKey}`,
            ctx.staff_id || ctx.uid,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'etims_reverse_invoices', invId, resultPayload, nowIso),
      ];

      const posted = await postJournal(
        env.DB,
        { ...journalInput, id: journalIdPlaceholder },
        `jrn_${idempotencyKey}`,
        { extraStatements }
      );

      return jsonResponse({ ok: true, journal_id: posted.entry.id, ...resultPayload }, 201);
    });

    // 6. GET /api/v2/etims/stock-master & POST /api/v2/etims/stock-master/sync
    router.get('/api/v2/etims/stock-master', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = assertBranchBelongsToBusiness(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);

      const [skusRes, masterRes] = await Promise.all([
        env.DB
          .prepare(
            `SELECT s.id, s.sku_code, s.name, s.category, s.unit, s.sell_price_minor, s.cost_price_minor,
                    s.tax_ty_cd, s.item_cls_cd, s.kra_item_cd, s.pkg_unit_cd, s.qty_unit_cd,
                    COALESCE(l.qty, 0) AS qty
             FROM vendor_skus s
             LEFT JOIN vendor_stock_levels l
               ON l.business_id = s.business_id AND l.sku_id = s.id AND l.branch_id = ? AND l.warehouse_id = 'default'
             WHERE s.business_id = ? AND s.branch_id = ? AND s.deleted_at IS NULL
             ORDER BY s.name ASC
             LIMIT 200`
          )
          .bind(branchId, businessId, branchId)
          .all<{
            id: string;
            sku_code: string;
            name: string;
            category: string;
            unit: string;
            sell_price_minor: number;
            cost_price_minor: number;
            tax_ty_cd: string | null;
            item_cls_cd: string | null;
            kra_item_cd: string | null;
            pkg_unit_cd: string | null;
            qty_unit_cd: string | null;
            qty: number;
          }>(),
        env.DB
          .prepare(
            `SELECT * FROM etims_stock_master
             WHERE business_id = ? AND branch_id = ?
             ORDER BY updated_at DESC LIMIT 200`
          )
          .bind(businessId, branchId)
          .all<Record<string, unknown>>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        skus: skusRes.results || [],
        stock_master: masterRes.results || [],
      });
    });

    router.post('/api/v2/etims/stock-master/sync', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotency(env.DB, businessId, 'etims_stock_master', idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const nowIso = new Date().toISOString();
      const cfg = await loadEtimsConfigForBusiness(env.DB, env, businessId);
      const skuIds = Array.isArray(body.sku_ids)
        ? body.sku_ids.map((x) => cleanText(x, 64)).filter((x): x is string => Boolean(x)).slice(0, 50)
        : [];

      const skusRes = await env.DB
        .prepare(
          `SELECT s.id, s.branch_id, s.sku_code, s.name, s.category, s.unit, s.sell_price_minor,
                  s.tax_ty_cd, s.item_cls_cd, s.kra_item_cd, s.pkg_unit_cd, s.qty_unit_cd,
                  COALESCE(l.qty, 0) AS qty
           FROM vendor_skus s
           LEFT JOIN vendor_stock_levels l
             ON l.business_id = s.business_id AND l.sku_id = s.id AND l.branch_id = ? AND l.warehouse_id = 'default'
           WHERE s.business_id = ? AND s.branch_id = ? AND s.deleted_at IS NULL
           ORDER BY s.updated_at DESC
           LIMIT 100`
        )
        .bind(branchId, businessId, branchId)
        .all<{
          id: string;
          branch_id: string;
          sku_code: string;
          name: string;
          category: string;
          unit: string;
          sell_price_minor: number;
          tax_ty_cd: string | null;
          item_cls_cd: string | null;
          kra_item_cd: string | null;
          pkg_unit_cd: string | null;
          qty_unit_cd: string | null;
          qty: number;
        }>();

      const allSkus = skusRes.results || [];
      const availableSkuIds = new Set(allSkus.map((sku) => sku.id));
      const missingSkuId = skuIds.find((skuId) => !availableSkuIds.has(skuId));
      if (missingSkuId) {
        throw new GuardError(404, 'SKU_NOT_FOUND', 'One or more selected SKUs do not belong to this business and branch.');
      }
      const targetSkus =
        skuIds.length > 0 ? allSkus.filter((s) => skuIds.includes(s.id)) : allSkus.slice(0, 40);

      const stmts: D1Statement[] = [];
      const payloads: Array<{ sku_id: string; item_cd: string; saveItem: Record<string, unknown>; saveStockMaster: Record<string, unknown> }> = [];
      const markStatus = body.mark_status === 'accepted' ? 'accepted' : 'queued';

      for (const s of targetSkus) {
        const qtyMilli = Math.max(0, Math.round(Number(s.qty || 0) * 1000));
        const dftPrcMinor = Math.max(0, parseIntSafe(s.sell_price_minor, 0));
        const skuObj: Pick<VendorSku, 'sku_code' | 'name' | 'category' | 'unit' | 'tax_ty_cd' | 'item_cls_cd' | 'kra_item_cd' | 'pkg_unit_cd' | 'qty_unit_cd'> = {
          sku_code: s.sku_code,
          name: s.name,
          category: s.category,
          unit: s.unit,
          tax_ty_cd: (s.tax_ty_cd as KraTaxTypeCode) || 'B',
          item_cls_cd: s.item_cls_cd || undefined,
          kra_item_cd: s.kra_item_cd || undefined,
          pkg_unit_cd: s.pkg_unit_cd || undefined,
          qty_unit_cd: s.qty_unit_cd || undefined,
        };
        const built = buildKraStockMasterPayload({
          tin: cfg.tin || 'UNVERIFIED_TIN',
          bhfId: cfg.bhfId,
          sku: skuObj,
          currentQtyMilli: qtyMilli,
          dftPrcMinor,
          registrantName: ctx.username,
        });
        payloads.push({
          sku_id: s.id,
          item_cd: built.itemCd,
          saveItem: built.saveItemPayload,
          saveStockMaster: built.saveStockMasterPayload,
        });

        stmts.push(
          env.DB
            .prepare(
              `INSERT INTO etims_stock_master (
                id, business_id, branch_id, sku_id, item_cd, item_cls_cd, item_ty_cd, item_nm,
                pkg_unit_cd, qty_unit_cd, tax_ty_cd, dft_prc_minor, opening_qty_milli, current_qty_milli,
                kra_sync_status, kra_result_cd, kra_result_msg, last_synced_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, '2', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
              ON CONFLICT (business_id, branch_id, sku_id) DO UPDATE SET
                item_cd = excluded.item_cd,
                item_cls_cd = excluded.item_cls_cd,
                item_nm = excluded.item_nm,
                pkg_unit_cd = excluded.pkg_unit_cd,
                qty_unit_cd = excluded.qty_unit_cd,
                tax_ty_cd = excluded.tax_ty_cd,
                dft_prc_minor = excluded.dft_prc_minor,
                current_qty_milli = excluded.current_qty_milli,
                kra_sync_status = excluded.kra_sync_status,
                kra_result_msg = excluded.kra_result_msg,
                last_synced_at = excluded.last_synced_at,
                updated_at = excluded.updated_at`
            )
            .bind(
              `esm_${businessId}_${branchId}_${s.id}`,
              businessId,
              branchId,
              s.id,
              built.itemCd,
              String(built.saveItemPayload.itemClsCd || '50192100'),
              s.name.slice(0, 200),
              s.pkg_unit_cd || mapUnitToKraPkgUnitCd(s.unit),
              s.qty_unit_cd || mapUnitToKraQtyUnitCd(s.unit),
              s.tax_ty_cd || 'B',
              dftPrcMinor,
              qtyMilli,
              qtyMilli,
              markStatus,
              markStatus === 'accepted' ? 'Synced to KRA Stock Master' : 'Queued for KRA saveItem/saveStockMaster',
              markStatus === 'accepted' ? nowIso : null,
              nowIso
            )
        );
      }

      const resultPayload = { synced_count: targetSkus.length, status: markStatus };
      stmts.push(
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'etims_stock_master', `${branchId}:${targetSkus.length}`, resultPayload, nowIso)
      );
      await execBatches(env.DB, stmts);

      return jsonResponse({ ok: true, ...resultPayload, payloads });
    });

    // 7. GET /api/v2/etims/stock-movements & POST /api/v2/etims/stock-movements
    router.get('/api/v2/etims/stock-movements', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchId = assertBranchBelongsToBusiness(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchId);
      const periodYm = cleanText(url.searchParams.get('period_ym'), 7);

      const movRes = await env.DB
        .prepare(
          `SELECT m.*, s.name AS sku_name, s.unit AS sku_unit
           FROM etims_stock_movements m
           LEFT JOIN vendor_skus s ON s.business_id = m.business_id AND s.id = m.sku_id AND s.branch_id = m.branch_id
           WHERE m.business_id = ? AND m.branch_id = ? ${periodYm ? 'AND m.period_ym = ?' : ''}
           ORDER BY m.created_at DESC
           LIMIT 200`
        )
        .bind(...(periodYm ? [businessId, branchId, periodYm] : [businessId, branchId]))
        .all<Record<string, unknown>>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId,
        movements: movRes.results || [],
      });
    });

    router.post('/api/v2/etims/stock-movements', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(ctx, body.branch_id);
      requirePermission(ctx, 'inventory.adjust', branchId);
      const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

      const replay = await checkIdempotency(env.DB, businessId, 'etims_stock_movements', idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const skuId = cleanText(body.sku_id, 64);
      if (!skuId) throw new GuardError(400, 'MISSING_SKU', 'sku_id is required.');
      const sarTyCd = String(body.sar_ty_cd || '').trim() as KraStockMovementCode;
      let spec;
      try {
        spec = getKraStockMovementSpec(sarTyCd);
      } catch (err) {
        throw new GuardError(400, 'INVALID_SAR_TY_CD', err instanceof Error ? err.message : 'Invalid sarTyCd');
      }

      const qtyUnits = Math.abs(Number(body.qty || 0));
      if (!Number.isFinite(qtyUnits) || qtyUnits <= 0) {
        throw new GuardError(400, 'INVALID_QTY', 'Positive movement quantity is required.');
      }
      const signedQtyMilli = (spec.direction === 'IN' ? 1 : -1) * Math.round(qtyUnits * 1000);
      const nowIso = new Date().toISOString();
      const ocrnDt = (cleanText(body.ocrn_dt, 10) || nowIso.slice(0, 10)).slice(0, 10);
      const periodYm = periodYmFromDate(ocrnDt);

      const [skuRow, maxSarRow, cfg] = await Promise.all([
        env.DB
          .prepare(
            `SELECT id, branch_id, sku_code, name, category, unit, cost_price_minor, sell_price_minor,
                    tax_ty_cd, item_cls_cd, kra_item_cd, pkg_unit_cd, qty_unit_cd
             FROM vendor_skus
             WHERE business_id = ? AND id = ? AND deleted_at IS NULL
             LIMIT 1`
          )
          .bind(businessId, skuId)
          .first<{
            id: string;
            branch_id: string;
            sku_code: string;
            name: string;
            category: string;
            unit: string;
            cost_price_minor: number;
            sell_price_minor: number;
            tax_ty_cd: string | null;
            item_cls_cd: string | null;
            kra_item_cd: string | null;
            pkg_unit_cd: string | null;
            qty_unit_cd: string | null;
          }>(),
        env.DB
          .prepare('SELECT COALESCE(MAX(sar_no), 0) AS max_sar FROM etims_stock_movements WHERE business_id = ?')
          .bind(businessId)
          .first<{ max_sar: number }>()
          .catch(() => ({ max_sar: 0 })),
        loadEtimsConfigForBusiness(env.DB, env, businessId),
      ]);

      if (!skuRow) throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found for business.');
      if (skuRow.branch_id !== branchId) {
        throw new GuardError(404, 'SKU_NOT_FOUND', 'SKU not found for this business and branch.');
      }
      requirePermission(ctx, 'inventory.adjust', skuRow.branch_id);

      const unitCostMinor =
        body.unit_cost_minor !== undefined
          ? Math.max(0, parseIntSafe(body.unit_cost_minor, 0))
          : Math.max(0, parseIntSafe(skuRow.cost_price_minor, 0));
      const costValueMinor = computeMovementCostMinor(signedQtyMilli, unitCostMinor);
      const sarNo = parseIntSafe(maxSarRow?.max_sar, 0) + 1;
      const itemCd = buildKraItemCode({
        sku_code: skuRow.sku_code,
        category: skuRow.category,
        unit: skuRow.unit,
        kra_item_cd: skuRow.kra_item_cd || undefined,
      });

      const ioPayload = buildKraStockIoPayload({
        tin: cfg.tin || 'UNVERIFIED_TIN',
        bhfId: cfg.bhfId,
        sarNo,
        regTyCd: body.reg_ty_cd === 'A' ? 'A' : 'M',
        sarTyCd,
        ocrnDt,
        itemCd,
        itemClsCd: skuRow.item_cls_cd || undefined,
        itemNm: skuRow.name,
        pkgUnitCd: skuRow.pkg_unit_cd || mapUnitToKraPkgUnitCd(skuRow.unit),
        qtyUnitCd: skuRow.qty_unit_cd || mapUnitToKraQtyUnitCd(skuRow.unit),
        taxTyCd: (skuRow.tax_ty_cd as KraTaxTypeCode) || 'B',
        qtyMilli: signedQtyMilli,
        unitCostMinor,
        taxblMinor: costValueMinor,
        taxMinor: 0,
        totMinor: costValueMinor,
        remark: cleanText(body.note, 200),
        actorName: ctx.username,
      });

      const movId = nextId('stkmv');
      const journalInput =
        body.post_journal !== false
          ? buildEtimsStockMovementJournalInput({
              businessId,
              legalEntityId: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
              branchId,
              movementId: movId,
              ocrnDt,
              sarTyCd,
              itemNm: skuRow.name,
              costValueMinor,
              actorUid: ctx.staff_id || ctx.uid,
            })
          : null;

      const journalId = journalInput ? `jrn_${movId}` : null;
      const resultPayload = {
        movement_id: movId,
        sar_no: sarNo,
        sar_ty_cd: sarTyCd,
        qty_milli: signedQtyMilli,
        cost_value_minor: costValueMinor,
        kra_sync_status: 'queued',
        journal_id: journalId,
      };

      const stmts: D1Statement[] = [
        env.DB
          .prepare(
            `INSERT INTO etims_stock_movements (
              id, business_id, branch_id, sar_no, org_sar_no, sku_id, item_cd, reg_ty_cd, sar_ty_cd,
              ocrn_dt, period_ym, qty_milli, unit_cost_minor, taxbl_minor, tax_minor, tot_minor,
              reference_id, note, kra_sync_status, kra_result_cd, kra_result_msg, payload_json,
              journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'queued', NULL, 'Queued for KRA saveStockIO', ?, ?, ?, ?, ?)`
          )
          .bind(
            movId,
            businessId,
            branchId,
            sarNo,
            skuId,
            itemCd,
            body.reg_ty_cd === 'A' ? 'A' : 'M',
            sarTyCd,
            ocrnDt,
            periodYm,
            signedQtyMilli,
            unitCostMinor,
            costValueMinor,
            costValueMinor,
            cleanText(body.reference_id, 80),
            cleanText(body.note, 200),
            JSON.stringify(ioPayload),
            journalId,
            idempotencyKey,
            ctx.staff_id || ctx.uid,
            nowIso
          ),
        env.DB
          .prepare(
            `UPDATE etims_stock_master
             SET current_qty_milli = MAX(0, current_qty_milli + ?),
                 updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND sku_id = ?`
          )
          .bind(signedQtyMilli, nowIso, businessId, branchId, skuId),
        buildIdempotencyStmt(env.DB, businessId, idempotencyKey, 'etims_stock_movements', movId, resultPayload, nowIso),
      ];

      if (journalInput && journalId) {
        await postJournal(
          env.DB,
          { ...journalInput, id: journalId },
          `jrn_${idempotencyKey}`,
          { extraStatements: stmts }
        );
      } else {
        await execBatches(env.DB, stmts);
      }

      return jsonResponse({ ok: true, ...resultPayload }, 201);
    });

    // 8. Admin Cross-Tenant Rejections Dashboard
    router.get('/api/v2/etims/admin/rejections', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      assertPlatformAdmin(ctx);

      const resolutionFilter = cleanText(url.searchParams.get('resolution_status'), 20);
      const statusFilter = cleanText(url.searchParams.get('status'), 20);
      const limit = Math.max(1, Math.min(200, parseIntSafe(url.searchParams.get('limit'), 120)));

      let sql = `SELECT s.id, s.business_id, s.branch_id, s.receipt_id, s.receipt_no, s.invc_no,
                        s.doc_kind, s.rcpt_ty_cd, s.mode, s.status, s.attempts, s.max_attempts,
                        s.next_retry_at, s.kra_result_cd, s.kra_result_msg, s.rejection_reason,
                        s.sales_date, s.period_ym, s.taxable_minor, s.tax_minor, s.total_minor,
                        s.counterparty_name, s.counterparty_pin,
                        s.resolution_status, s.resolved_by, s.resolved_at, s.resolution_note,
                        s.updated_at, u.username, u.vendor_profile
                 FROM etims_submissions s
                 LEFT JOIN users u ON u.uid = s.business_id
                 WHERE s.status IN ('rejected', 'retrying')`;
      const binds: Array<string | number> = [];
      if (statusFilter === 'rejected' || statusFilter === 'retrying') {
        sql += ' AND s.status = ?';
        binds.push(statusFilter);
      }
      if (resolutionFilter === 'OPEN' || resolutionFilter === 'RESOLVED' || resolutionFilter === 'IGNORED') {
        sql += ' AND s.resolution_status = ?';
        binds.push(resolutionFilter);
      }
      sql += ' ORDER BY s.updated_at DESC LIMIT ?';
      binds.push(limit);

      const [rowsRes, summaryRes] = await Promise.all([
        env.DB.prepare(sql).bind(...binds).all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT status, resolution_status, COUNT(*) AS cnt, COALESCE(SUM(total_minor), 0) AS total_minor
           FROM etims_submissions
           WHERE status IN ('rejected', 'retrying')
           GROUP BY status, resolution_status
           LIMIT 20`
        ).all<{ status: string; resolution_status: string; cnt: number; total_minor: number }>(),
      ]);

      const rows = (rowsRes.results || []).map((r) => {
        let shopName = String(r.username || r.business_id || '');
        if (typeof r.vendor_profile === 'string' && r.vendor_profile) {
          try {
            const vp = JSON.parse(r.vendor_profile) as { shopName?: string };
            if (vp.shopName) shopName = vp.shopName;
          } catch {
            // ignore
          }
        }
        const { vendor_profile: _vp, ...rest } = r;
        return { ...rest, shop_name: shopName };
      });

      return jsonResponse({
        ok: true,
        rejections: rows,
        summary: summaryRes.results || [],
      });
    });

    router.post('/api/v2/etims/admin/rejections/:id/resolve', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      assertPlatformAdmin(ctx);
      const subId = cleanText(params.id, 96);
      if (!subId) throw new GuardError(400, 'MISSING_ID', 'Submission ID required.');

      const body = await readJsonBody(request);
      const existing = await env.DB
        .prepare('SELECT id, business_id, branch_id, status FROM etims_submissions WHERE id = ? LIMIT 1')
        .bind(subId)
        .first<{ id: string; business_id: string; branch_id: string; status: EtimsSubmissionStatus }>();
      if (!existing) throw new GuardError(404, 'NOT_FOUND', 'Rejection record not found.');

      const idempotencyKey = requireIdempotencyKey(request, body);
      const replay = await checkIdempotency(env.DB, existing.business_id, 'etims_admin_resolve', idempotencyKey);
      if (replay) return jsonResponse({ ok: true, deduplicated: true, ...replay });

      const action = body.action === 'requeue' || body.action === 'ignore' ? body.action : 'resolve';
      const note = cleanText(body.resolution_note, 240) || `Admin action: ${action}`;
      const nowIso = new Date().toISOString();

      let nextStatus: EtimsSubmissionStatus = existing.status;
      let nextResolution: EtimsResolutionStatus = 'RESOLVED';
      if (action === 'requeue') {
        nextStatus = 'queued';
        nextResolution = 'OPEN';
      } else if (action === 'ignore') {
        nextResolution = 'IGNORED';
      }

      const evId = nextId('esev');
      const resultPayload = {
        submission_id: subId,
        business_id: existing.business_id,
        status: nextStatus,
        resolution_status: nextResolution,
        resolution_note: note,
      };

      await execBatches(env.DB, [
        env.DB
          .prepare(
            `UPDATE etims_submissions
             SET status = ?, resolution_status = ?, resolved_by = ?, resolved_at = ?, resolution_note = ?,
                 next_retry_at = CASE WHEN ? = 'queued' THEN NULL ELSE next_retry_at END,
                 updated_at = ?
             WHERE id = ? AND business_id = ?`
          )
          .bind(
            nextStatus,
            nextResolution,
            ctx.username || ctx.uid,
            nowIso,
            note,
            nextStatus,
            nowIso,
            subId,
            existing.business_id
          ),
        env.DB
          .prepare(
            `INSERT INTO etims_submission_events (
              id, submission_id, business_id, branch_id, from_status, to_status, kra_result_cd, reason, actor_uid, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
          )
          .bind(
            evId,
            subId,
            existing.business_id,
            existing.branch_id,
            existing.status,
            nextStatus,
            note,
            ctx.uid,
            nowIso
          ),
        buildIdempotencyStmt(env.DB, existing.business_id, idempotencyKey, 'etims_admin_resolve', subId, resultPayload, nowIso),
      ]);

      return jsonResponse({ ok: true, ...resultPayload });
    });
  },
};
