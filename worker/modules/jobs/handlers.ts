import { seedChartOfAccountsForBusiness } from '../../../src/shared/erpAccounting.ts';
import {
  buildJournalForAffiliateReconcile,
  computeAffiliateReconcileAmountsMinor,
  type AffiliateCommissionRuleRow,
} from '../../../src/shared/jobs/reconcilePosting.ts';
import type { JobRecord, JobType } from '../../../src/shared/jobs/types.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { CoaAccount, JournalEntryRecord } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  runGlIntegrityCheck,
  runRecurringTemplatePosting,
} from '../accounting/posting.ts';
import { releaseDueAccountingSchedules } from '../accountingClose/routes.ts';
import { runFixedAssetMonthlyDepreciation } from '../fixedAssets/routes.ts';
import { WorkerStorageService } from '../storage/service.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

export interface JobHandlerContext {
  env: Env;
  job: JobRecord;
  payload: Record<string, unknown>;
  nowIso: string;
}

export interface JobHandlerResult {
  output: Record<string, unknown>;
  statements?: D1Statement[];
}

export type JobHandler = (ctx: JobHandlerContext) => Promise<JobHandlerResult>;

export interface JobExecutionResult {
  skipped_duplicate: boolean;
  output: Record<string, unknown>;
  statements: D1Statement[];
}

function parseJobPayload(raw: string): Record<string, unknown> {
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Job payload must be a JSON object.');
  }
  return parsed as Record<string, unknown>;
}

function strOrNull(val: unknown, maxLen = 128): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function buildJournalStatements(
  db: Env['DB'],
  entry: JournalEntryRecord,
  coaByCode: Map<string, CoaAccount>
): D1Statement[] {
  const stmts: D1Statement[] = [
    db
      .prepare(
        `INSERT OR IGNORE INTO journal_entries (
          id, business_id, legal_entity_id, branch_id, entry_date, period_ym,
          source_type, source_id, memo, currency, fx_rate,
          total_debit_kes, total_credit_kes, created_by, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
      ),
  ];

  const lines = entry.lines || [];
  for (let i = 0; i < lines.length; i += 1) {
    const ln = lines[i];
    const acct = coaByCode.get(ln.account_code);
    const debitNormal = acct ? acct.normal_side === 'DEBIT' : true;
    const netDelta = debitNormal ? ln.debit_kes - ln.credit_kes : ln.credit_kes - ln.debit_kes;
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO journal_lines (
            id, journal_id, business_id, period_ym, account_code,
            debit_kes, credit_kes, line_memo, dimension_tag
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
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
          `INSERT INTO account_balances (
            business_id, account_code, period_ym, debit_total, credit_total, net_balance, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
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
  return stmts;
}

const etimsSubmitStub: JobHandler = async ({ job, payload, nowIso }) => {
  const receiptId = strOrNull(payload.receipt_id, 96);
  if (!receiptId) {
    throw new Error('etims_submit requires payload.receipt_id');
  }
  return {
    output: {
      stub: true,
      handler: 'etims_submit',
      business_id: job.business_id,
      branch_id: job.branch_id,
      receipt_id: receiptId,
      idempotency_key: job.idempotency_key,
      status: 'STUB_ACKNOWLEDGED',
      processed_at: nowIso,
    },
  };
};

const notifyEmailStub: JobHandler = async ({ job, payload, nowIso }) => {
  const recipient = strOrNull(payload.to, 160);
  const subject = strOrNull(payload.subject, 200);
  if (!recipient || !subject) {
    throw new Error('notify_email requires payload.to and payload.subject');
  }
  return {
    output: {
      stub: true,
      handler: 'notify_email',
      business_id: job.business_id,
      to: recipient,
      subject,
      idempotency_key: job.idempotency_key,
      status: 'STUB_DELIVERED',
      processed_at: nowIso,
    },
  };
};

const notifySmsStub: JobHandler = async ({ job, payload, nowIso }) => {
  const phone = strOrNull(payload.phone, 32);
  const template = strOrNull(payload.template, 64) || 'transactional';
  if (!phone) {
    throw new Error('notify_sms requires payload.phone');
  }
  return {
    output: {
      stub: true,
      handler: 'notify_sms',
      business_id: job.business_id,
      phone,
      template,
      idempotency_key: job.idempotency_key,
      status: 'STUB_DELIVERED',
      processed_at: nowIso,
    },
  };
};

const reportGenerateStub: JobHandler = async ({ env, job, payload, nowIso }) => {
  const reportType = strOrNull(payload.report_type, 64) || 'daily_summary';
  const periodYm = strOrNull(payload.period_ym, 16) || nowIso.slice(0, 7);

  const [dailyRes, balanceRes] = await Promise.all([
    env.DB.prepare(
      `SELECT branch_id, business_date, receipt_count, revenue_kes, cost_kes, profit_kes,
              cash_kes, mpesa_kes, card_kes, credit_kes, tax_kes
       FROM daily_branch_summary
       WHERE uid = ? AND business_date LIKE ?
       ORDER BY business_date DESC
       LIMIT 100`
    )
      .bind(job.business_id, `${periodYm}%`)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
    env.DB.prepare(
      `SELECT account_code, period_ym, debit_total, credit_total, net_balance
       FROM account_balances
       WHERE business_id = ? AND period_ym = ?
       ORDER BY account_code ASC
       LIMIT 100`
    )
      .bind(job.business_id, periodYm)
      .all<Record<string, unknown>>()
      .catch(() => ({ results: [] as Record<string, unknown>[] })),
  ]);

  const exportPayload = {
    report_type: reportType,
    period_ym: periodYm,
    business_id: job.business_id,
    branch_id: job.branch_id,
    generated_at: nowIso,
    daily_summaries: dailyRes.results || [],
    account_balances: balanceRes.results || [],
  };

  const storage = new WorkerStorageService(env);
  const stored = await storage.put({
    businessId: job.business_id,
    branchId: job.branch_id,
    kind: 'report_export',
    bytes: new TextEncoder().encode(JSON.stringify(exportPayload)),
    mimeType: 'application/json',
    uploadedBy: 'job:report_generate',
    linkedEntity: `report:${reportType}:${periodYm}`,
    filename: `${reportType}_${periodYm}.json`,
    nowIso,
  });

  return {
    output: {
      handler: 'report_generate',
      business_id: job.business_id,
      branch_id: job.branch_id,
      report_type: reportType,
      period_ym: periodYm,
      document_id: stored.document.id,
      r2_key: stored.document.r2_key,
      storage_backend: stored.storage_backend,
      size: stored.document.size,
      deduplicated: stored.deduplicated,
      idempotency_key: job.idempotency_key,
      status: 'GENERATED',
      processed_at: nowIso,
    },
  };
};

const stockSyncStub: JobHandler = async ({ job, payload, nowIso }) => {
  const skuIds = Array.isArray(payload.sku_ids)
    ? payload.sku_ids.slice(0, 100).map((s) => String(s))
    : [];
  return {
    output: {
      stub: true,
      handler: 'stock_sync',
      business_id: job.business_id,
      branch_id: job.branch_id,
      sku_count: skuIds.length,
      idempotency_key: job.idempotency_key,
      status: 'STUB_SYNCED',
      processed_at: nowIso,
    },
  };
};

const affiliateReconcileStub: JobHandler = async ({ env, job, payload, nowIso }) => {
  const attributionId = strOrNull(payload.attribution_id, 96) || job.idempotency_key;
  const orderTotalMinor = Math.max(0, Math.round(Number(payload.order_total_minor || 0)));
  const entryDate = strOrNull(payload.entry_date, 10) || nowIso.slice(0, 10);
  const taxTyCd = strOrNull(payload.tax_ty_cd, 4) || 'D';

  const [commRulesRes, taxRulesRes, coaRes] = await Promise.all([
    env.DB.prepare(
      `SELECT id, business_id, rate_bps, effective_from, effective_to, verification_status
       FROM affiliate_commission_rules
       WHERE business_id IN (?, '*')
       ORDER BY effective_from DESC
       LIMIT 20`
    )
      .bind(job.business_id)
      .all<AffiliateCommissionRuleRow>()
      .catch(() => ({ results: [] as AffiliateCommissionRuleRow[] })),
    env.DB.prepare(
      `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
       FROM tax_rate_rules
       ORDER BY effective_from DESC
       LIMIT 20`
    )
      .all<TaxRateRuleRow>()
      .catch(() => ({ results: [] as TaxRateRuleRow[] })),
    env.DB.prepare(
      `SELECT account_code, account_type, normal_side, system_role, active, COALESCE(is_postable, 1) AS is_postable
       FROM coa_accounts WHERE business_id = ? LIMIT 250`
    )
      .bind(job.business_id)
      .all<CoaAccount>()
      .catch(() => ({ results: [] as CoaAccount[] })),
  ]);

  const calc = computeAffiliateReconcileAmountsMinor({
    orderTotalMinor,
    commissionRules: commRulesRes.results || [],
    taxRules: taxRulesRes.results || [],
    businessId: job.business_id,
    taxTyCd,
    asOfDate: entryDate,
  });

  const coaList =
    (coaRes.results || []).length > 0
      ? coaRes.results
      : seedChartOfAccountsForBusiness(job.business_id, null);

  const journalId = `j_aff_${job.idempotency_key.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`;
  const journal = buildJournalForAffiliateReconcile({
    journalId,
    businessId: job.business_id,
    branchId: job.branch_id,
    attributionId,
    entryDate,
    commissionMinor: calc.commissionMinor,
    taxMinor: calc.taxMinor,
    createdBy: 'job:affiliate_reconcile',
    createdAt: nowIso,
    coa: coaList,
  });

  const statements: D1Statement[] = [];
  if (journal) {
    const coaByCode = new Map(coaList.map((c) => [c.account_code, c]));
    statements.push(...buildJournalStatements(env.DB, journal, coaByCode));
  }

  return {
    output: {
      stub: true,
      handler: 'affiliate_reconcile',
      business_id: job.business_id,
      attribution_id: attributionId,
      commission_rate_bps: calc.commissionRateBps,
      commission_minor: calc.commissionMinor,
      tax_minor: calc.taxMinor,
      total_payable_minor: calc.totalPayableMinor,
      journal_id: journal ? journal.id : null,
      status: 'STUB_RECONCILED',
      processed_at: nowIso,
    },
    statements,
  };
};

const forecastIngestStub: JobHandler = async ({ job, payload, nowIso }) => {
  const source = strOrNull(payload.source, 64) || 'external_batch';
  const horizonDays = Math.max(1, Math.min(365, Math.trunc(Number(payload.horizon_days || 14))));
  return {
    output: {
      stub: true,
      handler: 'forecast_ingest',
      business_id: job.business_id,
      branch_id: job.branch_id,
      source,
      horizon_days: horizonDays,
      idempotency_key: job.idempotency_key,
      status: 'STUB_INGESTED',
      processed_at: nowIso,
    },
  };
};

const recurringJournalHandler: JobHandler = async ({ env, job, payload, nowIso }) => {
  const templateId = strOrNull(payload.template_id, 64);
  if (!templateId) {
    throw new Error('recurring_journal requires payload.template_id');
  }
  const runDate = strOrNull(payload.run_date, 10) || nowIso.slice(0, 10);
  const posted = await runRecurringTemplatePosting(env.DB, {
    businessId: job.business_id,
    templateId,
    runDate,
    idempotencyKey: `job_${job.idempotency_key}`,
    actorUid: 'job:recurring_journal',
    nowIso,
  });

  const nextJobId = `job_rec_${templateId}_${posted.next_run_date}`.slice(0, 96);
  const nextIdem = `rec:${templateId}:${posted.next_run_date}`;
  const nextStmt = env.DB.prepare(
    `INSERT OR IGNORE INTO jobs (
      id, business_id, branch_id, type, payload, status, attempts, max_attempts,
      next_run_at, idempotency_key, last_error, created_at, updated_at
    ) VALUES (?, ?, ?, 'recurring_journal', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
  ).bind(
    nextJobId,
    job.business_id,
    job.branch_id || 'main',
    JSON.stringify({ template_id: templateId, run_date: posted.next_run_date }),
    `${posted.next_run_date}T06:00:00.000Z`,
    nextIdem,
    nowIso,
    nowIso
  );

  return {
    output: {
      handler: 'recurring_journal',
      business_id: job.business_id,
      template_id: templateId,
      run_date: runDate,
      journal_id: posted.journal.entry.id,
      next_run_date: posted.next_run_date,
      status: 'POSTED',
      processed_at: nowIso,
    },
    statements: [nextStmt],
  };
};

const glIntegrityCheckHandler: JobHandler = async ({ env, job, payload, nowIso }) => {
  const periodYm = strOrNull(payload.period_ym, 7);
  const repair = Boolean(payload.repair);
  const res = await runGlIntegrityCheck(env.DB, {
    businessId: job.business_id,
    periodYm,
    repair,
    actorUid: 'job:gl_integrity_check',
    nowIso,
  });

  return {
    output: {
      handler: 'gl_integrity_check',
      business_id: job.business_id,
      run_id: res.run_id,
      period_ym: res.period_ym,
      status: res.status,
      checked_accounts: res.report.checked_accounts,
      drift_count: res.report.drift_count,
      unbalanced_journals_count: res.report.unbalanced_journals_count,
      total_drift_minor: res.report.total_drift_minor,
      repaired: res.repaired,
      processed_at: nowIso,
    },
  };
};

const scheduleReleaseHandler: JobHandler = async ({ env, job, payload, nowIso }) => {
  const asOfDate = strOrNull(payload.as_of_date, 10) || nowIso.slice(0, 10);
  const scheduleId = strOrNull(payload.schedule_id, 64) || undefined;
  const lineId = strOrNull(payload.line_id, 64) || undefined;
  const res = await releaseDueAccountingSchedules(env.DB, {
    businessId: job.business_id,
    asOfDate,
    scheduleId,
    lineId,
    actorUid: 'job:schedule_release',
    allowAdjustingInSoftLock: true,
    limit: 10,
    nowIso,
  });
  return {
    output: {
      handler: 'schedule_release',
      business_id: job.business_id,
      as_of_date: asOfDate,
      released_count: res.released_count,
      skipped_locked_count: res.skipped_locked_count,
      status: 'COMPLETED',
      processed_at: nowIso,
    },
  };
};

const fixedAssetDepreciationHandler: JobHandler = async ({ env, job, payload, nowIso }) => {
  const periodYm = strOrNull(payload.period_ym, 7) || nowIso.slice(0, 7);
  const unitsByAsset =
    payload.units_by_asset && typeof payload.units_by_asset === 'object'
      ? (payload.units_by_asset as Record<string, number>)
      : undefined;
  const res = await runFixedAssetMonthlyDepreciation(env.DB, {
    businessId: job.business_id,
    branchId: job.branch_id || 'main',
    periodYm,
    unitsByAsset,
    triggeredBy: 'scheduled_job',
    actorUid: 'job:fixed_asset_depreciation',
    idempotencyKey: `job_${job.idempotency_key}`,
    nowIso,
  });
  return {
    output: {
      handler: 'fixed_asset_depreciation',
      business_id: job.business_id,
      period_ym: res.period_ym,
      run_id: res.run_id,
      posted_count: res.posted_count,
      skipped_count: res.skipped_count,
      total_depreciation_minor: res.total_depreciation_minor,
      status: 'COMPLETED',
      processed_at: nowIso,
    },
  };
};

export function createDefaultJobHandlers(): Map<JobType, JobHandler> {
  return new Map<JobType, JobHandler>([
    ['etims_submit', etimsSubmitStub],
    ['notify_email', notifyEmailStub],
    ['notify_sms', notifySmsStub],
    ['report_generate', reportGenerateStub],
    ['stock_sync', stockSyncStub],
    ['affiliate_reconcile', affiliateReconcileStub],
    ['forecast_ingest', forecastIngestStub],
    ['recurring_journal', recurringJournalHandler],
    ['gl_integrity_check', glIntegrityCheckHandler],
    ['schedule_release', scheduleReleaseHandler],
    ['fixed_asset_depreciation', fixedAssetDepreciationHandler],
  ]);
}

export async function executeJobIdempotently(opts: {
  env: Env;
  job: JobRecord;
  handlers: ReadonlyMap<JobType, JobHandler>;
  nowIso?: string;
}): Promise<JobExecutionResult> {
  const { env, job, handlers } = opts;
  const nowIso = opts.nowIso || new Date().toISOString();

  // Check prior completion in job_executions so all handlers are strictly idempotent.
  const existing = await env.DB.prepare(
    `SELECT output_json FROM job_executions
     WHERE business_id = ? AND job_type = ? AND idempotency_key = ?
     LIMIT 1`
  )
    .bind(job.business_id, job.type, job.idempotency_key)
    .first<{ output_json: string | null }>();

  if (existing) {
    let parsedOutput: Record<string, unknown> = { deduplicated: true };
    if (existing.output_json) {
      try {
        parsedOutput = JSON.parse(existing.output_json) as Record<string, unknown>;
      } catch {
        parsedOutput = { deduplicated: true };
      }
    }
    return {
      skipped_duplicate: true,
      output: parsedOutput,
      statements: [],
    };
  }

  const handler = handlers.get(job.type);
  if (!handler) {
    throw new Error(`No handler registered for job type '${job.type}'`);
  }

  const payload = parseJobPayload(job.payload);
  const res = await handler({ env, job, payload, nowIso });
  return {
    skipped_duplicate: false,
    output: res.output,
    statements: res.statements || [],
  };
}
