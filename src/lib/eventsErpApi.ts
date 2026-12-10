import { getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ErpEventRecord,
  ErpEventStatus,
  EventBudgetLineRecord,
  EventDeferredScheduleSummary,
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
  OfflineCheckInResult,
  OfflineCheckInScanItem,
} from '../shared/eventsErp/types.ts';
import type { TaxRateRuleRow } from '../shared/migration/normalizeVendorState.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function eventsRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'evterp'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix);
  }

  const res = await fetch(resolveApiUrl(path), {
    method,
    headers,
    credentials: 'include',
    body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    parsed = {};
  }

  if (!res.ok) {
    const errObj =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { message?: string })
        : null;
    const message =
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Request failed (${res.status})`;
    throw new Error(message);
  }
  return parsed as T;
}

export interface ConsumerEventSummary {
  id: string;
  title: string;
  county: string;
  venue: string;
  event_date: string;
  is_featured: number;
  mpesa_receipt: string | null;
  total_seats: number;
  tickets_sold: number;
}

export interface EventsErpBootstrapResponse {
  ok: boolean;
  business_id: string;
  policies: EventPolicyRuleRecord[];
  tax_rules: TaxRateRuleRow[];
  events: ErpEventRecord[];
  categories: EventTicketCategoryRecord[];
  orders: EventTicketOrderRecord[];
  tickets: EventQrTicketRecord[];
  guests: EventGuestRecord[];
  sponsors: EventSponsorRecord[];
  vendors: EventVendorRecord[];
  budget_lines: EventBudgetLineRecord[];
  expenses: EventExpenseRecord[];
  refunds: EventRefundRecord[];
  campaigns: EventPromoCampaignRecord[];
  deferred_schedules: EventDeferredScheduleSummary[];
  consumer_events: ConsumerEventSummary[];
  branches: Array<{ id: string; name: string; branch_code?: string }>;
}

export interface CheckInManifestResponse {
  ok: boolean;
  business_id: string;
  downloaded_at: string;
  event: ErpEventRecord;
  categories: EventTicketCategoryRecord[];
  tickets: EventQrTicketRecord[];
  guests: EventGuestRecord[];
}

export const eventsErpApi = {
  bootstrap(token?: string | null) {
    return eventsRequest<EventsErpBootstrapResponse>(
      'GET',
      '/api/v2/events-erp/bootstrap',
      token
    );
  },

  savePolicy(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      rule_key: EventPolicyRuleKey;
      value_int: number;
      text_value?: string | null;
      unit?: string;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      notes?: string;
    }
  ) {
    return eventsRequest<{ ok: boolean; policy: EventPolicyRuleRecord }>(
      'POST',
      '/api/v2/events-erp/policies',
      token,
      payload,
      'evtpol'
    );
  },

  saveEvent(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      event_code?: string;
      title: string;
      event_type?: string;
      category?: string;
      venue: string;
      county?: string;
      event_date: string;
      end_date?: string;
      start_time?: string;
      end_time?: string;
      capacity: number;
      budget_minor: number;
      organizer_name?: string;
      dress_code?: string;
      age_requirement?: string;
      description?: string;
      status?: ErpEventStatus;
      publish_to_consumer?: boolean;
      consumer_event_id?: string;
      consumer_entry_fee_kes?: number;
      default_ticket_price_minor?: number;
      default_ticket_name?: string;
      auto_create_ticket_tier?: boolean;
    }
  ) {
    return eventsRequest<{
      ok: boolean;
      event: ErpEventRecord;
      default_category?: EventTicketCategoryRecord | null;
    }>(
      'POST',
      '/api/v2/events-erp/events',
      token,
      payload,
      'eevt'
    );
  },

  saveTicketCategory(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      event_id: string;
      code?: string;
      name: string;
      tier_group?: string;
      price_minor: number;
      capacity: number;
      sale_window_start: string;
      sale_window_end: string;
      tax_ty_cd?: string;
      tax_inclusive?: boolean;
      perks?: string[];
      sort_order?: number;
      active?: boolean;
    }
  ) {
    return eventsRequest<{ ok: boolean; category: EventTicketCategoryRecord }>(
      'POST',
      '/api/v2/events-erp/ticket-categories',
      token,
      payload,
      'evcat'
    );
  },

  createTicketOrder(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      event_id: string;
      category_id: string;
      buyer_name: string;
      buyer_phone?: string;
      buyer_email?: string;
      qty: number;
      payment_method: EventPaymentMethod;
      payment_reference?: string;
      promo_code?: string;
      promo_campaign_id?: string;
      order_date?: string;
      seat_prefix?: string;
      add_to_guest_list?: boolean;
      notes?: string;
    }
  ) {
    return eventsRequest<{
      ok: boolean;
      order: EventTicketOrderRecord;
      tickets: Array<EventQrTicketRecord & { qr_payload: string }>;
      schedule_id: string | null;
    }>('POST', '/api/v2/events-erp/orders', token, payload, 'evord');
  },

  recognizeEventRevenue(
    token: string | null | undefined,
    eventId: string,
    asOfDate?: string
  ) {
    return eventsRequest<{
      ok: boolean;
      event_id: string;
      as_of_date: string;
      released_count: number;
      released_total_minor: number;
    }>(
      'POST',
      `/api/v2/events-erp/events/${encodeURIComponent(eventId)}/recognize-revenue`,
      token,
      { as_of_date: asOfDate },
      'evrel'
    );
  },

  fetchCheckInManifest(token: string | null | undefined, eventId: string) {
    return eventsRequest<CheckInManifestResponse>(
      'GET',
      `/api/v2/events-erp/events/${encodeURIComponent(eventId)}/checkin-manifest`,
      token
    );
  },

  syncCheckIns(
    token: string | null | undefined,
    payload:
      | { scans: OfflineCheckInScanItem[] }
      | {
          event_id: string;
          scan_input: string;
          scanned_at?: string;
          device_id?: string;
          operator_name?: string;
        }
  ) {
    return eventsRequest<{
      ok: boolean;
      results: OfflineCheckInResult[];
      checked_in_count: number;
    }>('POST', '/api/v2/events-erp/checkin/sync', token, payload, 'evchk');
  },

  saveGuest(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      event_id: string;
      full_name: string;
      phone?: string;
      email?: string;
      guest_type: EventGuestType;
      organization?: string;
      table_or_zone?: string;
      plus_ones?: number;
      rsvp_status?: EventGuestRsvpStatus;
      checked_in?: boolean;
      dietary_notes?: string;
      notes?: string;
    }
  ) {
    return eventsRequest<{ ok: boolean; guest: EventGuestRecord }>(
      'POST',
      '/api/v2/events-erp/guests',
      token,
      payload,
      'egst'
    );
  },

  createSponsor(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      event_id: string;
      sponsor_name: string;
      tier: string;
      contact_name?: string;
      contact_phone?: string;
      contact_email?: string;
      pledged_minor: number;
      collected_minor?: number;
      payment_method?: EventPaymentMethod;
      promo_campaign_id?: string;
      deliverables?: string[];
      deliverables_completed_pct?: number;
      entry_date?: string;
      notes?: string;
    }
  ) {
    return eventsRequest<{ ok: boolean; sponsor: EventSponsorRecord }>(
      'POST',
      '/api/v2/events-erp/sponsors',
      token,
      payload,
      'evspon'
    );
  },

  collectSponsor(
    token: string | null | undefined,
    sponsorId: string,
    payload: {
      amount_minor: number;
      payment_method?: EventPaymentMethod;
      deliverables_completed_pct?: number;
      entry_date?: string;
    }
  ) {
    return eventsRequest<{
      ok: boolean;
      sponsor_id: string;
      collected_minor: number;
      payment_status: string;
      deliverables_completed_pct: number;
    }>(
      'POST',
      `/api/v2/events-erp/sponsors/${encodeURIComponent(sponsorId)}/collect`,
      token,
      payload,
      'evspnc'
    );
  },

  createVendor(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      event_id: string;
      vendor_name: string;
      service_category: string;
      contact_name?: string;
      contact_phone?: string;
      contracted_minor: number;
      paid_minor?: number;
      payment_method?: EventPaymentMethod;
      deliverables?: string[];
      delivery_status?: EventVendorRecord['delivery_status'];
      post_payable_bill?: boolean;
      entry_date?: string;
      notes?: string;
    }
  ) {
    return eventsRequest<{ ok: boolean; vendor: EventVendorRecord }>(
      'POST',
      '/api/v2/events-erp/vendors',
      token,
      payload,
      'evvnd'
    );
  },

  payVendor(
    token: string | null | undefined,
    vendorId: string,
    payload: {
      amount_minor: number;
      payment_method?: EventPaymentMethod;
      delivery_status?: EventVendorRecord['delivery_status'];
      entry_date?: string;
    }
  ) {
    return eventsRequest<{
      ok: boolean;
      vendor_id: string;
      paid_minor: number;
      payment_status: string;
      delivery_status: string;
    }>(
      'POST',
      `/api/v2/events-erp/vendors/${encodeURIComponent(vendorId)}/pay`,
      token,
      payload,
      'evvndp'
    );
  },

  createBudgetLine(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      event_id: string;
      category: string;
      line_name: string;
      planned_minor: number;
      notes?: string;
    }
  ) {
    return eventsRequest<{ ok: boolean; budget_line: EventBudgetLineRecord }>(
      'POST',
      '/api/v2/events-erp/budget-lines',
      token,
      payload,
      'evbdg'
    );
  },

  createExpense(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      event_id: string;
      budget_line_id?: string;
      vendor_id?: string;
      category: string;
      description: string;
      expense_date?: string;
      tax_ty_cd?: string;
      tax_inclusive?: boolean;
      total_minor: number;
      payment_method: EventPaymentMethod;
      payment_reference?: string;
      expense_stage?: EventExpenseStage;
      is_unprecedented?: boolean;
      notes?: string;
    }
  ) {
    return eventsRequest<{ ok: boolean; expense: EventExpenseRecord }>(
      'POST',
      '/api/v2/events-erp/expenses',
      token,
      payload,
      'evexp'
    );
  },

  settleExpense(
    token: string | null | undefined,
    expenseId: string,
    payload: {
      payment_method: EventPaymentMethod;
      payment_reference?: string;
      entry_date?: string;
    }
  ) {
    return eventsRequest<{
      ok: boolean;
      expense_id: string;
      payment_status: string;
      settlement_journal_id: string;
    }>(
      'POST',
      `/api/v2/events-erp/expenses/${encodeURIComponent(expenseId)}/settle`,
      token,
      payload,
      'evexps'
    );
  },

  createRefund(
    token: string | null | undefined,
    payload: {
      order_id: string;
      ticket_id?: string;
      qty_refunded?: number;
      fee_bps?: number;
      payment_method?: EventPaymentMethod;
      reason: string;
      refund_date?: string;
    }
  ) {
    return eventsRequest<{ ok: boolean; refund: EventRefundRecord }>(
      'POST',
      '/api/v2/events-erp/refunds',
      token,
      payload,
      'evref'
    );
  },

  createCampaign(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      event_id: string;
      campaign_name: string;
      channel?: string;
      promo_code?: string;
      discount_bps?: number;
      budget_minor?: number;
      spend_minor?: number;
      payment_method?: EventPaymentMethod;
      consumer_event_id?: string;
      start_date?: string;
      end_date?: string;
    }
  ) {
    return eventsRequest<{ ok: boolean; campaign: EventPromoCampaignRecord }>(
      'POST',
      '/api/v2/events-erp/campaigns',
      token,
      payload,
      'evcmp'
    );
  },

  linkCampaignBoost(
    token: string | null | undefined,
    campaignId: string,
    payload: {
      consumer_event_id?: string;
      boost_checkout_request_id?: string;
      boost_fee_minor?: number;
      boost_mpesa_receipt?: string;
      boost_status?: EventPromoCampaignRecord['boost_status'];
    }
  ) {
    return eventsRequest<{
      ok: boolean;
      campaign_id: string;
      consumer_event_id: string | null;
      boost_status: string;
      boost_mpesa_receipt: string | null;
    }>(
      'POST',
      `/api/v2/events-erp/campaigns/${encodeURIComponent(campaignId)}/link-boost`,
      token,
      payload,
      'evbst'
    );
  },
};
