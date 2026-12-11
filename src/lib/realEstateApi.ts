import { getStoredToken, resolveApiUrl } from './api.ts';
import type { JobRecord } from '../shared/jobs/types.ts';
import type { TaxRateRuleRow } from '../shared/migration/normalizeVendorState.ts';
import type {
  ArrearsReminderChannel,
  MaintenanceCategory,
  MaintenanceChargeTo,
  MaintenancePriority,
  MaintenanceStatus,
  RealEstateArrearsReminderRecord,
  RealEstateDepositMovementRecord,
  RealEstateDepositMovementType,
  RealEstateInvoiceRecord,
  RealEstateLandlordRecord,
  RealEstateLandlordStatementRecord,
  RealEstateLeaseRecord,
  RealEstateListingMode,
  RealEstateListingStatus,
  RealEstateMaintenancePaymentMethod,
  RealEstateMaintenanceRequestRecord,
  RealEstateMeterReadingRecord,
  RealEstateOccupancyStatus,
  RealEstatePaymentMethod,
  RealEstatePaymentRecord,
  RealEstatePolicyRuleKey,
  RealEstatePolicyRuleRecord,
  RealEstatePolicyVerificationStatus,
  RealEstatePropertyRecord,
  RealEstatePropertyType,
  RealEstateServiceChargePoolRecord,
  RealEstateTaxAssessmentRecord,
  RealEstateTenantRecord,
  RealEstateUnitRecord,
  RealEstateUnitType,
  RealEstateUtilityType,
  ResolvedRealEstatePolicy,
  ServiceChargeAllocationMethod,
} from '../shared/realEstate/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function reRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'realestate'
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
    throw new Error(text || `Real Estate request failed (${res.status})`);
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
          : `Real Estate request failed (${res.status})`
    );
  }
  return parsed as T;
}

export interface RealEstateBootstrapResponse {
  ok: boolean;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  period_ym: string;
  policy: ResolvedRealEstatePolicy;
  policy_rules: RealEstatePolicyRuleRecord[];
  tax_rules: TaxRateRuleRow[];
  landlords: RealEstateLandlordRecord[];
  properties: RealEstatePropertyRecord[];
  units: RealEstateUnitRecord[];
  tenants: RealEstateTenantRecord[];
  leases: RealEstateLeaseRecord[];
  deposit_movements: RealEstateDepositMovementRecord[];
  invoices: RealEstateInvoiceRecord[];
  payments: RealEstatePaymentRecord[];
  meter_readings: RealEstateMeterReadingRecord[];
  service_charge_pools: RealEstateServiceChargePoolRecord[];
  reminders: RealEstateArrearsReminderRecord[];
  maintenance_requests: RealEstateMaintenanceRequestRecord[];
  landlord_statements: RealEstateLandlordStatementRecord[];
  tax_assessments: RealEstateTaxAssessmentRecord[];
  rent_jobs: JobRecord[];
}

export const realEstateApi = {
  bootstrap(token?: string | null, params?: { period_ym?: string; as_of_date?: string }) {
    const qs = new URLSearchParams();
    if (params?.period_ym) qs.set('period_ym', params.period_ym);
    if (params?.as_of_date) qs.set('as_of_date', params.as_of_date);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return reRequest<RealEstateBootstrapResponse>(
      'GET',
      `/api/v2/real-estate/bootstrap${suffix}`,
      token
    );
  },

  upsertLandlord(
    body: {
      id?: string;
      landlord_code?: string;
      full_name: string;
      phone?: string;
      email?: string;
      kra_pin?: string;
      payout_method?: RealEstatePaymentMethod;
      payout_account?: string;
      default_commission_bps?: number;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{ ok: boolean; landlord: RealEstateLandlordRecord }>(
      'POST',
      '/api/v2/real-estate/landlords',
      token,
      body,
      're_landlord'
    );
  },

  upsertProperty(
    body: {
      id?: string;
      landlord_id?: string | null;
      property_code?: string;
      name: string;
      property_type?: RealEstatePropertyType;
      listing_mode?: RealEstateListingMode;
      county?: string;
      town?: string;
      address?: string;
      lr_title_ref?: string;
      total_area_sqft?: number;
      market_value_minor?: number;
      asking_price_minor?: number;
      listing_status?: RealEstateListingStatus;
      default_service_charge_minor?: number;
      default_agent_commission_bps?: number;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      listings_only_notice: string | null;
      property: RealEstatePropertyRecord;
    }>('POST', '/api/v2/real-estate/properties', token, body, 're_prop');
  },

  upsertUnit(
    body: {
      id?: string;
      property_id: string;
      unit_code?: string;
      unit_name: string;
      unit_type?: RealEstateUnitType;
      floor_label?: string;
      area_sqft?: number;
      bedrooms?: number;
      occupancy_status?: RealEstateOccupancyStatus;
      monthly_rent_minor?: number;
      service_charge_minor?: number;
      deposit_required_minor?: number;
      valuation_minor?: number;
      listing_price_minor?: number;
      meter_water_no?: string;
      meter_power_no?: string;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{ ok: boolean; unit: RealEstateUnitRecord }>(
      'POST',
      '/api/v2/real-estate/units',
      token,
      body,
      're_unit'
    );
  },

  upsertTenant(
    body: {
      id?: string;
      tenant_code?: string;
      full_name: string;
      phone?: string;
      email?: string;
      national_id_ref?: string;
      kra_pin?: string;
      emergency_contact?: string;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{ ok: boolean; tenant: RealEstateTenantRecord }>(
      'POST',
      '/api/v2/real-estate/tenants',
      token,
      body,
      're_tenant'
    );
  },

  createLease(
    body: {
      unit_id: string;
      tenant_id: string;
      lease_no?: string;
      start_date: string;
      end_date: string;
      billing_day?: number;
      monthly_rent_minor?: number;
      service_charge_minor?: number;
      deposit_required_minor?: number;
      initial_deposit_paid_minor?: number;
      deposit_payment_method?: RealEstatePaymentMethod;
      deposit_reference?: string;
      tax_ty_cd?: string;
      escalation_pct_bps?: number;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      lease_id: string;
      lease_no: string;
      deposit_held_minor: number;
      deposit_journal_id: string | null;
    }>('POST', '/api/v2/real-estate/leases', token, body, 're_lease');
  },

  terminateLease(leaseId: string, status: 'TERMINATED' | 'EXPIRED' = 'TERMINATED', token?: string | null) {
    return reRequest<{ ok: boolean; lease_id: string; status: string }>(
      'POST',
      `/api/v2/real-estate/leases/${encodeURIComponent(leaseId)}/terminate`,
      token,
      { status },
      're_term'
    );
  },

  recordDepositMovement(
    body: {
      lease_id: string;
      movement_type: RealEstateDepositMovementType;
      amount_minor: number;
      payment_method?: RealEstatePaymentMethod;
      reference?: string;
      invoice_id?: string;
      entry_date?: string;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      movement_id: string;
      lease_id: string;
      deposit_held_minor: number;
      journal_id: string | null;
    }>('POST', '/api/v2/real-estate/deposits', token, body, 're_dep');
  },

  triggerRentInvoicingJob(
    body: {
      period_ym?: string;
      issue_date?: string;
      respect_billing_day?: boolean;
      lease_id?: string;
      run_now?: boolean;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      job_id: string;
      job_status: string;
      deduplicated: boolean;
      summary: {
        period_ym: string;
        invoiced_count: number;
        skipped_count: number;
        total_invoiced_minor: number;
        invoice_ids: string[];
      } | null;
    }>('POST', '/api/v2/real-estate/jobs/rent-invoicing', token, body, 're_rentjob');
  },

  createInvoice(
    body: {
      lease_id: string;
      period_ym?: string;
      issue_date?: string;
      due_date?: string;
      rent_minor?: number;
      service_charge_minor?: number;
      utility_minor?: number;
      tax_ty_cd?: string;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      invoice_id: string;
      invoice_no: string;
      total_minor: number;
      journal_id: string | null;
    }>('POST', '/api/v2/real-estate/invoices', token, body, 're_inv');
  },

  recordPayment(
    body: {
      invoice_id: string;
      amount_minor: number;
      payment_method?: RealEstatePaymentMethod;
      payment_reference?: string;
      payment_date?: string;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      payment_id: string;
      receipt_no: string;
      balance_minor: number;
      invoice_status: string;
      journal_id: string | null;
    }>('POST', '/api/v2/real-estate/payments', token, body, 're_pay');
  },

  recordMeterReading(
    body: {
      unit_id: string;
      utility_type: RealEstateUtilityType;
      meter_no?: string;
      period_ym?: string;
      reading_date?: string;
      previous_reading: number;
      current_reading: number;
      rate_per_unit_minor?: number;
      bill_now?: boolean;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      reading_id: string;
      consumption_units: number;
      total_charge_minor: number;
      status: string;
      invoice_id: string | null;
      journal_id: string | null;
    }>('POST', '/api/v2/real-estate/meters', token, body, 're_mtr');
  },

  billMeterReading(readingId: string, issueDate?: string, token?: string | null) {
    return reRequest<{
      ok: boolean;
      reading_id: string;
      invoice_id: string;
      invoice_no: string;
      total_charge_minor: number;
    }>(
      'POST',
      `/api/v2/real-estate/meters/${encodeURIComponent(readingId)}/bill`,
      token,
      { issue_date: issueDate },
      're_mtrbill'
    );
  },

  allocateServiceCharge(
    body: {
      property_id: string;
      period_ym?: string;
      issue_date?: string;
      description: string;
      allocation_method: ServiceChargeAllocationMethod;
      total_pool_minor: number;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      pool_id: string;
      allocated_units_count: number;
      total_pool_minor: number;
      invoice_ids: string[];
    }>('POST', '/api/v2/real-estate/service-charges/allocate', token, body, 're_sc');
  },

  sendArrearsReminder(
    body: {
      invoice_id: string;
      channel: ArrearsReminderChannel;
      recipient?: string;
      message?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      reminder_id: string;
      job_id: string | null;
      channel: ArrearsReminderChannel;
    }>('POST', '/api/v2/real-estate/arrears/remind', token, body, 're_rem');
  },

  upsertMaintenance(
    body: {
      id?: string;
      property_id?: string;
      unit_id?: string | null;
      lease_id?: string | null;
      title?: string;
      category?: MaintenanceCategory;
      priority?: MaintenancePriority;
      reported_date?: string;
      completed_date?: string;
      vendor_name?: string;
      estimated_cost_minor?: number;
      actual_cost_minor?: number;
      charge_to?: MaintenanceChargeTo;
      payment_method?: RealEstateMaintenancePaymentMethod;
      status?: MaintenanceStatus;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      request_id: string;
      request_no: string;
      status: MaintenanceStatus;
      journal_id: string | null;
      recovery_invoice_id: string | null;
    }>('POST', '/api/v2/real-estate/maintenance', token, body, 're_mnt');
  },

  generateLandlordStatement(
    body: {
      property_id: string;
      landlord_id?: string;
      period_ym?: string;
      entry_date?: string;
      commission_bps?: number;
      gross_rent_collected_minor?: number;
      service_charge_collected_minor?: number;
      maintenance_deduction_minor?: number;
      rental_tax_withheld_minor?: number;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      statement_id: string;
      statement_no: string;
      gross_rent_collected_minor: number;
      agent_commission_minor: number;
      net_payable_minor: number;
    }>('POST', '/api/v2/real-estate/landlord-statements', token, body, 're_lst');
  },

  settleLandlordStatement(
    statementId: string,
    body: {
      settlement_method: RealEstatePaymentMethod;
      settlement_reference?: string;
      settlement_date?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      statement_id: string;
      status: string;
      settlement_journal_id: string | null;
    }>(
      'POST',
      `/api/v2/real-estate/landlord-statements/${encodeURIComponent(statementId)}/settle`,
      token,
      body,
      're_lpay'
    );
  },

  assessRentalIncomeTax(
    body: {
      period_ym?: string;
      entry_date?: string;
      residential_rent_minor?: number;
      commercial_rent_minor?: number;
      post_to_ledger?: boolean;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{
      ok: boolean;
      assessment_id: string;
      posted_to_ledger: boolean;
      journal_id: string | null;
    }>('POST', '/api/v2/real-estate/tax/assess', token, body, 're_tax');
  },

  upsertPolicyRule(
    body: {
      rule_key: RealEstatePolicyRuleKey;
      value_int: number;
      text_value?: string;
      effective_from?: string;
      effective_to?: string;
      verification_status: RealEstatePolicyVerificationStatus;
      notes?: string;
    },
    token?: string | null
  ) {
    return reRequest<{ ok: boolean; rule_key: RealEstatePolicyRuleKey }>(
      'POST',
      '/api/v2/real-estate/policies',
      token,
      body,
      're_pol'
    );
  },
};
