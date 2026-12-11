import type { PostingJournalInput } from '../accounting/posting.ts';
import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import type { ErpJournalSourceType, JournalEntryRecord } from '../types.ts';
import type {
  IspCpeMovementRecord,
  IspCpeRecord,
  IspDeferredScheduleLineRecord,
  IspDeferredScheduleRecord,
  IspHotspotVoucherRecord,
  IspHotspotWebhookEnvelope,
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
  IspPopUtilisationRow,
  IspReportsSummary,
  IspServiceTicketRecord,
  IspSubscriberRecord,
  IspWebhookEventType,
  IspWebhookProtocol,
  ResolvedIspPolicy,
} from './types.ts';

export class IspDomainError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function kesToMinorInt(kes: number): number {
  const n = Number(kes || 0);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function minorToKesDisplay(minor: number): number {
  return Math.round(Number(minor || 0)) / 100;
}

function roundPct2(num: number): number {
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function toPostingJournalInput(
  entry: JournalEntryRecord,
  sourceType: ErpJournalSourceType
): PostingJournalInput {
  return {
    id: entry.id,
    business_id: entry.business_id,
    legal_entity_id: entry.legal_entity_id,
    branch_id: entry.branch_id,
    entry_date: entry.entry_date,
    source_type: sourceType,
    source_id: entry.source_id || '',
    memo: entry.memo,
    currency: entry.currency,
    created_by: entry.created_by,
    lines: (entry.lines || []).map((l) => ({
      account_code: l.account_code,
      debit_minor: Math.round(Number(l.debit_kes || 0) * 100),
      credit_minor: Math.round(Number(l.credit_kes || 0) * 100),
      line_memo: l.line_memo,
      dimension_tag: l.dimension_tag,
    })),
  };
}

export function ispPaymentAccountCode(method: IspPaymentMethod): string {
  if (method === 'cash') return '1010';
  if (method === 'mpesa') return '1020';
  return '1030';
}

const DEFAULT_POLICY_STATUSES: Record<IspPolicyRuleKey, IspPolicyVerificationStatus> = {
  ISP_VAT_RATE_BPS: 'NEEDS_VERIFICATION',
  ISP_VAT_TAX_TY_CD: 'NEEDS_VERIFICATION',
  ISP_EXCISE_DUTY_BPS: 'NEEDS_VERIFICATION',
  OUTAGE_CREDIT_THRESHOLD_MINS: 'NEEDS_VERIFICATION',
  OUTAGE_CREDIT_MULTIPLIER_BPS: 'NEEDS_VERIFICATION',
  DEFAULT_SLA_RESPONSE_MINS: 'NEEDS_VERIFICATION',
  DEFAULT_SLA_RESOLUTION_HOURS: 'NEEDS_VERIFICATION',
  DEFAULT_DEFERRED_REVENUE_DAYS: 'NEEDS_VERIFICATION',
  DEFERRED_REVENUE_ACCOUNT_CODE: 'NEEDS_VERIFICATION',
  HOTSPOT_VOUCHER_DEFAULT_EXPIRY_HOURS: 'NEEDS_VERIFICATION',
};

/**
 * Resolves effective-dated ISP tax & operational policy rules from DB rows.
 */
export function resolveEffectiveIspPolicy(
  rules: readonly IspPolicyRuleRecord[],
  businessId: string,
  branchId = 'main',
  asOfDate = new Date().toISOString().slice(0, 10)
): ResolvedIspPolicy {
  const cleanDate = asOfDate.slice(0, 10);
  const statuses: Record<IspPolicyRuleKey, IspPolicyVerificationStatus> = {
    ...DEFAULT_POLICY_STATUSES,
  };

  const pick = (key: IspPolicyRuleKey): IspPolicyRuleRecord | null => {
    const candidates = rules
      .filter((r) => {
        if (!r || Number(r.active ?? 1) === 0) return false;
        if (r.rule_key !== key) return false;
        if (r.business_id !== businessId && r.business_id !== '*') return false;
        if (r.branch_id !== branchId && r.branch_id !== 'main' && r.branch_id !== '*') return false;
        if (r.effective_from > cleanDate) return false;
        if (r.effective_to && r.effective_to < cleanDate) return false;
        return true;
      })
      .sort((a, b) => {
        const branchScoreA = a.branch_id === branchId ? 2 : a.branch_id === 'main' ? 1 : 0;
        const branchScoreB = b.branch_id === branchId ? 2 : b.branch_id === 'main' ? 1 : 0;
        if (branchScoreB !== branchScoreA) return branchScoreB - branchScoreA;
        if (b.effective_from !== a.effective_from) {
          return b.effective_from.localeCompare(a.effective_from);
        }
        return (b.updated_at || '').localeCompare(a.updated_at || '');
      });
    const best = candidates[0] || null;
    if (best) {
      statuses[key] = best.verification_status;
    }
    return best;
  };

  const vatRate = pick('ISP_VAT_RATE_BPS');
  const vatCd = pick('ISP_VAT_TAX_TY_CD');
  const excise = pick('ISP_EXCISE_DUTY_BPS');
  const outThresh = pick('OUTAGE_CREDIT_THRESHOLD_MINS');
  const outMult = pick('OUTAGE_CREDIT_MULTIPLIER_BPS');
  const slaResp = pick('DEFAULT_SLA_RESPONSE_MINS');
  const slaRes = pick('DEFAULT_SLA_RESOLUTION_HOURS');
  const defDays = pick('DEFAULT_DEFERRED_REVENUE_DAYS');
  const defAcct = pick('DEFERRED_REVENUE_ACCOUNT_CODE');
  const hsExp = pick('HOTSPOT_VOUCHER_DEFAULT_EXPIRY_HOURS');

  const hasUnverifiedRules = Object.values(statuses).some((s) => s === 'NEEDS_VERIFICATION');
  const hasUnverifiedTaxRules =
    statuses.ISP_VAT_RATE_BPS === 'NEEDS_VERIFICATION' ||
    statuses.ISP_VAT_TAX_TY_CD === 'NEEDS_VERIFICATION' ||
    statuses.ISP_EXCISE_DUTY_BPS === 'NEEDS_VERIFICATION';

  return {
    isp_vat_rate_bps: Math.max(0, Math.min(10000, Math.trunc(vatRate?.value_int ?? 0))),
    isp_vat_tax_ty_cd: (vatCd?.text_value || 'B').trim().toUpperCase(),
    isp_excise_duty_bps: Math.max(0, Math.min(10000, Math.trunc(excise?.value_int ?? 0))),
    outage_credit_threshold_mins: Math.max(0, Math.trunc(outThresh?.value_int ?? 60)),
    outage_credit_multiplier_bps: Math.max(0, Math.trunc(outMult?.value_int ?? 10000)),
    default_sla_response_mins: Math.max(1, Math.trunc(slaResp?.value_int ?? 60)),
    default_sla_resolution_hours: Math.max(1, Math.trunc(slaRes?.value_int ?? 24)),
    default_deferred_revenue_days: Math.max(1, Math.trunc(defDays?.value_int ?? 30)),
    deferred_revenue_account_code: (
      defAcct?.text_value ||
      (defAcct?.value_int ? String(defAcct.value_int) : '2300')
    ).trim(),
    hotspot_voucher_default_expiry_hours: Math.max(1, Math.trunc(hsExp?.value_int ?? 24)),
    has_unverified_rules: hasUnverifiedRules,
    has_unverified_tax_rules: hasUnverifiedTaxRules,
    rule_statuses: statuses,
  };
}

function addDaysIso(isoDate: string, days: number): string {
  const base = new Date(`${isoDate.slice(0, 10)}T00:00:00.000Z`);
  if (Number.isNaN(base.getTime())) return isoDate.slice(0, 10);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export interface DeferredScheduleLineDraft {
  line_seq: number;
  release_date: string;
  period_ym: string;
  amount_minor: number;
}

/**
 * Splits a deferred revenue amount into balanced integer-minor-unit schedule lines.
 * Sum of generated lines is guaranteed to equal totalDeferredMinor exactly.
 */
export function splitDeferredRevenueScheduleMinor(opts: {
  total_deferred_minor: number;
  start_date: string;
  cycle_days: number;
  period_count: number;
}): {
  lines: DeferredScheduleLineDraft[];
  end_date: string;
} {
  const totalMinor = Math.max(0, Math.round(Number(opts.total_deferred_minor || 0)));
  const count = Math.max(1, Math.min(36, Math.trunc(Number(opts.period_count || 1))));
  const cycleDays = Math.max(1, Math.trunc(Number(opts.cycle_days || 30)));
  const startDate = opts.start_date.slice(0, 10);

  const stepDays = Math.max(1, Math.round(cycleDays / count));
  const baseAmount = Math.floor(totalMinor / count);
  const remainder = totalMinor - baseAmount * count;

  const lines: DeferredScheduleLineDraft[] = [];
  for (let i = 0; i < count; i += 1) {
    const releaseDate = i === 0 ? startDate : addDaysIso(startDate, stepDays * i);
    const extra = i < remainder ? 1 : 0;
    lines.push({
      line_seq: i + 1,
      release_date: releaseDate,
      period_ym: releaseDate.slice(0, 7),
      amount_minor: baseAmount + extra,
    });
  }

  const endDate = addDaysIso(startDate, cycleDays);
  return { lines, end_date: endDate };
}

export interface ComputedOutageCreditItem {
  subscriber_id: string;
  invoice_id: string | null;
  plan_recurring_minor: number;
  outage_minutes: number;
  credit_minor: number;
  status: 'APPLIED_INVOICE' | 'ISSUED_CREDIT';
}

/**
 * Computes automatic prorated customer credits for an outage based on effective policy threshold & multiplier.
 */
export function computeOutageCustomerCredits(opts: {
  outage_minutes: number;
  threshold_mins: number;
  multiplier_bps: number;
  node_zone?: string | null;
  plan_id?: string | null;
  subscribers: readonly IspSubscriberRecord[];
  plansById: Map<string, IspPlanRecord>;
  openInvoicesBySubscriberId: Map<string, IspInvoiceRecord[]>;
}): {
  eligible_count: number;
  total_credits_minor: number;
  credits: ComputedOutageCreditItem[];
} {
  const outageMins = Math.max(0, Math.round(Number(opts.outage_minutes || 0)));
  const thresholdMins = Math.max(0, Math.round(Number(opts.threshold_mins || 0)));
  const multiplierBps = Math.max(0, Math.round(Number(opts.multiplier_bps || 0)));
  const zoneFilter = (opts.node_zone || '').trim().toLowerCase();
  const planFilter = (opts.plan_id || '').trim();

  const matchingSubs = opts.subscribers.filter((sub) => {
    if (sub.status !== 'ACTIVE') return false;
    if (planFilter && sub.plan_id !== planFilter) return false;
    if (zoneFilter && zoneFilter !== 'all') {
      const subZone = (sub.estate_zone || '').trim().toLowerCase();
      if (subZone !== zoneFilter) return false;
    }
    return true;
  });

  if (outageMins < thresholdMins || outageMins <= 0 || multiplierBps <= 0) {
    return {
      eligible_count: matchingSubs.length,
      total_credits_minor: 0,
      credits: [],
    };
  }

  const credits: ComputedOutageCreditItem[] = [];
  let totalCreditsMinor = 0;

  for (const sub of matchingSubs) {
    const plan = opts.plansById.get(sub.plan_id);
    if (!plan || plan.recurring_fee_minor <= 0) continue;
    const cycleMinutes = Math.max(1, (plan.billing_cycle_days || 30) * 1440);
    const rawCredit = Math.round(
      (plan.recurring_fee_minor * outageMins * multiplierBps) / (cycleMinutes * 10000)
    );
    const creditMinor = Math.min(plan.recurring_fee_minor, Math.max(0, rawCredit));
    if (creditMinor <= 0) continue;

    const openInv = (opts.openInvoicesBySubscriberId.get(sub.id) || []).find(
      (inv) => (inv.status === 'OPEN' || inv.status === 'PARTIAL') && inv.balance_minor > 0
    );

    credits.push({
      subscriber_id: sub.id,
      invoice_id: openInv ? openInv.id : null,
      plan_recurring_minor: plan.recurring_fee_minor,
      outage_minutes: outageMins,
      credit_minor: creditMinor,
      status: openInv ? 'APPLIED_INVOICE' : 'ISSUED_CREDIT',
    });
    totalCreditsMinor += creditMinor;
  }

  return {
    eligible_count: matchingSubs.length,
    total_credits_minor: totalCreditsMinor,
    credits,
  };
}

export function evaluateTicketSla(
  ticket: {
    opened_at: string;
    first_response_at?: string | null;
    resolved_at?: string | null;
    sla_response_mins: number;
    sla_resolution_hours: number;
    status: string;
  },
  nowIso = new Date().toISOString()
): {
  response_breached: boolean;
  resolution_breached: boolean;
  response_elapsed_mins: number;
  resolution_elapsed_hours: number;
} {
  const openedMs = Date.parse(ticket.opened_at);
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(openedMs) || Number.isNaN(nowMs)) {
    return {
      response_breached: false,
      resolution_breached: false,
      response_elapsed_mins: 0,
      resolution_elapsed_hours: 0,
    };
  }
  const respCompareMs = ticket.first_response_at ? Date.parse(ticket.first_response_at) : nowMs;
  const resCompareMs = ticket.resolved_at
    ? Date.parse(ticket.resolved_at)
    : ticket.status === 'RESOLVED' || ticket.status === 'CLOSED'
      ? nowMs
      : nowMs;

  const responseElapsedMins = Math.max(0, Math.round((respCompareMs - openedMs) / 60000));
  const resolutionElapsedHours = roundPct2(Math.max(0, (resCompareMs - openedMs) / 3600000));

  return {
    response_breached: responseElapsedMins > Math.max(1, ticket.sla_response_mins),
    resolution_breached: resolutionElapsedHours > Math.max(1, ticket.sla_resolution_hours),
    response_elapsed_mins: responseElapsedMins,
    resolution_elapsed_hours: resolutionElapsedHours,
  };
}

export function buildHotspotWebhookEnvelope(opts: {
  event_type: IspWebhookEventType;
  delivery_id: string;
  timestamp_iso: string;
  business_id: string;
  branch_id: string;
  target_protocol: IspWebhookProtocol;
  data: Record<string, unknown>;
}): {
  envelope: IspHotspotWebhookEnvelope;
  raw_json: string;
} {
  const envelope: IspHotspotWebhookEnvelope = {
    schema_version: 'maze.isp.webhook.v1',
    delivery_id: opts.delivery_id,
    event: opts.event_type,
    timestamp: opts.timestamp_iso,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    target_protocol: opts.target_protocol,
    data: opts.data,
  };
  return {
    envelope,
    raw_json: JSON.stringify(envelope),
  };
}

/**
 * Computes vendor-neutral HMAC-SHA256 webhook signature header (`sha256=<hex>`) over `timestamp.body`.
 */
export async function signHotspotWebhookPayload(
  secret: string,
  timestampIso: string,
  rawJsonBody: string
): Promise<string> {
  const encoder = new TextEncoder();
  const keyData = encoder.encode(secret);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signingInput = encoder.encode(`${timestampIso}.${rawJsonBody}`);
  const sigBuf = await crypto.subtle.sign('HMAC', cryptoKey, signingInput);
  const bytes = new Uint8Array(sigBuf);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return `sha256=${hex}`;
}

export function computeIspReports(opts: {
  subscribers: readonly IspSubscriberRecord[];
  invoices: readonly IspInvoiceRecord[];
  payments: readonly IspPaymentRecord[];
  deferred_schedules: readonly IspDeferredScheduleRecord[];
  cpe_inventory: readonly IspCpeRecord[];
  cpe_movements: readonly IspCpeMovementRecord[];
  vouchers: readonly IspHotspotVoucherRecord[];
  tickets: readonly IspServiceTicketRecord[];
  outages: readonly IspOutageRecord[];
  outage_credits: readonly IspOutageCreditRecord[];
  utilisation_logs: readonly IspNetworkUtilisationRecord[];
  nowIso?: string;
}): IspReportsSummary {
  const nowIso = opts.nowIso || new Date().toISOString();
  let activeCount = 0;
  let pendingCount = 0;
  let suspendedCount = 0;
  let churnedCount = 0;
  for (const s of opts.subscribers) {
    if (s.status === 'ACTIVE') activeCount += 1;
    else if (s.status === 'PENDING_INSTALL') pendingCount += 1;
    else if (s.status === 'SUSPENDED') suspendedCount += 1;
    else if (s.status === 'CHURNED') churnedCount += 1;
  }
  const totalSubs = opts.subscribers.length;
  const churnRatePct = totalSubs > 0 ? roundPct2((churnedCount / totalSubs) * 100) : 0;

  let totalBilledMinor = 0;
  let openArMinor = 0;
  for (const inv of opts.invoices) {
    if (inv.status === 'VOID') continue;
    totalBilledMinor += Number(inv.total_minor || 0);
    openArMinor += Number(inv.balance_minor || 0);
  }

  let totalCollectedMinor = 0;
  for (const pay of opts.payments) {
    totalCollectedMinor += Number(pay.amount_minor || 0);
  }

  let totalDeferredLiabilityMinor = 0;
  let totalRecognizedRevenueMinor = 0;
  for (const sched of opts.deferred_schedules) {
    if (sched.status === 'CANCELLED') continue;
    totalDeferredLiabilityMinor += Number(sched.remaining_minor || 0);
    totalRecognizedRevenueMinor += Number(sched.recognized_minor || 0);
  }

  let totalOutageCreditsMinor = 0;
  for (const c of opts.outage_credits) {
    totalOutageCreditsMinor += Number(c.credit_minor || 0);
  }

  let hotspotRevenueMinor = 0;
  for (const v of opts.vouchers) {
    if (v.status !== 'REVOKED') {
      hotspotRevenueMinor += Number(v.total_minor || 0);
    }
  }

  let cpeInStock = 0;
  let cpeAssigned = 0;
  let cpeFaultyRma = 0;
  for (const cpe of opts.cpe_inventory) {
    if (cpe.status === 'IN_STOCK') cpeInStock += 1;
    else if (cpe.status === 'ASSIGNED') cpeAssigned += 1;
    else if (cpe.status === 'FAULTY' || cpe.status === 'RMA') cpeFaultyRma += 1;
  }

  let assignedCpeCostMinor = 0;
  for (const mv of opts.cpe_movements) {
    if (mv.movement_type === 'ASSIGN') {
      assignedCpeCostMinor += Number(mv.unit_cost_minor || 0);
    } else if (mv.movement_type === 'RETURN') {
      assignedCpeCostMinor = Math.max(0, assignedCpeCostMinor - Number(mv.unit_cost_minor || 0));
    }
  }

  let openTicketsCount = 0;
  let breachedTicketsCount = 0;
  for (const t of opts.tickets) {
    if (t.status === 'OPEN' || t.status === 'IN_PROGRESS') openTicketsCount += 1;
    const sla = evaluateTicketSla(t, nowIso);
    if (t.response_breached || t.resolution_breached || sla.response_breached || sla.resolution_breached) {
      breachedTicketsCount += 1;
    }
  }
  const slaCompliancePct =
    opts.tickets.length > 0
      ? roundPct2(((opts.tickets.length - breachedTicketsCount) / opts.tickets.length) * 100)
      : 100;

  // Latest log per POP node for capacity & peak utilisation, plus cumulative bandwidth/tower opex
  const latestPopMap = new Map<string, IspNetworkUtilisationRecord>();
  let totalBandwidthTowerCostMinor = 0;
  for (const log of opts.utilisation_logs) {
    totalBandwidthTowerCostMinor +=
      Number(log.upstream_bandwidth_cost_minor || 0) + Number(log.tower_opex_minor || 0);
    const prev = latestPopMap.get(log.pop_node);
    if (
      !prev ||
      log.recorded_date > prev.recorded_date ||
      (log.recorded_date === prev.recorded_date && log.created_at > prev.created_at)
    ) {
      latestPopMap.set(log.pop_node, log);
    }
  }

  const popUtilisation: IspPopUtilisationRow[] = [];
  let totalCapMbps = 0;
  let totalPeakMbps = 0;
  for (const log of latestPopMap.values()) {
    const cap = Math.max(1, Number(log.capacity_mbps || 1));
    const peak = Math.max(0, Number(log.peak_throughput_mbps || 0));
    const avg = Math.max(0, Number(log.avg_throughput_mbps || 0));
    totalCapMbps += cap;
    totalPeakMbps += peak;
    popUtilisation.push({
      pop_node: log.pop_node,
      capacity_mbps: cap,
      peak_throughput_mbps: peak,
      avg_throughput_mbps: avg,
      peak_utilisation_pct: roundPct2((peak / cap) * 100),
      avg_utilisation_pct: roundPct2((avg / cap) * 100),
      active_sessions: Number(log.active_sessions || 0),
      upstream_bandwidth_cost_minor: Number(log.upstream_bandwidth_cost_minor || 0),
      tower_opex_minor: Number(log.tower_opex_minor || 0),
    });
  }
  popUtilisation.sort((a, b) => b.peak_utilisation_pct - a.peak_utilisation_pct);

  const overallPeakUtilPct = totalCapMbps > 0 ? roundPct2((totalPeakMbps / totalCapMbps) * 100) : 0;

  // Revenue per user (ARPU): recognized recurring + installation + hotspot - outage credits (or billed fallback if no deferral recognized yet)
  const netRevenueBaseMinor = Math.max(
    0,
    totalBilledMinor + hotspotRevenueMinor - totalOutageCreditsMinor
  );
  const arpuMinor = activeCount > 0 ? Math.round(netRevenueBaseMinor / activeCount) : 0;
  const totalNetworkCostMinor = totalBandwidthTowerCostMinor + assignedCpeCostMinor;
  const costPerSubMinor = activeCount > 0 ? Math.round(totalNetworkCostMinor / activeCount) : 0;

  return {
    total_subscribers: totalSubs,
    active_subscribers: activeCount,
    pending_install_subscribers: pendingCount,
    suspended_subscribers: suspendedCount,
    churned_subscribers: churnedCount,
    churn_rate_pct: churnRatePct,
    arpu_minor: arpuMinor,
    cost_per_subscriber_minor: costPerSubMinor,
    total_billed_minor: totalBilledMinor,
    total_collected_minor: totalCollectedMinor,
    open_ar_minor: openArMinor,
    total_outage_credits_minor: totalOutageCreditsMinor,
    total_deferred_liability_minor: totalDeferredLiabilityMinor,
    total_recognized_revenue_minor: totalRecognizedRevenueMinor,
    hotspot_revenue_minor: hotspotRevenueMinor,
    hotspot_vouchers_count: opts.vouchers.length,
    total_network_cost_minor: totalNetworkCostMinor,
    cpe_in_stock_count: cpeInStock,
    cpe_assigned_count: cpeAssigned,
    cpe_faulty_rma_count: cpeFaultyRma,
    open_tickets_count: openTicketsCount,
    breached_tickets_count: breachedTicketsCount,
    sla_compliance_pct: slaCompliancePct,
    total_capacity_mbps: totalCapMbps,
    total_peak_throughput_mbps: totalPeakMbps,
    overall_peak_utilisation_pct: overallPeakUtilPct,
    pop_utilisation: popUtilisation,
  };
}

export function buildIspInvoiceJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  invoice_id: string;
  invoice_no: string;
  subscriber_id: string;
  installation_minor: number;
  recurring_minor: number;
  tax_minor: number;
  excise_minor: number;
  defer_recurring: boolean;
  deferred_account_code: string;
  created_by: string;
}): PostingJournalInput | null {
  const installMinor = Math.max(0, Math.round(opts.installation_minor));
  const recurringMinor = Math.max(0, Math.round(opts.recurring_minor));
  const vatTaxMinor = Math.max(0, Math.round(opts.tax_minor)) + Math.max(0, Math.round(opts.excise_minor));
  const totalMinor = installMinor + recurringMinor + vatTaxMinor;
  if (totalMinor <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: '1100',
      debit_kes: minorToKesDisplay(totalMinor),
      credit_kes: 0,
      line_memo: `Subscriber invoice ${opts.invoice_no}`,
      dimension_tag: `sub:${opts.subscriber_id}`,
    },
  ];

  if (installMinor > 0) {
    lines.push({
      account_code: '4036',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(installMinor),
      line_memo: `Installation & activation fee ${opts.invoice_no}`,
      dimension_tag: `sub:${opts.subscriber_id}`,
    });
  }
  if (recurringMinor > 0) {
    lines.push({
      account_code: opts.defer_recurring ? opts.deferred_account_code || '2300' : '4035',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(recurringMinor),
      line_memo: opts.defer_recurring
        ? `Deferred broadband cycle ${opts.invoice_no}`
        : `Broadband recurring revenue ${opts.invoice_no}`,
      dimension_tag: `sub:${opts.subscriber_id}`,
    });
  }
  if (vatTaxMinor > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(vatTaxMinor),
      line_memo: `VAT & telecom tax on ${opts.invoice_no}`,
      dimension_tag: `sub:${opts.subscriber_id}`,
    });
  }

  const sourceType: ErpJournalSourceType = opts.defer_recurring
    ? 'ISP_RECURRING_DEFER'
    : 'ISP_INSTALL_INVOICE';

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: sourceType,
    source_id: opts.invoice_id,
    memo: `ISP Invoice ${opts.invoice_no}`,
    created_by: opts.created_by,
    lines,
  });

  return toPostingJournalInput(entry, sourceType);
}

export function buildIspDeferredReleaseJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  schedule_id: string;
  line_id: string;
  subscriber_id: string;
  amount_minor: number;
  deferred_account_code: string;
  revenue_account_code: string;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.round(opts.amount_minor));
  if (amt <= 0) return null;
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ISP_DEFERRED_RELEASE',
    source_id: opts.line_id,
    memo: `Deferred ISP revenue release (${opts.schedule_id})`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: opts.deferred_account_code || '2300',
        debit_kes: minorToKesDisplay(amt),
        credit_kes: 0,
        line_memo: `Amortize deferred broadband revenue`,
        dimension_tag: `sub:${opts.subscriber_id}`,
      },
      {
        account_code: opts.revenue_account_code || '4035',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(amt),
        line_memo: `Earned broadband subscription revenue`,
        dimension_tag: `sub:${opts.subscriber_id}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'ISP_DEFERRED_RELEASE');
}

export function buildIspPaymentJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  payment_id: string;
  receipt_no: string;
  subscriber_id: string;
  amount_minor: number;
  payment_method: IspPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.round(opts.amount_minor));
  if (amt <= 0) return null;
  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ISP_PAYMENT',
    source_id: opts.payment_id,
    memo: `ISP subscriber receipt ${opts.receipt_no}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: ispPaymentAccountCode(opts.payment_method),
        debit_kes: minorToKesDisplay(amt),
        credit_kes: 0,
        line_memo: `Receipt ${opts.receipt_no} via ${opts.payment_method}`,
        dimension_tag: `sub:${opts.subscriber_id}`,
      },
      {
        account_code: '1100',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(amt),
        line_memo: `Settle subscriber AR ${opts.receipt_no}`,
        dimension_tag: `sub:${opts.subscriber_id}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'ISP_PAYMENT');
}

export function buildIspCpeIssueJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  movement_id: string;
  cpe_id: string;
  serial_no: string;
  subscriber_id?: string | null;
  direction: 'STOCK_IN' | 'ASSIGN' | 'RETURN';
  unit_cost_minor: number;
  funding_account_code?: string;
  created_by: string;
}): PostingJournalInput | null {
  const cost = Math.max(0, Math.round(opts.unit_cost_minor));
  if (cost <= 0) return null;

  let sourceType: ErpJournalSourceType = 'ISP_CPE_ISSUE';
  let drAccount = '5025';
  let crAccount = '1215';
  let memo = `CPE ${opts.serial_no} assigned`;

  if (opts.direction === 'STOCK_IN') {
    sourceType = 'ISP_CPE_STOCK_IN';
    drAccount = '1215';
    crAccount = opts.funding_account_code || '2010';
    memo = `CPE ${opts.serial_no} received into stock`;
  } else if (opts.direction === 'RETURN') {
    sourceType = 'ISP_CPE_RETURN';
    drAccount = '1215';
    crAccount = '5025';
    memo = `CPE ${opts.serial_no} returned to stock`;
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: sourceType,
    source_id: opts.movement_id,
    memo,
    created_by: opts.created_by,
    lines: [
      {
        account_code: drAccount,
        debit_kes: minorToKesDisplay(cost),
        credit_kes: 0,
        line_memo: memo,
        dimension_tag: opts.subscriber_id ? `sub:${opts.subscriber_id}` : `cpe:${opts.cpe_id}`,
      },
      {
        account_code: crAccount,
        debit_kes: 0,
        credit_kes: minorToKesDisplay(cost),
        line_memo: memo,
        dimension_tag: opts.subscriber_id ? `sub:${opts.subscriber_id}` : `cpe:${opts.cpe_id}`,
      },
    ],
  });
  return toPostingJournalInput(entry, sourceType);
}

export function buildIspHotspotSaleJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  batch_code: string;
  subtotal_minor: number;
  tax_minor: number;
  payment_method: IspPaymentMethod;
  created_by: string;
}): PostingJournalInput | null {
  const sub = Math.max(0, Math.round(opts.subtotal_minor));
  const tax = Math.max(0, Math.round(opts.tax_minor));
  const total = sub + tax;
  if (total <= 0) return null;

  const lines: Array<{
    account_code: string;
    debit_kes: number;
    credit_kes: number;
    line_memo: string;
    dimension_tag?: string;
  }> = [
    {
      account_code: ispPaymentAccountCode(opts.payment_method),
      debit_kes: minorToKesDisplay(total),
      credit_kes: 0,
      line_memo: `Hotspot voucher batch ${opts.batch_code}`,
    },
    {
      account_code: '4037',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(sub),
      line_memo: `Hotspot voucher revenue ${opts.batch_code}`,
    },
  ];
  if (tax > 0) {
    lines.push({
      account_code: '2100',
      debit_kes: 0,
      credit_kes: minorToKesDisplay(tax),
      line_memo: `VAT on hotspot batch ${opts.batch_code}`,
    });
  }

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ISP_HOTSPOT_SALE',
    source_id: opts.batch_code,
    memo: `Hotspot voucher batch ${opts.batch_code}`,
    created_by: opts.created_by,
    lines,
  });
  return toPostingJournalInput(entry, 'ISP_HOTSPOT_SALE');
}

export function buildIspOutageCreditJournal(opts: {
  journal_id: string;
  business_id: string;
  branch_id: string;
  entry_date: string;
  outage_id: string;
  outage_no: string;
  total_credit_minor: number;
  created_by: string;
}): PostingJournalInput | null {
  const amt = Math.max(0, Math.round(opts.total_credit_minor));
  if (amt <= 0) return null;

  const entry = buildBalancedJournalEntry({
    id: opts.journal_id,
    business_id: opts.business_id,
    branch_id: opts.branch_id,
    entry_date: opts.entry_date,
    source_type: 'ISP_OUTAGE_CREDIT',
    source_id: opts.outage_id,
    memo: `Automatic SLA outage credits for ${opts.outage_no}`,
    created_by: opts.created_by,
    lines: [
      {
        account_code: '4038',
        debit_kes: minorToKesDisplay(amt),
        credit_kes: 0,
        line_memo: `Outage SLA customer credits ${opts.outage_no}`,
      },
      {
        account_code: '1100',
        debit_kes: 0,
        credit_kes: minorToKesDisplay(amt),
        line_memo: `Subscriber credit memo ${opts.outage_no}`,
      },
    ],
  });
  return toPostingJournalInput(entry, 'ISP_OUTAGE_CREDIT');
}
