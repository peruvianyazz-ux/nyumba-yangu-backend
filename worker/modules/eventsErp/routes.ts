import {
  buildEventExpenseJournal,
  buildEventExpenseSettlementJournal,
  buildPromoCampaignSpendJournal,
  buildQrTicketPayload,
  buildSponsorCollectionJournal,
  buildSponsorPledgeJournal,
  buildTicketOrderDeferredJournal,
  buildTicketRefundJournal,
  buildVendorContractBillJournal,
  buildVendorSettlementJournal,
  computeTicketOrderPricingMinor,
  evaluateOfflineQrCheckIns,
  evaluateTicketSaleWindow,
  EventsErpDomainError,
  resolveEffectiveEventPolicy,
} from '../../../src/shared/eventsErp/engine.ts';
import type {
  ErpEventRecord,
  ErpEventStatus,
  EventBudgetLineRecord,
  EventDeferredScheduleSummary,
  EventExpensePaymentStatus,
  EventExpenseRecord,
  EventExpenseStage,
  EventGuestRecord,
  EventGuestRsvpStatus,
  EventGuestType,
  EventPaymentMethod,
  EventPolicyRuleKey,
  EventPolicyRuleRecord,
  EventPromoCampaignRecord,
  EventQrTicketRecord,
  EventRefundRecord,
  EventSponsorRecord,
  EventTicketCategoryRecord,
  EventTicketOrderRecord,
  EventVendorRecord,
  OfflineCheckInScanItem,
} from '../../../src/shared/eventsErp/types.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import type { Env } from '../../index.ts';
import { releaseDueAccountingSchedules } from '../accountingClose/routes.ts';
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

function handleDomainError(err: unknown): never {
  if (err instanceof EventsErpDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

const EVENTS_BRANCH_TABLES = new Set([
  'event_policy_rules', 'erp_events', 'event_ticket_categories', 'event_ticket_orders',
  'event_qr_tickets', 'event_guests', 'event_sponsors', 'event_vendors',
  'event_budget_lines', 'event_expenses', 'event_refunds', 'event_promo_campaigns',
]);

const EVENTS_PARENT_LINKS: Record<string, Array<[string, string, string]>> = {
  event_ticket_categories: [['erp_events', 'event_id', 'Event']],
  event_ticket_orders: [
    ['erp_events', 'event_id', 'Event'],
    ['event_ticket_categories', 'category_id', 'Ticket category'],
    ['event_promo_campaigns', 'promo_campaign_id', 'Promotion campaign'],
  ],
  event_qr_tickets: [
    ['erp_events', 'event_id', 'Event'],
    ['event_ticket_categories', 'category_id', 'Ticket category'],
    ['event_ticket_orders', 'order_id', 'Ticket order'],
  ],
  event_guests: [
    ['erp_events', 'event_id', 'Event'],
    ['event_qr_tickets', 'ticket_id', 'QR ticket'],
  ],
  event_sponsors: [
    ['erp_events', 'event_id', 'Event'],
    ['event_promo_campaigns', 'promo_campaign_id', 'Promotion campaign'],
  ],
  event_vendors: [['erp_events', 'event_id', 'Event']],
  event_budget_lines: [['erp_events', 'event_id', 'Event']],
  event_expenses: [
    ['erp_events', 'event_id', 'Event'],
    ['event_budget_lines', 'budget_line_id', 'Budget line'],
    ['event_vendors', 'vendor_id', 'Vendor'],
  ],
  event_refunds: [
    ['erp_events', 'event_id', 'Event'],
    ['event_ticket_orders', 'order_id', 'Ticket order'],
    ['event_qr_tickets', 'ticket_id', 'QR ticket'],
  ],
  event_promo_campaigns: [['erp_events', 'event_id', 'Event']],
};

async function assertEventsResourceBranch(
  db: Env['DB'],
  businessId: string,
  table: string,
  resourceId: string | null | undefined,
  branchId: string,
  label: string,
  visited = new Set<string>(),
  mustExist = false
): Promise<void> {
  if (!resourceId) return;
  if (!EVENTS_BRANCH_TABLES.has(table)) {
    throw new GuardError(500, 'INVALID_RESOURCE_TABLE', 'Unsupported Events ERP resource table.');
  }
  const visitKey = `${table}:${resourceId}`;
  if (visited.has(visitKey)) return;
  visited.add(visitKey);
  const row = await db
    .prepare(`SELECT * FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, resourceId)
    .first<Record<string, unknown>>();
  if (!row) {
    if (mustExist) throw new GuardError(404, 'RESOURCE_NOT_FOUND', `${label} not found.`);
    return;
  }
  if (String(row.branch_id || 'main') !== branchId) {
    throw new GuardError(403, 'FORBIDDEN', `${label} belongs to another branch.`);
  }
  for (const [parentTable, parentColumn, parentLabel] of EVENTS_PARENT_LINKS[table] || []) {
    const parentId = typeof row[parentColumn] === 'string' ? String(row[parentColumn]) : '';
    if (parentId) {
      await assertEventsResourceBranch(
        db, businessId, parentTable, parentId, branchId, parentLabel, visited, true
      );
    }
  }
}

function resolveEventsBranchId(
  ctx: Parameters<typeof resolveBranchId>[0],
  storedBranchId: string,
  requestedBranchId?: unknown
): string {
  const resolved = resolveBranchId(ctx, requestedBranchId || storedBranchId);
  if (resolved !== storedBranchId) {
    throw new GuardError(403, 'FORBIDDEN', 'Event resource belongs to another branch.');
  }
  return resolved;
}

async function getEventsResourceBranchId(
  db: Env['DB'],
  businessId: string,
  table: string,
  resourceId: string,
  label: string
): Promise<string> {
  if (!EVENTS_BRANCH_TABLES.has(table)) {
    throw new GuardError(500, 'INVALID_RESOURCE_TABLE', 'Unsupported Events ERP resource table.');
  }
  const row = await db
    .prepare(`SELECT branch_id FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, resourceId)
    .first<{ branch_id: string | null }>();
  if (!row) throw new GuardError(404, 'RESOURCE_NOT_FOUND', `${label} not found.`);
  return String(row.branch_id || 'main');
}

async function resolveEventsEventBranchId(
  db: Env['DB'],
  ctx: Parameters<typeof resolveBranchId>[0],
  businessId: string,
  eventId: string,
  requestedBranchId?: unknown
): Promise<string> {
  const storedBranchId = await getEventsResourceBranchId(db, businessId, 'erp_events', eventId, 'Event');
  return resolveEventsBranchId(ctx, storedBranchId, requestedBranchId);
}

function scopeEventsIdempotencyKey(branchId: string, operation: string, key: string): string {
  return `events-erp:${branchId}:${operation}:${key}`;
}

async function assertConsumerEventOwnership(
  db: Env['DB'],
  ownerUid: string,
  consumerEventId: string | null | undefined
): Promise<void> {
  if (!consumerEventId) return;
  const row = await db.prepare('SELECT id FROM events WHERE owner_uid = ? AND id = ? LIMIT 1')
    .bind(ownerUid, consumerEventId)
    .first<{ id: string }>();
  if (!row) throw new GuardError(404, 'CONSUMER_EVENT_NOT_FOUND', 'Linked consumer event not found.');
}

const VALID_PAYMENT_METHODS: ReadonlySet<string> = new Set(['cash', 'mpesa', 'bank', 'credit']);
function parsePaymentMethod(val: unknown, fallback: EventPaymentMethod = 'mpesa'): EventPaymentMethod {
  const s = String(val || fallback).trim().toLowerCase();
  return VALID_PAYMENT_METHODS.has(s) ? (s as EventPaymentMethod) : fallback;
}

const VALID_EVENT_STATUSES: ReadonlySet<ErpEventStatus> = new Set([
  'DRAFT',
  'PUBLISHED',
  'ON_SALE',
  'CHECKIN_OPEN',
  'COMPLETED',
  'CANCELLED',
]);

const VALID_POLICY_KEYS: ReadonlySet<EventPolicyRuleKey> = new Set([
  'DEFAULT_TICKET_TAX_TY_CD',
  'DEFAULT_EXPENSE_TAX_TY_CD',
  'DEFAULT_REFUND_FEE_BPS',
  'REFUND_CUTOFF_HOURS_BEFORE_EVENT',
  'SPONSOR_REVENUE_DEFER_UNTIL_EVENT',
  'TICKET_DEFER_ACCOUNT_CODE',
]);

const VALID_GUEST_TYPES: ReadonlySet<EventGuestType> = new Set([
  'VIP',
  'MEDIA',
  'SPEAKER',
  'SPONSOR_GUEST',
  'COMP',
  'TICKET_HOLDER',
]);

const VALID_RSVP_STATUSES: ReadonlySet<EventGuestRsvpStatus> = new Set([
  'INVITED',
  'CONFIRMED',
  'DECLINED',
  'WAITLIST',
]);

async function ensureEventCoaAccounts(db: Env['DB'], businessId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['2300', 'Unearned / Deferred Revenue', 'LIABILITY', 'CREDIT', '2290', 'deferred_revenue'],
    ['2310', 'Advance Event Deposits & Tickets Held', 'LIABILITY', 'CREDIT', '2300', 'security_deposits'],
    ['4026', 'Event Sponsorship Revenue', 'REVENUE', 'CREDIT', '4020', 'sponsorship_revenue'],
    ['4030', 'Sales Returns & KRA Credit Notes', 'REVENUE', 'DEBIT', '4005', 'contra_revenue'],
    ['5225', 'Venue Hire, Sound & Production Costs', 'EXPENSE', 'DEBIT', '5200', 'event_production'],
    ['5230', 'Event Marketing & Promotion Expense', 'EXPENSE', 'DEBIT', '5200', 'operating_expense'],
  ];
  await runBatches(
    db,
    accts.map(([code, name, acctType, side, parentCode, subtype]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO coa_accounts (
            business_id, account_code, name, account_type, normal_side, normal_balance,
            parent_code, level, subtype, vertical_tag, is_system, active, is_postable, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 3, ?, 'events', 1, 1, 1, ?, ?)`
        )
        .bind(businessId, code, name, acctType, side, side, parentCode, subtype, nowIso, nowIso)
    )
  ).catch(() => undefined);
}

async function ensureEventPolicySeeds(
  db: Env['DB'],
  businessId: string,
  actorUid: string,
  branchId?: string
): Promise<EventPolicyRuleRecord[]> {
  const existing = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, text_value, unit,
              effective_from, effective_to, verification_status, notes, created_by, created_at, updated_at
       FROM event_policy_rules
       WHERE business_id = ?${branchId ? " AND branch_id IN (?, 'main')" : ''}
       ORDER BY effective_from DESC
       LIMIT 60`
    )
    .bind(...(branchId ? [businessId, branchId] : [businessId]))
    .all<EventPolicyRuleRecord>()
    .catch(() => ({ results: [] as EventPolicyRuleRecord[] }));

  if ((existing.results || []).length > 0) {
    return existing.results || [];
  }

  const nowIso = new Date().toISOString();
  const defaults: Array<[string, EventPolicyRuleKey, number, string | null, string, string]> = [
    [`${businessId}_evt_tkt_tax`, 'DEFAULT_TICKET_TAX_TY_CD', 0, 'B', 'tax_ty_cd', 'Default KRA tax code on ticket categories (resolves tax_rate_rules; verify exemptions) (NEEDS_VERIFICATION).'],
    [`${businessId}_evt_exp_tax`, 'DEFAULT_EXPENSE_TAX_TY_CD', 0, 'B', 'tax_ty_cd', 'Default KRA tax code on event vendor bills & expenses (NEEDS_VERIFICATION).'],
    [`${businessId}_evt_ref_fee`, 'DEFAULT_REFUND_FEE_BPS', 0, null, 'bps', 'Cancellation fee in basis points (0 = full refund by default) (NEEDS_VERIFICATION).'],
    [`${businessId}_evt_ref_cut`, 'REFUND_CUTOFF_HOURS_BEFORE_EVENT', 24, null, 'hours', 'Minimum hours before event start for standard refund eligibility (NEEDS_VERIFICATION).'],
    [`${businessId}_evt_spon_def`, 'SPONSOR_REVENUE_DEFER_UNTIL_EVENT', 1, null, 'bool', '1 = defer sponsorship revenue until event_date via accounting_schedules (NEEDS_VERIFICATION).'],
    [`${businessId}_evt_def_acct`, 'TICKET_DEFER_ACCOUNT_CODE', 0, '2300', 'account_code', 'Deferred revenue account code for advance tickets (2300 or 2310) (NEEDS_VERIFICATION).'],
  ];

  await runBatches(
    db,
    defaults.map(([id, ruleKey, valueInt, textVal, unit, notes]) =>
      db
        .prepare(
          `INSERT OR IGNORE INTO event_policy_rules (
            id, business_id, branch_id, rule_key, value_int, text_value, unit,
            effective_from, effective_to, verification_status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, ?, ?, ?, '2024-01-01', NULL, 'NEEDS_VERIFICATION', ?, ?, ?, ?)`
        )
        .bind(id, businessId, ruleKey, valueInt, textVal, unit, notes, actorUid, nowIso, nowIso)
    )
  ).catch(() => undefined);

  const reloaded = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, text_value, unit,
              effective_from, effective_to, verification_status, notes, created_by, created_at, updated_at
       FROM event_policy_rules
       WHERE business_id = ?
       ORDER BY effective_from DESC
       LIMIT 60`
    )
    .bind(...(branchId ? [businessId, branchId] : [businessId]))
    .all<EventPolicyRuleRecord>()
    .catch(() => ({ results: [] as EventPolicyRuleRecord[] }));
  return reloaded.results || [];
}

async function loadTaxRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  const res = await db
    .prepare(
      `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
       FROM tax_rate_rules
       ORDER BY effective_from DESC
       LIMIT 40`
    )
    .all<TaxRateRuleRow>()
    .catch(() => ({ results: [] as TaxRateRuleRow[] }));
  return res.results || [];
}

async function loadEventsPolicyAndTax(db: Env['DB'], businessId: string, actorUid: string, branchId?: string) {
  const [policies, taxRules] = await Promise.all([
    ensureEventPolicySeeds(db, businessId, actorUid, branchId),
    loadTaxRules(db),
  ]);
  return { policies, taxRules };
}

const VALID_EXPENSE_STAGES: ReadonlySet<EventExpenseStage> = new Set([
  'PRE_EVENT',
  'DURING_EVENT',
  'POST_EVENT',
]);

async function syncConsumerEventMetrics(
  db: Env['DB'],
  businessId: string,
  ownerUid: string,
  eventId: string
): Promise<void> {
  const evt = await db
    .prepare(
      'SELECT id, consumer_event_id, capacity, budget_minor, branch_id FROM erp_events WHERE business_id = ? AND id = ? LIMIT 1'
    )
    .bind(businessId, eventId)
    .first<{
      id: string;
      consumer_event_id: string | null;
      capacity: number;
      budget_minor: number;
      branch_id: string;
    }>()
    .catch(() => null);
  if (!evt || !evt.consumer_event_id) return;

  const [catsAgg, expAgg, vendorsAgg, promoAgg, ordersAgg] = await Promise.all([
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN active = 1 THEN capacity ELSE 0 END), 0) AS active_cap,
           COALESCE(SUM(sold_count), 0) AS total_sold,
           MIN(CASE WHEN active = 1 THEN price_minor END) AS min_price_minor
         FROM event_ticket_categories
         WHERE business_id = ? AND event_id = ? AND branch_id = ?`
      )
      .bind(businessId, eventId, evt.branch_id)
      .first<{ active_cap: number; total_sold: number; min_price_minor: number | null }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT
           COALESCE(SUM(net_minor), 0) AS total_net,
           COALESCE(SUM(CASE WHEN vendor_id IS NOT NULL AND vendor_id != '' THEN net_minor ELSE 0 END), 0) AS vendor_expensed
         FROM event_expenses
         WHERE business_id = ? AND event_id = ? AND branch_id = ? AND status != 'VOID'`
      )
      .bind(businessId, eventId, evt.branch_id)
      .first<{ total_net: number; vendor_expensed: number }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT COALESCE(SUM(contracted_minor), 0) AS contracted
         FROM event_vendors
         WHERE business_id = ? AND event_id = ? AND branch_id = ?`
      )
      .bind(businessId, eventId, evt.branch_id)
      .first<{ contracted: number }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT COALESCE(SUM(spend_minor + CASE WHEN boost_status = 'FEATURED' THEN boost_fee_minor ELSE 0 END), 0) AS total_spend
         FROM event_promo_campaigns
         WHERE business_id = ? AND event_id = ? AND branch_id = ?`
      )
      .bind(businessId, eventId, evt.branch_id)
      .first<{ total_spend: number }>()
      .catch(() => null),
    db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM event_ticket_orders
         WHERE business_id = ? AND event_id = ? AND branch_id = ?`
      )
      .bind(businessId, eventId, evt.branch_id)
      .first<{ cnt: number }>()
      .catch(() => null),
  ]);

  const totalSeats = Math.max(Number(evt.capacity || 0), Number(catsAgg?.active_cap || 0));
  const additionalVendorMinor = Math.max(
    0,
    Number(vendorsAgg?.contracted || 0) - Number(expAgg?.vendor_expensed || 0)
  );
  const totalActualCostMinor =
    Number(expAgg?.total_net || 0) +
    additionalVendorMinor +
    Number(promoAgg?.total_spend || 0);
  const setupCostKes =
    totalActualCostMinor > 0
      ? Math.round(totalActualCostMinor / 100)
      : Math.round(Number(evt.budget_minor || 0) / 100);
  const minPriceKes =
    catsAgg?.min_price_minor !== null && catsAgg?.min_price_minor !== undefined
      ? Math.max(0, Math.round(Number(catsAgg.min_price_minor) / 100))
      : null;
  const hasErpOrders = Number(ordersAgg?.cnt || 0) > 0;
  const ticketsSold = Number(catsAgg?.total_sold || 0);
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `UPDATE events
       SET total_seats = CASE WHEN ? > 0 THEN ? ELSE total_seats END,
           setup_cost_kes = ?,
           entry_fee_kes = COALESCE(?, entry_fee_kes),
           tickets_sold = CASE WHEN ? = 1 THEN ? ELSE tickets_sold END,
           updated = ?
       WHERE id = ? AND owner_uid = ?`
    )
    .bind(
      totalSeats,
      totalSeats,
      setupCostKes,
      minPriceKes,
      hasErpOrders ? 1 : 0,
      ticketsSold,
      nowIso,
      evt.consumer_event_id,
      ownerUid
    )
    .run()
    .catch(() => undefined);
}

export const eventsErpModule: WorkerModule = {
  name: 'events_erp',
  register(router) {
    // -----------------------------------------------------------------------
    // 1. BOOTSTRAP: bounded reads for Events & Planners console
    // -----------------------------------------------------------------------
    router.get('/api/v2/events-erp/bootstrap', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const scope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      const branchId = scope === '__consolidated__' ? undefined : scope;
      requirePermission(ctx, 'reports.view', branchId);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const actorUid = effectiveActorUid(ctx);
      const branchClause = branchId ? ' AND branch_id = ?' : '';
      const scopedArgs = branchId ? [businessId, branchId] : [businessId];
      await ensureEventCoaAccounts(env.DB, businessId);

      const [
        policyTax,
        eventsRes,
        catsRes,
        ordersRes,
        ticketsRes,
        guestsRes,
        sponsorsRes,
        vendorsRes,
        budgetRes,
        expensesRes,
        refundsRes,
        campaignsRes,
        schedulesRes,
        branchesRes,
        consumerEventsRes,
      ] = await Promise.all([
        loadEventsPolicyAndTax(env.DB, businessId, actorUid, branchId),
        env.DB.prepare(
          `SELECT * FROM erp_events
           WHERE business_id = ?${branchClause}
           ORDER BY event_date DESC, updated_at DESC
           LIMIT 100`
        )
          .bind(...scopedArgs)
          .all<ErpEventRecord>()
          .catch(() => ({ results: [] as ErpEventRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_ticket_categories
           WHERE business_id = ?${branchClause}
           ORDER BY sort_order ASC, created_at ASC
           LIMIT 250`
        )
          .bind(...scopedArgs)
          .all<EventTicketCategoryRecord>()
          .catch(() => ({ results: [] as EventTicketCategoryRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_ticket_orders
           WHERE business_id = ?${branchClause}
           ORDER BY created_at DESC
           LIMIT 250`
        )
          .bind(...scopedArgs)
          .all<EventTicketOrderRecord>()
          .catch(() => ({ results: [] as EventTicketOrderRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_qr_tickets
           WHERE business_id = ?${branchClause}
           ORDER BY issued_at DESC
           LIMIT 500`
        )
          .bind(...scopedArgs)
          .all<EventQrTicketRecord>()
          .catch(() => ({ results: [] as EventQrTicketRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_guests
           WHERE business_id = ?${branchClause}
           ORDER BY full_name ASC
           LIMIT 300`
        )
          .bind(...scopedArgs)
          .all<EventGuestRecord>()
          .catch(() => ({ results: [] as EventGuestRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_sponsors
           WHERE business_id = ?${branchClause}
           ORDER BY created_at DESC
           LIMIT 150`
        )
          .bind(...scopedArgs)
          .all<EventSponsorRecord>()
          .catch(() => ({ results: [] as EventSponsorRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_vendors
           WHERE business_id = ?${branchClause}
           ORDER BY created_at DESC
           LIMIT 150`
        )
          .bind(...scopedArgs)
          .all<EventVendorRecord>()
          .catch(() => ({ results: [] as EventVendorRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_budget_lines
           WHERE business_id = ?${branchClause}
           ORDER BY category ASC, line_name ASC
           LIMIT 250`
        )
          .bind(...scopedArgs)
          .all<EventBudgetLineRecord>()
          .catch(() => ({ results: [] as EventBudgetLineRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_expenses
           WHERE business_id = ?${branchClause}
           ORDER BY expense_date DESC, created_at DESC
           LIMIT 250`
        )
          .bind(...scopedArgs)
          .all<EventExpenseRecord>()
          .catch(() => ({ results: [] as EventExpenseRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_refunds
           WHERE business_id = ?${branchClause}
           ORDER BY created_at DESC
           LIMIT 200`
        )
          .bind(...scopedArgs)
          .all<EventRefundRecord>()
          .catch(() => ({ results: [] as EventRefundRecord[] })),
        env.DB.prepare(
          `SELECT * FROM event_promo_campaigns
           WHERE business_id = ?${branchClause}
           ORDER BY created_at DESC
           LIMIT 150`
        )
          .bind(...scopedArgs)
          .all<EventPromoCampaignRecord>()
          .catch(() => ({ results: [] as EventPromoCampaignRecord[] })),
        env.DB.prepare(
          `SELECT id, title, source_account_code, recognition_account_code,
                  total_minor, recognized_minor, next_release_date, status
           FROM accounting_schedules
           WHERE business_id = ? AND schedule_type = 'DEFERRED_REVENUE'${branchId ? ' AND branch_id = ?' : ''}
           ORDER BY next_release_date ASC
           LIMIT 250`
        )
          .bind(...scopedArgs)
          .all<EventDeferredScheduleSummary>()
          .catch(() => ({ results: [] as EventDeferredScheduleSummary[] })),
        env.DB.prepare(
          `SELECT id, name, code AS branch_code
           FROM branches
           WHERE business_id = ? AND active = 1${branchId ? ' AND id = ?' : ''}
           ORDER BY is_default DESC, name ASC
           LIMIT 30`
        )
          .bind(...scopedArgs)
          .all<{ id: string; name: string; branch_code?: string }>()
          .catch(() => ({ results: [] as Array<{ id: string; name: string; branch_code?: string }> })),
        env.DB.prepare(
          `SELECT id, owner_uid, owner_username, title, category, event_type, dress_code,
                  county, venue, event_date, event_time, entry_fee_kes, total_seats,
                  tickets_sold, setup_cost_kes, description, organizer_name,
                  is_featured, mpesa_receipt, created, updated
           FROM events
           WHERE owner_uid = ?${branchId ? ' AND id IN (SELECT consumer_event_id FROM erp_events WHERE business_id = ? AND branch_id = ?)' : ''}
           ORDER BY event_date DESC
           LIMIT 50`
        )
          .bind(...(branchId ? [ctx.uid, businessId, branchId] : [ctx.uid]))
          .all<{
            id: string;
            owner_uid: string;
            owner_username: string;
            title: string;
            category: string;
            event_type: string | null;
            dress_code: string | null;
            county: string;
            venue: string;
            event_date: string;
            event_time: string | null;
            entry_fee_kes: number;
            total_seats: number;
            tickets_sold: number;
            setup_cost_kes: number;
            description: string | null;
            organizer_name: string | null;
            is_featured: number;
            mpesa_receipt: string | null;
            created: string | null;
            updated: string | null;
          }>()
          .catch(() => ({ results: [] as Array<{
            id: string;
            owner_uid: string;
            owner_username: string;
            title: string;
            category: string;
            event_type: string | null;
            dress_code: string | null;
            county: string;
            venue: string;
            event_date: string;
            event_time: string | null;
            entry_fee_kes: number;
            total_seats: number;
            tickets_sold: number;
            setup_cost_kes: number;
            description: string | null;
            organizer_name: string | null;
            is_featured: number;
            mpesa_receipt: string | null;
            created: string | null;
            updated: string | null;
          }> })),
      ]);

      const scheduleMap = new Map(
        (schedulesRes.results || []).map((s) => [s.id, s])
      );
      const consumerMap = new Map(
        (consumerEventsRes.results || []).map((ce) => [ce.id, ce])
      );

      // Keep order deferred_status synced if Period Close released the underlying schedule
      const orders = (ordersRes.results || []).map((o) => {
        const sch = o.schedule_id ? scheduleMap.get(o.schedule_id) : undefined;
        if (sch && sch.status === 'COMPLETED' && o.deferred_status === 'DEFERRED') {
          return {
            ...o,
            deferred_status: 'RECOGNIZED' as const,
            revenue_recognized_at: sch.next_release_date,
          };
        }
        return o;
      });

      // Keep campaign boost status synced with live consumer events table
      const campaigns = (campaignsRes.results || []).map((c) => {
        const ce = c.consumer_event_id ? consumerMap.get(c.consumer_event_id) : undefined;
        if (ce && ce.is_featured && c.boost_status !== 'FEATURED') {
          return {
            ...c,
            boost_status: 'FEATURED' as const,
            boost_mpesa_receipt: ce.mpesa_receipt || c.boost_mpesa_receipt || null,
          };
        }
        return c;
      });

      const events: ErpEventRecord[] = (eventsRes.results || []).map((ev) => {
        const ce = ev.consumer_event_id ? consumerMap.get(ev.consumer_event_id) : undefined;
        if (ce) {
          return {
            ...ev,
            consumer_featured: ce.is_featured ? 1 : ev.consumer_featured,
            capacity: Math.max(ev.capacity || 0, Number(ce.total_seats || 0)),
          };
        }
        return ev;
      });
      const categories: EventTicketCategoryRecord[] = [...(catsRes.results || [])];

      // Auto-materialize any events published via "Publish Event & Seats" (/api/events)
      // into erp_events + a default sellable ticket category so tickets can be sold immediately.
      const nowIso = new Date().toISOString();
      const legalEntityId = resolveLegalEntityId(ctx, branchId || 'main');
      const defaultTicketTaxPol = resolveEffectiveEventPolicy(policyTax.policies, {
        branch_id: branchId || 'main',
        rule_key: 'DEFAULT_TICKET_TAX_TY_CD',
        as_of_date: nowIso.slice(0, 10),
      });
      const defaultTaxTyCd = defaultTicketTaxPol?.text_value || 'B';
      const erpByConsumerId = new Set(
        events.map((e) => e.consumer_event_id).filter((x): x is string => Boolean(x))
      );
      const catsByEventId = new Map<string, EventTicketCategoryRecord[]>();
      for (const cat of categories) {
        const list = catsByEventId.get(cat.event_id) || [];
        list.push(cat);
        catsByEventId.set(cat.event_id, list);
      }

      const materializeStmts: D1Statement[] = [];
      for (const ce of (branchId ? [] : consumerEventsRes.results || [])) {
        if (erpByConsumerId.has(ce.id)) continue;
        const cleanSlug = ce.id.replace(/^evt_/, '').replace(/[^a-zA-Z0-9_-]/g, '');
        const newEventId = `eevt_${cleanSlug || ce.id}`;
        if (events.some((e) => e.id === newEventId)) {
          erpByConsumerId.add(ce.id);
          continue;
        }
        const eventCode = `EVT-${(cleanSlug || ce.id).slice(-6).toUpperCase()}`;
        const capacity = Math.max(0, Math.trunc(Number(ce.total_seats || 0)));
        const budgetMinor = Math.max(0, Math.round(Number(ce.setup_cost_kes || 0) * 100));
        const createdIso = ce.created || nowIso;
        const evRecord: ErpEventRecord = {
          id: newEventId,
          business_id: businessId,
          branch_id: 'main',
          legal_entity_id: legalEntityId,
          event_code: eventCode,
          title: ce.title,
          event_type: ce.event_type || 'Live Show',
          category: ce.category || 'Music & Culture',
          venue: ce.venue,
          county: ce.county || 'Nairobi',
          event_date: ce.event_date,
          end_date: ce.event_date,
          start_time: ce.event_time || '18:00',
          end_time: null,
          capacity,
          budget_minor: budgetMinor,
          currency: 'KES',
          organizer_name: ce.organizer_name || ctx.username || 'Organizer',
          dress_code: ce.dress_code || null,
          age_requirement: null,
          description: ce.description || ce.title,
          consumer_event_id: ce.id,
          consumer_published: 1,
          consumer_featured: ce.is_featured ? 1 : 0,
          revenue_recognized: 0,
          recognized_at: null,
          status: 'ON_SALE',
          idempotency_key: `sync_ce:${ce.id}`,
          created_by: actorUid,
          created_at: createdIso,
          updated_at: ce.updated || nowIso,
        };
        events.unshift(evRecord);
        erpByConsumerId.add(ce.id);

        materializeStmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO erp_events (
              id, business_id, branch_id, legal_entity_id, event_code, title, event_type, category,
              venue, county, event_date, end_date, start_time, end_time, capacity, budget_minor,
              currency, organizer_name, dress_code, age_requirement, description,
              consumer_event_id, consumer_published, consumer_featured, revenue_recognized, recognized_at,
              status, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'KES', ?, ?, NULL, ?, ?, 1, ?, 0, NULL, 'ON_SALE', ?, ?, ?, ?)`
          ).bind(
            evRecord.id,
            businessId,
            evRecord.branch_id,
            legalEntityId,
            evRecord.event_code,
            evRecord.title,
            evRecord.event_type,
            evRecord.category,
            evRecord.venue,
            evRecord.county,
            evRecord.event_date,
            evRecord.end_date,
            evRecord.start_time,
            evRecord.capacity,
            evRecord.budget_minor,
            evRecord.organizer_name,
            evRecord.dress_code,
            evRecord.description,
            evRecord.consumer_event_id,
            evRecord.consumer_featured,
            evRecord.idempotency_key,
            actorUid,
            evRecord.created_at,
            evRecord.updated_at
          )
        );
      }

      // Ensure every non-cancelled event (with seats or consumer listing) has at least 1 default sellable ticket tier
      for (const ev of events) {
        if (ev.status === 'CANCELLED') continue;
        const existingCats = catsByEventId.get(ev.id) || [];
        if (existingCats.length > 0) continue;
        const ce = ev.consumer_event_id ? consumerMap.get(ev.consumer_event_id) : undefined;
        const tierCap = Math.max(0, ev.capacity || Number(ce?.total_seats || 0));
        const tierPriceMinor = Math.max(0, Math.round(Number(ce?.entry_fee_kes || 0) * 100));
        if (tierCap <= 0 && !ce) continue;

        const catId = `evcat_std_${ev.id}`;
        const winStart = `${(ev.created_at || nowIso).slice(0, 10)}T00:00:00`;
        const winEnd = `${ev.end_date || ev.event_date}T23:59:59`;
        const defaultCat: EventTicketCategoryRecord = {
          id: catId,
          business_id: businessId,
          branch_id: ev.branch_id || 'main',
          event_id: ev.id,
          code: 'STD',
          name: tierPriceMinor > 0 ? 'Standard Ticket' : 'General Admission',
          tier_group: 'Regular',
          price_minor: tierPriceMinor,
          capacity: tierCap,
          sold_count: Math.max(0, Number(ce?.tickets_sold || 0)),
          refunded_count: 0,
          sale_window_start: winStart,
          sale_window_end: winEnd >= winStart ? winEnd : `${nowIso.slice(0, 10)}T23:59:59`,
          tax_ty_cd: defaultTaxTyCd,
          tax_inclusive: 1,
          perks_json: null,
          sort_order: 0,
          active: 1,
          idempotency_key: `default_std:${ev.id}`,
          created_at: nowIso,
          updated_at: nowIso,
        };
        categories.push(defaultCat);
        catsByEventId.set(ev.id, [defaultCat]);

        materializeStmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO event_ticket_categories (
              id, business_id, branch_id, event_id, code, name, tier_group, price_minor,
              capacity, sold_count, refunded_count, sale_window_start, sale_window_end,
              tax_ty_cd, tax_inclusive, perks_json, sort_order, active, idempotency_key,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, NULL, 0, 1, ?, ?, ?)`
          ).bind(
            defaultCat.id,
            businessId,
            defaultCat.branch_id,
            ev.id,
            defaultCat.code,
            defaultCat.name,
            defaultCat.tier_group,
            defaultCat.price_minor,
            defaultCat.capacity,
            defaultCat.sold_count,
            defaultCat.sale_window_start,
            defaultCat.sale_window_end,
            defaultCat.tax_ty_cd,
            defaultCat.idempotency_key,
            nowIso,
            nowIso
          )
        );
      }

      if (materializeStmts.length > 0) {
        await runBatches(env.DB, materializeStmts).catch(() => undefined);
      }

      return jsonResponse({
        ok: true,
        business_id: businessId,
        branch_id: branchId || '__consolidated__',
        policies: policyTax.policies,
        tax_rules: policyTax.taxRules,
        events,
        categories,
        orders,
        tickets: ticketsRes.results || [],
        guests: guestsRes.results || [],
        sponsors: sponsorsRes.results || [],
        vendors: vendorsRes.results || [],
        budget_lines: budgetRes.results || [],
        expenses: expensesRes.results || [],
        refunds: refundsRes.results || [],
        campaigns,
        deferred_schedules: schedulesRes.results || [],
        consumer_events: consumerEventsRes.results || [],
        branches: branchesRes.results || [],
      });
    });

    // -----------------------------------------------------------------------
    // 2. POLICY RULES (effective-dated, NEEDS_VERIFICATION -> VERIFIED)
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/policies', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'policies', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'event_policy_rules', cleanText(body.id, 64), branchId, 'Event policy');
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const ruleKey = String(body.rule_key || '').trim().toUpperCase() as EventPolicyRuleKey;
      if (!VALID_POLICY_KEYS.has(ruleKey)) {
        throw new GuardError(400, 'INVALID_POLICY_KEY', 'Unsupported event policy rule_key.');
      }

      const valueInt = Math.trunc(Number(body.value_int ?? 0));
      const textValue = cleanText(body.text_value, 48);
      const unit = cleanText(body.unit, 24) || (textValue ? 'code' : 'bps');
      const effectiveFrom = cleanText(body.effective_from, 16) || todayIsoDate();
      const effectiveTo = cleanText(body.effective_to, 16);
      const verStatus =
        body.verification_status === 'VERIFIED' ? 'VERIFIED' : 'NEEDS_VERIFICATION';
      const notes = cleanText(body.notes, 240);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const id = cleanText(body.id, 64) || nextId('evtpol');

      const result = {
        ok: true,
        policy: {
          id,
          business_id: businessId,
          branch_id: branchId,
          rule_key: ruleKey,
          value_int: valueInt,
          text_value: textValue,
          unit,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verStatus,
          notes,
          created_by: actorUid,
          created_at: nowIso,
          updated_at: nowIso,
        },
      };

      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO event_policy_rules (
            id, business_id, branch_id, rule_key, value_int, text_value, unit,
            effective_from, effective_to, verification_status, notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
            value_int = excluded.value_int,
            text_value = excluded.text_value,
            unit = excluded.unit,
            effective_to = excluded.effective_to,
            verification_status = excluded.verification_status,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          id,
          businessId,
          branchId,
          ruleKey,
          valueInt,
          textValue,
          unit,
          effectiveFrom,
          effectiveTo,
          verStatus,
          notes,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_policy_rules',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    // -----------------------------------------------------------------------
    // 3. CREATE / UPDATE EVENT RECORD (with venue, capacity, budget & optional consumer sync)
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/events', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = cleanText(body.id, 64)
        ? await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.id, 64) as string, body.branch_id)
        : resolveBranchId(ctx, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'events', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.id, 64), branchId, 'Event', new Set(), true);
      await assertConsumerEventOwnership(env.DB, ctx.uid, cleanText(body.consumer_event_id, 64));
      const existingEventIdForLink = cleanText(body.id, 64);
      if (existingEventIdForLink) {
        const existingConsumerLink = await env.DB.prepare(
          'SELECT consumer_event_id FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, existingEventIdForLink).first<{ consumer_event_id: string | null }>();
        if (existingConsumerLink?.consumer_event_id) {
          await assertConsumerEventOwnership(env.DB, ctx.uid, existingConsumerLink.consumer_event_id);
        }
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const title = cleanText(body.title, 120);
      const venue = cleanText(body.venue, 120);
      const eventDate = cleanText(body.event_date, 16);
      if (!title || !venue || !eventDate || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
        throw new GuardError(
          400,
          'INVALID_EVENT',
          'title, venue, and event_date (YYYY-MM-DD) are required.'
        );
      }

      const existingId = cleanText(body.id, 64);
      const [existing, policyTax] = await Promise.all([
        existingId
          ? env.DB.prepare(
              'SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
            )
              .bind(businessId, branchId, existingId)
              .first<ErpEventRecord>()
              .catch(() => null)
          : Promise.resolve(null),
        loadEventsPolicyAndTax(env.DB, businessId, effectiveActorUid(ctx), branchId),
      ]);

      const eventId = existing ? existing.id : existingId || nextId('eevt');
      const eventCode =
        cleanText(body.event_code, 32)?.toUpperCase() || existing?.event_code || genCode('EVT');
      const eventType = cleanText(body.event_type, 64) || existing?.event_type || 'Live Show';
      const category = cleanText(body.category, 64) || existing?.category || 'Music & Culture';
      const county = cleanText(body.county, 48) || existing?.county || 'Nairobi';
      const endDate = cleanText(body.end_date, 16) || existing?.end_date || eventDate;
      const startTime = cleanText(body.start_time, 16) || existing?.start_time || '18:00';
      const endTime = cleanText(body.end_time, 16) || existing?.end_time || null;
      const capacity = Math.max(0, Math.trunc(Number(body.capacity ?? existing?.capacity ?? 0)));
      const budgetMinor = Math.max(
        0,
        Math.trunc(Number(body.budget_minor ?? existing?.budget_minor ?? 0))
      );
      const organizerName =
        cleanText(body.organizer_name, 80) || existing?.organizer_name || ctx.username || 'Organizer';
      const dressCode = cleanText(body.dress_code, 64) || existing?.dress_code || null;
      const ageRequirement = cleanText(body.age_requirement, 64) || existing?.age_requirement || null;
      const description = cleanText(body.description, 600) || existing?.description || null;
      const rawStatus = String(body.status || existing?.status || 'ON_SALE').trim().toUpperCase() as ErpEventStatus;
      let status: ErpEventStatus = VALID_EVENT_STATUSES.has(rawStatus) ? rawStatus : 'ON_SALE';
      const publishConsumer =
        body.publish_to_consumer === false || body.publish_to_consumer === 0
          ? false
          : body.publish_to_consumer === true ||
            body.publish_to_consumer === 1 ||
            Boolean(existing?.consumer_published) ||
            !existing;

      const defaultTicketPriceMinor = Math.max(
        0,
        Math.trunc(
          Number(
            body.default_ticket_price_minor ??
              (body.consumer_entry_fee_kes !== undefined
                ? Math.round(Number(body.consumer_entry_fee_kes) * 100)
                : 0)
          ) || 0
        )
      );

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const legalEntityId = resolveLegalEntityId(ctx, branchId);

      let consumerEventId =
        cleanText(body.consumer_event_id, 64) || existing?.consumer_event_id || null;
      const stmts: D1Statement[] = [];

      const existingCatsAgg = existing
        ? await env.DB.prepare(
            'SELECT COUNT(*) AS cnt FROM event_ticket_categories WHERE business_id = ? AND branch_id = ? AND event_id = ?'
          )
            .bind(businessId, branchId, eventId)
            .first<{ cnt: number }>()
            .catch(() => ({ cnt: 0 }))
        : { cnt: 0 };

      let createdDefaultCategory: EventTicketCategoryRecord | null = null;
      const shouldAutoCreateTier =
        Number(existingCatsAgg?.cnt || 0) === 0 &&
        body.auto_create_ticket_tier !== false &&
        status !== 'CANCELLED' &&
        (capacity > 0 || defaultTicketPriceMinor > 0 || publishConsumer);

      if (shouldAutoCreateTier) {
        if (status === 'DRAFT' || status === 'PUBLISHED') {
          status = 'ON_SALE';
        }
        const defaultTaxPolicy = resolveEffectiveEventPolicy(policyTax.policies, {
          branch_id: branchId,
          rule_key: 'DEFAULT_TICKET_TAX_TY_CD',
          as_of_date: nowIso.slice(0, 10),
        });
        const defaultTaxTyCd = defaultTaxPolicy?.text_value || 'B';
        const winStart = `${nowIso.slice(0, 10)}T00:00:00`;
        const rawEnd = `${endDate || eventDate}T23:59:59`;
        const winEnd = rawEnd >= winStart ? rawEnd : `${nowIso.slice(0, 10)}T23:59:59`;
        createdDefaultCategory = {
          id: `evcat_std_${eventId}`,
          business_id: businessId,
          branch_id: branchId,
          event_id: eventId,
          code: 'STD',
          name:
            cleanText(body.default_ticket_name, 60) ||
            (defaultTicketPriceMinor > 0 ? 'Standard Ticket' : 'General Admission'),
          tier_group: 'Regular',
          price_minor: defaultTicketPriceMinor,
          capacity,
          sold_count: 0,
          refunded_count: 0,
          sale_window_start: winStart,
          sale_window_end: winEnd,
          tax_ty_cd: defaultTaxTyCd,
          tax_inclusive: 1,
          perks_json: null,
          sort_order: 0,
          active: 1,
          idempotency_key: `default_std:${eventId}:${idempotencyKey}`,
          created_at: nowIso,
          updated_at: nowIso,
        };
        stmts.push(
          env.DB.prepare(
            `INSERT OR IGNORE INTO event_ticket_categories (
              id, business_id, branch_id, event_id, code, name, tier_group, price_minor,
              capacity, sold_count, refunded_count, sale_window_start, sale_window_end,
              tax_ty_cd, tax_inclusive, perks_json, sort_order, active, idempotency_key,
              created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 1, NULL, 0, 1, ?, ?, ?)`
          ).bind(
            createdDefaultCategory.id,
            businessId,
            branchId,
            eventId,
            createdDefaultCategory.code,
            createdDefaultCategory.name,
            createdDefaultCategory.tier_group,
            createdDefaultCategory.price_minor,
            createdDefaultCategory.capacity,
            createdDefaultCategory.sale_window_start,
            createdDefaultCategory.sale_window_end,
            createdDefaultCategory.tax_ty_cd,
            createdDefaultCategory.idempotency_key,
            nowIso,
            nowIso
          )
        );
      }

      if (publishConsumer) {
        consumerEventId = consumerEventId || `evt_${eventId.replace(/^eevt_/, '')}`;
        const minEntryKes = Math.max(
          0,
          Math.round(
            body.consumer_entry_fee_kes !== undefined
              ? Number(body.consumer_entry_fee_kes)
              : defaultTicketPriceMinor / 100
          )
        );
        stmts.push(
          env.DB.prepare(
            `INSERT INTO events (
              id, owner_uid, owner_username, title, category, event_type, dress_code, county,
              venue, event_date, event_time, entry_fee_kes, total_seats, tickets_sold, setup_cost_kes,
              linked_sku_id, description, organizer_name, is_featured, mpesa_receipt, created, updated, expires_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, 0, NULL, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              title = excluded.title,
              category = excluded.category,
              event_type = excluded.event_type,
              dress_code = excluded.dress_code,
              county = excluded.county,
              venue = excluded.venue,
              event_date = excluded.event_date,
              event_time = excluded.event_time,
              entry_fee_kes = CASE WHEN excluded.entry_fee_kes > 0 THEN excluded.entry_fee_kes ELSE events.entry_fee_kes END,
              total_seats = excluded.total_seats,
              setup_cost_kes = MAX(COALESCE(events.setup_cost_kes, 0), excluded.setup_cost_kes),
              description = excluded.description,
              organizer_name = excluded.organizer_name,
              updated = excluded.updated,
              expires_at = excluded.expires_at
            WHERE events.owner_uid = excluded.owner_uid`
          ).bind(
            consumerEventId,
            ctx.uid,
            ctx.username || organizerName,
            title.slice(0, 100),
            category.slice(0, 40),
            eventType.slice(0, 60),
            dressCode,
            county,
            venue,
            eventDate,
            startTime,
            minEntryKes,
            capacity,
            Math.round(budgetMinor / 100),
            description || title,
            organizerName,
            existing?.created_at || nowIso,
            nowIso,
            `${eventDate}T23:59:59Z`
          )
        );
      }

      stmts.push(
        env.DB.prepare(
          `INSERT INTO erp_events (
            id, business_id, branch_id, legal_entity_id, event_code, title, event_type, category,
            venue, county, event_date, end_date, start_time, end_time, capacity, budget_minor,
            currency, organizer_name, dress_code, age_requirement, description,
            consumer_event_id, consumer_published, consumer_featured, revenue_recognized, recognized_at,
            status, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'KES', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            title = excluded.title,
            event_type = excluded.event_type,
            category = excluded.category,
            venue = excluded.venue,
            county = excluded.county,
            event_date = excluded.event_date,
            end_date = excluded.end_date,
            start_time = excluded.start_time,
            end_time = excluded.end_time,
            capacity = excluded.capacity,
            budget_minor = excluded.budget_minor,
            organizer_name = excluded.organizer_name,
            dress_code = excluded.dress_code,
            age_requirement = excluded.age_requirement,
            description = excluded.description,
            consumer_event_id = excluded.consumer_event_id,
            consumer_published = excluded.consumer_published,
            status = excluded.status,
            updated_at = excluded.updated_at`
        ).bind(
          eventId,
          businessId,
          branchId,
          legalEntityId,
          eventCode,
          title,
          eventType,
          category,
          venue,
          county,
          eventDate,
          endDate,
          startTime,
          endTime,
          capacity,
          budgetMinor,
          organizerName,
          dressCode,
          ageRequirement,
          description,
          consumerEventId,
          publishConsumer ? 1 : 0,
          existing?.consumer_featured || 0,
          existing?.revenue_recognized || 0,
          existing?.recognized_at || null,
          status,
          existing?.idempotency_key || idempotencyKey,
          existing?.created_by || actorUid,
          existing?.created_at || nowIso,
          nowIso
        )
      );

      const savedEvent: ErpEventRecord = {
        id: eventId,
        business_id: businessId,
        branch_id: branchId,
        legal_entity_id: legalEntityId,
        event_code: eventCode,
        title,
        event_type: eventType,
        category,
        venue,
        county,
        event_date: eventDate,
        end_date: endDate,
        start_time: startTime,
        end_time: endTime,
        capacity,
        budget_minor: budgetMinor,
        currency: 'KES',
        organizer_name: organizerName,
        dress_code: dressCode,
        age_requirement: ageRequirement,
        description,
        consumer_event_id: consumerEventId,
        consumer_published: publishConsumer ? 1 : 0,
        consumer_featured: existing?.consumer_featured || 0,
        revenue_recognized: existing?.revenue_recognized || 0,
        recognized_at: existing?.recognized_at || null,
        status,
        idempotency_key: existing?.idempotency_key || idempotencyKey,
        created_by: existing?.created_by || actorUid,
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso,
      };

      const result = {
        ok: true,
        event: savedEvent,
        default_category: createdDefaultCategory,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'erp_events',
          eventId,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      await syncConsumerEventMetrics(env.DB, businessId, ctx.uid, eventId);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId,
        actorUid,
        actorRole: ctx.role,
        eventType: existing ? 'events_erp.event_updated' : 'events_erp.event_created',
        entityType: 'erp_event',
        entityId: eventId,
        payload: { summary: `${title} (${eventDate} @ ${venue})` },
      }).catch(() => undefined);

      return jsonResponse(result, existing ? 200 : 201);
    });

    // -----------------------------------------------------------------------
    // 4. TICKET CATEGORIES WITH SALE WINDOWS
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/ticket-categories', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.event_id, 64) || '', body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'ticket-categories', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.event_id, 64), branchId, 'Event', new Set(), true);
      await assertEventsResourceBranch(env.DB, businessId, 'event_ticket_categories', cleanText(body.id, 64), branchId, 'Ticket category', new Set(), true);
      const existingCategoryId = cleanText(body.id, 64);
      if (existingCategoryId) {
        const existingCategoryLink = await env.DB.prepare(
          'SELECT event_id FROM event_ticket_categories WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, existingCategoryId).first<{ event_id: string }>();
        if (existingCategoryLink && existingCategoryLink.event_id !== cleanText(body.event_id, 64)) {
          throw new GuardError(403, 'FORBIDDEN', 'Ticket category cannot be moved to another event.');
        }
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = cleanText(body.event_id, 64);
      const name = cleanText(body.name, 80);
      if (!eventId || !name) {
        throw new GuardError(400, 'INVALID_CATEGORY', 'event_id and category name are required.');
      }

      const evt = await env.DB.prepare(
        'SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, eventId)
        .first<ErpEventRecord>();
      if (!evt) {
        throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');
      }

      const actorUid = effectiveActorUid(ctx);
      const { policies } = await loadEventsPolicyAndTax(env.DB, businessId, actorUid, branchId);
      const nowIso = new Date().toISOString();
      const defaultTaxPolicy = resolveEffectiveEventPolicy(policies, {
        branch_id: branchId,
        rule_key: 'DEFAULT_TICKET_TAX_TY_CD',
        as_of_date: nowIso.slice(0, 10),
      });
      const defaultTaxTyCd = defaultTaxPolicy?.text_value || 'B';

      const existingId = cleanText(body.id, 64);
      const existing = existingId
        ? await env.DB.prepare(
            'SELECT * FROM event_ticket_categories WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, branchId, existingId)
            .first<EventTicketCategoryRecord>()
            .catch(() => null)
        : null;

      const catId = existing ? existing.id : existingId || nextId('evcat');
      const code = cleanText(body.code, 24)?.toUpperCase() || existing?.code || genCode('TKT');
      const tierGroup = cleanText(body.tier_group, 40) || existing?.tier_group || 'Regular';
      const priceMinor = Math.max(0, Math.trunc(Number(body.price_minor ?? existing?.price_minor ?? 0)));
      const capacity = Math.max(0, Math.trunc(Number(body.capacity ?? existing?.capacity ?? 0)));
      const saleWindowStart =
        cleanText(body.sale_window_start, 32) ||
        existing?.sale_window_start ||
        `${nowIso.slice(0, 10)}T00:00:00`;
      const saleWindowEnd =
        cleanText(body.sale_window_end, 32) ||
        existing?.sale_window_end ||
        `${evt.event_date}T23:59:59`;
      if (saleWindowEnd < saleWindowStart) {
        throw new GuardError(400, 'INVALID_WINDOW', 'sale_window_end cannot precede sale_window_start.');
      }
      const taxTyCd =
        cleanText(body.tax_ty_cd, 4)?.toUpperCase() || existing?.tax_ty_cd || defaultTaxTyCd;
      const taxInclusive = body.tax_inclusive === false || body.tax_inclusive === 0 ? 0 : 1;
      const perksJson =
        Array.isArray(body.perks)
          ? JSON.stringify(body.perks)
          : cleanText(body.perks_json, 400) || existing?.perks_json || null;
      const sortOrder = Math.trunc(Number(body.sort_order ?? existing?.sort_order ?? 0));
      const active = body.active === false || body.active === 0 ? 0 : 1;

      const category: EventTicketCategoryRecord = {
        id: catId,
        business_id: businessId,
        branch_id: evt.branch_id,
        event_id: eventId,
        code,
        name,
        tier_group: tierGroup,
        price_minor: priceMinor,
        capacity,
        sold_count: existing?.sold_count || 0,
        refunded_count: existing?.refunded_count || 0,
        sale_window_start: saleWindowStart,
        sale_window_end: saleWindowEnd,
        tax_ty_cd: taxTyCd,
        tax_inclusive: taxInclusive,
        perks_json: perksJson,
        sort_order: sortOrder,
        active,
        idempotency_key: existing?.idempotency_key || idempotencyKey,
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, category };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO event_ticket_categories (
            id, business_id, branch_id, event_id, code, name, tier_group, price_minor,
            capacity, sold_count, refunded_count, sale_window_start, sale_window_end,
            tax_ty_cd, tax_inclusive, perks_json, sort_order, active, idempotency_key,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            name = excluded.name,
            tier_group = excluded.tier_group,
            price_minor = excluded.price_minor,
            capacity = excluded.capacity,
            sale_window_start = excluded.sale_window_start,
            sale_window_end = excluded.sale_window_end,
            tax_ty_cd = excluded.tax_ty_cd,
            tax_inclusive = excluded.tax_inclusive,
            perks_json = excluded.perks_json,
            sort_order = excluded.sort_order,
            active = excluded.active,
            updated_at = excluded.updated_at`
        ).bind(
          category.id,
          businessId,
          category.branch_id,
          eventId,
          code,
          name,
          tierGroup,
          priceMinor,
          capacity,
          category.sold_count,
          category.refunded_count,
          saleWindowStart,
          saleWindowEnd,
          taxTyCd,
          taxInclusive,
          perksJson,
          sortOrder,
          active,
          category.idempotency_key,
          category.created_at,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_ticket_categories',
          catId,
          result,
          nowIso
        ),
      ]);

      // Promote DRAFT/PUBLISHED -> ON_SALE when active ticket tier exists & sync capacity/price to consumer events
      if (active) {
        const catStats = await env.DB.prepare(
          `SELECT COALESCE(SUM(capacity), 0) AS total_cap
           FROM event_ticket_categories
           WHERE business_id = ? AND branch_id = ? AND event_id = ? AND active = 1`
        )
          .bind(businessId, branchId, eventId)
          .first<{ total_cap: number }>()
          .catch(() => null);
        const totalCap = Math.max(0, Number(catStats?.total_cap || 0));
        await env.DB.prepare(
          `UPDATE erp_events
           SET capacity = CASE WHEN ? > capacity OR capacity = 0 THEN ? ELSE capacity END,
               status = CASE WHEN status IN ('DRAFT', 'PUBLISHED') THEN 'ON_SALE' ELSE status END,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        )
          .bind(totalCap, totalCap, nowIso, businessId, branchId, eventId)
          .run()
          .catch(() => undefined);
      }
      await syncConsumerEventMetrics(env.DB, businessId, ctx.uid, eventId);

      return jsonResponse(result, existing ? 200 : 201);
    });

    // -----------------------------------------------------------------------
    // 5. SELL TICKETS -> QR TICKETS + DEFERRED REVENUE SCHEDULE (accounting_schedules)
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/orders', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.event_id, 64) || '', body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'orders', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.event_id, 64), branchId, 'Event', new Set(), true);
      await assertEventsResourceBranch(env.DB, businessId, 'event_ticket_categories', cleanText(body.category_id, 64), branchId, 'Ticket category', new Set(), true);
      const categoryLink = await env.DB.prepare(
        'SELECT id FROM event_ticket_categories WHERE business_id = ? AND branch_id = ? AND event_id = ? AND id = ? LIMIT 1'
      ).bind(businessId, branchId, cleanText(body.event_id, 64), cleanText(body.category_id, 64)).first<{ id: string }>();
      if (!categoryLink) throw new GuardError(404, 'CATEGORY_NOT_FOUND', 'Ticket category does not belong to this event.');
      await assertEventsResourceBranch(env.DB, businessId, 'event_promo_campaigns', cleanText(body.promo_campaign_id, 64), branchId, 'Promotion campaign', new Set(), true);
      const promoCampaignId = cleanText(body.promo_campaign_id, 64);
      if (promoCampaignId) {
        const campaignLink = await env.DB.prepare(
          'SELECT id FROM event_promo_campaigns WHERE business_id = ? AND branch_id = ? AND event_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, cleanText(body.event_id, 64), promoCampaignId).first<{ id: string }>();
        if (!campaignLink) throw new GuardError(404, 'CAMPAIGN_NOT_FOUND', 'Promotion campaign does not belong to this event.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = cleanText(body.event_id, 64);
      const categoryId = cleanText(body.category_id, 64);
      const buyerName = cleanText(body.buyer_name, 100);
      const qty = Math.trunc(Number(body.qty || 0));
      if (!eventId || !categoryId || !buyerName || !Number.isInteger(qty) || qty < 1 || qty > 50) {
        throw new GuardError(
          400,
          'INVALID_ORDER',
          'event_id, category_id, buyer_name, and qty (1..50) are required.'
        );
      }

      const actorUid = effectiveActorUid(ctx);
      const [evt, cat, policyTax] = await Promise.all([
        env.DB.prepare('SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, eventId)
          .first<ErpEventRecord>(),
        env.DB.prepare(
          'SELECT * FROM event_ticket_categories WHERE business_id = ? AND branch_id = ? AND event_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, branchId, eventId, categoryId)
          .first<EventTicketCategoryRecord>(),
        loadEventsPolicyAndTax(env.DB, businessId, actorUid, branchId),
      ]);

      if (!evt) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');
      if (!cat) throw new GuardError(404, 'CATEGORY_NOT_FOUND', 'Ticket category not found.');
      if (evt.status === 'CANCELLED') {
        throw new GuardError(409, 'EVENT_CANCELLED', 'Cannot sell tickets for a cancelled event.');
      }

      const nowIso = new Date().toISOString();
      const orderDate = cleanText(body.order_date, 16) || nowIso.slice(0, 10);
      const windowCheck = evaluateTicketSaleWindow(cat, { qty, nowIso });
      if (!windowCheck.allowed) {
        throw new GuardError(409, 'SALE_WINDOW_BLOCKED', windowCheck.reason || 'Ticket sale blocked.');
      }

      // Enforce overall event capacity if configured
      if (evt.capacity > 0) {
        const soldAgg = await env.DB.prepare(
          `SELECT COALESCE(SUM(sold_count), 0) AS total_sold
           FROM event_ticket_categories
           WHERE business_id = ? AND branch_id = ? AND event_id = ?`
        )
          .bind(businessId, branchId, eventId)
          .first<{ total_sold: number }>()
          .catch(() => ({ total_sold: 0 }));
        const totalSold = Number(soldAgg?.total_sold || 0);
        if (totalSold + qty > evt.capacity) {
          throw new GuardError(
            409,
            'EVENT_AT_CAPACITY',
            `Event capacity (${evt.capacity}) exceeded: only ${Math.max(0, evt.capacity - totalSold)} seat(s) left.`
          );
        }
      }

      const promoCodeInput = cleanText(body.promo_code, 32)?.toUpperCase() || null;
      let promoCampaign: EventPromoCampaignRecord | null = null;
      if (promoCodeInput) {
        promoCampaign = await env.DB.prepare(
          `SELECT * FROM event_promo_campaigns
           WHERE business_id = ? AND branch_id = ? AND event_id = ? AND UPPER(promo_code) = ? AND status = 'ACTIVE'
           LIMIT 1`
        )
          .bind(businessId, branchId, eventId, promoCodeInput)
          .first<EventPromoCampaignRecord>()
          .catch(() => null);
      } else if (cleanText(body.promo_campaign_id, 64)) {
        promoCampaign = await env.DB.prepare(
          `SELECT * FROM event_promo_campaigns
           WHERE business_id = ? AND branch_id = ? AND event_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, eventId, cleanText(body.promo_campaign_id, 64))
          .first<EventPromoCampaignRecord>()
          .catch(() => null);
      }

      let pricing: ReturnType<typeof computeTicketOrderPricingMinor>;
      try {
        pricing = computeTicketOrderPricingMinor({
          qty,
          unit_price_minor: cat.price_minor,
          discount_bps: promoCampaign?.discount_bps || 0,
          tax_ty_cd: cat.tax_ty_cd,
          tax_inclusive: Boolean(cat.tax_inclusive),
          tax_rules: policyTax.taxRules,
          as_of_date: orderDate,
        });
      } catch (err) {
        handleDomainError(err);
      }

      const paymentMethod = parsePaymentMethod(body.payment_method, 'mpesa');
      const paymentReference = cleanText(body.payment_reference, 64);
      const buyerPhone = cleanText(body.buyer_phone, 32);
      const buyerEmail = cleanText(body.buyer_email, 120);
      const orderId = nextId('evord');
      const orderNo = genCode('ORD');
      const legalEntityId = resolveLegalEntityId(ctx, evt.branch_id);

      const deferAcctPolicy = resolveEffectiveEventPolicy(policyTax.policies, {
        branch_id: evt.branch_id,
        rule_key: 'TICKET_DEFER_ACCOUNT_CODE',
        as_of_date: orderDate,
      });
      const deferAcctCode =
        deferAcctPolicy?.text_value === '2310' ? '2310' : '2300';

      const stmts: D1Statement[] = [];
      let scheduleId: string | null = null;
      let originJournalId: string | null = null;
      let deferredStatus: EventTicketOrderRecord['deferred_status'] = 'FREE';

      if (pricing.total_minor > 0 && pricing.net_minor > 0) {
        scheduleId = nextId('sch');
        originJournalId = nextId('j_evt_def');
        deferredStatus = 'DEFERRED';

        const journalInput = buildTicketOrderDeferredJournal({
          journal_id: originJournalId,
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: evt.branch_id,
          order_id: orderId,
          order_no: orderNo,
          event_id: evt.id,
          event_title: evt.title,
          entry_date: orderDate,
          payment_method: paymentMethod,
          defer_account_code: deferAcctCode,
          net_minor: pricing.net_minor,
          tax_minor: pricing.tax_minor,
          total_minor: pricing.total_minor,
          created_by: actorUid,
        });

        if (journalInput) {
          await ensureEventCoaAccounts(env.DB, businessId);
          const jBuild = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            journalInput,
            `${idempotencyKey}:j`
          );
          originJournalId = jBuild.journal_id;
          stmts.push(...jBuild.statements);
        }

        const releaseDate = evt.event_date;
        const releasePeriodYm = releaseDate.slice(0, 7);
        const startPeriodYm = orderDate.slice(0, 7);
        const settleAcct =
          paymentMethod === 'cash'
            ? '1010'
            : paymentMethod === 'bank'
              ? '1030'
              : paymentMethod === 'credit'
                ? '1100'
                : '1020';

        // Register ticket revenue in accounting_schedules (Maze's deferred revenue engine)
        stmts.push(
          env.DB.prepare(
            `INSERT INTO accounting_schedules (
              id, business_id, legal_entity_id, branch_id, schedule_type, title, counterparty,
              source_account_code, recognition_account_code, settlement_account_code,
              tax_ty_cd, tax_minor, total_minor, recognized_minor, periods_total, periods_recognized,
              start_period_ym, next_release_date, cadence, status, origin_journal_id,
              verification_status, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, 'DEFERRED_REVENUE', ?, ?, ?, '4020', ?, ?, ?, ?, 0, 1, 0, ?, ?, 'monthly', 'ACTIVE', ?, 'VERIFIED', ?, ?, ?, ?)`
          ).bind(
            scheduleId,
            businessId,
            legalEntityId,
            evt.branch_id,
            `Event Tickets ${orderNo}: ${evt.title}`.slice(0, 140),
            buyerName,
            deferAcctCode,
            settleAcct,
            cat.tax_ty_cd,
            pricing.tax_minor,
            pricing.net_minor,
            startPeriodYm,
            releaseDate,
            originJournalId,
            `${idempotencyKey}:sch`,
            actorUid,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `INSERT INTO accounting_schedule_lines (
              id, business_id, schedule_id, seq, period_ym, release_date, amount_minor, status
            ) VALUES (?, ?, ?, 1, ?, ?, ?, 'PENDING')`
          ).bind(
            `${scheduleId}_l1`,
            businessId,
            scheduleId,
            releasePeriodYm,
            releaseDate,
            pricing.net_minor
          )
        );
      }

      const issuedTickets: EventQrTicketRecord[] = [];
      const addToGuestList = body.add_to_guest_list === true || body.add_to_guest_list === 1;
      const seatPrefix = cleanText(body.seat_prefix, 24);

      for (let i = 0; i < qty; i += 1) {
        const ticketId = nextId('tkt');
        const ticketCode = `${cat.code}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
        const qrToken = nextId('qrtok') + Math.random().toString(36).slice(2, 6);
        const seatLabel = seatPrefix ? `${seatPrefix}-${i + 1}` : qty > 1 ? `${cat.tier_group} #${i + 1}` : null;
        const holderName = qty > 1 ? `${buyerName} (${i + 1}/${qty})` : buyerName;
        const ticketRow: EventQrTicketRecord = {
          id: ticketId,
          business_id: businessId,
          branch_id: evt.branch_id,
          event_id: eventId,
          category_id: categoryId,
          order_id: orderId,
          ticket_code: ticketCode,
          qr_token: qrToken,
          holder_name: holderName,
          holder_phone: buyerPhone,
          seat_label: seatLabel,
          status: 'VALID',
          checked_in_at: null,
          checked_in_by: null,
          checkin_device_id: null,
          checkin_mode: null,
          checkin_idempotency_key: null,
          issued_at: nowIso,
          updated_at: nowIso,
        };
        issuedTickets.push(ticketRow);

        stmts.push(
          env.DB.prepare(
            `INSERT INTO event_qr_tickets (
              id, business_id, branch_id, event_id, category_id, order_id, ticket_code, qr_token,
              holder_name, holder_phone, seat_label, status, issued_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VALID', ?, ?)`
          ).bind(
            ticketId,
            businessId,
            evt.branch_id,
            eventId,
            categoryId,
            orderId,
            ticketCode,
            qrToken,
            holderName,
            buyerPhone,
            seatLabel,
            nowIso,
            nowIso
          )
        );

        if (addToGuestList && i === 0) {
          const guestId = nextId('egst');
          stmts.push(
            env.DB.prepare(
              `INSERT INTO event_guests (
                id, business_id, branch_id, event_id, ticket_id, full_name, phone, email,
                guest_type, table_or_zone, plus_ones, rsvp_status, checked_in, idempotency_key,
                created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'TICKET_HOLDER', ?, ?, 'CONFIRMED', 0, ?, ?, ?, ?)`
            ).bind(
              guestId,
              businessId,
              evt.branch_id,
              eventId,
              ticketId,
              buyerName,
              buyerPhone,
              buyerEmail,
              cat.name,
              Math.max(0, qty - 1),
              `${idempotencyKey}:guest`,
              actorUid,
              nowIso,
              nowIso
            )
          );
        }
      }

      const orderRecord: EventTicketOrderRecord = {
        id: orderId,
        business_id: businessId,
        branch_id: evt.branch_id,
        event_id: eventId,
        category_id: categoryId,
        order_no: orderNo,
        buyer_name: buyerName,
        buyer_phone: buyerPhone,
        buyer_email: buyerEmail,
        qty,
        unit_price_minor: cat.price_minor,
        discount_minor: pricing.discount_minor,
        net_minor: pricing.net_minor,
        tax_minor: pricing.tax_minor,
        total_minor: pricing.total_minor,
        refunded_minor: 0,
        refunded_qty: 0,
        tax_ty_cd: cat.tax_ty_cd,
        payment_method: paymentMethod,
        payment_reference: paymentReference,
        promo_campaign_id: promoCampaign?.id || null,
        promo_code: promoCampaign?.promo_code || promoCodeInput,
        schedule_id: scheduleId,
        origin_journal_id: originJournalId,
        release_journal_id: null,
        deferred_status: deferredStatus,
        revenue_recognized_at: null,
        order_date: orderDate,
        status: 'PAID',
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      stmts.push(
        env.DB.prepare(
          `INSERT INTO event_ticket_orders (
            id, business_id, branch_id, event_id, category_id, order_no, buyer_name,
            buyer_phone, buyer_email, qty, unit_price_minor, discount_minor, net_minor,
            tax_minor, total_minor, refunded_minor, refunded_qty, tax_ty_cd, payment_method,
            payment_reference, promo_campaign_id, promo_code, schedule_id, origin_journal_id,
            deferred_status, order_date, status, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PAID', ?, ?, ?, ?, ?)`
        ).bind(
          orderRecord.id,
          businessId,
          orderRecord.branch_id,
          eventId,
          categoryId,
          orderNo,
          buyerName,
          buyerPhone,
          buyerEmail,
          qty,
          cat.price_minor,
          pricing.discount_minor,
          pricing.net_minor,
          pricing.tax_minor,
          pricing.total_minor,
          cat.tax_ty_cd,
          paymentMethod,
          paymentReference,
          orderRecord.promo_campaign_id,
          orderRecord.promo_code,
          scheduleId,
          originJournalId,
          deferredStatus,
          orderDate,
          orderRecord.notes,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
        env.DB.prepare(
          `UPDATE event_ticket_categories
           SET sold_count = sold_count + ?, updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(qty, nowIso, businessId, branchId, categoryId)
      );

      if (promoCampaign) {
        stmts.push(
          env.DB.prepare(
            `UPDATE event_promo_campaigns
             SET attributed_orders = attributed_orders + 1,
                 attributed_revenue_minor = attributed_revenue_minor + ?,
                 updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(pricing.total_minor, nowIso, businessId, branchId, promoCampaign.id)
        );
      }

      if (evt.consumer_event_id) {
        stmts.push(
          env.DB.prepare(
            `UPDATE events
             SET tickets_sold = COALESCE(tickets_sold, 0) + ?, updated = ?
             WHERE id = ? AND owner_uid = ?`
          ).bind(qty, nowIso, evt.consumer_event_id, ctx.uid)
        );
      }

      const result = {
        ok: true,
        order: orderRecord,
        tickets: issuedTickets.map((t) => ({
          ...t,
          qr_payload: buildQrTicketPayload(t),
        })),
        schedule_id: scheduleId,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_ticket_orders',
          orderId,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // -----------------------------------------------------------------------
    // 6. RELEASE DEFERRED REVENUE ON EVENT DATE (via accountingClose engine)
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/events/:id/recognize-revenue', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const storedBranchId = await getEventsResourceBranchId(env.DB, businessId, 'erp_events', params.id, 'Event');
      const branchId = resolveEventsBranchId(ctx, storedBranchId, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', params.id, branchId, 'Event', new Set(), true);
      const preflightEvent = await env.DB.prepare(
        'SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      ).bind(businessId, branchId, params.id).first<ErpEventRecord>();
      if (!preflightEvent) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');
      const [preflightOrderSchedules, preflightSponsorSchedules] = await Promise.all([
        env.DB.prepare(
          `SELECT o.id, o.schedule_id, o.category_id,
                  c.id AS linked_category_id, c.branch_id AS linked_category_branch_id,
                  o.promo_campaign_id, p.id AS linked_promo_id, p.branch_id AS linked_promo_branch_id
           FROM event_ticket_orders o
           LEFT JOIN event_ticket_categories c
             ON c.business_id = o.business_id AND c.id = o.category_id
           LEFT JOIN event_promo_campaigns p
             ON p.business_id = o.business_id AND p.id = o.promo_campaign_id
           WHERE o.business_id = ? AND o.branch_id = ? AND o.event_id = ?
             AND o.deferred_status = 'DEFERRED' AND o.schedule_id IS NOT NULL
           LIMIT 200`
        ).bind(businessId, branchId, params.id).all<{
          id: string; schedule_id: string; category_id: string;
          linked_category_id: string | null; linked_category_branch_id: string | null;
          promo_campaign_id: string | null; linked_promo_id: string | null; linked_promo_branch_id: string | null;
        }>(),
        env.DB.prepare(
          `SELECT s.id, s.schedule_id, s.promo_campaign_id,
                  p.id AS linked_promo_id, p.branch_id AS linked_promo_branch_id
           FROM event_sponsors s
           LEFT JOIN event_promo_campaigns p
             ON p.business_id = s.business_id AND p.id = s.promo_campaign_id
           WHERE s.business_id = ? AND s.branch_id = ? AND s.event_id = ?
             AND s.schedule_id IS NOT NULL AND s.payment_status != 'CANCELLED'
           LIMIT 50`
        ).bind(businessId, branchId, params.id).all<{
          id: string; schedule_id: string; promo_campaign_id: string | null;
          linked_promo_id: string | null; linked_promo_branch_id: string | null;
        }>(),
      ]);

      const preflightScheduleIds = [...new Set([
        ...(preflightOrderSchedules.results || []).map((row) => row.schedule_id),
        ...(preflightSponsorSchedules.results || []).map((row) => row.schedule_id),
      ])];
      const scheduleChunks: string[][] = [];
      for (let i = 0; i < preflightScheduleIds.length; i += 80) {
        scheduleChunks.push(preflightScheduleIds.slice(i, i + 80));
      }
      const scheduleResults = await Promise.all(scheduleChunks.map((chunk) =>
        env.DB.prepare(
          `SELECT id FROM accounting_schedules
           WHERE business_id = ? AND branch_id = ? AND id IN (${chunk.map(() => '?').join(', ')})`
        ).bind(businessId, branchId, ...chunk).all<{ id: string }>()
      ));
      const validScheduleIds = new Set(
        scheduleResults.flatMap((result) => (result.results || []).map((row) => row.id))
      );

      for (const row of preflightOrderSchedules.results || []) {
        if (!row.linked_category_id) {
          throw new GuardError(404, 'RESOURCE_NOT_FOUND', 'Ticket category not found.');
        }
        if (String(row.linked_category_branch_id || 'main') !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Ticket category belongs to another branch.');
        }
        if (row.promo_campaign_id && !row.linked_promo_id) {
          throw new GuardError(404, 'RESOURCE_NOT_FOUND', 'Promotion campaign not found.');
        }
        if (row.promo_campaign_id && String(row.linked_promo_branch_id || 'main') !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Promotion campaign belongs to another branch.');
        }
        if (!validScheduleIds.has(row.schedule_id)) {
          throw new GuardError(404, 'SCHEDULE_NOT_FOUND', 'Deferred revenue schedule not found in this branch.');
        }
      }
      for (const row of preflightSponsorSchedules.results || []) {
        if (row.promo_campaign_id && !row.linked_promo_id) {
          throw new GuardError(404, 'RESOURCE_NOT_FOUND', 'Promotion campaign not found.');
        }
        if (row.promo_campaign_id && String(row.linked_promo_branch_id || 'main') !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Promotion campaign belongs to another branch.');
        }
        if (!validScheduleIds.has(row.schedule_id)) {
          throw new GuardError(404, 'SCHEDULE_NOT_FOUND', 'Deferred revenue schedule not found in this branch.');
        }
      }

      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'recognize-revenue', requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = params.id;
      const evt = await env.DB.prepare(
        'SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, eventId)
        .first<ErpEventRecord>();
      if (!evt) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');

      const asOfDate = cleanText(body.as_of_date, 16) || todayIsoDate();
      if (asOfDate < evt.event_date) {
        throw new GuardError(
          409,
          'EVENT_DATE_NOT_REACHED',
          `Ticket revenue stays deferred in 2300/2310 until the event date (${evt.event_date}).`
        );
      }

      const [orderSchedules, sponsorSchedules] = await Promise.all([
        env.DB.prepare(
          `SELECT id, schedule_id
           FROM event_ticket_orders
           WHERE business_id = ? AND branch_id = ? AND event_id = ? AND deferred_status = 'DEFERRED' AND schedule_id IS NOT NULL
           LIMIT 200`
        )
          .bind(businessId, branchId, eventId)
          .all<{ id: string; schedule_id: string }>(),
        env.DB.prepare(
          `SELECT id, schedule_id
           FROM event_sponsors
           WHERE business_id = ? AND branch_id = ? AND event_id = ? AND schedule_id IS NOT NULL AND payment_status != 'CANCELLED'
           LIMIT 50`
        )
          .bind(businessId, branchId, eventId)
          .all<{ id: string; schedule_id: string }>(),
      ]);

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const allowSoftLock = ['admin', 'owner', 'accountant'].includes(ctx.role);
      const releasedSummaries: Array<{
        schedule_id: string;
        journal_id?: string;
        amount_minor: number;
      }> = [];
      const postStmts: D1Statement[] = [];

      for (const row of orderSchedules.results || []) {
        const res = await releaseDueAccountingSchedules(env.DB, {
          businessId,
          asOfDate,
          scheduleId: row.schedule_id,
          actorUid,
          allowAdjustingInSoftLock: allowSoftLock,
          nowIso,
        });
        for (const item of res.results) {
          if (item.status === 'POSTED') {
            releasedSummaries.push({
              schedule_id: item.schedule_id,
              journal_id: item.journal_id,
              amount_minor: item.amount_minor,
            });
            postStmts.push(
              env.DB.prepare(
                `UPDATE event_ticket_orders
                 SET deferred_status = 'RECOGNIZED',
                     release_journal_id = ?,
                     revenue_recognized_at = ?,
                     updated_at = ?
                 WHERE business_id = ? AND branch_id = ? AND id = ?`
              ).bind(item.journal_id || null, nowIso, nowIso, businessId, branchId, row.id)
            );
          }
        }
      }

      for (const sp of sponsorSchedules.results || []) {
        const res = await releaseDueAccountingSchedules(env.DB, {
          businessId,
          asOfDate,
          scheduleId: sp.schedule_id,
          actorUid,
          allowAdjustingInSoftLock: allowSoftLock,
          nowIso,
        });
        for (const item of res.results) {
          if (item.status === 'POSTED') {
            releasedSummaries.push({
              schedule_id: item.schedule_id,
              journal_id: item.journal_id,
              amount_minor: item.amount_minor,
            });
          }
        }
      }

      postStmts.push(
        env.DB.prepare(
          `UPDATE erp_events
           SET revenue_recognized = 1,
               recognized_at = COALESCE(recognized_at, ?),
               status = CASE WHEN status IN ('DRAFT','PUBLISHED','ON_SALE','CHECKIN_OPEN') THEN 'COMPLETED' ELSE status END,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(nowIso, nowIso, businessId, branchId, eventId)
      );

      const result = {
        ok: true,
        event_id: eventId,
        as_of_date: asOfDate,
        released_count: releasedSummaries.length,
        released_total_minor: releasedSummaries.reduce((s, r) => s + r.amount_minor, 0),
        releases: releasedSummaries,
      };
      postStmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'erp_events',
          eventId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, postStmts);

      return jsonResponse(result);
    });

    // -----------------------------------------------------------------------
    // 7. OFFLINE-CAPABLE QR CHECK-IN MANIFEST & BATCH SYNC
    // -----------------------------------------------------------------------
    router.get('/api/v2/events-erp/events/:id/checkin-manifest', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const eventId = params.id;
      const storedBranchId = await getEventsResourceBranchId(env.DB, businessId, 'erp_events', eventId, 'Event');
      const branchId = resolveEventsBranchId(ctx, storedBranchId, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sales.read', branchId);
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', eventId, branchId, 'Event', new Set(), true);

      const [evt, catsRes, ticketsRes, guestsRes] = await Promise.all([
        env.DB.prepare('SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, eventId)
          .first<ErpEventRecord>(),
        env.DB.prepare(
          'SELECT * FROM event_ticket_categories WHERE business_id = ? AND branch_id = ? AND event_id = ? LIMIT 100'
        )
          .bind(businessId, branchId, eventId)
          .all<EventTicketCategoryRecord>(),
        env.DB.prepare(
          'SELECT * FROM event_qr_tickets WHERE business_id = ? AND branch_id = ? AND event_id = ? ORDER BY issued_at ASC LIMIT 1000'
        )
          .bind(businessId, branchId, eventId)
          .all<EventQrTicketRecord>(),
        env.DB.prepare(
          'SELECT * FROM event_guests WHERE business_id = ? AND branch_id = ? AND event_id = ? ORDER BY full_name ASC LIMIT 500'
        )
          .bind(businessId, branchId, eventId)
          .all<EventGuestRecord>(),
      ]);

      if (!evt) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');

      return jsonResponse({
        ok: true,
        business_id: businessId,
        downloaded_at: new Date().toISOString(),
        event: evt,
        categories: catsRes.results || [],
        tickets: ticketsRes.results || [],
        guests: guestsRes.results || [],
      });
    });

    router.post('/api/v2/events-erp/checkin/sync', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const rawIdempotencyKey = requireIdempotencyKey(request, body);
      const parsedScans: OfflineCheckInScanItem[] = Array.isArray(body.scans)
        ? (body.scans as OfflineCheckInScanItem[]).slice(0, 100)
        : body.event_id && body.scan_input
          ? [
              {
                idempotency_key: rawIdempotencyKey,
                event_id: String(body.event_id),
                scan_input: String(body.scan_input),
                scanned_at: cleanText(body.scanned_at, 40) || new Date().toISOString(),
                device_id: cleanText(body.device_id, 64) || 'gate-terminal',
                operator_name: cleanText(body.operator_name, 64) || effectiveActorUid(ctx),
              },
            ]
          : [];

      if (parsedScans.length === 0) {
        throw new GuardError(400, 'EMPTY_SCANS', 'Provide scans array or event_id + scan_input.');
      }
      if (parsedScans.some((scan) => !cleanText(scan.event_id, 64))) {
        throw new GuardError(400, 'INVALID_SCAN_EVENT', 'Every scan must include an event_id.');
      }

      const eventIds = [...new Set(parsedScans.map((scan) => cleanText(scan.event_id, 64) as string))];
      if (eventIds.length > 5) {
        throw new GuardError(400, 'TOO_MANY_EVENTS', 'A check-in batch may contain at most five events.');
      }
      const eventPlaceholders = eventIds.map(() => '?').join(', ');
      const eventRows = await env.DB.prepare(
        `SELECT id, branch_id FROM erp_events
         WHERE business_id = ? AND id IN (${eventPlaceholders})`
      ).bind(businessId, ...eventIds).all<{ id: string; branch_id: string | null }>();
      const eventsById = new Map((eventRows.results || []).map((row) => [row.id, row]));
      const firstEvent = eventsById.get(eventIds[0]);
      if (!firstEvent) throw new GuardError(404, 'RESOURCE_NOT_FOUND', 'Event not found.');
      const firstEventBranch = String(firstEvent.branch_id || 'main');
      const branchId = resolveEventsBranchId(ctx, firstEventBranch, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      for (const evtId of eventIds) {
        const event = eventsById.get(evtId);
        if (!event) throw new GuardError(404, 'RESOURCE_NOT_FOUND', 'Event not found.');
        if (String(event.branch_id || 'main') !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Event belongs to another branch.');
        }
      }
      const batchIdemKey = scopeEventsIdempotencyKey(branchId, 'checkin-sync', rawIdempotencyKey);
      const rawScans: OfflineCheckInScanItem[] = parsedScans.map((scan) => ({
        ...scan,
        event_id: cleanText(scan.event_id, 64) as string,
        idempotency_key: scopeEventsIdempotencyKey(branchId, 'checkin-scan', scan.idempotency_key || rawIdempotencyKey),
      }));
      const replay = await checkIdempotencyReplay(env.DB, businessId, batchIdemKey);
      if (replay) return jsonResponse(replay);
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const ticketRes = await env.DB.prepare(
        `SELECT * FROM (
           SELECT ticket.*,
                  ROW_NUMBER() OVER (PARTITION BY ticket.event_id) AS event_row_no
           FROM event_qr_tickets ticket
           WHERE ticket.business_id = ?
             AND ticket.branch_id = ?
             AND ticket.event_id IN (${eventPlaceholders})
         )
         WHERE event_row_no <= 1000`
      ).bind(businessId, branchId, ...eventIds).all<EventQrTicketRecord>();
      const allTickets = ticketRes.results || [];

      const evaluated = evaluateOfflineQrCheckIns(allTickets, rawScans);
      const stmts: D1Statement[] = [];
      const updatedMap = new Map(allTickets.map((t) => [t.id, t.status]));

      for (const tk of evaluated.updated_tickets) {
        const prevStatus = updatedMap.get(tk.id);
        if (prevStatus !== 'CHECKED_IN' && tk.status === 'CHECKED_IN') {
          stmts.push(
            env.DB.prepare(
              `UPDATE event_qr_tickets
               SET status = 'CHECKED_IN',
                   checked_in_at = ?,
                   checked_in_by = ?,
                   checkin_device_id = ?,
                   checkin_mode = ?,
                   checkin_idempotency_key = ?,
                   updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ? AND status = 'VALID'`
            ).bind(
              tk.checked_in_at || nowIso,
              tk.checked_in_by || actorUid,
              tk.checkin_device_id || 'gate-terminal',
              rawScans.length > 1 ? 'OFFLINE_SYNC' : 'ONLINE',
              tk.checkin_idempotency_key || batchIdemKey,
              nowIso,
              businessId,
              branchId,
              tk.id
            ),
            env.DB.prepare(
              `UPDATE event_guests
               SET checked_in = 1, checked_in_at = COALESCE(checked_in_at, ?), updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND event_id = ? AND ticket_id = ?`
            ).bind(tk.checked_in_at || nowIso, nowIso, businessId, branchId, tk.event_id, tk.id)
          );
        }
      }

      const result = {
        ok: true,
        results: evaluated.results,
        checked_in_count: evaluated.results.filter((r) => r.outcome === 'CHECKED_IN').length,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          batchIdemKey,
          'event_qr_tickets',
          eventIds[0],
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result);
    });

    // -----------------------------------------------------------------------
    // 8. GUEST LIST MANAGEMENT
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/guests', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.event_id, 64) || '', body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'guests', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.event_id, 64), branchId, 'Event', new Set(), true);
      await assertEventsResourceBranch(env.DB, businessId, 'event_qr_tickets', cleanText(body.ticket_id, 64), branchId, 'QR ticket', new Set(), true);
      const requestedTicketId = cleanText(body.ticket_id, 64);
      if (requestedTicketId) {
        const ticketLink = await env.DB.prepare(
          'SELECT id FROM event_qr_tickets WHERE business_id = ? AND branch_id = ? AND event_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, cleanText(body.event_id, 64), requestedTicketId).first<{ id: string }>();
        if (!ticketLink) throw new GuardError(404, 'TICKET_NOT_FOUND', 'QR ticket does not belong to this event.');
      }
      await assertEventsResourceBranch(env.DB, businessId, 'event_guests', cleanText(body.id, 64), branchId, 'Guest', new Set(), true);
      const existingGuestId = cleanText(body.id, 64);
      if (existingGuestId) {
        const existingGuestLink = await env.DB.prepare(
          'SELECT event_id FROM event_guests WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, existingGuestId).first<{ event_id: string }>();
        if (existingGuestLink && existingGuestLink.event_id !== cleanText(body.event_id, 64)) {
          throw new GuardError(403, 'FORBIDDEN', 'Guest cannot be moved to another event.');
        }
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = cleanText(body.event_id, 64);
      const fullName = cleanText(body.full_name, 100);
      if (!eventId || !fullName) {
        throw new GuardError(400, 'INVALID_GUEST', 'event_id and full_name are required.');
      }

      const rawType = String(body.guest_type || 'VIP').trim().toUpperCase() as EventGuestType;
      const guestType: EventGuestType = VALID_GUEST_TYPES.has(rawType) ? rawType : 'VIP';
      const rawRsvp = String(body.rsvp_status || 'CONFIRMED').trim().toUpperCase() as EventGuestRsvpStatus;
      const rsvpStatus: EventGuestRsvpStatus = VALID_RSVP_STATUSES.has(rawRsvp) ? rawRsvp : 'CONFIRMED';

      const existingId = cleanText(body.id, 64);
      const existing = existingId
        ? await env.DB.prepare(
            'SELECT * FROM event_guests WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
          )
            .bind(businessId, branchId, existingId)
            .first<EventGuestRecord>()
            .catch(() => null)
        : null;

      const guestId = existing ? existing.id : existingId || nextId('egst');
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const checkedIn =
        body.checked_in === true || body.checked_in === 1
          ? 1
          : body.checked_in === false || body.checked_in === 0
            ? 0
            : existing?.checked_in || 0;
      const checkedInAt = checkedIn
        ? existing?.checked_in_at || nowIso
        : null;

      const guest: EventGuestRecord = {
        id: guestId,
        business_id: businessId,
        branch_id: existing?.branch_id || branchId,
        event_id: eventId,
        ticket_id: cleanText(body.ticket_id, 64) || existing?.ticket_id || null,
        full_name: fullName,
        phone: cleanText(body.phone, 32),
        email: cleanText(body.email, 120),
        guest_type: guestType,
        organization: cleanText(body.organization, 80),
        table_or_zone: cleanText(body.table_or_zone, 64),
        plus_ones: Math.max(0, Math.min(20, Math.trunc(Number(body.plus_ones ?? 0)))),
        rsvp_status: rsvpStatus,
        checked_in: checkedIn,
        checked_in_at: checkedInAt,
        dietary_notes: cleanText(body.dietary_notes, 160),
        notes: cleanText(body.notes, 200),
        idempotency_key: existing?.idempotency_key || idempotencyKey,
        created_by: existing?.created_by || actorUid,
        created_at: existing?.created_at || nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, guest };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO event_guests (
            id, business_id, branch_id, event_id, ticket_id, full_name, phone, email,
            guest_type, organization, table_or_zone, plus_ones, rsvp_status,
            checked_in, checked_in_at, dietary_notes, notes, idempotency_key,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            full_name = excluded.full_name,
            phone = excluded.phone,
            email = excluded.email,
            guest_type = excluded.guest_type,
            organization = excluded.organization,
            table_or_zone = excluded.table_or_zone,
            plus_ones = excluded.plus_ones,
            rsvp_status = excluded.rsvp_status,
            checked_in = excluded.checked_in,
            checked_in_at = excluded.checked_in_at,
            dietary_notes = excluded.dietary_notes,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          guest.id,
          businessId,
          guest.branch_id,
          eventId,
          guest.ticket_id,
          guest.full_name,
          guest.phone,
          guest.email,
          guest.guest_type,
          guest.organization,
          guest.table_or_zone,
          guest.plus_ones,
          guest.rsvp_status,
          guest.checked_in,
          guest.checked_in_at,
          guest.dietary_notes,
          guest.notes,
          guest.idempotency_key,
          guest.created_by,
          guest.created_at,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_guests',
          guestId,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, existing ? 200 : 201);
    });

    // -----------------------------------------------------------------------
    // 9. SPONSORS (pledge, deferred or immediate recognition, receipts & deliverables)
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/sponsors', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.event_id, 64) || '', body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'sponsors', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.event_id, 64), branchId, 'Event', new Set(), true);
      await assertEventsResourceBranch(env.DB, businessId, 'event_promo_campaigns', cleanText(body.promo_campaign_id, 64), branchId, 'Promotion campaign', new Set(), true);
      const promoCampaignId = cleanText(body.promo_campaign_id, 64);
      if (promoCampaignId) {
        const campaignLink = await env.DB.prepare(
          'SELECT id FROM event_promo_campaigns WHERE business_id = ? AND branch_id = ? AND event_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, cleanText(body.event_id, 64), promoCampaignId).first<{ id: string }>();
        if (!campaignLink) throw new GuardError(404, 'CAMPAIGN_NOT_FOUND', 'Promotion campaign does not belong to this event.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = cleanText(body.event_id, 64);
      const sponsorName = cleanText(body.sponsor_name, 100);
      if (!eventId || !sponsorName) {
        throw new GuardError(400, 'INVALID_SPONSOR', 'event_id and sponsor_name are required.');
      }

      const evt = await env.DB.prepare(
        'SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, eventId)
        .first<ErpEventRecord>();
      if (!evt) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');

      const actorUid = effectiveActorUid(ctx);
      const { policies } = await loadEventsPolicyAndTax(env.DB, businessId, actorUid, branchId);
      const nowIso = new Date().toISOString();
      const entryDate = cleanText(body.entry_date, 16) || nowIso.slice(0, 10);
      const legalEntityId = resolveLegalEntityId(ctx, evt.branch_id);

      const sponsorId = nextId('evspon');
      const pledgedMinor = Math.max(0, Math.trunc(Number(body.pledged_minor || 0)));
      const collectedMinor = Math.max(
        0,
        Math.min(pledgedMinor || Number.MAX_SAFE_INTEGER, Math.trunc(Number(body.collected_minor || 0)))
      );
      const paymentMethod = parsePaymentMethod(body.payment_method, 'bank');
      const tier = cleanText(body.tier, 40) || 'GOLD';
      const deliverablesPct = Math.max(
        0,
        Math.min(100, Math.trunc(Number(body.deliverables_completed_pct || 0)))
      );
      const deliverablesJson = Array.isArray(body.deliverables)
        ? JSON.stringify(body.deliverables)
        : cleanText(body.deliverables_json, 800);

      const deferPolicy = resolveEffectiveEventPolicy(policies, {
        branch_id: evt.branch_id,
        rule_key: 'SPONSOR_REVENUE_DEFER_UNTIL_EVENT',
        as_of_date: entryDate,
      });
      const deferSponsor = deferPolicy ? Number(deferPolicy.value_int) !== 0 : true;
      const deferAcctPolicy = resolveEffectiveEventPolicy(policies, {
        branch_id: evt.branch_id,
        rule_key: 'TICKET_DEFER_ACCOUNT_CODE',
        as_of_date: entryDate,
      });
      const deferAcctCode = deferAcctPolicy?.text_value === '2310' ? '2310' : '2300';

      const stmts: D1Statement[] = [];
      let arJournalId: string | null = null;
      let receiptJournalId: string | null = null;
      let scheduleId: string | null = null;

      await ensureEventCoaAccounts(env.DB, businessId);

      if (pledgedMinor > 0) {
        const pledgeJ = buildSponsorPledgeJournal({
          journal_id: nextId('j_spn'),
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: evt.branch_id,
          sponsor_id: sponsorId,
          sponsor_name: sponsorName,
          event_id: evt.id,
          event_title: evt.title,
          entry_date: entryDate,
          pledged_minor: pledgedMinor,
          defer_revenue: deferSponsor,
          defer_account_code: deferAcctCode,
          created_by: actorUid,
        });
        if (pledgeJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            pledgeJ,
            `${idempotencyKey}:ar`
          );
          arJournalId = built.journal_id;
          stmts.push(...built.statements);
        }

        if (deferSponsor) {
          scheduleId = nextId('sch');
          stmts.push(
            env.DB.prepare(
              `INSERT INTO accounting_schedules (
                id, business_id, legal_entity_id, branch_id, schedule_type, title, counterparty,
                source_account_code, recognition_account_code, settlement_account_code,
                tax_ty_cd, tax_minor, total_minor, recognized_minor, periods_total, periods_recognized,
                start_period_ym, next_release_date, cadence, status, origin_journal_id,
                verification_status, idempotency_key, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, 'DEFERRED_REVENUE', ?, ?, ?, '4026', '1100', 'D', 0, ?, 0, 1, 0, ?, ?, 'monthly', 'ACTIVE', ?, 'VERIFIED', ?, ?, ?, ?)`
            ).bind(
              scheduleId,
              businessId,
              legalEntityId,
              evt.branch_id,
              `Sponsorship (${sponsorName}): ${evt.title}`.slice(0, 140),
              sponsorName,
              deferAcctCode,
              pledgedMinor,
              entryDate.slice(0, 7),
              evt.event_date,
              arJournalId,
              `${idempotencyKey}:sch`,
              actorUid,
              nowIso,
              nowIso
            ),
            env.DB.prepare(
              `INSERT INTO accounting_schedule_lines (
                id, business_id, schedule_id, seq, period_ym, release_date, amount_minor, status
              ) VALUES (?, ?, ?, 1, ?, ?, ?, 'PENDING')`
            ).bind(
              `${scheduleId}_l1`,
              businessId,
              scheduleId,
              evt.event_date.slice(0, 7),
              evt.event_date,
              pledgedMinor
            )
          );
        }
      }

      if (collectedMinor > 0) {
        const colJ = buildSponsorCollectionJournal({
          journal_id: nextId('j_spnr'),
          business_id: businessId,
          legal_entity_id: legalEntityId,
          branch_id: evt.branch_id,
          sponsor_id: sponsorId,
          sponsor_name: sponsorName,
          event_id: evt.id,
          event_title: evt.title,
          entry_date: entryDate,
          amount_minor: collectedMinor,
          payment_method: paymentMethod,
          created_by: actorUid,
        });
        if (colJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            colJ,
            `${idempotencyKey}:rcpt`
          );
          receiptJournalId = built.journal_id;
          stmts.push(...built.statements);
        }
      }

      const paymentStatus: EventSponsorRecord['payment_status'] =
        pledgedMinor > 0 && collectedMinor >= pledgedMinor
          ? 'PAID'
          : collectedMinor > 0
            ? 'PARTIAL'
            : 'PLEDGED';

      const sponsor: EventSponsorRecord = {
        id: sponsorId,
        business_id: businessId,
        branch_id: evt.branch_id,
        event_id: eventId,
        sponsor_name: sponsorName,
        tier,
        contact_name: cleanText(body.contact_name, 80),
        contact_phone: cleanText(body.contact_phone, 32),
        contact_email: cleanText(body.contact_email, 120),
        pledged_minor: pledgedMinor,
        collected_minor: collectedMinor,
        promo_campaign_id: cleanText(body.promo_campaign_id, 64),
        deliverables_json: deliverablesJson,
        deliverables_completed_pct: deliverablesPct,
        payment_status: paymentStatus,
        schedule_id: scheduleId,
        ar_journal_id: arJournalId,
        receipt_journal_id: receiptJournalId,
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, sponsor };
      stmts.push(
        env.DB.prepare(
          `INSERT INTO event_sponsors (
            id, business_id, branch_id, event_id, sponsor_name, tier, contact_name, contact_phone,
            contact_email, pledged_minor, collected_minor, promo_campaign_id, deliverables_json,
            deliverables_completed_pct, payment_status, schedule_id, ar_journal_id, receipt_journal_id,
            notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          sponsor.id,
          businessId,
          sponsor.branch_id,
          eventId,
          sponsorName,
          tier,
          sponsor.contact_name,
          sponsor.contact_phone,
          sponsor.contact_email,
          pledgedMinor,
          collectedMinor,
          sponsor.promo_campaign_id,
          deliverablesJson,
          deliverablesPct,
          paymentStatus,
          scheduleId,
          arJournalId,
          receiptJournalId,
          sponsor.notes,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_sponsors',
          sponsorId,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/events-erp/sponsors/:id/collect', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const storedBranchId = await getEventsResourceBranchId(env.DB, businessId, 'event_sponsors', params.id, 'Sponsor');
      const branchId = resolveEventsBranchId(ctx, storedBranchId, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      await assertEventsResourceBranch(env.DB, businessId, 'event_sponsors', params.id, branchId, 'Sponsor', new Set(), true);
      
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'sponsor-collect', requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const sp = await env.DB.prepare(
        'SELECT * FROM event_sponsors WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, params.id)
        .first<EventSponsorRecord>();
      if (!sp) throw new GuardError(404, 'SPONSOR_NOT_FOUND', 'Sponsor not found.');

      const evt = await env.DB.prepare(
        'SELECT id, title FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, sp.event_id)
        .first<{ id: string; title: string }>();

      const addCollectedMinor = Math.max(0, Math.trunc(Number(body.amount_minor || 0)));
      const nextDeliverablesPct =
        body.deliverables_completed_pct !== undefined
          ? Math.max(0, Math.min(100, Math.trunc(Number(body.deliverables_completed_pct))))
          : sp.deliverables_completed_pct;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let rcptJournalId = sp.receipt_journal_id || null;

      if (addCollectedMinor > 0) {
        const colJ = buildSponsorCollectionJournal({
          journal_id: nextId('j_spnc'),
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, sp.branch_id),
          branch_id: sp.branch_id,
          sponsor_id: sp.id,
          sponsor_name: sp.sponsor_name,
          event_id: sp.event_id,
          event_title: evt?.title || sp.event_id,
          entry_date: cleanText(body.entry_date, 16) || nowIso.slice(0, 10),
          amount_minor: addCollectedMinor,
          payment_method: parsePaymentMethod(body.payment_method, 'bank'),
          created_by: actorUid,
        });
        if (colJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            colJ,
            idempotencyKey
          );
          rcptJournalId = built.journal_id;
          stmts.push(...built.statements);
        }
      }

      const nextCollected = sp.collected_minor + addCollectedMinor;
      const nextStatus: EventSponsorRecord['payment_status'] =
        sp.pledged_minor > 0 && nextCollected >= sp.pledged_minor
          ? 'PAID'
          : nextCollected > 0
            ? 'PARTIAL'
            : sp.payment_status;

      stmts.push(
        env.DB.prepare(
          `UPDATE event_sponsors
           SET collected_minor = ?,
               payment_status = ?,
               deliverables_completed_pct = ?,
               receipt_journal_id = COALESCE(?, receipt_journal_id),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          nextCollected,
          nextStatus,
          nextDeliverablesPct,
          rcptJournalId,
          nowIso,
          businessId,
          branchId,
          sp.id
        )
      );

      const result = {
        ok: true,
        sponsor_id: sp.id,
        collected_minor: nextCollected,
        payment_status: nextStatus,
        deliverables_completed_pct: nextDeliverablesPct,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_sponsors',
          sp.id,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result);
    });

    // -----------------------------------------------------------------------
    // 10. EVENT VENDORS (suppliers for sound, tents, catering, deliverables, payables)
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/vendors', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.event_id, 64) || '', body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'vendors', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.event_id, 64), branchId, 'Event', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = cleanText(body.event_id, 64);
      const vendorName = cleanText(body.vendor_name, 100);
      if (!eventId || !vendorName) {
        throw new GuardError(400, 'INVALID_VENDOR', 'event_id and vendor_name are required.');
      }
      const evt = await env.DB.prepare(
        'SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, eventId)
        .first<ErpEventRecord>();
      if (!evt) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');

      const actorUid = effectiveActorUid(ctx);
      const nowIso = new Date().toISOString();
      const entryDate = cleanText(body.entry_date, 16) || nowIso.slice(0, 10);
      const vendorId = nextId('evvnd');
      const serviceCategory = cleanText(body.service_category, 64) || 'Sound & Lighting';
      const contractedMinor = Math.max(0, Math.trunc(Number(body.contracted_minor || 0)));
      const paidMinor = Math.max(0, Math.min(contractedMinor || Number.MAX_SAFE_INTEGER, Math.trunc(Number(body.paid_minor || 0))));
      const deliverablesJson = Array.isArray(body.deliverables)
        ? JSON.stringify(body.deliverables)
        : cleanText(body.deliverables_json, 800);

      const stmts: D1Statement[] = [];
      let billJournalId: string | null = null;
      let payJournalId: string | null = null;
      await ensureEventCoaAccounts(env.DB, businessId);

      if (contractedMinor > 0 && body.post_payable_bill !== false) {
        const billJ = buildVendorContractBillJournal({
          journal_id: nextId('j_evb'),
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, evt.branch_id),
          branch_id: evt.branch_id,
          vendor_id: vendorId,
          vendor_name: vendorName,
          service_category: serviceCategory,
          event_id: evt.id,
          event_title: evt.title,
          entry_date: entryDate,
          contracted_minor: contractedMinor,
          created_by: actorUid,
        });
        if (billJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            billJ,
            `${idempotencyKey}:bill`
          );
          billJournalId = built.journal_id;
          stmts.push(...built.statements);
        }
      }

      if (paidMinor > 0) {
        const payJ = buildVendorSettlementJournal({
          journal_id: nextId('j_evp'),
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, evt.branch_id),
          branch_id: evt.branch_id,
          vendor_id: vendorId,
          vendor_name: vendorName,
          event_id: evt.id,
          entry_date: entryDate,
          amount_minor: paidMinor,
          payment_method: parsePaymentMethod(body.payment_method, 'mpesa'),
          created_by: actorUid,
        });
        if (payJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            payJ,
            `${idempotencyKey}:pay`
          );
          payJournalId = built.journal_id;
          stmts.push(...built.statements);
        }
      }

      const paymentStatus: EventVendorRecord['payment_status'] =
        contractedMinor > 0 && paidMinor >= contractedMinor
          ? 'PAID'
          : paidMinor > 0
            ? 'PARTIAL'
            : 'UNPAID';

      const vendor: EventVendorRecord = {
        id: vendorId,
        business_id: businessId,
        branch_id: evt.branch_id,
        event_id: eventId,
        vendor_name: vendorName,
        service_category: serviceCategory,
        contact_name: cleanText(body.contact_name, 80),
        contact_phone: cleanText(body.contact_phone, 32),
        contracted_minor: contractedMinor,
        paid_minor: paidMinor,
        deliverables_json: deliverablesJson,
        delivery_status: (cleanText(body.delivery_status, 24)?.toUpperCase() as EventVendorRecord['delivery_status']) || 'CONTRACTED',
        payment_status: paymentStatus,
        bill_journal_id: billJournalId,
        payment_journal_id: payJournalId,
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, vendor };
      stmts.push(
        env.DB.prepare(
          `INSERT INTO event_vendors (
            id, business_id, branch_id, event_id, vendor_name, service_category,
            contact_name, contact_phone, contracted_minor, paid_minor, deliverables_json,
            delivery_status, payment_status, bill_journal_id, payment_journal_id, notes,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          vendor.id,
          businessId,
          vendor.branch_id,
          eventId,
          vendorName,
          serviceCategory,
          vendor.contact_name,
          vendor.contact_phone,
          contractedMinor,
          paidMinor,
          deliverablesJson,
          vendor.delivery_status,
          paymentStatus,
          billJournalId,
          payJournalId,
          vendor.notes,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_vendors',
          vendorId,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      await syncConsumerEventMetrics(env.DB, businessId, ctx.uid, eventId);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/events-erp/vendors/:id/pay', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const storedBranchId = await getEventsResourceBranchId(env.DB, businessId, 'event_vendors', params.id, 'Vendor');
      const branchId = resolveEventsBranchId(ctx, storedBranchId, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      await assertEventsResourceBranch(env.DB, businessId, 'event_vendors', params.id, branchId, 'Vendor', new Set(), true);
      
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'vendor-pay', requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const vnd = await env.DB.prepare(
        'SELECT * FROM event_vendors WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, params.id)
        .first<EventVendorRecord>();
      if (!vnd) throw new GuardError(404, 'VENDOR_NOT_FOUND', 'Vendor not found.');

      const amountMinor = Math.max(0, Math.trunc(Number(body.amount_minor || 0)));
      const nextDeliveryStatus =
        cleanText(body.delivery_status, 24)?.toUpperCase() || vnd.delivery_status;
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let payJournalId = vnd.payment_journal_id || null;

      if (amountMinor > 0) {
        const payJ = buildVendorSettlementJournal({
          journal_id: nextId('j_evp'),
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, vnd.branch_id),
          branch_id: vnd.branch_id,
          vendor_id: vnd.id,
          vendor_name: vnd.vendor_name,
          event_id: vnd.event_id,
          entry_date: cleanText(body.entry_date, 16) || nowIso.slice(0, 10),
          amount_minor: amountMinor,
          payment_method: parsePaymentMethod(body.payment_method, 'mpesa'),
          created_by: actorUid,
        });
        if (payJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            payJ,
            idempotencyKey
          );
          payJournalId = built.journal_id;
          stmts.push(...built.statements);
        }
      }

      const nextPaid = vnd.paid_minor + amountMinor;
      const nextStatus: EventVendorRecord['payment_status'] =
        vnd.contracted_minor > 0 && nextPaid >= vnd.contracted_minor
          ? 'PAID'
          : nextPaid > 0
            ? 'PARTIAL'
            : vnd.payment_status;

      stmts.push(
        env.DB.prepare(
          `UPDATE event_vendors
           SET paid_minor = ?,
               payment_status = ?,
               delivery_status = ?,
               payment_journal_id = COALESCE(?, payment_journal_id),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          nextPaid,
          nextStatus,
          nextDeliveryStatus,
          payJournalId,
          nowIso,
          businessId,
          branchId,
          vnd.id
        )
      );

      const result = {
        ok: true,
        vendor_id: vnd.id,
        paid_minor: nextPaid,
        payment_status: nextStatus,
        delivery_status: nextDeliveryStatus,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_vendors',
          vnd.id,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result);
    });

    // -----------------------------------------------------------------------
    // 11. EVENT BUDGET LINES & EXPENSES AGAINST BUDGET
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/budget-lines', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.event_id, 64) || '', body.branch_id);
      requirePermission(ctx, 'purchases.create', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'budget-lines', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.event_id, 64), branchId, 'Event', new Set(), true);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = cleanText(body.event_id, 64);
      const category = cleanText(body.category, 64);
      const lineName = cleanText(body.line_name, 100);
      const plannedMinor = Math.max(0, Math.trunc(Number(body.planned_minor || 0)));
      if (!eventId || !category || !lineName) {
        throw new GuardError(
          400,
          'INVALID_BUDGET_LINE',
          'event_id, category, and line_name are required.'
        );
      }

      const id = nextId('evbdg');
      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const budgetLine: EventBudgetLineRecord = {
        id,
        business_id: businessId,
        branch_id: branchId,
        event_id: eventId,
        category,
        line_name: lineName,
        planned_minor: plannedMinor,
        actual_minor: 0,
        notes: cleanText(body.notes, 200),
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, budget_line: budgetLine };
      await runBatches(env.DB, [
        env.DB.prepare(
          `INSERT INTO event_budget_lines (
            id, business_id, branch_id, event_id, category, line_name, planned_minor,
            actual_minor, notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
        ).bind(
          id,
          businessId,
          branchId,
          eventId,
          category,
          lineName,
          plannedMinor,
          budgetLine.notes,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_budget_lines',
          id,
          result,
          nowIso
        ),
      ]);

      return jsonResponse(result, 201);
    });

    router.post('/api/v2/events-erp/expenses', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.event_id, 64) || '', body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'expenses', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.event_id, 64), branchId, 'Event', new Set(), true);
      await assertEventsResourceBranch(env.DB, businessId, 'event_budget_lines', cleanText(body.budget_line_id, 64), branchId, 'Budget line', new Set(), true);
      const preflightBudgetLineId = cleanText(body.budget_line_id, 64);
      if (preflightBudgetLineId) {
        const budgetLink = await env.DB.prepare(
          'SELECT id FROM event_budget_lines WHERE business_id = ? AND branch_id = ? AND event_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, cleanText(body.event_id, 64), preflightBudgetLineId).first<{ id: string }>();
        if (!budgetLink) throw new GuardError(404, 'BUDGET_LINE_NOT_FOUND', 'Budget line does not belong to this event.');
      }
      await assertEventsResourceBranch(env.DB, businessId, 'event_vendors', cleanText(body.vendor_id, 64), branchId, 'Vendor', new Set(), true);
      const expenseVendorId = cleanText(body.vendor_id, 64);
      if (expenseVendorId) {
        const vendorLink = await env.DB.prepare(
          'SELECT id FROM event_vendors WHERE business_id = ? AND branch_id = ? AND event_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, cleanText(body.event_id, 64), expenseVendorId).first<{ id: string }>();
        if (!vendorLink) throw new GuardError(404, 'VENDOR_NOT_FOUND', 'Vendor does not belong to this event.');
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = cleanText(body.event_id, 64);
      const category = cleanText(body.category, 64) || 'Production';
      const description = cleanText(body.description, 160);
      const grossTotalMinor = Math.trunc(Number(body.total_minor || 0));
      if (!eventId || !description || grossTotalMinor <= 0) {
        throw new GuardError(
          400,
          'INVALID_EXPENSE',
          'event_id, description, and positive total_minor are required.'
        );
      }

      const actorUid = effectiveActorUid(ctx);
      const [evt, policyTax] = await Promise.all([
        env.DB.prepare('SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1')
          .bind(businessId, branchId, eventId)
          .first<ErpEventRecord>(),
        loadEventsPolicyAndTax(env.DB, businessId, actorUid, branchId),
      ]);
      if (!evt) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');

      const nowIso = new Date().toISOString();
      const expenseDate = cleanText(body.expense_date, 16) || nowIso.slice(0, 10);
      const defaultTaxPol = resolveEffectiveEventPolicy(policyTax.policies, {
        branch_id: evt.branch_id,
        rule_key: 'DEFAULT_EXPENSE_TAX_TY_CD',
        as_of_date: expenseDate,
      });
      const taxTyCd =
        cleanText(body.tax_ty_cd, 4)?.toUpperCase() || defaultTaxPol?.text_value || 'D';
      const taxInclusive = body.tax_inclusive !== false && body.tax_inclusive !== 0;

      let pricing: ReturnType<typeof computeTicketOrderPricingMinor>;
      try {
        pricing = computeTicketOrderPricingMinor({
          qty: 1,
          unit_price_minor: grossTotalMinor,
          tax_ty_cd: taxTyCd,
          tax_inclusive: taxInclusive,
          tax_rules: policyTax.taxRules,
          as_of_date: expenseDate,
        });
      } catch (err) {
        handleDomainError(err);
      }

      const expenseId = nextId('evexp');
      const budgetLineId = cleanText(body.budget_line_id, 64);
      const vendorId = cleanText(body.vendor_id, 64);
      const paymentMethod = parsePaymentMethod(body.payment_method, 'mpesa');
      const paymentReference = cleanText(body.payment_reference, 64);
      const rawStage = cleanText(body.expense_stage, 24)?.toUpperCase() as EventExpenseStage | null;
      const inferredStage: EventExpenseStage =
        expenseDate > evt.event_date || evt.status === 'COMPLETED' || evt.revenue_recognized === 1
          ? 'POST_EVENT'
          : expenseDate === evt.event_date || evt.status === 'CHECKIN_OPEN'
            ? 'DURING_EVENT'
            : 'PRE_EVENT';
      const expenseStage: EventExpenseStage =
        rawStage && VALID_EXPENSE_STAGES.has(rawStage) ? rawStage : inferredStage;
      const isUnprecedented =
        body.is_unprecedented === true || body.is_unprecedented === 1
          ? 1
          : body.is_unprecedented === false || body.is_unprecedented === 0
            ? 0
            : (expenseStage === 'POST_EVENT' || expenseStage === 'DURING_EVENT') && !budgetLineId
              ? 1
              : 0;
      const paymentStatus: EventExpensePaymentStatus =
        paymentMethod === 'credit' ? 'UNPAID' : 'PAID';
      const notes = cleanText(body.notes, 240);

      const stmts: D1Statement[] = [];
      let journalId: string | null = null;
      await ensureEventCoaAccounts(env.DB, businessId);

      // Unprecedented during-event and post-event expenses always post cleanly to GL
      // even after the event date or after deferred ticket revenue has been recognized.
      const expJ = buildEventExpenseJournal({
        journal_id: nextId('j_evx'),
        business_id: businessId,
        legal_entity_id: resolveLegalEntityId(ctx, evt.branch_id),
        branch_id: evt.branch_id,
        expense_id: expenseId,
        event_id: evt.id,
        event_title: evt.title,
        category,
        description,
        expense_date: expenseDate,
        net_minor: pricing.net_minor,
        input_vat_minor: pricing.tax_minor,
        total_minor: pricing.total_minor,
        payment_method: paymentMethod,
        expense_stage: expenseStage,
        is_unprecedented: Boolean(isUnprecedented),
        created_by: actorUid,
      });
      if (expJ) {
        const built = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          expJ,
          idempotencyKey
        );
        journalId = built.journal_id;
        stmts.push(...built.statements);
      }

      const expense: EventExpenseRecord = {
        id: expenseId,
        business_id: businessId,
        branch_id: evt.branch_id,
        event_id: eventId,
        budget_line_id: budgetLineId,
        vendor_id: vendorId,
        category,
        description,
        expense_date: expenseDate,
        tax_ty_cd: taxTyCd,
        net_minor: pricing.net_minor,
        input_vat_minor: pricing.tax_minor,
        total_minor: pricing.total_minor,
        payment_method: paymentMethod,
        payment_reference: paymentReference,
        expense_stage: expenseStage,
        is_unprecedented: isUnprecedented,
        payment_status: paymentStatus,
        settled_at: paymentStatus === 'PAID' ? nowIso : null,
        settlement_journal_id: null,
        settlement_method: paymentStatus === 'PAID' ? paymentMethod : null,
        notes,
        journal_id: journalId,
        status: 'POSTED',
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      stmts.push(
        env.DB.prepare(
          `INSERT INTO event_expenses (
            id, business_id, branch_id, event_id, budget_line_id, vendor_id, category,
            description, expense_date, tax_ty_cd, net_minor, input_vat_minor, total_minor,
            payment_method, payment_reference, expense_stage, is_unprecedented, payment_status,
            settled_at, settlement_journal_id, settlement_method, notes,
            journal_id, status, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 'POSTED', ?, ?, ?, ?)`
        ).bind(
          expense.id,
          businessId,
          expense.branch_id,
          eventId,
          budgetLineId,
          vendorId,
          category,
          description,
          expenseDate,
          taxTyCd,
          pricing.net_minor,
          pricing.tax_minor,
          pricing.total_minor,
          paymentMethod,
          paymentReference,
          expenseStage,
          isUnprecedented,
          paymentStatus,
          expense.settled_at,
          expense.settlement_method,
          notes,
          journalId,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        )
      );

      if (budgetLineId) {
        stmts.push(
          env.DB.prepare(
            `UPDATE event_budget_lines
             SET actual_minor = actual_minor + ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(pricing.total_minor, nowIso, businessId, branchId, budgetLineId)
        );
      }

      const result = { ok: true, expense };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_expenses',
          expenseId,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);
      await syncConsumerEventMetrics(env.DB, businessId, ctx.uid, eventId);
      await appendAuditEventD1(env.DB, {
        businessId,
        branchId: evt.branch_id,
        actorUid,
        actorRole: ctx.role,
        eventType: isUnprecedented ? 'events_erp.unprecedented_expense_logged' : 'events_erp.expense_logged',
        entityType: 'event_expense',
        entityId: expenseId,
        payload: {
          event_id: eventId,
          expense_stage: expenseStage,
          is_unprecedented: Boolean(isUnprecedented),
          total_minor: pricing.total_minor,
        },
      }).catch(() => undefined);

      return jsonResponse(result, 201);
    });

    router.post('/api/v2/events-erp/expenses/:id/settle', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const storedBranchId = await getEventsResourceBranchId(env.DB, businessId, 'event_expenses', params.id, 'Event expense');
      const branchId = resolveEventsBranchId(ctx, storedBranchId, body.branch_id);
      requirePermission(ctx, 'ledger.post', branchId);
      await assertEventsResourceBranch(env.DB, businessId, 'event_expenses', params.id, branchId, 'Event expense', new Set(), true);
      
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'expense-settle', requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const exp = await env.DB.prepare(
        'SELECT * FROM event_expenses WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, params.id)
        .first<EventExpenseRecord>();
      if (!exp) throw new GuardError(404, 'EXPENSE_NOT_FOUND', 'Event expense not found.');
      if (exp.status === 'VOID') {
        throw new GuardError(409, 'EXPENSE_VOIDED', 'Cannot settle a voided expense.');
      }
      if (exp.payment_status === 'PAID' || exp.payment_status === 'SETTLED') {
        throw new GuardError(409, 'EXPENSE_ALREADY_SETTLED', 'This expense has already been paid/settled.');
      }

      const evt = await env.DB.prepare(
        'SELECT id, title, branch_id FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, exp.event_id)
        .first<{ id: string; title: string; branch_id: string }>();

      const settleMethod = parsePaymentMethod(body.payment_method, 'mpesa');
      if (settleMethod === 'credit') {
        throw new GuardError(400, 'INVALID_SETTLEMENT_METHOD', 'Choose cash, mpesa, or bank to settle AP.');
      }
      const nowIso = new Date().toISOString();
      const entryDate = cleanText(body.entry_date, 16) || nowIso.slice(0, 10);
      const paymentRef = cleanText(body.payment_reference, 64) || exp.payment_reference || null;
      const actorUid = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let settlementJournalId: string | null = null;

      await ensureEventCoaAccounts(env.DB, businessId);
      const settleJ = buildEventExpenseSettlementJournal({
        journal_id: nextId('j_evxs'),
        business_id: businessId,
        legal_entity_id: resolveLegalEntityId(ctx, exp.branch_id),
        branch_id: exp.branch_id,
        expense_id: exp.id,
        event_id: exp.event_id,
        event_title: evt?.title || exp.event_id,
        description: exp.description,
        entry_date: entryDate,
        amount_minor: exp.total_minor,
        payment_method: settleMethod,
        created_by: actorUid,
      });
      if (settleJ) {
        const built = await buildJournalStatementsForBusiness(
          env.DB,
          businessId,
          settleJ,
          idempotencyKey
        );
        settlementJournalId = built.journal_id;
        stmts.push(...built.statements);
      }

      stmts.push(
        env.DB.prepare(
          `UPDATE event_expenses
           SET payment_status = 'SETTLED',
               settled_at = ?,
               settlement_journal_id = COALESCE(?, settlement_journal_id),
               settlement_method = ?,
               payment_reference = COALESCE(?, payment_reference),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          nowIso,
          settlementJournalId,
          settleMethod,
          paymentRef,
          nowIso,
          businessId,
          branchId,
          exp.id
        )
      );

      const updatedExpense: EventExpenseRecord = {
        ...exp,
        payment_status: 'SETTLED',
        settled_at: nowIso,
        settlement_journal_id: settlementJournalId,
        settlement_method: settleMethod,
        payment_reference: paymentRef,
        updated_at: nowIso,
      };
      const result = { ok: true, expense: updatedExpense };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_expenses',
          exp.id,
          result,
          nowIso
        )
      );
      await runBatches(env.DB, stmts);

      return jsonResponse(result);
    });

    // -----------------------------------------------------------------------
    // 12. REFUNDS (handles both unreleased DEFERRED_REVENUE & post-event returns)
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/refunds', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const orderId = cleanText(body.order_id, 64);
      if (!orderId) throw new GuardError(400, 'INVALID_REFUND', 'order_id is required.');
      const authOrder = await env.DB.prepare(
        'SELECT * FROM event_ticket_orders WHERE business_id = ? AND id = ? LIMIT 1'
      ).bind(businessId, orderId).first<EventTicketOrderRecord>();
      if (!authOrder) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Ticket order not found.');
      const branchId = resolveEventsBranchId(ctx, authOrder.branch_id, body.branch_id);
      requirePermission(ctx, 'sales.void', branchId);
      await assertEventsResourceBranch(env.DB, businessId, 'event_ticket_orders', orderId, branchId, 'Ticket order', new Set(), true);
      const requestedTicketId = cleanText(body.ticket_id, 64);
      if (requestedTicketId) {
        await assertEventsResourceBranch(env.DB, businessId, 'event_qr_tickets', requestedTicketId, branchId, 'QR ticket', new Set(), true);
        const ticketLink = await env.DB.prepare(
          'SELECT id FROM event_qr_tickets WHERE business_id = ? AND branch_id = ? AND event_id = ? AND order_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, branchId, authOrder.event_id, orderId, requestedTicketId).first<{ id: string }>();
        if (!ticketLink) throw new GuardError(404, 'TICKET_NOT_FOUND', 'Ticket does not belong to this order.');
      }
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'refunds', requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const reason = cleanText(body.reason, 200) || 'Attendee refund requested';

      const actorUid = effectiveActorUid(ctx);
      const [order, orderTicketsRes, policyTax] = await Promise.all([
        env.DB.prepare(
          'SELECT * FROM event_ticket_orders WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, branchId, orderId)
          .first<EventTicketOrderRecord>(),
        env.DB.prepare(
          `SELECT * FROM event_qr_tickets
           WHERE business_id = ? AND branch_id = ? AND order_id = ? AND status IN ('VALID', 'CHECKED_IN')
           ORDER BY issued_at ASC
           LIMIT 50`
        )
          .bind(businessId, branchId, orderId)
          .all<EventQrTicketRecord>(),
        loadEventsPolicyAndTax(env.DB, businessId, actorUid, branchId),
      ]);

      if (!order) throw new GuardError(404, 'ORDER_NOT_FOUND', 'Ticket order not found.');
      const evt = await env.DB.prepare(
        'SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, order.event_id)
        .first<ErpEventRecord>();
      if (!evt) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');

      const availableTickets = orderTicketsRes.results || [];
      let targetTickets: EventQrTicketRecord[] = [];
      if (requestedTicketId) {
        const match = availableTickets.find((t) => t.id === requestedTicketId);
        if (!match) {
          throw new GuardError(409, 'TICKET_NOT_REFUNDABLE', 'Selected ticket is already refunded or invalid.');
        }
        targetTickets = [match];
      } else {
        const qtyReq = Math.max(1, Math.trunc(Number(body.qty_refunded || 1)));
        if (qtyReq > availableTickets.length) {
          throw new GuardError(
            409,
            'INSUFFICIENT_REFUNDABLE_TICKETS',
            `Only ${availableTickets.length} ticket(s) available to refund on this order.`
          );
        }
        targetTickets = availableTickets.slice(0, qtyReq);
      }

      const qtyRefunded = targetTickets.length;
      const remainingQtyBefore = Math.max(1, order.qty - order.refunded_qty);
      const remainingTotalBefore = Math.max(0, order.total_minor - order.refunded_minor);
      const proRataTotalMinor =
        qtyRefunded === remainingQtyBefore
          ? remainingTotalBefore
          : Math.round((order.total_minor * qtyRefunded) / order.qty);
      const proRataTaxMinor =
        qtyRefunded === remainingQtyBefore
          ? Math.max(0, order.tax_minor - Math.round((order.tax_minor * order.refunded_qty) / order.qty))
          : Math.round((order.tax_minor * qtyRefunded) / order.qty);
      const netReversedMinor = Math.max(0, proRataTotalMinor - proRataTaxMinor);

      const nowIso = new Date().toISOString();
      const refundDate = cleanText(body.refund_date, 16) || nowIso.slice(0, 10);
      const feePolicy = resolveEffectiveEventPolicy(policyTax.policies, {
        branch_id: order.branch_id,
        rule_key: 'DEFAULT_REFUND_FEE_BPS',
        as_of_date: refundDate,
      });
      const feeBps =
        body.fee_bps !== undefined
          ? Math.max(0, Math.min(5000, Math.trunc(Number(body.fee_bps))))
          : Math.max(0, Math.min(5000, Number(feePolicy?.value_int || 0)));
      const feeRetainedMinor = Math.round((proRataTotalMinor * feeBps) / 10_000);
      const refundMinor = Math.max(0, proRataTotalMinor - feeRetainedMinor);

      const wasDeferred = order.deferred_status === 'DEFERRED';
      const deferAcctPolicy = resolveEffectiveEventPolicy(policyTax.policies, {
        branch_id: order.branch_id,
        rule_key: 'TICKET_DEFER_ACCOUNT_CODE',
        as_of_date: refundDate,
      });
      const deferAcctCode = deferAcctPolicy?.text_value === '2310' ? '2310' : '2300';
      const paymentMethod = parsePaymentMethod(body.payment_method, order.payment_method);

      const refundId = nextId('evref');
      const stmts: D1Statement[] = [];
      let journalId: string | null = null;
      await ensureEventCoaAccounts(env.DB, businessId);

      if (proRataTotalMinor > 0) {
        const refJ = buildTicketRefundJournal({
          journal_id: nextId('j_evrf'),
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, order.branch_id),
          branch_id: order.branch_id,
          refund_id: refundId,
          order_no: order.order_no,
          event_id: evt.id,
          event_title: evt.title,
          refund_date: refundDate,
          payment_method: paymentMethod,
          was_deferred: wasDeferred,
          defer_account_code: deferAcctCode,
          net_reversed_minor: netReversedMinor,
          tax_reversed_minor: proRataTaxMinor,
          fee_retained_minor: feeRetainedMinor,
          refund_minor: refundMinor,
          created_by: actorUid,
        });
        if (refJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            refJ,
            idempotencyKey
          );
          journalId = built.journal_id;
          stmts.push(...built.statements);
        }
      }

      // If still deferred in accounting_schedules, reduce or cancel pending schedule line
      if (wasDeferred && order.schedule_id && netReversedMinor > 0) {
        const isFullRefund = qtyRefunded >= remainingQtyBefore;
        if (isFullRefund) {
          stmts.push(
            env.DB.prepare(
              `UPDATE accounting_schedule_lines
               SET status = 'CANCELLED', amount_minor = 0
               WHERE business_id = ? AND schedule_id = ? AND status = 'PENDING'
                 AND EXISTS (
                   SELECT 1 FROM accounting_schedules s
                   WHERE s.business_id = accounting_schedule_lines.business_id
                     AND s.id = accounting_schedule_lines.schedule_id
                     AND s.branch_id = ?
                 )`
            ).bind(businessId, order.schedule_id, branchId),
            env.DB.prepare(
              `UPDATE accounting_schedules
               SET status = 'CANCELLED', total_minor = 0, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(nowIso, businessId, branchId, order.schedule_id)
          );
        } else {
          stmts.push(
            env.DB.prepare(
              `UPDATE accounting_schedule_lines
               SET amount_minor = MAX(0, amount_minor - ?)
               WHERE business_id = ? AND schedule_id = ? AND status = 'PENDING'
                 AND EXISTS (
                   SELECT 1 FROM accounting_schedules s
                   WHERE s.business_id = accounting_schedule_lines.business_id
                     AND s.id = accounting_schedule_lines.schedule_id
                     AND s.branch_id = ?
                 )`
            ).bind(netReversedMinor, businessId, order.schedule_id, branchId),
            env.DB.prepare(
              `UPDATE accounting_schedules
               SET total_minor = MAX(0, total_minor - ?), updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(netReversedMinor, nowIso, businessId, branchId, order.schedule_id)
          );
        }
      }

      for (const tk of targetTickets) {
        stmts.push(
          env.DB.prepare(
            `UPDATE event_qr_tickets
             SET status = 'REFUNDED', updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nowIso, businessId, branchId, tk.id)
        );
      }

      const nextRefundedQty = order.refunded_qty + qtyRefunded;
      const nextRefundedMinor = order.refunded_minor + proRataTotalMinor;
      const isFullyRefunded = nextRefundedQty >= order.qty;

      stmts.push(
        env.DB.prepare(
          `UPDATE event_ticket_orders
           SET refunded_qty = ?,
               refunded_minor = ?,
               status = ?,
               deferred_status = CASE WHEN ? = 1 AND deferred_status = 'DEFERRED' THEN 'REFUNDED' ELSE deferred_status END,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          nextRefundedQty,
          nextRefundedMinor,
          isFullyRefunded ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
          isFullyRefunded ? 1 : 0,
          nowIso,
          businessId,
          branchId,
          order.id
        ),
        env.DB.prepare(
          `UPDATE event_ticket_categories
           SET sold_count = MAX(0, sold_count - ?),
               refunded_count = refunded_count + ?,
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(qtyRefunded, qtyRefunded, nowIso, businessId, branchId, order.category_id)
      );

      if (evt.consumer_event_id) {
        stmts.push(
          env.DB.prepare(
            `UPDATE events
             SET tickets_sold = MAX(0, COALESCE(tickets_sold, 0) - ?), updated = ?
             WHERE id = ? AND owner_uid = ?`
          ).bind(qtyRefunded, nowIso, evt.consumer_event_id, ctx.uid)
        );
      }

      const refundRecord: EventRefundRecord = {
        id: refundId,
        business_id: businessId,
        branch_id: order.branch_id,
        event_id: evt.id,
        order_id: order.id,
        ticket_id: targetTickets.length === 1 ? targetTickets[0].id : null,
        qty_refunded: qtyRefunded,
        net_reversed_minor: netReversedMinor,
        tax_reversed_minor: proRataTaxMinor,
        fee_retained_minor: feeRetainedMinor,
        refund_minor: refundMinor,
        payment_method: paymentMethod,
        reason,
        refund_date: refundDate,
        was_deferred: wasDeferred ? 1 : 0,
        journal_id: journalId,
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
      };

      const result = { ok: true, refund: refundRecord };
      stmts.push(
        env.DB.prepare(
          `INSERT INTO event_refunds (
            id, business_id, branch_id, event_id, order_id, ticket_id, qty_refunded,
            net_reversed_minor, tax_reversed_minor, fee_retained_minor, refund_minor,
            payment_method, reason, refund_date, was_deferred, journal_id,
            idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
          refundRecord.id,
          businessId,
          refundRecord.branch_id,
          refundRecord.event_id,
          refundRecord.order_id,
          refundRecord.ticket_id,
          qtyRefunded,
          netReversedMinor,
          proRataTaxMinor,
          feeRetainedMinor,
          refundMinor,
          paymentMethod,
          reason,
          refundDate,
          refundRecord.was_deferred,
          journalId,
          idempotencyKey,
          actorUid,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_refunds',
          refundId,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      return jsonResponse(result, 201);
    });

    // -----------------------------------------------------------------------
    // 13. PROMOTION CAMPAIGNS & CONSUMER APP EVENT_BOOST LINK
    // -----------------------------------------------------------------------
    router.post('/api/v2/events-erp/campaigns', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = await resolveEventsEventBranchId(env.DB, ctx, businessId, cleanText(body.event_id, 64) || '', body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'campaigns', requireIdempotencyKey(request, body));
      await assertEventsResourceBranch(env.DB, businessId, 'erp_events', cleanText(body.event_id, 64), branchId, 'Event', new Set(), true);
      await assertConsumerEventOwnership(env.DB, ctx.uid, cleanText(body.consumer_event_id, 64));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const eventId = cleanText(body.event_id, 64);
      const campaignName = cleanText(body.campaign_name, 100);
      if (!eventId || !campaignName) {
        throw new GuardError(
          400,
          'INVALID_CAMPAIGN',
          'event_id and campaign_name are required.'
        );
      }

      const evt = await env.DB.prepare(
        'SELECT * FROM erp_events WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, eventId)
        .first<ErpEventRecord>();
      if (!evt) throw new GuardError(404, 'EVENT_NOT_FOUND', 'Event not found.');

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const campaignId = nextId('evcmp');
      const promoCode = cleanText(body.promo_code, 32)?.toUpperCase() || null;
      const discountBps = Math.max(0, Math.min(8000, Math.trunc(Number(body.discount_bps || 0))));
      const budgetMinor = Math.max(0, Math.trunc(Number(body.budget_minor || 0)));
      const spendMinor = Math.max(0, Math.trunc(Number(body.spend_minor || 0)));
      const consumerEventId =
        cleanText(body.consumer_event_id, 64) || evt.consumer_event_id || null;

      const stmts: D1Statement[] = [];
      let journalId: string | null = null;
      await ensureEventCoaAccounts(env.DB, businessId);

      if (spendMinor > 0) {
        const spendJ = buildPromoCampaignSpendJournal({
          journal_id: nextId('j_evpm'),
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, evt.branch_id),
          branch_id: evt.branch_id,
          campaign_id: campaignId,
          campaign_name: campaignName,
          event_id: evt.id,
          entry_date: cleanText(body.start_date, 16) || nowIso.slice(0, 10),
          spend_minor: spendMinor,
          payment_method: parsePaymentMethod(body.payment_method, 'mpesa'),
          created_by: actorUid,
        });
        if (spendJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            spendJ,
            idempotencyKey
          );
          journalId = built.journal_id;
          stmts.push(...built.statements);
        }
      }

      const campaign: EventPromoCampaignRecord = {
        id: campaignId,
        business_id: businessId,
        branch_id: evt.branch_id,
        event_id: eventId,
        campaign_name: campaignName,
        channel: cleanText(body.channel, 64) || 'Consumer App Featured',
        promo_code: promoCode,
        discount_bps: discountBps,
        budget_minor: budgetMinor,
        spend_minor: spendMinor,
        consumer_event_id: consumerEventId,
        boost_requested: body.boost_requested ? 1 : 0,
        boost_fee_minor: Math.max(0, Math.trunc(Number(body.boost_fee_minor || 0))),
        boost_checkout_request_id: cleanText(body.boost_checkout_request_id, 80),
        boost_mpesa_receipt: cleanText(body.boost_mpesa_receipt, 40),
        boost_status: 'NONE',
        clicks: 0,
        attributed_orders: 0,
        attributed_revenue_minor: 0,
        start_date: cleanText(body.start_date, 16) || nowIso.slice(0, 10),
        end_date: cleanText(body.end_date, 16) || evt.event_date,
        status: 'ACTIVE',
        journal_id: journalId,
        idempotency_key: idempotencyKey,
        created_by: actorUid,
        created_at: nowIso,
        updated_at: nowIso,
      };

      const result = { ok: true, campaign };
      stmts.push(
        env.DB.prepare(
          `INSERT INTO event_promo_campaigns (
            id, business_id, branch_id, event_id, campaign_name, channel, promo_code,
            discount_bps, budget_minor, spend_minor, consumer_event_id, boost_requested,
            boost_fee_minor, boost_checkout_request_id, boost_mpesa_receipt, boost_status,
            clicks, attributed_orders, attributed_revenue_minor, start_date, end_date,
            status, journal_id, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NONE', 0, 0, 0, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?)`
        ).bind(
          campaign.id,
          businessId,
          campaign.branch_id,
          eventId,
          campaignName,
          campaign.channel,
          promoCode,
          discountBps,
          budgetMinor,
          spendMinor,
          consumerEventId,
          campaign.boost_requested,
          campaign.boost_fee_minor,
          campaign.boost_checkout_request_id,
          campaign.boost_mpesa_receipt,
          campaign.start_date,
          campaign.end_date,
          journalId,
          idempotencyKey,
          actorUid,
          nowIso,
          nowIso
        ),
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_promo_campaigns',
          campaignId,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      await syncConsumerEventMetrics(env.DB, businessId, ctx.uid, eventId);
      return jsonResponse(result, 201);
    });

    router.post('/api/v2/events-erp/campaigns/:id/link-boost', async ({ request, env, params }) => {
      const ctx = await requireBusiness(request, env);
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const storedBranchId = await getEventsResourceBranchId(env.DB, businessId, 'event_promo_campaigns', params.id, 'Promotion campaign');
      const branchId = resolveEventsBranchId(ctx, storedBranchId, body.branch_id);
      requirePermission(ctx, 'sales.create', branchId);
      await assertEventsResourceBranch(env.DB, businessId, 'event_promo_campaigns', params.id, branchId, 'Promotion campaign', new Set(), true);
      const campaignConsumerLink = await env.DB.prepare(
        'SELECT consumer_event_id FROM event_promo_campaigns WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      ).bind(businessId, branchId, params.id).first<{ consumer_event_id: string | null }>();
      await assertConsumerEventOwnership(
        env.DB,
        ctx.uid,
        cleanText(body.consumer_event_id, 64) || campaignConsumerLink?.consumer_event_id
      );
      
      const idempotencyKey = scopeEventsIdempotencyKey(branchId, 'campaign-link-boost', requireIdempotencyKey(request, body));
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) return jsonResponse(replay);

      const cmp = await env.DB.prepare(
        'SELECT * FROM event_promo_campaigns WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, branchId, params.id)
        .first<EventPromoCampaignRecord>();
      if (!cmp) throw new GuardError(404, 'CAMPAIGN_NOT_FOUND', 'Promotion campaign not found.');

      const consumerEventId =
        cleanText(body.consumer_event_id, 64) || cmp.consumer_event_id;
      const checkoutRequestId =
        cleanText(body.boost_checkout_request_id, 80) || cmp.boost_checkout_request_id;
      const boostFeeMinor = Math.max(
        0,
        Math.trunc(Number(body.boost_fee_minor ?? cmp.boost_fee_minor ?? 0))
      );

      // Check live consumer event & mpesa_payments row if available
      let boostStatus: EventPromoCampaignRecord['boost_status'] =
        (cleanText(body.boost_status, 24) as EventPromoCampaignRecord['boost_status']) ||
        (checkoutRequestId ? 'PENDING_STK' : cmp.boost_status);
      let mpesaReceipt = cleanText(body.boost_mpesa_receipt, 40) || cmp.boost_mpesa_receipt;

      if (consumerEventId) {
        const ce = await env.DB.prepare(
          'SELECT id, is_featured, mpesa_receipt FROM events WHERE id = ? AND owner_uid = ? LIMIT 1'
        )
          .bind(consumerEventId, ctx.uid)
          .first<{ id: string; is_featured: number; mpesa_receipt: string | null }>()
          .catch(() => null);
        if (ce?.is_featured) {
          boostStatus = 'FEATURED';
          mpesaReceipt = ce.mpesa_receipt || mpesaReceipt;
        }
      }

      const nowIso = new Date().toISOString();
      const actorUid = effectiveActorUid(ctx);
      const stmts: D1Statement[] = [];
      let journalId = cmp.journal_id || null;

      // Record promotion expense journal once boost is paid/featured if not already booked
      if (boostStatus === 'FEATURED' && boostFeeMinor > 0 && !cmp.journal_id) {
        await ensureEventCoaAccounts(env.DB, businessId);
        const spendJ = buildPromoCampaignSpendJournal({
          journal_id: nextId('j_evbst'),
          business_id: businessId,
          legal_entity_id: resolveLegalEntityId(ctx, cmp.branch_id),
          branch_id: cmp.branch_id,
          campaign_id: cmp.id,
          campaign_name: `${cmp.campaign_name} (Consumer App Boost)`,
          event_id: cmp.event_id,
          entry_date: nowIso.slice(0, 10),
          spend_minor: boostFeeMinor,
          payment_method: 'mpesa',
          created_by: actorUid,
        });
        if (spendJ) {
          const built = await buildJournalStatementsForBusiness(
            env.DB,
            businessId,
            spendJ,
            `${idempotencyKey}:j`
          );
          journalId = built.journal_id;
          stmts.push(...built.statements);
        }
      }

      stmts.push(
        env.DB.prepare(
          `UPDATE event_promo_campaigns
           SET consumer_event_id = COALESCE(?, consumer_event_id),
               boost_requested = 1,
               boost_fee_minor = CASE WHEN ? > 0 THEN ? ELSE boost_fee_minor END,
               boost_checkout_request_id = COALESCE(?, boost_checkout_request_id),
               boost_mpesa_receipt = COALESCE(?, boost_mpesa_receipt),
               boost_status = ?,
               journal_id = COALESCE(?, journal_id),
               updated_at = ?
           WHERE business_id = ? AND branch_id = ? AND id = ?`
        ).bind(
          consumerEventId,
          boostFeeMinor,
          boostFeeMinor,
          checkoutRequestId,
          mpesaReceipt,
          boostStatus,
          journalId,
          nowIso,
          businessId,
          branchId,
          cmp.id
        )
      );

      if (consumerEventId) {
        stmts.push(
          env.DB.prepare(
            `UPDATE erp_events
             SET consumer_event_id = COALESCE(consumer_event_id, ?),
                 consumer_published = 1,
                 consumer_featured = CASE WHEN ? = 'FEATURED' THEN 1 ELSE consumer_featured END,
                 updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(consumerEventId, boostStatus, nowIso, businessId, branchId, cmp.event_id)
        );
      }

      const result = {
        ok: true,
        campaign_id: cmp.id,
        consumer_event_id: consumerEventId,
        boost_status: boostStatus,
        boost_mpesa_receipt: mpesaReceipt,
      };
      stmts.push(
        buildIdempotencyStatement(
          env.DB,
          businessId,
          idempotencyKey,
          'event_promo_campaigns',
          cmp.id,
          result,
          nowIso
        )
      );

      await runBatches(env.DB, stmts);
      await syncConsumerEventMetrics(env.DB, businessId, ctx.uid, cmp.event_id);
      return jsonResponse(result);
    });
  },
};
