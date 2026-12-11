import { getStoredToken, resolveApiUrl } from './api.ts';
import type {
  IspBootstrapPayload,
  IspConnectionType,
  IspCpeDeviceType,
  IspCpeMovementRecord,
  IspCpeRecord,
  IspCpeStatus,
  IspHotspotVoucherRecord,
  IspHotspotWebhookDeliveryRecord,
  IspHotspotWebhookPublicRecord,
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
  ResolvedIspPolicy,
} from '../shared/isp/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function ispRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'isp'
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
    throw new Error(text || `ISP request failed (${res.status})`);
  }
  if (!res.ok) {
    const nestedErr =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { message?: unknown }).message
        : undefined;
    throw new Error(
      typeof nestedErr === 'string'
        ? nestedErr
        : typeof parsed.message === 'string'
          ? parsed.message
          : `ISP request failed (${res.status})`
    );
  }
  return parsed as T;
}

export const ispApi = {
  bootstrap(token?: string | null): Promise<IspBootstrapPayload> {
    return ispRequest<IspBootstrapPayload>('GET', '/api/v2/isp/bootstrap', token);
  },

  savePlan(
    payload: {
      id?: string;
      plan_code?: string;
      name: string;
      connection_type?: IspConnectionType;
      download_mbps?: number;
      upload_mbps?: number;
      burst_mbps?: number;
      fup_gb?: number;
      billing_cycle_days?: number;
      recurring_fee_minor?: number;
      installation_fee_minor?: number;
      router_deposit_minor?: number;
      sla_response_mins?: number;
      sla_resolution_hours?: number;
      tax_ty_cd?: string;
      active?: boolean | number;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; plan: IspPlanRecord }> {
    return ispRequest('POST', '/api/v2/isp/plans', token, payload, 'isp_plan');
  },

  saveSubscriber(
    payload: {
      id?: string;
      account_no?: string;
      full_name?: string;
      phone?: string;
      email?: string;
      kra_pin?: string;
      plan_id?: string;
      connection_type?: IspConnectionType;
      pppoe_username?: string;
      static_ip?: string;
      estate_zone?: string;
      installation_address?: string;
      billing_day?: number;
      activation_date?: string;
      churn_date?: string;
      churn_reason?: string;
      status?: IspSubscriberStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; subscriber: IspSubscriberRecord }> {
    return ispRequest('POST', '/api/v2/isp/subscribers', token, payload, 'isp_sub');
  },

  createCpe(
    payload: {
      serial_no: string;
      mac_address?: string;
      device_type?: IspCpeDeviceType;
      vendor_model: string;
      unit_cost_minor?: number;
      warranty_expiry?: string;
      post_stock_journal?: boolean;
      funding_account_code?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; cpe: IspCpeRecord; journal_id?: string | null }> {
    return ispRequest('POST', '/api/v2/isp/cpe', token, payload, 'isp_cpe');
  },

  assignCpe(
    cpeId: string,
    payload: { subscriber_id: string; notes?: string },
    token?: string | null
  ): Promise<{ ok: boolean; cpe: IspCpeRecord; journal_id?: string | null }> {
    return ispRequest(
      'POST',
      `/api/v2/isp/cpe/${encodeURIComponent(cpeId)}/assign`,
      token,
      payload,
      'isp_cpe_assign'
    );
  },

  updateCpeStatus(
    cpeId: string,
    payload: { status: IspCpeStatus; notes?: string },
    token?: string | null
  ): Promise<{
    ok: boolean;
    cpe: IspCpeRecord;
    movement?: IspCpeMovementRecord;
    journal_id?: string | null;
  }> {
    return ispRequest(
      'POST',
      `/api/v2/isp/cpe/${encodeURIComponent(cpeId)}/status`,
      token,
      payload,
      'isp_cpe_status'
    );
  },

  generateInvoice(
    payload: {
      subscriber_id: string;
      issue_date?: string;
      due_date?: string;
      period_ym?: string;
      include_installation?: boolean;
      include_recurring?: boolean;
      custom_installation_minor?: number;
      custom_recurring_minor?: number;
      defer_revenue?: boolean;
      period_count?: number;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    invoice: IspInvoiceRecord;
    deferred_schedule_id?: string | null;
    journal_id?: string | null;
  }> {
    return ispRequest('POST', '/api/v2/isp/billing/generate', token, payload, 'isp_bill');
  },

  releaseDeferredRevenue(
    payload: { as_of_date?: string; schedule_id?: string },
    token?: string | null
  ): Promise<{ ok: boolean; released_lines_count: number; released_minor: number }> {
    return ispRequest('POST', '/api/v2/isp/deferred/release', token, payload, 'isp_defrel');
  },

  recordPayment(
    payload: {
      invoice_id: string;
      amount_minor: number;
      payment_method?: IspPaymentMethod;
      payment_reference?: string;
      payment_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; payment: IspPaymentRecord; journal_id?: string | null }> {
    return ispRequest('POST', '/api/v2/isp/payments', token, payload, 'isp_pay');
  },

  generateVouchers(
    payload: {
      quantity?: number;
      plan_id?: string;
      profile_name: string;
      duration_minutes?: number;
      data_cap_mb?: number;
      price_minor?: number;
      payment_method?: IspPaymentMethod;
      post_sale_journal?: boolean;
      webhook_id?: string;
      deliver_live?: boolean;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    batch_code: string;
    vouchers: IspHotspotVoucherRecord[];
    journal_id?: string | null;
    webhook_delivery?: IspHotspotWebhookDeliveryRecord | null;
  }> {
    return ispRequest('POST', '/api/v2/isp/vouchers/generate', token, payload, 'isp_voucher');
  },

  updateVoucherStatus(
    voucherId: string,
    payload: { status: IspVoucherStatus },
    token?: string | null
  ): Promise<{ ok: boolean; voucher: IspHotspotVoucherRecord }> {
    return ispRequest(
      'POST',
      `/api/v2/isp/vouchers/${encodeURIComponent(voucherId)}/status`,
      token,
      payload,
      'isp_voucher_stat'
    );
  },

  saveWebhookConfig(
    payload: {
      endpoint_name: string;
      webhook_url: string;
      target_protocol?: IspWebhookProtocol;
      signing_secret?: string;
      active?: boolean;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; webhook: IspHotspotWebhookPublicRecord }> {
    return ispRequest('POST', '/api/v2/isp/webhooks/config', token, payload, 'isp_wh_cfg');
  },

  dispatchWebhook(
    payload: {
      webhook_id?: string;
      event_type: IspWebhookEventType;
      data?: Record<string, unknown>;
      deliver_live?: boolean;
    },
    token?: string | null
  ): Promise<{ ok: boolean; delivery: IspHotspotWebhookDeliveryRecord }> {
    return ispRequest('POST', '/api/v2/isp/webhooks/dispatch', token, payload, 'isp_wh_disp');
  },

  saveTicket(
    payload: {
      id?: string;
      subscriber_id?: string;
      category?: IspTicketCategory;
      priority?: IspTicketPriority;
      subject?: string;
      description?: string;
      sla_response_mins?: number;
      sla_resolution_hours?: number;
      status?: IspTicketStatus;
      assigned_to?: string;
      resolution_notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; ticket: IspServiceTicketRecord }> {
    return ispRequest('POST', '/api/v2/isp/tickets', token, payload, 'isp_tkt');
  },

  logOutage(
    payload: {
      node_zone: string;
      plan_id?: string;
      title: string;
      root_cause?: string;
      started_at: string;
      ended_at: string;
      duration_minutes?: number;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    outage: IspOutageRecord;
    credits: IspOutageCreditRecord[];
    journal_id?: string | null;
  }> {
    return ispRequest('POST', '/api/v2/isp/outages', token, payload, 'isp_outage');
  },

  logUtilisation(
    payload: {
      recorded_date?: string;
      period_ym?: string;
      pop_node: string;
      capacity_mbps: number;
      peak_throughput_mbps?: number;
      avg_throughput_mbps?: number;
      active_sessions?: number;
      upstream_bandwidth_cost_minor?: number;
      tower_opex_minor?: number;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; log: IspNetworkUtilisationRecord }> {
    return ispRequest('POST', '/api/v2/isp/utilisation', token, payload, 'isp_util');
  },

  savePolicy(
    payload: {
      rule_key: IspPolicyRuleKey;
      value_int: number;
      text_value?: string | null;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: IspPolicyVerificationStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    policies: IspPolicyRuleRecord[];
    resolved_policy: ResolvedIspPolicy;
  }> {
    return ispRequest('POST', '/api/v2/isp/policies', token, payload, 'isp_pol');
  },
};
