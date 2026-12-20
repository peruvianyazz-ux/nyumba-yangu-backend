import {
  AnalyticsDomainError,
  buildAggregateDeltas,
  validateAndNormalizeForecastInput,
  validateAndNormalizeModelInput,
} from '../../../src/shared/analytics/engine.ts';
import type {
  AnalyticsAggregateEventInput,
  AnalyticsEventLineItem,
  ForecastRecord,
  ModelRegistryRecord,
} from '../../../src/shared/analytics/types.ts';
import type { JobRecord } from '../../../src/shared/jobs/types.ts';
import type { Env } from '../../index.ts';
import {
  buildIdempotencyStatement,
  nextId,
  runBatches,
  type D1Statement,
} from '../_shared/operationsCommon.ts';

export function buildEnqueueAnalyticsAggregateStatement(
  db: Env['DB'],
  event: AnalyticsAggregateEventInput,
  nowIso: string = new Date().toISOString()
): D1Statement | null {
  if (!event.business_id || !event.event_id) return null;
  const idempotencyKey = `agg:${event.event_type}:${event.event_id}`.slice(0, 128);
  const jobId = `job_agg_${event.event_type}_${event.event_id}`
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);

  return db
    .prepare(
      `INSERT OR IGNORE INTO jobs (
        id, business_id, branch_id, type, payload, status, attempts, max_attempts,
        next_run_at, idempotency_key, last_error, created_at, updated_at
      ) VALUES (?, ?, ?, 'analytics_aggregate', ?, 'pending', 0, 5, ?, ?, NULL, ?, ?)`
    )
    .bind(
      jobId,
      event.business_id,
      event.branch_id || 'main',
      JSON.stringify({ event }),
      nowIso,
      idempotencyKey,
      nowIso,
      nowIso
    );
}

export async function enqueueAnalyticsAggregateJob(
  db: Env['DB'],
  event: AnalyticsAggregateEventInput
): Promise<void> {
  const stmt = buildEnqueueAnalyticsAggregateStatement(db, event);
  if (!stmt) return;
  await stmt.run().catch((err) => {
    console.error('[analytics/enqueue] failed to enqueue aggregate job', err);
  });
}

export async function enqueueAnalyticsAggregateJobsBatch(
  db: Env['DB'],
  events: AnalyticsAggregateEventInput[]
): Promise<void> {
  if (events.length === 0) return;
  const nowIso = new Date().toISOString();
  const stmts: D1Statement[] = [];
  for (const event of events) {
    const stmt = buildEnqueueAnalyticsAggregateStatement(db, event, nowIso);
    if (stmt) stmts.push(stmt);
  }
  if (stmts.length === 0) return;
  await runBatches(db, stmts).catch((err) => {
    console.error('[analytics/enqueue] failed to batch enqueue aggregate jobs', err);
  });
}

export async function buildAnalyticsAggregateStatements(
  db: Env['DB'],
  event: AnalyticsAggregateEventInput,
  nowIso: string,
  opts?: { skipAppliedCheck?: boolean }
): Promise<{ alreadyApplied: boolean; statements: D1Statement[] }> {
  if (!opts?.skipAppliedCheck) {
    const existing = await db
      .prepare(
        `SELECT 1 AS ok FROM analytics_applied_events
         WHERE business_id = ? AND event_type = ? AND event_id = ?
         LIMIT 1`
      )
      .bind(event.business_id, event.event_type, event.event_id)
      .first<{ ok: number }>()
      .catch(() => null);

    if (existing) {
      return { alreadyApplied: true, statements: [] };
    }
  }

  const deltas = buildAggregateDeltas(event);
  const stmts: D1Statement[] = [];

  for (const s of deltas.skuDeltas) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO daily_sku_branch_summary (
            business_id, branch_id, business_date, sku_id, sku_name, category,
            qty_sold, qty_returned, qty_restocked, qty_adjusted,
            revenue_minor, cogs_minor, discount_minor, tax_minor, gross_profit_minor,
            tx_count, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, business_date, sku_id) DO UPDATE SET
            sku_name = CASE WHEN excluded.sku_name != '' THEN excluded.sku_name ELSE daily_sku_branch_summary.sku_name END,
            category = CASE WHEN excluded.category != '' THEN excluded.category ELSE daily_sku_branch_summary.category END,
            qty_sold = daily_sku_branch_summary.qty_sold + excluded.qty_sold,
            qty_returned = daily_sku_branch_summary.qty_returned + excluded.qty_returned,
            qty_restocked = daily_sku_branch_summary.qty_restocked + excluded.qty_restocked,
            qty_adjusted = daily_sku_branch_summary.qty_adjusted + excluded.qty_adjusted,
            revenue_minor = daily_sku_branch_summary.revenue_minor + excluded.revenue_minor,
            cogs_minor = daily_sku_branch_summary.cogs_minor + excluded.cogs_minor,
            discount_minor = daily_sku_branch_summary.discount_minor + excluded.discount_minor,
            tax_minor = daily_sku_branch_summary.tax_minor + excluded.tax_minor,
            gross_profit_minor = daily_sku_branch_summary.gross_profit_minor + excluded.gross_profit_minor,
            tx_count = daily_sku_branch_summary.tx_count + excluded.tx_count,
            updated_at = excluded.updated_at`
        )
        .bind(
          s.business_id,
          s.branch_id,
          s.business_date,
          s.sku_id,
          s.sku_name,
          s.category,
          s.qty_sold,
          s.qty_returned,
          s.qty_restocked,
          s.qty_adjusted,
          s.revenue_minor,
          s.cogs_minor,
          s.discount_minor,
          s.tax_minor,
          s.gross_profit_minor,
          s.tx_count,
          nowIso
        )
    );
  }

  for (const c of deltas.categoryDeltas) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO daily_category_summary (
            business_id, branch_id, business_date, category,
            qty_sold, qty_returned, qty_restocked, qty_adjusted,
            revenue_minor, cogs_minor, discount_minor, tax_minor, gross_profit_minor,
            tx_count, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, business_date, category) DO UPDATE SET
            qty_sold = daily_category_summary.qty_sold + excluded.qty_sold,
            qty_returned = daily_category_summary.qty_returned + excluded.qty_returned,
            qty_restocked = daily_category_summary.qty_restocked + excluded.qty_restocked,
            qty_adjusted = daily_category_summary.qty_adjusted + excluded.qty_adjusted,
            revenue_minor = daily_category_summary.revenue_minor + excluded.revenue_minor,
            cogs_minor = daily_category_summary.cogs_minor + excluded.cogs_minor,
            discount_minor = daily_category_summary.discount_minor + excluded.discount_minor,
            tax_minor = daily_category_summary.tax_minor + excluded.tax_minor,
            gross_profit_minor = daily_category_summary.gross_profit_minor + excluded.gross_profit_minor,
            tx_count = daily_category_summary.tx_count + excluded.tx_count,
            updated_at = excluded.updated_at`
        )
        .bind(
          c.business_id,
          c.branch_id,
          c.business_date,
          c.category,
          c.qty_sold,
          c.qty_returned,
          c.qty_restocked,
          c.qty_adjusted,
          c.revenue_minor,
          c.cogs_minor,
          c.discount_minor,
          c.tax_minor,
          c.gross_profit_minor,
          c.tx_count,
          nowIso
        )
    );
  }

  if (deltas.cashDelta) {
    const k = deltas.cashDelta;
    stmts.push(
      db
        .prepare(
          `INSERT INTO daily_cash_summary (
            business_id, branch_id, business_date,
            cash_in_minor, mpesa_in_minor, card_in_minor, bank_in_minor, wallet_in_minor,
            credit_issued_minor, cash_out_minor, mpesa_out_minor, bank_out_minor,
            net_cash_flow_minor, tx_count, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, business_date) DO UPDATE SET
            cash_in_minor = daily_cash_summary.cash_in_minor + excluded.cash_in_minor,
            mpesa_in_minor = daily_cash_summary.mpesa_in_minor + excluded.mpesa_in_minor,
            card_in_minor = daily_cash_summary.card_in_minor + excluded.card_in_minor,
            bank_in_minor = daily_cash_summary.bank_in_minor + excluded.bank_in_minor,
            wallet_in_minor = daily_cash_summary.wallet_in_minor + excluded.wallet_in_minor,
            credit_issued_minor = daily_cash_summary.credit_issued_minor + excluded.credit_issued_minor,
            cash_out_minor = daily_cash_summary.cash_out_minor + excluded.cash_out_minor,
            mpesa_out_minor = daily_cash_summary.mpesa_out_minor + excluded.mpesa_out_minor,
            bank_out_minor = daily_cash_summary.bank_out_minor + excluded.bank_out_minor,
            net_cash_flow_minor = daily_cash_summary.net_cash_flow_minor + excluded.net_cash_flow_minor,
            tx_count = daily_cash_summary.tx_count + excluded.tx_count,
            updated_at = excluded.updated_at`
        )
        .bind(
          k.business_id,
          k.branch_id,
          k.business_date,
          k.cash_in_minor,
          k.mpesa_in_minor,
          k.card_in_minor,
          k.bank_in_minor,
          k.wallet_in_minor,
          k.credit_issued_minor,
          k.cash_out_minor,
          k.mpesa_out_minor,
          k.bank_out_minor,
          k.net_cash_flow_minor,
          k.tx_count,
          nowIso
        )
    );
  }

  stmts.push(
    db
      .prepare(
        `INSERT OR IGNORE INTO analytics_applied_events (
          business_id, event_type, event_id, business_date, applied_at
        ) VALUES (?, ?, ?, ?, ?)`
      )
      .bind(
        event.business_id,
        event.event_type,
        event.event_id,
        event.business_date.slice(0, 10),
        nowIso
      )
  );

  return { alreadyApplied: false, statements: stmts };
}

export async function processAnalyticsAggregateJob(
  env: Env,
  job: JobRecord,
  payload: Record<string, unknown>,
  nowIso: string
): Promise<{ output: Record<string, unknown>; statements: D1Statement[] }> {
  const rawEvent = payload.event;
  if (!rawEvent || typeof rawEvent !== 'object' || Array.isArray(rawEvent)) {
    throw new Error('analytics_aggregate requires payload.event');
  }
  const event = rawEvent as AnalyticsAggregateEventInput;
  if (!event.business_id) {
    event.business_id = job.business_id;
  }
  if (!event.branch_id) {
    event.branch_id = job.branch_id || 'main';
  }
  const res = await buildAnalyticsAggregateStatements(env.DB, event, nowIso);
  return {
    output: {
      handler: 'analytics_aggregate',
      business_id: event.business_id,
      branch_id: event.branch_id,
      event_type: event.event_type,
      event_id: event.event_id,
      already_applied: res.alreadyApplied,
      statements_count: res.statements.length,
      processed_at: nowIso,
    },
    statements: res.statements,
  };
}

export async function applyPendingAnalyticsForBusiness(
  db: Env['DB'],
  opts: {
    businessId: string;
    fromDate: string;
    toDate: string;
    nowIso: string;
  }
): Promise<{ jobs_processed: number; events_backfilled: number }> {
  let jobsProcessed = 0;
  let eventsBackfilled = 0;

  // 1. Drain up to 15 pending analytics_aggregate jobs for this business immediately
  const pendingJobsRes = await db
    .prepare(
      `SELECT * FROM jobs
       WHERE business_id = ? AND type = 'analytics_aggregate' AND status IN ('pending', 'failed')
       ORDER BY created_at ASC
       LIMIT 15`
    )
    .bind(opts.businessId)
    .all<JobRecord>()
    .catch(() => ({ results: [] as JobRecord[] }));

  const pendingJobs = pendingJobsRes.results || [];
  const pendingEvents: AnalyticsAggregateEventInput[] = [];
  for (const job of pendingJobs) {
    try {
      const parsed = JSON.parse(job.payload) as { event?: AnalyticsAggregateEventInput };
      if (
        parsed?.event?.business_id === opts.businessId &&
        parsed.event.event_type &&
        parsed.event.event_id
      ) {
        pendingEvents.push(parsed.event);
      }
    } catch {
      // Malformed jobs retain the existing per-job failure isolation below.
    }
  }

  // One exact composite lookup replaces up to 15 per-job marker reads. Keep the
  // per-job writes isolated, and only mark a duplicate key processed after its
  // preceding job batch succeeds.
  const eventKey = (event: AnalyticsAggregateEventInput) =>
    JSON.stringify([event.business_id, event.event_type, event.event_id]);
  const processedEventKeys = new Set<string>();
  let appliedMarkerPrefetchSucceeded = false;
  const uniquePendingEvents = [
    ...new Map(pendingEvents.map((event) => [eventKey(event), event])).values(),
  ];
  if (uniquePendingEvents.length > 0) {
    const markerWhere = uniquePendingEvents
      .map(() => '(business_id = ? AND event_type = ? AND event_id = ?)')
      .join(' OR ');
    const markerBindings = uniquePendingEvents.flatMap((event) => [
      event.business_id,
      event.event_type,
      event.event_id,
    ]);
    try {
      const applied = await db
        .prepare(
          `SELECT business_id, event_type, event_id
           FROM analytics_applied_events
           WHERE business_id = ? AND (${markerWhere})`
        )
        .bind(opts.businessId, ...markerBindings)
        .all<{ business_id: string; event_type: string; event_id: string }>();
      for (const row of applied.results || []) {
        processedEventKeys.add(
          eventKey({
            business_id: row.business_id,
            event_type: row.event_type as AnalyticsAggregateEventInput['event_type'],
            event_id: row.event_id,
            branch_id: '',
            business_date: '',
          })
        );
      }
      appliedMarkerPrefetchSucceeded = true;
    } catch {
      // Preserve the existing per-job marker lookup fallback on bulk-read failure.
    }
  }

  for (const job of pendingJobs) {
    try {
      const parsed = JSON.parse(job.payload) as { event?: AnalyticsAggregateEventInput };
      if (!parsed?.event) continue;
      const hasExactEventKey = Boolean(
        parsed.event.business_id === opts.businessId &&
          parsed.event.event_type &&
          parsed.event.event_id
      );
      const usePrefetchedMarkers = appliedMarkerPrefetchSucceeded && hasExactEventKey;
      const key = eventKey(parsed.event);
      const alreadyApplied = usePrefetchedMarkers && processedEventKeys.has(key);
      const built = alreadyApplied
        ? { alreadyApplied: true, statements: [] as D1Statement[] }
        : await buildAnalyticsAggregateStatements(
            db,
            parsed.event,
            opts.nowIso,
            usePrefetchedMarkers ? { skipAppliedCheck: true } : undefined
          );
      const stmts: D1Statement[] = [
        ...built.statements,
        db
          .prepare(
            `INSERT OR IGNORE INTO job_executions (
              business_id, job_type, idempotency_key, job_id, status, output_json, executed_at
            ) VALUES (?, ?, ?, ?, 'completed', ?, ?)`
          )
          .bind(
            job.business_id,
            job.type,
            job.idempotency_key,
            job.id,
            JSON.stringify({ already_applied: built.alreadyApplied, refreshed: true }),
            opts.nowIso
          ),
        db
          .prepare(
            `UPDATE jobs
             SET status = 'completed', completed_at = ?, updated_at = ?, last_error = NULL
             WHERE id = ?`
          )
          .bind(opts.nowIso, opts.nowIso, job.id),
      ];
      await runBatches(db, stmts);
      if (usePrefetchedMarkers) processedEventKeys.add(key);
      jobsProcessed += 1;
    } catch {
      // Leave failed job for retry/cron
    }
  }

  // 2. Bounded incremental backfill (max 40 un-applied events per source) within date range
  const [unappliedOrders, unappliedSales, unappliedMovements] = await Promise.all([
    db
      .prepare(
        `SELECT o.id, o.branch_id, o.order_date, o.payment_method, o.total_minor, o.cash_settled_minor, o.tax_minor
         FROM commerce_orders o
         WHERE o.business_id = ?
           AND o.order_date BETWEEN ? AND ?
           AND NOT EXISTS (
             SELECT 1 FROM analytics_applied_events ae
             WHERE ae.business_id = o.business_id
               AND ae.event_type = 'COMMERCE_ORDER_POSTED'
               AND ae.event_id = o.id
           )
         ORDER BY o.order_date DESC
         LIMIT 30`
      )
      .bind(opts.businessId, opts.fromDate, opts.toDate)
      .all<{
        id: string;
        branch_id: string;
        order_date: string;
        payment_method: string;
        total_minor: number;
        cash_settled_minor: number;
        tax_minor: number;
      }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT s.id, s.branch_id, s.sale_date, s.payment_method,
                s.cash_amount_minor, s.mpesa_amount_minor, s.card_amount_minor,
                s.wallet_amount_minor, s.bank_amount_minor, s.total_minor, s.tax_amount_minor
         FROM vendor_sales s
         WHERE s.business_id = ?
           AND s.deleted_at IS NULL
           AND s.sale_date BETWEEN ? AND ?
           AND NOT EXISTS (
             SELECT 1 FROM analytics_applied_events ae
             WHERE ae.business_id = s.business_id
               AND ae.event_type = 'SALE_POSTED'
               AND ae.event_id = s.id
           )
         ORDER BY s.sale_date DESC
         LIMIT 30`
      )
      .bind(opts.businessId, opts.fromDate, opts.toDate)
      .all<{
        id: string;
        branch_id: string;
        sale_date: string;
        payment_method: string;
        cash_amount_minor: number;
        mpesa_amount_minor: number;
        card_amount_minor: number;
        wallet_amount_minor: number;
        bank_amount_minor: number;
        total_minor: number;
        tax_amount_minor: number;
      }>()
      .catch(() => ({ results: [] })),
    db
      .prepare(
        `SELECT m.id, m.branch_id, m.movement_date, m.sku_id, m.category, m.movement_type,
                m.qty_delta, m.total_cost_minor
         FROM inventory_movements m
         WHERE m.business_id = ?
           AND m.movement_date BETWEEN ? AND ?
           AND NOT EXISTS (
             SELECT 1 FROM analytics_applied_events ae
             WHERE ae.business_id = m.business_id
               AND ae.event_type = 'INVENTORY_MOVEMENT_POSTED'
               AND ae.event_id = m.id
           )
         ORDER BY m.movement_date DESC
         LIMIT 40`
      )
      .bind(opts.businessId, opts.fromDate, opts.toDate)
      .all<{
        id: string;
        branch_id: string;
        movement_date: string;
        sku_id: string;
        category: string;
        movement_type: string;
        qty_delta: number;
        total_cost_minor: number;
      }>()
      .catch(() => ({ results: [] })),
  ]);

  const batchStmts: D1Statement[] = [];
  const seenEventKeys = new Set<string>();
  const ANALYTICS_IN_CHUNK_SIZE = 50;

  type OrderLineBackfillRow = {
    order_id: string;
    sku_id: string;
    sku_name: string;
    category: string;
    qty: number;
    total_minor: number;
    cogs_minor: number;
    discount_minor: number;
    tax_minor: number;
    margin_minor: number;
  };
  type SaleLineBackfillRow = {
    sale_id: string;
    sku_id: string;
    sku_name: string;
    category: string;
    qty: number;
    total_minor: number;
    cogs_minor: number;
    discount_amount_minor: number;
    tax_amount_minor: number;
    profit_minor: number;
  };

  const orderRows = unappliedOrders.results || [];
  const saleRows = unappliedSales.results || [];
  const orderIds = Array.from(new Set(orderRows.map((o) => o.id).filter(Boolean)));
  const saleIds = Array.from(new Set(saleRows.map((s) => s.id).filter(Boolean)));

  const orderLinesByOrderId = new Map<string, OrderLineBackfillRow[]>();
  const saleLinesBySaleId = new Map<string, SaleLineBackfillRow[]>();

  await Promise.all([
    (async () => {
      for (let i = 0; i < orderIds.length; i += ANALYTICS_IN_CHUNK_SIZE) {
        const chunk = orderIds.slice(i, i + ANALYTICS_IN_CHUNK_SIZE);
        const placeholders = chunk.map(() => '?').join(', ');
        const linesRes = await db
          .prepare(
            `SELECT order_id, sku_id, sku_name, category, qty, total_minor, cogs_minor,
                    (tier_discount_minor + promo_discount_minor) AS discount_minor, tax_minor, margin_minor
             FROM commerce_order_lines
             WHERE business_id = ? AND order_id IN (${placeholders})`
          )
          .bind(opts.businessId, ...chunk)
          .all<OrderLineBackfillRow>()
          .catch(() => ({ results: [] as OrderLineBackfillRow[] }));
        for (const ln of linesRes.results || []) {
          const arr = orderLinesByOrderId.get(ln.order_id);
          if (arr) {
            if (arr.length < 50) arr.push(ln);
          } else {
            orderLinesByOrderId.set(ln.order_id, [ln]);
          }
        }
      }
    })(),
    (async () => {
      for (let i = 0; i < saleIds.length; i += ANALYTICS_IN_CHUNK_SIZE) {
        const chunk = saleIds.slice(i, i + ANALYTICS_IN_CHUNK_SIZE);
        const placeholders = chunk.map(() => '?').join(', ');
        const linesRes = await db
          .prepare(
            `SELECT l.sale_id, l.sku_id, l.sku_name, COALESCE(k.category, 'General') AS category,
                    l.qty, l.total_minor, (l.cost_price_minor * l.qty) AS cogs_minor,
                    l.discount_amount_minor, l.tax_amount_minor, l.profit_minor
             FROM vendor_sale_lines l
             LEFT JOIN vendor_skus k ON k.business_id = l.business_id AND k.id = l.sku_id
             WHERE l.business_id = ? AND l.sale_id IN (${placeholders}) AND l.deleted_at IS NULL`
          )
          .bind(opts.businessId, ...chunk)
          .all<SaleLineBackfillRow>()
          .catch(() => ({ results: [] as SaleLineBackfillRow[] }));
        for (const ln of linesRes.results || []) {
          const arr = saleLinesBySaleId.get(ln.sale_id);
          if (arr) {
            if (arr.length < 50) arr.push(ln);
          } else {
            saleLinesBySaleId.set(ln.sale_id, [ln]);
          }
        }
      }
    })(),
  ]);

  for (const ord of orderRows) {
    const key = `COMMERCE_ORDER_POSTED:${ord.id}`;
    if (seenEventKeys.has(key)) continue;
    seenEventKeys.add(key);

    const ordLines = orderLinesByOrderId.get(ord.id) || [];
    const settled = Math.max(0, Number(ord.cash_settled_minor || ord.total_minor || 0));
    const method = String(ord.payment_method || 'cash').toLowerCase();
    const event: AnalyticsAggregateEventInput = {
      event_type: 'COMMERCE_ORDER_POSTED',
      event_id: ord.id,
      business_id: opts.businessId,
      branch_id: ord.branch_id || 'main',
      business_date: ord.order_date,
      lines: ordLines.map((ln) => ({
        sku_id: ln.sku_id,
        sku_name: ln.sku_name,
        category: ln.category,
        qty: Number(ln.qty || 0),
        revenue_minor: Number(ln.total_minor || 0),
        cogs_minor: Number(ln.cogs_minor || 0),
        discount_minor: Number(ln.discount_minor || 0),
        tax_minor: Number(ln.tax_minor || 0),
        gross_profit_minor: Number(ln.margin_minor || 0),
      })),
      cash: {
        cash_in_minor: method === 'cash' ? settled : 0,
        mpesa_in_minor: method === 'mpesa' ? settled : 0,
        card_in_minor: method === 'card' ? settled : 0,
        bank_in_minor: method === 'bank' ? settled : 0,
        wallet_in_minor: method === 'wallet' ? settled : 0,
        credit_issued_minor: method === 'credit' ? Number(ord.total_minor || 0) : 0,
      },
    };
    const built = await buildAnalyticsAggregateStatements(db, event, opts.nowIso, {
      skipAppliedCheck: true,
    });
    if (!built.alreadyApplied) {
      batchStmts.push(...built.statements);
      eventsBackfilled += 1;
    }
  }

  for (const s of saleRows) {
    const key = `SALE_POSTED:${s.id}`;
    if (seenEventKeys.has(key)) continue;
    seenEventKeys.add(key);

    const saleLines = saleLinesBySaleId.get(s.id) || [];
    const totalMinor = Math.max(0, Number(s.total_minor || 0));
    const method = String(s.payment_method || 'cash').toLowerCase();
    const cashSum =
      Number(s.cash_amount_minor || 0) +
      Number(s.mpesa_amount_minor || 0) +
      Number(s.card_amount_minor || 0) +
      Number(s.wallet_amount_minor || 0) +
      Number(s.bank_amount_minor || 0);

    const event: AnalyticsAggregateEventInput = {
      event_type: 'SALE_POSTED',
      event_id: s.id,
      business_id: opts.businessId,
      branch_id: s.branch_id || 'main',
      business_date: s.sale_date,
      lines: saleLines.map((ln) => ({
        sku_id: ln.sku_id,
        sku_name: ln.sku_name,
        category: ln.category,
        qty: Number(ln.qty || 0),
        revenue_minor: Number(ln.total_minor || 0),
        cogs_minor: Math.round(Number(ln.cogs_minor || 0)),
        discount_minor: Number(ln.discount_amount_minor || 0),
        tax_minor: Number(ln.tax_amount_minor || 0),
        gross_profit_minor: Number(ln.profit_minor || 0),
      })),
      cash:
        cashSum > 0
          ? {
              cash_in_minor: Number(s.cash_amount_minor || 0),
              mpesa_in_minor: Number(s.mpesa_amount_minor || 0),
              card_in_minor: Number(s.card_amount_minor || 0),
              wallet_in_minor: Number(s.wallet_amount_minor || 0),
              bank_in_minor: Number(s.bank_amount_minor || 0),
              credit_issued_minor: method === 'credit' ? totalMinor : 0,
            }
          : {
              cash_in_minor: method === 'cash' ? totalMinor : 0,
              mpesa_in_minor: method === 'mpesa' ? totalMinor : 0,
              card_in_minor: method === 'card' ? totalMinor : 0,
              wallet_in_minor: method === 'wallet' ? totalMinor : 0,
              bank_in_minor: method === 'bank' ? totalMinor : 0,
              credit_issued_minor: method === 'credit' ? totalMinor : 0,
            },
    };
    const built = await buildAnalyticsAggregateStatements(db, event, opts.nowIso, {
      skipAppliedCheck: true,
    });
    if (!built.alreadyApplied) {
      batchStmts.push(...built.statements);
      eventsBackfilled += 1;
    }
  }

  for (const m of unappliedMovements.results || []) {
    const key = `INVENTORY_MOVEMENT_POSTED:${m.id}`;
    if (seenEventKeys.has(key)) continue;
    seenEventKeys.add(key);

    const qtyDelta = Number(m.qty_delta || 0);
    const mvType = String(m.movement_type || '').toUpperCase();
    const line: AnalyticsEventLineItem = {
      sku_id: m.sku_id,
      category: m.category || 'General',
      qty: 0,
      restocked_qty: mvType === 'RECEIPT' || mvType === 'TRANSFER_IN' ? Math.max(0, qtyDelta) : 0,
      adjusted_qty:
        mvType === 'ADJUSTMENT' || mvType === 'ISSUE' || mvType === 'TRANSFER_OUT' ? qtyDelta : 0,
    };
    const event: AnalyticsAggregateEventInput = {
      event_type: 'INVENTORY_MOVEMENT_POSTED',
      event_id: m.id,
      business_id: opts.businessId,
      branch_id: m.branch_id || 'main',
      business_date: m.movement_date,
      lines: [line],
      tx_count_delta: 0,
    };
    const built = await buildAnalyticsAggregateStatements(db, event, opts.nowIso, {
      skipAppliedCheck: true,
    });
    if (!built.alreadyApplied) {
      batchStmts.push(...built.statements);
      eventsBackfilled += 1;
    }
  }

  if (batchStmts.length > 0) {
    await runBatches(db, batchStmts);
  }

  return { jobs_processed: jobsProcessed, events_backfilled: eventsBackfilled };
}

export const MAX_FORECAST_INGEST_BATCH = 250;

export async function ingestForecastsAndModel(
  db: Env['DB'],
  opts: {
    businessId: string;
    defaultBranchId?: string | null;
    actorUid: string;
    modelRaw?: Record<string, unknown> | null;
    forecastsRaw: unknown[];
    idempotencyKey?: string;
    nowIso: string;
  }
): Promise<{
  ok: true;
  business_id: string;
  model: ModelRegistryRecord | null;
  ingested_count: number;
  forecasts: ForecastRecord[];
}> {
  if (opts.forecastsRaw.length > MAX_FORECAST_INGEST_BATCH) {
    throw new AnalyticsDomainError(
      400,
      'BATCH_TOO_LARGE',
      `Maximum ${MAX_FORECAST_INGEST_BATCH} forecasts per ingest call.`
    );
  }

  const stmts: D1Statement[] = [];
  let savedModel: ModelRegistryRecord | null = null;

  if (opts.modelRaw && typeof opts.modelRaw === 'object') {
    const normModel = validateAndNormalizeModelInput(opts.modelRaw, opts.businessId);
    const modelPk = `mdl_${normModel.business_id}_${normModel.model_id}_${normModel.version}`
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 96);

    savedModel = {
      id: modelPk,
      business_id: normModel.business_id,
      model_id: normModel.model_id,
      version: normModel.version,
      trained_on_start: normModel.trained_on_start,
      trained_on_end: normModel.trained_on_end,
      parameters_json: normModel.parameters_json,
      validation_metrics_json: normModel.validation_metrics_json,
      status: normModel.status,
      created_by: opts.actorUid,
      created_at: opts.nowIso,
    };

    stmts.push(
      db
        .prepare(
          `INSERT INTO model_registry (
            id, business_id, model_id, version, trained_on_start, trained_on_end,
            parameters_json, validation_metrics_json, status, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, model_id, version) DO UPDATE SET
            trained_on_start = excluded.trained_on_start,
            trained_on_end = excluded.trained_on_end,
            parameters_json = excluded.parameters_json,
            validation_metrics_json = excluded.validation_metrics_json,
            status = excluded.status,
            created_by = excluded.created_by`
        )
        .bind(
          savedModel.id,
          savedModel.business_id,
          savedModel.model_id,
          savedModel.version,
          savedModel.trained_on_start,
          savedModel.trained_on_end,
          savedModel.parameters_json,
          savedModel.validation_metrics_json,
          savedModel.status,
          savedModel.created_by,
          savedModel.created_at
        )
    );
  }

  type ForecastGroup = {
    branch_id: string;
    entity_type: string;
    entity_id: string;
    granularity: string;
    model_version: string;
  };
  const normalizedForecasts: ForecastRecord[] = opts.forecastsRaw.map((raw, i) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new AnalyticsDomainError(
        400,
        'INVALID_FORECAST_ROW',
        `Forecast row at index ${i} must be an object.`
      );
    }
    return {
      id: nextId('fcst'),
      ...validateAndNormalizeForecastInput(raw as Record<string, unknown>, {
        businessId: opts.businessId,
        defaultBranchId: opts.defaultBranchId,
        defaultModelId: savedModel?.model_id,
        defaultModelVersion: savedModel?.version,
        nowIso: opts.nowIso,
      }),
    };
  });

  const groupKey = (row: Omit<ForecastGroup, 'granularity'> & { granularity?: string }) =>
    JSON.stringify([
      row.branch_id,
      row.entity_type,
      row.entity_id,
      row.granularity,
      row.model_version,
    ]);
  const groupedIncoming = new Map<string, ForecastRecord[]>();
  for (const forecast of normalizedForecasts) {
    const key = groupKey(forecast);
    const rows = groupedIncoming.get(key);
    if (rows) rows.push(forecast);
    else groupedIncoming.set(key, [forecast]);
  }

  const groups = Array.from(groupedIncoming.values()).map((rows) => rows[0]);
  const storedMaxByGroup = new Map<string, number>();
  // Keep the composite lookup below the SQLite/D1 bind-variable ceiling.
  for (let offset = 0; offset < groups.length; offset += 19) {
    const chunk = groups.slice(offset, offset + 19);
    const groupClauses = chunk.map(() =>
      '(branch_id = ? AND entity_type = ? AND entity_id = ? AND granularity = ? AND model_version = ?)'
    );
    const groupBindings = chunk.flatMap((row) => [
      row.branch_id,
      row.entity_type,
      row.entity_id,
      row.granularity,
      row.model_version,
    ]);
    const existing = await db
      .prepare(
        `SELECT branch_id, entity_type, entity_id, granularity, model_version, MAX(horizon) AS max_horizon
         FROM forecasts
         WHERE business_id = ? AND (${groupClauses.join(' OR ')})
         GROUP BY branch_id, entity_type, entity_id, granularity, model_version`
      )
      .bind(opts.businessId, ...groupBindings)
      .all<ForecastGroup & { max_horizon: number }>();
    for (const row of existing.results || []) {
      storedMaxByGroup.set(groupKey(row), Number(row.max_horizon));
    }
  }

  const savedForecasts: ForecastRecord[] = [];
  for (const [key, rows] of groupedIncoming) {
    const incomingMax = Math.max(...rows.map((row) => row.horizon));
    const storedMax = storedMaxByGroup.get(key) || 0;
    if (incomingMax < storedMax) continue;

    const longestRows = rows.filter((row) => row.horizon === incomingMax);
    for (const norm of longestRows) {
      savedForecasts.push(norm);
      stmts.push(
        db
          .prepare(
            `INSERT INTO forecasts (
              id, business_id, branch_id, entity_type, entity_id, granularity, horizon,
              forecast_date, p10, p50, p90, model_id, model_version,
              selected_model, backtest_mape, backtest_wape, stockout_days_corrected, generated_at
            )
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE NOT EXISTS (
              SELECT 1 FROM forecasts existing
              WHERE existing.business_id = ?
                AND existing.branch_id = ?
                AND existing.entity_type = ?
                AND existing.entity_id = ?
                AND existing.granularity = ?
                AND existing.model_version = ?
                AND existing.horizon > ?
            )
            ON CONFLICT(business_id, branch_id, entity_type, entity_id, granularity, horizon, forecast_date, model_version)
            DO UPDATE SET
              p10 = excluded.p10,
              p50 = excluded.p50,
              p90 = excluded.p90,
              model_id = excluded.model_id,
              selected_model = excluded.selected_model,
              backtest_mape = excluded.backtest_mape,
              backtest_wape = excluded.backtest_wape,
              stockout_days_corrected = excluded.stockout_days_corrected,
              generated_at = excluded.generated_at`
          )
          .bind(
            norm.id,
            norm.business_id,
            norm.branch_id,
            norm.entity_type,
            norm.entity_id,
            norm.granularity,
            norm.horizon,
            norm.forecast_date,
            norm.p10,
            norm.p50,
            norm.p90,
            norm.model_id,
            norm.model_version,
            norm.selected_model,
            norm.backtest_mape,
            norm.backtest_wape,
            norm.stockout_days_corrected,
            norm.generated_at,
            norm.business_id,
            norm.branch_id,
            norm.entity_type,
            norm.entity_id,
            norm.granularity,
            norm.model_version,
            norm.horizon
          )
      );
    }
  }

  // Delete shorter rows only after longest-horizon upserts. The insert guard above
  // also prevents a concurrent shorter ingest from recreating rows after an upgrade.
  for (const [key, rows] of groupedIncoming) {
    const incomingMax = Math.max(...rows.map((row) => row.horizon));
    const storedMax = storedMaxByGroup.get(key) || 0;
    if (incomingMax <= storedMax) continue;
    const group = rows[0];
    stmts.push(
      db
        .prepare(
          `DELETE FROM forecasts
           WHERE business_id = ? AND branch_id = ? AND entity_type = ?
             AND entity_id = ? AND granularity = ? AND model_version = ?
             AND horizon < ?`
        )
        .bind(
          opts.businessId,
          group.branch_id,
          group.entity_type,
          group.entity_id,
          group.granularity,
          group.model_version,
          incomingMax
        )
    );
  }

  const retentionCutoff = new Date(
    Date.parse(opts.nowIso) - 14 * 86_400_000
  ).toISOString();
  stmts.push(
    db
      .prepare(
        `DELETE FROM forecasts
         WHERE business_id = ?
           AND id IN (
             SELECT id FROM forecasts
             WHERE business_id = ? AND generated_at < ?
           )`
      )
      .bind(opts.businessId, opts.businessId, retentionCutoff)
  );

  const result = {
    ok: true as const,
    business_id: opts.businessId,
    model: savedModel,
    ingested_count: savedForecasts.length,
    forecasts: savedForecasts,
  };

  if (opts.idempotencyKey) {
    stmts.push(
      buildIdempotencyStatement(
        db,
        opts.businessId,
        opts.idempotencyKey,
        'forecasts',
        savedModel?.id || savedForecasts[0]?.id || 'batch',
        result,
        opts.nowIso
      )
    );
  }

  await runBatches(db, stmts);
  return result;
}
