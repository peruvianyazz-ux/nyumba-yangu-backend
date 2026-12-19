import { makeJournalId } from '../../../src/shared/accounting/posting.ts';
import { periodYmFromDate } from '../../../src/shared/erpAccounting.ts';
import {
  buildHotspotWebhookEnvelope,
  buildIspCpeIssueJournal,
  buildIspDeferredReleaseJournal,
  buildIspHotspotSaleJournal,
  buildIspInvoiceJournal,
  buildIspOutageCreditJournal,
  buildIspPaymentJournal,
  computeIspReports,
  computeOutageCustomerCredits,
  evaluateTicketSla,
  IspDomainError,
  resolveEffectiveIspPolicy,
  signHotspotWebhookPayload,
  splitDeferredRevenueScheduleMinor,
} from '../../../src/shared/isp/engine.ts';
import type {
  IspConnectionType,
  IspCpeDeviceType,
  IspCpeMovementRecord,
  IspCpeRecord,
  IspCpeStatus,
  IspDeferredScheduleLineRecord,
  IspDeferredScheduleRecord,
  IspHotspotVoucherRecord,
  IspHotspotWebhookDeliveryRecord,
  IspHotspotWebhookPublicRecord,
  IspInvoiceKind,
  IspInvoiceRecord,
  IspNetworkUtilisationRecord,
  IspOutageCreditRecord,
  IspOutageRecord,
  IspPaymentMethod,
  IspPaymentRecord,
  IspPlanRecord,
  IspPolicyRuleKey,
  IspPolicyRuleRecord,
  IspPolicyVerificationStatus,
  IspServiceTicketRecord,
  IspSubscriberRecord,
  IspSubscriberStatus,
  IspTicketCategory,
  IspTicketPriority,
  IspTicketStatus,
  IspVoucherStatus,
  IspWebhookEventType,
  IspWebhookProtocol,
} from '../../../src/shared/isp/types.ts';
import type { Env } from '../../index.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
} from '../_shared/guards.ts';
import {
  buildIdempotencyStatement,
  buildJournalStatementsForBusiness,
  buildJournalStatementsForBusinessBatch,
  checkIdempotencyReplay,
  cleanText,
  effectiveActorUid,
  nextId,
  readJsonBody,
  requireIdempotencyKey,
  resolveBranchId,
  resolveBusinessId,
  rethrowDomainError,
  runBatches,
  todayIsoDate,
  type D1Statement,
} from '../_shared/operationsCommon.ts';
import type { WorkerModule } from '../registry.ts';

function genCode(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  const stamp = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  return `${prefix}-${stamp}-${rand}`;
}

function handleDomainError(err: unknown): never {
  if (err instanceof IspDomainError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  rethrowDomainError(err);
}

const VALID_CONNECTION_TYPES = new Set<IspConnectionType>([
  'FIBER',
  'WISP',
  'DEDICATED_DIA',
  'HOTSPOT',
]);
const VALID_SUB_STATUSES = new Set<IspSubscriberStatus>([
  'PENDING_INSTALL',
  'ACTIVE',
  'SUSPENDED',
  'CHURNED',
]);
const VALID_CPE_TYPES = new Set<IspCpeDeviceType>([
  'ONT',
  'ROUTER',
  'CPE_RADIO',
  'AP',
  'MESH_NODE',
]);
const VALID_CPE_STATUSES = new Set<IspCpeStatus>([
  'IN_STOCK',
  'ASSIGNED',
  'FAULTY',
  'RMA',
  'RETIRED',
]);
const VALID_PAY_METHODS = new Set<IspPaymentMethod>(['mpesa', 'cash', 'bank']);
const VALID_PROTOCOLS = new Set<IspWebhookProtocol>([
  'GENERIC_WEBHOOK',
  'MIKROTIK_BRIDGE',
  'RADIUS_BRIDGE',
]);
const VALID_WEBHOOK_EVENTS = new Set<IspWebhookEventType>([
  'voucher.provision',
  'voucher.revoke',
  'subscriber.suspend',
  'subscriber.activate',
]);
const VALID_TICKET_CATEGORIES = new Set<IspTicketCategory>([
  'LOS_RED_LIGHT',
  'SLOW_SPEED',
  'NO_AUTH',
  'BILLING',
  'INSTALLATION',
  'CPE_FAULT',
  'OTHER',
]);
const VALID_TICKET_PRIORITIES = new Set<IspTicketPriority>([
  'LOW',
  'MEDIUM',
  'HIGH',
  'CRITICAL',
]);
const VALID_TICKET_STATUSES = new Set<IspTicketStatus>([
  'OPEN',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
]);
const VALID_VOUCHER_STATUSES = new Set<IspVoucherStatus>([
  'UNUSED',
  'ACTIVE',
  'EXPIRED',
  'REVOKED',
]);
const VALID_POLICY_KEYS = new Set<IspPolicyRuleKey>([
  'ISP_VAT_RATE_BPS',
  'ISP_VAT_TAX_TY_CD',
  'ISP_EXCISE_DUTY_BPS',
  'OUTAGE_CREDIT_THRESHOLD_MINS',
  'OUTAGE_CREDIT_MULTIPLIER_BPS',
  'DEFAULT_SLA_RESPONSE_MINS',
  'DEFAULT_SLA_RESOLUTION_HOURS',
  'DEFAULT_DEFERRED_REVENUE_DAYS',
  'DEFERRED_REVENUE_ACCOUNT_CODE',
  'HOTSPOT_VOUCHER_DEFAULT_EXPIRY_HOURS',
]);

function parsePayMethod(val: unknown, fallback: IspPaymentMethod = 'mpesa'): IspPaymentMethod {
  const s = String(val || fallback).trim().toLowerCase() as IspPaymentMethod;
  return VALID_PAY_METHODS.has(s) ? s : fallback;
}

function addDaysIso(isoDate: string, days: number): string {
  const base = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return isoDate.slice(0, 10);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

function validateSafeWebhookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GuardError(400, 'INVALID_WEBHOOK_URL', 'Webhook URL must be a valid HTTPS URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new GuardError(400, 'INSECURE_WEBHOOK_URL', 'Webhook URL must use https://.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '[::1]' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new GuardError(400, 'BLOCKED_WEBHOOK_HOST', 'Private or loopback webhook hosts are blocked.');
  }
  return parsed.toString();
}

function maskSecretHint(secret: string): string {
  const s = secret.trim();
  if (s.length <= 4) return '****';
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

async function ensureIspCoaAndPolicySeeds(db: Env['DB'], businessId: string): Promise<void> {
  const nowIso = new Date().toISOString();
  const accts: Array<[string, string, string, string, string, string]> = [
    ['1215', 'Router, ONT & CPE Stock', 'ASSET', 'DEBIT', '1300', 'inventory'],
    ['2300', 'Unearned / Deferred Revenue', 'LIABILITY', 'CREDIT', '2295', 'deferred_revenue'],
    ['2310', 'Router & CPE Customer Deposits Held', 'LIABILITY', 'CREDIT', '2300', 'deposit'],
    ['4035', 'Fiber & Broadband Recurring Revenue', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['4036', 'Installation & Activation Fee Revenue', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['4037', 'Hotspot Voucher Revenue', 'REVENUE', 'CREDIT', '4020', 'operating_revenue'],
    ['4038', 'SLA & Outage Customer Credits', 'REVENUE', 'DEBIT', '4030', 'contra_revenue'],
    ['5025', 'CPE Hardware COGS', 'EXPENSE', 'DEBIT', '5010', 'cogs'],
    ['5235', 'Upstream Bandwidth & Backhaul Transit', 'EXPENSE', 'DEBIT', '5230', 'fixed_opex'],
  ];
  const stmts: D1Statement[] = accts.map(([code, name, type, side, parentCode, subtype]) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO coa_accounts (
          business_id, account_code, name, account_type, normal_side, parent_code, subtype, vertical_tag, is_system, active, is_postable, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'isp', 1, 1, 1, ?)`
      )
      .bind(businessId, code, name, type, side, parentCode, subtype, nowIso)
  );

  const policySeeds: Array<[IspPolicyRuleKey, number, string | null, string]> = [
    ['ISP_VAT_RATE_BPS', 0, null, 'Placeholder ISP VAT rate in bps (NEEDS_VERIFICATION)'],
    ['ISP_VAT_TAX_TY_CD', 0, 'B', 'Default eTIMS tax code placeholder for broadband/hotspot (NEEDS_VERIFICATION)'],
    ['ISP_EXCISE_DUTY_BPS', 0, null, 'Placeholder telecom excise duty rate in bps (NEEDS_VERIFICATION)'],
    ['OUTAGE_CREDIT_THRESHOLD_MINS', 60, null, 'Minimum continuous outage minutes before SLA credit'],
    ['OUTAGE_CREDIT_MULTIPLIER_BPS', 10000, null, 'Outage pro-rata credit multiplier in bps (10000 = 1.0x)'],
    ['DEFAULT_SLA_RESPONSE_MINS', 60, null, 'Default first-response SLA target in minutes'],
    ['DEFAULT_SLA_RESOLUTION_HOURS', 24, null, 'Default resolution SLA target in hours'],
    ['DEFAULT_DEFERRED_REVENUE_DAYS', 30, null, 'Default recurring cycle days'],
    ['DEFERRED_REVENUE_ACCOUNT_CODE', 2300, '2300', 'Deferred revenue liability account code'],
    ['HOTSPOT_VOUCHER_DEFAULT_EXPIRY_HOURS', 24, null, 'Default hotspot voucher expiry window in hours'],
  ];

  for (const [key, valInt, textVal, note] of policySeeds) {
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO isp_policy_rules (
            id, business_id, branch_id, rule_key, value_int, text_value, effective_from, effective_to, verification_status, active, notes, created_at, updated_at
          ) VALUES (?, ?, 'main', ?, ?, ?, '2024-01-01', NULL, 'NEEDS_VERIFICATION', 1, ?, ?, ?)`
        )
        .bind(`isppol_${key.toLowerCase()}_${businessId}`, businessId, key, valInt, textVal, note, nowIso, nowIso)
    );
  }
  await runBatches(db, stmts);
}

async function loadIspPolicyRules(
  db: Env['DB'],
  businessId: string,
  branchId = 'main'
): Promise<IspPolicyRuleRecord[]> {
  const res = await db
    .prepare(
      `SELECT id, business_id, branch_id, rule_key, value_int, text_value, effective_from,
              effective_to, verification_status, active, notes, updated_by, created_at, updated_at
       FROM isp_policy_rules
       WHERE business_id IN (?, '*') AND branch_id IN (?, 'main', '*')
       ORDER BY effective_from DESC
       LIMIT 100`
    )
    .bind(businessId, branchId)
    .all<IspPolicyRuleRecord>()
    .catch(() => ({ results: [] as IspPolicyRuleRecord[] }));
  return res.results || [];
}

function scopeIspIdempotencyKey(operation: string, branchId: string, rawKey: string): string {
  return `isp:${operation}:${branchId}:${rawKey}`;
}

async function assertIspResourceBranch(
  db: Env['DB'],
  table:
    | 'isp_plans'
    | 'isp_subscribers'
    | 'isp_cpe_inventory'
    | 'isp_cpe_movements'
    | 'isp_invoices'
    | 'isp_deferred_schedules'
    | 'isp_deferred_schedule_lines'
    | 'isp_payments'
    | 'isp_hotspot_vouchers'
    | 'isp_hotspot_webhook_deliveries'
    | 'isp_service_tickets'
    | 'isp_outages'
    | 'isp_outage_credits'
    | 'isp_network_utilisation_logs'
    | 'isp_policy_rules',
  businessId: string,
  resourceId: string,
  branchId: string
): Promise<void> {
  if (!resourceId) return;
  const row = await db
    .prepare(`SELECT branch_id FROM ${table} WHERE business_id = ? AND id = ? LIMIT 1`)
    .bind(businessId, resourceId)
    .first<{ branch_id: string }>();
  if (row && row.branch_id !== branchId) {
    throw new GuardError(403, 'FORBIDDEN', 'ISP resource is outside the selected branch.');
  }
}

export const ispModule: WorkerModule = {
  name: 'isp',
  register(router) {
    // 1. Bootstrap full ISP & Fibre ERP workspace
    router.get('/api/v2/isp/bootstrap', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const businessId = resolveBusinessId(auth, ctx.url.searchParams.get('business_id'));
        const branchId = resolveBranchId(auth, ctx.url.searchParams.get('branch_id'));
        requirePermission(auth, 'reports.view', branchId);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const [
          plansRes,
          subsRes,
          cpeRes,
          cpeMovesRes,
          invRes,
          defSchedRes,
          defLinesRes,
          payRes,
          webhooksRes,
          vouchersRes,
          deliveriesRes,
          ticketsRes,
          outagesRes,
          outageCreditsRes,
          utilRes,
          policies,
        ] = await Promise.all([
          ctx.env.DB.prepare(
            `SELECT * FROM isp_plans WHERE business_id = ? ORDER BY active DESC, recurring_fee_minor ASC LIMIT 100`
          )
            .bind(businessId)
            .all<IspPlanRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_subscribers WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<IspSubscriberRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_cpe_inventory WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<IspCpeRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_cpe_movements WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 200`
          )
            .bind(businessId, branchId)
            .all<IspCpeMovementRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_invoices WHERE business_id = ? AND branch_id = ? ORDER BY issue_date DESC, created_at DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<IspInvoiceRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_deferred_schedules WHERE business_id = ? AND branch_id = ? ORDER BY start_date DESC, created_at DESC LIMIT 200`
          )
            .bind(businessId, branchId)
            .all<IspDeferredScheduleRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_deferred_schedule_lines WHERE business_id = ? AND branch_id = ? ORDER BY release_date ASC, line_seq ASC LIMIT 400`
          )
            .bind(businessId, branchId)
            .all<IspDeferredScheduleLineRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_payments WHERE business_id = ? AND branch_id = ? ORDER BY payment_date DESC, created_at DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<IspPaymentRecord>(),
          ctx.env.DB.prepare(
            `SELECT id, business_id, branch_id, endpoint_name, webhook_url, target_protocol,
                    signing_secret_hint, active, last_dispatched_at, last_status_code, notes,
                    updated_by, created_at, updated_at
             FROM isp_hotspot_webhooks WHERE business_id = ? AND branch_id = ? ORDER BY updated_at DESC LIMIT 50`
          )
            .bind(businessId, branchId)
            .all<IspHotspotWebhookPublicRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_hotspot_vouchers WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<IspHotspotVoucherRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_hotspot_webhook_deliveries WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 150`
          )
            .bind(businessId, branchId)
            .all<IspHotspotWebhookDeliveryRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_service_tickets WHERE business_id = ? AND branch_id = ? ORDER BY opened_at DESC LIMIT 250`
          )
            .bind(businessId, branchId)
            .all<IspServiceTicketRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_outages WHERE business_id = ? AND branch_id = ? ORDER BY started_at DESC LIMIT 150`
          )
            .bind(businessId, branchId)
            .all<IspOutageRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_outage_credits WHERE business_id = ? AND branch_id = ? ORDER BY created_at DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<IspOutageCreditRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_network_utilisation_logs WHERE business_id = ? AND branch_id = ? ORDER BY recorded_date DESC, created_at DESC LIMIT 200`
          )
            .bind(businessId, branchId)
            .all<IspNetworkUtilisationRecord>(),
          loadIspPolicyRules(ctx.env.DB, businessId, branchId),
        ]);

        const asOfDate = todayIsoDate();
        const resolvedPolicy = resolveEffectiveIspPolicy(policies, businessId, branchId, asOfDate);

        const reports = computeIspReports({
          subscribers: subsRes.results || [],
          invoices: invRes.results || [],
          payments: payRes.results || [],
          deferred_schedules: defSchedRes.results || [],
          cpe_inventory: cpeRes.results || [],
          cpe_movements: cpeMovesRes.results || [],
          vouchers: vouchersRes.results || [],
          tickets: ticketsRes.results || [],
          outages: outagesRes.results || [],
          outage_credits: outageCreditsRes.results || [],
          utilisation_logs: utilRes.results || [],
        });

        return jsonResponse({
          plans: plansRes.results || [],
          subscribers: subsRes.results || [],
          cpe_inventory: cpeRes.results || [],
          cpe_movements: cpeMovesRes.results || [],
          invoices: invRes.results || [],
          deferred_schedules: defSchedRes.results || [],
          deferred_lines: defLinesRes.results || [],
          payments: payRes.results || [],
          webhooks: webhooksRes.results || [],
          vouchers: vouchersRes.results || [],
          webhook_deliveries: deliveriesRes.results || [],
          tickets: ticketsRes.results || [],
          outages: outagesRes.results || [],
          outage_credits: outageCreditsRes.results || [],
          utilisation_logs: utilRes.results || [],
          policies,
          resolved_policy: resolvedPolicy,
          reports,
        });
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 2. Create or update Package & Bandwidth Plan
    router.post('/api/v2/isp/plans', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('plan', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const name = cleanText(body.name, 120);
        if (!name) throw new GuardError(400, 'INVALID_PLAN', 'Plan name is required.');

        const connType = String(body.connection_type || 'FIBER').trim().toUpperCase() as IspConnectionType;
        if (!VALID_CONNECTION_TYPES.has(connType)) {
          throw new GuardError(400, 'INVALID_CONNECTION_TYPE', 'Invalid ISP connection type.');
        }

        const downloadMbps = Math.max(1, Math.round(Number(body.download_mbps || 10)));
        const uploadMbps = Math.max(1, Math.round(Number(body.upload_mbps || downloadMbps)));
        const burstMbps = Math.max(0, Math.round(Number(body.burst_mbps || 0)));
        const fupGb = Math.max(0, Math.round(Number(body.fup_gb || 0)));
        const billingCycleDays = Math.max(1, Math.min(366, Math.round(Number(body.billing_cycle_days || 30))));
        const recurringMinor = Math.max(0, Math.round(Number(body.recurring_fee_minor || 0)));
        const installMinor = Math.max(0, Math.round(Number(body.installation_fee_minor || 0)));
        const depositMinor = Math.max(0, Math.round(Number(body.router_deposit_minor || 0)));
        const slaRespMins = Math.max(1, Math.round(Number(body.sla_response_mins || 60)));
        const slaResHours = Math.max(1, Math.round(Number(body.sla_resolution_hours || 24)));
        const taxTyCd = (cleanText(body.tax_ty_cd, 4) || '').toUpperCase() || 'B';
        const active = body.active === undefined ? 1 : body.active ? 1 : 0;
        const notes = cleanText(body.notes, 400);
        const planCode = (cleanText(body.plan_code, 40) || '').toUpperCase() || genCode('PLAN');
        const existingByCode = await ctx.env.DB.prepare(
          'SELECT id, branch_id FROM isp_plans WHERE business_id = ? AND plan_code = ? LIMIT 1'
        ).bind(businessId, planCode).first<{ id: string; branch_id: string }>();
        if (existingByCode && existingByCode.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'ISP plan is managed by another branch.');
        }
        const requestedPlanId = cleanText(body.id, 80);
        if (existingByCode && requestedPlanId && requestedPlanId !== existingByCode.id) {
          throw new GuardError(409, 'PLAN_CODE_CONFLICT', 'Plan code already exists in this branch.');
        }
        const planId = requestedPlanId || existingByCode?.id || nextId('isppln');
        await assertIspResourceBranch(ctx.env.DB, 'isp_plans', businessId, planId, branchId);
        const existingById = await ctx.env.DB.prepare(
          'SELECT plan_code FROM isp_plans WHERE business_id = ? AND id = ? LIMIT 1'
        ).bind(businessId, planId).first<{ plan_code: string }>();
        if (existingById && existingById.plan_code !== planCode) {
          throw new GuardError(409, 'PLAN_ID_CONFLICT', 'Plan ID already belongs to another plan code.');
        }
        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();

        const stmt = ctx.env.DB.prepare(
          `INSERT INTO isp_plans (
            id, business_id, branch_id, plan_code, name, connection_type, download_mbps, upload_mbps,
            burst_mbps, fup_gb, billing_cycle_days, recurring_fee_minor, installation_fee_minor,
            router_deposit_minor, sla_response_mins, sla_resolution_hours, tax_ty_cd, active,
            notes, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(business_id, plan_code) DO UPDATE SET
            name = excluded.name,
            connection_type = excluded.connection_type,
            download_mbps = excluded.download_mbps,
            upload_mbps = excluded.upload_mbps,
            burst_mbps = excluded.burst_mbps,
            fup_gb = excluded.fup_gb,
            billing_cycle_days = excluded.billing_cycle_days,
            recurring_fee_minor = excluded.recurring_fee_minor,
            installation_fee_minor = excluded.installation_fee_minor,
            router_deposit_minor = excluded.router_deposit_minor,
            sla_response_mins = excluded.sla_response_mins,
            sla_resolution_hours = excluded.sla_resolution_hours,
            tax_ty_cd = excluded.tax_ty_cd,
            active = excluded.active,
            notes = excluded.notes,
            updated_at = excluded.updated_at`
        ).bind(
          planId,
          businessId,
          branchId,
          planCode,
          name,
          connType,
          downloadMbps,
          uploadMbps,
          burstMbps,
          fupGb,
          billingCycleDays,
          recurringMinor,
          installMinor,
          depositMinor,
          slaRespMins,
          slaResHours,
          taxTyCd,
          active,
          notes,
          actorUid,
          nowIso,
          nowIso
        );

        await runBatches(ctx.env.DB, [stmt]);
        const row = await ctx.env.DB.prepare(
          `SELECT * FROM isp_plans WHERE business_id = ? AND branch_id = ? AND plan_code = ? LIMIT 1`
        )
          .bind(businessId, branchId, planCode)
          .first<IspPlanRecord>();
        const responseBody = { ok: true, plan: row };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_plans',
            row?.id || planId,
            responseBody,
            nowIso
          ),
        ]);
        return jsonResponse(responseBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 3. Create or update Subscriber record (including status/churn transitions)
    router.post('/api/v2/isp/subscribers', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('subscriber', branchId, idemKey);
        const existingId = cleanText(body.id, 80);
        let existing: IspSubscriberRecord | null = null;
        if (existingId) {
          existing = await ctx.env.DB.prepare(
            `SELECT * FROM isp_subscribers WHERE business_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, existingId)
            .first<IspSubscriberRecord>();
          if (!existing) throw new GuardError(404, 'SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');
          const resourceBranchId = resolveBranchId(auth, existing.branch_id);
          if (resourceBranchId !== branchId) {
            throw new GuardError(403, 'FORBIDDEN', 'Subscriber belongs to another branch.');
          }
        }
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);

        if (existingId && existing) {

          const nextStatus = body.status
            ? (String(body.status).trim().toUpperCase() as IspSubscriberStatus)
            : existing.status;
          if (!VALID_SUB_STATUSES.has(nextStatus)) {
            throw new GuardError(400, 'INVALID_STATUS', 'Invalid subscriber status.');
          }
          const nextPlanId = cleanText(body.plan_id, 80) || existing.plan_id;
          const plan = await ctx.env.DB.prepare(
            `SELECT id, connection_type FROM isp_plans WHERE business_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, nextPlanId)
            .first<{ id: string; connection_type: IspConnectionType }>();
          if (!plan) throw new GuardError(404, 'PLAN_NOT_FOUND', 'Selected ISP plan not found.');

          const churnDate =
            nextStatus === 'CHURNED'
              ? cleanText(body.churn_date, 20) || existing.churn_date || todayIsoDate()
              : null;
          const churnReason =
            nextStatus === 'CHURNED'
              ? cleanText(body.churn_reason, 200) || existing.churn_reason || 'Subscriber disconnected'
              : null;

          await runBatches(ctx.env.DB, [
            ctx.env.DB.prepare(
              `UPDATE isp_subscribers
               SET full_name = ?, phone = ?, email = ?, kra_pin = ?, plan_id = ?, connection_type = ?,
                   pppoe_username = ?, static_ip = ?, estate_zone = ?, installation_address = ?,
                   billing_day = ?, status = ?, churn_date = ?, churn_reason = ?, notes = ?, updated_at = ?
               WHERE business_id = ? AND id = ? AND branch_id = ?`
            ).bind(
              cleanText(body.full_name, 120) || existing.full_name,
              cleanText(body.phone, 40) || existing.phone || null,
              cleanText(body.email, 120) || existing.email || null,
              (cleanText(body.kra_pin, 20) || '').toUpperCase() || existing.kra_pin || null,
              plan.id,
              plan.connection_type,
              cleanText(body.pppoe_username, 80) || existing.pppoe_username || null,
              cleanText(body.static_ip, 45) || existing.static_ip || null,
              cleanText(body.estate_zone, 80) || existing.estate_zone || null,
              cleanText(body.installation_address, 200) || existing.installation_address || null,
              Math.max(1, Math.min(28, Math.round(Number(body.billing_day ?? existing.billing_day)))),
              nextStatus,
              churnDate,
              churnReason,
              cleanText(body.notes, 400) || existing.notes || null,
              nowIso,
              businessId,
              existing.id,
              branchId
            ),
          ]);
          const updated = await ctx.env.DB.prepare(
            `SELECT * FROM isp_subscribers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1`
          )
            .bind(businessId, existing.id, branchId)
            .first<IspSubscriberRecord>();
          const respBody = { ok: true, subscriber: updated };
          await runBatches(ctx.env.DB, [
            buildIdempotencyStatement(
              ctx.env.DB,
              businessId,
              scopedIdem,
              'isp_subscribers',
              existing.id,
              respBody,
              nowIso
            ),
          ]);
          return jsonResponse(respBody, 200);
        }

        const fullName = cleanText(body.full_name, 120);
        const planId = cleanText(body.plan_id, 80);
        if (!fullName || !planId) {
          throw new GuardError(400, 'INVALID_SUBSCRIBER', 'Subscriber full_name and plan_id are required.');
        }

        const plan = await ctx.env.DB.prepare(
          `SELECT id, connection_type FROM isp_plans WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, planId)
          .first<{ id: string; connection_type: IspConnectionType }>();
        if (!plan) throw new GuardError(404, 'PLAN_NOT_FOUND', 'Selected ISP plan not found.');

        const status = String(body.status || 'ACTIVE').trim().toUpperCase() as IspSubscriberStatus;
        if (!VALID_SUB_STATUSES.has(status)) {
          throw new GuardError(400, 'INVALID_STATUS', 'Invalid subscriber status.');
        }

        const connType = body.connection_type
          ? (String(body.connection_type).trim().toUpperCase() as IspConnectionType)
          : plan.connection_type;
        if (!VALID_CONNECTION_TYPES.has(connType)) {
          throw new GuardError(400, 'INVALID_CONNECTION_TYPE', 'Invalid connection type.');
        }

        const subId = nextId('ispsub');
        const accountNo = (cleanText(body.account_no, 40) || '').toUpperCase() || genCode('SUB');
        const existingAccount = await ctx.env.DB.prepare(
          'SELECT id, branch_id FROM isp_subscribers WHERE business_id = ? AND account_no = ? LIMIT 1'
        ).bind(businessId, accountNo).first<{ id: string; branch_id: string }>();
        if (existingAccount && existingAccount.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'Subscriber account number belongs to another branch.');
        }
        if (existingAccount) {
          throw new GuardError(409, 'ACCOUNT_NO_CONFLICT', 'Subscriber account number already exists in this branch.');
        }
        const activationDate = cleanText(body.activation_date, 20) || todayIsoDate();
        const billingDay = Math.max(1, Math.min(28, Math.round(Number(body.billing_day || 1))));

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO isp_subscribers (
              id, business_id, branch_id, account_no, full_name, phone, email, kra_pin, plan_id,
              connection_type, pppoe_username, static_ip, estate_zone, installation_address,
              billing_day, activation_date, churn_date, churn_reason, status, notes,
              idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            subId,
            businessId,
            branchId,
            accountNo,
            fullName,
            cleanText(body.phone, 40),
            cleanText(body.email, 120),
            (cleanText(body.kra_pin, 20) || '').toUpperCase() || null,
            plan.id,
            connType,
            cleanText(body.pppoe_username, 80) || accountNo.toLowerCase(),
            cleanText(body.static_ip, 45),
            cleanText(body.estate_zone, 80) || 'Main Zone',
            cleanText(body.installation_address, 200),
            billingDay,
            activationDate,
            status === 'CHURNED' ? todayIsoDate() : null,
            status === 'CHURNED' ? cleanText(body.churn_reason, 200) : null,
            status,
            cleanText(body.notes, 400),
            scopedIdem,
            actorUid,
            nowIso,
            nowIso
          ),
        ]);

        const created = await ctx.env.DB.prepare(
          `SELECT * FROM isp_subscribers WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1`
        )
          .bind(businessId, subId, branchId)
          .first<IspSubscriberRecord>();
        const respBody = { ok: true, subscriber: created };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_subscribers',
            subId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 4. Register Router / ONT CPE inventory item with serial tracking
    router.post('/api/v2/isp/cpe', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('cpe-create', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const serialNo = (cleanText(body.serial_no, 80) || '').toUpperCase();
        const vendorModel = cleanText(body.vendor_model, 120);
        if (!serialNo || !vendorModel) {
          throw new GuardError(400, 'INVALID_CPE', 'CPE serial_no and vendor_model are required.');
        }
        const existingSerial = await ctx.env.DB.prepare(
          'SELECT id, branch_id FROM isp_cpe_inventory WHERE business_id = ? AND serial_no = ? LIMIT 1'
        ).bind(businessId, serialNo).first<{ id: string; branch_id: string }>();
        if (existingSerial && existingSerial.branch_id !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'CPE serial number belongs to another branch.');
        }
        if (existingSerial) throw new GuardError(409, 'SERIAL_NO_CONFLICT', 'CPE serial number already exists in this branch.');

        const deviceType = String(body.device_type || 'ONT').trim().toUpperCase() as IspCpeDeviceType;
        if (!VALID_CPE_TYPES.has(deviceType)) {
          throw new GuardError(400, 'INVALID_CPE_TYPE', 'Invalid CPE device type.');
        }

        const unitCostMinor = Math.max(0, Math.round(Number(body.unit_cost_minor || 0)));
        const macAddress = (cleanText(body.mac_address, 40) || '').toUpperCase() || null;
        const warrantyExpiry = cleanText(body.warranty_expiry, 20);
        const notes = cleanText(body.notes, 300);
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        const cpeId = nextId('ispcpe');
        const moveId = nextId('ispcmv');

        let journalId: string | null = null;
        const journalStmts: D1Statement[] = [];

        if (unitCostMinor > 0 && body.post_stock_journal !== false) {
          journalId = makeJournalId();
          const jInput = buildIspCpeIssueJournal({
            journal_id: journalId,
            business_id: businessId,
            branch_id: branchId,
            entry_date: todayIsoDate(),
            movement_id: moveId,
            cpe_id: cpeId,
            serial_no: serialNo,
            direction: 'STOCK_IN',
            unit_cost_minor: unitCostMinor,
            funding_account_code: cleanText(body.funding_account_code, 10) || '2010',
            created_by: actorUid,
          });
          if (jInput) {
            const built = await buildJournalStatementsForBusiness(
              ctx.env.DB,
              businessId,
              jInput,
              `${scopedIdem}:j`
            );
            journalStmts.push(...built.statements);
          } else {
            journalId = null;
          }
        }

        const cpeStmt = ctx.env.DB.prepare(
          `INSERT INTO isp_cpe_inventory (
            id, business_id, branch_id, serial_no, mac_address, device_type, vendor_model,
            unit_cost_minor, status, subscriber_id, assigned_at, warranty_expiry, notes,
            idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'IN_STOCK', NULL, NULL, ?, ?, ?, ?, ?, ?)`
        ).bind(
          cpeId,
          businessId,
          branchId,
          serialNo,
          macAddress,
          deviceType,
          vendorModel,
          unitCostMinor,
          warrantyExpiry,
          notes,
          scopedIdem,
          actorUid,
          nowIso,
          nowIso
        );

        const moveStmt = ctx.env.DB.prepare(
          `INSERT INTO isp_cpe_movements (
            id, business_id, branch_id, cpe_id, subscriber_id, movement_type, unit_cost_minor,
            journal_id, notes, idempotency_key, created_by, created_at
          ) VALUES (?, ?, ?, ?, NULL, 'STOCK_IN', ?, ?, ?, ?, ?, ?)`
        ).bind(
          moveId,
          businessId,
          branchId,
          cpeId,
          unitCostMinor,
          journalId,
          notes || `Serial ${serialNo} stocked in`,
          `${scopedIdem}:stockin`,
          actorUid,
          nowIso
        );

        await runBatches(ctx.env.DB, [cpeStmt, moveStmt, ...journalStmts]);

        const created = await ctx.env.DB.prepare(
          `SELECT * FROM isp_cpe_inventory WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1`
        )
          .bind(businessId, cpeId, branchId)
          .first<IspCpeRecord>();

        const respBody = { ok: true, cpe: created, journal_id: journalId };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_cpe_inventory',
            cpeId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 5. Assign CPE (ONT/Router) serial to a subscriber
    router.post('/api/v2/isp/cpe/:id/assign', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const subscriberId = cleanText(body.subscriber_id, 80);
        if (!subscriberId) {
          throw new GuardError(400, 'MISSING_SUBSCRIBER', 'subscriber_id is required.');
        }

        const [cpe, sub] = await Promise.all([
          ctx.env.DB.prepare(
            `SELECT * FROM isp_cpe_inventory WHERE business_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, ctx.params.id)
            .first<IspCpeRecord>(),
          ctx.env.DB.prepare(
            `SELECT id, branch_id, account_no, full_name FROM isp_subscribers WHERE business_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, subscriberId)
            .first<{ id: string; branch_id: string; account_no: string; full_name: string }>(),
        ]);

        if (!cpe) throw new GuardError(404, 'CPE_NOT_FOUND', 'CPE serial item not found.');
        if (!sub) throw new GuardError(404, 'SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');
        const cpeBranchId = resolveBranchId(auth, cpe.branch_id);
        const subscriberBranchId = resolveBranchId(auth, sub.branch_id);
        if (cpeBranchId !== branchId || subscriberBranchId !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'CPE and subscriber must belong to the selected branch.');
        }
        const scopedIdem = scopeIspIdempotencyKey(`cpe-assign:${cpe.id}`, branchId, idemKey);
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);
        if (cpe.status !== 'IN_STOCK') {
          throw new GuardError(
            409,
            'CPE_NOT_AVAILABLE',
            `CPE ${cpe.serial_no} is currently ${cpe.status} and cannot be assigned.`
          );
        }

        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        const moveId = nextId('ispcmv');
        let journalId: string | null = null;
        const journalStmts: D1Statement[] = [];

        if (cpe.unit_cost_minor > 0) {
          journalId = makeJournalId();
          const jInput = buildIspCpeIssueJournal({
            journal_id: journalId,
            business_id: businessId,
            branch_id: branchId,
            entry_date: todayIsoDate(),
            movement_id: moveId,
            cpe_id: cpe.id,
            serial_no: cpe.serial_no,
            subscriber_id: sub.id,
            direction: 'ASSIGN',
            unit_cost_minor: cpe.unit_cost_minor,
            created_by: actorUid,
          });
          if (jInput) {
            const built = await buildJournalStatementsForBusiness(
              ctx.env.DB,
              businessId,
              jInput,
              `${scopedIdem}:j`
            );
            journalStmts.push(...built.statements);
          } else {
            journalId = null;
          }
        }

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `UPDATE isp_cpe_inventory
             SET status = 'ASSIGNED', subscriber_id = ?, assigned_at = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          ).bind(sub.id, nowIso, nowIso, businessId, cpe.id, branchId),
          ctx.env.DB.prepare(
            `INSERT INTO isp_cpe_movements (
              id, business_id, branch_id, cpe_id, subscriber_id, movement_type, unit_cost_minor,
              journal_id, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, 'ASSIGN', ?, ?, ?, ?, ?, ?)`
          ).bind(
            moveId,
            businessId,
            branchId,
            cpe.id,
            sub.id,
            cpe.unit_cost_minor,
            journalId,
            cleanText(body.notes, 300) || `Assigned to ${sub.account_no} (${sub.full_name})`,
            scopedIdem,
            actorUid,
            nowIso
          ),
          ...journalStmts,
        ]);

        const updated = await ctx.env.DB.prepare(
          `SELECT * FROM isp_cpe_inventory WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1`
        )
          .bind(businessId, cpe.id, branchId)
          .first<IspCpeRecord>();

        const respBody = { ok: true, cpe: updated, journal_id: journalId };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_cpe_inventory',
            cpe.id,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 200);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 6. Update CPE status (RETURN to stock, FAULTY, RMA, RETIRED)
    router.post('/api/v2/isp/cpe/:id/status', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);

        const cpe = await ctx.env.DB.prepare(
          `SELECT * FROM isp_cpe_inventory WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, ctx.params.id)
          .first<IspCpeRecord>();
        if (!cpe) throw new GuardError(404, 'CPE_NOT_FOUND', 'CPE serial item not found.');
        const cpeBranchId = resolveBranchId(auth, cpe.branch_id);
        if (cpeBranchId !== branchId) {
          throw new GuardError(403, 'FORBIDDEN', 'CPE belongs to another branch.');
        }
        if (cpe.subscriber_id) {
          const assignedSubscriber = await ctx.env.DB.prepare(
            'SELECT branch_id FROM isp_subscribers WHERE business_id = ? AND id = ? LIMIT 1'
          ).bind(businessId, cpe.subscriber_id).first<{ branch_id: string }>();
          if (!assignedSubscriber || assignedSubscriber.branch_id !== branchId) {
            throw new GuardError(403, 'FORBIDDEN', 'Assigned subscriber is outside the CPE branch.');
          }
        }
        const scopedIdem = scopeIspIdempotencyKey(`cpe-status:${cpe.id}`, branchId, idemKey);
        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const nextStatus = String(body.status || '').trim().toUpperCase() as IspCpeStatus;
        if (!VALID_CPE_STATUSES.has(nextStatus) || nextStatus === 'ASSIGNED') {
          throw new GuardError(400, 'INVALID_STATUS', 'Provide IN_STOCK, FAULTY, RMA, or RETIRED.');
        }

        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        const moveId = nextId('ispcmv');
        const movementType =
          nextStatus === 'IN_STOCK'
            ? 'RETURN'
            : nextStatus === 'FAULTY'
              ? 'FAULT'
              : nextStatus === 'RMA'
                ? 'RMA'
                : 'RETIRE';

        let journalId: string | null = null;
        const journalStmts: D1Statement[] = [];
        if (cpe.status === 'ASSIGNED' && nextStatus === 'IN_STOCK' && cpe.unit_cost_minor > 0) {
          journalId = makeJournalId();
          const jInput = buildIspCpeIssueJournal({
            journal_id: journalId,
            business_id: businessId,
            branch_id: branchId,
            entry_date: todayIsoDate(),
            movement_id: moveId,
            cpe_id: cpe.id,
            serial_no: cpe.serial_no,
            subscriber_id: cpe.subscriber_id,
            direction: 'RETURN',
            unit_cost_minor: cpe.unit_cost_minor,
            created_by: actorUid,
          });
          if (jInput) {
            const built = await buildJournalStatementsForBusiness(
              ctx.env.DB,
              businessId,
              jInput,
              `${scopedIdem}:j`
            );
            journalStmts.push(...built.statements);
          } else {
            journalId = null;
          }
        }

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `UPDATE isp_cpe_inventory
             SET status = ?, subscriber_id = ?, assigned_at = ?, updated_at = ?
             WHERE business_id = ? AND id = ? AND branch_id = ?`
          ).bind(
            nextStatus,
            nextStatus === 'IN_STOCK' || nextStatus === 'RETIRED' ? null : cpe.subscriber_id || null,
            nextStatus === 'IN_STOCK' ? null : cpe.assigned_at || null,
            nowIso,
            businessId,
            cpe.id,
            branchId
          ),
          ctx.env.DB.prepare(
            `INSERT INTO isp_cpe_movements (
              id, business_id, branch_id, cpe_id, subscriber_id, movement_type, unit_cost_minor,
              journal_id, notes, idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            moveId,
            businessId,
            branchId,
            cpe.id,
            cpe.subscriber_id || null,
            movementType,
            cpe.unit_cost_minor,
            journalId,
            cleanText(body.notes, 300) || `Status changed from ${cpe.status} to ${nextStatus}`,
            scopedIdem,
            actorUid,
            nowIso
          ),
          ...journalStmts,
        ]);

        const updated = await ctx.env.DB.prepare(
          `SELECT * FROM isp_cpe_inventory WHERE business_id = ? AND id = ? AND branch_id = ? LIMIT 1`
        )
          .bind(businessId, cpe.id, branchId)
          .first<IspCpeRecord>();

        const respBody = { ok: true, cpe: updated, journal_id: journalId };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_cpe_inventory',
            cpe.id,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 200);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 7. Generate Subscriber Invoice (Installation fee + Recurring with Deferred Revenue schedule)
    router.post('/api/v2/isp/billing/generate', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'ledger.post', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('billing-generate', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const subscriberId = cleanText(body.subscriber_id, 80);
        if (!subscriberId) {
          throw new GuardError(400, 'MISSING_SUBSCRIBER', 'subscriber_id is required.');
        }

        const sub = await ctx.env.DB.prepare(
          `SELECT * FROM isp_subscribers WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, subscriberId)
          .first<IspSubscriberRecord>();
        if (!sub) throw new GuardError(404, 'SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');

        const plan = await ctx.env.DB.prepare(
          `SELECT * FROM isp_plans WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, sub.plan_id)
          .first<IspPlanRecord>();
        if (!plan) throw new GuardError(404, 'PLAN_NOT_FOUND', 'Subscriber plan not found.');

        const issueDate = cleanText(body.issue_date, 20) || todayIsoDate();
        const dueDate = cleanText(body.due_date, 20) || addDaysIso(issueDate, 7);
        const periodYm = cleanText(body.period_ym, 7) || periodYmFromDate(issueDate);
        const policies = await loadIspPolicyRules(ctx.env.DB, businessId, branchId);
        const policy = resolveEffectiveIspPolicy(policies, businessId, branchId, issueDate);

        const includeInstall = Boolean(body.include_installation);
        const includeRecurring = body.include_recurring !== false;

        const installationMinor = includeInstall
          ? Math.max(
              0,
              Math.round(Number(body.custom_installation_minor ?? plan.installation_fee_minor))
            )
          : 0;
        const recurringMinor = includeRecurring
          ? Math.max(
              0,
              Math.round(Number(body.custom_recurring_minor ?? plan.recurring_fee_minor))
            )
          : 0;

        const subtotalMinor = installationMinor + recurringMinor;
        if (subtotalMinor <= 0) {
          throw new GuardError(
            400,
            'ZERO_INVOICE_AMOUNT',
            'Billing amount must be greater than zero.'
          );
        }

        const taxMinor = Math.round((subtotalMinor * policy.isp_vat_rate_bps) / 10000);
        const exciseMinor = Math.round((subtotalMinor * policy.isp_excise_duty_bps) / 10000);
        const totalMinor = subtotalMinor + taxMinor + exciseMinor;

        const invoiceKind: IspInvoiceKind =
          installationMinor > 0 && recurringMinor > 0
            ? 'COMBINED'
            : installationMinor > 0
              ? 'INSTALLATION'
              : 'RECURRING';

        const deferRecurring = recurringMinor > 0 && body.defer_revenue !== false;
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        const invoiceId = nextId('ispinv');
        const invoiceNo = genCode('ISPINV');
        const journalId = makeJournalId();

        let deferredScheduleId: string | null = null;
        const stmts: D1Statement[] = [];

        if (deferRecurring) {
          deferredScheduleId = nextId('ispdef');
          const periodCount = Math.max(1, Math.min(36, Math.round(Number(body.period_count || 1))));
          const cycleDays = plan.billing_cycle_days || policy.default_deferred_revenue_days || 30;
          const split = splitDeferredRevenueScheduleMinor({
            total_deferred_minor: recurringMinor,
            start_date: issueDate,
            cycle_days: cycleDays,
            period_count: periodCount,
          });

          stmts.push(
            ctx.env.DB.prepare(
              `INSERT INTO isp_deferred_schedules (
                id, business_id, branch_id, invoice_id, subscriber_id, plan_id,
                total_deferred_minor, recognized_minor, remaining_minor, period_count,
                start_date, end_date, deferred_account_code, revenue_account_code,
                status, created_by, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, '4035', 'ACTIVE', ?, ?, ?)`
            ).bind(
              deferredScheduleId,
              businessId,
              branchId,
              invoiceId,
              sub.id,
              plan.id,
              recurringMinor,
              recurringMinor,
              split.lines.length,
              issueDate,
              split.end_date,
              policy.deferred_revenue_account_code || '2300',
              actorUid,
              nowIso,
              nowIso
            )
          );

          for (const line of split.lines) {
            stmts.push(
              ctx.env.DB.prepare(
                `INSERT INTO isp_deferred_schedule_lines (
                  id, business_id, branch_id, schedule_id, line_seq, release_date, period_ym,
                  amount_minor, status, journal_id, recognized_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL)`
              ).bind(
                nextId('ispdefl'),
                businessId,
                branchId,
                deferredScheduleId,
                line.line_seq,
                line.release_date,
                line.period_ym,
                line.amount_minor
              )
            );
          }
        }

        const journalInput = buildIspInvoiceJournal({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          entry_date: issueDate,
          invoice_id: invoiceId,
          invoice_no: invoiceNo,
          subscriber_id: sub.id,
          installation_minor: installationMinor,
          recurring_minor: recurringMinor,
          tax_minor: taxMinor,
          excise_minor: exciseMinor,
          defer_recurring: deferRecurring,
          deferred_account_code: policy.deferred_revenue_account_code || '2300',
          created_by: actorUid,
        });

        const journalStmts = journalInput
          ? (await buildJournalStatementsForBusiness(ctx.env.DB, businessId, journalInput, `${scopedIdem}:j`)).statements
          : [];

        const invStmt = ctx.env.DB.prepare(
          `INSERT INTO isp_invoices (
            id, business_id, branch_id, invoice_no, subscriber_id, plan_id, period_ym,
            issue_date, due_date, invoice_kind, subtotal_minor, installation_minor,
            recurring_minor, tax_minor, excise_minor, total_minor, credited_minor,
            paid_minor, balance_minor, deferred_schedule_id, status, journal_id,
            notes, idempotency_key, created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, 'OPEN', ?, ?, ?, ?, ?, ?)`
        ).bind(
          invoiceId,
          businessId,
          branchId,
          invoiceNo,
          sub.id,
          plan.id,
          periodYm,
          issueDate,
          dueDate,
          invoiceKind,
          subtotalMinor,
          installationMinor,
          recurringMinor,
          taxMinor,
          exciseMinor,
          totalMinor,
          totalMinor,
          deferredScheduleId,
          journalId,
          cleanText(body.notes, 300),
          scopedIdem,
          actorUid,
          nowIso,
          nowIso
        );

        await runBatches(ctx.env.DB, [invStmt, ...stmts, ...journalStmts]);

        const created = await ctx.env.DB.prepare(
          `SELECT * FROM isp_invoices WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, invoiceId)
          .first<IspInvoiceRecord>();

        const respBody = {
          ok: true,
          invoice: created,
          deferred_schedule_id: deferredScheduleId,
          journal_id: journalId,
        };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_invoices',
            invoiceId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 8. Release due Deferred Revenue Schedule lines (2300 -> 4035)
    router.post('/api/v2/isp/deferred/release', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'ledger.post', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('deferred-release', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const asOfDate = cleanText(body.as_of_date, 20) || todayIsoDate();
        const scheduleIdFilter = cleanText(body.schedule_id, 80);

        const dueLinesRes = scheduleIdFilter
          ? await ctx.env.DB.prepare(
              `SELECT l.*, s.subscriber_id, s.deferred_account_code, s.revenue_account_code
               FROM isp_deferred_schedule_lines l
               JOIN isp_deferred_schedules s ON s.id = l.schedule_id AND s.business_id = l.business_id AND s.branch_id = l.branch_id
               WHERE l.business_id = ? AND l.branch_id = ? AND l.schedule_id = ? AND l.status = 'PENDING' AND l.release_date <= ?
               ORDER BY l.release_date ASC, l.line_seq ASC
               LIMIT 50`
            )
              .bind(businessId, branchId, scheduleIdFilter, asOfDate)
              .all<
                IspDeferredScheduleLineRecord & {
                  subscriber_id: string;
                  deferred_account_code: string;
                  revenue_account_code: string;
                }
              >()
          : await ctx.env.DB.prepare(
              `SELECT l.*, s.subscriber_id, s.deferred_account_code, s.revenue_account_code
               FROM isp_deferred_schedule_lines l
               JOIN isp_deferred_schedules s ON s.id = l.schedule_id AND s.business_id = l.business_id AND s.branch_id = l.branch_id
               WHERE l.business_id = ? AND l.branch_id = ? AND l.status = 'PENDING' AND l.release_date <= ?
               ORDER BY l.release_date ASC, l.line_seq ASC
               LIMIT 50`
            )
              .bind(businessId, branchId, asOfDate)
              .all<
                IspDeferredScheduleLineRecord & {
                  subscriber_id: string;
                  deferred_account_code: string;
                  revenue_account_code: string;
                }
              >();

        const dueLines = dueLinesRes.results || [];
        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();
        const stmts: D1Statement[] = [];
        const touchedSchedules = new Map<string, number>();
        let totalReleasedMinor = 0;

        const journalBuildInputs = dueLines.flatMap((line) => {
          if (line.amount_minor <= 0) return [];
          const journalId = makeJournalId();
          const journalInput = buildIspDeferredReleaseJournal({
            journal_id: journalId,
            business_id: businessId,
            branch_id: branchId,
            entry_date: asOfDate,
            schedule_id: line.schedule_id,
            line_id: line.id,
            subscriber_id: line.subscriber_id,
            amount_minor: line.amount_minor,
            deferred_account_code: line.deferred_account_code,
            revenue_account_code: line.revenue_account_code,
            created_by: actorUid,
          });
          return journalInput
            ? [{ lineId: line.id, journalInput, idempotencyKey: `${scopedIdem}:${line.id}` }]
            : [];
        });
        const builtJournals = await buildJournalStatementsForBusinessBatch(
          ctx.env.DB,
          businessId,
          journalBuildInputs.map(({ journalInput, idempotencyKey }) => ({ journalInput, idempotencyKey }))
        );
        const journalByLine = new Map(
          journalBuildInputs.map(({ lineId }, index) => [lineId, builtJournals[index]])
        );
        for (const built of builtJournals) stmts.push(...built.statements);

        for (const line of dueLines) {
          const builtJournal = journalByLine.get(line.id);
          const lineJournalId = builtJournal?.journal_id ?? null;

          stmts.push(
            ctx.env.DB.prepare(
              `UPDATE isp_deferred_schedule_lines
               SET status = 'RECOGNIZED', journal_id = ?, recognized_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ? AND status = 'PENDING'`
            ).bind(lineJournalId, nowIso, businessId, branchId, line.id)
          );

          touchedSchedules.set(
            line.schedule_id,
            (touchedSchedules.get(line.schedule_id) || 0) + Number(line.amount_minor || 0)
          );
          totalReleasedMinor += Number(line.amount_minor || 0);
        }

        for (const [schedId, deltaMinor] of touchedSchedules.entries()) {
          stmts.push(
            ctx.env.DB.prepare(
              `UPDATE isp_deferred_schedules
               SET recognized_minor = recognized_minor + ?,
                   remaining_minor = MAX(0, remaining_minor - ?),
                   status = CASE WHEN remaining_minor - ? <= 0 THEN 'COMPLETED' ELSE 'ACTIVE' END,
                   updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(deltaMinor, deltaMinor, deltaMinor, nowIso, businessId, branchId, schedId)
          );
        }

        if (stmts.length > 0) {
          await runBatches(ctx.env.DB, stmts);
        }

        const respBody = {
          ok: true,
          released_lines_count: dueLines.length,
          released_minor: totalReleasedMinor,
        };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_deferred_schedules',
            scheduleIdFilter || asOfDate,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 200);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 9. Record Subscriber Payment
    router.post('/api/v2/isp/payments', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'ledger.post', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('payment', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const invoiceId = cleanText(body.invoice_id, 80);
        const amountMinor = Math.round(Number(body.amount_minor || 0));
        if (!invoiceId || amountMinor <= 0) {
          throw new GuardError(400, 'INVALID_PAYMENT', 'invoice_id and positive amount_minor are required.');
        }

        const inv = await ctx.env.DB.prepare(
          `SELECT * FROM isp_invoices WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, invoiceId)
          .first<IspInvoiceRecord>();
        if (!inv) throw new GuardError(404, 'INVOICE_NOT_FOUND', 'ISP invoice not found.');
        if (inv.balance_minor <= 0) {
          throw new GuardError(409, 'INVOICE_SETTLED', 'Invoice has no remaining balance.');
        }
        if (amountMinor > inv.balance_minor) {
          throw new GuardError(
            400,
            'OVERPAYMENT_NOT_ALLOWED',
            `Payment (${amountMinor}) exceeds remaining balance (${inv.balance_minor}).`
          );
        }

        const paymentMethod = parsePayMethod(body.payment_method, 'mpesa');
        const paymentDate = cleanText(body.payment_date, 20) || todayIsoDate();
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        const paymentId = nextId('isppay');
        const receiptNo = genCode('ISPRCT');
        const journalId = makeJournalId();

        const jInput = buildIspPaymentJournal({
          journal_id: journalId,
          business_id: businessId,
          branch_id: branchId,
          entry_date: paymentDate,
          payment_id: paymentId,
          receipt_no: receiptNo,
          subscriber_id: inv.subscriber_id,
          amount_minor: amountMinor,
          payment_method: paymentMethod,
          created_by: actorUid,
        });
        const journalStmts = jInput
          ? (await buildJournalStatementsForBusiness(ctx.env.DB, businessId, jInput, `${scopedIdem}:j`)).statements
          : [];

        const newPaid = inv.paid_minor + amountMinor;
        const newBal = Math.max(0, inv.balance_minor - amountMinor);
        const newStatus = newBal === 0 ? 'PAID' : 'PARTIAL';

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO isp_payments (
              id, business_id, branch_id, receipt_no, invoice_id, subscriber_id, payment_date,
              amount_minor, payment_method, payment_reference, journal_id, notes, idempotency_key,
              created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            paymentId,
            businessId,
            branchId,
            receiptNo,
            inv.id,
            inv.subscriber_id,
            paymentDate,
            amountMinor,
            paymentMethod,
            cleanText(body.payment_reference, 80),
            journalId,
            cleanText(body.notes, 300),
            scopedIdem,
            actorUid,
            nowIso
          ),
          ctx.env.DB.prepare(
            `UPDATE isp_invoices
             SET paid_minor = ?, balance_minor = ?, status = ?, updated_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(newPaid, newBal, newStatus, nowIso, businessId, branchId, inv.id),
          ...journalStmts,
        ]);

        const paymentRow = await ctx.env.DB.prepare(
          `SELECT * FROM isp_payments WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, paymentId)
          .first<IspPaymentRecord>();

        const respBody = { ok: true, payment: paymentRow, journal_id: journalId };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_payments',
            paymentId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 10. Generate Hotspot Vouchers + Vendor-Agnostic Signed Webhook Payload (MikroTik / RADIUS bridge)
    router.post('/api/v2/isp/vouchers/generate', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('voucher-batch', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const qty = Math.max(1, Math.min(50, Math.round(Number(body.quantity || 1))));
        const profileName = cleanText(body.profile_name, 80) || '1HR-UNLIMITED';
        const durationMins = Math.max(5, Math.round(Number(body.duration_minutes || 60)));
        const dataCapMb = Math.max(0, Math.round(Number(body.data_cap_mb || 0)));
        const unitPriceMinor = Math.max(0, Math.round(Number(body.price_minor || 0)));
        const paymentMethod = parsePayMethod(body.payment_method, 'mpesa');
        const planId = cleanText(body.plan_id, 80);
        if (planId) {
          const plan = await ctx.env.DB.prepare(
            'SELECT id FROM isp_plans WHERE business_id = ? AND id = ? LIMIT 1'
          ).bind(businessId, planId).first<{ id: string }>();
          if (!plan) throw new GuardError(404, 'PLAN_NOT_FOUND', 'Selected ISP plan not found.');
        }

        const today = todayIsoDate();
        const policies = await loadIspPolicyRules(ctx.env.DB, businessId, branchId);
        const policy = resolveEffectiveIspPolicy(policies, businessId, branchId, today);

        const unitTaxMinor = Math.round((unitPriceMinor * policy.isp_vat_rate_bps) / 10000);
        const unitTotalMinor = unitPriceMinor + unitTaxMinor;
        const batchSubtotal = unitPriceMinor * qty;
        const batchTax = unitTaxMinor * qty;

        const batchCode = genCode('HSB');
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        let journalId: string | null = null;
        const stmts: D1Statement[] = [];

        if (batchSubtotal + batchTax > 0 && body.post_sale_journal !== false) {
          journalId = makeJournalId();
          const jInput = buildIspHotspotSaleJournal({
            journal_id: journalId,
            business_id: businessId,
            branch_id: branchId,
            entry_date: today,
            batch_code: batchCode,
            subtotal_minor: batchSubtotal,
            tax_minor: batchTax,
            payment_method: paymentMethod,
            created_by: actorUid,
          });
          if (jInput) {
            const built = await buildJournalStatementsForBusiness(
              ctx.env.DB,
              businessId,
              jInput,
              `${scopedIdem}:j`
            );
            stmts.push(...built.statements);
          } else {
            journalId = null;
          }
        }

        const voucherSummaries: Array<{
          voucher_code: string;
          profile_name: string;
          duration_minutes: number;
          data_cap_mb: number;
        }> = [];

        for (let i = 0; i < qty; i += 1) {
          const code = `${Math.random().toString(36).slice(2, 6).toUpperCase()}-${Math.random()
            .toString(36)
            .slice(2, 6)
            .toUpperCase()}`;
          voucherSummaries.push({
            voucher_code: code,
            profile_name: profileName,
            duration_minutes: durationMins,
            data_cap_mb: dataCapMb,
          });
          stmts.push(
            ctx.env.DB.prepare(
              `INSERT INTO isp_hotspot_vouchers (
                id, business_id, branch_id, batch_code, voucher_code, plan_id, profile_name,
                duration_minutes, data_cap_mb, price_minor, tax_minor, total_minor, payment_method,
                status, activated_at, expires_at, journal_id, batch_idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'UNUSED', NULL, NULL, ?, ?, ?, ?)`
            ).bind(
              nextId('isphsv'),
              businessId,
              branchId,
              batchCode,
              code,
              planId,
              profileName,
              durationMins,
              dataCapMb,
              unitPriceMinor,
              unitTaxMinor,
              unitTotalMinor,
              paymentMethod,
              journalId,
              scopedIdem,
              actorUid,
              nowIso
            )
          );
        }

        let deliveryRecord: IspHotspotWebhookDeliveryRecord | null = null;
        const webhookIdParam = cleanText(body.webhook_id, 80);
        const webhookRow = webhookIdParam
          ? await ctx.env.DB.prepare(
              `SELECT * FROM isp_hotspot_webhooks WHERE business_id = ? AND branch_id = ? AND id = ? AND active = 1 LIMIT 1`
            )
              .bind(businessId, branchId, webhookIdParam)
              .first<{
                id: string;
                webhook_url: string;
                target_protocol: IspWebhookProtocol;
                signing_secret_value: string;
              }>()
          : await ctx.env.DB.prepare(
              `SELECT * FROM isp_hotspot_webhooks WHERE business_id = ? AND branch_id = ? AND active = 1 ORDER BY updated_at DESC LIMIT 1`
            )
              .bind(businessId, branchId)
              .first<{
                id: string;
                webhook_url: string;
                target_protocol: IspWebhookProtocol;
                signing_secret_value: string;
              }>();

        if (webhookRow) {
          const deliveryId = nextId('isphdel');
          const { raw_json } = buildHotspotWebhookEnvelope({
            event_type: 'voucher.provision',
            delivery_id: deliveryId,
            timestamp_iso: nowIso,
            business_id: businessId,
            branch_id: branchId,
            target_protocol: webhookRow.target_protocol,
            data: {
              batch_code: batchCode,
              vouchers: voucherSummaries,
            },
          });
          const signatureHeader = await signHotspotWebhookPayload(
            webhookRow.signing_secret_value,
            nowIso,
            raw_json
          );

          let deliveryStatus: 'SIGNED_READY' | 'SENT' | 'FAILED' = 'SIGNED_READY';
          let httpStatus: number | null = null;
          let responseSnippet: string | null = null;

          if (body.deliver_live) {
            try {
              const safeUrl = validateSafeWebhookUrl(webhookRow.webhook_url);
              const res = await fetch(safeUrl, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Maze-Event': 'voucher.provision',
                  'X-Maze-Delivery-Id': deliveryId,
                  'X-Maze-Timestamp': nowIso,
                  'X-Maze-Signature': signatureHeader,
                },
                body: raw_json,
                signal: AbortSignal.timeout(3000),
              });
              httpStatus = res.status;
              deliveryStatus = res.ok ? 'SENT' : 'FAILED';
              responseSnippet =
                cleanText(await res.text().catch(() => ''), 240) || `HTTP ${res.status}`;
            } catch (err) {
              deliveryStatus = 'FAILED';
              responseSnippet = err instanceof Error ? err.message.slice(0, 200) : 'Delivery failed';
            }
          }

          stmts.push(
            ctx.env.DB.prepare(
              `INSERT INTO isp_hotspot_webhook_deliveries (
                id, business_id, branch_id, webhook_id, event_type, delivery_id, payload_json,
                signature_header, timestamp_iso, delivery_status, http_status, response_snippet,
                idempotency_key, created_by, created_at
              ) VALUES (?, ?, ?, ?, 'voucher.provision', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              deliveryId,
              businessId,
              branchId,
              webhookRow.id,
              deliveryId,
              raw_json,
              signatureHeader,
              nowIso,
              deliveryStatus,
              httpStatus,
              responseSnippet,
              `${scopedIdem}:webhook`,
              actorUid,
              nowIso
            )
          );

          deliveryRecord = {
            id: deliveryId,
            business_id: businessId,
            branch_id: branchId,
            webhook_id: webhookRow.id,
            event_type: 'voucher.provision',
            delivery_id: deliveryId,
            payload_json: raw_json,
            signature_header: signatureHeader,
            timestamp_iso: nowIso,
            delivery_status: deliveryStatus,
            http_status: httpStatus,
            response_snippet: responseSnippet,
            idempotency_key: `${scopedIdem}:webhook`,
            created_by: actorUid,
            created_at: nowIso,
          };
        }

        await runBatches(ctx.env.DB, stmts);

        const vouchersRes = await ctx.env.DB.prepare(
          `SELECT * FROM isp_hotspot_vouchers WHERE business_id = ? AND branch_id = ? AND batch_code = ? ORDER BY created_at ASC`
        )
          .bind(businessId, branchId, batchCode)
          .all<IspHotspotVoucherRecord>();

        const respBody = {
          ok: true,
          batch_code: batchCode,
          vouchers: vouchersRes.results || [],
          journal_id: journalId,
          webhook_delivery: deliveryRecord,
        };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_hotspot_vouchers',
            batchCode,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 11. Update Hotspot Voucher status (activate or revoke)
    router.post('/api/v2/isp/vouchers/:id/status', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey(`voucher-status:${ctx.params.id}`, branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const nextStatus = String(body.status || '').trim().toUpperCase() as IspVoucherStatus;
        if (!VALID_VOUCHER_STATUSES.has(nextStatus)) {
          throw new GuardError(400, 'INVALID_STATUS', 'Invalid voucher status.');
        }

        const voucher = await ctx.env.DB.prepare(
          `SELECT * FROM isp_hotspot_vouchers WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, ctx.params.id)
          .first<IspHotspotVoucherRecord>();
        if (!voucher) throw new GuardError(404, 'VOUCHER_NOT_FOUND', 'Hotspot voucher not found.');

        const nowIso = new Date().toISOString();
        const activatedAt =
          nextStatus === 'ACTIVE' ? voucher.activated_at || nowIso : voucher.activated_at || null;
        const expiresAt =
          nextStatus === 'ACTIVE' && !voucher.expires_at
            ? new Date(Date.now() + voucher.duration_minutes * 60000).toISOString()
            : voucher.expires_at || null;

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `UPDATE isp_hotspot_vouchers
             SET status = ?, activated_at = ?, expires_at = ?
             WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nextStatus, activatedAt, expiresAt, businessId, branchId, voucher.id),
        ]);

        const updated = await ctx.env.DB.prepare(
          `SELECT * FROM isp_hotspot_vouchers WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, voucher.id)
          .first<IspHotspotVoucherRecord>();

        const respBody = { ok: true, voucher: updated, branch_id: branchId };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_hotspot_vouchers',
            voucher.id,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 200);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 12. Configure Vendor-Agnostic Hotspot Provisioning Webhook (MikroTik / RADIUS / Generic)
    router.post('/api/v2/isp/webhooks/config', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'branches.manage', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('webhook-config', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const endpointName = cleanText(body.endpoint_name, 80) || 'Primary Provisioning Bridge';
        const webhookUrl = validateSafeWebhookUrl(String(body.webhook_url || ''));
        const protocol = String(body.target_protocol || 'GENERIC_WEBHOOK')
          .trim()
          .toUpperCase() as IspWebhookProtocol;
        if (!VALID_PROTOCOLS.has(protocol)) {
          throw new GuardError(
            400,
            'INVALID_PROTOCOL',
            'target_protocol must be GENERIC_WEBHOOK, MIKROTIK_BRIDGE, or RADIUS_BRIDGE.'
          );
        }

        const secret =
          cleanText(body.signing_secret, 128) ||
          `whsec_${crypto.randomUUID().replace(/-/g, '')}`;
        const secretHint = maskSecretHint(secret);
        const active = body.active === undefined ? 1 : body.active ? 1 : 0;
        const notes = cleanText(body.notes, 300);
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        const webhookId = nextId('ispwhk');

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO isp_hotspot_webhooks (
              id, business_id, branch_id, endpoint_name, webhook_url, target_protocol,
              signing_secret_value, signing_secret_hint, active, notes, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, endpoint_name) DO UPDATE SET
              webhook_url = excluded.webhook_url,
              target_protocol = excluded.target_protocol,
              signing_secret_value = excluded.signing_secret_value,
              signing_secret_hint = excluded.signing_secret_hint,
              active = excluded.active,
              notes = excluded.notes,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`
          ).bind(
            webhookId,
            businessId,
            branchId,
            endpointName,
            webhookUrl,
            protocol,
            secret,
            secretHint,
            active,
            notes,
            actorUid,
            nowIso,
            nowIso
          ),
        ]);

        const saved = await ctx.env.DB.prepare(
          `SELECT id, business_id, branch_id, endpoint_name, webhook_url, target_protocol,
                  signing_secret_hint, active, last_dispatched_at, last_status_code, notes,
                  updated_by, created_at, updated_at
           FROM isp_hotspot_webhooks WHERE business_id = ? AND branch_id = ? AND endpoint_name = ? LIMIT 1`
        )
          .bind(businessId, branchId, endpointName)
          .first<IspHotspotWebhookPublicRecord>();

        const respBody = { ok: true, webhook: saved };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_hotspot_webhooks',
            saved?.id || webhookId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 200);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 13. Dispatch or test-sign a Webhook event (subscriber.suspend / activate / voucher.provision / revoke)
    router.post('/api/v2/isp/webhooks/dispatch', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('webhook-dispatch', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const eventType = String(body.event_type || 'voucher.provision').trim() as IspWebhookEventType;
        if (!VALID_WEBHOOK_EVENTS.has(eventType)) {
          throw new GuardError(400, 'INVALID_EVENT', 'Unsupported hotspot webhook event_type.');
        }

        const webhookIdParam = cleanText(body.webhook_id, 80);
        const webhookRow = webhookIdParam
          ? await ctx.env.DB.prepare(
              `SELECT * FROM isp_hotspot_webhooks WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
            )
              .bind(businessId, branchId, webhookIdParam)
              .first<{
                id: string;
                webhook_url: string;
                target_protocol: IspWebhookProtocol;
                signing_secret_value: string;
              }>()
          : await ctx.env.DB.prepare(
              `SELECT * FROM isp_hotspot_webhooks WHERE business_id = ? AND branch_id = ? AND active = 1 ORDER BY updated_at DESC LIMIT 1`
            )
              .bind(businessId, branchId)
              .first<{
                id: string;
                webhook_url: string;
                target_protocol: IspWebhookProtocol;
                signing_secret_value: string;
              }>();

        if (!webhookRow) {
          throw new GuardError(404, 'WEBHOOK_NOT_FOUND', 'Configure a hotspot provisioning webhook first.');
        }

        const nowIso = new Date().toISOString();
        const deliveryId = nextId('isphdel');
        const actorUid = effectiveActorUid(auth);
        const payloadData =
          body.data && typeof body.data === 'object' && !Array.isArray(body.data)
            ? (body.data as Record<string, unknown>)
            : {};
        const { raw_json } = buildHotspotWebhookEnvelope({
          event_type: eventType,
          delivery_id: deliveryId,
          timestamp_iso: nowIso,
          business_id: businessId,
          branch_id: branchId,
          target_protocol: webhookRow.target_protocol,
          data: payloadData,
        });
        const signatureHeader = await signHotspotWebhookPayload(
          webhookRow.signing_secret_value,
          nowIso,
          raw_json
        );

        let deliveryStatus: 'SIGNED_READY' | 'SENT' | 'FAILED' = 'SIGNED_READY';
        let httpStatus: number | null = null;
        let responseSnippet: string | null = null;

        if (body.deliver_live) {
          try {
            const safeUrl = validateSafeWebhookUrl(webhookRow.webhook_url);
            const res = await fetch(safeUrl, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Maze-Event': eventType,
                'X-Maze-Delivery-Id': deliveryId,
                'X-Maze-Timestamp': nowIso,
                'X-Maze-Signature': signatureHeader,
              },
              body: raw_json,
              signal: AbortSignal.timeout(3000),
            });
            httpStatus = res.status;
            deliveryStatus = res.ok ? 'SENT' : 'FAILED';
            responseSnippet =
              cleanText(await res.text().catch(() => ''), 240) || `HTTP ${res.status}`;
          } catch (err) {
            deliveryStatus = 'FAILED';
            responseSnippet = err instanceof Error ? err.message.slice(0, 200) : 'Delivery failed';
          }
        }

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO isp_hotspot_webhook_deliveries (
              id, business_id, branch_id, webhook_id, event_type, delivery_id, payload_json,
              signature_header, timestamp_iso, delivery_status, http_status, response_snippet,
              idempotency_key, created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            deliveryId,
            businessId,
            branchId,
            webhookRow.id,
            eventType,
            deliveryId,
            raw_json,
            signatureHeader,
            nowIso,
            deliveryStatus,
            httpStatus,
            responseSnippet,
            scopedIdem,
            actorUid,
            nowIso
          ),
          ctx.env.DB.prepare(
            `UPDATE isp_hotspot_webhooks SET last_dispatched_at = ?, last_status_code = ?, updated_at = ? WHERE business_id = ? AND branch_id = ? AND id = ?`
          ).bind(nowIso, httpStatus, nowIso, businessId, branchId, webhookRow.id),
        ]);

        const delivery = await ctx.env.DB.prepare(
          `SELECT * FROM isp_hotspot_webhook_deliveries WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, deliveryId)
          .first<IspHotspotWebhookDeliveryRecord>();

        const respBody = { ok: true, delivery };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_hotspot_webhook_deliveries',
            deliveryId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 14. Create or Update Service Ticket with SLA tracking
    router.post('/api/v2/isp/tickets', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'inventory.adjust', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('ticket', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        const existingId = cleanText(body.id, 80);

        if (existingId) {
          const existing = await ctx.env.DB.prepare(
            `SELECT * FROM isp_service_tickets WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, branchId, existingId)
            .first<IspServiceTicketRecord>();
          if (!existing) throw new GuardError(404, 'TICKET_NOT_FOUND', 'Service ticket not found.');

          const nextStatus = body.status
            ? (String(body.status).trim().toUpperCase() as IspTicketStatus)
            : existing.status;
          if (!VALID_TICKET_STATUSES.has(nextStatus)) {
            throw new GuardError(400, 'INVALID_STATUS', 'Invalid ticket status.');
          }

          const firstResp =
            existing.first_response_at ||
            cleanText(body.first_response_at, 40) ||
            (nextStatus !== 'OPEN' ? nowIso : null);
          const resolvedAt =
            nextStatus === 'RESOLVED' || nextStatus === 'CLOSED'
              ? existing.resolved_at || cleanText(body.resolved_at, 40) || nowIso
              : existing.resolved_at || null;

          const sla = evaluateTicketSla(
            {
              opened_at: existing.opened_at,
              first_response_at: firstResp,
              resolved_at: resolvedAt,
              sla_response_mins: existing.sla_response_mins,
              sla_resolution_hours: existing.sla_resolution_hours,
              status: nextStatus,
            },
            nowIso
          );

          await runBatches(ctx.env.DB, [
            ctx.env.DB.prepare(
              `UPDATE isp_service_tickets
               SET status = ?, first_response_at = ?, resolved_at = ?,
                   response_breached = ?, resolution_breached = ?,
                   assigned_to = ?, resolution_notes = ?, updated_at = ?
               WHERE business_id = ? AND branch_id = ? AND id = ?`
            ).bind(
              nextStatus,
              firstResp,
              resolvedAt,
              sla.response_breached ? 1 : 0,
              sla.resolution_breached ? 1 : 0,
              cleanText(body.assigned_to, 80) || existing.assigned_to || null,
              cleanText(body.resolution_notes, 400) || existing.resolution_notes || null,
              nowIso,
              businessId,
              branchId,
              existing.id
            ),
          ]);

          const updated = await ctx.env.DB.prepare(
            `SELECT * FROM isp_service_tickets WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
          )
            .bind(businessId, branchId, existing.id)
            .first<IspServiceTicketRecord>();
          const respBody = { ok: true, ticket: updated };
          await runBatches(ctx.env.DB, [
            buildIdempotencyStatement(
              ctx.env.DB,
              businessId,
              scopedIdem,
              'isp_service_tickets',
              existing.id,
              respBody,
              nowIso
            ),
          ]);
          return jsonResponse(respBody, 200);
        }

        const subscriberId = cleanText(body.subscriber_id, 80);
        const subject = cleanText(body.subject, 160);
        if (!subscriberId || !subject) {
          throw new GuardError(400, 'INVALID_TICKET', 'subscriber_id and subject are required.');
        }

        const sub = await ctx.env.DB.prepare(
          `SELECT id, plan_id FROM isp_subscribers WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, subscriberId)
          .first<{ id: string; plan_id: string }>();
        if (!sub) throw new GuardError(404, 'SUBSCRIBER_NOT_FOUND', 'Subscriber not found.');

        const plan = await ctx.env.DB.prepare(
          `SELECT sla_response_mins, sla_resolution_hours FROM isp_plans WHERE business_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, sub.plan_id)
          .first<{ sla_response_mins: number; sla_resolution_hours: number }>();

        const policies = await loadIspPolicyRules(ctx.env.DB, businessId, branchId);
        const policy = resolveEffectiveIspPolicy(policies, businessId, branchId, todayIsoDate());

        const category = String(body.category || 'LOS_RED_LIGHT').trim().toUpperCase() as IspTicketCategory;
        const priority = String(body.priority || 'MEDIUM').trim().toUpperCase() as IspTicketPriority;
        if (!VALID_TICKET_CATEGORIES.has(category)) {
          throw new GuardError(400, 'INVALID_CATEGORY', 'Invalid service ticket category.');
        }
        if (!VALID_TICKET_PRIORITIES.has(priority)) {
          throw new GuardError(400, 'INVALID_PRIORITY', 'Invalid ticket priority.');
        }

        const slaRespMins = Math.max(
          1,
          Math.round(Number(body.sla_response_mins ?? plan?.sla_response_mins ?? policy.default_sla_response_mins))
        );
        const slaResHours = Math.max(
          1,
          Math.round(Number(body.sla_resolution_hours ?? plan?.sla_resolution_hours ?? policy.default_sla_resolution_hours))
        );

        const ticketId = nextId('isptkt');
        const ticketNo = genCode('TKT');

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO isp_service_tickets (
              id, business_id, branch_id, ticket_no, subscriber_id, category, priority, subject,
              description, sla_response_mins, sla_resolution_hours, opened_at, first_response_at,
              resolved_at, response_breached, resolution_breached, status, assigned_to,
              resolution_notes, idempotency_key, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 0, 0, 'OPEN', ?, NULL, ?, ?, ?, ?)`
          ).bind(
            ticketId,
            businessId,
            branchId,
            ticketNo,
            sub.id,
            category,
            priority,
            subject,
            cleanText(body.description, 600),
            slaRespMins,
            slaResHours,
            nowIso,
            cleanText(body.assigned_to, 80),
            scopedIdem,
            actorUid,
            nowIso,
            nowIso
          ),
        ]);

        const created = await ctx.env.DB.prepare(
          `SELECT * FROM isp_service_tickets WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, ticketId)
          .first<IspServiceTicketRecord>();

        const respBody = { ok: true, ticket: created };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_service_tickets',
            ticketId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 15. Log Outage with Automatic Customer Credit Calculation & Balanced Ledger Posting
    router.post('/api/v2/isp/outages', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'ledger.post', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('outage', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        await ensureIspCoaAndPolicySeeds(ctx.env.DB, businessId);

        const nodeZone = cleanText(body.node_zone, 80) || 'ALL';
        const title = cleanText(body.title, 160);
        if (!title) throw new GuardError(400, 'INVALID_OUTAGE', 'Outage title is required.');

        const startedAt = cleanText(body.started_at, 40) || new Date().toISOString();
        const endedAt = cleanText(body.ended_at, 40) || new Date().toISOString();

        let durationMinutes = Number(body.duration_minutes);
        if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
          const sMs = Date.parse(startedAt);
          const eMs = Date.parse(endedAt);
          durationMinutes =
            !Number.isNaN(sMs) && !Number.isNaN(eMs) && eMs > sMs
              ? Math.round((eMs - sMs) / 60000)
              : 0;
        }
        durationMinutes = Math.max(1, Math.round(durationMinutes));

        const asOfDate = startedAt.slice(0, 10);
        const policies = await loadIspPolicyRules(ctx.env.DB, businessId, branchId);
        const policy = resolveEffectiveIspPolicy(policies, businessId, branchId, asOfDate);

        const [subsRes, plansRes, openInvRes] = await Promise.all([
          ctx.env.DB.prepare(
            `SELECT * FROM isp_subscribers WHERE business_id = ? AND branch_id = ? AND status = 'ACTIVE' LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<IspSubscriberRecord>(),
          ctx.env.DB.prepare(`SELECT * FROM isp_plans WHERE business_id = ? LIMIT 100`)
            .bind(businessId)
            .all<IspPlanRecord>(),
          ctx.env.DB.prepare(
            `SELECT * FROM isp_invoices WHERE business_id = ? AND branch_id = ? AND status IN ('OPEN', 'PARTIAL') AND balance_minor > 0 ORDER BY issue_date DESC LIMIT 300`
          )
            .bind(businessId, branchId)
            .all<IspInvoiceRecord>(),
        ]);

        const plansById = new Map<string, IspPlanRecord>(
          (plansRes.results || []).map((p) => [p.id, p])
        );
        const openInvBySub = new Map<string, IspInvoiceRecord[]>();
        for (const inv of openInvRes.results || []) {
          const list = openInvBySub.get(inv.subscriber_id) || [];
          list.push(inv);
          openInvBySub.set(inv.subscriber_id, list);
        }

        const planFilterId = cleanText(body.plan_id, 80);
        if (planFilterId) {
          const plan = await ctx.env.DB.prepare(
            'SELECT id FROM isp_plans WHERE business_id = ? AND id = ? LIMIT 1'
          ).bind(businessId, planFilterId).first<{ id: string }>();
          if (!plan) throw new GuardError(404, 'PLAN_NOT_FOUND', 'Selected ISP plan not found in this branch.');
        }
        const computed = computeOutageCustomerCredits({
          outage_minutes: durationMinutes,
          threshold_mins: policy.outage_credit_threshold_mins,
          multiplier_bps: policy.outage_credit_multiplier_bps,
          node_zone: nodeZone,
          plan_id: planFilterId,
          subscribers: subsRes.results || [],
          plansById,
          openInvoicesBySubscriberId: openInvBySub,
        });

        const outageId = nextId('ispout');
        const outageNo = genCode('OUT');
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        let journalId: string | null = null;
        const stmts: D1Statement[] = [];

        if (computed.total_credits_minor > 0) {
          journalId = makeJournalId();
          const jInput = buildIspOutageCreditJournal({
            journal_id: journalId,
            business_id: businessId,
            branch_id: branchId,
            entry_date: todayIsoDate(),
            outage_id: outageId,
            outage_no: outageNo,
            total_credit_minor: computed.total_credits_minor,
            created_by: actorUid,
          });
          if (jInput) {
            const built = await buildJournalStatementsForBusiness(
              ctx.env.DB,
              businessId,
              jInput,
              `${scopedIdem}:j`
            );
            stmts.push(...built.statements);
          } else {
            journalId = null;
          }
        }

        const outageStatus =
          computed.total_credits_minor > 0 ? 'RESOLVED_CREDITED' : 'RESOLVED_NO_CREDIT';

        stmts.push(
          ctx.env.DB.prepare(
            `INSERT INTO isp_outages (
              id, business_id, branch_id, outage_no, node_zone, plan_id, title, root_cause,
              started_at, ended_at, duration_minutes, credit_threshold_mins, credit_multiplier_bps,
              affected_subscribers_count, total_credits_minor, status, notes, idempotency_key,
              created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            outageId,
            businessId,
            branchId,
            outageNo,
            nodeZone,
            planFilterId,
            title,
            cleanText(body.root_cause, 200),
            startedAt,
            endedAt,
            durationMinutes,
            policy.outage_credit_threshold_mins,
            policy.outage_credit_multiplier_bps,
            computed.credits.length,
            computed.total_credits_minor,
            outageStatus,
            cleanText(body.notes, 300),
            scopedIdem,
            actorUid,
            nowIso,
            nowIso
          )
        );

        for (const item of computed.credits) {
          stmts.push(
            ctx.env.DB.prepare(
              `INSERT INTO isp_outage_credits (
                id, business_id, branch_id, outage_id, subscriber_id, invoice_id,
                plan_recurring_minor, outage_minutes, credit_minor, journal_id, status, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('ispoc'),
              businessId,
              branchId,
              outageId,
              item.subscriber_id,
              item.invoice_id,
              item.plan_recurring_minor,
              item.outage_minutes,
              item.credit_minor,
              journalId,
              item.status,
              nowIso
            )
          );

          if (item.invoice_id) {
            stmts.push(
              ctx.env.DB.prepare(
                `UPDATE isp_invoices
                 SET credited_minor = credited_minor + ?,
                     balance_minor = MAX(0, balance_minor - ?),
                     status = CASE
                       WHEN MAX(0, balance_minor - ?) = 0 AND paid_minor = 0 THEN 'CREDITED'
                       WHEN MAX(0, balance_minor - ?) = 0 THEN 'PAID'
                       ELSE 'PARTIAL'
                     END,
                     updated_at = ?
                 WHERE business_id = ? AND branch_id = ? AND id = ?`
              ).bind(
                item.credit_minor,
                item.credit_minor,
                item.credit_minor,
                item.credit_minor,
                nowIso,
                businessId,
                branchId,
                item.invoice_id
              )
            );
          }
        }

        await runBatches(ctx.env.DB, stmts);

        const outageRow = await ctx.env.DB.prepare(
          `SELECT * FROM isp_outages WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, outageId)
          .first<IspOutageRecord>();

        const creditsRes = await ctx.env.DB.prepare(
          `SELECT * FROM isp_outage_credits WHERE business_id = ? AND branch_id = ? AND outage_id = ?`
        )
          .bind(businessId, branchId, outageId)
          .all<IspOutageCreditRecord>();

        const respBody = {
          ok: true,
          outage: outageRow,
          credits: creditsRes.results || [],
          journal_id: journalId,
        };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_outages',
            outageId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 16. Log Network Utilisation & Backhaul Cost Inputs
    router.post('/api/v2/isp/utilisation', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'reports.view', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('utilisation', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const popNode = cleanText(body.pop_node, 80);
        const capacityMbps = Math.round(Number(body.capacity_mbps || 0));
        if (!popNode || capacityMbps <= 0) {
          throw new GuardError(400, 'INVALID_UTILISATION', 'pop_node and positive capacity_mbps are required.');
        }

        const recordedDate = cleanText(body.recorded_date, 20) || todayIsoDate();
        const periodYm = cleanText(body.period_ym, 7) || periodYmFromDate(recordedDate);
        const peakMbps = Math.max(0, Math.round(Number(body.peak_throughput_mbps || 0)));
        const avgMbps = Math.max(0, Math.round(Number(body.avg_throughput_mbps || 0)));
        const activeSessions = Math.max(0, Math.round(Number(body.active_sessions || 0)));
        const bwCostMinor = Math.max(0, Math.round(Number(body.upstream_bandwidth_cost_minor || 0)));
        const towerCostMinor = Math.max(0, Math.round(Number(body.tower_opex_minor || 0)));
        const nowIso = new Date().toISOString();
        const actorUid = effectiveActorUid(auth);
        const logId = nextId('isputl');

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO isp_network_utilisation_logs (
              id, business_id, branch_id, period_ym, recorded_date, pop_node, capacity_mbps,
              peak_throughput_mbps, avg_throughput_mbps, active_sessions,
              upstream_bandwidth_cost_minor, tower_opex_minor, notes, idempotency_key,
              created_by, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            logId,
            businessId,
            branchId,
            periodYm,
            recordedDate,
            popNode,
            capacityMbps,
            peakMbps,
            avgMbps,
            activeSessions,
            bwCostMinor,
            towerCostMinor,
            cleanText(body.notes, 300),
            scopedIdem,
            actorUid,
            nowIso
          ),
        ]);

        const created = await ctx.env.DB.prepare(
          `SELECT * FROM isp_network_utilisation_logs WHERE business_id = ? AND branch_id = ? AND id = ? LIMIT 1`
        )
          .bind(businessId, branchId, logId)
          .first<IspNetworkUtilisationRecord>();

        const respBody = { ok: true, log: created };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_network_utilisation_logs',
            logId,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 201);
      } catch (err) {
        return handleDomainError(err);
      }
    });

    // 17. Save Effective-Dated ISP Tax & Policy Rule
    router.post('/api/v2/isp/policies', async (ctx) => {
      try {
        const auth = await requireBusiness(ctx.request, ctx.env);
        const body = await readJsonBody(ctx.request);
        const businessId = resolveBusinessId(auth, body.business_id);
        const branchId = resolveBranchId(auth, body.branch_id);
        requirePermission(auth, 'branches.manage', branchId);
        const idemKey = requireIdempotencyKey(ctx.request, body);
        const scopedIdem = scopeIspIdempotencyKey('policy', branchId, idemKey);

        const replay = await checkIdempotencyReplay(ctx.env.DB, businessId, scopedIdem);
        if (replay) return jsonResponse({ ...replay, idempotent_replay: true }, 200);

        const ruleKey = String(body.rule_key || '').trim().toUpperCase() as IspPolicyRuleKey;
        if (!VALID_POLICY_KEYS.has(ruleKey)) {
          throw new GuardError(400, 'INVALID_RULE_KEY', 'Unsupported ISP policy rule_key.');
        }

        const effectiveFrom = cleanText(body.effective_from, 20) || todayIsoDate();
        const effectiveTo = body.effective_to ? cleanText(body.effective_to, 20) : null;
        const verStatus = (
          String(body.verification_status || 'NEEDS_VERIFICATION').trim().toUpperCase() ===
          'VERIFIED'
            ? 'VERIFIED'
            : 'NEEDS_VERIFICATION'
        ) as IspPolicyVerificationStatus;
        const valueInt = Math.round(Number(body.value_int || 0));
        const textVal = body.text_value !== undefined ? cleanText(body.text_value, 40) : null;
        const notes = cleanText(body.notes, 300);
        const actorUid = effectiveActorUid(auth);
        const nowIso = new Date().toISOString();

        await runBatches(ctx.env.DB, [
          ctx.env.DB.prepare(
            `INSERT INTO isp_policy_rules (
              id, business_id, branch_id, rule_key, value_int, text_value, effective_from,
              effective_to, verification_status, active, notes, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
            ON CONFLICT(business_id, branch_id, rule_key, effective_from) DO UPDATE SET
              value_int = excluded.value_int,
              text_value = excluded.text_value,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = 1,
              notes = excluded.notes,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at`
          ).bind(
            nextId('isppol'),
            businessId,
            branchId,
            ruleKey,
            valueInt,
            textVal,
            effectiveFrom,
            effectiveTo,
            verStatus,
            notes,
            actorUid,
            nowIso,
            nowIso
          ),
        ]);

        await appendAuditEventD1(ctx.env.DB, {
          businessId,
          branchId,
          eventType: 'isp.policy.upsert',
          entityType: 'isp_policy_rules',
          entityId: `${ruleKey}:${effectiveFrom}`,
          actorUid,
          actorRole: auth.role,
          payload: { value_int: valueInt, text_value: textVal, verification_status: verStatus },
        });

        const policies = await loadIspPolicyRules(ctx.env.DB, businessId, branchId);
        const resolved = resolveEffectiveIspPolicy(policies, businessId, branchId, todayIsoDate());
        const respBody = { ok: true, policies, resolved_policy: resolved };
        await runBatches(ctx.env.DB, [
          buildIdempotencyStatement(
            ctx.env.DB,
            businessId,
            scopedIdem,
            'isp_policy_rules',
            `${ruleKey}:${effectiveFrom}`,
            respBody,
            nowIso
          ),
        ]);
        return jsonResponse(respBody, 200);
      } catch (err) {
        return handleDomainError(err);
      }
    });
  },
};
