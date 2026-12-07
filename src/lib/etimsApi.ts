import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  EtimsComplianceBadgeResult,
  EtimsResolutionStatus,
  EtimsSubmissionDocKind,
  EtimsSubmissionLedgerReconciliation,
  EtimsSubmissionStatus,
  KraStockMovementCode,
  ReverseInvoiceType,
  ReverseSettlementMode,
  SmallSupplierStatus,
} from '../shared/etims/compliance.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function etimsRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'etims'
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

  return parsed as unknown as T;
}

export interface EtimsSubmissionRow {
  id: string;
  business_id: string;
  branch_id: string;
  receipt_id: string;
  receipt_no: string | null;
  invc_no: number;
  org_invc_no: number | null;
  doc_kind: EtimsSubmissionDocKind;
  rcpt_ty_cd: string;
  mode: string;
  status: EtimsSubmissionStatus;
  attempts: number;
  max_attempts: number;
  next_retry_at: string | null;
  kra_result_cd: string | null;
  kra_result_msg: string | null;
  rejection_reason: string | null;
  cu_invc_no: string | null;
  sdc_id: string | null;
  rcpt_sign: string | null;
  qr_url: string | null;
  is_compliant_tax_invoice: number;
  compliance_label: string;
  sales_date: string;
  period_ym: string;
  taxable_minor: number;
  tax_minor: number;
  total_minor: number;
  tax_rule_version: string | null;
  counterparty_name: string | null;
  counterparty_pin: string | null;
  counterparty_id_no: string | null;
  journal_id: string | null;
  resolution_status: EtimsResolutionStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
  compliance: EtimsComplianceBadgeResult;
}

export interface ReverseInvoiceRow {
  id: string;
  invoice_no: string;
  invoice_type: ReverseInvoiceType;
  tx_date: string;
  supplier_name: string;
  supplier_pin: string | null;
  supplier_id_no: string | null;
  small_supplier_status: SmallSupplierStatus;
  rule_version: string;
  rate_bps: number;
  wht_rate_bps: number;
  taxable_minor: number;
  tax_minor: number;
  wht_minor: number;
  total_minor: number;
  net_payable_minor: number;
  settlement_mode: ReverseSettlementMode;
  tax_verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  submission_status: EtimsSubmissionStatus | null;
  cu_invc_no: string | null;
  compliance_label: string | null;
  journal_id: string | null;
}

export interface EtimsStockMasterSku {
  id: string;
  sku_code: string;
  name: string;
  category: string;
  unit: string;
  sell_price_minor: number;
  cost_price_minor: number;
  tax_ty_cd: string | null;
  item_cls_cd: string | null;
  kra_item_cd: string | null;
  qty: number;
}

export interface EtimsStockMasterRow {
  id: string;
  sku_id: string;
  item_cd: string;
  item_cls_cd: string;
  item_nm: string;
  tax_ty_cd: string;
  dft_prc_minor: number;
  current_qty_milli: number;
  kra_sync_status: EtimsSubmissionStatus;
  last_synced_at: string | null;
}

export interface EtimsStockMovementRow {
  id: string;
  sar_no: number;
  sku_id: string;
  sku_name?: string;
  item_cd: string;
  sar_ty_cd: KraStockMovementCode;
  ocrn_dt: string;
  qty_milli: number;
  unit_cost_minor: number;
  tot_minor: number;
  kra_sync_status: EtimsSubmissionStatus;
  journal_id: string | null;
  note: string | null;
  created_at: string;
}

export interface AdminEtimsRejectionRow {
  id: string;
  business_id: string;
  shop_name: string;
  receipt_id: string;
  receipt_no: string | null;
  invc_no: number;
  doc_kind: string;
  mode: string;
  status: EtimsSubmissionStatus;
  attempts: number;
  max_attempts: number;
  next_retry_at: string | null;
  kra_result_cd: string | null;
  kra_result_msg: string | null;
  rejection_reason: string | null;
  sales_date: string;
  total_minor: number;
  tax_minor: number;
  counterparty_name: string | null;
  counterparty_pin: string | null;
  resolution_status: EtimsResolutionStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  updated_at: string;
}

export const etimsApi = {
  listSubmissions(token: string | null | undefined, opts?: { status?: string; period_ym?: string }) {
    const qs = new URLSearchParams();
    if (opts?.status) qs.set('status', opts.status);
    if (opts?.period_ym) qs.set('period_ym', opts.period_ym);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return etimsRequest<{
      ok: boolean;
      counts: Record<EtimsSubmissionStatus, number>;
      submissions: EtimsSubmissionRow[];
      regulatory_rules: Array<{
        id: string;
        rule_code: string;
        int_value: number;
        text_value: string | null;
        verification_status: string;
        effective_from: string;
        note: string | null;
      }>;
    }>('GET', `/api/v2/etims/submissions${suffix}`, token);
  },

  transitionSubmission(
    token: string | null | undefined,
    id: string,
    payload: {
      action?: 'transmit_oscu';
      to_status?: EtimsSubmissionStatus;
      cu_invc_no?: string;
      kra_result_cd?: string;
      rejection_reason?: string;
    }
  ) {
    return etimsRequest<{ ok: boolean; status?: EtimsSubmissionStatus; to_status?: EtimsSubmissionStatus }>(
      'POST',
      `/api/v2/etims/submissions/${encodeURIComponent(id)}/transition`,
      token,
      payload,
      'etims_tx'
    );
  },

  getReconciliation(token: string | null | undefined, periodYm: string) {
    return etimsRequest<{ ok: boolean; report: EtimsSubmissionLedgerReconciliation }>(
      'GET',
      `/api/v2/etims/reconciliation?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  listReverseInvoices(token: string | null | undefined, periodYm?: string) {
    const qs = periodYm ? `?period_ym=${encodeURIComponent(periodYm)}` : '';
    return etimsRequest<{
      ok: boolean;
      reverse_invoices: ReverseInvoiceRow[];
      tax_categories: Array<{ id: string; code: string; name: string; tax_family: string; verification_status: string }>;
      tax_rates: Array<{ id: string; tax_category_id: string; rule_version: string; rate_bps: number; effective_from: string; verification_status: string }>;
    }>('GET', `/api/v2/etims/reverse-invoices${qs}`, token);
  },

  createReverseInvoice(
    token: string | null | undefined,
    payload: {
      invoice_type: ReverseInvoiceType;
      tx_date: string;
      supplier_name: string;
      supplier_pin?: string;
      supplier_id_no?: string;
      small_supplier_status: SmallSupplierStatus;
      tax_category_id: string;
      wht_category_id?: string;
      tax_inclusive?: boolean;
      settlement_mode: ReverseSettlementMode;
      is_stock_purchase?: boolean;
      note?: string;
      lines: Array<{ item_nm: string; qty: number; unit_price_minor: number; sku_id?: string }>;
    }
  ) {
    return etimsRequest<{
      ok: boolean;
      reverse_invoice_id: string;
      invoice_no: string;
      journal_id: string;
      compliance_label: string;
    }>('POST', '/api/v2/etims/reverse-invoices', token, payload, 'etims_rev');
  },

  getStockMaster(token: string | null | undefined) {
    return etimsRequest<{
      ok: boolean;
      skus: EtimsStockMasterSku[];
      stock_master: EtimsStockMasterRow[];
    }>('GET', '/api/v2/etims/stock-master', token);
  },

  syncStockMaster(token: string | null | undefined, payload?: { sku_ids?: string[]; mark_status?: 'queued' | 'accepted' }) {
    return etimsRequest<{ ok: boolean; synced_count: number; status: string }>(
      'POST',
      '/api/v2/etims/stock-master/sync',
      token,
      payload || {},
      'etims_stk_sync'
    );
  },

  getStockMovements(token: string | null | undefined, periodYm?: string) {
    const qs = periodYm ? `?period_ym=${encodeURIComponent(periodYm)}` : '';
    return etimsRequest<{ ok: boolean; movements: EtimsStockMovementRow[] }>(
      'GET',
      `/api/v2/etims/stock-movements${qs}`,
      token
    );
  },

  recordStockMovement(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      sar_ty_cd: KraStockMovementCode;
      qty: number;
      unit_cost_minor?: number;
      ocrn_dt: string;
      note?: string;
      post_journal?: boolean;
    }
  ) {
    return etimsRequest<{ ok: boolean; movement_id: string; sar_no: number; journal_id: string | null }>(
      'POST',
      '/api/v2/etims/stock-movements',
      token,
      payload,
      'etims_stk_mv'
    );
  },

  listAdminRejections(
    token: string | null | undefined,
    opts?: { status?: string; resolution_status?: string }
  ) {
    const qs = new URLSearchParams();
    if (opts?.status) qs.set('status', opts.status);
    if (opts?.resolution_status) qs.set('resolution_status', opts.resolution_status);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return etimsRequest<{
      ok: boolean;
      rejections: AdminEtimsRejectionRow[];
      summary: Array<{ status: string; resolution_status: string; cnt: number; total_minor: number }>;
    }>('GET', `/api/v2/etims/admin/rejections${suffix}`, token);
  },

  resolveAdminRejection(
    token: string | null | undefined,
    id: string,
    payload: { action: 'resolve' | 'requeue' | 'ignore'; resolution_note: string }
  ) {
    return etimsRequest<{ ok: boolean; submission_id: string; status: string; resolution_status: string }>(
      'POST',
      `/api/v2/etims/admin/rejections/${encodeURIComponent(id)}/resolve`,
      token,
      payload,
      'etims_adm'
    );
  },
};
