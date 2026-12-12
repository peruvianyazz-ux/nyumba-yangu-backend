import { v2Request } from './v2Fetch.ts';
import type {
  PartnerCatalogItemRecord,
  PartnerClickRecord,
  PartnerCommissionScheduleRecord,
  PartnerConversionRecord,
  PartnerFeedFormat,
  PartnerFeedRunRecord,
  PartnerListingType,
  PartnerPerformanceSummary,
  PartnerReconciliationLineRecord,
  PartnerReconciliationRecord,
  PartnerRecord,
  PartnerRuleKey,
  PartnerRuleRecord,
  PartnerSettlementChannel,
  PartnerStatus,
  ResolvedPartnerConfig,
} from '../shared/partnerAffiliate/types.ts';

export type PartnerWithFreshness = PartnerRecord & {
  feed_is_fresh?: boolean;
  feed_freshness_label?: string;
};

export async function fetchPartnerRules(params: {
  token?: string | null;
  businessId?: string;
  branchId?: string;
}): Promise<{ ok: true; config: ResolvedPartnerConfig; rules: PartnerRuleRecord[] }> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  if (params.branchId) qs.set('branch_id', params.branchId);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners/rules?${qs.toString()}`,
    token: params.token,
  });
}

export async function upsertPartnerRule(params: {
  token?: string | null;
  business_id?: string;
  branch_id?: string;
  rule_key: PartnerRuleKey;
  value_int: number;
  effective_from?: string;
  effective_to?: string | null;
  verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
  notes?: string;
}): Promise<{ ok: true; rule: PartnerRuleRecord }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/partners/rules',
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_rule',
  });
}

export async function listPartners(params: {
  token?: string | null;
  businessId?: string;
  status?: PartnerStatus | '';
}): Promise<{ ok: true; partners: PartnerWithFreshness[] }> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  if (params.status) qs.set('status', params.status);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners?${qs.toString()}`,
    token: params.token,
  });
}

export async function createPartner(params: {
  token?: string | null;
  business_id?: string;
  branch_id?: string;
  partner_code: string;
  name: string;
  listing_type: PartnerListingType;
  status?: PartnerStatus;
  feed_format: PartnerFeedFormat;
  feed_url?: string | null;
  feed_auth_header?: string | null;
  sync_interval_minutes?: number;
  freshness_ttl_minutes?: number;
  retention_window_days?: number;
  deep_link_base_url?: string | null;
  postback_secret?: string | null;
  settlement_channel?: PartnerSettlementChannel;
  notes?: string | null;
}): Promise<{ ok: true; partner: PartnerRecord }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/partners',
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_new',
  });
}

export async function updatePartner(
  partnerId: string,
  params: {
    token?: string | null;
    business_id?: string;
    name?: string;
    status?: PartnerStatus;
    feed_format?: PartnerFeedFormat;
    feed_url?: string | null;
    sync_interval_minutes?: number;
    freshness_ttl_minutes?: number;
    retention_window_days?: number;
    deep_link_base_url?: string | null;
    postback_secret?: string | null;
    notes?: string | null;
  }
): Promise<{ ok: true; partner: PartnerRecord }> {
  return v2Request({
    method: 'PATCH',
    path: `/api/v2/partners/${encodeURIComponent(partnerId)}`,
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_upd',
  });
}

export async function listCommissionSchedules(params: {
  token?: string | null;
  businessId?: string;
  partnerId?: string;
}): Promise<{ ok: true; schedules: PartnerCommissionScheduleRecord[] }> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  if (params.partnerId) qs.set('partner_id', params.partnerId);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners/schedules?${qs.toString()}`,
    token: params.token,
  });
}

export async function upsertCommissionSchedule(params: {
  token?: string | null;
  business_id?: string;
  branch_id?: string;
  partner_id: string;
  category: string;
  rate_bps: number;
  fixed_fee_minor?: number;
  effective_from?: string;
  effective_to?: string | null;
  priority?: number;
  verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
  notes?: string;
}): Promise<{ ok: true; schedule: PartnerCommissionScheduleRecord }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/partners/schedules',
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_sched',
  });
}

export async function importPartnerFeed(
  partnerId: string,
  params: {
    token?: string | null;
    business_id?: string;
    branch_id?: string;
    format: PartnerFeedFormat;
    payload?: string;
  }
): Promise<{
  ok: true;
  run: PartnerFeedRunRecord;
  imported_rows: number;
  matched_canonical: number;
  queued_moderation: number;
  images_queued: number;
  image_sync_job_ids: string[];
  errors: string[];
}> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/partners/${encodeURIComponent(partnerId)}/feeds/import`,
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_feed',
  });
}

export async function enqueuePartnerFeedSync(
  partnerId: string,
  params: { token?: string | null; business_id?: string; branch_id?: string }
): Promise<{ ok: true; job: { id: string; status: string }; deduplicated: boolean }> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/partners/${encodeURIComponent(partnerId)}/feeds/enqueue-sync`,
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_qsync',
  });
}

export async function syncPartnerImages(
  partnerId: string,
  params: { token?: string | null; business_id?: string; branch_id?: string; item_ids?: string[] }
): Promise<{ ok: true; processed: number; synced: number; failed: number }> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/partners/${encodeURIComponent(partnerId)}/images/sync`,
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_img',
  });
}

export async function listPartnerCatalog(params: {
  token?: string | null;
  businessId?: string;
  partnerId?: string;
}): Promise<{ ok: true; as_of_iso: string; items: PartnerCatalogItemRecord[] }> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  if (params.partnerId) qs.set('partner_id', params.partnerId);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners/catalog?${qs.toString()}`,
    token: params.token,
  });
}

export async function signPartnerClick(params: {
  token?: string | null;
  business_id?: string;
  branch_id?: string;
  partner_id: string;
  partner_item_id?: string;
  target_url?: string;
  referral_tag?: string;
  utm_campaign?: string;
}): Promise<{ ok: true; click: PartnerClickRecord; tracking_path: string }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/partners/clicks/sign',
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_clk',
  });
}

export async function listPartnerClicks(params: {
  token?: string | null;
  businessId?: string;
  partnerId?: string;
}): Promise<{ ok: true; clicks: PartnerClickRecord[] }> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  if (params.partnerId) qs.set('partner_id', params.partnerId);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners/clicks?${qs.toString()}`,
    token: params.token,
  });
}

export async function submitConversionPostback(params: {
  token?: string | null;
  business_id?: string;
  branch_id?: string;
  partner_id: string;
  external_order_id: string;
  order_total_minor: number;
  category?: string;
  click_token?: string;
  referral_tag?: string;
  converted_at?: string;
}): Promise<{ ok: true; conversion: PartnerConversionRecord; deduplicated: boolean }> {
  return v2Request({
    method: 'POST',
    path: '/api/v2/partners/postback',
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_pb',
  });
}

export async function importConversionReport(
  partnerId: string,
  params: {
    token?: string | null;
    business_id?: string;
    branch_id?: string;
    format: 'CSV' | 'JSON';
    payload: string;
  }
): Promise<{ ok: true; created_count: number; reversed_count: number; skipped_count: number; errors: string[] }> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/partners/${encodeURIComponent(partnerId)}/conversions/import`,
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_crept',
  });
}

export async function listPartnerConversions(params: {
  token?: string | null;
  businessId?: string;
  partnerId?: string;
}): Promise<{ ok: true; conversions: PartnerConversionRecord[] }> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  if (params.partnerId) qs.set('partner_id', params.partnerId);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners/conversions?${qs.toString()}`,
    token: params.token,
  });
}

export async function reversePartnerConversion(
  conversionId: string,
  params: {
    token?: string | null;
    business_id?: string;
    branch_id?: string;
    reverse_commission_minor?: number | null;
    reason: string;
  }
): Promise<{ ok: true; conversion: PartnerConversionRecord; reversal_journal_id: string | null }> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/partners/conversions/${encodeURIComponent(conversionId)}/reverse`,
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_rev',
  });
}

export async function listPartnerReconciliations(params: {
  token?: string | null;
  businessId?: string;
  partnerId?: string;
}): Promise<{ ok: true; reconciliations: PartnerReconciliationRecord[] }> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  if (params.partnerId) qs.set('partner_id', params.partnerId);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners/reconciliations?${qs.toString()}`,
    token: params.token,
  });
}

export async function getPartnerReconciliationDetail(
  reconId: string,
  params: { token?: string | null; businessId?: string }
): Promise<{
  ok: true;
  reconciliation: PartnerReconciliationRecord;
  lines: PartnerReconciliationLineRecord[];
}> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners/reconciliations/${encodeURIComponent(reconId)}?${qs.toString()}`,
    token: params.token,
  });
}

export async function importMonthlyReconciliation(
  partnerId: string,
  params: {
    token?: string | null;
    business_id?: string;
    branch_id?: string;
    period_ym: string;
    statement_ref: string;
    format: 'CSV' | 'JSON';
    payload: string;
  }
): Promise<{
  ok: true;
  reconciliation: PartnerReconciliationRecord;
  lines: PartnerReconciliationLineRecord[];
}> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/partners/${encodeURIComponent(partnerId)}/reconciliations/import`,
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_rec',
  });
}

export async function settlePartnerReconciliation(
  reconId: string,
  params: {
    token?: string | null;
    business_id?: string;
    branch_id?: string;
    amount_minor?: number;
    settlement_channel: PartnerSettlementChannel;
    settlement_reference: string;
  }
): Promise<{ ok: true; reconciliation: PartnerReconciliationRecord; receipt_journal_id: string | null }> {
  return v2Request({
    method: 'POST',
    path: `/api/v2/partners/reconciliations/${encodeURIComponent(reconId)}/settle`,
    token: params.token,
    body: params,
    idempotencyPrefix: 'prt_settle',
  });
}

export async function fetchPartnerPerformanceReport(params: {
  token?: string | null;
  businessId?: string;
  partnerId?: string;
}): Promise<{ ok: true; as_of_iso: string; report: PartnerPerformanceSummary }> {
  const qs = new URLSearchParams();
  if (params.businessId) qs.set('business_id', params.businessId);
  if (params.partnerId) qs.set('partner_id', params.partnerId);
  return v2Request({
    method: 'GET',
    path: `/api/v2/partners/reports/performance?${qs.toString()}`,
    token: params.token,
  });
}
