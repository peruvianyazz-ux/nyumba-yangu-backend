import type { CoaAccountPostable } from '../../../src/shared/accounting/posting.ts';
import {
  addIsoDays,
  addIsoMonths,
  asIntMinor,
  buildContractScheduleLines,
  buildCustomerDepositJournalInput,
  buildCustomerFullProfileTimeline,
  buildDefaultCrmPolicyRules,
  buildDefaultLoyaltyRule,
  buildDefaultSlaPolicies,
  buildDepositApplyJournalInput,
  buildDepositRefundJournalInput,
  buildGiftCardIssueJournalInput,
  buildGiftCardRedeemJournalInput,
  buildLoyaltyAccrualJournalInput,
  buildLoyaltyRedeemJournalInput,
  computeLoyaltyEarnPoints,
  computeQuoteOrOrderTotals,
  computeTicketSlaDeadlines,
  CRM_CUSTOMER_DEPOSIT_LIABILITY_CODE,
  CRM_GIFT_CARD_LIABILITY_CODE,
  CRM_LOYALTY_REWARD_EXPENSE_CODE,
  CrmSalesDomainError,
  evaluateQuoteStatusTransition,
  evaluateTicketSlaBreaches,
  resolveCrmReceivableAccount,
  resolveEffectiveCrmPolicyRule,
  resolveEffectiveLoyaltyRule,
  validateLayawayCreation,
  validateLoyaltyRedemption,
} from '../../../src/shared/crmSales/engine.ts';
import type {
  ContractBillingFrequency,
  ContractPaymentScheduleRecord,
  CrmLeadRecord,
  CrmOpportunityRecord,
  CrmPolicyRuleKey,
  CrmPolicyRuleRow,
  CustomerContractRecord,
  CustomerDepositRecord,
  GiftCardRecord,
  GiftCardTransactionRecord,
  LayawayPlanRecord,
  LeadStage,
  LoyaltyAccountRecord,
  LoyaltyRuleRow,
  LoyaltyTransactionRecord,
  OpportunityStage,
  QuotationStatus,
  SalesLineRecord,
  SalesOrderRecord,
  SalesQuotationRecord,
  SupportSlaPolicyRow,
  SupportTicketCommentRecord,
  SupportTicketPriority,
  SupportTicketRecord,
  SupportTicketStatus,
  VerificationStatus,
} from '../../../src/shared/crmSales/types.ts';
import {
  buildArInvoiceJournalInput,
  calculateArDocumentTotalsMinor,
  computeInvoiceBalanceAndStatus,
  CustomerLedgerDomainError,
  resolveCashAccountForPaymentMethod,
} from '../../../src/shared/customerLedger/ledgerEngine.ts';
import type {
  ArCustomerRecord,
  ArInvoiceLineInput,
  ArInvoiceRecord,
  ArReceiptRecord,
} from '../../../src/shared/customerLedger/types.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { ErpCurrencyCode } from '../../../src/shared/types.ts';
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
import { assertPosCreditLimitAllowed } from '../customerLedger/routes.ts';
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

function cleanText(val: unknown, maxLen = 160): string | null {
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

function assertRecordBranchScope(
  branchScope: string,
  recordBranchId: string | null | undefined,
  label = 'Record'
): void {
  if (branchScope !== '__consolidated__' && (recordBranchId || 'main') !== branchScope) {
    throw new GuardError(403, 'FORBIDDEN', `${label} belongs to another branch.`);
  }
}

function assertOptionalSameBranch(
  requestedBranch: unknown,
  recordBranchId: string | null | undefined,
  label = 'Record'
): void {
  const clean = cleanText(requestedBranch, 48);
  if (clean && (recordBranchId || 'main') !== clean) {
    throw new GuardError(403, 'FORBIDDEN', `${label} belongs to another branch.`);
  }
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
  if (err instanceof CrmSalesDomainError || err instanceof CustomerLedgerDomainError) {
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

async function ensureCrmCoaAccounts(
  db: Env['DB'],
  businessId: string
): Promise<CoaAccountPostable[]> {
  const coa = await ensureBusinessCoa(db, businessId);
  const existing = new Set(coa.map((a) => a.account_code));
  const missing: Array<{
    code: string;
    name: string;
    type: 'LIABILITY' | 'EXPENSE';
    side: 'CREDIT' | 'DEBIT';
    parent: string;
    subtype: string;
    tags: string;
  }> = [];

  if (!existing.has(CRM_GIFT_CARD_LIABILITY_CODE)) {
    missing.push({
      code: CRM_GIFT_CARD_LIABILITY_CODE,
      name: 'Gift Cards & Loyalty Liability',
      type: 'LIABILITY',
      side: 'CREDIT',
      parent: '2295',
      subtype: 'deferred_revenue',
      tags: '["core","crm","gift_cards","loyalty"]',
    });
  }
  if (!existing.has(CRM_CUSTOMER_DEPOSIT_LIABILITY_CODE)) {
    missing.push({
      code: CRM_CUSTOMER_DEPOSIT_LIABILITY_CODE,
      name: 'Customer Layaway & Order Deposits',
      type: 'LIABILITY',
      side: 'CREDIT',
      parent: '2295',
      subtype: 'deposit',
      tags: '["core","crm","layaway","deposits"]',
    });
  }
  if (!existing.has(CRM_LOYALTY_REWARD_EXPENSE_CODE)) {
    missing.push({
      code: CRM_LOYALTY_REWARD_EXPENSE_CODE,
      name: 'Loyalty & Promotional Rewards Expense',
      type: 'EXPENSE',
      side: 'DEBIT',
      parent: '5205',
      subtype: 'selling_opex',
      tags: '["core","crm","loyalty"]',
    });
  }

  if (missing.length === 0) return coa;

  const nowIso = new Date().toISOString();
  const stmts = missing.map((m) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, normal_balance,
          parent_code, level, subtype, vertical_tag, tags, is_system, active, is_postable, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'core', ?, 1, 1, 1, ?, ?)`
      )
      .bind(businessId, m.code, m.name, m.type, m.side, m.side, m.parent, m.subtype, m.tags, nowIso, nowIso)
  );
  await runBatches(db, stmts);
  return ensureBusinessCoa(db, businessId);
}

async function ensureCrmPolicyRulesSeeded(
  db: Env['DB'],
  businessId: string,
  actorUid: string | null = null,
  branchId?: string
): Promise<CrmPolicyRuleRow[]> {
  const countRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM crm_policy_rules WHERE business_id = ?')
    .bind(businessId)
    .first<{ cnt: number }>()
    .catch(() => ({ cnt: 0 }));

  if (Number(countRow?.cnt || 0) === 0) {
    const seeds = buildDefaultCrmPolicyRules(businessId, new Date().toISOString(), actorUid);
    await runBatches(
      db,
      seeds.map((r) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO crm_policy_rules (
              id, business_id, branch_id, rule_key, value_int, unit, effective_from, effective_to,
              verification_status, active, note, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            r.id,
            r.business_id,
            r.branch_id,
            r.rule_key,
            r.value_int,
            r.unit,
            r.effective_from,
            r.effective_to,
            r.verification_status,
            r.active ? 1 : 0,
            r.note ?? null,
            r.created_by ?? null,
            r.created_at,
            r.updated_at
          )
      )
    );
  }

  const res = branchId
    ? await db
        .prepare(
          `SELECT * FROM crm_policy_rules
           WHERE business_id = ? AND branch_id IN (?, '*')
           ORDER BY rule_key ASC, effective_from DESC
           LIMIT 60`
        )
        .bind(businessId, branchId)
        .all<CrmPolicyRuleRow>()
    : await db
        .prepare(
          `SELECT * FROM crm_policy_rules
           WHERE business_id = ?
           ORDER BY rule_key ASC, effective_from DESC
           LIMIT 60`
        )
        .bind(businessId)
        .all<CrmPolicyRuleRow>();
  return res.results || [];
}

async function ensureLoyaltyRulesSeeded(db: Env['DB'], businessId: string): Promise<LoyaltyRuleRow[]> {
  const countRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM loyalty_rules WHERE business_id = ?')
    .bind(businessId)
    .first<{ cnt: number }>()
    .catch(() => ({ cnt: 0 }));

  if (Number(countRow?.cnt || 0) === 0) {
    const seed = buildDefaultLoyaltyRule(businessId);
    await db
      .prepare(
        `INSERT OR IGNORE INTO loyalty_rules (
          id, business_id, rule_name, earn_points_per_unit, earn_unit_minor, redeem_minor_per_point,
          min_redeem_points, max_redeem_bps, points_expiry_days, effective_from, effective_to,
          verification_status, active, note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        seed.id,
        seed.business_id,
        seed.rule_name,
        seed.earn_points_per_unit,
        seed.earn_unit_minor,
        seed.redeem_minor_per_point,
        seed.min_redeem_points,
        seed.max_redeem_bps,
        seed.points_expiry_days,
        seed.effective_from,
        seed.effective_to,
        seed.verification_status,
        1,
        seed.note ?? null,
        seed.updated_at
      )
      .run();
  }

  const res = await db
    .prepare(
      `SELECT * FROM loyalty_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 25`
    )
    .bind(businessId)
    .all<LoyaltyRuleRow>();
  return res.results || [];
}

async function ensureSlaPoliciesSeeded(
  db: Env['DB'],
  businessId: string
): Promise<SupportSlaPolicyRow[]> {
  const countRow = await db
    .prepare('SELECT COUNT(*) AS cnt FROM support_sla_policies WHERE business_id = ?')
    .bind(businessId)
    .first<{ cnt: number }>()
    .catch(() => ({ cnt: 0 }));

  if (Number(countRow?.cnt || 0) === 0) {
    const seeds = buildDefaultSlaPolicies(businessId);
    await runBatches(
      db,
      seeds.map((s) =>
        db
          .prepare(
            `INSERT OR IGNORE INTO support_sla_policies (
              id, business_id, priority, first_response_minutes, resolution_minutes,
              effective_from, effective_to, verification_status, active, note, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            s.id,
            s.business_id,
            s.priority,
            s.first_response_minutes,
            s.resolution_minutes,
            s.effective_from,
            s.effective_to,
            s.verification_status,
            1,
            s.note ?? null,
            s.updated_at
          )
      )
    );
  }

  const res = await db
    .prepare(
      `SELECT * FROM support_sla_policies
       WHERE business_id = ?
       ORDER BY effective_from DESC, first_response_minutes ASC
       LIMIT 40`
    )
    .bind(businessId)
    .all<SupportSlaPolicyRow>();
  return res.results || [];
}

async function requireCustomer(
  db: Env['DB'],
  businessId: string,
  customerId: string
): Promise<ArCustomerRecord> {
  const row = await db
    .prepare('SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1')
    .bind(businessId, customerId)
    .first<ArCustomerRecord>();
  if (!row) {
    throw new GuardError(404, 'CUSTOMER_NOT_FOUND', `Customer '${customerId}' not found.`);
  }
  return row;
}

async function createArInvoiceAndPostGl(
  db: Env['DB'],
  opts: {
    ctx: BusinessContext;
    businessId: string;
    branchId: string;
    customer: ArCustomerRecord;
    invoiceDate: string;
    dueDate: string;
    lines: ArInvoiceLineInput[];
    currency?: ErpCurrencyCode;
    revenueAccountCode?: string;
    receivableAccountCode?: string;
    notes?: string | null;
    idempotencyKey: string;
    netCreditExposureOverrideMinor?: number;
    extraStatements?: D1Statement[];
  }
): Promise<{
  invoice: ArInvoiceRecord;
  journalId: string;
}> {
  const [coa, taxRules] = await Promise.all([
    ensureCrmCoaAccounts(db, opts.businessId),
    loadTaxRateRules(db),
  ]);

  let totals: ReturnType<typeof calculateArDocumentTotalsMinor>;
  let receivableCode: string;
  try {
    totals = calculateArDocumentTotalsMinor({
      lines: opts.lines,
      taxRules,
      asOfDate: opts.invoiceDate,
    });
    receivableCode = resolveCrmReceivableAccount(
      coa,
      opts.receivableAccountCode || opts.customer.receivable_account_code
    );
  } catch (err) {
    rethrowDomainOrGuard(err);
  }

  const creditCheckMinor =
    opts.netCreditExposureOverrideMinor !== undefined
      ? Math.max(0, cleanIntMinor(opts.netCreditExposureOverrideMinor))
      : totals.total_minor;

  if (creditCheckMinor > 0) {
    await assertPosCreditLimitAllowed(db, {
      businessId: opts.businessId,
      branchId: opts.branchId,
      customerId: opts.customer.id,
      newCreditAmountMinor: creditCheckMinor,
      asOfDate: opts.invoiceDate,
      actorUid: opts.ctx.staff_id || opts.ctx.uid,
      actorName: opts.ctx.username,
      actorRole: opts.ctx.role,
      throwOnBlock: true,
    });
  }

  const invoiceId = nextId('arinv');
  const invoiceNo = `INV-${opts.invoiceDate.replace(/-/g, '')}-${invoiceId.slice(-5).toUpperCase()}`;
  const revenueCode = opts.revenueAccountCode || '4010';
  const nowIso = new Date().toISOString();
  const actorUid = opts.ctx.staff_id || opts.ctx.uid;
  const legalEntityId =
    opts.ctx.branch_legal_entity_map[opts.branchId] || opts.ctx.legal_entity_id;

  let journalInput;
  try {
    journalInput = buildArInvoiceJournalInput({
      business_id: opts.businessId,
      legal_entity_id: legalEntityId,
      branch_id: opts.branchId,
      invoice_id: invoiceId,
      invoice_no: invoiceNo,
      invoice_date: opts.invoiceDate,
      customer_id: opts.customer.id,
      customer_name: opts.customer.name,
      receivable_account_code: receivableCode,
      revenue_account_code: revenueCode,
      subtotal_minor: totals.subtotal_minor,
      tax_minor: totals.tax_minor,
      total_minor: totals.total_minor,
      currency: opts.currency || 'KES',
      created_by: actorUid,
      created_at: nowIso,
    });
  } catch (err) {
    rethrowDomainOrGuard(err);
  }

  const invoice: ArInvoiceRecord = {
    id: invoiceId,
    business_id: opts.businessId,
    legal_entity_id: legalEntityId,
    branch_id: opts.branchId,
    customer_id: opts.customer.id,
    customer_name: opts.customer.name,
    invoice_no: invoiceNo,
    invoice_date: opts.invoiceDate,
    due_date: opts.dueDate,
    currency: opts.currency || 'KES',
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
    idempotency_key: opts.idempotencyKey,
    notes: opts.notes || null,
    created_by: actorUid,
    created_at: nowIso,
    updated_at: nowIso,
  };

  const extraStatements: D1Statement[] = [
    db
      .prepare(
        `INSERT INTO ar_invoices (
          id, business_id, legal_entity_id, branch_id, customer_id, invoice_no,
          invoice_date, due_date, currency, fx_rate, receivable_account_code,
          revenue_account_code, subtotal_minor, tax_minor, total_minor,
          paid_minor, credited_minor, debited_minor, written_off_minor, balance_minor,
          status, source_kind, source_sale_id, journal_id, idempotency_key,
          notes, created_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, ?, 'OPEN', 'AR_INVOICE', NULL, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        invoice.id,
        opts.businessId,
        legalEntityId ?? null,
        opts.branchId,
        opts.customer.id,
        invoiceNo,
        opts.invoiceDate,
        opts.dueDate,
        invoice.currency,
        1,
        receivableCode,
        revenueCode,
        totals.subtotal_minor,
        totals.tax_minor,
        totals.total_minor,
        totals.total_minor,
        journalInput.id!,
        `${opts.idempotencyKey}:arinv`.slice(0, 128),
        invoice.notes ?? null,
        actorUid,
        nowIso,
        nowIso
      ),
    ...totals.lines.map((ln) =>
      db
        .prepare(
          `INSERT INTO ar_invoice_lines (
            id, business_id, invoice_id, branch_id, line_no, description, sku_id,
            qty, unit_price_minor, tax_ty_cd, tax_inclusive, rate_bps,
            taxable_minor, tax_minor, total_minor
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          nextId('aril'),
          opts.businessId,
          invoice.id,
          opts.branchId,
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
    ...(opts.extraStatements || []),
  ];

  await postJournal(db, journalInput, `${opts.idempotencyKey}:j_arinv`.slice(0, 128), {
    coa,
    extraStatements,
  });

  return { invoice, journalId: journalInput.id! };
}

export const crmSalesModule: WorkerModule = {
  name: 'crm_sales',
  register(router) {
    // 1. Effective-Dated Commercial Policy Rules
    router.get('/api/v2/crm/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'), {
        allowStar: true,
      });
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const rules = await ensureCrmPolicyRulesSeeded(
        env.DB,
        businessId,
        ctx.uid,
        isBranchScoped ? branchScope : undefined
      );
      return jsonResponse({ ok: true, business_id: businessId, rules });
    });

    router.post('/api/v2/crm/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id, {
        allowStar: true,
      });
      const branchId = branchScope === '__consolidated__' ? '*' : branchScope;
      requirePermission(ctx, 'ledger.post', branchId === '*' ? undefined : branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const ruleKey = String(body.rule_key || '').trim().toUpperCase() as CrmPolicyRuleKey;
      const validKeys: CrmPolicyRuleKey[] = [
        'QUOTE_DEFAULT_VALID_DAYS',
        'LAYAWAY_MIN_DEPOSIT_BPS',
        'LAYAWAY_MAX_DAYS',
        'LAYAWAY_FORFEIT_FEE_BPS',
        'GIFT_CARD_EXPIRY_DAYS',
      ];
      if (!validKeys.includes(ruleKey)) {
        throw new GuardError(400, 'INVALID_RULE_KEY', `Invalid rule_key '${ruleKey}'.`);
      }

      const valueInt = Math.max(0, cleanIntMinor(body.value_int));
      const unit: 'days' | 'bps' = ruleKey.endsWith('_BPS') ? 'bps' : 'days';
      const effectiveFrom = cleanText(body.effective_from, 10) || new Date().toISOString().slice(0, 10);
      const effectiveTo = cleanText(body.effective_to, 10);
      const verStatus: VerificationStatus =
        String(body.verification_status || 'VERIFIED').toUpperCase() === 'NEEDS_VERIFICATION'
          ? 'NEEDS_VERIFICATION'
          : 'VERIFIED';
      const active = body.active === false || body.active === 0 ? 0 : 1;
      const nowIso = new Date().toISOString();
      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existingRule = await env.DB.prepare(
          'SELECT business_id, branch_id FROM crm_policy_rules WHERE id = ? LIMIT 1'
        )
          .bind(requestedId)
          .first<{ business_id: string; branch_id: string }>();
        if (existingRule) {
          if (existingRule.business_id !== businessId) {
            throw new GuardError(403, 'FORBIDDEN', 'CRM policy rule belongs to another business.');
          }
          assertRecordBranchScope(branchScope, existingRule.branch_id, 'CRM policy rule');
        }
      }
      const ruleId = requestedId || nextId('crmpol');

      const rule: CrmPolicyRuleRow = {
        id: ruleId,
        business_id: businessId,
        branch_id: branchId,
        rule_key: ruleKey,
        value_int: valueInt,
        unit,
        effective_from: effectiveFrom,
        effective_to: effectiveTo,
        verification_status: verStatus,
        active,
        note: cleanText(body.note, 200),
        created_by: ctx.staff_id || ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, rule };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO crm_policy_rules (
            id, business_id, branch_id, rule_key, value_int, unit, effective_from, effective_to,
            verification_status, active, note, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at`
        ).bind(
          rule.id,
          businessId,
          branchId,
          ruleKey,
          valueInt,
          unit,
          effectiveFrom,
          effectiveTo,
          verStatus,
          active,
          rule.note ?? null,
          rule.created_by ?? null,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'crm_policy_rules', rule.id, payload, nowIso),
      ]);

      return jsonResponse(payload, 201);
    });

    // 2. Leads & Opportunities
    router.get('/api/v2/crm/leads', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const stage = cleanText(url.searchParams.get('stage'), 24)?.toUpperCase() || null;

      const conditions = ['business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('branch_id = ?');
        bindings.push(branchScope);
      }
      if (stage) {
        conditions.push('stage = ?');
        bindings.push(stage);
      }
      const res = await env.DB.prepare(
        `SELECT * FROM crm_leads
         WHERE ${conditions.join(' AND ')}
         ORDER BY updated_at DESC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<CrmLeadRecord>();
      return jsonResponse({ ok: true, business_id: businessId, leads: res.results || [] });
    });

    router.post('/api/v2/crm/leads', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const name = cleanText(body.name, 120);
      if (!name) throw new GuardError(400, 'MISSING_NAME', 'Lead name is required.');
      const stage = (cleanText(body.stage, 24)?.toUpperCase() || 'NEW') as LeadStage;
      const validStages: LeadStage[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'WON', 'LOST'];
      if (!validStages.includes(stage)) {
        throw new GuardError(400, 'INVALID_STAGE', `Invalid lead stage '${stage}'.`);
      }

      const customerId = cleanText(body.customer_id, 64);
      if (customerId) {
        await requireCustomer(env.DB, businessId, customerId);
      }

      const nowIso = new Date().toISOString();
      const lead: CrmLeadRecord = {
        id: nextId('lead'),
        business_id: businessId,
        branch_id: branchId,
        customer_id: customerId,
        name,
        phone: cleanText(body.phone, 32),
        email: cleanText(body.email, 120),
        company: cleanText(body.company, 120),
        source: cleanText(body.source, 64) || 'walk_in',
        stage,
        expected_value_minor: Math.max(0, cleanIntMinor(body.expected_value_minor)),
        probability_bps: Math.max(0, Math.min(10000, cleanIntMinor(body.probability_bps ?? 2000))),
        assigned_to: cleanText(body.assigned_to, 64),
        next_follow_up_date: cleanText(body.next_follow_up_date, 10),
        notes: cleanText(body.notes, 300),
        converted_customer_id: null,
        idempotency_key: idempotencyKey,
        created_by: ctx.staff_id || ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, lead };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO crm_leads (
            id, business_id, branch_id, customer_id, name, phone, email, company, source,
            stage, expected_value_minor, probability_bps, assigned_to, next_follow_up_date,
            notes, converted_customer_id, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
        ).bind(
          lead.id,
          businessId,
          branchId,
          lead.customer_id,
          lead.name,
          lead.phone,
          lead.email,
          lead.company,
          lead.source,
          lead.stage,
          lead.expected_value_minor,
          lead.probability_bps,
          lead.assigned_to,
          lead.next_follow_up_date,
          lead.notes,
          idempotencyKey,
          lead.created_by,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'crm_leads', lead.id, payload, nowIso),
      ]);

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/leads/:id/stage', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const lead = await env.DB.prepare(
        'SELECT * FROM crm_leads WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<CrmLeadRecord>();
      if (!lead) throw new GuardError(404, 'LEAD_NOT_FOUND', `Lead '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, lead.branch_id, 'Lead');
      requirePermission(ctx, 'sales.create', lead.branch_id);

      const stage = String(body.stage || '').trim().toUpperCase() as LeadStage;
      const validStages: LeadStage[] = ['NEW', 'CONTACTED', 'QUALIFIED', 'PROPOSAL', 'WON', 'LOST'];
      if (!validStages.includes(stage)) {
        throw new GuardError(400, 'INVALID_STAGE', `Invalid lead stage '${stage}'.`);
      }

      const nowIso = new Date().toISOString();
      const updated: CrmLeadRecord = {
        ...lead,
        stage,
        probability_bps:
          body.probability_bps !== undefined
            ? Math.max(0, Math.min(10000, cleanIntMinor(body.probability_bps)))
            : stage === 'WON'
              ? 10000
              : stage === 'LOST'
                ? 0
                : lead.probability_bps,
        notes: cleanText(body.notes, 300) ?? lead.notes,
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, lead: updated };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE crm_leads
           SET stage = ?, probability_bps = ?, notes = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(updated.stage, updated.probability_bps, updated.notes, nowIso, businessId, lead.branch_id, lead.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'crm_leads', lead.id, payload, nowIso),
      ]);
      return jsonResponse(payload);
    });

    router.post('/api/v2/crm/leads/:id/convert-customer', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const lead = await env.DB.prepare(
        'SELECT * FROM crm_leads WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<CrmLeadRecord>();
      if (!lead) throw new GuardError(404, 'LEAD_NOT_FOUND', `Lead '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, lead.branch_id, 'Lead');
      assertOptionalSameBranch(body.branch_id, lead.branch_id, 'Lead');
      const branchId = resolveBranchId(ctx, body.branch_id ?? lead.branch_id);
      requirePermission(ctx, 'sales.create', branchId);

      const coa = await ensureCrmCoaAccounts(env.DB, businessId);
      const receivableCode = resolveCrmReceivableAccount(
        coa,
        cleanText(body.receivable_account_code, 16)
      );
      const nowIso = new Date().toISOString();

      let customer: ArCustomerRecord | null = null;
      if (lead.converted_customer_id || lead.customer_id) {
        customer = await env.DB.prepare(
          'SELECT * FROM ar_customers WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, lead.converted_customer_id || lead.customer_id)
          .first<ArCustomerRecord>();
      }

      const stmts: D1Statement[] = [];
      if (!customer) {
        const customerId = nextId('arcust');
        customer = {
          id: customerId,
          business_id: businessId,
          branch_id: branchId,
          name: cleanText(body.name, 120) || lead.company || lead.name,
          phone: cleanText(body.phone, 32) || lead.phone,
          email: cleanText(body.email, 120) || lead.email,
          kra_pin: cleanText(body.kra_pin, 24)?.toUpperCase() || null,
          credit_limit_minor: Math.max(0, cleanIntMinor(body.credit_limit_minor ?? 0)),
          credit_limit_enforced: body.credit_limit_enforced === false ? 0 : 1,
          payment_terms_days: Math.max(0, Math.min(365, cleanIntMinor(body.payment_terms_days ?? 30))),
          receivable_account_code: receivableCode,
          status: 'ACTIVE',
          notes: cleanText(body.notes, 200) || `Converted from lead ${lead.name}`.slice(0, 200),
          rev: 1,
          created_at: nowIso,
          updated_at: nowIso,
        };
        stmts.push(
          env.DB.prepare(
            `INSERT INTO ar_customers (
              id, business_id, branch_id, name, phone, email, kra_pin,
              credit_limit_minor, credit_limit_enforced, payment_terms_days,
              receivable_account_code, status, notes, rev, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, 1, ?, ?)`
          ).bind(
            customer.id,
            businessId,
            branchId,
            customer.name,
            customer.phone,
            customer.email,
            customer.kra_pin,
            customer.credit_limit_minor,
            customer.credit_limit_enforced ? 1 : 0,
            customer.payment_terms_days,
            receivableCode,
            customer.notes,
            nowIso,
            nowIso
          )
        );
      }

      const nextLeadStage: LeadStage = lead.stage === 'LOST' ? 'LOST' : 'QUALIFIED';
      stmts.push(
        env.DB.prepare(
          `UPDATE crm_leads
           SET customer_id = ?, converted_customer_id = ?, stage = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(customer.id, customer.id, nextLeadStage, nowIso, businessId, lead.branch_id, lead.id)
      );

      let opportunity: CrmOpportunityRecord | null = null;
      if (body.create_opportunity) {
        const oppId = nextId('opp');
        opportunity = {
          id: oppId,
          business_id: businessId,
          branch_id: branchId,
          lead_id: lead.id,
          customer_id: customer.id,
          customer_name: customer.name,
          title: cleanText(body.opportunity_title, 140) || `${customer.name} Deal`,
          stage: 'QUALIFICATION',
          expected_value_minor: Math.max(
            0,
            cleanIntMinor(body.expected_value_minor ?? lead.expected_value_minor)
          ),
          probability_bps: Math.max(0, Math.min(10000, cleanIntMinor(body.probability_bps ?? 4000))),
          expected_close_date: cleanText(body.expected_close_date, 10) || addIsoDays(nowIso.slice(0, 10), 14),
          assigned_to: lead.assigned_to,
          quotation_id: null,
          lost_reason: null,
          notes: lead.notes,
          idempotency_key: `${idempotencyKey}:opp`.slice(0, 128),
          created_by: ctx.staff_id || ctx.uid,
          created_at: nowIso,
          updated_at: nowIso,
        };
        stmts.push(
          env.DB.prepare(
            `INSERT INTO crm_opportunities (
              id, business_id, branch_id, lead_id, customer_id, title, stage,
              expected_value_minor, probability_bps, expected_close_date, assigned_to,
              quotation_id, lost_reason, notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`
          ).bind(
            opportunity.id,
            businessId,
            branchId,
            lead.id,
            customer.id,
            opportunity.title,
            opportunity.stage,
            opportunity.expected_value_minor,
            opportunity.probability_bps,
            opportunity.expected_close_date,
            opportunity.assigned_to,
            opportunity.notes,
            opportunity.idempotency_key,
            opportunity.created_by,
            nowIso,
            nowIso
          )
        );
      }

      const payload = {
        ok: true,
        business_id: businessId,
        customer,
        lead: { ...lead, customer_id: customer.id, converted_customer_id: customer.id, stage: nextLeadStage },
        opportunity,
      };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'crm_leads', lead.id, payload, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(payload, 201);
    });

    router.get('/api/v2/crm/opportunities', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['o.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('o.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('o.customer_id = ?');
        bindings.push(customerId);
      }

      const res = await env.DB.prepare(
        `SELECT o.*, c.name AS customer_name
         FROM crm_opportunities o
         LEFT JOIN ar_customers c ON c.business_id = o.business_id AND c.id = o.customer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY o.updated_at DESC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<CrmOpportunityRecord>();

      return jsonResponse({ ok: true, business_id: businessId, opportunities: res.results || [] });
    });

    router.post('/api/v2/crm/opportunities', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      const customer = await requireCustomer(env.DB, businessId, customerId);
      const title = cleanText(body.title, 140);
      if (!title) throw new GuardError(400, 'MISSING_TITLE', 'Opportunity title is required.');

      const stage = (cleanText(body.stage, 24)?.toUpperCase() || 'DISCOVERY') as OpportunityStage;
      const validStages: OpportunityStage[] = [
        'DISCOVERY',
        'QUALIFICATION',
        'PROPOSAL',
        'NEGOTIATION',
        'WON',
        'LOST',
      ];
      if (!validStages.includes(stage)) {
        throw new GuardError(400, 'INVALID_STAGE', `Invalid opportunity stage '${stage}'.`);
      }

      const leadId = cleanText(body.lead_id, 64);
      if (leadId) {
        const leadRow = await env.DB.prepare(
          'SELECT id, branch_id, customer_id FROM crm_leads WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, leadId)
          .first<{ id: string; branch_id: string; customer_id: string | null }>();
        if (!leadRow) throw new GuardError(404, 'LEAD_NOT_FOUND', `Lead '${leadId}' not found.`);
        if ((leadRow.branch_id || 'main') !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Lead belongs to another branch.');
        }
        if (leadRow.customer_id && leadRow.customer_id !== customer.id) {
          throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Lead belongs to a different customer.');
        }
      }

      const quotationId = cleanText(body.quotation_id, 64);
      if (quotationId) {
        const quoteRow = await env.DB.prepare(
          'SELECT id, branch_id, customer_id FROM sales_quotations WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, quotationId)
          .first<{ id: string; branch_id: string; customer_id: string }>();
        if (!quoteRow) throw new GuardError(404, 'QUOTATION_NOT_FOUND', `Quotation '${quotationId}' not found.`);
        if ((quoteRow.branch_id || 'main') !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Quotation belongs to another branch.');
        }
        if (quoteRow.customer_id !== customer.id) {
          throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Quotation belongs to a different customer.');
        }
      }

      const nowIso = new Date().toISOString();
      const opp: CrmOpportunityRecord = {
        id: nextId('opp'),
        business_id: businessId,
        branch_id: branchId,
        lead_id: leadId,
        customer_id: customer.id,
        customer_name: customer.name,
        title,
        stage,
        expected_value_minor: Math.max(0, cleanIntMinor(body.expected_value_minor)),
        probability_bps: Math.max(0, Math.min(10000, cleanIntMinor(body.probability_bps ?? 3000))),
        expected_close_date: cleanText(body.expected_close_date, 10),
        assigned_to: cleanText(body.assigned_to, 64),
        quotation_id: quotationId,
        lost_reason: cleanText(body.lost_reason, 160),
        notes: cleanText(body.notes, 300),
        idempotency_key: idempotencyKey,
        created_by: ctx.staff_id || ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, opportunity: opp };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO crm_opportunities (
            id, business_id, branch_id, lead_id, customer_id, title, stage,
            expected_value_minor, probability_bps, expected_close_date, assigned_to,
            quotation_id, lost_reason, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          opp.id,
          businessId,
          branchId,
          opp.lead_id,
          customer.id,
          opp.title,
          opp.stage,
          opp.expected_value_minor,
          opp.probability_bps,
          opp.expected_close_date,
          opp.assigned_to,
          opp.quotation_id,
          opp.lost_reason,
          opp.notes,
          idempotencyKey,
          opp.created_by,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'crm_opportunities', opp.id, payload, nowIso),
      ]);
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/opportunities/:id/stage', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const opp = await env.DB.prepare(
        'SELECT * FROM crm_opportunities WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<CrmOpportunityRecord>();
      if (!opp) {
        throw new GuardError(404, 'OPPORTUNITY_NOT_FOUND', `Opportunity '${params.id}' not found.`);
      }
      assertRecordBranchScope(branchScope, opp.branch_id, 'Opportunity');
      requirePermission(ctx, 'sales.create', opp.branch_id);

      const stage = String(body.stage || '').trim().toUpperCase() as OpportunityStage;
      const validStages: OpportunityStage[] = [
        'DISCOVERY',
        'QUALIFICATION',
        'PROPOSAL',
        'NEGOTIATION',
        'WON',
        'LOST',
      ];
      if (!validStages.includes(stage)) {
        throw new GuardError(400, 'INVALID_STAGE', `Invalid opportunity stage '${stage}'.`);
      }

      const nowIso = new Date().toISOString();
      const updated: CrmOpportunityRecord = {
        ...opp,
        stage,
        probability_bps:
          body.probability_bps !== undefined
            ? Math.max(0, Math.min(10000, cleanIntMinor(body.probability_bps)))
            : stage === 'WON'
              ? 10000
              : stage === 'LOST'
                ? 0
                : opp.probability_bps,
        lost_reason: cleanText(body.lost_reason, 160) ?? opp.lost_reason,
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, opportunity: updated };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE crm_opportunities
           SET stage = ?, probability_bps = ?, lost_reason = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          updated.stage,
          updated.probability_bps,
          updated.lost_reason,
          nowIso,
          businessId,
          opp.branch_id,
          opp.id
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'crm_opportunities', opp.id, payload, nowIso),
      ]);
      return jsonResponse(payload);
    });

    // 3. Quotations -> Sales Orders -> AR Invoices
    router.get('/api/v2/crm/quotations', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['q.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('q.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('q.customer_id = ?');
        bindings.push(customerId);
      }

      const res = await env.DB.prepare(
        `SELECT q.*, c.name AS customer_name
         FROM sales_quotations q
         LEFT JOIN ar_customers c ON c.business_id = q.business_id AND c.id = q.customer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY q.quote_date DESC, q.created_at DESC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<SalesQuotationRecord>();

      return jsonResponse({ ok: true, business_id: businessId, quotations: res.results || [] });
    });

    router.post('/api/v2/crm/quotations', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      const quoteDate = cleanText(body.quote_date, 10) || new Date().toISOString().slice(0, 10);
      const opportunityId = cleanText(body.opportunity_id, 64);

      const [customer, rules, taxRules, oppRow] = await Promise.all([
        requireCustomer(env.DB, businessId, customerId),
        ensureCrmPolicyRulesSeeded(env.DB, businessId, ctx.uid, branchId),
        loadTaxRateRules(env.DB),
        opportunityId
          ? env.DB.prepare(
              'SELECT id, branch_id, customer_id FROM crm_opportunities WHERE business_id = ? AND id = ? LIMIT 1'
            )
              .bind(businessId, opportunityId)
              .first<{ id: string; branch_id: string; customer_id: string }>()
          : Promise.resolve(null),
      ]);
      if (opportunityId && !oppRow) {
        throw new GuardError(404, 'OPPORTUNITY_NOT_FOUND', `Opportunity '${opportunityId}' not found.`);
      }
      if (oppRow && (oppRow.branch_id || 'main') !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Opportunity belongs to another branch.');
      }
      if (oppRow && oppRow.customer_id !== customer.id) {
        throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Opportunity belongs to a different customer.');
      }

      const rawLines = Array.isArray(body.lines) ? (body.lines as ArInvoiceLineInput[]) : [];
      let totals;
      try {
        totals = computeQuoteOrOrderTotals({
          lines: rawLines,
          taxRules,
          asOfDate: quoteDate,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const validDaysRule = resolveEffectiveCrmPolicyRule(
        rules,
        'QUOTE_DEFAULT_VALID_DAYS',
        quoteDate,
        branchId
      );
      const validUntil =
        cleanText(body.valid_until, 10) ||
        addIsoDays(quoteDate, validDaysRule ? validDaysRule.value_int : 14);
      const quoteId = nextId('quote');
      const quoteNo =
        cleanText(body.quote_no, 48) ||
        `QT-${quoteDate.replace(/-/g, '')}-${quoteId.slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const status: QuotationStatus =
        String(body.status || 'DRAFT').toUpperCase() === 'SENT' ? 'SENT' : 'DRAFT';

      const quotation: SalesQuotationRecord = {
        id: quoteId,
        business_id: businessId,
        branch_id: branchId,
        quote_no: quoteNo,
        customer_id: customer.id,
        customer_name: customer.name,
        opportunity_id: opportunityId,
        quote_date: quoteDate,
        valid_until: validUntil,
        status,
        currency: (cleanText(body.currency, 8) as ErpCurrencyCode) || 'KES',
        subtotal_minor: totals.subtotal_minor,
        tax_minor: totals.tax_minor,
        total_minor: totals.total_minor,
        converted_order_id: null,
        converted_invoice_id: null,
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: ctx.staff_id || ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
        lines: totals.lines.map((l) => ({
          id: nextId('qln'),
          business_id: businessId,
          branch_id: branchId,
          line_no: l.line_no,
          sku_id: l.sku_id,
          description: l.description,
          qty: l.qty,
          unit_price_minor: l.unit_price_minor,
          tax_ty_cd: l.tax_ty_cd,
          tax_inclusive: l.tax_inclusive ? 1 : 0,
          rate_bps: l.rate_bps,
          taxable_minor: l.taxable_minor,
          tax_minor: l.tax_minor,
          total_minor: l.total_minor,
        })),
      };

      const payload = { ok: true, business_id: businessId, quotation };
      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO sales_quotations (
            id, business_id, branch_id, quote_no, customer_id, opportunity_id,
            quote_date, valid_until, status, currency, subtotal_minor, tax_minor, total_minor,
            converted_order_id, converted_invoice_id, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?)`
        ).bind(
          quotation.id,
          businessId,
          branchId,
          quoteNo,
          customer.id,
          opportunityId,
          quoteDate,
          validUntil,
          status,
          quotation.currency,
          totals.subtotal_minor,
          totals.tax_minor,
          totals.total_minor,
          quotation.notes,
          idempotencyKey,
          quotation.created_by,
          nowIso,
          nowIso
        ),
        ...(quotation.lines || []).map((ln) =>
          env.DB.prepare(
            `INSERT INTO sales_quotation_lines (
              id, business_id, quotation_id, branch_id, line_no, sku_id, description,
              qty, unit_price_minor, tax_ty_cd, tax_inclusive, rate_bps, taxable_minor, tax_minor, total_minor
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            ln.id,
            businessId,
            quotation.id,
            branchId,
            ln.line_no,
            ln.sku_id,
            ln.description,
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
      ];

      if (opportunityId) {
        stmts.push(
          env.DB.prepare(
            `UPDATE crm_opportunities
             SET quotation_id = ?, stage = CASE WHEN stage IN ('DISCOVERY','QUALIFICATION') THEN 'PROPOSAL' ELSE stage END,
                 updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(quotation.id, nowIso, businessId, branchId, opportunityId)
        );
      }

      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'sales_quotations',
          quotation.id,
          payload,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/quotations/:id/status', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const quote = await env.DB.prepare(
        'SELECT * FROM sales_quotations WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<SalesQuotationRecord>();
      if (!quote) throw new GuardError(404, 'QUOTATION_NOT_FOUND', `Quotation '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, quote.branch_id, 'Quotation');
      requirePermission(ctx, 'sales.create', quote.branch_id);

      const nextStatus = String(body.status || '').trim().toUpperCase() as QuotationStatus;
      try {
        evaluateQuoteStatusTransition(quote.status, nextStatus);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const nowIso = new Date().toISOString();
      const updated = { ...quote, status: nextStatus, updated_at: nowIso };
      const payload = { ok: true, business_id: businessId, quotation: updated };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE sales_quotations SET status = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(nextStatus, nowIso, businessId, quote.branch_id, quote.id),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'sales_quotations',
          quote.id,
          payload,
          nowIso
        ),
      ]);
      return jsonResponse(payload);
    });

    router.post('/api/v2/crm/quotations/:id/convert-order', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const quote = await env.DB.prepare('SELECT * FROM sales_quotations WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<SalesQuotationRecord>();
      if (!quote) throw new GuardError(404, 'QUOTATION_NOT_FOUND', `Quotation '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, quote.branch_id, 'Quotation');
      requirePermission(ctx, 'sales.create', quote.branch_id);

      const linesRes = await env.DB.prepare(
        `SELECT * FROM sales_quotation_lines
         WHERE business_id = ? AND branch_id = ? AND quotation_id = ?
         ORDER BY line_no ASC LIMIT 100`
      )
        .bind(businessId, quote.branch_id, quote.id)
        .all<SalesLineRecord>();
      if (quote.converted_order_id) {
        throw new GuardError(409, 'ALREADY_CONVERTED', 'Quotation was already converted to an order.');
      }

      try {
        evaluateQuoteStatusTransition(quote.status, 'CONVERTED_ORDER');
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const customer = await requireCustomer(env.DB, businessId, quote.customer_id);
      const orderDate = cleanText(body.order_date, 10) || new Date().toISOString().slice(0, 10);
      const expectedDate = cleanText(body.expected_date, 10) || addIsoDays(orderDate, 7);
      const orderId = nextId('sord');
      const orderNo = `SO-${orderDate.replace(/-/g, '')}-${orderId.slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();

      const quoteLines = linesRes.results || [];
      const orderLines: SalesLineRecord[] = quoteLines.map((ln) => ({
        ...ln,
        id: nextId('soln'),
      }));

      const order: SalesOrderRecord = {
        id: orderId,
        business_id: businessId,
        branch_id: quote.branch_id,
        order_no: orderNo,
        customer_id: quote.customer_id,
        customer_name: customer.name,
        quotation_id: quote.id,
        order_date: orderDate,
        expected_date: expectedDate,
        status: 'CONFIRMED',
        currency: quote.currency,
        subtotal_minor: quote.subtotal_minor,
        tax_minor: quote.tax_minor,
        total_minor: quote.total_minor,
        invoiced_minor: 0,
        deposit_applied_minor: 0,
        converted_invoice_id: null,
        notes: cleanText(body.notes, 200) || quote.notes,
        idempotency_key: idempotencyKey,
        created_by: ctx.staff_id || ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
        lines: orderLines,
      };

      const payload = { ok: true, business_id: businessId, order };
      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO sales_orders (
            id, business_id, branch_id, order_no, customer_id, quotation_id,
            order_date, expected_date, status, currency, subtotal_minor, tax_minor, total_minor,
            invoiced_minor, deposit_applied_minor, converted_invoice_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?, ?, ?)`
        ).bind(
          order.id,
          businessId,
          order.branch_id,
          order.order_no,
          order.customer_id,
          quote.id,
          orderDate,
          expectedDate,
          order.currency,
          order.subtotal_minor,
          order.tax_minor,
          order.total_minor,
          order.notes,
          idempotencyKey,
          order.created_by,
          nowIso,
          nowIso
        ),
        ...orderLines.map((ln) =>
          env.DB.prepare(
            `INSERT INTO sales_order_lines (
              id, business_id, order_id, branch_id, line_no, sku_id, description,
              qty, unit_price_minor, tax_ty_cd, tax_inclusive, rate_bps, taxable_minor, tax_minor, total_minor
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            ln.id,
            businessId,
            order.id,
            order.branch_id,
            ln.line_no,
            ln.sku_id,
            ln.description,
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
        env.DB.prepare(
          `UPDATE sales_quotations
           SET status = 'CONVERTED_ORDER', converted_order_id = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(order.id, nowIso, businessId, quote.branch_id, quote.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'sales_orders', order.id, payload, nowIso),
      ];
      await runBatches(env.DB, stmts);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: order.branch_id,
        eventType: 'QUOTATION_CONVERTED_ORDER',
        entityType: 'sales_quotation',
        entityId: quote.id,
        actorUid: ctx.staff_id || ctx.uid,
        actorRole: ctx.role,
        payload: { quotation_id: quote.id, order_id: order.id, total_minor: order.total_minor },
      });

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/quotations/:id/convert-invoice', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const quote = await env.DB.prepare('SELECT * FROM sales_quotations WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<SalesQuotationRecord>();
      if (!quote) throw new GuardError(404, 'QUOTATION_NOT_FOUND', `Quotation '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, quote.branch_id, 'Quotation');
      requirePermission(ctx, 'ledger.post', quote.branch_id);

      const linesRes = await env.DB.prepare(
        `SELECT * FROM sales_quotation_lines
         WHERE business_id = ? AND branch_id = ? AND quotation_id = ?
         ORDER BY line_no ASC LIMIT 100`
      )
        .bind(businessId, quote.branch_id, quote.id)
        .all<SalesLineRecord>();
      if (quote.converted_invoice_id) {
        throw new GuardError(409, 'ALREADY_INVOICED', 'Quotation was already converted to an invoice.');
      }

      try {
        evaluateQuoteStatusTransition(quote.status, 'CONVERTED_INVOICE');
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const customer = await requireCustomer(env.DB, businessId, quote.customer_id);
      const invoiceDate = cleanText(body.invoice_date, 10) || new Date().toISOString().slice(0, 10);
      const dueDate =
        cleanText(body.due_date, 10) ||
        addIsoDays(invoiceDate, Math.max(0, cleanIntMinor(customer.payment_terms_days || 30)));
      const nowIso = new Date().toISOString();

      const invoiceLines: ArInvoiceLineInput[] = (linesRes.results || []).map((l) => ({
        description: l.description,
        sku_id: l.sku_id || undefined,
        qty: l.qty,
        unit_price_minor: l.unit_price_minor,
        tax_ty_cd: l.tax_ty_cd,
        tax_inclusive: Boolean(Number(l.tax_inclusive)),
      }));

      const extraStatements: D1Statement[] = [
        env.DB.prepare(
          `UPDATE sales_quotations
           SET status = 'CONVERTED_INVOICE', updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(nowIso, businessId, quote.branch_id, quote.id),
      ];

      const { invoice, journalId } = await createArInvoiceAndPostGl(env.DB, {
        ctx,
        businessId,
        branchId: quote.branch_id,
        customer,
        invoiceDate,
        dueDate,
        lines: invoiceLines,
        currency: quote.currency,
        revenueAccountCode: cleanText(body.revenue_account_code, 16) || '4010',
        notes: cleanText(body.notes, 200) || `From Quotation ${quote.quote_no}`,
        idempotencyKey,
        extraStatements,
      });

      const payload = { ok: true, business_id: businessId, quotation_id: quote.id, invoice, journal_id: journalId };
      const postUpdateStmts: D1Statement[] = [
        env.DB.prepare(
          `UPDATE sales_quotations SET converted_invoice_id = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(invoice.id, nowIso, businessId, quote.branch_id, quote.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'sales_quotations', quote.id, payload, nowIso),
      ];
      if (quote.opportunity_id) {
        postUpdateStmts.push(
          env.DB.prepare(
            `UPDATE crm_opportunities SET stage = 'WON', probability_bps = 10000, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nowIso, businessId, quote.branch_id, quote.opportunity_id)
        );
      }
      await runBatches(env.DB, postUpdateStmts);

      return jsonResponse(payload, 201);
    });

    router.get('/api/v2/crm/orders', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['o.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('o.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('o.customer_id = ?');
        bindings.push(customerId);
      }

      const res = await env.DB.prepare(
        `SELECT o.*, c.name AS customer_name
         FROM sales_orders o
         LEFT JOIN ar_customers c ON c.business_id = o.business_id AND c.id = o.customer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY o.order_date DESC, o.created_at DESC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<SalesOrderRecord>();

      return jsonResponse({ ok: true, business_id: businessId, orders: res.results || [] });
    });

    router.post('/api/v2/crm/orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      const orderDate = cleanText(body.order_date, 10) || new Date().toISOString().slice(0, 10);
      const quotationId = cleanText(body.quotation_id, 64);

      const [customer, taxRules, quoteRow] = await Promise.all([
        requireCustomer(env.DB, businessId, customerId),
        loadTaxRateRules(env.DB),
        quotationId
          ? env.DB.prepare(
              'SELECT id, branch_id, customer_id FROM sales_quotations WHERE business_id = ? AND id = ? LIMIT 1'
            )
              .bind(businessId, quotationId)
              .first<{ id: string; branch_id: string; customer_id: string }>()
          : Promise.resolve(null),
      ]);
      if (quotationId && !quoteRow) {
        throw new GuardError(404, 'QUOTATION_NOT_FOUND', `Quotation '${quotationId}' not found.`);
      }
      if (quoteRow && (quoteRow.branch_id || 'main') !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Quotation belongs to another branch.');
      }
      if (quoteRow && quoteRow.customer_id !== customer.id) {
        throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Quotation belongs to a different customer.');
      }

      const rawLines = Array.isArray(body.lines) ? (body.lines as ArInvoiceLineInput[]) : [];
      let totals;
      try {
        totals = computeQuoteOrOrderTotals({
          lines: rawLines,
          taxRules,
          asOfDate: orderDate,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const orderId = nextId('sord');
      const orderNo =
        cleanText(body.order_no, 48) ||
        `SO-${orderDate.replace(/-/g, '')}-${orderId.slice(-5).toUpperCase()}`;
      const expectedDate = cleanText(body.expected_date, 10) || addIsoDays(orderDate, 7);
      const nowIso = new Date().toISOString();

      const orderLines: SalesLineRecord[] = totals.lines.map((l) => ({
        id: nextId('soln'),
        business_id: businessId,
        branch_id: branchId,
        line_no: l.line_no,
        sku_id: l.sku_id,
        description: l.description,
        qty: l.qty,
        unit_price_minor: l.unit_price_minor,
        tax_ty_cd: l.tax_ty_cd,
        tax_inclusive: l.tax_inclusive ? 1 : 0,
        rate_bps: l.rate_bps,
        taxable_minor: l.taxable_minor,
        tax_minor: l.tax_minor,
        total_minor: l.total_minor,
      }));

      const order: SalesOrderRecord = {
        id: orderId,
        business_id: businessId,
        branch_id: branchId,
        order_no: orderNo,
        customer_id: customer.id,
        customer_name: customer.name,
        quotation_id: quotationId,
        order_date: orderDate,
        expected_date: expectedDate,
        status: 'CONFIRMED',
        currency: (cleanText(body.currency, 8) as ErpCurrencyCode) || 'KES',
        subtotal_minor: totals.subtotal_minor,
        tax_minor: totals.tax_minor,
        total_minor: totals.total_minor,
        invoiced_minor: 0,
        deposit_applied_minor: 0,
        converted_invoice_id: null,
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: ctx.staff_id || ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
        lines: orderLines,
      };

      const payload = { ok: true, business_id: businessId, order };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO sales_orders (
            id, business_id, branch_id, order_no, customer_id, quotation_id,
            order_date, expected_date, status, currency, subtotal_minor, tax_minor, total_minor,
            invoiced_minor, deposit_applied_minor, converted_invoice_id, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'CONFIRMED', ?, ?, ?, ?, 0, 0, NULL, ?, ?, ?, ?, ?)`
        ).bind(
          order.id,
          businessId,
          branchId,
          orderNo,
          customer.id,
          order.quotation_id,
          orderDate,
          expectedDate,
          order.currency,
          order.subtotal_minor,
          order.tax_minor,
          order.total_minor,
          order.notes,
          idempotencyKey,
          order.created_by,
          nowIso,
          nowIso
        ),
        ...orderLines.map((ln) =>
          env.DB.prepare(
            `INSERT INTO sales_order_lines (
              id, business_id, order_id, branch_id, line_no, sku_id, description,
              qty, unit_price_minor, tax_ty_cd, tax_inclusive, rate_bps, taxable_minor, tax_minor, total_minor
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            ln.id,
            businessId,
            order.id,
            branchId,
            ln.line_no,
            ln.sku_id,
            ln.description,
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
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'sales_orders', order.id, payload, nowIso),
      ]);
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/orders/:id/convert-invoice', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const order = await env.DB.prepare('SELECT * FROM sales_orders WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<SalesOrderRecord>();
      if (!order) throw new GuardError(404, 'ORDER_NOT_FOUND', `Sales order '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, order.branch_id, 'Sales order');
      requirePermission(ctx, 'ledger.post', order.branch_id);

      const linesRes = await env.DB.prepare(
        `SELECT * FROM sales_order_lines
         WHERE business_id = ? AND branch_id = ? AND order_id = ?
         ORDER BY line_no ASC LIMIT 100`
      )
        .bind(businessId, order.branch_id, order.id)
        .all<SalesLineRecord>();
      if (order.status === 'CANCELLED') {
        throw new GuardError(409, 'ORDER_CANCELLED', 'Cancelled order cannot be invoiced.');
      }
      if (order.converted_invoice_id) {
        throw new GuardError(409, 'ALREADY_INVOICED', 'Sales order was already converted to an invoice.');
      }

      const customer = await requireCustomer(env.DB, businessId, order.customer_id);
      const invoiceDate = cleanText(body.invoice_date, 10) || new Date().toISOString().slice(0, 10);
      const dueDate =
        cleanText(body.due_date, 10) ||
        addIsoDays(invoiceDate, Math.max(0, cleanIntMinor(customer.payment_terms_days || 30)));
      const nowIso = new Date().toISOString();

      const invoiceLines: ArInvoiceLineInput[] = (linesRes.results || []).map((l) => ({
        description: l.description,
        sku_id: l.sku_id || undefined,
        qty: l.qty,
        unit_price_minor: l.unit_price_minor,
        tax_ty_cd: l.tax_ty_cd,
        tax_inclusive: Boolean(Number(l.tax_inclusive)),
      }));

      const { invoice, journalId } = await createArInvoiceAndPostGl(env.DB, {
        ctx,
        businessId,
        branchId: order.branch_id,
        customer,
        invoiceDate,
        dueDate,
        lines: invoiceLines,
        currency: order.currency,
        revenueAccountCode: cleanText(body.revenue_account_code, 16) || '4010',
        notes: cleanText(body.notes, 200) || `From Order ${order.order_no}`,
        idempotencyKey,
      });

      const payload = { ok: true, business_id: businessId, order_id: order.id, invoice, journal_id: journalId };
      const updateStmts: D1Statement[] = [
        env.DB.prepare(
          `UPDATE sales_orders
           SET status = 'INVOICED', invoiced_minor = ?, converted_invoice_id = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(invoice.total_minor, invoice.id, nowIso, businessId, order.branch_id, order.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'sales_orders', order.id, payload, nowIso),
      ];
      if (order.quotation_id) {
        updateStmts.push(
          env.DB.prepare(
            `UPDATE sales_quotations
             SET status = 'CONVERTED_INVOICE', converted_invoice_id = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(invoice.id, nowIso, businessId, order.branch_id, order.quotation_id)
        );
      }
      await runBatches(env.DB, updateStmts);
      return jsonResponse(payload, 201);
    });

    // 4. Customer Contracts, Schedules & Renewals
    router.get('/api/v2/crm/contracts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['ct.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('ct.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('ct.customer_id = ?');
        bindings.push(customerId);
      }

      const [contractsRes, schedulesRes] = await Promise.all([
        env.DB.prepare(
          `SELECT ct.*, c.name AS customer_name
           FROM customer_contracts ct
           LEFT JOIN ar_customers c ON c.business_id = ct.business_id AND c.id = ct.customer_id
           WHERE ${conditions.join(' AND ')}
           ORDER BY ct.renewal_date ASC
           LIMIT 100`
        )
          .bind(...bindings)
          .all<CustomerContractRecord>(),
        isBranchScoped
          ? env.DB.prepare(
              `SELECT s.*
               FROM contract_payment_schedules s
               INNER JOIN customer_contracts ct ON ct.business_id = s.business_id AND ct.id = s.contract_id
               WHERE s.business_id = ? AND ct.branch_id = ?
               ORDER BY s.due_date ASC, s.installment_no ASC
               LIMIT 300`
            )
              .bind(businessId, branchScope)
              .all<ContractPaymentScheduleRecord>()
          : env.DB.prepare(
              `SELECT * FROM contract_payment_schedules
               WHERE business_id = ?
               ORDER BY due_date ASC, installment_no ASC
               LIMIT 300`
            )
              .bind(businessId)
              .all<ContractPaymentScheduleRecord>(),
      ]);

      const byContract = new Map<string, ContractPaymentScheduleRecord[]>();
      for (const s of schedulesRes.results || []) {
        const list = byContract.get(s.contract_id) || [];
        list.push(s);
        byContract.set(s.contract_id, list);
      }

      const contracts = (contractsRes.results || []).map((c) => ({
        ...c,
        schedules: byContract.get(c.id) || [],
      }));

      return jsonResponse({ ok: true, business_id: businessId, contracts });
    });

    router.post('/api/v2/crm/contracts', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      const customer = await requireCustomer(env.DB, businessId, customerId);

      const title = cleanText(body.title, 140);
      if (!title) throw new GuardError(400, 'MISSING_TITLE', 'Contract title is required.');

      const startDate = cleanText(body.start_date, 10) || new Date().toISOString().slice(0, 10);
      const endDate = cleanText(body.end_date, 10) || addIsoMonths(startDate, 12);
      const renewalDate = cleanText(body.renewal_date, 10) || endDate;
      const billingFreq = (cleanText(body.billing_frequency, 20)?.toUpperCase() ||
        'MONTHLY') as ContractBillingFrequency;
      if (!['MONTHLY', 'QUARTERLY', 'ANNUAL', 'CUSTOM'].includes(billingFreq)) {
        throw new GuardError(400, 'INVALID_FREQUENCY', 'Invalid billing_frequency.');
      }

      const totalValueMinor = Math.max(0, cleanIntMinor(body.total_value_minor));
      const contractId = nextId('ctr');
      const contractNo =
        cleanText(body.contract_no, 48) ||
        `CTR-${startDate.replace(/-/g, '')}-${contractId.slice(-5).toUpperCase()}`;

      let schedules: ContractPaymentScheduleRecord[];
      try {
        schedules = buildContractScheduleLines({
          businessId,
          contractId,
          startDate,
          endDate,
          billingFrequency: billingFreq,
          totalValueMinor,
          recurringAmountMinor: cleanIntMinor(body.recurring_amount_minor),
          installmentCount: cleanIntMinor(body.installment_count),
          customSchedules: Array.isArray(body.schedules)
            ? (body.schedules as Array<{ due_date: string; amount_minor: number; notes?: string }>)
            : undefined,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const computedTotal = schedules.reduce((s, r) => s + r.amount_minor, 0);
      const recurringAmt =
        cleanIntMinor(body.recurring_amount_minor) || schedules[0]?.amount_minor || computedTotal;
      const nowIso = new Date().toISOString();

      const contract: CustomerContractRecord = {
        id: contractId,
        business_id: businessId,
        branch_id: branchId,
        customer_id: customer.id,
        customer_name: customer.name,
        contract_no: contractNo,
        title,
        contract_type: cleanText(body.contract_type, 40) || 'SERVICE',
        start_date: startDate,
        end_date: endDate,
        renewal_date: renewalDate,
        auto_renew: body.auto_renew ? 1 : 0,
        billing_frequency: billingFreq,
        total_value_minor: computedTotal,
        recurring_amount_minor: recurringAmt,
        status: 'ACTIVE',
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: ctx.staff_id || ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
        schedules,
      };

      const payload = { ok: true, business_id: businessId, contract };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO customer_contracts (
            id, business_id, branch_id, customer_id, contract_no, title, contract_type,
            start_date, end_date, renewal_date, auto_renew, billing_frequency,
            total_value_minor, recurring_amount_minor, status, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
        ).bind(
          contract.id,
          businessId,
          branchId,
          customer.id,
          contractNo,
          title,
          contract.contract_type,
          startDate,
          endDate,
          renewalDate,
          contract.auto_renew ? 1 : 0,
          billingFreq,
          contract.total_value_minor,
          contract.recurring_amount_minor,
          contract.notes,
          idempotencyKey,
          contract.created_by,
          nowIso,
          nowIso
        ),
        ...schedules.map((sch) =>
          env.DB.prepare(
            `INSERT INTO contract_payment_schedules (
              id, business_id, contract_id, installment_no, due_date, amount_minor, status, invoice_id, paid_at, notes
            ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, ?)`
          ).bind(sch.id, businessId, contract.id, sch.installment_no, sch.due_date, sch.amount_minor, sch.notes)
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'customer_contracts', contract.id, payload, nowIso),
      ]);

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/contracts/:id/schedules/:scheduleId/invoice', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const [contract, schedule] = await Promise.all([
        env.DB.prepare('SELECT * FROM customer_contracts WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, params.id)
          .first<CustomerContractRecord>(),
        env.DB.prepare(
          'SELECT * FROM contract_payment_schedules WHERE business_id = ? AND contract_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, params.id, params.scheduleId)
          .first<ContractPaymentScheduleRecord>(),
      ]);

      if (!contract) throw new GuardError(404, 'CONTRACT_NOT_FOUND', `Contract '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, contract.branch_id, 'Contract');
      requirePermission(ctx, 'ledger.post', contract.branch_id);
      if (!schedule) throw new GuardError(404, 'SCHEDULE_NOT_FOUND', `Schedule '${params.scheduleId}' not found.`);
      if (schedule.invoice_id || schedule.status === 'INVOICED' || schedule.status === 'PAID') {
        throw new GuardError(409, 'ALREADY_INVOICED', 'Contract installment is already billed.');
      }

      const customer = await requireCustomer(env.DB, businessId, contract.customer_id);
      const invoiceDate = cleanText(body.invoice_date, 10) || new Date().toISOString().slice(0, 10);
      const dueDate = cleanText(body.due_date, 10) || schedule.due_date;
      const taxTyCd = cleanText(body.tax_ty_cd, 4)?.toUpperCase() || 'B';
      const nowIso = new Date().toISOString();

      const { invoice, journalId } = await createArInvoiceAndPostGl(env.DB, {
        ctx,
        businessId,
        branchId: contract.branch_id,
        customer,
        invoiceDate,
        dueDate,
        lines: [
          {
            description: `${contract.contract_no} · ${contract.title} (Installment #${schedule.installment_no})`.slice(0, 160),
            qty: 1,
            unit_price_minor: schedule.amount_minor,
            tax_ty_cd: taxTyCd,
            tax_inclusive: body.tax_inclusive !== false,
          },
        ],
        revenueAccountCode: cleanText(body.revenue_account_code, 16) || '4010',
        notes: `Contract billing ${contract.contract_no} #${schedule.installment_no}`,
        idempotencyKey,
        extraStatements: [
          env.DB.prepare(
            `UPDATE contract_payment_schedules
             SET status = 'INVOICED'
             WHERE business_id = ? AND id = ?`
          ).bind(businessId, schedule.id),
        ],
      });

      const payload = {
        ok: true,
        business_id: businessId,
        contract_id: contract.id,
        schedule_id: schedule.id,
        invoice,
        journal_id: journalId,
      };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE contract_payment_schedules SET invoice_id = ? WHERE business_id = ? AND id = ?`
        ).bind(invoice.id, businessId, schedule.id),
        env.DB.prepare(
          `UPDATE customer_contracts SET updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(nowIso, businessId, contract.branch_id, contract.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'contract_payment_schedules', schedule.id, payload, nowIso),
      ]);
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/contracts/:id/renew', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const [contract, existingSchRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM customer_contracts WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, params.id)
          .first<CustomerContractRecord>(),
        env.DB.prepare(
          `SELECT MAX(installment_no) AS max_no
           FROM contract_payment_schedules
           WHERE business_id = ? AND contract_id = ?`
        )
          .bind(businessId, params.id)
          .first<{ max_no: number | null }>(),
      ]);
      if (!contract) throw new GuardError(404, 'CONTRACT_NOT_FOUND', `Contract '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, contract.branch_id, 'Contract');
      requirePermission(ctx, 'sales.create', contract.branch_id);

      const renewMonths = Math.max(1, Math.min(60, cleanIntMinor(body.term_months ?? 12)));
      const newStartDate = cleanText(body.start_date, 10) || contract.renewal_date || contract.end_date;
      const newEndDate = cleanText(body.end_date, 10) || addIsoMonths(newStartDate, renewMonths);
      const newRenewalDate = cleanText(body.renewal_date, 10) || newEndDate;
      const newTermTotalMinor = Math.max(
        1,
        cleanIntMinor(body.total_value_minor ?? contract.total_value_minor)
      );
      const startInstallmentNo = Number(existingSchRes?.max_no || 0) + 1;

      const generated = buildContractScheduleLines({
        businessId,
        contractId: `${contract.id}_rn_${startInstallmentNo}`,
        startDate: newStartDate,
        endDate: newEndDate,
        billingFrequency: contract.billing_frequency,
        totalValueMinor: newTermTotalMinor,
        recurringAmountMinor: cleanIntMinor(body.recurring_amount_minor ?? contract.recurring_amount_minor),
        installmentCount: cleanIntMinor(body.installment_count),
      }).map((sch, idx) => ({
        ...sch,
        contract_id: contract.id,
        installment_no: startInstallmentNo + idx,
      }));

      const nowIso = new Date().toISOString();
      const updated: CustomerContractRecord = {
        ...contract,
        end_date: newEndDate,
        renewal_date: newRenewalDate,
        total_value_minor: contract.total_value_minor + newTermTotalMinor,
        status: 'ACTIVE',
        updated_at: nowIso,
        schedules: generated,
      };

      const payload = { ok: true, business_id: businessId, contract: updated, added_schedules: generated };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE customer_contracts
           SET end_date = ?, renewal_date = ?, total_value_minor = ?, status = 'ACTIVE', updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(newEndDate, newRenewalDate, updated.total_value_minor, nowIso, businessId, contract.branch_id, contract.id),
        ...generated.map((sch) =>
          env.DB.prepare(
            `INSERT INTO contract_payment_schedules (
              id, business_id, contract_id, installment_no, due_date, amount_minor, status, invoice_id, paid_at, notes
            ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, ?)`
          ).bind(sch.id, businessId, contract.id, sch.installment_no, sch.due_date, sch.amount_minor, sch.notes)
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'customer_contracts', contract.id, payload, nowIso),
      ]);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: contract.branch_id,
        eventType: 'CONTRACT_RENEWED',
        entityType: 'customer_contract',
        entityId: contract.id,
        actorUid: ctx.staff_id || ctx.uid,
        actorRole: ctx.role,
        payload: { new_end_date: newEndDate, added_installments: generated.length, added_minor: newTermTotalMinor },
      });

      return jsonResponse(payload);
    });

    // 5. Loyalty Points & Rules
    router.get('/api/v2/crm/loyalty/rules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const rules = await ensureLoyaltyRulesSeeded(env.DB, businessId);
      return jsonResponse({ ok: true, business_id: businessId, rules });
    });

    router.post('/api/v2/crm/loyalty/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const nowIso = new Date().toISOString();
      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existingRule = await env.DB.prepare(
          'SELECT business_id FROM loyalty_rules WHERE id = ? LIMIT 1'
        )
          .bind(requestedId)
          .first<{ business_id: string }>();
        if (existingRule && existingRule.business_id !== businessId) {
          throw new GuardError(403, 'FORBIDDEN', 'Loyalty rule belongs to another business.');
        }
      }
      const ruleId = requestedId || nextId('loyrule');
      const rule: LoyaltyRuleRow = {
        id: ruleId,
        business_id: businessId,
        rule_name: cleanText(body.rule_name, 80) || 'Loyalty Policy',
        earn_points_per_unit: Math.max(0, cleanIntMinor(body.earn_points_per_unit ?? 1)),
        earn_unit_minor: Math.max(1, cleanIntMinor(body.earn_unit_minor ?? 10000)),
        redeem_minor_per_point: Math.max(0, cleanIntMinor(body.redeem_minor_per_point ?? 100)),
        min_redeem_points: Math.max(0, cleanIntMinor(body.min_redeem_points ?? 10)),
        max_redeem_bps: Math.max(0, Math.min(10000, cleanIntMinor(body.max_redeem_bps ?? 5000))),
        points_expiry_days: Math.max(0, cleanIntMinor(body.points_expiry_days ?? 365)),
        effective_from: cleanText(body.effective_from, 10) || nowIso.slice(0, 10),
        effective_to: cleanText(body.effective_to, 10),
        verification_status:
          String(body.verification_status || 'VERIFIED').toUpperCase() === 'NEEDS_VERIFICATION'
            ? 'NEEDS_VERIFICATION'
            : 'VERIFIED',
        active: body.active === false || body.active === 0 ? 0 : 1,
        note: cleanText(body.note, 200),
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, rule };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO loyalty_rules (
            id, business_id, rule_name, earn_points_per_unit, earn_unit_minor, redeem_minor_per_point,
            min_redeem_points, max_redeem_bps, points_expiry_days, effective_from, effective_to,
            verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            rule_name = excluded.rule_name,
            earn_points_per_unit = excluded.earn_points_per_unit,
            earn_unit_minor = excluded.earn_unit_minor,
            redeem_minor_per_point = excluded.redeem_minor_per_point,
            min_redeem_points = excluded.min_redeem_points,
            max_redeem_bps = excluded.max_redeem_bps,
            points_expiry_days = excluded.points_expiry_days,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at
          WHERE loyalty_rules.business_id = excluded.business_id`
        ).bind(
          rule.id,
          businessId,
          rule.rule_name,
          rule.earn_points_per_unit,
          rule.earn_unit_minor,
          rule.redeem_minor_per_point,
          rule.min_redeem_points,
          rule.max_redeem_bps,
          rule.points_expiry_days,
          rule.effective_from,
          rule.effective_to,
          rule.verification_status,
          rule.active ? 1 : 0,
          rule.note ?? null,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'loyalty_rules', rule.id, payload, nowIso),
      ]);
      return jsonResponse(payload, 201);
    });

    router.get('/api/v2/crm/loyalty/accounts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT la.*, c.name AS customer_name
         FROM loyalty_accounts la
         LEFT JOIN ar_customers c ON c.business_id = la.business_id AND c.id = la.customer_id
         WHERE la.business_id = ?
         ORDER BY la.points_balance DESC, la.updated_at DESC
         LIMIT 100`
      )
        .bind(businessId)
        .all<LoyaltyAccountRecord>();
      return jsonResponse({ ok: true, business_id: businessId, accounts: res.results || [] });
    });

    router.post('/api/v2/crm/loyalty/enroll', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const requestedCustomerId = cleanText(body.customer_id, 64);
      const nameInput = cleanText(body.name, 120);
      const phoneInput = cleanText(body.phone, 32);
      const emailInput = cleanText(body.email, 120);
      const notesInput = cleanText(body.notes, 200);
      const forceNew = body.force_new === true;

      if (!requestedCustomerId && !nameInput) {
        throw new GuardError(
          400,
          'MISSING_NAME',
          'Customer name is required to enroll for loyalty points.'
        );
      }

      const nowIso = new Date().toISOString();
      const todayIso = nowIso.slice(0, 10);
      const actorUid = ctx.staff_id || ctx.uid;
      let customer: ArCustomerRecord;
      let customerCreated = false;

      if (requestedCustomerId) {
        customer = await requireCustomer(env.DB, businessId, requestedCustomerId);
      } else {
        const existingByPhone =
          phoneInput && !forceNew
            ? await env.DB.prepare(
                'SELECT * FROM ar_customers WHERE business_id = ? AND phone = ? LIMIT 1'
              )
                .bind(businessId, phoneInput)
                .first<ArCustomerRecord>()
            : null;
        if (existingByPhone) {
          customer = existingByPhone;
        } else {
          const coa = await ensureCrmCoaAccounts(env.DB, businessId);
          const receivableCode = resolveCrmReceivableAccount(coa, null);
          const requestedCreditLimit =
            !['admin', 'owner', 'manager', 'accountant'].includes(ctx.role) ? 0 : Math.max(0, cleanIntMinor(body.credit_limit_minor));
          const customerId = nextId('arcust');
          customer = {
            id: customerId,
            business_id: businessId,
            branch_id: branchId,
            name: nameInput!,
            phone: phoneInput,
            email: emailInput,
            kra_pin: null,
            credit_limit_minor: requestedCreditLimit,
            credit_limit_enforced: 1,
            payment_terms_days: 30,
            receivable_account_code: receivableCode,
            status: 'ACTIVE',
            notes: notesInput || 'Enrolled for loyalty program',
            rev: 1,
            created_at: nowIso,
            updated_at: nowIso,
          };
          customerCreated = true;
        }
      }

      const [rules, existingAcct] = await Promise.all([
        ensureLoyaltyRulesSeeded(env.DB, businessId),
        env.DB.prepare(
          'SELECT * FROM loyalty_accounts WHERE business_id = ? AND customer_id = ? LIMIT 1'
        )
          .bind(businessId, customer.id)
          .first<LoyaltyAccountRecord>(),
      ]);
      const activeRule = resolveEffectiveLoyaltyRule(rules, todayIso);
      const alreadyEnrolled = Boolean(existingAcct);

      const account: LoyaltyAccountRecord = existingAcct
        ? {
            ...existingAcct,
            customer_name: customer.name,
            updated_at: nowIso,
          }
        : {
            business_id: businessId,
            customer_id: customer.id,
            customer_name: customer.name,
            points_balance: 0,
            lifetime_earned: 0,
            lifetime_redeemed: 0,
            tier_code: 'STANDARD',
            updated_at: nowIso,
          };

      const payload = {
        ok: true,
        business_id: businessId,
        customer_created: customerCreated,
        already_enrolled: alreadyEnrolled,
        customer,
        account,
        active_rule: activeRule,
      };

      const statements: D1Statement[] = [];
      if (customerCreated) {
        statements.push(
          env.DB.prepare(
            `INSERT INTO ar_customers (
              id, business_id, branch_id, name, phone, email, kra_pin, credit_limit_minor,
              credit_limit_enforced, payment_terms_days, receivable_account_code, status,
              notes, rev, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
          ).bind(
            customer.id,
            businessId,
            branchId,
            customer.name,
            customer.phone,
            customer.email,
            customer.kra_pin,
            customer.credit_limit_minor,
            1,
            customer.payment_terms_days,
            customer.receivable_account_code,
            customer.status,
            customer.notes,
            nowIso,
            nowIso
          )
        );
      }

      statements.push(
        env.DB.prepare(
          `INSERT INTO loyalty_accounts (
            business_id, customer_id, points_balance, lifetime_earned, lifetime_redeemed, tier_code, updated_at
          ) VALUES (?, ?, 0, 0, 0, 'STANDARD', ?)
          ON CONFLICT(business_id, customer_id) DO UPDATE SET
            updated_at = excluded.updated_at`
        ).bind(businessId, customer.id, nowIso),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'loyalty_accounts',
          customer.id,
          payload,
          nowIso
        )
      );

      await runBatches(env.DB, statements);

      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        eventType: 'LOYALTY_CUSTOMER_ENROLLED',
        entityType: 'loyalty_account',
        entityId: customer.id,
        actorUid,
        actorRole: ctx.role,
        payload: {
          customer_id: customer.id,
          customer_name: customer.name,
          customer_created: customerCreated,
          already_enrolled: alreadyEnrolled,
        },
        createdAt: nowIso,
      }).catch(() => undefined);

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/loyalty/award-sale', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      const defaultBranchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      const saleIdInput = cleanText(body.sale_id, 64) || cleanText(body.receipt_id, 64);
      const saleUuidInput = cleanText(body.sale_uuid, 64);
      if (!customerId) {
        throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      }
      if (!saleIdInput && !saleUuidInput) {
        throw new GuardError(400, 'MISSING_SALE', 'sale_id or sale_uuid is required.');
      }

      const saleRow = saleIdInput
        ? await env.DB.prepare(
            `SELECT id, branch_id, receipt_no, sale_date, rcpt_ty_cd, total_minor
             FROM vendor_sales
             WHERE business_id = ? AND id = ? AND deleted_at IS NULL
             LIMIT 1`
          )
            .bind(businessId, saleIdInput)
            .first<{
              id: string;
              branch_id: string | null;
              receipt_no: string | null;
              sale_date: string;
              rcpt_ty_cd: string | null;
              total_minor: number;
            }>()
        : await env.DB.prepare(
            `SELECT id, branch_id, receipt_no, sale_date, rcpt_ty_cd, total_minor
             FROM vendor_sales
             WHERE business_id = ? AND sale_uuid = ? AND deleted_at IS NULL
             LIMIT 1`
          )
            .bind(businessId, saleUuidInput!)
            .first<{
              id: string;
              branch_id: string | null;
              receipt_no: string | null;
              sale_date: string;
              rcpt_ty_cd: string | null;
              total_minor: number;
            }>();

      if (!saleRow) {
        throw new GuardError(404, 'SALE_NOT_FOUND', 'Committed POS sale was not found.');
      }
      const saleBranchId = saleRow.branch_id || defaultBranchId;
      assertRecordBranchScope(branchScope, saleBranchId, 'Sale');
      assertOptionalSameBranch(body.branch_id, saleBranchId, 'Sale');
      requirePermission(ctx, 'sales.create', saleBranchId);
      if (saleRow.rcpt_ty_cd === 'R') {
        throw new GuardError(400, 'INVALID_SALE_TYPE', 'Credit note refunds cannot earn loyalty points.');
      }

      const legalEntityId = ctx.branch_legal_entity_map[saleBranchId] || ctx.legal_entity_id;
      const actorUid = ctx.staff_id || ctx.uid;

      const awardResult = await awardLoyaltyPointsForSale(env.DB, {
        businessId,
        legalEntityId,
        branchId: saleBranchId,
        customerId,
        spendMinor: Math.max(0, cleanIntMinor(saleRow.total_minor)),
        entryDate: (saleRow.sale_date || new Date().toISOString()).slice(0, 10),
        referenceType: 'POS_SALE',
        referenceId: saleRow.id,
        referenceNo: saleRow.receipt_no || undefined,
        idempotencyKey: `v2_pos_loy_${saleRow.id}`,
        actorUid,
      });

      const payload = {
        ok: true,
        business_id: businessId,
        ...awardResult,
      };
      const nowIso = new Date().toISOString();
      await runBatches(env.DB, [
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'loyalty_transactions',
          awardResult.transaction?.id || saleRow.id,
          payload,
          nowIso
        ),
      ]);
      return jsonResponse(payload, 201);
    });

    router.get('/api/v2/crm/loyalty/transactions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['lt.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('lt.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('lt.customer_id = ?');
        bindings.push(customerId);
      }

      const res = await env.DB.prepare(
        `SELECT lt.*, c.name AS customer_name
         FROM loyalty_transactions lt
         LEFT JOIN ar_customers c ON c.business_id = lt.business_id AND c.id = lt.customer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY lt.created_at DESC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<LoyaltyTransactionRecord>();
      return jsonResponse({ ok: true, business_id: businessId, transactions: res.results || [] });
    });

    router.post('/api/v2/crm/loyalty/earn', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');

      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const [customer, rules, coa, existingAcct] = await Promise.all([
        requireCustomer(env.DB, businessId, customerId),
        ensureLoyaltyRulesSeeded(env.DB, businessId),
        ensureCrmCoaAccounts(env.DB, businessId),
        env.DB.prepare(
          'SELECT * FROM loyalty_accounts WHERE business_id = ? AND customer_id = ? LIMIT 1'
        )
          .bind(businessId, customerId)
          .first<LoyaltyAccountRecord>(),
      ]);

      const rule = resolveEffectiveLoyaltyRule(rules, entryDate);
      if (!rule) {
        throw new GuardError(400, 'MISSING_LOYALTY_RULE', 'No active effective loyalty rule configured.');
      }

      const explicitPoints = cleanIntMinor(body.points);
      const spendMinor = Math.max(0, cleanIntMinor(body.spend_minor));
      const computed =
        explicitPoints > 0
          ? {
              points: explicitPoints,
              monetary_value_minor: explicitPoints * Math.max(0, asIntMinor(rule.redeem_minor_per_point)),
            }
          : computeLoyaltyEarnPoints({ spendMinor, rule });

      if (computed.points <= 0) {
        throw new GuardError(
          400,
          'ZERO_POINTS_EARNED',
          'Spend amount or explicit points yielded 0 loyalty points.'
        );
      }

      const txnId = nextId('loytxn');
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;
      const expiresAt =
        rule.points_expiry_days > 0 ? addIsoDays(entryDate, rule.points_expiry_days) : null;

      let journalId: string | null = null;
      let journalInput = null;
      if (computed.monetary_value_minor > 0) {
        journalInput = buildLoyaltyAccrualJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          txn_id: txnId,
          entry_date: entryDate,
          customer_id: customer.id,
          customer_name: customer.name,
          points: computed.points,
          monetary_value_minor: computed.monetary_value_minor,
          created_by: actorUid,
          created_at: nowIso,
        });
        journalId = journalInput.id!;
      }

      const prevBalance = existingAcct ? asIntMinor(existingAcct.points_balance) : 0;
      const prevEarned = existingAcct ? asIntMinor(existingAcct.lifetime_earned) : 0;
      const nextBalance = prevBalance + computed.points;
      const nextEarned = prevEarned + computed.points;

      const txn: LoyaltyTransactionRecord = {
        id: txnId,
        business_id: businessId,
        branch_id: branchId,
        customer_id: customer.id,
        customer_name: customer.name,
        txn_type: 'EARN',
        points_delta: computed.points,
        monetary_value_minor: computed.monetary_value_minor,
        reference_type: cleanText(body.reference_type, 32),
        reference_id: cleanText(body.reference_id, 64),
        journal_id: journalId,
        expires_at: expiresAt,
        note: cleanText(body.note, 200) || `Earned from spend KES ${(spendMinor / 100).toFixed(2)}`,
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      const account: LoyaltyAccountRecord = {
        business_id: businessId,
        customer_id: customer.id,
        customer_name: customer.name,
        points_balance: nextBalance,
        lifetime_earned: nextEarned,
        lifetime_redeemed: existingAcct ? asIntMinor(existingAcct.lifetime_redeemed) : 0,
        tier_code: existingAcct?.tier_code || 'STANDARD',
        updated_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, account, transaction: txn, journal_id: journalId };
      const extraStatements: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO loyalty_accounts (
            business_id, customer_id, points_balance, lifetime_earned, lifetime_redeemed, tier_code, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, customer_id) DO UPDATE SET
            points_balance = excluded.points_balance,
            lifetime_earned = excluded.lifetime_earned,
            updated_at = excluded.updated_at`
        ).bind(
          businessId,
          customer.id,
          account.points_balance,
          account.lifetime_earned,
          account.lifetime_redeemed,
          account.tier_code,
          nowIso
        ),
        env.DB.prepare(
          `INSERT INTO loyalty_transactions (
            id, business_id, branch_id, customer_id, txn_type, points_delta, monetary_value_minor,
            reference_type, reference_id, journal_id, expires_at, note, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, 'EARN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          txn.id,
          businessId,
          branchId,
          customer.id,
          txn.points_delta,
          txn.monetary_value_minor,
          txn.reference_type,
          txn.reference_id,
          journalId,
          expiresAt,
          txn.note,
          idempotencyKey,
          actorUid,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'loyalty_transactions', txn.id, payload, nowIso),
      ];

      if (journalInput) {
        await postJournal(dbSafe(env.DB), journalInput, `${idempotencyKey}:j_loyearn`.slice(0, 128), {
          coa,
          extraStatements,
        });
      } else {
        await runBatches(env.DB, extraStatements);
      }

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/loyalty/redeem', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      const defaultBranchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      const pointsToRedeem = cleanIntMinor(body.points);
      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const invoiceId = cleanText(body.invoice_id, 64);

      const [customer, rules, coa, acct, invoice] = await Promise.all([
        requireCustomer(env.DB, businessId, customerId),
        ensureLoyaltyRulesSeeded(env.DB, businessId),
        ensureCrmCoaAccounts(env.DB, businessId),
        env.DB.prepare(
          'SELECT * FROM loyalty_accounts WHERE business_id = ? AND customer_id = ? LIMIT 1'
        )
          .bind(businessId, customerId)
          .first<LoyaltyAccountRecord>(),
        invoiceId
          ? env.DB.prepare('SELECT * FROM ar_invoices WHERE business_id = ? AND id = ? LIMIT 1')
              .bind(businessId, invoiceId)
              .first<ArInvoiceRecord>()
          : Promise.resolve(null),
      ]);

      if (invoiceId && !invoice) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', `Invoice '${invoiceId}' not found.`);
      }
      if (invoice) {
        assertRecordBranchScope(branchScope, invoice.branch_id, 'Invoice');
        assertOptionalSameBranch(body.branch_id, invoice.branch_id, 'Invoice');
      }
      const effectiveBranchId = invoice ? resolveBranchId(ctx, invoice.branch_id) : defaultBranchId;
      requirePermission(ctx, 'ledger.post', effectiveBranchId);
      if (invoice && invoice.customer_id !== customer.id) {
        throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Invoice belongs to a different customer.');
      }
      if (invoice && (invoice.status === 'PAID' || invoice.status === 'VOID' || invoice.status === 'WRITTEN_OFF')) {
        throw new GuardError(409, 'INVOICE_CLOSED', `Invoice '${invoice.invoice_no}' is ${invoice.status}.`);
      }

      const rule = resolveEffectiveLoyaltyRule(rules, entryDate);
      if (!rule) {
        throw new GuardError(400, 'MISSING_LOYALTY_RULE', 'No active effective loyalty rule configured.');
      }

      let redemption;
      try {
        redemption = validateLoyaltyRedemption({
          pointsToRedeem,
          currentBalance: acct ? asIntMinor(acct.points_balance) : 0,
          rule,
          targetAmountMinor: invoice ? asIntMinor(invoice.balance_minor) : null,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const txnId = nextId('loytxn');
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[effectiveBranchId] || ctx.legal_entity_id;
      const settlementAccountCode = invoice
        ? invoice.receivable_account_code || resolveCrmReceivableAccount(coa, customer.receivable_account_code)
        : cleanText(body.settlement_account_code, 16) || '4010';

      const journalInput = buildLoyaltyRedeemJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: effectiveBranchId,
        txn_id: txnId,
        entry_date: entryDate,
        customer_id: customer.id,
        customer_name: customer.name,
        points: redemption.points,
        monetary_value_minor: redemption.monetary_value_minor,
        settlement_account_code: settlementAccountCode,
        created_by: actorUid,
        created_at: nowIso,
      });

      const txn: LoyaltyTransactionRecord = {
        id: txnId,
        business_id: businessId,
        branch_id: effectiveBranchId,
        customer_id: customer.id,
        customer_name: customer.name,
        txn_type: 'REDEEM',
        points_delta: -redemption.points,
        monetary_value_minor: redemption.monetary_value_minor,
        reference_type: invoice ? 'AR_INVOICE' : cleanText(body.reference_type, 32),
        reference_id: invoice ? invoice.id : cleanText(body.reference_id, 64),
        journal_id: journalInput.id!,
        expires_at: null,
        note: cleanText(body.note, 200) || (invoice ? `Redeemed onto ${invoice.invoice_no}` : 'Loyalty redemption'),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      const account: LoyaltyAccountRecord = {
        business_id: businessId,
        customer_id: customer.id,
        customer_name: customer.name,
        points_balance: redemption.new_balance,
        lifetime_earned: acct ? asIntMinor(acct.lifetime_earned) : 0,
        lifetime_redeemed: (acct ? asIntMinor(acct.lifetime_redeemed) : 0) + redemption.points,
        tier_code: acct?.tier_code || 'STANDARD',
        updated_at: nowIso,
      };

      const extraStatements: D1Statement[] = [
        env.DB.prepare(
          `UPDATE loyalty_accounts
           SET points_balance = ?, lifetime_redeemed = ?, updated_at = ?
           WHERE business_id = ? AND customer_id = ?`
        ).bind(account.points_balance, account.lifetime_redeemed, nowIso, businessId, customer.id),
        env.DB.prepare(
          `INSERT INTO loyalty_transactions (
            id, business_id, branch_id, customer_id, txn_type, points_delta, monetary_value_minor,
            reference_type, reference_id, journal_id, expires_at, note, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, 'REDEEM', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`
        ).bind(
          txn.id,
          businessId,
          effectiveBranchId,
          customer.id,
          txn.points_delta,
          txn.monetary_value_minor,
          txn.reference_type,
          txn.reference_id,
          journalInput.id!,
          txn.note,
          idempotencyKey,
          actorUid,
          nowIso
        ),
      ];

      let updatedInvoice: ArInvoiceRecord | null = null;
      if (invoice) {
        const newPaid = asIntMinor(invoice.paid_minor) + redemption.monetary_value_minor;
        const nextState = computeInvoiceBalanceAndStatus({
          total_minor: invoice.total_minor,
          paid_minor: newPaid,
          credited_minor: invoice.credited_minor,
          debited_minor: invoice.debited_minor,
          written_off_minor: invoice.written_off_minor,
        });
        updatedInvoice = {
          ...invoice,
          paid_minor: newPaid,
          balance_minor: nextState.balance_minor,
          status: nextState.status,
          updated_at: nowIso,
        };
        extraStatements.push(
          env.DB.prepare(
            `UPDATE ar_invoices
             SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(newPaid, nextState.balance_minor, nextState.status, nowIso, businessId, invoice.branch_id, invoice.id)
        );
      }

      const payload = {
        ok: true,
        business_id: businessId,
        account,
        transaction: txn,
        invoice: updatedInvoice,
        journal_id: journalInput.id!,
      };
      extraStatements.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'loyalty_transactions', txn.id, payload, nowIso)
      );

      await postJournal(env.DB, journalInput, `${idempotencyKey}:j_loyred`.slice(0, 128), {
        coa,
        extraStatements,
      });

      return jsonResponse(payload, 201);
    });

    // 6. Gift Cards
    router.get('/api/v2/crm/gift-cards', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['g.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('g.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('g.customer_id = ?');
        bindings.push(customerId);
      }

      const res = await env.DB.prepare(
        `SELECT g.*, c.name AS customer_name
         FROM gift_cards g
         LEFT JOIN ar_customers c ON c.business_id = g.business_id AND c.id = g.customer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY g.created_at DESC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<GiftCardRecord>();
      return jsonResponse({ ok: true, business_id: businessId, gift_cards: res.results || [] });
    });

    router.post('/api/v2/crm/gift-cards', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const amountMinor = cleanIntMinor(body.initial_balance_minor ?? body.amount_minor);
      if (amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'initial_balance_minor must be positive.');
      }
      const issuedDate = cleanText(body.issued_date, 10) || new Date().toISOString().slice(0, 10);
      const customerId = cleanText(body.customer_id, 64);
      const paymentMethod = cleanText(body.payment_method, 32) || 'mpesa';

      const [customer, rules, coa] = await Promise.all([
        customerId ? requireCustomer(env.DB, businessId, customerId) : Promise.resolve(null),
        ensureCrmPolicyRulesSeeded(env.DB, businessId, ctx.uid, branchId),
        ensureCrmCoaAccounts(env.DB, businessId),
      ]);

      const expiryRule = resolveEffectiveCrmPolicyRule(
        rules,
        'GIFT_CARD_EXPIRY_DAYS',
        issuedDate,
        branchId
      );
      const expiryDate =
        cleanText(body.expiry_date, 10) ||
        (expiryRule && expiryRule.value_int > 0 ? addIsoDays(issuedDate, expiryRule.value_int) : null);

      const cardId = nextId('gc');
      const cardCode =
        cleanText(body.card_code, 48)?.toUpperCase() ||
        `GC-${issuedDate.replace(/-/g, '').slice(2)}-${cardId.slice(-6).toUpperCase()}`;
      const txnId = nextId('gctxn');
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;

      const journalInput = buildGiftCardIssueJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        txn_id: txnId,
        card_code: cardCode,
        entry_date: issuedDate,
        customer_id: customer?.id ?? null,
        payment_method: paymentMethod,
        cash_account_code:
          cleanText(body.cash_account_code, 16) || resolveCashAccountForPaymentMethod(paymentMethod),
        amount_minor: amountMinor,
        currency: (cleanText(body.currency, 8) as ErpCurrencyCode) || 'KES',
        created_by: actorUid,
        created_at: nowIso,
      });

      const giftCard: GiftCardRecord = {
        id: cardId,
        business_id: businessId,
        branch_id: branchId,
        card_code: cardCode,
        customer_id: customer?.id ?? null,
        customer_name: customer?.name ?? null,
        initial_balance_minor: amountMinor,
        current_balance_minor: amountMinor,
        currency: (cleanText(body.currency, 8) as ErpCurrencyCode) || 'KES',
        issued_date: issuedDate,
        expiry_date: expiryDate,
        status: 'ACTIVE',
        issue_journal_id: journalInput.id!,
        idempotency_key: idempotencyKey,
        notes: cleanText(body.notes, 200),
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const txn: GiftCardTransactionRecord = {
        id: txnId,
        business_id: businessId,
        branch_id: branchId,
        gift_card_id: cardId,
        txn_type: 'ISSUE',
        amount_minor: amountMinor,
        balance_after_minor: amountMinor,
        payment_method: paymentMethod,
        invoice_id: null,
        journal_id: journalInput.id!,
        note: giftCard.notes,
        idempotency_key: `${idempotencyKey}:txn`.slice(0, 128),
        created_by: actorUid,
        created_at: nowIso,
      };

      const payload = {
        ok: true,
        business_id: businessId,
        gift_card: giftCard,
        transaction: txn,
        journal_id: journalInput.id!,
      };

      await postJournal(env.DB, journalInput, `${idempotencyKey}:j_gciss`.slice(0, 128), {
        coa,
        extraStatements: [
          env.DB.prepare(
            `INSERT INTO gift_cards (
              id, business_id, branch_id, card_code, customer_id, initial_balance_minor,
              current_balance_minor, currency, issued_date, expiry_date, status,
              issue_journal_id, idempotency_key, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`
          ).bind(
            giftCard.id,
            businessId,
            branchId,
            cardCode,
            giftCard.customer_id,
            amountMinor,
            amountMinor,
            giftCard.currency,
            issuedDate,
            expiryDate,
            journalInput.id!,
            idempotencyKey,
            giftCard.notes,
            actorUid,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `INSERT INTO gift_card_transactions (
              id, business_id, branch_id, gift_card_id, txn_type, amount_minor, balance_after_minor,
              payment_method, invoice_id, journal_id, note, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, 'ISSUE', ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
          ).bind(
            txn.id,
            businessId,
            branchId,
            cardId,
            amountMinor,
            amountMinor,
            paymentMethod,
            journalInput.id!,
            txn.note,
            txn.idempotency_key,
            actorUid,
            nowIso
          ),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'gift_cards', cardId, payload, nowIso),
        ],
      });

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/gift-cards/:id/topup', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const amountMinor = cleanIntMinor(body.amount_minor);
      if (amountMinor <= 0) throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be positive.');

      const [card, coa] = await Promise.all([
        env.DB.prepare('SELECT * FROM gift_cards WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, params.id)
          .first<GiftCardRecord>(),
        ensureCrmCoaAccounts(env.DB, businessId),
      ]);
      if (!card) throw new GuardError(404, 'GIFT_CARD_NOT_FOUND', `Gift card '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, card.branch_id, 'Gift card');
      assertOptionalSameBranch(body.branch_id, card.branch_id, 'Gift card');
      const effectiveBranchId = resolveBranchId(ctx, body.branch_id ?? card.branch_id);
      requirePermission(ctx, 'ledger.post', effectiveBranchId);
      if (card.status === 'CANCELLED' || card.status === 'EXPIRED') {
        throw new GuardError(409, 'GIFT_CARD_INACTIVE', `Gift card '${card.card_code}' is ${card.status}.`);
      }

      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const paymentMethod = cleanText(body.payment_method, 32) || 'mpesa';
      const txnId = nextId('gctxn');
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[effectiveBranchId] || ctx.legal_entity_id;

      const journalInput = buildGiftCardIssueJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: effectiveBranchId,
        txn_id: txnId,
        card_code: card.card_code,
        entry_date: entryDate,
        customer_id: card.customer_id,
        payment_method: paymentMethod,
        amount_minor: amountMinor,
        is_topup: true,
        created_by: actorUid,
        created_at: nowIso,
      });

      const newBalance = asIntMinor(card.current_balance_minor) + amountMinor;
      const updatedCard: GiftCardRecord = {
        ...card,
        current_balance_minor: newBalance,
        status: 'ACTIVE',
        updated_at: nowIso,
      };
      const txn: GiftCardTransactionRecord = {
        id: txnId,
        business_id: businessId,
        branch_id: effectiveBranchId,
        gift_card_id: card.id,
        txn_type: 'TOPUP',
        amount_minor: amountMinor,
        balance_after_minor: newBalance,
        payment_method: paymentMethod,
        invoice_id: null,
        journal_id: journalInput.id!,
        note: cleanText(body.note, 200),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, gift_card: updatedCard, transaction: txn, journal_id: journalInput.id! };
      await postJournal(env.DB, journalInput, `${idempotencyKey}:j_gctop`.slice(0, 128), {
        coa,
        extraStatements: [
          env.DB.prepare(
            `UPDATE gift_cards
             SET current_balance_minor = ?, status = 'ACTIVE', updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(newBalance, nowIso, businessId, card.branch_id, card.id),
          env.DB.prepare(
            `INSERT INTO gift_card_transactions (
              id, business_id, branch_id, gift_card_id, txn_type, amount_minor, balance_after_minor,
              payment_method, invoice_id, journal_id, note, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, 'TOPUP', ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
          ).bind(
            txn.id,
            businessId,
            effectiveBranchId,
            card.id,
            amountMinor,
            newBalance,
            paymentMethod,
            journalInput.id!,
            txn.note,
            idempotencyKey,
            actorUid,
            nowIso
          ),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'gift_card_transactions', txn.id, payload, nowIso),
        ],
      });
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/gift-cards/:id/redeem', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const amountMinor = cleanIntMinor(body.amount_minor);
      if (amountMinor <= 0) throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be positive.');
      const entryDate = cleanText(body.entry_date, 10) || new Date().toISOString().slice(0, 10);
      const invoiceId = cleanText(body.invoice_id, 64);

      const [card, coa, taxRules, invoice] = await Promise.all([
        env.DB.prepare('SELECT * FROM gift_cards WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, params.id)
          .first<GiftCardRecord>(),
        ensureCrmCoaAccounts(env.DB, businessId),
        loadTaxRateRules(env.DB),
        invoiceId
          ? env.DB.prepare('SELECT * FROM ar_invoices WHERE business_id = ? AND id = ? LIMIT 1')
              .bind(businessId, invoiceId)
              .first<ArInvoiceRecord>()
          : Promise.resolve(null),
      ]);

      if (!card) throw new GuardError(404, 'GIFT_CARD_NOT_FOUND', `Gift card '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, card.branch_id, 'Gift card');
      assertOptionalSameBranch(body.branch_id, card.branch_id, 'Gift card');
      if (invoiceId && !invoice) {
        throw new GuardError(404, 'INVOICE_NOT_FOUND', `Invoice '${invoiceId}' not found.`);
      }
      if (invoice) {
        assertRecordBranchScope(branchScope, invoice.branch_id, 'Invoice');
        assertOptionalSameBranch(body.branch_id, invoice.branch_id, 'Invoice');
        if ((card.branch_id || 'main') !== (invoice.branch_id || 'main')) {
          throw new GuardError(403, 'FORBIDDEN', 'Gift card and invoice belong to different branches.');
        }
      }
      const effectiveBranchId = resolveBranchId(ctx, body.branch_id ?? card.branch_id);
      requirePermission(ctx, 'ledger.post', effectiveBranchId);

      if (card.status !== 'ACTIVE') {
        throw new GuardError(409, 'GIFT_CARD_INACTIVE', `Gift card '${card.card_code}' is ${card.status}.`);
      }
      if (card.expiry_date && entryDate > card.expiry_date) {
        throw new GuardError(409, 'GIFT_CARD_EXPIRED', `Gift card '${card.card_code}' expired on ${card.expiry_date}.`);
      }
      if (amountMinor > asIntMinor(card.current_balance_minor)) {
        throw new GuardError(
          409,
          'INSUFFICIENT_GIFT_CARD_BALANCE',
          `Redemption (${amountMinor} minor) exceeds gift card balance (${card.current_balance_minor} minor).`
        );
      }

      if (invoice && amountMinor > asIntMinor(invoice.balance_minor)) {
        throw new GuardError(
          409,
          'EXCEEDS_INVOICE_BALANCE',
          `Redemption (${amountMinor} minor) exceeds invoice open balance (${invoice.balance_minor} minor).`
        );
      }

      const txnId = nextId('gctxn');
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[effectiveBranchId] || ctx.legal_entity_id;

      let journalInput;
      try {
        journalInput = buildGiftCardRedeemJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: effectiveBranchId,
          txn_id: txnId,
          card_code: card.card_code,
          entry_date: entryDate,
          customer_id: card.customer_id || invoice?.customer_id || null,
          amount_minor: amountMinor,
          invoice_id: invoice?.id ?? null,
          receivable_account_code: invoice?.receivable_account_code || '1100',
          revenue_account_code: cleanText(body.revenue_account_code, 16) || '4010',
          tax_ty_cd: cleanText(body.tax_ty_cd, 4)?.toUpperCase() || 'B',
          taxRules,
          currency: card.currency,
          created_by: actorUid,
          created_at: nowIso,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const newBalance = asIntMinor(card.current_balance_minor) - amountMinor;
      const nextStatus = newBalance === 0 ? 'DEPLETED' : 'ACTIVE';
      const updatedCard: GiftCardRecord = {
        ...card,
        current_balance_minor: newBalance,
        status: nextStatus,
        updated_at: nowIso,
      };
      const txn: GiftCardTransactionRecord = {
        id: txnId,
        business_id: businessId,
        branch_id: effectiveBranchId,
        gift_card_id: card.id,
        txn_type: 'REDEEM',
        amount_minor: amountMinor,
        balance_after_minor: newBalance,
        payment_method: 'gift_card',
        invoice_id: invoice?.id ?? null,
        journal_id: journalInput.id!,
        note: cleanText(body.note, 200),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      const extraStatements: D1Statement[] = [
        env.DB.prepare(
          `UPDATE gift_cards
           SET current_balance_minor = ?, status = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(newBalance, nextStatus, nowIso, businessId, card.branch_id, card.id),
        env.DB.prepare(
          `INSERT INTO gift_card_transactions (
            id, business_id, branch_id, gift_card_id, txn_type, amount_minor, balance_after_minor,
            payment_method, invoice_id, journal_id, note, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, 'REDEEM', ?, ?, 'gift_card', ?, ?, ?, ?, ?, ?)`
        ).bind(
          txn.id,
          businessId,
          effectiveBranchId,
          card.id,
          amountMinor,
          newBalance,
          invoice?.id ?? null,
          journalInput.id!,
          txn.note,
          idempotencyKey,
          actorUid,
          nowIso
        ),
      ];

      let updatedInvoice: ArInvoiceRecord | null = null;
      if (invoice) {
        const newPaid = asIntMinor(invoice.paid_minor) + amountMinor;
        const nextState = computeInvoiceBalanceAndStatus({
          total_minor: invoice.total_minor,
          paid_minor: newPaid,
          credited_minor: invoice.credited_minor,
          debited_minor: invoice.debited_minor,
          written_off_minor: invoice.written_off_minor,
        });
        updatedInvoice = {
          ...invoice,
          paid_minor: newPaid,
          balance_minor: nextState.balance_minor,
          status: nextState.status,
          updated_at: nowIso,
        };
        extraStatements.push(
          env.DB.prepare(
            `UPDATE ar_invoices
             SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(newPaid, nextState.balance_minor, nextState.status, nowIso, businessId, invoice.branch_id, invoice.id)
        );
      }

      const payload = {
        ok: true,
        business_id: businessId,
        gift_card: updatedCard,
        transaction: txn,
        invoice: updatedInvoice,
        journal_id: journalInput.id!,
      };
      extraStatements.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'gift_card_transactions', txn.id, payload, nowIso)
      );

      await postJournal(env.DB, journalInput, `${idempotencyKey}:j_gcred`.slice(0, 128), {
        coa,
        extraStatements,
      });

      return jsonResponse(payload, 201);
    });

    // 7. Layaway Plans & Customer Deposits
    router.get('/api/v2/crm/layaways', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['l.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('l.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('l.customer_id = ?');
        bindings.push(customerId);
      }

      const res = await env.DB.prepare(
        `SELECT l.*, c.name AS customer_name
         FROM layaway_plans l
         LEFT JOIN ar_customers c ON c.business_id = l.business_id AND c.id = l.customer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY l.due_date ASC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<LayawayPlanRecord>();
      return jsonResponse({ ok: true, business_id: businessId, layaways: res.results || [] });
    });

    router.post('/api/v2/crm/layaways', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      const totalMinor = cleanIntMinor(body.total_minor);
      const initialDepositMinor = Math.max(0, cleanIntMinor(body.initial_deposit_minor ?? 0));
      const startDate = cleanText(body.start_date, 10) || new Date().toISOString().slice(0, 10);
      const dueDate = cleanText(body.due_date, 10) || addIsoDays(startDate, 30);
      const orderId = cleanText(body.order_id, 64);

      const [customer, rules, coa, orderRow] = await Promise.all([
        requireCustomer(env.DB, businessId, customerId),
        ensureCrmPolicyRulesSeeded(env.DB, businessId, ctx.uid, branchId),
        ensureCrmCoaAccounts(env.DB, businessId),
        orderId
          ? env.DB.prepare('SELECT id, branch_id, customer_id FROM sales_orders WHERE business_id = ? AND id = ? LIMIT 1')
              .bind(businessId, orderId)
              .first<{ id: string; branch_id: string; customer_id: string }>()
          : Promise.resolve(null),
      ]);
      if (orderId && !orderRow) {
        throw new GuardError(404, 'ORDER_NOT_FOUND', `Sales order '${orderId}' not found.`);
      }
      if (orderRow && (orderRow.branch_id || 'main') !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Sales order belongs to another branch.');
      }
      if (orderRow && orderRow.customer_id !== customer.id) {
        throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Sales order belongs to a different customer.');
      }

      try {
        validateLayawayCreation({
          totalMinor,
          initialDepositMinor,
          startDate,
          dueDate,
          rules,
          branchId,
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const layawayId = nextId('lay');
      const planNo =
        cleanText(body.plan_no, 48) ||
        `LAY-${startDate.replace(/-/g, '').slice(2)}-${layawayId.slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;

      const layaway: LayawayPlanRecord = {
        id: layawayId,
        business_id: businessId,
        branch_id: branchId,
        plan_no: planNo,
        customer_id: customer.id,
        customer_name: customer.name,
        order_id: orderId,
        total_minor: totalMinor,
        deposit_paid_minor: initialDepositMinor,
        balance_minor: totalMinor - initialDepositMinor,
        due_date: dueDate,
        status: 'ACTIVE',
        invoice_id: null,
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const stmts: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO layaway_plans (
            id, business_id, branch_id, plan_no, customer_id, order_id, total_minor,
            deposit_paid_minor, balance_minor, due_date, status, invoice_id, notes,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', NULL, ?, ?, ?, ?, ?)`
        ).bind(
          layaway.id,
          businessId,
          branchId,
          planNo,
          customer.id,
          layaway.order_id,
          totalMinor,
          initialDepositMinor,
          layaway.balance_minor,
          dueDate,
          layaway.notes,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
      ];

      let depositRecord: CustomerDepositRecord | null = null;
      let journalId: string | null = null;

      if (initialDepositMinor > 0) {
        const depositId = nextId('dep');
        const receiptNo = `DEP-${startDate.replace(/-/g, '').slice(2)}-${depositId.slice(-5).toUpperCase()}`;
        const paymentMethod = cleanText(body.payment_method, 32) || 'mpesa';
        const journalInput = buildCustomerDepositJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: branchId,
          deposit_id: depositId,
          receipt_no: receiptNo,
          deposit_date: startDate,
          customer_id: customer.id,
          customer_name: customer.name,
          payment_method: paymentMethod,
          amount_minor: initialDepositMinor,
          created_by: actorUid,
          created_at: nowIso,
        });
        journalId = journalInput.id!;
        depositRecord = {
          id: depositId,
          business_id: businessId,
          branch_id: branchId,
          customer_id: customer.id,
          customer_name: customer.name,
          layaway_id: layaway.id,
          order_id: layaway.order_id,
          receipt_no: receiptNo,
          deposit_date: startDate,
          payment_method: paymentMethod,
          payment_reference: cleanText(body.payment_reference, 64),
          amount_minor: initialDepositMinor,
          applied_minor: 0,
          unapplied_minor: initialDepositMinor,
          status: 'HELD',
          journal_id: journalId,
          idempotency_key: `${idempotencyKey}:dep`.slice(0, 128),
          notes: `Initial deposit for ${planNo}`,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        };
        stmts.push(
          env.DB.prepare(
            `INSERT INTO customer_deposits (
              id, business_id, branch_id, customer_id, layaway_id, order_id, receipt_no,
              deposit_date, payment_method, payment_reference, amount_minor, applied_minor,
              unapplied_minor, status, journal_id, idempotency_key, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'HELD', ?, ?, ?, ?, ?, ?)`
          ).bind(
            depositRecord.id,
            businessId,
            branchId,
            customer.id,
            layaway.id,
            layaway.order_id,
            receiptNo,
            startDate,
            paymentMethod,
            depositRecord.payment_reference,
            initialDepositMinor,
            initialDepositMinor,
            journalId,
            depositRecord.idempotency_key,
            depositRecord.notes,
            actorUid,
            nowIso,
            nowIso
          )
        );
        const payload = {
          ok: true,
          business_id: businessId,
          layaway,
          deposit: depositRecord,
          journal_id: journalId,
        };
        stmts.push(
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'layaway_plans', layaway.id, payload, nowIso)
        );
        await postJournal(env.DB, journalInput, `${idempotencyKey}:j_custdep`.slice(0, 128), {
          coa,
          extraStatements: stmts,
        });
        return jsonResponse(payload, 201);
      }

      const payload = { ok: true, business_id: businessId, layaway, deposit: null, journal_id: null };
      stmts.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'layaway_plans', layaway.id, payload, nowIso)
      );
      await runBatches(env.DB, stmts);
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/layaways/:id/payments', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const amountMinor = cleanIntMinor(body.amount_minor);
      if (amountMinor <= 0) throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be positive.');

      const [layaway, coa] = await Promise.all([
        env.DB.prepare('SELECT * FROM layaway_plans WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, params.id)
          .first<LayawayPlanRecord>(),
        ensureCrmCoaAccounts(env.DB, businessId),
      ]);
      if (!layaway) throw new GuardError(404, 'LAYAWAY_NOT_FOUND', `Layaway '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, layaway.branch_id, 'Layaway');
      assertOptionalSameBranch(body.branch_id, layaway.branch_id, 'Layaway');
      const effectiveBranchId = resolveBranchId(ctx, body.branch_id ?? layaway.branch_id);
      requirePermission(ctx, 'ledger.post', effectiveBranchId);
      if (layaway.status !== 'ACTIVE') {
        throw new GuardError(409, 'LAYAWAY_INACTIVE', `Layaway '${layaway.plan_no}' is ${layaway.status}.`);
      }
      if (amountMinor > asIntMinor(layaway.balance_minor)) {
        throw new GuardError(
          409,
          'OVERPAYMENT',
          `Installment (${amountMinor} minor) exceeds remaining layaway balance (${layaway.balance_minor} minor).`
        );
      }

      const customer = await requireCustomer(env.DB, businessId, layaway.customer_id);
      const depositDate = cleanText(body.deposit_date, 10) || new Date().toISOString().slice(0, 10);
      const paymentMethod = cleanText(body.payment_method, 32) || 'mpesa';
      const depositId = nextId('dep');
      const receiptNo = `DEP-${depositDate.replace(/-/g, '').slice(2)}-${depositId.slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[effectiveBranchId] || ctx.legal_entity_id;

      const journalInput = buildCustomerDepositJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: effectiveBranchId,
        deposit_id: depositId,
        receipt_no: receiptNo,
        deposit_date: depositDate,
        customer_id: customer.id,
        customer_name: customer.name,
        payment_method: paymentMethod,
        amount_minor: amountMinor,
        created_by: actorUid,
        created_at: nowIso,
      });

      const newPaid = asIntMinor(layaway.deposit_paid_minor) + amountMinor;
      const newBal = Math.max(0, asIntMinor(layaway.total_minor) - newPaid);
      const updatedLayaway: LayawayPlanRecord = {
        ...layaway,
        deposit_paid_minor: newPaid,
        balance_minor: newBal,
        updated_at: nowIso,
      };
      const deposit: CustomerDepositRecord = {
        id: depositId,
        business_id: businessId,
        branch_id: effectiveBranchId,
        customer_id: customer.id,
        customer_name: customer.name,
        layaway_id: layaway.id,
        order_id: layaway.order_id,
        receipt_no: receiptNo,
        deposit_date: depositDate,
        payment_method: paymentMethod,
        payment_reference: cleanText(body.payment_reference, 64),
        amount_minor: amountMinor,
        applied_minor: 0,
        unapplied_minor: amountMinor,
        status: 'HELD',
        journal_id: journalInput.id!,
        idempotency_key: idempotencyKey,
        notes: cleanText(body.notes, 200) || `Layaway installment for ${layaway.plan_no}`,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = {
        ok: true,
        business_id: businessId,
        layaway: updatedLayaway,
        deposit,
        journal_id: journalInput.id!,
      };

      await postJournal(env.DB, journalInput, `${idempotencyKey}:j_custdep`.slice(0, 128), {
        coa,
        extraStatements: [
          env.DB.prepare(
            `UPDATE layaway_plans
             SET deposit_paid_minor = ?, balance_minor = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(newPaid, newBal, nowIso, businessId, layaway.branch_id, layaway.id),
          env.DB.prepare(
            `INSERT INTO customer_deposits (
              id, business_id, branch_id, customer_id, layaway_id, order_id, receipt_no,
              deposit_date, payment_method, payment_reference, amount_minor, applied_minor,
              unapplied_minor, status, journal_id, idempotency_key, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'HELD', ?, ?, ?, ?, ?, ?)`
          ).bind(
            deposit.id,
            businessId,
            effectiveBranchId,
            customer.id,
            layaway.id,
            layaway.order_id,
            receiptNo,
            depositDate,
            paymentMethod,
            deposit.payment_reference,
            amountMinor,
            amountMinor,
            journalInput.id!,
            idempotencyKey,
            deposit.notes,
            actorUid,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'customer_deposits', deposit.id, payload, nowIso),
        ],
      });

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/layaways/:id/complete', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const layaway = await env.DB.prepare('SELECT * FROM layaway_plans WHERE business_id = ? AND id = ? LIMIT 1')
        .bind(businessId, params.id)
        .first<LayawayPlanRecord>();
      if (!layaway) throw new GuardError(404, 'LAYAWAY_NOT_FOUND', `Layaway '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, layaway.branch_id, 'Layaway');
      requirePermission(ctx, 'ledger.post', layaway.branch_id);

      const depositsRes = await env.DB.prepare(
        `SELECT * FROM customer_deposits
         WHERE business_id = ? AND branch_id = ? AND layaway_id = ? AND status IN ('HELD', 'PARTIAL_APPLIED')
         ORDER BY deposit_date ASC LIMIT 50`
      )
        .bind(businessId, layaway.branch_id, layaway.id)
        .all<CustomerDepositRecord>();
      if (layaway.status !== 'ACTIVE') {
        throw new GuardError(409, 'LAYAWAY_INACTIVE', `Layaway '${layaway.plan_no}' is ${layaway.status}.`);
      }
      if (asIntMinor(layaway.balance_minor) > 0 && body.allow_credit_balance !== true) {
        throw new GuardError(
          409,
          'LAYAWAY_BALANCE_REMAINING',
          `Layaway '${layaway.plan_no}' still has ${layaway.balance_minor} minor unpaid.`
        );
      }

      const customer = await requireCustomer(env.DB, businessId, layaway.customer_id);
      const heldDeposits = depositsRes.results || [];
      const totalHeldMinor = heldDeposits.reduce((s, d) => s + asIntMinor(d.unapplied_minor), 0);
      const netCreditMinor = Math.max(0, asIntMinor(layaway.total_minor) - totalHeldMinor);
      const invoiceDate = cleanText(body.invoice_date, 10) || new Date().toISOString().slice(0, 10);
      const dueDate =
        cleanText(body.due_date, 10) ||
        addIsoDays(invoiceDate, Math.max(0, cleanIntMinor(customer.payment_terms_days || 30)));
      const nowIso = new Date().toISOString();

      const { invoice, journalId } = await createArInvoiceAndPostGl(env.DB, {
        ctx,
        businessId,
        branchId: layaway.branch_id,
        customer,
        invoiceDate,
        dueDate,
        lines: [
          {
            description: `Layaway Completion · ${layaway.plan_no}`,
            qty: 1,
            unit_price_minor: layaway.total_minor,
            tax_ty_cd: cleanText(body.tax_ty_cd, 4)?.toUpperCase() || 'B',
            tax_inclusive: true,
          },
        ],
        revenueAccountCode: cleanText(body.revenue_account_code, 16) || '4010',
        notes: `Completed layaway ${layaway.plan_no}`,
        idempotencyKey,
        netCreditExposureOverrideMinor: netCreditMinor,
      });

      const coa = await ensureCrmCoaAccounts(env.DB, businessId);
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[layaway.branch_id] || ctx.legal_entity_id;

      let totalApplied = 0;
      const applyJournalIds: string[] = [];
      for (let i = 0; i < heldDeposits.length; i += 1) {
        const dep = heldDeposits[i];
        const remainingToApply = Math.min(
          asIntMinor(dep.unapplied_minor),
          Math.max(0, asIntMinor(invoice.total_minor) - totalApplied)
        );
        if (remainingToApply <= 0) break;

        const jApply = buildDepositApplyJournalInput({
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: layaway.branch_id,
          deposit_id: dep.id,
          receipt_no: dep.receipt_no,
          invoice_no: invoice.invoice_no,
          apply_date: invoiceDate,
          customer_id: customer.id,
          customer_name: customer.name,
          receivable_account_code: invoice.receivable_account_code,
          amount_minor: remainingToApply,
          created_by: actorUid,
          created_at: nowIso,
        });
        applyJournalIds.push(jApply.id!);
        const newApplied = asIntMinor(dep.applied_minor) + remainingToApply;
        const newUnapplied = asIntMinor(dep.unapplied_minor) - remainingToApply;
        const depStatus = newUnapplied === 0 ? 'APPLIED' : 'PARTIAL_APPLIED';
        await postJournal(env.DB, jApply, `${idempotencyKey}:depapp:${i}`.slice(0, 128), {
          coa,
          extraStatements: [
            env.DB.prepare(
              `UPDATE customer_deposits
               SET applied_minor = ?, unapplied_minor = ?, status = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(newApplied, newUnapplied, depStatus, nowIso, businessId, dep.branch_id, dep.id),
          ],
        });
        totalApplied += remainingToApply;
      }

      const nextInvState = computeInvoiceBalanceAndStatus({
        total_minor: invoice.total_minor,
        paid_minor: totalApplied,
        credited_minor: 0,
        debited_minor: 0,
        written_off_minor: 0,
      });
      const finalInvoice: ArInvoiceRecord = {
        ...invoice,
        paid_minor: totalApplied,
        balance_minor: nextInvState.balance_minor,
        status: nextInvState.status,
      };
      const completedLayaway: LayawayPlanRecord = {
        ...layaway,
        status: 'COMPLETED',
        invoice_id: invoice.id,
        updated_at: nowIso,
      };

      const payload = {
        ok: true,
        business_id: businessId,
        layaway: completedLayaway,
        invoice: finalInvoice,
        invoice_journal_id: journalId,
        apply_journal_ids: applyJournalIds,
      };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE ar_invoices SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(totalApplied, nextInvState.balance_minor, nextInvState.status, nowIso, businessId, layaway.branch_id, invoice.id),
        env.DB.prepare(
          `UPDATE layaway_plans SET status = 'COMPLETED', invoice_id = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(invoice.id, nowIso, businessId, layaway.branch_id, layaway.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'layaway_plans', layaway.id, payload, nowIso),
      ]);

      return jsonResponse(payload, 201);
    });

    router.get('/api/v2/crm/deposits', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['d.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('d.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('d.customer_id = ?');
        bindings.push(customerId);
      }

      const res = await env.DB.prepare(
        `SELECT d.*, c.name AS customer_name
         FROM customer_deposits d
         LEFT JOIN ar_customers c ON c.business_id = d.business_id AND c.id = d.customer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY d.deposit_date DESC, d.created_at DESC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<CustomerDepositRecord>();
      return jsonResponse({ ok: true, business_id: businessId, deposits: res.results || [] });
    });

    router.post('/api/v2/crm/deposits', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      const amountMinor = cleanIntMinor(body.amount_minor);
      if (amountMinor <= 0) throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be positive.');
      const layawayId = cleanText(body.layaway_id, 64);
      const orderId = cleanText(body.order_id, 64);

      const [customer, coa, layawayRow, orderRow] = await Promise.all([
        requireCustomer(env.DB, businessId, customerId),
        ensureCrmCoaAccounts(env.DB, businessId),
        layawayId
          ? env.DB.prepare('SELECT id, branch_id, customer_id FROM layaway_plans WHERE business_id = ? AND id = ? LIMIT 1')
              .bind(businessId, layawayId)
              .first<{ id: string; branch_id: string; customer_id: string }>()
          : Promise.resolve(null),
        orderId
          ? env.DB.prepare('SELECT id, branch_id, customer_id FROM sales_orders WHERE business_id = ? AND id = ? LIMIT 1')
              .bind(businessId, orderId)
              .first<{ id: string; branch_id: string; customer_id: string }>()
          : Promise.resolve(null),
      ]);
      if (layawayId && !layawayRow) {
        throw new GuardError(404, 'LAYAWAY_NOT_FOUND', `Layaway '${layawayId}' not found.`);
      }
      if (layawayRow && (layawayRow.branch_id || 'main') !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Layaway belongs to another branch.');
      }
      if (layawayRow && layawayRow.customer_id !== customer.id) {
        throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Layaway belongs to a different customer.');
      }
      if (orderId && !orderRow) {
        throw new GuardError(404, 'ORDER_NOT_FOUND', `Sales order '${orderId}' not found.`);
      }
      if (orderRow && (orderRow.branch_id || 'main') !== branchId) {
        throw new GuardError(403, 'FORBIDDEN', 'Sales order belongs to another branch.');
      }
      if (orderRow && orderRow.customer_id !== customer.id) {
        throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Sales order belongs to a different customer.');
      }

      const depositDate = cleanText(body.deposit_date, 10) || new Date().toISOString().slice(0, 10);
      const paymentMethod = cleanText(body.payment_method, 32) || 'mpesa';
      const depositId = nextId('dep');
      const receiptNo =
        cleanText(body.receipt_no, 48) ||
        `DEP-${depositDate.replace(/-/g, '').slice(2)}-${depositId.slice(-5).toUpperCase()}`;
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id;

      const journalInput = buildCustomerDepositJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: branchId,
        deposit_id: depositId,
        receipt_no: receiptNo,
        deposit_date: depositDate,
        customer_id: customer.id,
        customer_name: customer.name,
        payment_method: paymentMethod,
        amount_minor: amountMinor,
        created_by: actorUid,
        created_at: nowIso,
      });

      const deposit: CustomerDepositRecord = {
        id: depositId,
        business_id: businessId,
        branch_id: branchId,
        customer_id: customer.id,
        customer_name: customer.name,
        layaway_id: layawayId,
        order_id: orderId,
        receipt_no: receiptNo,
        deposit_date: depositDate,
        payment_method: paymentMethod,
        payment_reference: cleanText(body.payment_reference, 64),
        amount_minor: amountMinor,
        applied_minor: 0,
        unapplied_minor: amountMinor,
        status: 'HELD',
        journal_id: journalInput.id!,
        idempotency_key: idempotencyKey,
        notes: cleanText(body.notes, 200),
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, deposit, journal_id: journalInput.id! };
      await postJournal(env.DB, journalInput, `${idempotencyKey}:j_custdep`.slice(0, 128), {
        coa,
        extraStatements: [
          env.DB.prepare(
            `INSERT INTO customer_deposits (
              id, business_id, branch_id, customer_id, layaway_id, order_id, receipt_no,
              deposit_date, payment_method, payment_reference, amount_minor, applied_minor,
              unapplied_minor, status, journal_id, idempotency_key, notes, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'HELD', ?, ?, ?, ?, ?, ?)`
          ).bind(
            deposit.id,
            businessId,
            branchId,
            customer.id,
            deposit.layaway_id,
            deposit.order_id,
            receiptNo,
            depositDate,
            paymentMethod,
            deposit.payment_reference,
            amountMinor,
            amountMinor,
            journalInput.id!,
            idempotencyKey,
            deposit.notes,
            actorUid,
            nowIso,
            nowIso
          ),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'customer_deposits', deposit.id, payload, nowIso),
        ],
      });

      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/deposits/:id/apply', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const invoiceId = cleanText(body.invoice_id, 64);
      if (!invoiceId) throw new GuardError(400, 'MISSING_INVOICE', 'invoice_id is required.');

      const [deposit, invoice, coa] = await Promise.all([
        env.DB.prepare('SELECT * FROM customer_deposits WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, params.id)
          .first<CustomerDepositRecord>(),
        env.DB.prepare('SELECT * FROM ar_invoices WHERE business_id = ? AND id = ? LIMIT 1')
          .bind(businessId, invoiceId)
          .first<ArInvoiceRecord>(),
        ensureCrmCoaAccounts(env.DB, businessId),
      ]);

      if (!deposit) throw new GuardError(404, 'DEPOSIT_NOT_FOUND', `Deposit '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, deposit.branch_id, 'Deposit');
      if (!invoice) throw new GuardError(404, 'INVOICE_NOT_FOUND', `Invoice '${invoiceId}' not found.`);
      assertRecordBranchScope(branchScope, invoice.branch_id, 'Invoice');
      if ((deposit.branch_id || 'main') !== (invoice.branch_id || 'main')) {
        throw new GuardError(403, 'FORBIDDEN', 'Deposit and invoice belong to different branches.');
      }
      requirePermission(ctx, 'ledger.post', deposit.branch_id);
      if (deposit.customer_id !== invoice.customer_id) {
        throw new GuardError(400, 'CUSTOMER_MISMATCH', 'Deposit and invoice belong to different customers.');
      }
      if (deposit.status === 'APPLIED' || deposit.status === 'REFUNDED' || asIntMinor(deposit.unapplied_minor) <= 0) {
        throw new GuardError(409, 'DEPOSIT_UNAVAILABLE', 'Deposit has no unapplied balance remaining.');
      }
      if (invoice.status === 'PAID' || invoice.status === 'VOID' || invoice.status === 'WRITTEN_OFF') {
        throw new GuardError(409, 'INVOICE_CLOSED', `Invoice '${invoice.invoice_no}' is ${invoice.status}.`);
      }

      const maxApplicable = Math.min(asIntMinor(deposit.unapplied_minor), asIntMinor(invoice.balance_minor));
      const requested = cleanIntMinor(body.amount_minor);
      const applyMinor = requested > 0 ? requested : maxApplicable;
      if (applyMinor <= 0 || applyMinor > maxApplicable) {
        throw new GuardError(
          409,
          'INVALID_APPLY_AMOUNT',
          `Requested apply amount (${applyMinor}) exceeds available (${maxApplicable}).`
        );
      }

      const customer = await requireCustomer(env.DB, businessId, deposit.customer_id);
      const applyDate = cleanText(body.apply_date, 10) || new Date().toISOString().slice(0, 10);
      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[deposit.branch_id] || ctx.legal_entity_id;

      const journalInput = buildDepositApplyJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: deposit.branch_id,
        deposit_id: deposit.id,
        receipt_no: deposit.receipt_no,
        invoice_no: invoice.invoice_no,
        apply_date: applyDate,
        customer_id: customer.id,
        customer_name: customer.name,
        receivable_account_code: invoice.receivable_account_code || '1100',
        amount_minor: applyMinor,
        created_by: actorUid,
        created_at: nowIso,
      });

      const newDepApplied = asIntMinor(deposit.applied_minor) + applyMinor;
      const newDepUnapplied = asIntMinor(deposit.unapplied_minor) - applyMinor;
      const depStatus = newDepUnapplied === 0 ? 'APPLIED' : 'PARTIAL_APPLIED';

      const newInvPaid = asIntMinor(invoice.paid_minor) + applyMinor;
      const nextInvState = computeInvoiceBalanceAndStatus({
        total_minor: invoice.total_minor,
        paid_minor: newInvPaid,
        credited_minor: invoice.credited_minor,
        debited_minor: invoice.debited_minor,
        written_off_minor: invoice.written_off_minor,
      });

      const updatedDeposit: CustomerDepositRecord = {
        ...deposit,
        applied_minor: newDepApplied,
        unapplied_minor: newDepUnapplied,
        status: depStatus,
        updated_at: nowIso,
      };
      const updatedInvoice: ArInvoiceRecord = {
        ...invoice,
        paid_minor: newInvPaid,
        balance_minor: nextInvState.balance_minor,
        status: nextInvState.status,
        updated_at: nowIso,
      };

      const payload = {
        ok: true,
        business_id: businessId,
        deposit: updatedDeposit,
        invoice: updatedInvoice,
        journal_id: journalInput.id!,
      };

      await postJournal(env.DB, journalInput, `${idempotencyKey}:j_depapp`.slice(0, 128), {
        coa,
        extraStatements: [
          env.DB.prepare(
            `UPDATE customer_deposits
             SET applied_minor = ?, unapplied_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(newDepApplied, newDepUnapplied, depStatus, nowIso, businessId, deposit.branch_id, deposit.id),
          env.DB.prepare(
            `UPDATE ar_invoices
             SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(newInvPaid, nextInvState.balance_minor, nextInvState.status, nowIso, businessId, invoice.branch_id, invoice.id),
          buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'customer_deposits', deposit.id, payload, nowIso),
        ],
      });

      return jsonResponse(payload);
    });

    router.post('/api/v2/crm/deposits/:id/refund', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const deposit = await env.DB.prepare(
        'SELECT * FROM customer_deposits WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<CustomerDepositRecord>();

      if (!deposit) throw new GuardError(404, 'DEPOSIT_NOT_FOUND', `Deposit '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, deposit.branch_id, 'Deposit');
      requirePermission(ctx, 'ledger.post', deposit.branch_id);
      if (deposit.status === 'APPLIED' || deposit.status === 'REFUNDED' || asIntMinor(deposit.unapplied_minor) <= 0) {
        throw new GuardError(409, 'DEPOSIT_UNAVAILABLE', 'Deposit has no unapplied balance to refund.');
      }

      const [rules, coa] = await Promise.all([
        ensureCrmPolicyRulesSeeded(env.DB, businessId, ctx.uid, deposit.branch_id),
        ensureCrmCoaAccounts(env.DB, businessId),
      ]);

      const customer = await requireCustomer(env.DB, businessId, deposit.customer_id);
      const refundDate = cleanText(body.refund_date, 10) || new Date().toISOString().slice(0, 10);
      const releaseMinor = asIntMinor(deposit.unapplied_minor);

      let forfeitFeeMinor = Math.max(0, cleanIntMinor(body.forfeit_fee_minor ?? 0));
      if (body.forfeit_fee_minor === undefined && deposit.layaway_id) {
        const feeRule = resolveEffectiveCrmPolicyRule(
          rules,
          'LAYAWAY_FORFEIT_FEE_BPS',
          refundDate,
          deposit.branch_id
        );
        if (feeRule && feeRule.value_int > 0) {
          forfeitFeeMinor = Math.floor((releaseMinor * feeRule.value_int) / 10_000);
        }
      }
      forfeitFeeMinor = Math.min(releaseMinor, forfeitFeeMinor);

      const nowIso = new Date().toISOString();
      const actorUid = ctx.staff_id || ctx.uid;
      const legalEntityId = ctx.branch_legal_entity_map[deposit.branch_id] || ctx.legal_entity_id;
      const paymentMethod = cleanText(body.payment_method, 32) || deposit.payment_method;

      const journalInput = buildDepositRefundJournalInput({
        business_id: businessId,
        legal_entity_id: legalEntityId,
        branch_id: deposit.branch_id,
        deposit_id: deposit.id,
        receipt_no: deposit.receipt_no,
        refund_date: refundDate,
        customer_id: customer.id,
        customer_name: customer.name,
        payment_method: paymentMethod,
        gross_release_minor: releaseMinor,
        forfeit_fee_minor: forfeitFeeMinor,
        created_by: actorUid,
        created_at: nowIso,
      });

      const nextStatus = forfeitFeeMinor === releaseMinor ? 'FORFEITED' : 'REFUNDED';
      const updatedDeposit: CustomerDepositRecord = {
        ...deposit,
        unapplied_minor: 0,
        status: nextStatus,
        updated_at: nowIso,
      };
      const extraStatements: D1Statement[] = [
        env.DB.prepare(
          `UPDATE customer_deposits
           SET unapplied_minor = 0, status = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(nextStatus, nowIso, businessId, deposit.branch_id, deposit.id),
      ];
      if (deposit.layaway_id) {
        extraStatements.push(
          env.DB.prepare(
            `UPDATE layaway_plans
             SET status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ? AND status = 'ACTIVE'`
          ).bind(forfeitFeeMinor > 0 ? 'FORFEITED' : 'CANCELLED', nowIso, businessId, deposit.branch_id, deposit.layaway_id)
        );
      }

      const payload = {
        ok: true,
        business_id: businessId,
        deposit: updatedDeposit,
        refunded_cash_minor: releaseMinor - forfeitFeeMinor,
        forfeit_fee_minor: forfeitFeeMinor,
        journal_id: journalInput.id!,
      };
      extraStatements.push(
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'customer_deposits', deposit.id, payload, nowIso)
      );

      await postJournal(env.DB, journalInput, `${idempotencyKey}:j_depref`.slice(0, 128), {
        coa,
        extraStatements,
      });

      return jsonResponse(payload);
    });

    // 8. Support Tickets & Effective-Dated SLAs
    router.get('/api/v2/crm/tickets/sla-policies', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const policies = await ensureSlaPoliciesSeeded(env.DB, businessId);
      return jsonResponse({ ok: true, business_id: businessId, policies });
    });

    router.post('/api/v2/crm/tickets/sla-policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const priority = String(body.priority || 'MEDIUM').trim().toUpperCase() as SupportTicketPriority;
      if (!['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority)) {
        throw new GuardError(400, 'INVALID_PRIORITY', 'priority must be LOW, MEDIUM, HIGH, or URGENT.');
      }
      const firstResp = Math.max(1, cleanIntMinor(body.first_response_minutes ?? 60));
      const resMin = Math.max(firstResp, cleanIntMinor(body.resolution_minutes ?? 480));
      const nowIso = new Date().toISOString();
      const requestedId = cleanText(body.id, 64);
      if (requestedId) {
        const existingPolicy = await env.DB.prepare(
          'SELECT business_id FROM support_sla_policies WHERE id = ? LIMIT 1'
        )
          .bind(requestedId)
          .first<{ business_id: string }>();
        if (existingPolicy && existingPolicy.business_id !== businessId) {
          throw new GuardError(403, 'FORBIDDEN', 'SLA policy belongs to another business.');
        }
      }
      const policyId = requestedId || nextId('sla');

      const policy: SupportSlaPolicyRow = {
        id: policyId,
        business_id: businessId,
        priority,
        first_response_minutes: firstResp,
        resolution_minutes: resMin,
        effective_from: cleanText(body.effective_from, 10) || nowIso.slice(0, 10),
        effective_to: cleanText(body.effective_to, 10),
        verification_status:
          String(body.verification_status || 'VERIFIED').toUpperCase() === 'NEEDS_VERIFICATION'
            ? 'NEEDS_VERIFICATION'
            : 'VERIFIED',
        active: body.active === false || body.active === 0 ? 0 : 1,
        note: cleanText(body.note, 200),
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, policy };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO support_sla_policies (
            id, business_id, priority, first_response_minutes, resolution_minutes,
            effective_from, effective_to, verification_status, active, note, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            priority = excluded.priority,
            first_response_minutes = excluded.first_response_minutes,
            resolution_minutes = excluded.resolution_minutes,
            effective_from = excluded.effective_from,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            active = excluded.active,
            note = excluded.note,
            updated_at = excluded.updated_at
          WHERE support_sla_policies.business_id = excluded.business_id`
        ).bind(
          policy.id,
          businessId,
          policy.priority,
          policy.first_response_minutes,
          policy.resolution_minutes,
          policy.effective_from,
          policy.effective_to,
          policy.verification_status,
          policy.active ? 1 : 0,
          policy.note ?? null,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'support_sla_policies', policy.id, payload, nowIso),
      ]);
      return jsonResponse(payload, 201);
    });

    router.get('/api/v2/crm/tickets', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customerId = cleanText(url.searchParams.get('customer_id'), 64);

      const conditions = ['t.business_id = ?'];
      const bindings: unknown[] = [businessId];
      if (isBranchScoped) {
        conditions.push('t.branch_id = ?');
        bindings.push(branchScope);
      }
      if (customerId) {
        conditions.push('t.customer_id = ?');
        bindings.push(customerId);
      }

      const res = await env.DB.prepare(
        `SELECT t.*, c.name AS customer_name
         FROM support_tickets t
         LEFT JOIN ar_customers c ON c.business_id = t.business_id AND c.id = t.customer_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY t.updated_at DESC
         LIMIT 100`
      )
        .bind(...bindings)
        .all<SupportTicketRecord>();

      const nowIso = new Date().toISOString();
      const tickets = (res.results || []).map((t) => ({
        ...t,
        ...evaluateTicketSlaBreaches(t, nowIso),
      }));
      return jsonResponse({ ok: true, business_id: businessId, tickets });
    });

    router.get('/api/v2/crm/tickets/:id', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));

      const ticket = await env.DB.prepare(
        `SELECT t.*, c.name AS customer_name
         FROM support_tickets t
         LEFT JOIN ar_customers c ON c.business_id = t.business_id AND c.id = t.customer_id
         WHERE t.business_id = ? AND t.id = ? LIMIT 1`
      )
        .bind(businessId, params.id)
        .first<SupportTicketRecord>();
      if (!ticket) throw new GuardError(404, 'TICKET_NOT_FOUND', `Ticket '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, ticket.branch_id, 'Ticket');
      requirePermission(ctx, 'sales.read', ticket.branch_id);

      const commentsRes = await env.DB.prepare(
        `SELECT * FROM support_ticket_comments
         WHERE business_id = ? AND ticket_id = ?
         ORDER BY created_at ASC LIMIT 100`
      )
        .bind(businessId, ticket.id)
        .all<SupportTicketCommentRecord>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        ticket: { ...ticket, ...evaluateTicketSlaBreaches(ticket) },
        comments: commentsRes.results || [],
      });
    });

    router.post('/api/v2/crm/tickets', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const customerId = cleanText(body.customer_id, 64);
      if (!customerId) throw new GuardError(400, 'MISSING_CUSTOMER', 'customer_id is required.');
      const subject = cleanText(body.subject, 160);
      if (!subject) throw new GuardError(400, 'MISSING_SUBJECT', 'Ticket subject is required.');

      const priority = (cleanText(body.priority, 16)?.toUpperCase() ||
        'MEDIUM') as SupportTicketPriority;
      if (!['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority)) {
        throw new GuardError(400, 'INVALID_PRIORITY', 'Invalid ticket priority.');
      }

      const [customer, policies] = await Promise.all([
        requireCustomer(env.DB, businessId, customerId),
        ensureSlaPoliciesSeeded(env.DB, businessId),
      ]);

      const nowIso = cleanText(body.created_at, 40) || new Date().toISOString();
      let sla;
      try {
        sla = computeTicketSlaDeadlines({ createdAtIso: nowIso, priority, policies });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }

      const ticketId = nextId('tkt');
      const ticketNo =
        cleanText(body.ticket_no, 48) ||
        `TKT-${nowIso.slice(0, 10).replace(/-/g, '')}-${ticketId.slice(-5).toUpperCase()}`;

      const assignedToUid = cleanText(body.assigned_to_uid, 64);
      const ticket: SupportTicketRecord = {
        id: ticketId,
        business_id: businessId,
        branch_id: branchId,
        ticket_no: ticketNo,
        customer_id: customer.id,
        customer_name: customer.name,
        subject,
        description: cleanText(body.description, 1000) || subject,
        category: cleanText(body.category, 48) || 'GENERAL',
        priority,
        status: assignedToUid ? 'IN_PROGRESS' : 'OPEN',
        assigned_to_uid: assignedToUid,
        assigned_to_name: cleanText(body.assigned_to_name, 100),
        sla_policy_id: sla.policy.id,
        first_response_due_at: sla.first_response_due_at,
        resolution_due_at: sla.resolution_due_at,
        first_responded_at: null,
        resolved_at: null,
        sla_response_breached: 0,
        sla_resolution_breached: 0,
        resolution_summary: null,
        idempotency_key: idempotencyKey,
        created_by: ctx.staff_id || ctx.uid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, ticket, sla_policy: sla.policy };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO support_tickets (
            id, business_id, branch_id, ticket_no, customer_id, subject, description, category,
            priority, status, assigned_to_uid, assigned_to_name, sla_policy_id,
            first_response_due_at, resolution_due_at, first_responded_at, resolved_at,
            sla_response_breached, sla_resolution_breached, resolution_summary,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, 0, NULL, ?, ?, ?, ?)`
        ).bind(
          ticket.id,
          businessId,
          branchId,
          ticketNo,
          customer.id,
          ticket.subject,
          ticket.description,
          ticket.category,
          priority,
          ticket.status,
          ticket.assigned_to_uid,
          ticket.assigned_to_name,
          ticket.sla_policy_id,
          ticket.first_response_due_at,
          ticket.resolution_due_at,
          idempotencyKey,
          ticket.created_by,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'support_tickets', ticket.id, payload, nowIso),
      ]);
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/tickets/:id/assign', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const ticket = await env.DB.prepare(
        'SELECT * FROM support_tickets WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<SupportTicketRecord>();
      if (!ticket) throw new GuardError(404, 'TICKET_NOT_FOUND', `Ticket '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, ticket.branch_id, 'Ticket');
      requirePermission(ctx, 'sales.create', ticket.branch_id);

      const assignedUid = cleanText(body.assigned_to_uid, 64) || ctx.staff_id || ctx.uid;
      const assignedName = cleanText(body.assigned_to_name, 100) || ctx.username;
      const nextStatus: SupportTicketStatus = ticket.status === 'OPEN' ? 'IN_PROGRESS' : ticket.status;
      const nowIso = new Date().toISOString();

      const updated: SupportTicketRecord = {
        ...ticket,
        assigned_to_uid: assignedUid,
        assigned_to_name: assignedName,
        status: nextStatus,
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, ticket: updated };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE support_tickets
           SET assigned_to_uid = ?, assigned_to_name = ?, status = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(assignedUid, assignedName, nextStatus, nowIso, businessId, ticket.branch_id, ticket.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'support_tickets', ticket.id, payload, nowIso),
      ]);
      return jsonResponse(payload);
    });

    router.post('/api/v2/crm/tickets/:id/respond', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const ticket = await env.DB.prepare(
        'SELECT * FROM support_tickets WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<SupportTicketRecord>();
      if (!ticket) throw new GuardError(404, 'TICKET_NOT_FOUND', `Ticket '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, ticket.branch_id, 'Ticket');
      requirePermission(ctx, 'sales.create', ticket.branch_id);

      const commentBody = cleanText(body.body, 1500);
      if (!commentBody) throw new GuardError(400, 'MISSING_BODY', 'Response body is required.');
      const isInternal = body.is_internal === true || body.is_internal === 1;
      const nowIso = cleanText(body.responded_at, 40) || new Date().toISOString();

      const firstRespondedAt =
        !isInternal && !ticket.first_responded_at ? nowIso : ticket.first_responded_at;
      const respBreached =
        Boolean(Number(ticket.sla_response_breached || 0)) ||
        (firstRespondedAt ? firstRespondedAt > ticket.first_response_due_at : false);
      const reqStatus = cleanText(body.status, 24)?.toUpperCase() as SupportTicketStatus | null;
      const nextStatus: SupportTicketStatus =
        reqStatus && ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'].includes(reqStatus)
          ? reqStatus
          : ticket.status === 'OPEN'
            ? 'IN_PROGRESS'
            : ticket.status;

      const comment: SupportTicketCommentRecord = {
        id: nextId('tktc'),
        business_id: businessId,
        ticket_id: ticket.id,
        author_uid: ctx.staff_id || ctx.uid,
        author_name: ctx.username,
        is_internal: isInternal ? 1 : 0,
        body: commentBody,
        created_at: nowIso,
      };
      const updated: SupportTicketRecord = {
        ...ticket,
        status: nextStatus,
        first_responded_at: firstRespondedAt,
        sla_response_breached: respBreached ? 1 : 0,
        updated_at: nowIso,
      };

      const payload = { ok: true, business_id: businessId, ticket: updated, comment };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO support_ticket_comments (
            id, business_id, ticket_id, author_uid, author_name, is_internal, body, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          comment.id,
          businessId,
          ticket.id,
          comment.author_uid,
          comment.author_name,
          comment.is_internal ? 1 : 0,
          comment.body,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE support_tickets
           SET status = ?, first_responded_at = ?, sla_response_breached = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(nextStatus, firstRespondedAt, respBreached ? 1 : 0, nowIso, businessId, ticket.branch_id, ticket.id),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'support_ticket_comments', comment.id, payload, nowIso),
      ]);
      return jsonResponse(payload, 201);
    });

    router.post('/api/v2/crm/tickets/:id/resolve', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchScope === '__consolidated__' ? undefined : branchScope);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse({ ...replay, idempotent_replay: true });

      const ticket = await env.DB.prepare(
        'SELECT * FROM support_tickets WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, params.id)
        .first<SupportTicketRecord>();
      if (!ticket) throw new GuardError(404, 'TICKET_NOT_FOUND', `Ticket '${params.id}' not found.`);
      assertRecordBranchScope(branchScope, ticket.branch_id, 'Ticket');
      requirePermission(ctx, 'sales.create', ticket.branch_id);

      const nowIso = cleanText(body.resolved_at, 40) || new Date().toISOString();
      const targetStatus: SupportTicketStatus =
        String(body.status || 'RESOLVED').toUpperCase() === 'CLOSED' ? 'CLOSED' : 'RESOLVED';
      const firstRespondedAt = ticket.first_responded_at || nowIso;
      const breaches = evaluateTicketSlaBreaches(
        {
          ...ticket,
          status: targetStatus,
          first_responded_at: firstRespondedAt,
          resolved_at: nowIso,
        },
        nowIso
      );

      const updated: SupportTicketRecord = {
        ...ticket,
        status: targetStatus,
        first_responded_at: firstRespondedAt,
        resolved_at: nowIso,
        sla_response_breached: breaches.sla_response_breached ? 1 : 0,
        sla_resolution_breached: breaches.sla_resolution_breached ? 1 : 0,
        resolution_summary: cleanText(body.resolution_summary, 400) || ticket.resolution_summary,
        updated_at: nowIso,
      };
      const payload = { ok: true, business_id: businessId, ticket: updated };
      await runBatches(env.DB, [
        env.DB.prepare(
          `UPDATE support_tickets
           SET status = ?, first_responded_at = ?, resolved_at = ?,
               sla_response_breached = ?, sla_resolution_breached = ?,
               resolution_summary = ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          updated.status,
          updated.first_responded_at,
          updated.resolved_at,
          updated.sla_response_breached ? 1 : 0,
          updated.sla_resolution_breached ? 1 : 0,
          updated.resolution_summary,
          nowIso,
          businessId,
          ticket.branch_id,
          ticket.id
        ),
        buildIdempotencyStatement(env.DB, businessId, idempotencyKey, 'support_tickets', ticket.id, payload, nowIso),
      ]);
      return jsonResponse(payload);
    });

    // 9. Customer 360 Profile (Full History)
    router.get('/api/v2/crm/customers/:id/profile', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const isBranchScoped = branchScope !== '__consolidated__';
      requirePermission(ctx, 'sales.read', isBranchScoped ? branchScope : undefined);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const customer = await requireCustomer(env.DB, businessId, params.id);

      const scopedQuery = <T>(sqlAll: string, sqlBranch: string) =>
        isBranchScoped
          ? env.DB.prepare(sqlBranch).bind(businessId, branchScope, customer.id).all<T>()
          : env.DB.prepare(sqlAll).bind(businessId, customer.id).all<T>();

      const [
        loyaltyAccount,
        invoicesRes,
        receiptsRes,
        quotesRes,
        ordersRes,
        oppsRes,
        contractsRes,
        loyaltyTxnsRes,
        giftCardsRes,
        layawaysRes,
        depositsRes,
        ticketsRes,
      ] = await Promise.all([
        env.DB.prepare('SELECT * FROM loyalty_accounts WHERE business_id = ? AND customer_id = ? LIMIT 1')
          .bind(businessId, customer.id)
          .first<LoyaltyAccountRecord>()
          .catch(() => null),
        scopedQuery<ArInvoiceRecord>(
          'SELECT * FROM ar_invoices WHERE business_id = ? AND customer_id = ? ORDER BY invoice_date DESC LIMIT 50',
          'SELECT * FROM ar_invoices WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY invoice_date DESC LIMIT 50'
        ),
        scopedQuery<ArReceiptRecord>(
          'SELECT * FROM ar_receipts WHERE business_id = ? AND customer_id = ? ORDER BY receipt_date DESC LIMIT 50',
          'SELECT * FROM ar_receipts WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY receipt_date DESC LIMIT 50'
        ),
        scopedQuery<SalesQuotationRecord>(
          'SELECT * FROM sales_quotations WHERE business_id = ? AND customer_id = ? ORDER BY quote_date DESC LIMIT 50',
          'SELECT * FROM sales_quotations WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY quote_date DESC LIMIT 50'
        ),
        scopedQuery<SalesOrderRecord>(
          'SELECT * FROM sales_orders WHERE business_id = ? AND customer_id = ? ORDER BY order_date DESC LIMIT 50',
          'SELECT * FROM sales_orders WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY order_date DESC LIMIT 50'
        ),
        scopedQuery<CrmOpportunityRecord>(
          'SELECT * FROM crm_opportunities WHERE business_id = ? AND customer_id = ? ORDER BY updated_at DESC LIMIT 50',
          'SELECT * FROM crm_opportunities WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY updated_at DESC LIMIT 50'
        ),
        scopedQuery<CustomerContractRecord>(
          'SELECT * FROM customer_contracts WHERE business_id = ? AND customer_id = ? ORDER BY renewal_date ASC LIMIT 50',
          'SELECT * FROM customer_contracts WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY renewal_date ASC LIMIT 50'
        ),
        scopedQuery<LoyaltyTransactionRecord>(
          'SELECT * FROM loyalty_transactions WHERE business_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 50',
          'SELECT * FROM loyalty_transactions WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 50'
        ),
        scopedQuery<GiftCardRecord>(
          'SELECT * FROM gift_cards WHERE business_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 50',
          'SELECT * FROM gift_cards WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY created_at DESC LIMIT 50'
        ),
        scopedQuery<LayawayPlanRecord>(
          'SELECT * FROM layaway_plans WHERE business_id = ? AND customer_id = ? ORDER BY due_date ASC LIMIT 50',
          'SELECT * FROM layaway_plans WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY due_date ASC LIMIT 50'
        ),
        scopedQuery<CustomerDepositRecord>(
          'SELECT * FROM customer_deposits WHERE business_id = ? AND customer_id = ? ORDER BY deposit_date DESC LIMIT 50',
          'SELECT * FROM customer_deposits WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY deposit_date DESC LIMIT 50'
        ),
        scopedQuery<SupportTicketRecord>(
          'SELECT * FROM support_tickets WHERE business_id = ? AND customer_id = ? ORDER BY updated_at DESC LIMIT 50',
          'SELECT * FROM support_tickets WHERE business_id = ? AND branch_id = ? AND customer_id = ? ORDER BY updated_at DESC LIMIT 50'
        ),
      ]);

      const profile = buildCustomerFullProfileTimeline({
        customer,
        loyalty_account: loyaltyAccount,
        invoices: invoicesRes.results || [],
        receipts: receiptsRes.results || [],
        quotations: quotesRes.results || [],
        orders: ordersRes.results || [],
        opportunities: oppsRes.results || [],
        contracts: contractsRes.results || [],
        loyalty_transactions: loyaltyTxnsRes.results || [],
        gift_cards: giftCardsRes.results || [],
        layaways: layawaysRes.results || [],
        deposits: depositsRes.results || [],
        tickets: ticketsRes.results || [],
      });

      return jsonResponse({ ok: true, business_id: businessId, profile });
    });
  },
};

function dbSafe(db: Env['DB']): Env['DB'] {
  return db;
}

export async function awardLoyaltyPointsForSale(
  db: Env['DB'],
  opts: {
    businessId: string;
    legalEntityId?: string;
    branchId?: string;
    customerId: string;
    spendMinor: number;
    entryDate: string;
    referenceType: 'POS_SALE' | 'COMMERCE_ORDER';
    referenceId: string;
    referenceNo?: string;
    idempotencyKey: string;
    actorUid: string;
  }
): Promise<{
  earned_points: number;
  points_balance: number;
  account: LoyaltyAccountRecord;
  transaction: LoyaltyTransactionRecord | null;
  journal_id: string | null;
}> {
  const customer = await requireCustomer(db, opts.businessId, opts.customerId);
  const [existingTxn, existingAcct] = await Promise.all([
    db
      .prepare(
        `SELECT * FROM loyalty_transactions
         WHERE business_id = ? AND reference_type = ? AND reference_id = ? AND txn_type = 'EARN'
         LIMIT 1`
      )
      .bind(opts.businessId, opts.referenceType, opts.referenceId)
      .first<LoyaltyTransactionRecord>(),
    db
      .prepare('SELECT * FROM loyalty_accounts WHERE business_id = ? AND customer_id = ? LIMIT 1')
      .bind(opts.businessId, customer.id)
      .first<LoyaltyAccountRecord>(),
  ]);

  const nowIso = new Date().toISOString();
  if (existingTxn) {
    const account: LoyaltyAccountRecord = existingAcct
      ? { ...existingAcct, customer_name: customer.name }
      : {
          business_id: opts.businessId,
          customer_id: customer.id,
          customer_name: customer.name,
          points_balance: existingTxn.points_delta,
          lifetime_earned: existingTxn.points_delta,
          lifetime_redeemed: 0,
          tier_code: 'STANDARD',
          updated_at: existingTxn.created_at || nowIso,
        };
    return {
      earned_points: asIntMinor(existingTxn.points_delta),
      points_balance: asIntMinor(account.points_balance),
      account,
      transaction: existingTxn,
      journal_id: existingTxn.journal_id ?? null,
    };
  }

  const [rules, coa] = await Promise.all([
    ensureLoyaltyRulesSeeded(db, opts.businessId),
    ensureCrmCoaAccounts(db, opts.businessId),
  ]);

  const entryDate = (opts.entryDate || nowIso).slice(0, 10);
  const rule = resolveEffectiveLoyaltyRule(rules, entryDate);
  const computed = rule
    ? computeLoyaltyEarnPoints({
        spendMinor: Math.max(0, cleanIntMinor(opts.spendMinor)),
        rule,
      })
    : { points: 0, monetary_value_minor: 0 };

  if (computed.points <= 0) {
    const account: LoyaltyAccountRecord = existingAcct
      ? { ...existingAcct, customer_name: customer.name }
      : {
          business_id: opts.businessId,
          customer_id: customer.id,
          customer_name: customer.name,
          points_balance: 0,
          lifetime_earned: 0,
          lifetime_redeemed: 0,
          tier_code: 'STANDARD',
          updated_at: nowIso,
        };
    if (!existingAcct) {
      await runBatches(db, [
        db
          .prepare(
            `INSERT INTO loyalty_accounts (
              business_id, customer_id, points_balance, lifetime_earned, lifetime_redeemed, tier_code, updated_at
            ) VALUES (?, ?, 0, 0, 0, 'STANDARD', ?)
            ON CONFLICT(business_id, customer_id) DO NOTHING`
          )
          .bind(opts.businessId, customer.id, nowIso),
      ]);
    }
    return {
      earned_points: 0,
      points_balance: asIntMinor(account.points_balance),
      account,
      transaction: null,
      journal_id: null,
    };
  }

  const branchId = opts.branchId || 'main';
  const legalEntityId = opts.legalEntityId || opts.businessId;
  const txnId = nextId('loytxn');
  const expiresAt =
    rule && rule.points_expiry_days > 0 ? addIsoDays(entryDate, rule.points_expiry_days) : null;

  let journalId: string | null = null;
  let journalInput = null;
  if (computed.monetary_value_minor > 0) {
    journalInput = buildLoyaltyAccrualJournalInput({
      business_id: opts.businessId,
      legal_entity_id: legalEntityId,
      branch_id: branchId,
      txn_id: txnId,
      entry_date: entryDate,
      customer_id: customer.id,
      customer_name: customer.name,
      points: computed.points,
      monetary_value_minor: computed.monetary_value_minor,
      created_by: opts.actorUid,
      created_at: nowIso,
    });
    journalId = journalInput.id!;
  }

  const prevBalance = existingAcct ? asIntMinor(existingAcct.points_balance) : 0;
  const prevEarned = existingAcct ? asIntMinor(existingAcct.lifetime_earned) : 0;
  const nextBalance = prevBalance + computed.points;
  const nextEarned = prevEarned + computed.points;

  const txn: LoyaltyTransactionRecord = {
    id: txnId,
    business_id: opts.businessId,
    branch_id: branchId,
    customer_id: customer.id,
    customer_name: customer.name,
    txn_type: 'EARN',
    points_delta: computed.points,
    monetary_value_minor: computed.monetary_value_minor,
    reference_type: opts.referenceType,
    reference_id: opts.referenceId,
    journal_id: journalId,
    expires_at: expiresAt,
    note: opts.referenceNo
      ? `Earned on ${opts.referenceNo}`
      : `Earned from POS checkout (${opts.referenceId})`,
    idempotency_key: opts.idempotencyKey,
    created_by: opts.actorUid,
    created_at: nowIso,
  };

  const account: LoyaltyAccountRecord = {
    business_id: opts.businessId,
    customer_id: customer.id,
    customer_name: customer.name,
    points_balance: nextBalance,
    lifetime_earned: nextEarned,
    lifetime_redeemed: existingAcct ? asIntMinor(existingAcct.lifetime_redeemed) : 0,
    tier_code: existingAcct?.tier_code || 'STANDARD',
    updated_at: nowIso,
  };

  const extraStatements: D1Statement[] = [
    db
      .prepare(
        `INSERT INTO loyalty_accounts (
          business_id, customer_id, points_balance, lifetime_earned, lifetime_redeemed, tier_code, updated_at
        ) VALUES (?, ?, ?, ?, 0, 'STANDARD', ?)
        ON CONFLICT(business_id, customer_id) DO UPDATE SET
          points_balance = loyalty_accounts.points_balance + ?,
          lifetime_earned = loyalty_accounts.lifetime_earned + ?,
          updated_at = excluded.updated_at`
      )
      .bind(
        opts.businessId,
        customer.id,
        computed.points,
        computed.points,
        nowIso,
        computed.points,
        computed.points
      ),
    db
      .prepare(
        `INSERT INTO loyalty_transactions (
          id, business_id, branch_id, customer_id, txn_type, points_delta, monetary_value_minor,
          reference_type, reference_id, journal_id, expires_at, note, idempotency_key, created_by, created_at
        ) VALUES (?, ?, ?, ?, 'EARN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        txn.id,
        opts.businessId,
        branchId,
        customer.id,
        txn.points_delta,
        txn.monetary_value_minor,
        txn.reference_type,
        txn.reference_id,
        journalId,
        expiresAt,
        txn.note,
        opts.idempotencyKey,
        opts.actorUid,
        nowIso
      ),
  ];

  if (journalInput) {
    await postJournal(dbSafe(db), journalInput, `${opts.idempotencyKey}:j_loyearn`.slice(0, 128), {
      coa,
      extraStatements,
    });
  } else {
    await runBatches(db, extraStatements);
  }

  return {
    earned_points: computed.points,
    points_balance: nextBalance,
    account,
    transaction: txn,
    journal_id: journalId,
  };
}
