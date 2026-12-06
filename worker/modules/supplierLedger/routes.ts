import type { CoaAccountPostable } from '../../../src/shared/accounting/posting.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  buildApBillJournalInput,
  buildApCreditNoteJournalInput,
  buildApPaymentJournalInput,
  buildSupplierStatement,
  calculateApDocumentTotalsMinor,
  calculateSingleApTaxBreakdownMinor,
  computeApAgeingReport,
  computeApBillBalanceAndStatus,
  computeCreditTermDates,
  findDuplicateBill,
  normalizeBillReference,
  resolveCashAccountForApPaymentMethod,
  resolveDiscountReceivedAccountCode,
  resolvePayableAccountCode,
  SupplierLedgerDomainError,
  validateApPaymentAllocations,
} from '../../../src/shared/supplierLedger/apEngine.ts';
import type {
  ApB2cDestinationType,
  ApBillLineInput,
  ApBillRecord,
  ApCreditNoteRecord,
  ApMpesaB2cIntentRecord,
  ApPaymentAllocationInput,
  ApPaymentAllocationRecord,
  ApPaymentRecord,
  ApSupplierRecord,
  ApSupplierStatus,
} from '../../../src/shared/supplierLedger/types.ts';
import type { ApprovalRecord } from '../../../src/shared/governance/approvals.ts';
import type { ErpCurrencyCode } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  type BusinessContext,
} from '../_shared/guards.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import { appendAuditEventD1, enforceRules } from '../governance/enforce.ts';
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

function cleanText(val: unknown, maxLen = 140): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function cleanIntMinor(val: unknown): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.trunc(n);
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  const clean = typeof requested === 'string' ? requested.trim() : '';
  if (ctx.role !== 'admin') {
    if (clean && clean !== ctx.business_id) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        'Tenancy violation: cannot access supplier ledger for another business.'
      );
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

function extractIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey =
    typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().slice(0, 128) : '';
  return bodyKey;
}

function requireIdempotencyKey(request: Request, body: Record<string, unknown>): string {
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
    .first<{ result_json: string }>();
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
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(businessId, idempotencyKey, tableName, rowKey, JSON.stringify(result), nowIso, expiresAt);
}

async function runBatches(db: Env['DB'], statements: D1Statement[]): Promise<void> {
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

function rethrowDomainOrGuard(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof SupplierLedgerDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

async function loadTaxRateRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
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

async function ensureApPaymentRuleSeeded(db: Env['DB'], businessId: string): Promise<void> {
  const existing = await db
    .prepare(
      `SELECT id FROM business_rules
       WHERE business_id = ? AND flow = 'ap_bill_payment'
       LIMIT 1`
    )
    .bind(businessId)
    .first<{ id: string }>()
    .catch(() => null);

  if (!existing) {
    const nowIso = new Date().toISOString();
    await db
      .prepare(
        `INSERT OR IGNORE INTO business_rules (
          id, business_id, branch_id, flow, name, metric, op, threshold, action,
          required_approvals, effective_from, effective_to, verification_status, active,
          note, created_by, created_at, updated_at
        ) VALUES (?, ?, '*', 'ap_bill_payment', ?, 'payment_amount_minor', 'gt', 0, 'require_approval', 1, '2026-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?, ?)`
      )
      .bind(
        `rule_appay_${businessId}`,
        businessId,
        'Supplier bill payment requires rules-engine approval',
        'Editable policy: all AP supplier bill payments (single & batch) require approval before settlement.',
        businessId,
        nowIso,
        nowIso
      )
      .run();
  }
}

function assertActivePostableAccount(
  coa: readonly CoaAccountPostable[],
  accountCode: string,
  label: string
): string {
  const clean = String(accountCode || '').trim();
  const match = coa.find(
    (a) =>
      a.account_code === clean &&
      (a.active === true || Number(a.active) !== 0) &&
      (a.is_postable === undefined || a.is_postable === true || Number(a.is_postable) !== 0)
  );
  if (!match) {
    throw new GuardError(400, 'INVALID_ACCOUNT', `${label} account '${clean}' is not an active postable COA account.`);
  }
  return match.account_code;
}

export async function resolveApSourceDocument(
  db: Env['DB'],
  businessId: string,
  sourceType: string,
  sourceId: string
): Promise<{
  source_type: string;
  source_id: string;
  document_kind: string;
  document: Record<string, unknown> | null;
  lines?: Record<string, unknown>[];
} | null> {
  if (sourceType === 'AP_BILL') {
    const [bill, lines] = await Promise.all([
      db
        .prepare('SELECT * FROM ap_bills WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, sourceId)
        .first<Record<string, unknown>>()
        .catch(() => null),
      db
        .prepare(
          'SELECT * FROM ap_bill_lines WHERE business_id = ? AND bill_id = ? ORDER BY line_no ASC LIMIT 50'
        )
        .bind(businessId, sourceId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
    ]);
    if (bill) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'ap_bill',
        document: bill,
        lines: lines.results || [],
      };
    }
  }
  if (sourceType === 'AP_PAYMENT') {
    const [payment, allocs] = await Promise.all([
      db
        .prepare('SELECT * FROM ap_payments WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, sourceId)
        .first<Record<string, unknown>>()
        .catch(() => null),
      db
        .prepare('SELECT * FROM ap_payment_allocations WHERE business_id = ? AND payment_id = ? LIMIT 100')
        .bind(businessId, sourceId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
    ]);
    if (payment) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'ap_payment',
        document: payment,
        lines: allocs.results || [],
      };
    }
  }
  if (sourceType === 'AP_CREDIT_NOTE') {
    const note = await db
      .prepare('SELECT * FROM ap_credit_notes WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, sourceId)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (note) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'ap_credit_note',
        document: note,
      };
    }
  }
  return null;
}

export const supplierLedgerModule: WorkerModule = {
  name: 'supplier-ledger',
  register(router) {
    // 1. Suppliers Master (list & upsert)
    router.get('/api/v2/ap/suppliers', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const statusFilter = cleanText(url.searchParams.get('status'), 24);
      const query = cleanText(url.searchParams.get('q'), 80);

      const where: string[] = ['s.business_id = ?'];
      const binds: unknown[] = [businessId];
      if (statusFilter) {
        where.push('s.status = ?');
        binds.push(statusFilter.toUpperCase());
      }
      if (query) {
        where.push('(LOWER(s.name) LIKE LOWER(?) OR s.phone LIKE ? OR s.kra_pin LIKE ?)');
        binds.push(`%${query}%`, `%${query}%`, `%${query}%`);
      }

      const [suppliersRes, openRes] = await Promise.all([
        env.DB.prepare(
          `SELECT s.* FROM ap_suppliers s
           WHERE ${where.join(' AND ')}
           ORDER BY s.name ASC
           LIMIT 200`
        )
          .bind(...binds)
          .all<ApSupplierRecord>(),
        env.DB.prepare(
          `SELECT supplier_id, COALESCE(SUM(balance_minor), 0) AS open_balance_minor
           FROM ap_bills
           WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL')
           GROUP BY supplier_id
           LIMIT 200`
        )
          .bind(businessId)
          .all<{ supplier_id: string; open_balance_minor: number }>(),
      ]);

      const openMap = new Map<string, number>();
      for (const r of openRes.results || []) {
        openMap.set(r.supplier_id, Number(r.open_balance_minor || 0));
      }

      const suppliers = (suppliersRes.results || []).map((s) => ({
        ...s,
        open_balance_minor: openMap.get(s.id) || 0,
      }));

      return jsonResponse({ ok: true, business_id: businessId, suppliers });
    });

    router.post('/api/v2/ap/suppliers', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'purchases.create', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const name = cleanText(body.name, 120);
        if (!name) {
          throw new GuardError(400, 'INVALID_SUPPLIER_NAME', 'Supplier name is required.');
        }

        const coa = await ensureBusinessCoa(env.DB, businessId);
        const payableAccountCode = resolvePayableAccountCode(
          coa,
          cleanText(body.payable_account_code, 16)
        );
        const paymentTermsDays = Math.max(0, Math.min(365, cleanIntMinor(body.payment_terms_days ?? 30)));
        const earlyDiscountDays = Math.max(0, Math.min(365, cleanIntMinor(body.early_discount_days ?? 0)));
        const earlyDiscountBps = Math.max(0, Math.min(5000, cleanIntMinor(body.early_discount_bps ?? 0)));
        const creditLimitMinor = Math.max(0, cleanIntMinor(body.credit_limit_minor ?? 0));
        const rawStatus = (cleanText(body.status, 16) || 'ACTIVE').toUpperCase();
        const status: ApSupplierStatus =
          rawStatus === 'ON_HOLD' || rawStatus === 'BLOCKED' ? rawStatus : 'ACTIVE';

        const supplierId = cleanText(body.id, 64) || nextId('apsup');
        const existing = await env.DB.prepare(
          'SELECT * FROM ap_suppliers WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, supplierId)
          .first<ApSupplierRecord>();

        const nowIso = new Date().toISOString();
        const rev = existing ? Number(existing.rev || 1) + 1 : 1;
        const supplier: ApSupplierRecord = {
          id: supplierId,
          business_id: businessId,
          branch_id: branchId,
          name,
          phone: cleanText(body.phone, 32),
          email: cleanText(body.email, 120),
          kra_pin: cleanText(body.kra_pin, 32),
          mpesa_paybill: cleanText(body.mpesa_paybill, 24),
          mpesa_till: cleanText(body.mpesa_till, 24),
          mpesa_account_no: cleanText(body.mpesa_account_no, 40),
          payable_account_code: payableAccountCode,
          payment_terms_days: paymentTermsDays,
          early_discount_days: earlyDiscountDays,
          early_discount_bps: earlyDiscountBps,
          credit_limit_minor: creditLimitMinor,
          status,
          notes: cleanText(body.notes, 300),
          rev,
          created_at: existing?.created_at || nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, business_id: businessId, supplier };
        const upsertStmt = env.DB.prepare(
          `INSERT INTO ap_suppliers (
            id, business_id, branch_id, name, phone, email, kra_pin,
            mpesa_paybill, mpesa_till, mpesa_account_no,
            payable_account_code, payment_terms_days, early_discount_days, early_discount_bps,
            credit_limit_minor, status, notes, rev, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            branch_id = excluded.branch_id,
            name = excluded.name,
            phone = excluded.phone,
            email = excluded.email,
            kra_pin = excluded.kra_pin,
            mpesa_paybill = excluded.mpesa_paybill,
            mpesa_till = excluded.mpesa_till,
            mpesa_account_no = excluded.mpesa_account_no,
            payable_account_code = excluded.payable_account_code,
            payment_terms_days = excluded.payment_terms_days,
            early_discount_days = excluded.early_discount_days,
            early_discount_bps = excluded.early_discount_bps,
            credit_limit_minor = excluded.credit_limit_minor,
            status = excluded.status,
            notes = excluded.notes,
            rev = excluded.rev,
            updated_at = excluded.updated_at`
        ).bind(
          supplier.id,
          supplier.business_id,
          supplier.branch_id,
          supplier.name,
          supplier.phone,
          supplier.email,
          supplier.kra_pin,
          supplier.mpesa_paybill,
          supplier.mpesa_till,
          supplier.mpesa_account_no,
          supplier.payable_account_code,
          supplier.payment_terms_days,
          supplier.early_discount_days,
          supplier.early_discount_bps,
          supplier.credit_limit_minor,
          supplier.status,
          supplier.notes,
          supplier.rev,
          supplier.created_at,
          supplier.updated_at
        );

        await runBatches(env.DB, [
          upsertStmt,
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'ap_suppliers',
            supplier.id,
            payload,
            nowIso
          ),
        ]);

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          eventType: existing ? 'AP_SUPPLIER_UPDATED' : 'AP_SUPPLIER_CREATED',
          entityType: 'ap_supplier',
          entityId: supplier.id,
          actorUid: ctx.staff_id || ctx.uid,
          actorRole: ctx.role,
          payload: { name: supplier.name, status: supplier.status, terms_days: supplier.payment_terms_days },
          createdAt: nowIso,
        });

        return jsonResponse(payload, existing ? 200 : 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 2. Supplier Bills (list & create with duplicate detection & GL accrual posting)
    router.get('/api/v2/ap/bills', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const supplierId = cleanText(url.searchParams.get('supplier_id'), 64);
      const status = cleanText(url.searchParams.get('status'), 24);

      const where: string[] = ['b.business_id = ?'];
      const binds: unknown[] = [businessId];
      if (supplierId) {
        where.push('b.supplier_id = ?');
        binds.push(supplierId);
      }
      if (status) {
        where.push('b.status = ?');
        binds.push(status.toUpperCase());
      }

      const res = await env.DB.prepare(
        `SELECT b.*, s.name AS supplier_name
         FROM ap_bills b
         LEFT JOIN ap_suppliers s ON s.business_id = b.business_id AND s.id = b.supplier_id
         WHERE ${where.join(' AND ')}
         ORDER BY b.bill_date DESC, b.created_at DESC
         LIMIT 250`
      )
        .bind(...binds)
        .all<ApBillRecord>();

      return jsonResponse({ ok: true, business_id: businessId, bills: res.results || [] });
    });

    router.post('/api/v2/ap/bills', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'ledger.post', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const supplierId = cleanText(body.supplier_id, 64);
        if (!supplierId) {
          throw new GuardError(400, 'MISSING_SUPPLIER_ID', 'supplier_id is required.');
        }

        const billNo = cleanText(body.bill_no ?? body.bill_reference, 64);
        if (!billNo) {
          throw new GuardError(
            400,
            'MISSING_BILL_REFERENCE',
            'Supplier bill reference (bill_no) is required for duplicate bill protection.'
          );
        }

        const billDate = cleanText(body.bill_date, 10) || new Date().toISOString().slice(0, 10);
        const rawLines = Array.isArray(body.lines) ? (body.lines as ApBillLineInput[]) : [];

        const [supplier, coa, taxRules] = await Promise.all([
          env.DB.prepare('SELECT * FROM ap_suppliers WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, supplierId)
            .first<ApSupplierRecord>(),
          ensureBusinessCoa(env.DB, businessId),
          loadTaxRateRules(env.DB),
        ]);

        if (!supplier) {
          throw new GuardError(404, 'SUPPLIER_NOT_FOUND', `Supplier '${supplierId}' not found.`);
        }
        if (supplier.status === 'BLOCKED') {
          throw new GuardError(
            409,
            'SUPPLIER_BLOCKED',
            `Supplier '${supplier.name}' is BLOCKED; unblock before posting new bills.`
          );
        }

        const payableAccountCode = resolvePayableAccountCode(
          coa,
          cleanText(body.payable_account_code, 16) || supplier.payable_account_code
        );
        const expenseOrAssetCode = assertActivePostableAccount(
          coa,
          cleanText(body.expense_or_asset_account_code, 16) || '1300',
          'Expense / Inventory'
        );

        const totals = calculateApDocumentTotalsMinor({
          lines: rawLines,
          defaultExpenseOrAssetAccountCode: expenseOrAssetCode,
          taxRules,
          asOfDate: billDate,
        });

        for (const ln of totals.lines) {
          assertActivePostableAccount(coa, ln.account_code, `Bill line ${ln.line_no}`);
        }
        if (totals.tax_minor > 0) {
          assertActivePostableAccount(coa, '1350', 'Input VAT');
        }

        const billRefNorm = normalizeBillReference(billNo);

        // Duplicate detection by supplier + normalized reference + total_minor
        const existingCandidates = await env.DB.prepare(
          `SELECT id, supplier_id, bill_no, bill_reference_norm, total_minor, status
           FROM ap_bills
           WHERE business_id = ? AND supplier_id = ? AND bill_reference_norm = ? AND status != 'VOID'
           LIMIT 10`
        )
          .bind(businessId, supplierId, billRefNorm)
          .all<Pick<ApBillRecord, 'id' | 'supplier_id' | 'bill_no' | 'bill_reference_norm' | 'total_minor' | 'status'>>();

        const dupMatch = findDuplicateBill({
          existingBills: existingCandidates.results || [],
          supplierId,
          billReference: billNo,
          totalMinor: totals.total_minor,
        });
        if (dupMatch) {
          throw new GuardError(
            409,
            'DUPLICATE_BILL',
            `Duplicate bill detected for supplier '${supplier.name}' with reference '${billNo}' and amount ${totals.total_minor} minor (existing bill ${dupMatch.id}).`
          );
        }

        const terms = computeCreditTermDates({
          billDate,
          paymentTermsDays:
            body.payment_terms_days !== undefined
              ? cleanIntMinor(body.payment_terms_days)
              : supplier.payment_terms_days,
          dueDateOverride: cleanText(body.due_date, 10),
          earlyDiscountDays:
            body.early_discount_days !== undefined
              ? cleanIntMinor(body.early_discount_days)
              : supplier.early_discount_days,
          discountBps:
            body.discount_bps !== undefined
              ? cleanIntMinor(body.discount_bps)
              : supplier.early_discount_bps,
          discountDueDateOverride: cleanText(body.discount_due_date, 10),
          totalMinor: totals.total_minor,
        });

        const billId = nextId('apbill');
        const nowIso = new Date().toISOString();
        const actorUid = ctx.staff_id || ctx.uid;
        const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
        const currency = ((cleanText(body.currency, 8) || 'KES').toUpperCase() as ErpCurrencyCode) || 'KES';
        const fxRate = Number(body.fx_rate || 1) > 0 ? Number(body.fx_rate || 1) : 1;

        const journalInput = buildApBillJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          bill_id: billId,
          bill_no: billNo,
          bill_date: billDate,
          supplier_id: supplierId,
          supplier_name: supplier.name,
          payable_account_code: payableAccountCode,
          expense_or_asset_account_code: expenseOrAssetCode,
          lines: totals.lines,
          subtotal_minor: totals.subtotal_minor,
          tax_minor: totals.tax_minor,
          total_minor: totals.total_minor,
          currency,
          fx_rate: fxRate,
          created_by: actorUid,
          created_at: nowIso,
        });

        const bill: ApBillRecord = {
          id: billId,
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          supplier_id: supplierId,
          supplier_name: supplier.name,
          bill_no: billNo,
          bill_reference_norm: billRefNorm,
          bill_date: billDate,
          due_date: terms.due_date,
          discount_due_date: terms.discount_due_date,
          discount_bps: terms.discount_bps,
          max_discount_minor: terms.max_discount_minor,
          currency,
          fx_rate: fxRate,
          payable_account_code: payableAccountCode,
          expense_or_asset_account_code: expenseOrAssetCode,
          subtotal_minor: totals.subtotal_minor,
          tax_minor: totals.tax_minor,
          total_minor: totals.total_minor,
          paid_minor: 0,
          discount_taken_minor: 0,
          credited_minor: 0,
          balance_minor: totals.total_minor,
          status: 'OPEN',
          journal_id: journalInput.id!,
          idempotency_key: idempotencyKey,
          notes: cleanText(body.notes, 300),
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = {
          ok: true,
          business_id: businessId,
          bill,
          lines: totals.lines,
          journal_id: journalInput.id!,
        };

        const extraStmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO ap_bills (
              id, business_id, legal_entity_id, branch_id, supplier_id, bill_no, bill_reference_norm,
              bill_date, due_date, discount_due_date, discount_bps, max_discount_minor,
              currency, fx_rate, payable_account_code, expense_or_asset_account_code,
              subtotal_minor, tax_minor, total_minor, paid_minor, discount_taken_minor, credited_minor, balance_minor,
              status, journal_id, idempotency_key, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
          ).bind(
            bill.id,
            bill.business_id,
            bill.legal_entity_id ?? null,
            bill.branch_id,
            bill.supplier_id,
            bill.bill_no,
            bill.bill_reference_norm,
            bill.bill_date,
            bill.due_date,
            bill.discount_due_date,
            bill.discount_bps,
            bill.max_discount_minor,
            bill.currency,
            bill.fx_rate,
            bill.payable_account_code,
            bill.expense_or_asset_account_code,
            bill.subtotal_minor,
            bill.tax_minor,
            bill.total_minor,
            bill.balance_minor,
            bill.journal_id,
            bill.idempotency_key,
            bill.notes ?? null,
            bill.created_by ?? null,
            bill.created_at,
            bill.updated_at
          ),
          ...totals.lines.map((ln) =>
            env.DB.prepare(
              `INSERT INTO ap_bill_lines (
                id, business_id, bill_id, line_no, description, sku_id, account_code,
                qty, unit_cost_minor, tax_ty_cd, tax_inclusive, rate_bps,
                taxable_minor, tax_minor, total_minor, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('apbl'),
              businessId,
              bill.id,
              ln.line_no,
              ln.description,
              ln.sku_id,
              ln.account_code,
              ln.qty,
              ln.unit_cost_minor,
              ln.tax_ty_cd,
              ln.tax_inclusive ? 1 : 0,
              ln.rate_bps,
              ln.taxable_minor,
              ln.tax_minor,
              ln.total_minor,
              nowIso
            )
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'ap_bills',
            bill.id,
            payload,
            nowIso
          ),
        ];

        try {
          await postJournal(env.DB, journalInput, `${idempotencyKey}:apbill`, {
            coa,
            extraStatements: extraStmts,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/UNIQUE constraint failed.*idx_ap_bills_dup_detect|UNIQUE constraint failed: ap_bills/i.test(msg)) {
            throw new GuardError(
              409,
              'DUPLICATE_BILL',
              `Duplicate bill detected for supplier '${supplier.name}' with reference '${billNo}' and amount ${totals.total_minor} minor.`
            );
          }
          throw err;
        }

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          eventType: 'AP_BILL_POSTED',
          entityType: 'ap_bill',
          entityId: bill.id,
          actorUid,
          actorRole: ctx.role,
          payload: {
            supplier_id: supplierId,
            bill_no: billNo,
            total_minor: bill.total_minor,
            due_date: bill.due_date,
            journal_id: journalInput.id,
          },
          createdAt: nowIso,
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 3. Bill Payments (Single & Batch) with early-payment discounts, rules-engine approval gate, and optional M-Pesa B2C intent stub
    router.get('/api/v2/ap/payments', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const supplierId = cleanText(url.searchParams.get('supplier_id'), 64);

      const where: string[] = ['p.business_id = ?'];
      const binds: unknown[] = [businessId];
      if (supplierId) {
        where.push(
          '(p.supplier_id = ? OR EXISTS (SELECT 1 FROM ap_payment_allocations a WHERE a.business_id = p.business_id AND a.payment_id = p.id AND a.supplier_id = ?))'
        );
        binds.push(supplierId, supplierId);
      }

      const [payRes, allocRes] = await Promise.all([
        env.DB.prepare(
          `SELECT p.*, s.name AS supplier_name
           FROM ap_payments p
           LEFT JOIN ap_suppliers s ON s.business_id = p.business_id AND s.id = p.supplier_id
           WHERE ${where.join(' AND ')}
           ORDER BY p.payment_date DESC, p.created_at DESC
           LIMIT 200`
        )
          .bind(...binds)
          .all<ApPaymentRecord>(),
        env.DB.prepare(
          `SELECT * FROM ap_payment_allocations
           WHERE business_id = ?
           ORDER BY created_at DESC
           LIMIT 400`
        )
          .bind(businessId)
          .all<ApPaymentAllocationRecord>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        payments: payRes.results || [],
        allocations: allocRes.results || [],
      });
    });

    router.post('/api/v2/ap/payments', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'ledger.post', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const paymentDate = cleanText(body.payment_date, 10) || new Date().toISOString().slice(0, 10);
        const paymentMethod = (cleanText(body.payment_method, 32) || 'mpesa_b2c').toLowerCase();
        const paymentRef = cleanText(body.payment_reference, 80);
        const optionalSupplierId = cleanText(body.supplier_id, 64);
        const approvalId = cleanText(body.approval_id, 64);
        const rawAllocs = Array.isArray(body.allocations)
          ? (body.allocations as ApPaymentAllocationInput[])
          : [];

        if (rawAllocs.length === 0) {
          throw new GuardError(
            400,
            'EMPTY_ALLOCATIONS',
            'Provide at least one bill allocation in allocations[].'
          );
        }
        if (rawAllocs.length > 50) {
          throw new GuardError(
            400,
            'BATCH_TOO_LARGE',
            'Batch payment supports up to 50 bills per request.'
          );
        }

        const billIds = Array.from(
          new Set(rawAllocs.map((a) => String(a.bill_id || '').trim()).filter(Boolean))
        );
        if (billIds.length === 0) {
          throw new GuardError(400, 'INVALID_ALLOCATION', 'Each allocation requires bill_id.');
        }

        const placeholders = billIds.map(() => '?').join(', ');
        const [billsRes, coa] = await Promise.all([
          env.DB.prepare(
            `SELECT b.*, s.name AS supplier_name
             FROM ap_bills b
             LEFT JOIN ap_suppliers s ON s.business_id = b.business_id AND s.id = b.supplier_id
             WHERE b.business_id = ? AND b.id IN (${placeholders})
             LIMIT 60`
          )
            .bind(businessId, ...billIds)
            .all<ApBillRecord>(),
          ensureBusinessCoa(env.DB, businessId),
        ]);

        const billsById = new Map<string, ApBillRecord>();
        for (const b of billsRes.results || []) {
          billsById.set(b.id, b);
        }

        const validation = validateApPaymentAllocations({
          paymentDate,
          supplierId: optionalSupplierId,
          allocations: rawAllocs,
          billsById,
        });

        const cashAccountCode = assertActivePostableAccount(
          coa,
          cleanText(body.cash_account_code, 16) || resolveCashAccountForApPaymentMethod(paymentMethod),
          'Cash / Bank / M-Pesa'
        );
        const discountAccountCode = resolveDiscountReceivedAccountCode(
          coa,
          cleanText(body.discount_account_code, 16)
        );
        const headerPayableCode = resolvePayableAccountCode(
          coa,
          cleanText(body.payable_account_code, 16) ||
            validation.normalized[0]?.payable_account_code ||
            '2010'
        );

        // Enforce rules engine approval BEFORE executing payment
        await ensureApPaymentRuleSeeded(env.DB, businessId);

        if (approvalId) {
          const alreadyConsumed = await env.DB.prepare(
            'SELECT id FROM ap_payments WHERE business_id = ? AND approval_id = ? LIMIT 1'
          )
            .bind(businessId, approvalId)
            .first<{ id: string }>();
          if (alreadyConsumed) {
            throw new GuardError(
              409,
              'APPROVAL_ALREADY_CONSUMED',
              `Approval '${approvalId}' has already been used for payment '${alreadyConsumed.id}'.`
            );
          }

          const existingApr = await env.DB.prepare(
            'SELECT * FROM approvals WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, approvalId)
            .first<ApprovalRecord>();
          if (!existingApr || existingApr.entity_type !== 'ap_payment') {
            throw new GuardError(
              404,
              'APPROVAL_NOT_FOUND',
              `AP payment approval '${approvalId}' not found.`
            );
          }
          if (
            existingApr.status === 'APPROVED' &&
            existingApr.amount_minor > 0 &&
            validation.settled_gross_minor > existingApr.amount_minor
          ) {
            throw new GuardError(
              409,
              'APPROVAL_AMOUNT_EXCEEDED',
              `Approved amount (${existingApr.amount_minor} minor) is less than requested settlement (${validation.settled_gross_minor} minor).`
            );
          }
        }

        const actorUid = ctx.staff_id || ctx.uid;
        const paymentId = nextId('appay');
        const supplierLabel = validation.single_supplier_id
          ? billsById.get(validation.normalized[0].bill_id)?.supplier_name || validation.single_supplier_id
          : `Batch (${validation.supplier_ids.length} suppliers)`;

        const ruleRes = await enforceRules({
          db: env.DB,
          businessId,
          branchId,
          flow: 'ap_bill_payment',
          asOfDate: paymentDate,
          actorUid,
          actorName: ctx.username,
          actorRole: ctx.role,
          metrics: {
            payment_amount_minor: validation.settled_gross_minor,
            cash_paid_minor: validation.cash_paid_minor,
            discount_taken_minor: validation.discount_taken_minor,
            bill_count: validation.normalized.length,
            is_batch: validation.is_batch ? 1 : 0,
          },
          entityType: 'ap_payment',
          entityId: paymentId,
          summary: `${validation.is_batch ? 'Batch ' : ''}AP Payment · ${supplierLabel} (${validation.normalized.length} bill${validation.normalized.length > 1 ? 's' : ''})`,
          amountMinor: validation.settled_gross_minor,
          payload: {
            payment_method: paymentMethod,
            supplier_id: validation.single_supplier_id,
            bill_ids: validation.normalized.map((a) => a.bill_id),
            cash_paid_minor: validation.cash_paid_minor,
            discount_taken_minor: validation.discount_taken_minor,
            settled_gross_minor: validation.settled_gross_minor,
          },
          approvalId,
        });

        if (!ruleRes.allowed) {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: ruleRes.code || 'APPROVAL_REQUIRED',
                message: ruleRes.message || 'Rules-engine approval required before supplier payment.',
              },
              approval: ruleRes.approval || null,
            },
            ruleRes.status || 409
          );
        }

        const nowIso = new Date().toISOString();
        const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
        const paymentNo =
          cleanText(body.payment_no, 48) ||
          `APPAY-${nowIso.slice(2, 10).replace(/-/g, '')}-${paymentId.slice(-4).toUpperCase()}`;

        const journalInput = buildApPaymentJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          payment_id: paymentId,
          payment_no: paymentNo,
          payment_date: paymentDate,
          payment_method: paymentMethod,
          cash_account_code: cashAccountCode,
          discount_account_code: discountAccountCode,
          allocations: validation.normalized,
          supplier_label: supplierLabel,
          created_by: actorUid,
          created_at: nowIso,
        });

        // M-Pesa B2C stub: records intent only when payment_method === 'mpesa_b2c' (or record_b2c_intent === true)
        let b2cIntent: ApMpesaB2cIntentRecord | null = null;
        const wantsB2cStub =
          (paymentMethod === 'mpesa_b2c' || Boolean(body.record_b2c_intent)) &&
          validation.cash_paid_minor > 0;

        if (wantsB2cStub) {
          let destType: ApB2cDestinationType = 'PHONE_MSISDN';
          const rawDestType = (cleanText(body.b2c_destination_type, 24) || '').toUpperCase();
          if (rawDestType === 'PAYBILL' || rawDestType === 'TILL' || rawDestType === 'PHONE_MSISDN') {
            destType = rawDestType;
          }
          let destValue = cleanText(body.b2c_destination_value, 48);
          let acctRef = cleanText(body.b2c_account_reference, 48);

          if (!destValue && validation.single_supplier_id) {
            const supRow = await env.DB.prepare(
              'SELECT phone, mpesa_paybill, mpesa_till, mpesa_account_no FROM ap_suppliers WHERE business_id = ? AND id = ? LIMIT 1'
            )
              .bind(businessId, validation.single_supplier_id)
              .first<{
                phone: string | null;
                mpesa_paybill: string | null;
                mpesa_till: string | null;
                mpesa_account_no: string | null;
              }>();
            if (supRow?.mpesa_paybill) {
              destType = 'PAYBILL';
              destValue = supRow.mpesa_paybill;
              acctRef = acctRef || supRow.mpesa_account_no || paymentNo;
            } else if (supRow?.mpesa_till) {
              destType = 'TILL';
              destValue = supRow.mpesa_till;
            } else if (supRow?.phone) {
              destType = 'PHONE_MSISDN';
              destValue = supRow.phone;
            }
          }

          if (!destValue) {
            destValue = validation.single_supplier_id || 'BATCH_SUPPLIERS';
          }

          b2cIntent = {
            id: nextId('apb2c'),
            business_id: businessId,
            branch_id: branchId,
            supplier_id: validation.single_supplier_id,
            supplier_name: supplierLabel,
            payment_id: paymentId,
            approval_id: ruleRes.approval?.id || approvalId || null,
            destination_type: destType,
            destination_value: destValue,
            account_reference: acctRef || paymentNo,
            amount_minor: validation.cash_paid_minor,
            reason: `AP Settlement ${paymentNo}`,
            status: 'INTENT_RECORDED',
            stub_note:
              'M-Pesa B2C stub: payout intent recorded only; no live Daraja B2C transfer executed.',
            idempotency_key: `${idempotencyKey}:b2c`,
            created_by: actorUid,
            created_at: nowIso,
          };
        }

        const payment: ApPaymentRecord = {
          id: paymentId,
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          supplier_id: validation.single_supplier_id,
          supplier_name: supplierLabel,
          payment_no: paymentNo,
          payment_date: paymentDate,
          payment_method: paymentMethod,
          payment_reference: paymentRef,
          cash_account_code: cashAccountCode,
          payable_account_code: headerPayableCode,
          discount_account_code: discountAccountCode,
          cash_paid_minor: validation.cash_paid_minor,
          discount_taken_minor: validation.discount_taken_minor,
          settled_gross_minor: validation.settled_gross_minor,
          is_batch: validation.is_batch ? 1 : 0,
          approval_id: ruleRes.approval?.id || approvalId || null,
          mpesa_b2c_intent_id: b2cIntent?.id || null,
          journal_id: journalInput.id!,
          idempotency_key: idempotencyKey,
          notes: cleanText(body.notes, 300),
          created_by: actorUid,
          created_at: nowIso,
        };

        const payload = {
          ok: true,
          business_id: businessId,
          payment,
          allocations: validation.normalized,
          b2c_intent: b2cIntent,
          journal_id: journalInput.id!,
        };

        const extraStmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO ap_payments (
              id, business_id, legal_entity_id, branch_id, supplier_id, payment_no, payment_date,
              payment_method, payment_reference, cash_account_code, payable_account_code, discount_account_code,
              cash_paid_minor, discount_taken_minor, settled_gross_minor, is_batch,
              approval_id, mpesa_b2c_intent_id, journal_id, idempotency_key, notes, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            payment.id,
            payment.business_id,
            payment.legal_entity_id ?? null,
            payment.branch_id,
            payment.supplier_id,
            payment.payment_no,
            payment.payment_date,
            payment.payment_method,
            payment.payment_reference ?? null,
            payment.cash_account_code,
            payment.payable_account_code,
            payment.discount_account_code,
            payment.cash_paid_minor,
            payment.discount_taken_minor,
            payment.settled_gross_minor,
            validation.is_batch ? 1 : 0,
            payment.approval_id ?? null,
            payment.mpesa_b2c_intent_id ?? null,
            payment.journal_id,
            payment.idempotency_key,
            payment.notes ?? null,
            payment.created_by ?? null,
            payment.created_at
          ),
          ...validation.normalized.flatMap((alloc) => [
            env.DB.prepare(
              `INSERT INTO ap_payment_allocations (
                id, business_id, payment_id, bill_id, supplier_id, payable_account_code,
                cash_paid_minor, discount_taken_minor, settled_gross_minor, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('apalloc'),
              businessId,
              payment.id,
              alloc.bill_id,
              alloc.supplier_id,
              alloc.payable_account_code,
              alloc.cash_paid_minor,
              alloc.discount_taken_minor,
              alloc.settled_gross_minor,
              nowIso
            ),
            env.DB.prepare(
              `UPDATE ap_bills
               SET paid_minor = ?,
                   discount_taken_minor = ?,
                   balance_minor = ?,
                   status = ?,
                   updated_at = ?
               WHERE business_id = ? AND id = ?`
            ).bind(
              alloc.new_paid_minor,
              alloc.new_discount_taken_minor,
              alloc.new_balance_minor,
              alloc.new_status,
              nowIso,
              businessId,
              alloc.bill_id
            ),
          ]),
          ...(b2cIntent
            ? [
                env.DB.prepare(
                  `INSERT INTO ap_mpesa_b2c_intents (
                    id, business_id, branch_id, supplier_id, payment_id, approval_id,
                    destination_type, destination_value, account_reference, amount_minor,
                    reason, status, stub_note, idempotency_key, created_by, created_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
                ).bind(
                  b2cIntent.id,
                  b2cIntent.business_id,
                  b2cIntent.branch_id,
                  b2cIntent.supplier_id,
                  b2cIntent.payment_id,
                  b2cIntent.approval_id,
                  b2cIntent.destination_type,
                  b2cIntent.destination_value,
                  b2cIntent.account_reference,
                  b2cIntent.amount_minor,
                  b2cIntent.reason,
                  b2cIntent.status,
                  b2cIntent.stub_note,
                  b2cIntent.idempotency_key,
                  b2cIntent.created_by,
                  b2cIntent.created_at
                ),
              ]
            : []),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'ap_payments',
            payment.id,
            payload,
            nowIso
          ),
        ];

        await postJournal(env.DB, journalInput, `${idempotencyKey}:appay`, {
          coa,
          extraStatements: extraStmts,
        });

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          eventType: 'AP_PAYMENT_POSTED',
          entityType: 'ap_payment',
          entityId: payment.id,
          actorUid,
          actorRole: ctx.role,
          payload: {
            payment_no: payment.payment_no,
            is_batch: validation.is_batch,
            cash_paid_minor: payment.cash_paid_minor,
            discount_taken_minor: payment.discount_taken_minor,
            settled_gross_minor: payment.settled_gross_minor,
            approval_id: payment.approval_id,
            mpesa_b2c_intent_id: payment.mpesa_b2c_intent_id,
            journal_id: journalInput.id,
          },
          createdAt: nowIso,
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 4. M-Pesa B2C Intent Stub (records intent only; no live Daraja B2C transfer)
    router.get('/api/v2/ap/b2c-intents', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const res = await env.DB.prepare(
        `SELECT i.*, s.name AS supplier_name
         FROM ap_mpesa_b2c_intents i
         LEFT JOIN ap_suppliers s ON s.business_id = i.business_id AND s.id = i.supplier_id
         WHERE i.business_id = ?
         ORDER BY i.created_at DESC
         LIMIT 150`
      )
        .bind(businessId)
        .all<ApMpesaB2cIntentRecord>();

      return jsonResponse({ ok: true, business_id: businessId, intents: res.results || [] });
    });

    router.post('/api/v2/ap/b2c-intents', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'ledger.post', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const supplierId = cleanText(body.supplier_id, 64);
        const paymentId = cleanText(body.payment_id, 64);
        const approvalId = cleanText(body.approval_id, 64);
        const amountMinor = cleanIntMinor(body.amount_minor);
        if (amountMinor <= 0) {
          throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be a positive integer.');
        }

        const rawDestType = (cleanText(body.destination_type, 24) || 'PHONE_MSISDN').toUpperCase();
        const destType: ApB2cDestinationType =
          rawDestType === 'PAYBILL' || rawDestType === 'TILL' ? rawDestType : 'PHONE_MSISDN';
        const destValue = cleanText(body.destination_value, 48);
        if (!destValue) {
          throw new GuardError(
            400,
            'MISSING_DESTINATION',
            'destination_value (phone, paybill, or till) is required.'
          );
        }

        let supplierName: string | null = null;
        if (supplierId) {
          const sup = await env.DB.prepare(
            'SELECT id, name FROM ap_suppliers WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, supplierId)
            .first<{ id: string; name: string }>();
          if (!sup) {
            throw new GuardError(404, 'SUPPLIER_NOT_FOUND', `Supplier '${supplierId}' not found.`);
          }
          supplierName = sup.name;
        }

        let effectiveApprovalId = approvalId;
        if (paymentId) {
          const pay = await env.DB.prepare(
            'SELECT id, approval_id FROM ap_payments WHERE business_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, paymentId)
            .first<{ id: string; approval_id: string | null }>();
          if (!pay) {
            throw new GuardError(404, 'PAYMENT_NOT_FOUND', `AP Payment '${paymentId}' not found.`);
          }
          effectiveApprovalId = effectiveApprovalId || pay.approval_id || null;
        }

        const actorUid = ctx.staff_id || ctx.uid;
        const intentId = nextId('apb2c');

        if (!paymentId) {
          await ensureApPaymentRuleSeeded(env.DB, businessId);
          const ruleRes = await enforceRules({
            db: env.DB,
            businessId,
            branchId,
            flow: 'ap_bill_payment',
            asOfDate: new Date().toISOString().slice(0, 10),
            actorUid,
            actorName: ctx.username,
            actorRole: ctx.role,
            metrics: {
              payment_amount_minor: amountMinor,
              b2c_intent_only: 1,
            },
            entityType: 'ap_mpesa_b2c_intent',
            entityId: intentId,
            summary: `M-Pesa B2C Intent (${destType} ${destValue})`,
            amountMinor,
            payload: { supplier_id: supplierId, destination_type: destType, destination_value: destValue },
            approvalId: effectiveApprovalId,
          });
          if (!ruleRes.allowed) {
            return jsonResponse(
              {
                ok: false,
                error: {
                  code: ruleRes.code || 'APPROVAL_REQUIRED',
                  message: ruleRes.message || 'Approval required before recording M-Pesa B2C intent.',
                },
                approval: ruleRes.approval || null,
              },
              ruleRes.status || 409
            );
          }
          effectiveApprovalId = ruleRes.approval?.id || effectiveApprovalId;
        }

        const nowIso = new Date().toISOString();
        const intent: ApMpesaB2cIntentRecord = {
          id: intentId,
          business_id: businessId,
          branch_id: branchId,
          supplier_id: supplierId,
          supplier_name: supplierName,
          payment_id: paymentId,
          approval_id: effectiveApprovalId,
          destination_type: destType,
          destination_value: destValue,
          account_reference: cleanText(body.account_reference, 48),
          amount_minor: amountMinor,
          reason: cleanText(body.reason, 200),
          status: 'INTENT_RECORDED',
          stub_note:
            'M-Pesa B2C stub: payout intent recorded only; no live Daraja B2C transfer executed.',
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
        };

        const payload = { ok: true, business_id: businessId, intent };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO ap_mpesa_b2c_intents (
              id, business_id, branch_id, supplier_id, payment_id, approval_id,
              destination_type, destination_value, account_reference, amount_minor,
              reason, status, stub_note, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            intent.id,
            intent.business_id,
            intent.branch_id,
            intent.supplier_id,
            intent.payment_id,
            intent.approval_id,
            intent.destination_type,
            intent.destination_value,
            intent.account_reference,
            intent.amount_minor,
            intent.reason,
            intent.status,
            intent.stub_note,
            intent.idempotency_key,
            intent.created_by,
            intent.created_at
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'ap_mpesa_b2c_intents',
            intent.id,
            payload,
            nowIso
          ),
        ]);

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          eventType: 'AP_MPESA_B2C_INTENT_RECORDED',
          entityType: 'ap_mpesa_b2c_intent',
          entityId: intent.id,
          actorUid,
          actorRole: ctx.role,
          payload: {
            destination_type: intent.destination_type,
            destination_value: intent.destination_value,
            amount_minor: intent.amount_minor,
            payment_id: intent.payment_id,
          },
          createdAt: nowIso,
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 5. Supplier Credit Notes
    router.get('/api/v2/ap/credit-notes', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const supplierId = cleanText(url.searchParams.get('supplier_id'), 64);

      const where: string[] = ['n.business_id = ?'];
      const binds: unknown[] = [businessId];
      if (supplierId) {
        where.push('n.supplier_id = ?');
        binds.push(supplierId);
      }

      const res = await env.DB.prepare(
        `SELECT n.*, s.name AS supplier_name
         FROM ap_credit_notes n
         LEFT JOIN ap_suppliers s ON s.business_id = n.business_id AND s.id = n.supplier_id
         WHERE ${where.join(' AND ')}
         ORDER BY n.note_date DESC, n.created_at DESC
         LIMIT 200`
      )
        .bind(...binds)
        .all<ApCreditNoteRecord>();

      return jsonResponse({ ok: true, business_id: businessId, credit_notes: res.results || [] });
    });

    router.post('/api/v2/ap/credit-notes', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'ledger.post', branchId);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        const supplierId = cleanText(body.supplier_id, 64);
        const billId = cleanText(body.bill_id, 64);
        const reason = cleanText(body.reason, 200);
        const amountMinor = cleanIntMinor(body.amount_minor);
        if (!supplierId) throw new GuardError(400, 'MISSING_SUPPLIER_ID', 'supplier_id is required.');
        if (!reason) throw new GuardError(400, 'MISSING_REASON', 'reason is required.');
        if (amountMinor <= 0) {
          throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be a positive integer.');
        }

        const noteDate = cleanText(body.note_date, 10) || new Date().toISOString().slice(0, 10);
        const taxTyCd = (cleanText(body.tax_ty_cd, 4) || 'B').toUpperCase();
        const taxInclusive = body.tax_inclusive !== false;

        const [supplier, bill, coa, taxRules] = await Promise.all([
          env.DB.prepare('SELECT * FROM ap_suppliers WHERE business_id = ? AND id = ? LIMIT 1')
            .bind(businessId, supplierId)
            .first<ApSupplierRecord>(),
          billId
            ? env.DB.prepare('SELECT * FROM ap_bills WHERE business_id = ? AND id = ? LIMIT 1')
                .bind(businessId, billId)
                .first<ApBillRecord>()
            : Promise.resolve(null),
          ensureBusinessCoa(env.DB, businessId),
          loadTaxRateRules(env.DB),
        ]);

        if (!supplier) {
          throw new GuardError(404, 'SUPPLIER_NOT_FOUND', `Supplier '${supplierId}' not found.`);
        }
        if (billId && !bill) {
          throw new GuardError(404, 'BILL_NOT_FOUND', `Bill '${billId}' not found.`);
        }
        if (bill && bill.supplier_id !== supplierId) {
          throw new GuardError(400, 'SUPPLIER_MISMATCH', 'Bill belongs to a different supplier.');
        }
        if (bill && bill.status === 'VOID') {
          throw new GuardError(409, 'BILL_VOID', 'Cannot apply credit note to a VOID bill.');
        }

        const taxCalc = calculateSingleApTaxBreakdownMinor({
          amountMinor,
          taxTyCd,
          taxInclusive,
          taxRules,
          asOfDate: noteDate,
        });

        if (bill && taxCalc.total_minor > cleanIntMinor(bill.balance_minor)) {
          throw new GuardError(
            409,
            'CREDIT_EXCEEDS_BILL_BALANCE',
            `Credit note total (${taxCalc.total_minor} minor) exceeds open bill balance (${bill.balance_minor} minor).`
          );
        }

        const payableCode = resolvePayableAccountCode(
          coa,
          cleanText(body.payable_account_code, 16) || bill?.payable_account_code || supplier.payable_account_code
        );
        const creditAccountCode = assertActivePostableAccount(
          coa,
          cleanText(body.credit_account_code, 16) || bill?.expense_or_asset_account_code || '1300',
          'Credit / Inventory'
        );
        if (taxCalc.tax_minor > 0) {
          assertActivePostableAccount(coa, '1350', 'Input VAT');
        }

        const noteId = nextId('apcn');
        const nowIso = new Date().toISOString();
        const actorUid = ctx.staff_id || ctx.uid;
        const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
        const noteNo =
          cleanText(body.note_no, 48) ||
          `APCN-${nowIso.slice(2, 10).replace(/-/g, '')}-${noteId.slice(-4).toUpperCase()}`;

        const journalInput = buildApCreditNoteJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          note_id: noteId,
          note_no: noteNo,
          note_date: noteDate,
          supplier_id: supplierId,
          supplier_name: supplier.name,
          credit_account_code: creditAccountCode,
          payable_account_code: payableCode,
          subtotal_minor: taxCalc.subtotal_minor,
          tax_minor: taxCalc.tax_minor,
          total_minor: taxCalc.total_minor,
          reason,
          created_by: actorUid,
          created_at: nowIso,
        });

        const note: ApCreditNoteRecord = {
          id: noteId,
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          supplier_id: supplierId,
          supplier_name: supplier.name,
          bill_id: billId,
          note_no: noteNo,
          note_date: noteDate,
          credit_account_code: creditAccountCode,
          payable_account_code: payableCode,
          tax_ty_cd: taxTyCd,
          tax_inclusive: taxInclusive ? 1 : 0,
          subtotal_minor: taxCalc.subtotal_minor,
          tax_minor: taxCalc.tax_minor,
          total_minor: taxCalc.total_minor,
          reason,
          journal_id: journalInput.id!,
          idempotency_key: idempotencyKey,
          created_by: actorUid,
          created_at: nowIso,
        };

        const payload = {
          ok: true,
          business_id: businessId,
          credit_note: note,
          journal_id: journalInput.id!,
        };

        const extraStmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO ap_credit_notes (
              id, business_id, legal_entity_id, branch_id, supplier_id, bill_id,
              note_no, note_date, credit_account_code, payable_account_code,
              tax_ty_cd, tax_inclusive, subtotal_minor, tax_minor, total_minor,
              reason, journal_id, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            note.id,
            note.business_id,
            note.legal_entity_id ?? null,
            note.branch_id,
            note.supplier_id,
            note.bill_id ?? null,
            note.note_no,
            note.note_date,
            note.credit_account_code,
            note.payable_account_code,
            note.tax_ty_cd,
            taxInclusive ? 1 : 0,
            note.subtotal_minor,
            note.tax_minor,
            note.total_minor,
            note.reason,
            note.journal_id,
            note.idempotency_key,
            note.created_by ?? null,
            note.created_at
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'ap_credit_notes',
            note.id,
            payload,
            nowIso
          ),
        ];

        if (bill) {
          const newCredited = cleanIntMinor(bill.credited_minor) + taxCalc.total_minor;
          const nextState = computeApBillBalanceAndStatus({
            total_minor: bill.total_minor,
            paid_minor: bill.paid_minor,
            discount_taken_minor: bill.discount_taken_minor,
            credited_minor: newCredited,
          });
          extraStmts.push(
            env.DB.prepare(
              `UPDATE ap_bills
               SET credited_minor = ?,
                   balance_minor = ?,
                   status = ?,
                   updated_at = ?
               WHERE business_id = ? AND id = ?`
            ).bind(
              newCredited,
              nextState.balance_minor,
              nextState.status,
              nowIso,
              businessId,
              bill.id
            )
          );
        }

        await postJournal(env.DB, journalInput, `${idempotencyKey}:apcn`, {
          coa,
          extraStatements: extraStmts,
        });

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          eventType: 'AP_CREDIT_NOTE_POSTED',
          entityType: 'ap_credit_note',
          entityId: note.id,
          actorUid,
          actorRole: ctx.role,
          payload: {
            supplier_id: supplierId,
            bill_id: billId,
            note_no: note.note_no,
            total_minor: note.total_minor,
            journal_id: journalInput.id,
          },
          createdAt: nowIso,
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 6. AP Ageing Report
    router.get('/api/v2/ap/ageing', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || new Date().toISOString().slice(0, 10);

      const [suppliersRes, billsRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM ap_suppliers WHERE business_id = ? LIMIT 300')
          .bind(businessId)
          .all<ApSupplierRecord>(),
        env.DB.prepare(
          `SELECT b.*, s.name AS supplier_name
           FROM ap_bills b
           LEFT JOIN ap_suppliers s ON s.business_id = b.business_id AND s.id = b.supplier_id
           WHERE b.business_id = ? AND b.status IN ('OPEN', 'PARTIAL')
           LIMIT 500`
        )
          .bind(businessId)
          .all<ApBillRecord>(),
      ]);

      const report = computeApAgeingReport({
        suppliers: suppliersRes.results || [],
        bills: billsRes.results || [],
        asOfDate,
      });

      return jsonResponse({ ok: true, business_id: businessId, report });
    });

    // 7. Supplier Statement
    router.get('/api/v2/ap/suppliers/:id/statement', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const supplierId = cleanText(params.id, 64);
      if (!supplierId) {
        throw new GuardError(400, 'MISSING_SUPPLIER_ID', 'Supplier id is required.');
      }

      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || new Date().toISOString().slice(0, 10);
      const fromDate = cleanText(url.searchParams.get('from_date'), 10) || `${asOfDate.slice(0, 7)}-01`;
      const toDate = cleanText(url.searchParams.get('to_date'), 10) || asOfDate;

      const supplier = await env.DB.prepare(
        'SELECT * FROM ap_suppliers WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, supplierId)
        .first<ApSupplierRecord>();
      if (!supplier) {
        throw new GuardError(404, 'SUPPLIER_NOT_FOUND', `Supplier '${supplierId}' not found.`);
      }

      const [billsRes, allocsRes, paymentsRes, notesRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM ap_bills
           WHERE business_id = ? AND supplier_id = ? AND status != 'VOID'
           ORDER BY bill_date ASC
           LIMIT 400`
        )
          .bind(businessId, supplierId)
          .all<ApBillRecord>(),
        env.DB.prepare(
          `SELECT * FROM ap_payment_allocations
           WHERE business_id = ? AND supplier_id = ?
           ORDER BY created_at ASC
           LIMIT 500`
        )
          .bind(businessId, supplierId)
          .all<ApPaymentAllocationRecord>(),
        env.DB.prepare(
          `SELECT p.* FROM ap_payments p
           WHERE p.business_id = ?
             AND (p.supplier_id = ? OR EXISTS (
               SELECT 1 FROM ap_payment_allocations a
               WHERE a.business_id = p.business_id AND a.payment_id = p.id AND a.supplier_id = ?
             ))
           ORDER BY p.payment_date ASC
           LIMIT 400`
        )
          .bind(businessId, supplierId, supplierId)
          .all<ApPaymentRecord>(),
        env.DB.prepare(
          `SELECT * FROM ap_credit_notes
           WHERE business_id = ? AND supplier_id = ?
           ORDER BY note_date ASC
           LIMIT 300`
        )
          .bind(businessId, supplierId)
          .all<ApCreditNoteRecord>(),
      ]);

      const statement = buildSupplierStatement({
        supplier,
        bills: billsRes.results || [],
        payments: paymentsRes.results || [],
        allocations: allocsRes.results || [],
        creditNotes: notesRes.results || [],
        fromDate,
        toDate,
        asOfDate,
      });

      return jsonResponse({ ok: true, business_id: businessId, statement });
    });
  },
};
