import type { CoaAccountPostable } from '../../../src/shared/accounting/posting.ts';
import {
  buildArCreditNoteJournalInput,
  buildArDebitNoteJournalInput,
  buildArInvoiceJournalInput,
  buildArReceiptJournalInput,
  buildArWriteOffJournalInput,
  buildCustomerStatement,
  buildDefaultDunningRules,
  buildDunningMessageAndLink,
  calculateArDocumentTotalsMinor,
  calculateSingleTaxBreakdownMinor,
  computeArAgeingReport,
  computeInvoiceBalanceAndStatus,
  CustomerLedgerDomainError,
  diffIsoDays,
  evaluateCustomerCreditLimit,
  resolveCashAccountForPaymentMethod,
  resolveEffectiveDunningRule,
  resolveReceivableAccountCode,
  validateReceiptAllocations,
} from '../../../src/shared/customerLedger/ledgerEngine.ts';
import type {
  ArCustomerRecord,
  ArCustomerStatus,
  ArDunningChannel,
  ArDunningLogRecord,
  ArDunningRuleRow,
  ArInvoiceLineInput,
  ArInvoiceRecord,
  ArNoteRecord,
  ArNoteType,
  ArReceiptAllocationInput,
  ArReceiptAllocationRecord,
  ArReceiptRecord,
  ArWriteOffRecord,
} from '../../../src/shared/customerLedger/types.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { ErpCurrencyCode } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import { appendAuditEventD1, enforceRules } from '../governance/enforce.ts';
import { D1JobBus } from '../jobs/d1JobBus.ts';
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
  return resolveTenantBusinessId(ctx, requested);
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBranchId(ctx, requested);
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
  if (err instanceof CustomerLedgerDomainError) {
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

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map((n) => Number.parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + Math.max(0, Math.trunc(days))));
  return dt.toISOString().slice(0, 10);
}

async function ensureDunningRulesSeeded(
  db: Env['DB'],
  businessId: string
): Promise<ArDunningRuleRow[]> {
  const countRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM ar_dunning_rules WHERE business_id = ?')
    .bind(businessId)
    .first<{ cnt: number }>()
    .catch(() => ({ cnt: 0 }));

  if (Number(countRow?.cnt || 0) === 0) {
    const nowIso = new Date().toISOString();
    const seeds = buildDefaultDunningRules(businessId, nowIso);
    const stmts = seeds.map((r) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO ar_dunning_rules (
            id, business_id, stage_code, days_overdue_min, days_overdue_max, channel,
            template_text, effective_from, effective_to, verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          r.id,
          r.business_id,
          r.stage_code,
          r.days_overdue_min,
          r.days_overdue_max ?? null,
          r.channel,
          r.template_text,
          r.effective_from,
          r.effective_to ?? null,
          r.verification_status,
          r.active ? 1 : 0,
          r.note ?? null,
          r.updated_at
        )
    );
    await runBatches(db, stmts);
  }

  const res = await db
    .prepare(
      `SELECT id, business_id, stage_code, days_overdue_min, days_overdue_max, channel,
              template_text, effective_from, effective_to, verification_status, active, note, updated_at
       FROM ar_dunning_rules
       WHERE business_id = ?
       ORDER BY days_overdue_min ASC, effective_from DESC
       LIMIT 50`
    )
    .bind(businessId)
    .all<ArDunningRuleRow>();
  return res.results || [];
}

async function findCustomerForPosOrAr(
  db: Env['DB'],
  businessId: string,
  opts: { customerId?: string | null; customerName?: string | null; customerPhone?: string | null }
): Promise<ArCustomerRecord | null> {
  if (opts.customerId) {
    return (
      (await db
        .prepare('SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, opts.customerId.trim())
        .first<ArCustomerRecord>()
        .catch(() => null)) || null
    );
  }
  const cleanName = cleanText(opts.customerName, 120);
  const cleanPhone = cleanText(opts.customerPhone, 32);
  if (cleanName) {
    const byName = await db
      .prepare('SELECT * FROM ar_customers WHERE business_id = ? AND LOWER(name) = LOWER(?) LIMIT 1')
      .bind(businessId, cleanName)
      .first<ArCustomerRecord>()
      .catch(() => null);
    if (byName) return byName;
  }
  if (cleanPhone) {
    const byPhone = await db
      .prepare('SELECT * FROM ar_customers WHERE business_id = ? AND phone = ? LIMIT 1')
      .bind(businessId, cleanPhone)
      .first<ArCustomerRecord>()
      .catch(() => null);
    if (byPhone) return byPhone;
  }
  return null;
}

async function loadCustomerOpenArBalanceMinor(
  db: Env['DB'],
  businessId: string,
  customerId: string
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(balance_minor), 0) AS open_minor
       FROM ar_invoices
       WHERE business_id = ? AND customer_id = ? AND status IN ('OPEN', 'PARTIAL')`
    )
    .bind(businessId, customerId)
    .first<{ open_minor: number }>()
    .catch(() => ({ open_minor: 0 }));
  return Math.max(0, cleanIntMinor(row?.open_minor));
}

export async function assertPosCreditLimitAllowed(
  db: Env['DB'],
  opts: {
    businessId: string;
    branchId?: string;
    customerId?: string | null;
    customerName?: string | null;
    customerPhone?: string | null;
    newCreditAmountMinor: number;
    extraOpenExposureMinor?: number;
    asOfDate?: string;
    actorUid?: string;
    actorName?: string | null;
    actorRole?: string | null;
    throwOnBlock?: boolean;
  }
): Promise<{
  matched: boolean;
  customer: ArCustomerRecord | null;
  evaluation: ReturnType<typeof evaluateCustomerCreditLimit> | null;
}> {
  const customer = await findCustomerForPosOrAr(db, opts.businessId, {
    customerId: opts.customerId,
    customerName: opts.customerName,
    customerPhone: opts.customerPhone,
  });
  if (!customer) {
    return { matched: false, customer: null, evaluation: null };
  }

  const openArMinor = await loadCustomerOpenArBalanceMinor(db, opts.businessId, customer.id);
  let posDeniMinor = Math.max(0, cleanIntMinor(opts.extraOpenExposureMinor));

  if (posDeniMinor === 0 && customer.name) {
    // Include unpaid normalized POS Deni exposure if vendor_sales rows exist for this customer
    const posRow = await db
      .prepare(
        `SELECT COALESCE(SUM(MAX(0, total_minor - credit_paid_amount_minor)), 0) AS pos_open_minor
         FROM vendor_sales
         WHERE business_id = ?
           AND payment_method = 'credit'
           AND paid = 0
           AND rcpt_ty_cd != 'R'
           AND deleted_at IS NULL
           AND LOWER(COALESCE(customer_name, '')) = LOWER(?)`
      )
      .bind(opts.businessId, customer.name)
      .first<{ pos_open_minor: number }>()
      .catch(() => ({ pos_open_minor: 0 }));
    posDeniMinor = Math.max(0, cleanIntMinor(posRow?.pos_open_minor));
  }

  const evaluation = evaluateCustomerCreditLimit({
    customer,
    currentOpenBalanceMinor: openArMinor + posDeniMinor,
    pendingChargeMinor: opts.newCreditAmountMinor,
  });

  if (!evaluation.allowed) {
    if (opts.actorUid) {
      await enforceRules({
        db,
        businessId: opts.businessId,
        branchId: opts.branchId || 'main',
        flow: 'pos_credit_limit',
        asOfDate: opts.asOfDate || new Date().toISOString().slice(0, 10),
        actorUid: opts.actorUid,
        actorName: opts.actorName || opts.actorUid,
        actorRole: opts.actorRole || 'cashier',
        metrics: {
          credit_excess_minor: evaluation.excess_minor,
          customer_blocked: customer.status !== 'ACTIVE' ? 1 : 0,
        },
        entityType: 'ar_customer',
        entityId: customer.id,
        summary: evaluation.reason || `Credit limit exceeded for ${customer.name}`,
        amountMinor: opts.newCreditAmountMinor,
      }).catch(() => undefined);
    }

    if (opts.throwOnBlock !== false) {
      throw new GuardError(
        409,
        evaluation.code,
        evaluation.reason || 'Customer credit limit exceeded.'
      );
    }
  }

  return { matched: true, customer, evaluation };
}

export async function applyArWriteOffApprovalDecision(
  db: Env['DB'],
  opts: {
    businessId: string;
    writeOffId: string;
    nextStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
    actorUid: string;
    nowIso: string;
    coa?: readonly CoaAccountPostable[];
  }
): Promise<{ posted_journal_id: string | null }> {
  if (opts.nextStatus === 'REJECTED') {
    await db
      .prepare(
        `UPDATE ar_write_offs
         SET approval_status = 'REJECTED', approved_by_uid = ?, updated_at = ?
         WHERE business_id = ? AND id = ?`
      )
      .bind(opts.actorUid, opts.nowIso, opts.businessId, opts.writeOffId)
      .run();
    return { posted_journal_id: null };
  }

  if (opts.nextStatus !== 'APPROVED') {
    return { posted_journal_id: null };
  }

  const writeOff = await db
    .prepare('SELECT * FROM ar_write_offs WHERE business_id = ? AND id = ? LIMIT 1')
    .bind(opts.businessId, opts.writeOffId)
    .first<ArWriteOffRecord>();

  if (!writeOff) {
    throw new GuardError(404, 'WRITE_OFF_NOT_FOUND', `AR Write-Off ${opts.writeOffId} not found.`);
  }
  if (writeOff.approval_status === 'APPROVED' && writeOff.journal_id) {
    return { posted_journal_id: writeOff.journal_id };
  }
  if (writeOff.requested_by_uid === opts.actorUid) {
    throw new GuardError(
      403,
      'SELF_APPROVAL_FORBIDDEN',
      'AR write-offs cannot be approved by the requester (maker-checker enforced).'
    );
  }

  const [invoice, customer, coa] = await Promise.all([
    db
      .prepare('SELECT * FROM ar_invoices WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(opts.businessId, writeOff.invoice_id)
      .first<ArInvoiceRecord>(),
    db
      .prepare('SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(opts.businessId, writeOff.customer_id)
      .first<ArCustomerRecord>(),
    opts.coa ? Promise.resolve([...opts.coa]) : ensureBusinessCoa(db, opts.businessId),
  ]);

  if (!invoice) {
    throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Target AR invoice not found for write-off.');
  }
  if (cleanIntMinor(writeOff.amount_minor) > cleanIntMinor(invoice.balance_minor)) {
    throw new GuardError(
      409,
      'WRITE_OFF_EXCEEDS_BALANCE',
      `Write-off (${writeOff.amount_minor} minor) exceeds current invoice balance (${invoice.balance_minor} minor).`
    );
  }

  const receivableCode = resolveReceivableAccountCode(coa, writeOff.receivable_account_code);
  const newWrittenOffMinor =
    cleanIntMinor(invoice.written_off_minor) + cleanIntMinor(writeOff.amount_minor);
  const nextInvState = computeInvoiceBalanceAndStatus({
    total_minor: invoice.total_minor,
    paid_minor: invoice.paid_minor,
    credited_minor: invoice.credited_minor,
    debited_minor: invoice.debited_minor,
    written_off_minor: newWrittenOffMinor,
  });

  const journalInput = buildArWriteOffJournalInput({
    business_id: opts.businessId,
    legal_entity_id: writeOff.legal_entity_id || invoice.legal_entity_id || undefined,
    branch_id: writeOff.branch_id || invoice.branch_id || 'main',
    write_off_id: writeOff.id,
    write_off_date: writeOff.write_off_date,
    customer_id: writeOff.customer_id,
    customer_name: customer?.name || writeOff.customer_id,
    invoice_no: invoice.invoice_no,
    expense_or_allowance_account_code: writeOff.expense_or_allowance_account_code || '5250',
    receivable_account_code: receivableCode,
    amount_minor: writeOff.amount_minor,
    reason: writeOff.reason,
    created_by: opts.actorUid,
    created_at: opts.nowIso,
  });

  const extraStatements: D1Statement[] = [
    db
      .prepare(
        `UPDATE ar_invoices
         SET written_off_minor = ?, balance_minor = ?, status = ?, updated_at = ?
         WHERE business_id = ? AND id = ?`
      )
      .bind(
        newWrittenOffMinor,
        nextInvState.balance_minor,
        nextInvState.status,
        opts.nowIso,
        opts.businessId,
        invoice.id
      ),
    db
      .prepare(
        `UPDATE ar_write_offs
         SET approval_status = 'APPROVED', approved_by_uid = ?, journal_id = ?, updated_at = ?
         WHERE business_id = ? AND id = ?`
      )
      .bind(opts.actorUid, journalInput.id!, opts.nowIso, opts.businessId, writeOff.id),
  ];

  const posted = await postJournal(db, journalInput, `arwo_${writeOff.id}`, {
    coa,
    extraStatements,
  });

  return { posted_journal_id: posted.entry.id };
}

export async function resolveArSourceDocument(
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
  if (sourceType === 'AR_INVOICE') {
    const [inv, lines] = await Promise.all([
      db
        .prepare('SELECT * FROM ar_invoices WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, sourceId)
        .first<Record<string, unknown>>()
        .catch(() => null),
      db
        .prepare(
          'SELECT * FROM ar_invoice_lines WHERE business_id = ? AND invoice_id = ? ORDER BY line_no ASC LIMIT 50'
        )
        .bind(businessId, sourceId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
    ]);
    if (inv) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'ar_invoice',
        document: inv,
        lines: lines.results || [],
      };
    }
  }
  if (sourceType === 'AR_RECEIPT') {
    const [rcpt, allocs] = await Promise.all([
      db
        .prepare('SELECT * FROM ar_receipts WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, sourceId)
        .first<Record<string, unknown>>()
        .catch(() => null),
      db
        .prepare('SELECT * FROM ar_receipt_allocations WHERE business_id = ? AND receipt_id = ? LIMIT 50')
        .bind(businessId, sourceId)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] })),
    ]);
    if (rcpt) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'ar_receipt',
        document: rcpt,
        lines: allocs.results || [],
      };
    }
  }
  if (sourceType === 'CREDIT_NOTE' || sourceType === 'DEBIT_NOTE') {
    const note = await db
      .prepare('SELECT * FROM ar_notes WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, sourceId)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (note) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'ar_note',
        document: note,
      };
    }
  }
  if (sourceType === 'AR_WRITE_OFF') {
    const wo = await db
      .prepare('SELECT * FROM ar_write_offs WHERE business_id = ? AND id = ? LIMIT 1')
      .bind(businessId, sourceId)
      .first<Record<string, unknown>>()
      .catch(() => null);
    if (wo) {
      return {
        source_type: sourceType,
        source_id: sourceId,
        document_kind: 'ar_write_off',
        document: wo,
      };
    }
  }
  return null;
}

export const customerLedgerModule: WorkerModule = {
  name: 'customer_ledger',
  register(router) {
    // 1. Customers & Credit Limits
    router.get('/api/v2/ar/customers', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const [custRes, balRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM ar_customers
           WHERE business_id = ?
           ORDER BY name ASC
           LIMIT 200`
        )
          .bind(businessId)
          .all<ArCustomerRecord>(),
        env.DB.prepare(
          `SELECT customer_id, COALESCE(SUM(balance_minor), 0) AS open_minor
           FROM ar_invoices
           WHERE business_id = ? AND status IN ('OPEN', 'PARTIAL')
           GROUP BY customer_id
           LIMIT 200`
        )
          .bind(businessId)
          .all<{ customer_id: string; open_minor: number }>(),
      ]);

      const balMap = new Map<string, number>();
      for (const b of balRes.results || []) {
        balMap.set(b.customer_id, Math.max(0, cleanIntMinor(b.open_minor)));
      }

      const customers = (custRes.results || []).map((c) => {
        const openMinor = balMap.get(c.id) || 0;
        const limitMinor = Math.max(0, cleanIntMinor(c.credit_limit_minor));
        const enforced =
          c.credit_limit_enforced === true || Number(c.credit_limit_enforced) !== 0;
        return {
          ...c,
          open_balance_minor: openMinor,
          available_credit_minor: enforced ? Math.max(0, limitMinor - openMinor) : null,
        };
      });

      return jsonResponse({ ok: true, business_id: businessId, customers });
    });

    router.post('/api/v2/ar/customers', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const name = cleanText(body.name, 120);
      if (!name) {
        throw new GuardError(400, 'MISSING_NAME', 'Customer name is required.');
      }
      const statusRaw = String(body.status || 'ACTIVE').trim().toUpperCase() as ArCustomerStatus;
      if (!['ACTIVE', 'ON_HOLD', 'BLOCKED'].includes(statusRaw)) {
        throw new GuardError(400, 'INVALID_STATUS', 'status must be ACTIVE, ON_HOLD, or BLOCKED.');
      }

      const creditLimitMinor = Math.max(0, cleanIntMinor(body.credit_limit_minor));
      const creditLimitEnforced =
        body.credit_limit_enforced === false || body.credit_limit_enforced === 0 ? 0 : 1;
      const paymentTermsDays = Math.max(0, Math.min(365, cleanIntMinor(body.payment_terms_days ?? 30)));
      const coa = await ensureBusinessCoa(env.DB, businessId);
      let receivableCode: string;
      try {
        receivableCode = resolveReceivableAccountCode(
          coa,
          cleanText(body.receivable_account_code, 16)
        );
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const customerId = cleanText(body.id, 64) || nextId('arcust');
      const nowIso = new Date().toISOString();
      const customer: ArCustomerRecord = {
        id: customerId,
        business_id: businessId,
        branch_id: branchId,
        name,
        phone: cleanText(body.phone, 32),
        email: cleanText(body.email, 120),
        kra_pin: cleanText(body.kra_pin, 24)?.toUpperCase() || null,
        credit_limit_minor: creditLimitMinor,
        credit_limit_enforced: creditLimitEnforced,
        payment_terms_days: paymentTermsDays,
        receivable_account_code: receivableCode,
        status: statusRaw,
        notes: cleanText(body.notes, 200),
        rev: 1,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, customer };
      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO ar_customers (
            id, business_id, branch_id, name, phone, email, kra_pin, credit_limit_minor,
            credit_limit_enforced, payment_terms_days, receivable_account_code, status,
            notes, rev, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            branch_id = excluded.branch_id,
            name = excluded.name,
            phone = excluded.phone,
            email = excluded.email,
            kra_pin = excluded.kra_pin,
            credit_limit_minor = excluded.credit_limit_minor,
            credit_limit_enforced = excluded.credit_limit_enforced,
            payment_terms_days = excluded.payment_terms_days,
            receivable_account_code = excluded.receivable_account_code,
            status = excluded.status,
            notes = excluded.notes,
            rev = ar_customers.rev + 1,
            updated_at = excluded.updated_at`
        ).bind(
          customer.id,
          businessId,
          branchId,
          customer.name,
          customer.phone,
          customer.email,
          customer.kra_pin,
          customer.credit_limit_minor,
          creditLimitEnforced,
          customer.payment_terms_days,
          customer.receivable_account_code,
          customer.status,
          customer.notes,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'ar_customers', customer.id, payload, nowIso),
      ];
      await runBatches(env.DB, stmts);
      return jsonResponse(payload, 201);
    });

    // 2. POS Credit Limit Preflight Check
    router.post('/api/v2/ar/credit-check', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);

      const res = await assertPosCreditLimitAllowed(env.DB, {
        businessId,
        branchId,
        customerId: cleanText(body.customer_id, 64),
        customerName: cleanText(body.customer_name, 120),
        customerPhone: cleanText(body.customer_phone, 32),
        newCreditAmountMinor: Math.max(0, cleanIntMinor(body.amount_minor)),
        extraOpenExposureMinor: Math.max(0, cleanIntMinor(body.extra_open_exposure_minor)),
        asOfDate: cleanText(body.as_of_date, 10) || new Date().toISOString().slice(0, 10),
        throwOnBlock: false,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        matched: res.matched,
        customer: res.customer,
        evaluation: res.evaluation,
      });
    });

    // 3. Non-till Credit Sales Invoices
    router.get('/api/v2/ar/invoices', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const res = customerId
        ? await env.DB.prepare(
            `SELECT i.*, c.name AS customer_name
             FROM ar_invoices i
             LEFT JOIN ar_customers c ON c.business_id = i.business_id AND c.id = i.customer_id
             WHERE i.business_id = ? AND i.customer_id = ?
             ORDER BY i.invoice_date DESC, i.created_at DESC
             LIMIT 150`
          )
            .bind(businessId, customerId)
            .all<ArInvoiceRecord>()
        : await env.DB.prepare(
            `SELECT i.*, c.name AS customer_name
             FROM ar_invoices i
             LEFT JOIN ar_customers c ON c.business_id = i.business_id AND c.id = i.customer_id
             WHERE i.business_id = ?
             ORDER BY i.invoice_date DESC, i.created_at DESC
             LIMIT 150`
          )
            .bind(businessId)
            .all<ArInvoiceRecord>();

      return jsonResponse({ ok: true, business_id: businessId, invoices: res.results || [] });
    });

    router.post('/api/v2/ar/invoices', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) {
        throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      }

      const [customer, coa, taxRules] = await Promise.all([
        env.DB.prepare('SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, customerId)
          .first<ArCustomerRecord>(),
        ensureBusinessCoa(env.DB, businessId),
        loadTaxRateRules(env.DB),
      ]);
      if (!customer) {
        throw new GuardError(404, 'CUSTOMER_NOT_FOUND', `Customer '${customerId}' not found.`);
      }

      const invoiceDate =
        cleanText(body.invoice_date, 10) || new Date().toISOString().slice(0, 10);
      const dueDate =
        cleanText(body.due_date, 10) ||
        addDaysIso(invoiceDate, Math.max(0, cleanIntMinor(customer.payment_terms_days || 30)));
      const rawLines = Array.isArray(body.lines) ? (body.lines as ArInvoiceLineInput[]) : [];

      let totals: ReturnType<typeof calculateArDocumentTotalsMinor>;
      let receivableCode: string;
      try {
        totals = calculateArDocumentTotalsMinor({
          lines: rawLines,
          taxRules,
          asOfDate: invoiceDate,
        });
        receivableCode = resolveReceivableAccountCode(
          coa,
          cleanText(body.receivable_account_code, 16) || customer.receivable_account_code
        );
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      // Enforce customer credit limit on non-till AR credit invoices too
      await assertPosCreditLimitAllowed(env.DB, {
        businessId,
        branchId,
        customerId: customer.id,
        newCreditAmountMinor: totals.total_minor,
        asOfDate: invoiceDate,
        actorUid: ctx.staff_id || ctx.uid,
        actorName: ctx.username,
        actorRole: ctx.role,
        throwOnBlock: true,
      });

      const revenueCode = cleanText(body.revenue_account_code, 16) || '4010';
      const invoiceId = nextId('arinv');
      const invoiceNo =
        cleanText(body.invoice_no, 48) ||
        `INV-${invoiceDate.replace(/-/g, '')}-${invoiceId.slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;

      let journalInput;
      try {
        journalInput = buildArInvoiceJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          invoice_id: invoiceId,
          invoice_no: invoiceNo,
          invoice_date: invoiceDate,
          customer_id: customer.id,
          customer_name: customer.name,
          receivable_account_code: receivableCode,
          revenue_account_code: revenueCode,
          subtotal_minor: totals.subtotal_minor,
          tax_minor: totals.tax_minor,
          total_minor: totals.total_minor,
          currency: (cleanText(body.currency, 8) as ErpCurrencyCode) || 'KES',
          created_by: actorUid,
          created_at: nowIso,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const invoice: ArInvoiceRecord = {
        id: invoiceId,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        customer_id: customer.id,
        customer_name: customer.name,
        invoice_no: invoiceNo,
        invoice_date: invoiceDate,
        due_date: dueDate,
        currency: (cleanText(body.currency, 8) as ErpCurrencyCode) || 'KES',
        fx_rate: 1,
        receivable_account_code: receivableCode,
        revenue_account_code: revenueCode,
        subtotal_minor: totals.subtotal_minor,
        tax_minor: totals.tax_minor,
        total_minor: totals.total_minor,
        paid_minor: 0,
        credited_minor: 0,
        debited_minor: 0,
        written_off_minor: 0,
        balance_minor: totals.total_minor,
        status: 'OPEN',
        source_kind: 'AR_INVOICE',
        source_sale_id: null,
        journal_id: journalInput.id!,
        idempotency_key: idempotencyKey,
        notes: cleanText(body.notes, 200),
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = {
        ok: true,
        business_id: businessId,
        invoice,
        lines: totals.lines,
        journal_id: journalInput.id!,
      };

      const extraStatements: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO ar_invoices (
            id, business_id, legal_entity_id, branch_id, customer_id, invoice_no,
            invoice_date, due_date, currency, fx_rate, receivable_account_code,
            revenue_account_code, subtotal_minor, tax_minor, total_minor,
            paid_minor, credited_minor, debited_minor, written_off_minor, balance_minor,
            status, source_kind, source_sale_id, journal_id, idempotency_key,
            notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, 'OPEN', 'AR_INVOICE', NULL, ?, ?, ?, ?, ?, ?)`
        ).bind(
          invoice.id,
          businessId,
          legalEntityId ?? null,
          branchId,
          customer.id,
          invoiceNo,
          invoiceDate,
          dueDate,
          invoice.currency,
          1,
          receivableCode,
          revenueCode,
          totals.subtotal_minor,
          totals.tax_minor,
          totals.total_minor,
          totals.total_minor,
          journalInput.id!,
          idempotencyKey,
          invoice.notes ?? null,
          actorUid,
          nowIso,
          nowIso
        ),
        ...totals.lines.map((ln) =>
          env.DB.prepare(
            `INSERT INTO ar_invoice_lines (
              id, business_id, invoice_id, branch_id, line_no, description, sku_id,
              qty, unit_price_minor, tax_ty_cd, tax_inclusive, rate_bps,
              taxable_minor, tax_minor, total_minor
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            nextId('aril'),
            businessId,
            invoice.id,
            branchId,
            ln.line_no,
            ln.description,
            ln.sku_id,
            ln.qty,
            ln.unit_price_minor,
            ln.tax_ty_cd,
            ln.tax_inclusive ? 1 : 0,
            ln.rate_bps,
            ln.taxable_minor,
            ln.tax_minor,
            ln.total_minor
          )
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'ar_invoices', invoice.id, payload, nowIso),
      ];

      await postJournal(env.DB, journalInput, `arinv_${idempotencyKey}`, {
        coa,
        extraStatements,
      });

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'AR_INVOICE_POSTED',
        entityType: 'ar_invoice',
        entityId: invoice.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          invoice_no: invoiceNo,
          customer_id: customer.id,
          total_minor: totals.total_minor,
          journal_id: journalInput.id!,
        },
        createdAt: nowIso,
      });

      return jsonResponse(payload, 201);
    });

    // 4. Customer Receipts with Invoice Allocations
    router.get('/api/v2/ar/receipts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const res = customerId
        ? await env.DB.prepare(
            `SELECT r.*, c.name AS customer_name
             FROM ar_receipts r
             LEFT JOIN ar_customers c ON c.business_id = r.business_id AND c.id = r.customer_id
             WHERE r.business_id = ? AND r.customer_id = ?
             ORDER BY r.receipt_date DESC, r.created_at DESC
             LIMIT 150`
          )
            .bind(businessId, customerId)
            .all<ArReceiptRecord>()
        : await env.DB.prepare(
            `SELECT r.*, c.name AS customer_name
             FROM ar_receipts r
             LEFT JOIN ar_customers c ON c.business_id = r.business_id AND c.id = r.customer_id
             WHERE r.business_id = ?
             ORDER BY r.receipt_date DESC, r.created_at DESC
             LIMIT 150`
          )
            .bind(businessId)
            .all<ArReceiptRecord>();

      return jsonResponse({ ok: true, business_id: businessId, receipts: res.results || [] });
    });

    router.post('/api/v2/ar/receipts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      const amountMinor = cleanIntMinor(body.amount_minor);
      if (!customerId || amountMinor <= 0) {
        throw new GuardError(
          400,
          'INVALID_RECEIPT',
          'customer_id and positive integer amount_minor are required.'
        );
      }

      const allocations = Array.isArray(body.allocations)
        ? (body.allocations as ArReceiptAllocationInput[])
        : [];
      const invIds = allocations.map((a) => cleanText(a.invoice_id, 64)).filter(Boolean) as string[];

      const [customer, coa, invRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, customerId)
          .first<ArCustomerRecord>(),
        ensureBusinessCoa(env.DB, businessId),
        invIds.length > 0
          ? env.DB.prepare(
              `SELECT * FROM ar_invoices
               WHERE business_id = ? AND customer_id = ?
                 AND id IN (${invIds.map(() => '?').join(', ')})
               LIMIT 50`
            )
              .bind(businessId, customerId, ...invIds)
              .all<ArInvoiceRecord>()
          : Promise.resolve({ results: [] as ArInvoiceRecord[] }),
      ]);

      if (!customer) {
        throw new GuardError(404, 'CUSTOMER_NOT_FOUND', `Customer '${customerId}' not found.`);
      }

      const invoicesById = new Map<string, ArInvoiceRecord>(
        (invRes.results || []).map((i) => [i.id, i])
      );

      let allocResult: ReturnType<typeof validateReceiptAllocations>;
      let receivableCode: string;
      let journalInput;
      const receiptDate =
        cleanText(body.receipt_date, 10) || new Date().toISOString().slice(0, 10);
      const paymentMethod = cleanText(body.payment_method, 32) || 'mpesa';
      const cashCode =
        cleanText(body.cash_account_code, 16) || resolveCashAccountForPaymentMethod(paymentMethod);
      const receiptId = nextId('arrcpt');
      const receiptNo =
        cleanText(body.receipt_no, 48) ||
        `RCPT-${receiptDate.replace(/-/g, '')}-${receiptId.slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;

      try {
        allocResult = validateReceiptAllocations({
          receiptAmountMinor: amountMinor,
          customerId: customer.id,
          allocations,
          invoicesById,
        });
        receivableCode = resolveReceivableAccountCode(
          coa,
          cleanText(body.receivable_account_code, 16) || customer.receivable_account_code
        );
        journalInput = buildArReceiptJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          receipt_id: receiptId,
          receipt_no: receiptNo,
          receipt_date: receiptDate,
          customer_id: customer.id,
          customer_name: customer.name,
          cash_account_code: cashCode,
          receivable_account_code: receivableCode,
          amount_minor: amountMinor,
          payment_method: paymentMethod,
          created_by: actorUid,
          created_at: nowIso,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const receipt: ArReceiptRecord = {
        id: receiptId,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        customer_id: customer.id,
        customer_name: customer.name,
        receipt_no: receiptNo,
        receipt_date: receiptDate,
        payment_method: paymentMethod,
        payment_reference: cleanText(body.payment_reference, 64),
        cash_account_code: cashCode,
        receivable_account_code: receivableCode,
        amount_minor: amountMinor,
        allocated_minor: allocResult.allocated_minor,
        unallocated_minor: allocResult.unallocated_minor,
        journal_id: journalInput.id!,
        idempotency_key: idempotencyKey,
        notes: cleanText(body.notes, 200),
        created_by: actorUid,
        created_at: nowIso,
      };

      const payload = {
        ok: true,
        business_id: businessId,
        receipt,
        allocations: allocResult.normalized,
        journal_id: journalInput.id!,
      };

      const extraStatements: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO ar_receipts (
            id, business_id, legal_entity_id, branch_id, customer_id, receipt_no,
            receipt_date, payment_method, payment_reference, cash_account_code,
            receivable_account_code, amount_minor, allocated_minor, unallocated_minor,
            journal_id, idempotency_key, notes, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          receipt.id,
          businessId,
          legalEntityId ?? null,
          branchId,
          customer.id,
          receiptNo,
          receiptDate,
          paymentMethod,
          receipt.payment_reference,
          cashCode,
          receivableCode,
          amountMinor,
          allocResult.allocated_minor,
          allocResult.unallocated_minor,
          journalInput.id!,
          idempotencyKey,
          receipt.notes,
          actorUid,
          nowIso
        ),
        ...allocResult.normalized.flatMap((a) => [
          env.DB.prepare(
            `INSERT INTO ar_receipt_allocations (
              id, business_id, receipt_id, invoice_id, amount_minor, created_at
            ) VALUES (?, ?, ?, ?, ?, ?)`
          ).bind(nextId('aralloc'), businessId, receipt.id, a.invoice_id, a.amount_minor, nowIso),
          env.DB.prepare(
            `UPDATE ar_invoices
             SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(a.new_paid_minor, a.new_balance_minor, a.new_status, nowIso, businessId, a.invoice_id),
        ]),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'ar_receipts', receipt.id, payload, nowIso),
      ];

      await postJournal(env.DB, journalInput, `arrcpt_${idempotencyKey}`, {
        coa,
        extraStatements,
      });

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'AR_RECEIPT_POSTED',
        entityType: 'ar_receipt',
        entityId: receipt.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          receipt_no: receiptNo,
          customer_id: customer.id,
          amount_minor: amountMinor,
          allocated_minor: allocResult.allocated_minor,
          journal_id: journalInput.id!,
        },
        createdAt: nowIso,
      });

      return jsonResponse(payload, 201);
    });

    // 5. Credit & Debit Notes
    router.get('/api/v2/ar/notes', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT n.*, c.name AS customer_name
         FROM ar_notes n
         LEFT JOIN ar_customers c ON c.business_id = n.business_id AND c.id = n.customer_id
         WHERE n.business_id = ?
         ORDER BY n.note_date DESC, n.created_at DESC
         LIMIT 150`
      )
        .bind(businessId)
        .all<ArNoteRecord>();
      return jsonResponse({ ok: true, business_id: businessId, notes: res.results || [] });
    });

    router.post('/api/v2/ar/notes', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      const noteType = String(body.note_type || '').trim().toUpperCase() as ArNoteType;
      const reason = cleanText(body.reason, 200);
      const amountMinor = cleanIntMinor(body.amount_minor);
      if (!customerId || !['CREDIT_NOTE', 'DEBIT_NOTE'].includes(noteType) || !reason || amountMinor <= 0) {
        throw new GuardError(
          400,
          'INVALID_NOTE',
          'customer_id, note_type (CREDIT_NOTE|DEBIT_NOTE), reason, and positive amount_minor are required.'
        );
      }

      const invoiceId = cleanText(body.invoice_id, 64);
      const [customer, linkedInvoice, coa, taxRules] = await Promise.all([
        env.DB.prepare('SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, customerId)
          .first<ArCustomerRecord>(),
        invoiceId
          ? env.DB.prepare('SELECT * FROM ar_invoices WHERE business_id = ? AND id = ? LIMIT 1')
              .bind(businessId, invoiceId)
              .first<ArInvoiceRecord>()
          : Promise.resolve(null),
        ensureBusinessCoa(env.DB, businessId),
        loadTaxRateRules(env.DB),
      ]);

      if (!customer) {
        throw new GuardError(404, 'CUSTOMER_NOT_FOUND', `Customer '${customerId}' not found.`);
      }
      if (invoiceId && (!linkedInvoice || linkedInvoice.customer_id !== customer.id)) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Linked AR invoice not found for customer.');
      }

      const noteDate = cleanText(body.note_date, 10) || new Date().toISOString().slice(0, 10);
      const taxTyCd = cleanText(body.tax_ty_cd, 4)?.toUpperCase() || 'B';
      const taxInclusive = body.tax_inclusive !== false;
      const defaultAccount = noteType === 'CREDIT_NOTE' ? '4030' : '4010';
      const accountCode = cleanText(body.account_code, 16) || defaultAccount;
      const noteId = nextId(noteType === 'CREDIT_NOTE' ? 'arcn' : 'ardn');
      const noteNo =
        cleanText(body.note_no, 48) ||
        `${noteType === 'CREDIT_NOTE' ? 'CN' : 'DN'}-${noteDate.replace(/-/g, '')}-${noteId.slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;

      let taxBreakdown;
      let receivableCode: string;
      let journalInput;

      try {
        taxBreakdown = calculateSingleTaxBreakdownMinor({
          amountMinor,
          taxTyCd,
          taxInclusive,
          taxRules,
          asOfDate: noteDate,
        });
        receivableCode = resolveReceivableAccountCode(
          coa,
          cleanText(body.receivable_account_code, 16) || customer.receivable_account_code
        );

        if (noteType === 'CREDIT_NOTE' && linkedInvoice && taxBreakdown.total_minor > cleanIntMinor(linkedInvoice.balance_minor)) {
          throw new CustomerLedgerDomainError(
            'CREDIT_EXCEEDS_INVOICE',
            `Credit note (${taxBreakdown.total_minor} minor) exceeds linked invoice balance (${linkedInvoice.balance_minor} minor).`,
            409
          );
        }

        journalInput =
          noteType === 'CREDIT_NOTE'
            ? buildArCreditNoteJournalInput({
                business_id: businessId,
                legal_entity_id: legalEntityId,
                branch_id: branchId,
                note_id: noteId,
                note_no: noteNo,
                note_date: noteDate,
                customer_id: customer.id,
                customer_name: customer.name,
                contra_revenue_account_code: accountCode,
                receivable_account_code: receivableCode,
                subtotal_minor: taxBreakdown.subtotal_minor,
                tax_minor: taxBreakdown.tax_minor,
                total_minor: taxBreakdown.total_minor,
                reason,
                created_by: actorUid,
                created_at: nowIso,
              })
            : buildArDebitNoteJournalInput({
                business_id: businessId,
                legal_entity_id: legalEntityId,
                branch_id: branchId,
                note_id: noteId,
                note_no: noteNo,
                note_date: noteDate,
                customer_id: customer.id,
                customer_name: customer.name,
                revenue_account_code: accountCode,
                receivable_account_code: receivableCode,
                subtotal_minor: taxBreakdown.subtotal_minor,
                tax_minor: taxBreakdown.tax_minor,
                total_minor: taxBreakdown.total_minor,
                reason,
                created_by: actorUid,
                created_at: nowIso,
              });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const note: ArNoteRecord = {
        id: noteId,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        customer_id: customer.id,
        customer_name: customer.name,
        invoice_id: linkedInvoice?.id ?? null,
        note_type: noteType,
        note_no: noteNo,
        note_date: noteDate,
        account_code: accountCode,
        receivable_account_code: receivableCode,
        tax_ty_cd: taxTyCd,
        tax_inclusive: taxInclusive ? 1 : 0,
        subtotal_minor: taxBreakdown.subtotal_minor,
        tax_minor: taxBreakdown.tax_minor,
        total_minor: taxBreakdown.total_minor,
        reason,
        journal_id: journalInput.id!,
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, note, journal_id: journalInput.id! };
      const extraStatements: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO ar_notes (
            id, business_id, legal_entity_id, branch_id, customer_id, invoice_id,
            note_type, note_no, note_date, account_code, receivable_account_code,
            tax_ty_cd, tax_inclusive, subtotal_minor, tax_minor, total_minor,
            reason, journal_id, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          note.id,
          businessId,
          legalEntityId ?? null,
          branchId,
          customer.id,
          note.invoice_id,
          noteType,
          noteNo,
          noteDate,
          accountCode,
          receivableCode,
          taxTyCd,
          taxInclusive ? 1 : 0,
          taxBreakdown.subtotal_minor,
          taxBreakdown.tax_minor,
          taxBreakdown.total_minor,
          reason,
          journalInput.id!,
          idempotencyKey,
          actorUid,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'ar_notes', note.id, payload, nowIso),
      ];

      if (linkedInvoice) {
        const nextCredited =
          noteType === 'CREDIT_NOTE'
            ? cleanIntMinor(linkedInvoice.credited_minor) + taxBreakdown.total_minor
            : cleanIntMinor(linkedInvoice.credited_minor);
        const nextDebited =
          noteType === 'DEBIT_NOTE'
            ? cleanIntMinor(linkedInvoice.debited_minor) + taxBreakdown.total_minor
            : cleanIntMinor(linkedInvoice.debited_minor);
        const nextInvState = computeInvoiceBalanceAndStatus({
          total_minor: linkedInvoice.total_minor,
          paid_minor: linkedInvoice.paid_minor,
          credited_minor: nextCredited,
          debited_minor: nextDebited,
          written_off_minor: linkedInvoice.written_off_minor,
        });
        extraStatements.push(
          env.DB.prepare(
            `UPDATE ar_invoices
             SET credited_minor = ?, debited_minor = ?, balance_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(
            nextCredited,
            nextDebited,
            nextInvState.balance_minor,
            nextInvState.status,
            nowIso,
            businessId,
            linkedInvoice.id
          )
        );
      }

      await postJournal(env.DB, journalInput, `arnote_${idempotencyKey}`, {
        coa,
        extraStatements,
      });

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: noteType === 'CREDIT_NOTE' ? 'AR_CREDIT_NOTE_POSTED' : 'AR_DEBIT_NOTE_POSTED',
        entityType: 'ar_note',
        entityId: note.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          note_no: noteNo,
          customer_id: customer.id,
          total_minor: taxBreakdown.total_minor,
          journal_id: journalInput.id!,
        },
        createdAt: nowIso,
      });

      return jsonResponse(payload, 201);
    });

    // 6. Write-Offs through Maker-Checker Approval Flow
    router.get('/api/v2/ar/write-offs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const res = await env.DB.prepare(
        `SELECT w.*, c.name AS customer_name, i.invoice_no
         FROM ar_write_offs w
         LEFT JOIN ar_customers c ON c.business_id = w.business_id AND c.id = w.customer_id
         LEFT JOIN ar_invoices i ON i.business_id = w.business_id AND i.id = w.invoice_id
         WHERE w.business_id = ?
         ORDER BY w.created_at DESC
         LIMIT 100`
      )
        .bind(businessId)
        .all<ArWriteOffRecord>();

      return jsonResponse({ ok: true, business_id: businessId, write_offs: res.results || [] });
    });

    router.post('/api/v2/ar/write-offs', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const invoiceId = cleanText(body.invoice_id, 64);
      const amountMinor = cleanIntMinor(body.amount_minor);
      const reason = cleanText(body.reason, 200);
      if (!invoiceId || amountMinor <= 0 || !reason) {
        throw new GuardError(
          400,
          'INVALID_WRITE_OFF',
          'invoice_id, positive amount_minor, and reason are required.'
        );
      }

      const [invoice, coa] = await Promise.all([
        env.DB.prepare('SELECT * FROM ar_invoices WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, invoiceId)
          .first<ArInvoiceRecord>(),
        ensureBusinessCoa(env.DB, businessId),
      ]);
      if (!invoice) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', 'Target invoice not found.');
      }
      if (amountMinor > cleanIntMinor(invoice.balance_minor)) {
        throw new GuardError(
          409,
          'WRITE_OFF_EXCEEDS_BALANCE',
          `Write-off (${amountMinor} minor) exceeds invoice balance (${invoice.balance_minor} minor).`
        );
      }

      let receivableCode: string;
      try {
        receivableCode = resolveReceivableAccountCode(
          coa,
          cleanText(body.receivable_account_code, 16) || invoice.receivable_account_code
        );
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const customer = await env.DB.prepare(
        'SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, invoice.customer_id)
        .first<ArCustomerRecord>();

      const expenseOrAllowanceCode =
        cleanText(body.expense_or_allowance_account_code, 16) || '5250';
      const writeOffDate =
        cleanText(body.write_off_date, 10) || new Date().toISOString().slice(0, 10);
      const writeOffId = nextId('arwo');
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;

      // Evaluate business_rules (creates an approval row in approvals table)
      const ruleRes = await enforceRules({
        db: env.DB,
        businessId,
        branchId,
        flow: 'ar_write_off',
        asOfDate: writeOffDate,
        actorUid,
        actorName: ctx.username,
        actorRole: ctx.role,
        metrics: { write_off_amount_minor: amountMinor },
        entityType: 'ar_write_off',
        entityId: writeOffId,
        summary: `AR Write-Off ${invoice.invoice_no} (${customer?.name || invoice.customer_id})`,
        amountMinor,
        payload: {
          write_off_id: writeOffId,
          invoice_id: invoice.id,
          invoice_no: invoice.invoice_no,
          customer_id: invoice.customer_id,
          reason,
        },
      });

      let approvalId = ruleRes.approval?.id || null;
      const stmts: D1Statement[] = [];

      if (!approvalId) {
        // Guarantee maker-checker approval flow even if rule is disabled
        approvalId = nextId('apr');
        stmts.push(
          env.DB.prepare(
            `INSERT INTO approvals (
              id, business_id, branch_id, entity_type, entity_id, action_type, rule_id,
              summary, amount_minor, payload_json, requested_by_uid, requested_by_name,
              required_approvals, approvals_json, status, created_at, updated_at
            ) VALUES (?, ?, ?, 'ar_write_off', ?, 'AR_WRITE_OFF', NULL, ?, ?, ?, ?, ?, 1, '[]', 'PENDING', ?, ?)`
          ).bind(
            approvalId,
            businessId,
            branchId,
            writeOffId,
            `AR Write-Off ${invoice.invoice_no} (${customer?.name || invoice.customer_id})`,
            amountMinor,
            JSON.stringify({ write_off_id: writeOffId, invoice_id: invoice.id, reason }),
            actorUid,
            ctx.username,
            nowIso,
            nowIso
          )
        );
      }

      const writeOff: ArWriteOffRecord = {
        id: writeOffId,
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        customer_id: invoice.customer_id,
        customer_name: customer?.name || invoice.customer_id,
        invoice_id: invoice.id,
        invoice_no: invoice.invoice_no,
        write_off_date: writeOffDate,
        amount_minor: amountMinor,
        expense_or_allowance_account_code: expenseOrAllowanceCode,
        receivable_account_code: receivableCode,
        reason,
        approval_status: 'PENDING_APPROVAL',
        approval_id: approvalId,
        journal_id: null,
        idempotency_key: idempotencyKey,
        requested_by_uid: actorUid,
        approved_by_uid: null,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = {
        ok: true,
        business_id: businessId,
        write_off: writeOff,
        approval_id: approvalId,
      };

      stmts.push(
        env.DB.prepare(
          `INSERT INTO ar_write_offs (
            id, business_id, legal_entity_id, branch_id, customer_id, invoice_id,
            write_off_date, amount_minor, expense_or_allowance_account_code,
            receivable_account_code, reason, approval_status, approval_id, journal_id,
            idempotency_key, requested_by_uid, approved_by_uid, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', ?, NULL, ?, ?, NULL, ?, ?)`
        ).bind(
          writeOff.id,
          businessId,
          legalEntityId ?? null,
          branchId,
          writeOff.customer_id,
          writeOff.invoice_id,
          writeOffDate,
          amountMinor,
          expenseOrAllowanceCode,
          receivableCode,
          reason,
          approvalId,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'ar_write_offs', writeOff.id, payload, nowIso)
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(payload, 202);
    });

    // 7. Ageing Report
    router.get('/api/v2/ar/ageing', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const asOfDate =
        cleanText(url.searchParams.get('as_of_date'), 10) || new Date().toISOString().slice(0, 10);

      const [custRes, invRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM ar_customers WHERE business_id = ? LIMIT 200')
          .bind(businessId)
          .all<ArCustomerRecord>(),
        env.DB.prepare(
          `SELECT i.*, c.name AS customer_name
           FROM ar_invoices i
           LEFT JOIN ar_customers c ON c.business_id = i.business_id AND c.id = i.customer_id
           WHERE i.business_id = ? AND i.status IN ('OPEN', 'PARTIAL')
           ORDER BY i.due_date ASC
           LIMIT 500`
        )
          .bind(businessId)
          .all<ArInvoiceRecord>(),
      ]);

      const report = computeArAgeingReport({
        customers: custRes.results || [],
        invoices: invRes.results || [],
        asOfDate,
      });

      return jsonResponse({ ok: true, business_id: businessId, report });
    });

    // 8. Customer Statement
    router.get('/api/v2/ar/customers/:id/statement', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(params.id, 64);
      if (!customerId) {
        throw new GuardError(400, 'MISSING_CUSTOMER_ID', 'Customer id is required.');
      }

      const today = new Date().toISOString().slice(0, 10);
      const fromDate = cleanText(url.searchParams.get('from_date'), 10) || `${today.slice(0, 4)}-01-01`;
      const toDate = cleanText(url.searchParams.get('to_date'), 10) || today;
      const asOfDate = cleanText(url.searchParams.get('as_of_date'), 10) || today;

      const [customer, invRes, rcptRes, allocRes, noteRes, woRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, customerId)
          .first<ArCustomerRecord>(),
        env.DB.prepare(
          `SELECT * FROM ar_invoices
           WHERE business_id = ? AND customer_id = ?
           ORDER BY invoice_date ASC
           LIMIT 250`
        )
          .bind(businessId, customerId)
          .all<ArInvoiceRecord>(),
        env.DB.prepare(
          `SELECT * FROM ar_receipts
           WHERE business_id = ? AND customer_id = ?
           ORDER BY receipt_date ASC
           LIMIT 250`
        )
          .bind(businessId, customerId)
          .all<ArReceiptRecord>(),
        env.DB.prepare(
          `SELECT a.*
           FROM ar_receipt_allocations a
           JOIN ar_receipts r ON r.business_id = a.business_id AND r.id = a.receipt_id
           WHERE a.business_id = ? AND r.customer_id = ?
           LIMIT 300`
        )
          .bind(businessId, customerId)
          .all<ArReceiptAllocationRecord>(),
        env.DB.prepare(
          `SELECT * FROM ar_notes
           WHERE business_id = ? AND customer_id = ?
           ORDER BY note_date ASC
           LIMIT 250`
        )
          .bind(businessId, customerId)
          .all<ArNoteRecord>(),
        env.DB.prepare(
          `SELECT w.*, i.invoice_no
           FROM ar_write_offs w
           LEFT JOIN ar_invoices i ON i.business_id = w.business_id AND i.id = w.invoice_id
           WHERE w.business_id = ? AND w.customer_id = ?
           ORDER BY w.write_off_date ASC
           LIMIT 100`
        )
          .bind(businessId, customerId)
          .all<ArWriteOffRecord>(),
      ]);

      if (!customer) {
        throw new GuardError(404, 'CUSTOMER_NOT_FOUND', `Customer '${customerId}' not found.`);
      }

      const statement = buildCustomerStatement({
        customer,
        invoices: invRes.results || [],
        receipts: rcptRes.results || [],
        allocations: allocRes.results || [],
        notes: noteRes.results || [],
        writeOffs: woRes.results || [],
        fromDate,
        toDate,
        asOfDate,
      });

      return jsonResponse({ ok: true, business_id: businessId, statement });
    });

    // 9. Dunning Rules (Effective-dated DB rows) & Dunning Queue via jobs table
    router.get('/api/v2/ar/dunning/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const rules = await ensureDunningRulesSeeded(env.DB, businessId);
      return jsonResponse({ ok: true, business_id: businessId, rules });
    });

    router.post('/api/v2/ar/dunning/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'branches.manage');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const stageCode = cleanText(body.stage_code, 48);
      const templateText = cleanText(body.template_text, 500);
      if (!stageCode || !templateText) {
        throw new GuardError(400, 'MISSING_FIELDS', 'stage_code and template_text are required.');
      }
      const daysMin = Math.max(0, cleanIntMinor(body.days_overdue_min ?? 1));
      const daysMax =
        body.days_overdue_max === null || body.days_overdue_max === undefined || body.days_overdue_max === ''
          ? null
          : Math.max(daysMin, cleanIntMinor(body.days_overdue_max));
      const channel = (cleanText(body.channel, 20) || 'both') as ArDunningChannel;
      if (!['sms', 'whatsapp_link', 'both'].includes(channel)) {
        throw new GuardError(400, 'INVALID_CHANNEL', 'channel must be sms, whatsapp_link, or both.');
      }
      const effectiveFrom = cleanText(body.effective_from, 10) || new Date().toISOString().slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const nowIso = new Date().toISOString();
      const ruleId = cleanText(body.id, 64) || nextId('dun');

      const rule: ArDunningRuleRow = {
        id: ruleId,
        business_id: businessId,
        stage_code: stageCode,
        days_overdue_min: daysMin,
        days_overdue_max: daysMax,
        channel,
        template_text: templateText,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verificationStatus,
        active,
        note: cleanText(body.note, 200),
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, rule };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO ar_dunning_rules (
            id, business_id, stage_code, days_overdue_min, days_overdue_max, channel,
            template_text, effective_from, effective_to, verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, id) DO UPDATE SET
            stage_code = excluded.stage_code,
            days_overdue_min = excluded.days_overdue_min,
            days_overdue_max = excluded.days_overdue_max,
            channel = excluded.channel,
            template_text = excluded.template_text,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at`
        ).bind(
          rule.id,
          businessId,
          rule.stage_code,
          rule.days_overdue_min,
          rule.days_overdue_max,
          rule.channel,
          rule.template_text,
          rule.effective_from,
          rule.effective_to,
          rule.verification_status,
          active,
          rule.note,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'ar_dunning_rules', rule.id, payload, nowIso),
      ]);

      return jsonResponse(payload);
    });

    router.get('/api/v2/ar/dunning/logs', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT l.*, c.name AS customer_name
         FROM ar_dunning_logs l
         LEFT JOIN ar_customers c ON c.business_id = l.business_id AND c.id = l.customer_id
         WHERE l.business_id = ?
         ORDER BY l.created_at DESC
         LIMIT 100`
      )
        .bind(businessId)
        .all<ArDunningLogRecord>();
      return jsonResponse({ ok: true, business_id: businessId, logs: res.results || [] });
    });

    router.post('/api/v2/ar/dunning/queue', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const asOfDate = cleanText(body.as_of_date, 10) || new Date().toISOString().slice(0, 10);
      const targetCustomerId = cleanText(body.customer_id, 64);
      const targetInvoiceId = cleanText(body.invoice_id, 64);
      const requestedChannel = cleanText(body.channel, 20) as 'sms' | 'whatsapp_link' | null;

      const [rules, userRow, overdueRes] = await Promise.all([
        ensureDunningRulesSeeded(env.DB, businessId),
        env.DB.prepare('SELECT vendor_profile, username FROM users WHERE uid = ? LIMIT 1')
          .bind(businessId)
          .first<{ vendor_profile: string | null; username: string | null }>()
          .catch(() => null),
        targetInvoiceId
          ? env.DB.prepare(
              `SELECT i.*, c.name AS customer_name, c.phone AS customer_phone
               FROM ar_invoices i
               JOIN ar_customers c ON c.business_id = i.business_id AND c.id = i.customer_id
               WHERE i.business_id = ? AND i.id = ? AND i.status IN ('OPEN', 'PARTIAL')
               LIMIT 1`
            )
              .bind(businessId, targetInvoiceId)
              .all<ArInvoiceRecord & { customer_phone: string | null }>()
          : targetCustomerId
            ? env.DB.prepare(
                `SELECT i.*, c.name AS customer_name, c.phone AS customer_phone
                 FROM ar_invoices i
                 JOIN ar_customers c ON c.business_id = i.business_id AND c.id = i.customer_id
                 WHERE i.business_id = ? AND i.customer_id = ? AND i.status IN ('OPEN', 'PARTIAL') AND i.due_date < ?
                 ORDER BY i.due_date ASC
                 LIMIT 10`
              )
                .bind(businessId, targetCustomerId, asOfDate)
                .all<ArInvoiceRecord & { customer_phone: string | null }>()
            : env.DB.prepare(
                `SELECT i.*, c.name AS customer_name, c.phone AS customer_phone
                 FROM ar_invoices i
                 JOIN ar_customers c ON c.business_id = i.business_id AND c.id = i.customer_id
                 WHERE i.business_id = ? AND i.status IN ('OPEN', 'PARTIAL') AND i.due_date < ?
                 ORDER BY i.due_date ASC
                 LIMIT 25`
              )
                .bind(businessId, asOfDate)
                .all<ArInvoiceRecord & { customer_phone: string | null }>(),
      ]);

      let businessName = userRow?.username || 'Maze Merchant';
      if (userRow?.vendor_profile) {
        try {
          const vp = JSON.parse(userRow.vendor_profile) as { shop_name?: string };
          if (vp?.shop_name?.trim()) businessName = vp.shop_name.trim();
        } catch {
          // ignore
        }
      }

      const bus = new D1JobBus(env.DB);
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const queuedLogs: ArDunningLogRecord[] = [];
      const stmts: D1Statement[] = [];
      const pendingJobs: Array<{
        invoice: ArInvoiceRecord & { customer_phone: string | null };
        rule: DunningRuleRecord;
        rendered: ReturnType<typeof buildDunningMessageAndLink>;
        channel: 'sms' | 'whatsapp_link';
        daysOverdue: number;
        itemKey: string;
      }> = [];

      for (const inv of overdueRes.results || []) {
        const daysOverdue = Math.max(1, diffIsoDays(inv.due_date, asOfDate));
        const rule = resolveEffectiveDunningRule(rules, daysOverdue, asOfDate);
        if (!rule) continue;

        const phone = String(inv.customer_phone || '').trim();
        if (!phone) continue;

        const rendered = buildDunningMessageAndLink({
          customerName: inv.customer_name || inv.customer_id,
          phone,
          invoiceNo: inv.invoice_no,
          balanceMinor: inv.balance_minor,
          dueDate: inv.due_date,
          daysOverdue,
          businessName,
          templateText: rule.template_text,
        });

        const channelsToQueue: Array<'sms' | 'whatsapp_link'> =
          requestedChannel && (requestedChannel === 'sms' || requestedChannel === 'whatsapp_link')
            ? [requestedChannel]
            : rule.channel === 'both'
              ? ['sms', 'whatsapp_link']
              : [rule.channel];

        for (const ch of channelsToQueue) {
          pendingJobs.push({
            invoice: inv,
            rule,
            rendered,
            channel: ch,
            daysOverdue,
            itemKey: `${idempotencyKey}:${inv.id}:${ch}`.slice(0, 128),
          });
        }
      }

      // The endpoint caps overdue invoices at 25 and each invoice at two channels,
      // so the maximum 50 job inputs fit D1JobBus.enqueueBatch's bounded contract.
      const enqueued = await bus.enqueueBatch(
        pendingJobs.map(({ invoice, rule, rendered, channel, daysOverdue, itemKey }) => ({
          business_id: businessId,
          branch_id: invoice.branch_id || branchId,
          type: 'notify_sms' as const,
          payload: {
            phone: rendered.normalized_phone,
            template: `ar_dunning:${rule.stage_code}`,
            channel,
            mode: 'text_only_no_live_send',
            customer_id: invoice.customer_id,
            invoice_id: invoice.id,
            invoice_no: invoice.invoice_no,
            days_overdue: daysOverdue,
            message_text: rendered.message_text,
            whatsapp_link: channel === 'whatsapp_link' ? rendered.whatsapp_link : null,
          },
          idempotency_key: `dun_${itemKey}`,
        }))
      );

      for (let i = 0; i < pendingJobs.length; i += 1) {
        const pending = pendingJobs[i];
        const result = enqueued[i];
        if (!result) throw new Error('AR dunning batch returned an incomplete job result set.');
        const { invoice: inv, rule, rendered, channel: ch, daysOverdue, itemKey } = pending;
        const log: ArDunningLogRecord = {
          id: nextId('dunlog'),
          business_id: businessId,
          branch_id: inv.branch_id || branchId,
          customer_id: inv.customer_id,
          customer_name: inv.customer_name,
          invoice_id: inv.id,
          rule_id: rule.id,
          channel: ch,
          phone: rendered.normalized_phone,
          message_text: rendered.message_text,
          whatsapp_link: ch === 'whatsapp_link' ? rendered.whatsapp_link : null,
          job_id: result.job.id,
          status: 'QUEUED',
          idempotency_key: itemKey,
          created_by: actorUid,
          created_at: nowIso,
        };
        queuedLogs.push(log);

        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO ar_dunning_logs (
              id, business_id, branch_id, customer_id, invoice_id, rule_id, channel,
              phone, message_text, whatsapp_link, job_id, status, idempotency_key,
              created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, ?)`
          ).bind(
            log.id,
            businessId,
            log.branch_id,
            log.customer_id,
            log.invoice_id,
            log.rule_id,
            log.channel,
            log.phone,
            log.message_text,
            log.whatsapp_link,
            log.job_id,
            log.idempotency_key,
            actorUid,
            nowIso
          )
        );
      }

      const payload = {
        ok: true,
        business_id: businessId,
        queued_count: queuedLogs.length,
        logs: queuedLogs,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'ar_dunning_logs', queuedLogs[0]?.id || businessId, payload, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(payload, 201);
    });
  },
};
