import {
  makeJournalId,
  RETAINED_EARNINGS_CODE,
  type AccountingPeriodRecord,
  type AccountingPeriodStatus,
} from '../../../src/shared/accounting/posting.ts';
import {
  buildAnnualCloseJournalInput,
  buildEquityTransactionJournalInput,
  buildPriorPeriodAdjustmentJournalInput,
  buildProvisionMovementJournalInput,
  buildScheduleOriginJournalInput,
  buildScheduleReleaseJournalInput,
  computeScheduleTaxSplitMinor,
  defaultScheduleAccounts,
  evaluateClosingChecklist,
  generateScheduleLines,
  listFiscalYearPeriods,
  resolveEffectiveCloseRule,
  shouldRecognizeProvisionOnBalanceSheet,
  validatePeriodTransition,
  type AccountingCloseRuleRow,
  type EquityTxType,
  type PeriodChecklistCounts,
  type PeriodChecklistResult,
  type PriorPeriodAdjustmentType,
  type ProvisionKind,
  type ProvisionMovementType,
  type ScheduleCadence,
  type ScheduleType,
  type YearEndAccountBalanceRow,
} from '../../../src/shared/accountingClose/closeEngine.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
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
import type { WorkerModule } from '../registry.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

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

function assertBranchBelongsToBusiness(
  ctx: BusinessContext,
  branchId: string | undefined
): string {
  return resolveTenantBranchId(ctx, branchId);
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

function rethrowCloseError(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err && typeof err === 'object' && 'status' in err && 'code' in err && 'message' in err) {
    const e = err as { status: number; code: string; message: string };
    throw new GuardError(e.status || 400, e.code || 'CLOSE_ERROR', e.message);
  }
  throw err;
}

async function execBatches(db: Env['DB'], stmts: D1Statement[]): Promise<void> {
  if (stmts.length === 0) return;
  for (let i = 0; i < stmts.length; i += 100) {
    const chunk = stmts.slice(i, i + 100);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

async function fetchCloseRules(
  db: Env['DB'],
  businessId: string
): Promise<AccountingCloseRuleRow[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, rule_code, rule_name, numeric_value, text_value,
              effective_from, effective_to, verification_status, active, note
       FROM accounting_close_rules
       WHERE business_id = ? AND active = 1
       ORDER BY effective_from DESC
       LIMIT 50`
    )
    .bind(businessId)
    .all<AccountingCloseRuleRow>()
    .catch(() => ({ results: [] as AccountingCloseRuleRow[] }));
  return res.results || [];
}

async function computeChecklistForPrefix(
  db: Env['DB'],
  businessId: string,
  periodYm: string,
  dateOrPrefix: string,
  rules: readonly AccountingCloseRuleRow[]
): Promise<PeriodChecklistResult> {
  const likePattern = `${dateOrPrefix}%`;
  const [
    bankRow,
    c2bRow,
    unpostedInvRow,
    unpostedExpRow,
    unpostedSaleRow,
    pendingAppRow,
    pendingInvRow,
    pendingExpRow,
    suspenseRow,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM vendor_sales
         WHERE business_id = ? AND sale_date LIKE ? AND deleted_at IS NULL
           AND settlement_status = 'pending_clearance'`
      )
      .bind(businessId, likePattern)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM mpesa_c2b_pool
         WHERE uid = ? AND received_at LIKE ? AND status = 'UNCLAIMED'`
      )
      .bind(businessId, likePattern)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM supplier_invoices
         WHERE business_id = ? AND invoice_date LIKE ?
           AND approval_status = 'APPROVED' AND journal_id IS NULL`
      )
      .bind(businessId, likePattern)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM business_expenses
         WHERE business_id = ? AND expense_date LIKE ?
           AND approval_status = 'APPROVED' AND journal_id IS NULL`
      )
      .bind(businessId, likePattern)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM vendor_sales s
         WHERE s.business_id = ? AND s.sale_date LIKE ? AND s.deleted_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM journal_entries je
             WHERE je.business_id = s.business_id
               AND je.source_type IN ('POS_SALE', 'CREDIT_NOTE')
               AND je.source_id = s.id
           )`
      )
      .bind(businessId, likePattern)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM approvals
         WHERE business_id = ? AND status = 'PENDING'`
      )
      .bind(businessId)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM supplier_invoices
         WHERE business_id = ? AND invoice_date LIKE ?
           AND approval_status IN ('DRAFT', 'PENDING_APPROVAL')`
      )
      .bind(businessId, likePattern)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM business_expenses
         WHERE business_id = ? AND expense_date LIKE ?
           AND approval_status = 'PENDING_APPROVAL'`
      )
      .bind(businessId, likePattern)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM journal_entries
         WHERE business_id = ? AND period_ym = ? AND is_suspense = 1
           AND suspense_cleared_by_journal_id IS NULL
           AND reversed_by_journal_id IS NULL`
      )
      .bind(businessId, periodYm)
      .first<{ cnt: number }>()
      .catch(() => ({ cnt: 0 })),
  ]);

  const counts: PeriodChecklistCounts = {
    unreconciled_bank_count: Number(bankRow?.cnt || 0),
    unreconciled_c2b_count: Number(c2bRow?.cnt || 0),
    unposted_invoices_count: Number(unpostedInvRow?.cnt || 0),
    unposted_expenses_count: Number(unpostedExpRow?.cnt || 0),
    unposted_sales_count: Number(unpostedSaleRow?.cnt || 0),
    unapproved_approvals_count: Number(pendingAppRow?.cnt || 0),
    unapproved_invoices_count: Number(pendingInvRow?.cnt || 0),
    unapproved_expenses_count: Number(pendingExpRow?.cnt || 0),
    open_suspense_count: Number(suspenseRow?.cnt || 0),
  };

  return evaluateClosingChecklist({
    periodYm,
    counts,
    rules,
    asOfDate: dateOrPrefix.length === 10 ? dateOrPrefix : `${periodYm}-28`,
  });
}

export interface DueScheduleLineRow {
  line_id: string;
  schedule_id: string;
  business_id: string;
  legal_entity_id: string | null;
  branch_id: string;
  schedule_type: ScheduleType;
  title: string;
  source_account_code: string;
  recognition_account_code: string;
  total_minor: number;
  recognized_minor: number;
  periods_total: number;
  periods_recognized: number;
  seq: number;
  period_ym: string;
  release_date: string;
  amount_minor: number;
}

export async function releaseDueAccountingSchedules(
  db: Env['DB'],
  opts: {
    businessId: string;
    asOfDate: string;
    scheduleId?: string;
    scheduleIds?: string[];
    lineId?: string;
    actorUid?: string;
    allowAdjustingInSoftLock?: boolean;
    limit?: number;
    nowIso?: string;
  }
): Promise<{
  released_count: number;
  skipped_locked_count: number;
  results: Array<{
    schedule_id: string;
    line_id: string;
    period_ym: string;
    amount_minor: number;
    journal_id?: string;
    status: 'POSTED' | 'SKIPPED_LOCKED';
    error?: string;
  }>;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const limit = Math.max(1, Math.min(20, Math.trunc(opts.limit || 10)));

  let rows: DueScheduleLineRow[] = [];
  if (Array.isArray(opts.scheduleIds)) {
    const scheduleIds = [...new Set(opts.scheduleIds.map((id) => String(id || '').trim()).filter(Boolean))];
    const chunks: string[][] = [];
    for (let offset = 0; offset < scheduleIds.length; offset += 80) {
      chunks.push(scheduleIds.slice(offset, offset + 80));
    }
    const chunkResults = await Promise.all(chunks.map((chunk) =>
      db.prepare(
        `SELECT * FROM (
           SELECT l.id AS line_id, l.schedule_id, l.business_id, s.legal_entity_id, s.branch_id,
                  s.schedule_type, s.title, s.source_account_code, s.recognition_account_code,
                  s.total_minor, s.recognized_minor, s.periods_total, s.periods_recognized,
                  l.seq, l.period_ym, l.release_date, l.amount_minor,
                  ROW_NUMBER() OVER (PARTITION BY l.schedule_id ORDER BY l.release_date ASC, l.seq ASC) AS schedule_row_no
           FROM accounting_schedule_lines l
           JOIN accounting_schedules s
             ON s.id = l.schedule_id AND s.business_id = l.business_id
           WHERE l.business_id = ?
             AND l.status = 'PENDING'
             AND s.status = 'ACTIVE'
             AND l.release_date <= ?
             AND l.schedule_id IN (${chunk.map(() => '?').join(', ')})
         )
         WHERE schedule_row_no <= ?
         ORDER BY release_date ASC, seq ASC`
      ).bind(opts.businessId, opts.asOfDate, ...chunk, limit).all<DueScheduleLineRow>()
    ));
    rows = chunkResults.flatMap((result) => result.results || []);
    const scheduleOrder = new Map(scheduleIds.map((id, index) => [id, index]));
    rows.sort((left, right) =>
      (scheduleOrder.get(left.schedule_id) ?? Number.MAX_SAFE_INTEGER) -
        (scheduleOrder.get(right.schedule_id) ?? Number.MAX_SAFE_INTEGER) ||
      left.release_date.localeCompare(right.release_date) ||
      left.seq - right.seq
    );
  } else {
    let sql = `
      SELECT l.id AS line_id, l.schedule_id, l.business_id, s.legal_entity_id, s.branch_id,
             s.schedule_type, s.title, s.source_account_code, s.recognition_account_code,
             s.total_minor, s.recognized_minor, s.periods_total, s.periods_recognized,
             l.seq, l.period_ym, l.release_date, l.amount_minor
      FROM accounting_schedule_lines l
      JOIN accounting_schedules s
        ON s.id = l.schedule_id AND s.business_id = l.business_id
      WHERE l.business_id = ?
        AND l.status = 'PENDING'
        AND s.status = 'ACTIVE'
        AND l.release_date <= ?
    `;
    const binds: unknown[] = [opts.businessId, opts.asOfDate];
    if (opts.scheduleId) {
      sql += ' AND l.schedule_id = ?';
      binds.push(opts.scheduleId);
    }
    if (opts.lineId) {
      sql += ' AND l.id = ?';
      binds.push(opts.lineId);
    }
    sql += ' ORDER BY l.release_date ASC, l.seq ASC LIMIT ?';
    binds.push(limit);
    const dueRes = await db.prepare(sql).bind(...binds).all<DueScheduleLineRow>();
    rows = dueRes.results || [];
  }
  const coa = rows.length > 0 ? await ensureBusinessCoa(db, opts.businessId) : [];
  const results: Array<{
    schedule_id: string;
    line_id: string;
    period_ym: string;
    amount_minor: number;
    journal_id?: string;
    status: 'POSTED' | 'SKIPPED_LOCKED';
    error?: string;
  }> = [];

  let releasedCount = 0;
  let skippedLockedCount = 0;

  for (const row of rows) {
    const idemKey = `sched_rel:${row.schedule_id}:${row.line_id}`;
    const journalInput = buildScheduleReleaseJournalInput({
      scheduleId: row.schedule_id,
      lineId: row.line_id,
      seq: row.seq,
      business_id: row.business_id,
      legal_entity_id: row.legal_entity_id || undefined,
      branch_id: row.branch_id || 'main',
      schedule_type: row.schedule_type,
      title: row.title,
      source_account_code: row.source_account_code,
      recognition_account_code: row.recognition_account_code,
      release_date: row.release_date,
      amount_minor: row.amount_minor,
      created_by: opts.actorUid || 'job:schedule_release',
      created_at: nowIso,
    });

    const markLineStmt = db
      .prepare(
        `UPDATE accounting_schedule_lines
         SET status = 'POSTED', journal_id = ?, posted_at = ?, idempotency_key = ?
         WHERE business_id = ? AND id = ? AND status = 'PENDING'`
      )
      .bind(journalInput.id!, nowIso, idemKey, opts.businessId, row.line_id);

    const updateSchedStmt = db
      .prepare(
        `UPDATE accounting_schedules
         SET recognized_minor = recognized_minor + ?,
             periods_recognized = periods_recognized + 1,
             next_release_date = COALESCE(
               (SELECT l.release_date
                FROM accounting_schedule_lines l
                WHERE l.business_id = accounting_schedules.business_id
                  AND l.schedule_id = accounting_schedules.id
                  AND l.status = 'PENDING'
                ORDER BY l.seq ASC
                LIMIT 1),
               next_release_date
             ),
             status = CASE
               WHEN EXISTS (
                 SELECT 1 FROM accounting_schedule_lines l
                 WHERE l.business_id = accounting_schedules.business_id
                   AND l.schedule_id = accounting_schedules.id
                   AND l.status = 'PENDING'
               ) THEN status
               ELSE 'COMPLETED'
             END,
             updated_at = ?
         WHERE business_id = ? AND id = ?`
      )
      .bind(
        row.amount_minor,
        nowIso,
        opts.businessId,
        row.schedule_id
      );

    try {
      const posted = await postJournal(db, journalInput, idemKey, {
        coa,
        allowAdjustingInSoftLock: opts.allowAdjustingInSoftLock ?? true,
        extraStatements: [markLineStmt, updateSchedStmt],
      });
      releasedCount += 1;
      results.push({
        schedule_id: row.schedule_id,
        line_id: row.line_id,
        period_ym: row.period_ym,
        amount_minor: row.amount_minor,
        journal_id: posted.entry.id,
        status: 'POSTED',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        err &&
        typeof err === 'object' &&
        'code' in err &&
        (err as { code?: string }).code === 'PERIOD_LOCKED'
      ) {
        skippedLockedCount += 1;
        results.push({
          schedule_id: row.schedule_id,
          line_id: row.line_id,
          period_ym: row.period_ym,
          amount_minor: row.amount_minor,
          status: 'SKIPPED_LOCKED',
          error: msg,
        });
        continue;
      }
      throw err;
    }
  }

  return {
    released_count: releasedCount,
    skipped_locked_count: skippedLockedCount,
    results,
  };
}

export const accountingCloseModule: WorkerModule = {
  name: 'accounting_close',
  register(router) {
    // 1. Overview & Checklist
    router.get('/api/v2/accounting/close/overview', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const todayDate = new Date().toISOString().slice(0, 10);
      const periodYm =
        (url.searchParams.get('period_ym') || '').trim() || periodYmFromDate(todayDate);
      if (!/^\d{4}-\d{2}$/.test(periodYm)) {
        throw new GuardError(400, 'INVALID_PERIOD', 'period_ym must be YYYY-MM.');
      }

      const rules = await fetchCloseRules(env.DB, businessId);
      const [
        checklist,
        periodsRes,
        dailyRes,
        annualRes,
        ppaRes,
        schedRes,
        schedLinesRes,
        provRes,
        eqRes,
      ] = await Promise.all([
        computeChecklistForPrefix(env.DB, businessId, periodYm, periodYm, rules),
        env.DB.prepare(
          `SELECT business_id, period_ym, status, fiscal_year, soft_closed_by, soft_closed_at,
                  closed_by, closed_at, closing_journal_id, locked_by, locked_at, lock_reason,
                  opened_next_period_ym, updated_at
           FROM accounting_periods
           WHERE business_id = ?
           ORDER BY period_ym DESC
           LIMIT 36`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM daily_closes
           WHERE business_id = ?
           ORDER BY close_date DESC
           LIMIT 30`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM annual_closes
           WHERE business_id = ?
           ORDER BY fiscal_year DESC
           LIMIT 10`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM prior_period_adjustments
           WHERE business_id = ?
           ORDER BY created_at DESC
           LIMIT 30`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM accounting_schedules
           WHERE business_id = ?
           ORDER BY status ASC, next_release_date ASC
           LIMIT 50`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM accounting_schedule_lines
           WHERE business_id = ? AND status = 'PENDING'
           ORDER BY release_date ASC, seq ASC
           LIMIT 50`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM provisions
           WHERE business_id = ?
           ORDER BY updated_at DESC
           LIMIT 50`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
        env.DB.prepare(
          `SELECT * FROM equity_transactions
           WHERE business_id = ?
           ORDER BY tx_date DESC, created_at DESC
           LIMIT 50`
        )
          .bind(businessId)
          .all<Record<string, unknown>>()
          .catch(() => ({ results: [] as Record<string, unknown>[] })),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        checklist,
        periods: periodsRes.results || [],
        daily_closes: dailyRes.results || [],
        annual_closes: annualRes.results || [],
        prior_period_adjustments: ppaRes.results || [],
        schedules: schedRes.results || [],
        due_schedule_lines: schedLinesRes.results || [],
        provisions: provRes.results || [],
        equity_transactions: eqRes.results || [],
        close_rules: rules,
      });
    });

    router.get('/api/v2/accounting/close/checklist', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const dateParam = (url.searchParams.get('date') || '').trim();
      const periodYm =
        (url.searchParams.get('period_ym') || '').trim() ||
        periodYmFromDate(dateParam || new Date().toISOString().slice(0, 10));
      const prefix = /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : periodYm;
      const rules = await fetchCloseRules(env.DB, businessId);
      const checklist = await computeChecklistForPrefix(env.DB, businessId, periodYm, prefix, rules);
      return jsonResponse({ ok: true, business_id: businessId, checklist });
    });

    // 2. Daily Close
    router.post('/api/v2/accounting/close/daily', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.branch_id === 'string' ? body.branch_id : undefined
      );
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const closeDate =
        typeof body.close_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.close_date.trim())
          ? body.close_date.trim()
          : new Date().toISOString().slice(0, 10);
      const periodYm = periodYmFromDate(closeDate);
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();

      const periodRow = await env.DB.prepare(
        `SELECT status FROM accounting_periods WHERE business_id = ? AND period_ym = ? LIMIT 1`
      )
        .bind(businessId, periodYm)
        .first<{ status: AccountingPeriodStatus }>()
        .catch(() => null);

      if (periodRow?.status === 'LOCKED') {
        throw new GuardError(
          423,
          'PERIOD_LOCKED',
          `Accounting period ${periodYm} is LOCKED; daily close cannot be modified.`
        );
      }

      const [existingByIdem, rules, salesAgg] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM daily_closes WHERE business_id = ? AND idempotency_key = ? LIMIT 1`
        )
          .bind(businessId, idempotencyKey)
          .first<Record<string, unknown>>()
          .catch(() => null),
        fetchCloseRules(env.DB, businessId),
        env.DB.prepare(
          `SELECT COUNT(*) AS sales_count,
                  COALESCE(SUM(total_minor), 0) AS gross_sales_minor,
                  COALESCE(SUM(tax_amount_minor), 0) AS tax_minor,
                  COALESCE(SUM(cash_amount_minor), 0) AS cash_minor,
                  COALESCE(SUM(mpesa_amount_minor), 0) AS mpesa_minor,
                  COALESCE(SUM(card_amount_minor + bank_amount_minor), 0) AS card_bank_minor
           FROM vendor_sales
           WHERE business_id = ? AND branch_id = ? AND sale_date LIKE ? AND deleted_at IS NULL AND rcpt_ty_cd != 'R'`
        )
          .bind(businessId, branchId, `${closeDate}%`)
          .first<{
            sales_count: number;
            gross_sales_minor: number;
            tax_minor: number;
            cash_minor: number;
            mpesa_minor: number;
            card_bank_minor: number;
          }>()
          .catch(() => null),
      ]);

      if (existingByIdem) {
        return jsonResponse({
          ok: true,
          deduplicated: true,
          business_id: businessId,
          daily_close: existingByIdem,
        });
      }

      const checklist = await computeChecklistForPrefix(env.DB, businessId, periodYm, closeDate, rules);
      const forceOverride =
        Boolean(body.force_override) && ['admin', 'owner'].includes(ctx.role);
      if (!checklist.ready_to_close && !forceOverride) {
        throw new GuardError(
          409,
          'CHECKLIST_BLOCKED',
          `Daily close blocked for ${closeDate}: ${checklist.blocker_count} unresolved checklist item(s).`
        );
      }

      const closeId = makeJournalId('dclose');
      const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 240) : null;

      await env.DB.prepare(
        `INSERT INTO daily_closes (
          id, business_id, branch_id, close_date, period_ym, status,
          sales_count, gross_sales_minor, tax_minor, cash_minor, mpesa_minor, card_bank_minor,
          unreconciled_count, unapproved_count, unposted_count, checklist_json,
          idempotency_key, closed_by, closed_at, notes
        ) VALUES (?, ?, ?, ?, ?, 'CLOSED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(business_id, branch_id, close_date) DO UPDATE SET
          status = 'CLOSED',
          sales_count = excluded.sales_count,
          gross_sales_minor = excluded.gross_sales_minor,
          tax_minor = excluded.tax_minor,
          cash_minor = excluded.cash_minor,
          mpesa_minor = excluded.mpesa_minor,
          card_bank_minor = excluded.card_bank_minor,
          unreconciled_count = excluded.unreconciled_count,
          unapproved_count = excluded.unapproved_count,
          unposted_count = excluded.unposted_count,
          checklist_json = excluded.checklist_json,
          idempotency_key = excluded.idempotency_key,
          closed_by = excluded.closed_by,
          closed_at = excluded.closed_at,
          notes = excluded.notes`
      )
        .bind(
          closeId,
          businessId,
          branchId,
          closeDate,
          periodYm,
          Number(salesAgg?.sales_count || 0),
          Number(salesAgg?.gross_sales_minor || 0),
          Number(salesAgg?.tax_minor || 0),
          Number(salesAgg?.cash_minor || 0),
          Number(salesAgg?.mpesa_minor || 0),
          Number(salesAgg?.card_bank_minor || 0),
          checklist.unreconciled_bank_count,
          checklist.unapproved_items_count,
          checklist.unposted_docs_count,
          JSON.stringify(checklist),
          idempotencyKey,
          actorUid,
          nowIso,
          notes
        )
        .run();

      const saved = await env.DB.prepare(
        `SELECT * FROM daily_closes WHERE business_id = ? AND branch_id = ? AND close_date = ? LIMIT 1`
      )
        .bind(businessId, branchId, closeDate)
        .first<Record<string, unknown>>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        daily_close: saved,
        checklist,
      }, 201);
    });

    // 3. Monthly Close (Checklist + optional schedule release + OPEN / SOFT_LOCKED / LOCKED)
    router.post('/api/v2/accounting/close/monthly', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'ledger.post');
      requireIdempotencyKey(request, body);

      const periodYm = String(body.period_ym || '').trim();
      if (!/^\d{4}-\d{2}$/.test(periodYm)) {
        throw new GuardError(400, 'INVALID_PERIOD', 'period_ym must be YYYY-MM.');
      }

      const targetStatus = String(body.target_status || 'SOFT_LOCKED')
        .trim()
        .toUpperCase() as AccountingPeriodStatus;
      if (!['OPEN', 'SOFT_LOCKED', 'LOCKED'].includes(targetStatus)) {
        throw new GuardError(
          400,
          'INVALID_PERIOD_STATUS',
          'target_status must be OPEN, SOFT_LOCKED, or LOCKED.'
        );
      }

      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();
      const forceOverride =
        Boolean(body.force_override) && ['admin', 'owner'].includes(ctx.role);

      // Optional: release due accrual/prepayment/deferred-revenue schedules through period end first
      let scheduleReleaseSummary = null;
      if (body.release_due_schedules === true && targetStatus !== 'OPEN') {
        const [y, m] = periodYm.split('-').map((n) => Number.parseInt(n, 10));
        const endDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const periodEndDate = `${periodYm}-${String(endDay).padStart(2, '0')}`;
        scheduleReleaseSummary = await releaseDueAccountingSchedules(env.DB, {
          businessId,
          asOfDate: periodEndDate,
          actorUid,
          allowAdjustingInSoftLock: ['admin', 'owner', 'accountant'].includes(ctx.role),
          nowIso,
        });
      }

      const [existingPeriod, rules] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM accounting_periods WHERE business_id = ? AND period_ym = ? LIMIT 1`
        )
          .bind(businessId, periodYm)
          .first<AccountingPeriodRecord>()
          .catch(() => null),
        fetchCloseRules(env.DB, businessId),
      ]);

      const checklist = await computeChecklistForPrefix(env.DB, businessId, periodYm, periodYm, rules);
      try {
        validatePeriodTransition({
          currentStatus: existingPeriod?.status || 'OPEN',
          targetStatus,
          checklist,
          forceOverride,
        });
      } catch (err) {
        rethrowCloseError(err);
      }

      const fiscalYear = Number.parseInt(periodYm.slice(0, 4), 10);
      const lockReason =
        typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim().slice(0, 200)
          : `Monthly close -> ${targetStatus}`;
      const checklistId = makeJournalId('chk');
      const lockedBy = targetStatus === 'OPEN' ? null : actorUid;
      const lockedAt = targetStatus === 'OPEN' ? null : nowIso;
      const softClosedBy = targetStatus === 'SOFT_LOCKED' ? actorUid : null;
      const softClosedAt = targetStatus === 'SOFT_LOCKED' ? nowIso : null;
      const closedBy = targetStatus === 'LOCKED' ? actorUid : null;
      const closedAt = targetStatus === 'LOCKED' ? nowIso : null;

      await execBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO period_close_checklists (
            id, business_id, period_ym, unreconciled_bank_count, unposted_docs_count,
            unapproved_items_count, open_suspense_count, ready_to_close, items_json,
            checked_by, checked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          checklistId,
          businessId,
          periodYm,
          checklist.unreconciled_bank_count,
          checklist.unposted_docs_count,
          checklist.unapproved_items_count,
          checklist.open_suspense_count,
          checklist.ready_to_close ? 1 : 0,
          JSON.stringify(checklist.items),
          actorUid,
          nowIso
        ),
        env.DB.prepare(
          `INSERT INTO accounting_periods (
            business_id, period_ym, status, fiscal_year, locked_by, locked_at, lock_reason,
            soft_closed_by, soft_closed_at, closed_by, closed_at, checklist_snapshot_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, period_ym) DO UPDATE SET
            status = excluded.status,
            fiscal_year = COALESCE(accounting_periods.fiscal_year, excluded.fiscal_year),
            locked_by = excluded.locked_by,
            locked_at = excluded.locked_at,
            lock_reason = excluded.lock_reason,
            soft_closed_by = COALESCE(excluded.soft_closed_by, accounting_periods.soft_closed_by),
            soft_closed_at = COALESCE(excluded.soft_closed_at, accounting_periods.soft_closed_at),
            closed_by = excluded.closed_by,
            closed_at = excluded.closed_at,
            checklist_snapshot_json = excluded.checklist_snapshot_json,
            updated_at = excluded.updated_at`
        ).bind(
          businessId,
          periodYm,
          targetStatus,
          fiscalYear,
          lockedBy,
          lockedAt,
          targetStatus === 'OPEN' ? null : lockReason,
          softClosedBy,
          softClosedAt,
          closedBy,
          closedAt,
          JSON.stringify(checklist),
          nowIso
        ),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        period_ym: periodYm,
        status: targetStatus,
        checklist,
        schedule_release: scheduleReleaseSummary,
      });
    });

    // 4. Annual Close (Roll net profit into Retained Earnings 3020 & open next fiscal year)
    router.post('/api/v2/accounting/close/annual', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const fiscalYear = Math.trunc(Number(body.fiscal_year || 0));
      if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100) {
        throw new GuardError(400, 'INVALID_FISCAL_YEAR', 'fiscal_year must be a valid 4-digit year.');
      }

      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();
      const forceOverride =
        Boolean(body.force_override) && ['admin', 'owner'].includes(ctx.role);

      const [existingAnnual, rules, coa] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM annual_closes WHERE business_id = ? AND fiscal_year = ? LIMIT 1`
        )
          .bind(businessId, fiscalYear)
          .first<Record<string, unknown>>()
          .catch(() => null),
        fetchCloseRules(env.DB, businessId),
        ensureBusinessCoa(env.DB, businessId),
      ]);

      if (existingAnnual) {
        if (existingAnnual.idempotency_key === idempotencyKey) {
          return jsonResponse({ ok: true, deduplicated: true, business_id: businessId, annual_close: existingAnnual });
        }
        throw new GuardError(409, 'ALREADY_CLOSED', `Fiscal year ${fiscalYear} is already closed.`);
      }

      const fyEndRule = resolveEffectiveCloseRule(rules, 'FISCAL_YEAR_END_MONTH', `${fiscalYear}-12-31`);
      const fyEndMonth = fyEndRule ? Math.max(1, Math.min(12, Math.trunc(Number(fyEndRule.numeric_value)))) : 12;
      const fyPeriods = listFiscalYearPeriods(fiscalYear, fyEndMonth);
      const startPeriodYm = fyPeriods[0];
      const endPeriodYm = fyPeriods[fyPeriods.length - 1];
      const [endY, endM] = endPeriodYm.split('-').map((n) => Number.parseInt(n, 10));
      const endLastDay = new Date(Date.UTC(endY, endM, 0)).getUTCDate();
      const closeDate =
        typeof body.close_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.close_date.trim())
          ? body.close_date.trim()
          : `${endPeriodYm}-${String(endLastDay).padStart(2, '0')}`;

      const endChecklist = await computeChecklistForPrefix(env.DB, businessId, endPeriodYm, endPeriodYm, rules);
      if (!endChecklist.ready_to_close && !forceOverride) {
        throw new GuardError(
          409,
          'CHECKLIST_BLOCKED',
          `Annual close blocked on ${endPeriodYm}: ${endChecklist.blocker_count} unresolved checklist item(s).`
        );
      }

      const placeholders = fyPeriods.map(() => '?').join(', ');
      const balRes = await env.DB.prepare(
        `SELECT account_code,
                COALESCE(SUM(CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(debit_total_minor, 0) ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER) END), 0) AS debit_total_minor,
                COALESCE(SUM(CASE WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0 THEN COALESCE(credit_total_minor, 0) ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER) END), 0) AS credit_total_minor
         FROM account_balances
         WHERE business_id = ? AND period_ym IN (${placeholders})
         GROUP BY account_code
         LIMIT 250`
      )
        .bind(businessId, ...fyPeriods)
        .all<YearEndAccountBalanceRow>();

      const annualPlan = buildAnnualCloseJournalInput({
        business_id: businessId,
        legal_entity_id: ctx.legal_entity_id,
        branch_id: ctx.branch_ids[0] || 'main',
        fiscal_year: fiscalYear,
        close_date: closeDate,
        retained_earnings_account: RETAINED_EARNINGS_CODE,
        coa,
        balances: balRes.results || [],
        created_by: actorUid,
        created_at: nowIso,
      });

      const nextFiscalYear = fiscalYear + 1;
      const nextPeriods = listFiscalYearPeriods(nextFiscalYear, fyEndMonth);
      const openedNextPeriodYm = nextPeriods[0];
      const annualId = makeJournalId('ann');
      const closingJournalId = annualPlan.journalInput?.id || `none_${annualId}`;

      const postStatements: D1Statement[] = [
        env.DB.prepare(
          `INSERT INTO annual_closes (
            id, business_id, fiscal_year, start_period_ym, end_period_ym, close_date,
            total_revenue_minor, total_expense_minor, net_profit_minor, closing_journal_id,
            next_fiscal_year, opened_next_period_ym, status, idempotency_key, closed_by, closed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CLOSED', ?, ?, ?)`
        ).bind(
          annualId,
          businessId,
          fiscalYear,
          startPeriodYm,
          endPeriodYm,
          closeDate,
          annualPlan.total_revenue_minor,
          annualPlan.total_expense_minor,
          annualPlan.net_profit_minor,
          closingJournalId,
          nextFiscalYear,
          openedNextPeriodYm,
          idempotencyKey,
          actorUid,
          nowIso
        ),
      ];

      for (const pYm of fyPeriods) {
        postStatements.push(
          env.DB.prepare(
            `INSERT INTO accounting_periods (
              business_id, period_ym, status, fiscal_year, locked_by, locked_at, lock_reason,
              closed_by, closed_at, closing_journal_id, opened_next_period_ym, updated_at
            ) VALUES (?, ?, 'LOCKED', ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, period_ym) DO UPDATE SET
              status = 'LOCKED',
              fiscal_year = excluded.fiscal_year,
              locked_by = excluded.locked_by,
              locked_at = excluded.locked_at,
              lock_reason = excluded.lock_reason,
              closed_by = excluded.closed_by,
              closed_at = excluded.closed_at,
              closing_journal_id = excluded.closing_journal_id,
              opened_next_period_ym = excluded.opened_next_period_ym,
              updated_at = excluded.updated_at`
          ).bind(
            businessId,
            pYm,
            fiscalYear,
            actorUid,
            nowIso,
            `Annual close FY${fiscalYear}`,
            actorUid,
            nowIso,
            closingJournalId,
            openedNextPeriodYm,
            nowIso
          )
        );
      }

      for (const nextYm of nextPeriods) {
        postStatements.push(
          env.DB.prepare(
            `INSERT INTO accounting_periods (
              business_id, period_ym, status, fiscal_year, updated_at
            ) VALUES (?, ?, 'OPEN', ?, ?)
            ON CONFLICT(business_id, period_ym) DO NOTHING`
          ).bind(businessId, nextYm, nextFiscalYear, nowIso)
        );
      }

      try {
        let posted = null;
        if (annualPlan.journalInput) {
          posted = await postJournal(dbSafe(env), annualPlan.journalInput, `annual_close:${fiscalYear}:${idempotencyKey}`, {
            coa,
            allowAdjustingInSoftLock: ['admin', 'owner', 'accountant'].includes(ctx.role),
            extraStatements: postStatements,
          });
        } else {
          await execBatches(env.DB, postStatements);
        }

        const savedAnnual = await env.DB.prepare(
          `SELECT * FROM annual_closes WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, annualId)
          .first<Record<string, unknown>>();

        return jsonResponse(
          {
            ok: true,
            business_id: businessId,
            annual_close: savedAnnual,
            closing_journal: posted?.entry || null,
            opened_next_periods: nextPeriods,
          },
          201
        );
      } catch (err) {
        rethrowCloseError(err);
      }
    });

    // 5. Prior-Period Adjustments
    router.get('/api/v2/accounting/close/prior-period-adjustments', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const res = await env.DB.prepare(
        `SELECT * FROM prior_period_adjustments
         WHERE business_id = ?
         ORDER BY created_at DESC
         LIMIT 50`
      )
        .bind(businessId)
        .all<Record<string, unknown>>();
      return jsonResponse({ ok: true, business_id: businessId, adjustments: res.results || [] });
    });

    router.post('/api/v2/accounting/close/prior-period-adjustments', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.branch_id === 'string' ? body.branch_id : undefined
      );
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const targetPeriodYm = String(body.target_period_ym || '').trim();
      const adjustmentDate =
        typeof body.adjustment_date === 'string' && body.adjustment_date.trim()
          ? body.adjustment_date.trim().slice(0, 10)
          : new Date().toISOString().slice(0, 10);
      const adjustmentType = String(
        body.adjustment_type || 'RETAINED_EARNINGS_RESTATEMENT'
      ).trim() as PriorPeriodAdjustmentType;
      if (!['RETAINED_EARNINGS_RESTATEMENT', 'PRIOR_PERIOD_CORRECTION'].includes(adjustmentType)) {
        throw new GuardError(400, 'INVALID_ADJUSTMENT_TYPE', 'Invalid adjustment_type.');
      }

      const debitCode = String(body.debit_account_code || '').trim();
      const creditCode = String(body.credit_account_code || '').trim();
      const amountMinor = Math.trunc(Number(body.amount_minor || 0));
      const description = String(body.description || '').trim().slice(0, 200);
      if (!description) {
        throw new GuardError(400, 'MISSING_DESCRIPTION', 'description is required.');
      }

      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();
      const adjId = makeJournalId('ppa');

      try {
        const journalInput = buildPriorPeriodAdjustmentJournalInput({
          adjustmentId: adjId,
          business_id: businessId,
          legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
          branch_id: branchId,
          target_period_ym: targetPeriodYm,
          adjustment_date: adjustmentDate,
          adjustment_type: adjustmentType,
          debit_account_code: debitCode,
          credit_account_code: creditCode,
          amount_minor: amountMinor,
          description,
          created_by: actorUid,
          created_at: nowIso,
        });

        const insertAdjStmt = env.DB.prepare(
          `INSERT INTO prior_period_adjustments (
            id, business_id, legal_entity_id, branch_id, target_period_ym, adjustment_date,
            adjustment_type, description, amount_minor, debit_account_code, credit_account_code,
            journal_id, idempotency_key, approved_by, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          adjId,
          businessId,
          ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
          branchId,
          targetPeriodYm,
          adjustmentDate,
          adjustmentType,
          description,
          amountMinor,
          debitCode,
          creditCode,
          journalInput.id!,
          idempotencyKey,
          ['admin', 'owner', 'accountant'].includes(ctx.role) ? actorUid : null,
          actorUid,
          nowIso
        );

        const posted = await postJournal(env.DB, journalInput, idempotencyKey, {
          allowAdjustingInSoftLock: ['admin', 'owner', 'accountant'].includes(ctx.role),
          extraStatements: [insertAdjStmt],
        });

        return jsonResponse(
          {
            ok: true,
            business_id: businessId,
            adjustment_id: adjId,
            journal: posted.entry,
          },
          201
        );
      } catch (err) {
        rethrowCloseError(err);
      }
    });

    // 6. Accrual, Prepayment, and Deferred Revenue Schedules
    router.get('/api/v2/accounting/close/schedules', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scheduleType = (url.searchParams.get('schedule_type') || '').trim().toUpperCase();

      const [schedRes, linesRes] = await Promise.all([
        scheduleType && ['ACCRUAL', 'PREPAYMENT', 'DEFERRED_REVENUE'].includes(scheduleType)
          ? env.DB.prepare(
              `SELECT * FROM accounting_schedules
               WHERE business_id = ? AND schedule_type = ?
               ORDER BY status ASC, next_release_date ASC
               LIMIT 50`
            )
              .bind(businessId, scheduleType)
              .all<Record<string, unknown>>()
          : env.DB.prepare(
              `SELECT * FROM accounting_schedules
               WHERE business_id = ?
               ORDER BY status ASC, next_release_date ASC
               LIMIT 50`
            )
              .bind(businessId)
              .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT * FROM accounting_schedule_lines
           WHERE business_id = ?
           ORDER BY release_date ASC, seq ASC
           LIMIT 200`
        )
          .bind(businessId)
          .all<Record<string, unknown>>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        schedules: schedRes.results || [],
        lines: linesRes.results || [],
      });
    });

    router.post('/api/v2/accounting/close/schedules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.branch_id === 'string' ? body.branch_id : undefined
      );
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const scheduleType = String(body.schedule_type || '').trim().toUpperCase() as ScheduleType;
      if (!['ACCRUAL', 'PREPAYMENT', 'DEFERRED_REVENUE'].includes(scheduleType)) {
        throw new GuardError(
          400,
          'INVALID_SCHEDULE_TYPE',
          'schedule_type must be ACCRUAL, PREPAYMENT, or DEFERRED_REVENUE.'
        );
      }

      const title = String(body.title || '').trim().slice(0, 120);
      if (!title) {
        throw new GuardError(400, 'MISSING_TITLE', 'title is required.');
      }

      const defaults = defaultScheduleAccounts(scheduleType);
      const sourceAccountCode = String(
        body.source_account_code || defaults.source_account_code
      ).trim();
      const recognitionAccountCode = String(
        body.recognition_account_code || defaults.recognition_account_code
      ).trim();
      const settlementAccountCode =
        typeof body.settlement_account_code === 'string' && body.settlement_account_code.trim()
          ? body.settlement_account_code.trim()
          : null;

      const startPeriodYm = String(
        body.start_period_ym || periodYmFromDate()
      ).trim();
      const cadence = (String(body.cadence || 'monthly').trim().toLowerCase() === 'quarterly'
        ? 'quarterly'
        : 'monthly') as ScheduleCadence;
      const periodsTotal = Math.trunc(Number(body.periods_total || 1));
      const releaseDay = Math.trunc(Number(body.release_day || 28));
      const entryDate =
        typeof body.entry_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.entry_date.trim())
          ? body.entry_date.trim()
          : `${startPeriodYm}-01`;

      const rawAmountMinor = Math.trunc(Number(body.total_minor || 0));
      const taxTyCd = String(body.tax_ty_cd || 'D').trim().toUpperCase();
      const taxInclusive = body.tax_inclusive === true;
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();
      const scheduleId = makeJournalId('sch');

      try {
        const taxRulesRes = await env.DB.prepare(
          `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
           FROM tax_rate_rules
           ORDER BY effective_from DESC
           LIMIT 25`
        )
          .all<TaxRateRuleRow>()
          .catch(() => ({ results: [] as TaxRateRuleRow[] }));

        const taxRules = taxRulesRes.results || [];
        let netScheduleMinor = rawAmountMinor;
        let taxMinor = 0;
        if (taxRules.length > 0 && taxTyCd && taxTyCd !== 'D') {
          const split = computeScheduleTaxSplitMinor({
            grossOrNetMinor: rawAmountMinor,
            taxInclusive,
            taxTyCd,
            taxRules,
            asOfDate: entryDate,
          });
          netScheduleMinor = split.net_minor;
          taxMinor = split.tax_minor;
        }

        const lines = generateScheduleLines({
          total_minor: netScheduleMinor,
          periods_total: periodsTotal,
          start_period_ym: startPeriodYm,
          release_day: releaseDay,
          cadence,
        });

        const nextReleaseDate = lines[0].release_date;
        const postOrigin =
          body.post_origin_journal !== false &&
          Boolean(settlementAccountCode) &&
          (scheduleType === 'PREPAYMENT' || scheduleType === 'DEFERRED_REVENUE');

        const originInput = postOrigin
          ? buildScheduleOriginJournalInput({
              scheduleId,
              business_id: businessId,
              legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
              branch_id: branchId,
              schedule_type: scheduleType as 'PREPAYMENT' | 'DEFERRED_REVENUE',
              entry_date: entryDate,
              title,
              source_account_code: sourceAccountCode,
              settlement_account_code: settlementAccountCode!,
              net_minor: netScheduleMinor,
              tax_minor: taxMinor,
              created_by: actorUid,
              created_at: nowIso,
            })
          : null;

        const stmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO accounting_schedules (
              id, business_id, legal_entity_id, branch_id, schedule_type, title, counterparty,
              source_account_code, recognition_account_code, settlement_account_code,
              tax_ty_cd, tax_minor, total_minor, recognized_minor, periods_total, periods_recognized,
              start_period_ym, next_release_date, cadence, status, origin_journal_id,
              verification_status, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?)`
          ).bind(
            scheduleId,
            businessId,
            ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branchId,
            scheduleType,
            title,
            typeof body.counterparty === 'string' ? body.counterparty.trim().slice(0, 120) : null,
            sourceAccountCode,
            recognitionAccountCode,
            settlementAccountCode,
            taxTyCd,
            taxMinor,
            netScheduleMinor,
            periodsTotal,
            startPeriodYm,
            nextReleaseDate,
            cadence,
            originInput?.id || null,
            body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          ),
          ...lines.map((ln) =>
            env.DB.prepare(
              `INSERT INTO accounting_schedule_lines (
                id, business_id, schedule_id, seq, period_ym, release_date, amount_minor, status
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING')`
            ).bind(
              `${scheduleId}_l${ln.seq}`,
              businessId,
              scheduleId,
              ln.seq,
              ln.period_ym,
              ln.release_date,
              ln.amount_minor
            )
          ),
        ];

        let originJournal = null;
        if (originInput) {
          const posted = await postJournal(env.DB, originInput, `${idempotencyKey}:origin`, {
            extraStatements: stmts,
          });
          originJournal = posted.entry;
        } else {
          await execBatches(env.DB, stmts);
        }

        return jsonResponse(
          {
            ok: true,
            business_id: businessId,
            schedule_id: scheduleId,
            total_minor: netScheduleMinor,
            tax_minor: taxMinor,
            origin_journal: originJournal,
            lines,
          },
          201
        );
      } catch (err) {
        rethrowCloseError(err);
      }
    });

    router.post('/api/v2/accounting/close/schedules/release-due', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'ledger.post');
      requireIdempotencyKey(request, body);

      const asOfDate =
        typeof body.as_of_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.as_of_date.trim())
          ? body.as_of_date.trim()
          : new Date().toISOString().slice(0, 10);

      try {
        const res = await releaseDueAccountingSchedules(env.DB, {
          businessId,
          asOfDate,
          scheduleId: typeof body.schedule_id === 'string' ? body.schedule_id.trim() : undefined,
          lineId: typeof body.line_id === 'string' ? body.line_id.trim() : undefined,
          actorUid: ctx.staff_id || ctx.uid,
          allowAdjustingInSoftLock: ['admin', 'owner', 'accountant'].includes(ctx.role),
        });
        return jsonResponse({ ok: true, business_id: businessId, ...res });
      } catch (err) {
        rethrowCloseError(err);
      }
    });

    // 7. Provisions & Contingencies
    router.get('/api/v2/accounting/close/provisions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const [provRes, movRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM provisions
           WHERE business_id = ?
           ORDER BY updated_at DESC
           LIMIT 50`
        )
          .bind(businessId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT * FROM provision_movements
           WHERE business_id = ?
           ORDER BY created_at DESC
           LIMIT 100`
        )
          .bind(businessId)
          .all<Record<string, unknown>>(),
      ]);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        provisions: provRes.results || [],
        movements: movRes.results || [],
      });
    });

    router.post('/api/v2/accounting/close/provisions', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.branch_id === 'string' ? body.branch_id : undefined
      );
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const kind = String(body.kind || 'PROVISION').trim().toUpperCase() as ProvisionKind;
      if (!['PROVISION', 'CONTINGENT_LIABILITY', 'CONTINGENT_ASSET'].includes(kind)) {
        throw new GuardError(
          400,
          'INVALID_PROVISION_KIND',
          'kind must be PROVISION, CONTINGENT_LIABILITY, or CONTINGENT_ASSET.'
        );
      }
      const title = String(body.title || '').trim().slice(0, 120);
      if (!title) {
        throw new GuardError(400, 'MISSING_TITLE', 'title is required.');
      }
      const category = String(body.category || 'Legal / Tax / Warranty').trim().slice(0, 64);
      const probabilityBps = Math.max(
        0,
        Math.min(10_000, Math.trunc(Number(body.probability_bps ?? 7500)))
      );
      const amountMinor = Math.trunc(Number(body.amount_minor || 0));
      if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
        throw new GuardError(400, 'INVALID_AMOUNT', 'amount_minor must be a positive integer.');
      }
      const effectiveDate =
        typeof body.effective_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_date.trim())
          ? body.effective_date.trim()
          : new Date().toISOString().slice(0, 10);
      const provisionAccountCode = String(body.provision_account_code || '2450').trim();
      const expenseAccountCode = String(body.expense_account_code || '5230').trim();
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();
      const provisionId = makeJournalId('prov');
      const movementId = makeJournalId('pmov');

      try {
        const rules = await fetchCloseRules(env.DB, businessId);
        const recognize = shouldRecognizeProvisionOnBalanceSheet({
          kind,
          probability_bps: probabilityBps,
          rules,
          asOfDate: effectiveDate,
        });

        const status = recognize ? 'ACTIVE' : 'DISCLOSED_ONLY';
        const initialMinor = recognize ? amountMinor : 0;
        const journalInput = recognize
          ? buildProvisionMovementJournalInput({
              provisionId,
              movementId,
              business_id: businessId,
              legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
              branch_id: branchId,
              movement_type: 'CREATE',
              provision_title: title,
              provision_account_code: provisionAccountCode,
              expense_account_code: expenseAccountCode,
              amount_minor: amountMinor,
              movement_date: effectiveDate,
              memo: `Recognize provision: ${title}`,
              created_by: actorUid,
              created_at: nowIso,
            })
          : null;

        const stmts: D1Statement[] = [
          env.DB.prepare(
            `INSERT INTO provisions (
              id, business_id, legal_entity_id, branch_id, kind, title, category,
              probability_bps, provision_account_code, expense_account_code,
              initial_minor, utilised_minor, released_minor, remaining_minor,
              effective_date, status, create_journal_id, notes, verification_status,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            provisionId,
            businessId,
            ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
            branchId,
            kind,
            title,
            category,
            probabilityBps,
            provisionAccountCode,
            expenseAccountCode,
            amountMinor,
            initialMinor,
            effectiveDate,
            status,
            journalInput?.id || null,
            typeof body.notes === 'string' ? body.notes.trim().slice(0, 240) : null,
            body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION',
            idempotencyKey,
            actorUid,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `INSERT INTO provision_movements (
              id, business_id, provision_id, movement_type, amount_minor,
              counterpart_account_code, movement_date, journal_id, idempotency_key,
              memo, created_by, created_at
            ) VALUES (?, ?, ?, 'CREATE', ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            movementId,
            businessId,
            provisionId,
            amountMinor,
            expenseAccountCode,
            effectiveDate,
            journalInput?.id || null,
            idempotencyKey,
            recognize ? `Recognized on balance sheet (${provisionAccountCode})` : `Disclosed only (${kind})`,
            actorUid,
            nowIso
          ),
        ];

        let postedJournal = null;
        if (journalInput) {
          const posted = await postJournal(env.DB, journalInput, idempotencyKey, {
            allowAdjustingInSoftLock: ['admin', 'owner', 'accountant'].includes(ctx.role),
            extraStatements: stmts,
          });
          postedJournal = posted.entry;
        } else {
          await execBatches(env.DB, stmts);
        }

        return jsonResponse(
          {
            ok: true,
            business_id: businessId,
            provision_id: provisionId,
            status,
            recognized_on_balance_sheet: recognize,
            journal: postedJournal,
          },
          201
        );
      } catch (err) {
        rethrowCloseError(err);
      }
    });

    router.post('/api/v2/accounting/close/provisions/:id/move', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const provisionId = String(params.id || '').trim();
      requirePermission(ctx, 'ledger.post');
      const idempotencyKey = requireIdempotencyKey(request, body);

      const movementType = String(body.movement_type || '').trim().toUpperCase() as ProvisionMovementType;
      if (!['UTILISE', 'RELEASE'].includes(movementType)) {
        throw new GuardError(400, 'INVALID_MOVEMENT', 'movement_type must be UTILISE or RELEASE.');
      }

      const prov = await env.DB.prepare(
        `SELECT * FROM provisions WHERE business_id = ? AND id = ? LIMIT 1`
      )
        .bind(businessId, provisionId)
        .first<{
          id: string;
          branch_id: string;
          legal_entity_id: string | null;
          kind: ProvisionKind;
          title: string;
          provision_account_code: string;
          expense_account_code: string;
          remaining_minor: number;
          status: string;
        }>();

      if (!prov) {
        throw new GuardError(404, 'PROVISION_NOT_FOUND', `Provision ${provisionId} not found.`);
      }
      if (prov.status !== 'ACTIVE' || Number(prov.remaining_minor || 0) <= 0) {
        throw new GuardError(
          409,
          'PROVISION_NOT_ACTIVE',
          `Provision ${provisionId} has status '${prov.status}' and remaining balance ${prov.remaining_minor}.`
        );
      }

      const amountMinor = Math.trunc(Number(body.amount_minor || 0));
      const movementDate =
        typeof body.movement_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.movement_date.trim())
          ? body.movement_date.trim()
          : new Date().toISOString().slice(0, 10);
      const defaultCounterpart =
        movementType === 'UTILISE' ? '1030' : prov.expense_account_code || '5230';
      const counterpart = String(body.counterpart_account_code || defaultCounterpart).trim();
      const memo =
        typeof body.memo === 'string' && body.memo.trim()
          ? body.memo.trim().slice(0, 180)
          : `${movementType} provision: ${prov.title}`;
      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();
      const movementId = makeJournalId('pmov');

      try {
        const journalInput = buildProvisionMovementJournalInput({
          provisionId,
          movementId,
          business_id: businessId,
          legal_entity_id: prov.legal_entity_id || ctx.legal_entity_id,
          branch_id: prov.branch_id || 'main',
          movement_type: movementType,
          provision_title: prov.title,
          provision_account_code: prov.provision_account_code,
          expense_account_code: prov.expense_account_code,
          counterpart_account_code: counterpart,
          amount_minor: amountMinor,
          remaining_minor: Number(prov.remaining_minor || 0),
          movement_date: movementDate,
          memo,
          created_by: actorUid,
          created_at: nowIso,
        });

        const newRemaining = Number(prov.remaining_minor) - amountMinor;
        const nextStatus =
          newRemaining === 0
            ? movementType === 'UTILISE'
              ? 'UTILISED'
              : 'RELEASED'
            : 'ACTIVE';

        const updateProvStmt = env.DB.prepare(
          `UPDATE provisions
           SET utilised_minor = utilised_minor + ?,
               released_minor = released_minor + ?,
               remaining_minor = remaining_minor - ?,
               status = ?,
               updated_at = ?
           WHERE business_id = ? AND id = ? AND remaining_minor >= ?`
        ).bind(
          movementType === 'UTILISE' ? amountMinor : 0,
          movementType === 'RELEASE' ? amountMinor : 0,
          amountMinor,
          nextStatus,
          nowIso,
          businessId,
          provisionId,
          amountMinor
        );

        const insertMovStmt = env.DB.prepare(
          `INSERT INTO provision_movements (
            id, business_id, provision_id, movement_type, amount_minor,
            counterpart_account_code, movement_date, journal_id, idempotency_key,
            memo, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          movementId,
          businessId,
          provisionId,
          movementType,
          amountMinor,
          counterpart,
          movementDate,
          journalInput.id!,
          idempotencyKey,
          memo,
          actorUid,
          nowIso
        );

        const posted = await postJournal(env.DB, journalInput, idempotencyKey, {
          allowAdjustingInSoftLock: ['admin', 'owner', 'accountant'].includes(ctx.role),
          extraStatements: [updateProvStmt, insertMovStmt],
        });

        return jsonResponse(
          {
            ok: true,
            business_id: businessId,
            provision_id: provisionId,
            movement_id: movementId,
            remaining_minor: newRemaining,
            status: nextStatus,
            journal: posted.entry,
          },
          201
        );
      } catch (err) {
        rethrowCloseError(err);
      }
    });

    // 8. Equity Accounts (Capital, Drawings, Reserves)
    router.get('/api/v2/accounting/close/equity', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const [txRes, balRes] = await Promise.all([
        env.DB.prepare(
          `SELECT * FROM equity_transactions
           WHERE business_id = ?
           ORDER BY tx_date DESC, created_at DESC
           LIMIT 50`
        )
          .bind(businessId)
          .all<Record<string, unknown>>(),
        env.DB.prepare(
          `SELECT ca.account_code, ca.name, ca.subtype, ca.normal_side,
                  COALESCE(SUM(CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN COALESCE(ab.debit_total_minor, 0) ELSE CAST(ROUND(COALESCE(ab.debit_total, 0) * 100) AS INTEGER) END), 0) AS debit_minor,
                  COALESCE(SUM(CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN COALESCE(ab.credit_total_minor, 0) ELSE CAST(ROUND(COALESCE(ab.credit_total, 0) * 100) AS INTEGER) END), 0) AS credit_minor,
                  COALESCE(SUM(CASE WHEN COALESCE(ab.debit_total_minor, 0) != 0 OR COALESCE(ab.credit_total_minor, 0) != 0 OR COALESCE(ab.net_balance_minor, 0) != 0 THEN COALESCE(ab.net_balance_minor, 0) ELSE CAST(ROUND(COALESCE(ab.net_balance, 0) * 100) AS INTEGER) END), 0) AS net_minor
           FROM coa_accounts ca
           LEFT JOIN account_balances ab
             ON ab.business_id = ca.business_id AND ab.account_code = ca.account_code
           WHERE ca.business_id = ? AND ca.account_type = 'EQUITY'
           GROUP BY ca.account_code, ca.name, ca.subtype, ca.normal_side
           ORDER BY ca.account_code ASC
           LIMIT 30`
        )
          .bind(businessId)
          .all<Record<string, unknown>>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        equity_accounts: balRes.results || [],
        transactions: txRes.results || [],
      });
    });

    router.post('/api/v2/accounting/close/equity', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertBranchBelongsToBusiness(
        ctx,
        typeof body.branch_id === 'string' ? body.branch_id : undefined
      );
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = requireIdempotencyKey(request, body);

      const txType = String(body.tx_type || '').trim().toUpperCase() as EquityTxType;
      if (
        ![
          'CAPITAL_CONTRIBUTION',
          'OWNER_DRAWING',
          'RESERVE_TRANSFER',
          'RESERVE_RELEASE',
        ].includes(txType)
      ) {
        throw new GuardError(400, 'INVALID_EQUITY_TX', 'Invalid equity tx_type.');
      }

      const amountMinor = Math.trunc(Number(body.amount_minor || 0));
      const txDate =
        typeof body.tx_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.tx_date.trim())
          ? body.tx_date.trim()
          : new Date().toISOString().slice(0, 10);
      const stakeholderName =
        typeof body.stakeholder_name === 'string'
          ? body.stakeholder_name.trim().slice(0, 100)
          : undefined;
      const memo =
        typeof body.memo === 'string' && body.memo.trim()
          ? body.memo.trim().slice(0, 180)
          : `${txType.replace(/_/g, ' ')}${stakeholderName ? ` — ${stakeholderName}` : ''}`;

      const actorUid = ctx.staff_id || ctx.uid;
      const nowIso = new Date().toISOString();
      const txId = makeJournalId('eqtx');

      try {
        const journalInput = buildEquityTransactionJournalInput({
          txId,
          business_id: businessId,
          legal_entity_id: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
          branch_id: branchId,
          tx_type: txType,
          equity_account_code:
            typeof body.equity_account_code === 'string' ? body.equity_account_code : undefined,
          counterpart_account_code:
            typeof body.counterpart_account_code === 'string'
              ? body.counterpart_account_code
              : undefined,
          amount_minor: amountMinor,
          tx_date: txDate,
          stakeholder_name: stakeholderName,
          memo,
          created_by: actorUid,
          created_at: nowIso,
        });

        const eqCode =
          journalInput.lines.find((l) =>
            ['3010', '3020', '3030', '3100'].includes(l.account_code)
          )?.account_code || '3010';
        const counterCode =
          journalInput.lines.find((l) => l.account_code !== eqCode)?.account_code || '1030';

        const insertEqStmt = env.DB.prepare(
          `INSERT INTO equity_transactions (
            id, business_id, legal_entity_id, branch_id, tx_type, stakeholder_name,
            equity_account_code, counterpart_account_code, amount_minor, tx_date,
            journal_id, idempotency_key, memo, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          txId,
          businessId,
          ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
          branchId,
          txType,
          stakeholderName || null,
          eqCode,
          counterCode,
          amountMinor,
          txDate,
          journalInput.id!,
          idempotencyKey,
          memo,
          actorUid,
          nowIso
        );

        const posted = await postJournal(env.DB, journalInput, idempotencyKey, {
          allowAdjustingInSoftLock:
            (txType === 'RESERVE_TRANSFER' || txType === 'RESERVE_RELEASE') &&
            ['admin', 'owner', 'accountant'].includes(ctx.role),
          extraStatements: [insertEqStmt],
        });

        return jsonResponse(
          {
            ok: true,
            business_id: businessId,
            equity_tx_id: txId,
            journal: posted.entry,
          },
          201
        );
      } catch (err) {
        rethrowCloseError(err);
      }
    });

    // 9. Verify / Update Effective-Dated Close Rules
    router.post('/api/v2/accounting/close/rules', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      requirePermission(ctx, 'ledger.post');
      requireIdempotencyKey(request, body);

      const ruleCode = String(body.rule_code || '').trim().toUpperCase().slice(0, 64);
      const ruleName = String(body.rule_name || ruleCode).trim().slice(0, 120);
      const numericValue = Math.trunc(Number(body.numeric_value || 0));
      const effectiveFrom =
        typeof body.effective_from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_from.trim())
          ? body.effective_from.trim()
          : new Date().toISOString().slice(0, 10);
      const verificationStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const nowIso = new Date().toISOString();
      const ruleId =
        typeof body.id === 'string' && body.id.trim()
          ? body.id.trim().slice(0, 64)
          : makeJournalId('acr');

      await env.DB.prepare(
        `INSERT INTO accounting_close_rules (
          id, business_id, rule_code, rule_name, numeric_value, text_value,
          effective_from, effective_to, verification_status, active, note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          numeric_value = excluded.numeric_value,
          text_value = excluded.text_value,
          effective_from = excluded.effective_from,
          effective_to = excluded.effective_to,
          verification_status = excluded.verification_status,
          note = excluded.note,
          updated_at = excluded.updated_at`
      )
        .bind(
          ruleId,
          businessId,
          ruleCode,
          ruleName,
          numericValue,
          typeof body.text_value === 'string' ? body.text_value.trim().slice(0, 64) : String(numericValue),
          effectiveFrom,
          typeof body.effective_to === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effective_to.trim())
            ? body.effective_to.trim()
            : null,
          verificationStatus,
          typeof body.note === 'string' ? body.note.trim().slice(0, 240) : null,
          nowIso
        )
        .run();

      return jsonResponse({ ok: true, business_id: businessId, rule_id: ruleId });
    });
  },
};

function dbSafe(env: Env): Env['DB'] {
  return env.DB;
}
