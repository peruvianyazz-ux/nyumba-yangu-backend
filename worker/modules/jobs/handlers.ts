import { periodYmFromDate, seedChartOfAccountsForBusiness } from '../../../src/shared/erpAccounting.ts';
import {
  buildJournalForAffiliateReconcile,
  computeAffiliateReconcileAmountsMinor,
  type AffiliateCommissionRuleRow,
} from '../../../src/shared/jobs/reconcilePosting.ts';
import type { JobRecord, JobType } from '../../../src/shared/jobs/types.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { CoaAccount } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import {
  assertAccountingPeriodOpen,
  findExistingJournalId,
  prepareBalancedJournalRecordStatements,
  runGlIntegrityCheck,
  runRecurringTemplatePosting,
} from '../accounting/posting.ts';
import { releaseDueAccountingSchedules } from '../accountingClose/routes.ts';
import { runFixedAssetMonthlyDepreciation } from '../fixedAssets/routes.ts';
import { runRealEstateMonthlyRentInvoicing } from '../realEstate/routes.ts';
import { WorkerStorageService } from '../storage/service.ts';
import {
  ingestForecastsAndModel,
  processAnalyticsAggregateJob,
} from '../analytics/aggregateJob.ts';
import { processMonthlyModelBacktestJob } from '../modelGovernance/monthlyBacktestJob.ts';
import {
  processPriceAlertDispatchJob,
  processPriceAlertEvalJob,
} from '../priceIntelligence/alertJob.ts';
import {
  processPartnerFeedSyncJob,
  processPartnerImageSyncJob,
} from '../partnerAffiliate/jobs.ts';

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
      `SELECT
         account_code,
         period_ym,
         CASE
           WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
           THEN ROUND(COALESCE(debit_total_minor, 0) / 100.0, 2)
           ELSE COALESCE(debit_total, 0)
         END AS debit_total,
         CASE
           WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
           THEN ROUND(COALESCE(credit_total_minor, 0) / 100.0, 2)
           ELSE COALESCE(credit_total, 0)
         END AS credit_total,
         CASE
           WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
           THEN ROUND(COALESCE(net_balance_minor, 0) / 100.0, 2)
           ELSE COALESCE(net_balance, 0)
         END AS net_balance,
         CASE
           WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
           THEN COALESCE(debit_total_minor, 0)
           ELSE CAST(ROUND(COALESCE(debit_total, 0) * 100) AS INTEGER)
         END AS debit_total_minor,
         CASE
           WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
           THEN COALESCE(credit_total_minor, 0)
           ELSE CAST(ROUND(COALESCE(credit_total, 0) * 100) AS INTEGER)
         END AS credit_total_minor,
         CASE
           WHEN COALESCE(debit_total_minor, 0) != 0 OR COALESCE(credit_total_minor, 0) != 0 OR COALESCE(net_balance_minor, 0) != 0
           THEN COALESCE(net_balance_minor, 0)
           ELSE CAST(ROUND(COALESCE(net_balance, 0) * 100) AS INTEGER)
         END AS net_balance_minor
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
    const existingId = await findExistingJournalId(env.DB, journal);
    if (!existingId) {
      const periodYm = journal.period_ym || periodYmFromDate(journal.entry_date);
      await assertAccountingPeriodOpen(env.DB, journal.business_id, periodYm);
      const coaByCode = new Map(coaList.map((c) => [c.account_code, c]));
      const prepared = prepareBalancedJournalRecordStatements(env.DB, journal, coaByCode);
      statements.push(...prepared.statements);
    }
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

const forecastIngestHandler: JobHandler = async ({ env, job, payload, nowIso }) => {
  const source = strOrNull(payload.source, 64) || 'external_batch';
  const modelRaw =
    payload.model && typeof payload.model === 'object' && !Array.isArray(payload.model)
      ? (payload.model as Record<string, unknown>)
      : null;
  const forecastsRaw = Array.isArray(payload.forecasts) ? payload.forecasts : [];

  if (!modelRaw && forecastsRaw.length === 0) {
    const horizonDays = Math.max(1, Math.min(365, Math.trunc(Number(payload.horizon_days || 14))));
    return {
      output: {
        handler: 'forecast_ingest',
        business_id: job.business_id,
        branch_id: job.branch_id,
        source,
        horizon_days: horizonDays,
        ingested_count: 0,
        idempotency_key: job.idempotency_key,
        status: 'NOOP_EMPTY_BATCH',
        processed_at: nowIso,
      },
    };
  }

  const res = await ingestForecastsAndModel(env.DB, {
    businessId: job.business_id,
    defaultBranchId: job.branch_id || 'main',
    actorUid: 'job:forecast_ingest',
    modelRaw,
    forecastsRaw,
    nowIso,
  });

  return {
    output: {
      handler: 'forecast_ingest',
      business_id: job.business_id,
      branch_id: job.branch_id,
      source,
      model_id: res.model?.model_id || null,
      model_version: res.model?.version || null,
      ingested_count: res.ingested_count,
      idempotency_key: job.idempotency_key,
      status: 'INGESTED',
      processed_at: nowIso,
    },
  };
};

const analyticsAggregateHandler: JobHandler = async ({ env, job, payload, nowIso }) => {
  const res = await processAnalyticsAggregateJob(env, job, payload, nowIso);
  return {
    output: res.output,
    statements: res.statements,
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

const realEstateRentInvoicingHandler: JobHandler = async ({ env, job, payload, nowIso }) => {
  const issueDate = strOrNull(payload.issue_date, 10) || nowIso.slice(0, 10);
  const periodYm = strOrNull(payload.period_ym, 7) || issueDate.slice(0, 7);
  const leaseId = strOrNull(payload.lease_id, 64) || undefined;
  const respectBillingDay = Boolean(payload.respect_billing_day);
  const res = await runRealEstateMonthlyRentInvoicing(env.DB, {
    businessId: job.business_id,
    branchId: job.branch_id || 'main',
    periodYm,
    issueDate,
    leaseId,
    respectBillingDay,
    source: 'JOB_AUTO',
    actorUid: 'job:real_estate_rent_invoicing',
    nowIso,
  });
  return {
    output: {
      handler: 'real_estate_rent_invoicing',
      business_id: job.business_id,
      period_ym: res.period_ym,
      invoiced_count: res.invoiced_count,
      skipped_count: res.skipped_count,
      total_invoiced_minor: res.total_invoiced_minor,
      invoice_ids: res.invoice_ids,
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
    ['forecast_ingest', forecastIngestHandler],
    ['recurring_journal', recurringJournalHandler],
    ['gl_integrity_check', glIntegrityCheckHandler],
    ['schedule_release', scheduleReleaseHandler],
    ['fixed_asset_depreciation', fixedAssetDepreciationHandler],
    ['real_estate_rent_invoicing', realEstateRentInvoicingHandler],
    ['analytics_aggregate', analyticsAggregateHandler],
    [
      'model_backtest_monthly',
      async ({ env, job, payload, nowIso }) => {
        return processMonthlyModelBacktestJob(env, job, payload, nowIso);
      },
    ],
    [
      'price_alert_eval',
      async ({ env, job, payload, nowIso }) => {
        return processPriceAlertEvalJob(env, job, payload, nowIso);
      },
    ],
    [
      'price_alert_dispatch',
      async ({ env, job, payload, nowIso }) => {
        return processPriceAlertDispatchJob(env, job, payload, nowIso);
      },
    ],
    [
      'partner_feed_sync',
      async ({ env, job, payload, nowIso }) => {
        return processPartnerFeedSyncJob(env, job, payload, nowIso);
      },
    ],
    [
      'partner_image_sync',
      async ({ env, job, payload, nowIso }) => {
        return processPartnerImageSyncJob(env, job, payload, nowIso);
      },
    ],
  ]);
}

export interface ExistingJobExecution {
  output_json: string | null;
}

export function jobExecutionLookupKey(
  job: Pick<JobRecord, 'business_id' | 'type' | 'idempotency_key'>
): string {
  return JSON.stringify([job.business_id, job.type, job.idempotency_key]);
}

/**
 * Prefetch completed execution markers for a bounded claimed-job window.
 * Each tuple is tenant/type/idempotency scoped; no job execution is skipped
 * unless its exact composite key is present in the result.
 */
export async function loadExistingJobExecutions(
  db: Env['DB'],
  jobs: readonly JobRecord[]
): Promise<ReadonlyMap<string, ExistingJobExecution | null>> {
  const uniqueJobs = [...new Map(jobs.map((job) => [jobExecutionLookupKey(job), job])).values()];
  const existing = new Map<string, ExistingJobExecution | null>();
  for (const job of uniqueJobs) existing.set(jobExecutionLookupKey(job), null);

  for (let offset = 0; offset < uniqueJobs.length; offset += 25) {
    const chunk = uniqueJobs.slice(offset, offset + 25);
    const valuesSql = chunk.map(() => '(?, ?, ?)').join(', ');
    const bindings = chunk.flatMap((job) => [job.business_id, job.type, job.idempotency_key]);
    const rows = await db.prepare(
      `WITH requested(business_id, job_type, idempotency_key) AS (VALUES ${valuesSql})
       SELECT e.business_id, e.job_type, e.idempotency_key, e.output_json
       FROM job_executions e
       INNER JOIN requested r
         ON r.business_id = e.business_id
        AND r.job_type = e.job_type
        AND r.idempotency_key = e.idempotency_key`
    ).bind(...bindings).all<{
      business_id: string;
      job_type: string;
      idempotency_key: string;
      output_json: string | null;
    }>();
    for (const row of rows.results || []) {
      existing.set(
        JSON.stringify([row.business_id, row.job_type, row.idempotency_key]),
        { output_json: row.output_json }
      );
    }
  }
  return existing;
}

export async function executeJobIdempotently(opts: {
  env: Env;
  job: JobRecord;
  handlers: ReadonlyMap<JobType, JobHandler>;
  nowIso?: string;
  existingExecutions?: ReadonlyMap<string, ExistingJobExecution | null>;
}): Promise<JobExecutionResult> {
  const { env, job, handlers } = opts;
  const nowIso = opts.nowIso || new Date().toISOString();

  // A scheduler batch may provide an exact-key prefetch; standalone calls retain
  // the original indexed single-row lookup.
  const lookupKey = jobExecutionLookupKey(job);
  const existing = opts.existingExecutions?.has(lookupKey)
    ? opts.existingExecutions.get(lookupKey) || null
    : await env.DB.prepare(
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
