import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  SalonAppointmentRecord,
  SalonAppointmentStatus,
  SalonBootstrapResponse,
  SalonCommissionRuleRecord,
  SalonCommissionType,
  SalonCustomerHistoryResponse,
  SalonCustomerPackageRecord,
  SalonDepositMethod,
  SalonPackageRecord,
  SalonPackageType,
  SalonPaymentMethod,
  SalonPolicyRuleKey,
  SalonPolicyRuleRecord,
  SalonProfitabilityReport,
  SalonScheduleStatus,
  SalonServiceConsumableInput,
  SalonServiceRecord,
  SalonStaffRecord,
  SalonStaffScheduleRecord,
  SalonStationRecord,
  SalonTaxRuleRecord,
  SalonVerificationStatus,
} from '../shared/salon/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function salonRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'sal'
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
        ? (parsed.error as { code?: string; message?: string })
        : null;
    const message =
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Request failed (${res.status})`;
    throw new ApiHttpError(
      res.status,
      message,
      errObj?.code || (typeof parsed.code === 'string' ? parsed.code : undefined)
    );
  }

  return parsed as T;
}

export const salonApi = {
  getBootstrap(token?: string | null, asOfDate?: string): Promise<SalonBootstrapResponse> {
    const qs = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : '';
    return salonRequest<SalonBootstrapResponse>('GET', `/api/v2/salon/bootstrap${qs}`, token);
  },

  savePolicyRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      rule_key: SalonPolicyRuleKey;
      value_int: number;
      value_text?: string | null;
      unit?: string;
      effective_from: string;
      verification_status?: SalonVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; policy: SalonPolicyRuleRecord }> {
    return salonRequest('POST', '/api/v2/salon/policies', token, payload, 'sal_pol');
  },

  saveTaxRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      tax_code: string;
      label: string;
      rate_bps: number;
      tax_inclusive?: boolean;
      output_account_code?: string;
      effective_from: string;
      verification_status?: SalonVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; tax_rule: SalonTaxRuleRecord }> {
    return salonRequest('POST', '/api/v2/salon/tax-rules', token, payload, 'sal_tax');
  },

  saveService(
    token: string | null | undefined,
    payload: {
      id?: string;
      service_code?: string;
      name: string;
      category?: string;
      duration_mins: number;
      price_minor: number;
      tax_code?: string;
      station_type?: string;
      default_commission_bps?: number;
      rebook_interval_days?: number;
      verification_status?: SalonVerificationStatus;
      notes?: string;
      consumables?: SalonServiceConsumableInput[];
    }
  ): Promise<{ ok: boolean; service: SalonServiceRecord }> {
    return salonRequest('POST', '/api/v2/salon/services', token, payload, 'sal_srv');
  },

  saveStaff(
    token: string | null | undefined,
    payload: {
      id?: string;
      staff_code?: string;
      staff_name: string;
      role_title?: string;
      phone?: string;
      base_commission_bps?: number;
      hourly_cost_minor?: number;
    }
  ): Promise<{ ok: boolean; staff: SalonStaffRecord }> {
    return salonRequest('POST', '/api/v2/salon/staff', token, payload, 'sal_stf');
  },

  saveStation(
    token: string | null | undefined,
    payload: {
      id?: string;
      station_code: string;
      station_name: string;
      station_type?: string;
      hourly_overhead_minor?: number;
    }
  ): Promise<{ ok: boolean; station: SalonStationRecord }> {
    return salonRequest('POST', '/api/v2/salon/stations', token, payload, 'sal_stn');
  },

  saveSchedule(
    token: string | null | undefined,
    payload: {
      id?: string;
      staff_id: string;
      station_id?: string | null;
      schedule_date: string;
      start_time: string;
      end_time: string;
      status?: SalonScheduleStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; schedule: SalonStaffScheduleRecord }> {
    return salonRequest('POST', '/api/v2/salon/schedules', token, payload, 'sal_sch');
  },

  saveCommissionRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      staff_id: string;
      service_id: string;
      commission_type: SalonCommissionType;
      rate_bps?: number;
      flat_minor?: number;
      effective_from: string;
      verification_status?: SalonVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; commission_rule: SalonCommissionRuleRecord }> {
    return salonRequest('POST', '/api/v2/salon/commission-rules', token, payload, 'sal_cmr');
  },

  savePackage(
    token: string | null | undefined,
    payload: {
      id?: string;
      package_code?: string;
      name: string;
      package_type: SalonPackageType;
      service_id?: string | null;
      total_sessions: number;
      price_minor: number;
      credit_value_minor?: number;
      validity_days?: number;
      tax_code?: string;
    }
  ): Promise<{ ok: boolean; package: SalonPackageRecord }> {
    return salonRequest('POST', '/api/v2/salon/packages', token, payload, 'sal_pkg');
  },

  sellCustomerPackage(
    token: string | null | undefined,
    payload: {
      package_id: string;
      customer_name: string;
      customer_phone: string;
      payment_method: SalonPaymentMethod;
      purchase_date?: string;
    }
  ): Promise<{ ok: boolean; customer_package: SalonCustomerPackageRecord }> {
    return salonRequest('POST', '/api/v2/salon/customer-packages', token, payload, 'sal_cpkg');
  },

  getCustomerHistory(
    token: string | null | undefined,
    params: { customer_phone?: string; customer_id?: string }
  ): Promise<SalonCustomerHistoryResponse> {
    const qs = new URLSearchParams();
    if (params.customer_phone) qs.set('customer_phone', params.customer_phone);
    if (params.customer_id) qs.set('customer_id', params.customer_id);
    return salonRequest<SalonCustomerHistoryResponse>(
      'GET',
      `/api/v2/salon/customers/history?${qs.toString()}`,
      token
    );
  },

  bookAppointment(
    token: string | null | undefined,
    payload: {
      customer_name: string;
      customer_phone?: string;
      customer_email?: string;
      staff_id: string;
      station_id?: string | null;
      service_ids: string[];
      appointment_date: string;
      start_time: string;
      discount_minor?: number;
      deposit_paid_minor?: number;
      deposit_payment_method?: SalonDepositMethod;
      deposit_payment_ref?: string;
      notes?: string;
    }
  ): Promise<{ ok: boolean; appointment: SalonAppointmentRecord }> {
    return salonRequest('POST', '/api/v2/salon/appointments', token, payload, 'sal_apt');
  },

  rescheduleAppointment(
    token: string | null | undefined,
    payload: {
      appointment_id: string;
      appointment_date: string;
      start_time: string;
      staff_id?: string;
      station_id?: string | null;
    }
  ): Promise<{ ok: boolean; appointment_id: string }> {
    return salonRequest('POST', '/api/v2/salon/appointments/reschedule', token, payload, 'sal_rsch');
  },

  collectDeposit(
    token: string | null | undefined,
    payload: {
      appointment_id: string;
      amount_minor: number;
      payment_method: SalonDepositMethod;
      payment_ref?: string;
    }
  ): Promise<{ ok: boolean; deposit_paid_minor: number; balance_due_minor: number }> {
    return salonRequest('POST', '/api/v2/salon/appointments/deposit', token, payload, 'sal_dep');
  },

  updateAppointmentStatus(
    token: string | null | undefined,
    payload: {
      appointment_id: string;
      status: Exclude<SalonAppointmentStatus, 'COMPLETED'>;
      forfeit_deposit?: boolean;
    }
  ): Promise<{ ok: boolean; appointment_id: string; status: SalonAppointmentStatus }> {
    return salonRequest('POST', '/api/v2/salon/appointments/status', token, payload, 'sal_st');
  },

  completeAppointment(
    token: string | null | undefined,
    payload: {
      appointment_id: string;
      payment_method: SalonPaymentMethod;
      payment_ref?: string;
      discount_minor?: number;
      customer_package_id?: string;
      sessions_used?: number;
      rebook_days?: number;
    }
  ): Promise<{
    ok: boolean;
    appointment_id: string;
    vendor_sale_id: string;
    sale_journal_id: string | null;
    rebook_reminder_job_id: string | null;
    net_profit_minor: number;
  }> {
    return salonRequest('POST', '/api/v2/salon/appointments/complete', token, payload, 'sal_cmp');
  },

  getAnalytics(token?: string | null): Promise<{ ok: boolean; analytics: SalonProfitabilityReport }> {
    return salonRequest('GET', '/api/v2/salon/analytics', token);
  },
};
