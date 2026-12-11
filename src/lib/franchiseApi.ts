import { v2Request } from './v2Fetch.ts';
import type { StaffActorHeaders } from './governanceApi.ts';
import type {
  ConsolidatedFranchiseReport,
  FranchiseBillingCycle,
  FranchiseeRecord,
  FranchiseFeeCycle,
  FranchiseFeeScheduleRecord,
  FranchiseFeeType,
  FranchiseNetworkRecord,
  FranchiseRoyaltyInvoiceLineRecord,
  FranchiseRoyaltyInvoiceRecord,
} from '../shared/franchise/engine.ts';

async function franchiseRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  opts?: { idempotencyPrefix?: string; staffHeaders?: StaffActorHeaders }
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix: opts?.idempotencyPrefix || 'franchis',
    staffHeaders: opts?.staffHeaders,
  });
}

export interface FranchiseInvoiceWithLines extends FranchiseRoyaltyInvoiceRecord {
  lines: FranchiseRoyaltyInvoiceLineRecord[];
}

export interface FranchiseOverviewResponse {
  ok: boolean;
  business_id: string;
  networks: FranchiseNetworkRecord[];
  franchisees: FranchiseeRecord[];
  schedules: FranchiseFeeScheduleRecord[];
  invoices: FranchiseInvoiceWithLines[];
}

export const franchiseApi = {
  getOverview(token?: string | null): Promise<FranchiseOverviewResponse> {
    return franchiseRequest('GET', '/api/v2/franchise/overview', token);
  },

  saveNetwork(
    payload: {
      id?: string;
      network_code?: string;
      name: string;
      brand_name?: string;
      default_billing_cycle?: FranchiseBillingCycle;
      settlement_terms_days?: number;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; network: FranchiseNetworkRecord }> {
    return franchiseRequest('POST', '/api/v2/franchise/networks', token, payload, {
      idempotencyPrefix: 'fnet',
    });
  },

  saveFranchisee(
    payload: {
      id?: string;
      network_id?: string;
      franchisee_code: string;
      franchisee_name: string;
      franchisee_business_id?: string;
      territory?: string;
      contact_name?: string;
      contact_phone?: string;
      contact_email?: string;
      kra_pin?: string;
      contract_document_id?: string;
      status?: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' | 'TERMINATED';
    },
    token?: string | null
  ): Promise<{ ok: boolean; franchisee: FranchiseeRecord }> {
    return franchiseRequest('POST', '/api/v2/franchise/franchisees', token, payload, {
      idempotencyPrefix: 'frn',
    });
  },

  saveFeeSchedule(
    payload: {
      id?: string;
      network_id?: string;
      franchisee_id?: string | null;
      schedule_code: string;
      name: string;
      fee_type: FranchiseFeeType;
      rate_bps: number;
      fixed_amount_minor?: number;
      min_fee_minor?: number;
      tax_ty_cd?: string;
      billing_cycle?: FranchiseFeeCycle;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      active?: boolean;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; schedule: FranchiseFeeScheduleRecord }> {
    return franchiseRequest('POST', '/api/v2/franchise/fee-schedules', token, payload, {
      idempotencyPrefix: 'fsched',
    });
  },

  generateInvoice(
    payload: {
      franchisee_id: string;
      period_ym?: string;
      invoice_date?: string;
      due_date?: string;
      reported_sales_minor: number;
      tax_ty_cd?: string;
      submit_for_approval?: boolean;
      workflow_code?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    invoice: FranchiseRoyaltyInvoiceRecord;
    lines: FranchiseRoyaltyInvoiceLineRecord[];
  }> {
    return franchiseRequest('POST', '/api/v2/franchise/invoices/generate', token, payload, {
      idempotencyPrefix: 'finv',
    });
  },

  issueInvoice(
    invoiceId: string,
    token?: string | null
  ): Promise<{ ok: boolean; invoice: FranchiseRoyaltyInvoiceRecord; journal_id: string | null }> {
    return franchiseRequest(
      'POST',
      `/api/v2/franchise/invoices/${encodeURIComponent(invoiceId)}/issue`,
      token,
      {},
      { idempotencyPrefix: 'fiss' }
    );
  },

  payInvoice(
    invoiceId: string,
    payload: {
      paid_minor?: number;
      payment_method: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr';
      payment_reference?: string;
      paid_date?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; invoice: FranchiseRoyaltyInvoiceRecord; journal_id: string | null }> {
    return franchiseRequest(
      'POST',
      `/api/v2/franchise/invoices/${encodeURIComponent(invoiceId)}/pay`,
      token,
      payload,
      { idempotencyPrefix: 'fpay' }
    );
  },

  getConsolidatedReport(
    opts?: { period_ym?: string; as_of_date?: string },
    token?: string | null
  ): Promise<{ ok: boolean; report: ConsolidatedFranchiseReport }> {
    const qs = new URLSearchParams();
    if (opts?.period_ym) qs.set('period_ym', opts.period_ym);
    if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
    const q = qs.toString();
    return franchiseRequest(
      'GET',
      `/api/v2/franchise/reports/consolidated${q ? `?${q}` : ''}`,
      token
    );
  },
};
