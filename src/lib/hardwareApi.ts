import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  CuttingDimensionMode,
  HardwareBootstrapResponse,
  HardwareDimensionType,
  HardwareRuleKey,
  HardwareVerificationStatus,
} from '../shared/hardware/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function hardwareRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'hw'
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

export const hardwareApi = {
  getBootstrap(token?: string | null, asOfDate?: string): Promise<HardwareBootstrapResponse> {
    const qs = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : '';
    return hardwareRequest<HardwareBootstrapResponse>('GET', `/api/v2/hardware/bootstrap${qs}`, token);
  },

  savePolicyRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      rule_key: HardwareRuleKey;
      value_int: number;
      value_text?: string | null;
      unit?: string;
      effective_from: string;
      effective_to?: string | null;
      verification_status?: HardwareVerificationStatus;
      notes?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/rules', token, payload, 'hw_pol');
  },

  saveTaxRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      tax_code: string;
      label: string;
      rate_bps: number;
      tax_inclusive?: boolean | number;
      effective_from: string;
      verification_status?: HardwareVerificationStatus;
      notes?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/tax-rules', token, payload, 'hw_tax');
  },

  saveDimensionalItem(
    token: string | null | undefined,
    payload: {
      id?: string;
      sku_id?: string;
      sku_code?: string;
      item_name: string;
      category?: string;
      dimension_type: HardwareDimensionType;
      pricing_unit: string;
      base_unit?: string;
      unit_price_minor: number;
      unit_cost_minor: number;
      standard_length_mm?: number;
      standard_width_mm?: number;
      standard_thickness_mm?: number;
      bag_weight_g?: number;
      density_kg_per_m3_x1000?: number;
      cuttable?: boolean;
      min_reusable_offcut_mm?: number;
      min_reusable_offcut_sqcm?: number;
      default_wastage_bps?: number;
      tax_code?: string;
      notes?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/items', token, payload, 'hw_dim');
  },

  addStockPiece(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      item_name: string;
      piece_code?: string;
      dimension_mode: CuttingDimensionMode;
      length_mm: number;
      width_mm?: number;
      qty?: number;
      unit_cost_minor: number;
      is_offcut?: boolean;
      location_bin?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/stock-pieces', token, payload, 'hw_pc');
  },

  runCuttingJob(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      item_name: string;
      project_id?: string;
      quotation_id?: string;
      dimension_mode: CuttingDimensionMode;
      kerf_mm?: number;
      cuts: Array<{ length_mm: number; width_mm?: number; qty: number }>;
      notes?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/cutting-jobs', token, payload, 'hw_cut');
  },

  saveContractor(
    token: string | null | undefined,
    payload: {
      id?: string;
      contractor_code?: string;
      company_name: string;
      contact_name?: string;
      phone?: string;
      email?: string;
      kra_pin?: string;
      nca_reg_no?: string;
      credit_limit_minor: number;
      payment_terms_days?: number;
      credit_enforced?: boolean;
      project_tags?: string[];
      status?: 'ACTIVE' | 'ON_HOLD' | 'BLOCKED';
      notes?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/contractors', token, payload, 'hw_ctr');
  },

  recordContractorPayment(
    token: string | null | undefined,
    contractorId: string,
    payload: {
      amount_minor: number;
      payment_method: 'cash' | 'mpesa' | 'bank';
      entry_date?: string;
    }
  ) {
    return hardwareRequest(
      'POST',
      `/api/v2/hardware/contractors/${encodeURIComponent(contractorId)}/payments`,
      token,
      payload,
      'hw_cpay'
    );
  },

  createBoq(
    token: string | null | undefined,
    payload: {
      project_id?: string;
      project_name: string;
      contractor_id?: string;
      contractor_name?: string;
      site_location?: string;
      project_tags?: string[];
      status?: 'DRAFT' | 'APPROVED';
      notes?: string;
      lines: Array<{
        section_name?: string;
        sku_id?: string;
        item_name: string;
        dimension_type: HardwareDimensionType;
        unit: string;
        net_qty: number;
        wastage_bps?: number;
        unit_cost_minor: number;
        unit_price_minor: number;
      }>;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/boqs', token, payload, 'hw_boq');
  },

  createQuotationFromBoq(
    token: string | null | undefined,
    boqId: string,
    payload: { reserve_stock?: boolean; tax_code?: string; valid_until?: string }
  ) {
    return hardwareRequest(
      'POST',
      `/api/v2/hardware/boqs/${encodeURIComponent(boqId)}/create-quotation`,
      token,
      payload,
      'hw_bqte'
    );
  },

  createQuotation(
    token: string | null | undefined,
    payload: {
      project_id?: string;
      project_name?: string;
      contractor_id?: string;
      contractor_name?: string;
      project_tags?: string[];
      tax_code?: string;
      valid_until?: string;
      reserve_stock?: boolean;
      notes?: string;
      lines: Array<{
        sku_id?: string;
        item_name: string;
        unit: string;
        qty: number;
        unit_price_minor?: number;
        unit_cost_minor?: number;
        wastage_bps?: number;
      }>;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/quotations', token, payload, 'hw_qte');
  },

  reserveQuotationStock(token: string | null | undefined, quotationId: string) {
    return hardwareRequest(
      'POST',
      `/api/v2/hardware/quotations/${encodeURIComponent(quotationId)}/reserve`,
      token,
      {},
      'hw_res'
    );
  },

  releaseQuotationStock(token: string | null | undefined, quotationId: string) {
    return hardwareRequest(
      'POST',
      `/api/v2/hardware/quotations/${encodeURIComponent(quotationId)}/release`,
      token,
      {},
      'hw_rel'
    );
  },

  convertQuotationToInvoice(
    token: string | null | undefined,
    quotationId: string,
    payload: { payment_method: 'credit' | 'cash' | 'mpesa' | 'bank'; issue_stock?: boolean }
  ) {
    return hardwareRequest(
      'POST',
      `/api/v2/hardware/quotations/${encodeURIComponent(quotationId)}/convert-to-invoice`,
      token,
      payload,
      'hw_conv'
    );
  },

  scheduleDelivery(
    token: string | null | undefined,
    payload: {
      project_id?: string;
      project_name?: string;
      contractor_id?: string;
      contractor_name?: string;
      quotation_id?: string;
      invoice_id?: string;
      scheduled_date: string;
      time_window?: 'MORNING' | 'AFTERNOON' | 'FULL_DAY' | 'EXPRESS';
      site_address: string;
      site_contact_name?: string;
      site_contact_phone?: string;
      vehicle_reg?: string;
      driver_name?: string;
      driver_phone?: string;
      delivery_fee_minor?: number;
      delivery_cost_minor?: number;
      notes?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/deliveries', token, payload, 'hw_del');
  },

  updateDeliveryStatus(
    token: string | null | undefined,
    deliveryId: string,
    payload: {
      status: 'LOADING' | 'IN_TRANSIT' | 'DELIVERED' | 'PARTIAL' | 'CANCELLED';
      signed_by?: string;
      vehicle_reg?: string;
      driver_name?: string;
    }
  ) {
    return hardwareRequest(
      'POST',
      `/api/v2/hardware/deliveries/${encodeURIComponent(deliveryId)}/status`,
      token,
      payload,
      'hw_delst'
    );
  },

  saveSupplierQuote(
    token: string | null | undefined,
    payload: {
      sku_id?: string;
      item_name: string;
      dimension_type: HardwareDimensionType;
      base_unit: string;
      supplier_name: string;
      supplier_phone?: string;
      quoted_unit: string;
      quoted_price_minor: number;
      conversion_to_base_milli: number;
      lead_time_days?: number;
      delivery_included?: boolean;
      is_preferred?: boolean;
      notes?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/supplier-quotes', token, payload, 'hw_supq');
  },

  issueProjectMaterials(
    token: string | null | undefined,
    projectId: string,
    payload: {
      boq_id?: string;
      boq_line_id?: string;
      sku_id?: string;
      item_name: string;
      unit: string;
      qty: number;
      unit_cost_minor: number;
      notes?: string;
    }
  ) {
    return hardwareRequest(
      'POST',
      `/api/v2/hardware/projects/${encodeURIComponent(projectId)}/issue-materials`,
      token,
      payload,
      'hw_iss'
    );
  },

  createProgressClaim(
    token: string | null | undefined,
    payload: {
      project_id: string;
      project_name: string;
      contractor_id?: string;
      contractor_name?: string;
      boq_id?: string;
      milestone_title: string;
      contract_value_minor: number;
      cumulative_pct_bps: number;
      retention_bps?: number;
      tax_code?: string;
      payment_method: 'credit' | 'cash' | 'mpesa' | 'bank';
      notes?: string;
    }
  ) {
    return hardwareRequest('POST', '/api/v2/hardware/progress-claims', token, payload, 'hw_clm');
  },

  recordInvoicePayment(
    token: string | null | undefined,
    invoiceId: string,
    payload: { amount_minor?: number; payment_method: 'cash' | 'mpesa' | 'bank' }
  ) {
    return hardwareRequest(
      'POST',
      `/api/v2/hardware/invoices/${encodeURIComponent(invoiceId)}/record-payment`,
      token,
      payload,
      'hw_ipay'
    );
  },
};
