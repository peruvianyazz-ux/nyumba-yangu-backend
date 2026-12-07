import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  JurisdictionRow,
  ProductTaxClassificationRow,
  StoredTransactionTaxRecord,
  TaxAdjustmentKind,
  TaxCalculationMethod,
  TaxCategoryRow,
  TaxDirection,
  TaxDocType,
  TaxDocumentCalculationResult,
  TaxExceptionReport,
  TaxExemptionRow,
  TaxExemptionType,
  TaxFamily,
  TaxLineInput,
  TaxRateRow,
  TaxReconciliationReport,
  TaxSupplyType,
  TaxVerificationStatus,
  VatReturnBoxSummary,
} from '../shared/tax/engine.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function taxRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'tax'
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

export interface TaxSkuSummary {
  id: string;
  sku_code: string;
  name: string;
  category: string;
  unit: string;
  sell_price_minor: number;
  tax_ty_cd: string | null;
  item_cls_cd: string | null;
}

export interface StoredVatReturnRow {
  id: string;
  business_id: string;
  branch_id: string;
  jurisdiction_id: string;
  period_ym: string;
  start_date: string;
  end_date: string;
  standard_output_taxable_minor: number;
  standard_output_vat_minor: number;
  zero_rated_sales_minor: number;
  exempt_sales_minor: number;
  non_vat_sales_minor: number;
  credit_note_tax_adj_minor: number;
  debit_note_tax_adj_minor: number;
  input_vat_claimable_minor: number;
  input_vat_non_claimable_minor: number;
  whvat_credit_minor: number;
  excise_total_minor: number;
  wht_total_minor: number;
  turnover_tax_minor: number;
  corp_tax_estimate_minor: number;
  net_vat_payable_minor: number;
  net_vat_credit_carryforward_minor: number;
  status: 'DRAFT' | 'REVIEWED' | 'FILED' | 'POSTED';
  journal_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoredTaxReconRunRow {
  id: string;
  period_ym: string;
  matched_count: number;
  ledger_only_count: number;
  etims_only_count: number;
  mismatch_count: number;
  failed_etims_count: number;
  ledger_output_vat_minor: number;
  etims_output_vat_minor: number;
  variance_minor: number;
  created_at: string;
}

export interface TaxOverviewResponse {
  ok: boolean;
  business_id: string;
  period_ym: string;
  jurisdictions: JurisdictionRow[];
  tax_categories: TaxCategoryRow[];
  tax_rates: TaxRateRow[];
  product_classifications: ProductTaxClassificationRow[];
  exemptions: TaxExemptionRow[];
  skus: TaxSkuSummary[];
  vat_preview: VatReturnBoxSummary;
  vat_returns: StoredVatReturnRow[];
  reconciliation_runs: StoredTaxReconRunRow[];
  recent_transactions: StoredTransactionTaxRecord[];
}

export const taxApi = {
  getOverview(token: string, periodYm: string) {
    return taxRequest<TaxOverviewResponse>(
      'GET',
      `/api/v2/tax/overview?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  upsertJurisdiction(
    token: string,
    body: {
      id?: string;
      code: string;
      name: string;
      country_code?: string;
      currency?: string;
      effective_from: string;
      effective_to?: string | null;
      verification_status?: TaxVerificationStatus;
      note?: string;
    }
  ) {
    return taxRequest<{ ok: boolean; jurisdiction_id: string }>(
      'POST',
      '/api/v2/tax/jurisdictions',
      token,
      body,
      'tax_jur'
    );
  },

  upsertCategory(
    token: string,
    body: {
      id?: string;
      jurisdiction_id: string;
      code: string;
      name: string;
      tax_family: TaxFamily;
      supply_type: TaxSupplyType;
      kra_tax_ty_cd: 'A' | 'B' | 'C' | 'D' | 'E';
      is_input_claimable?: boolean;
      verification_status?: TaxVerificationStatus;
      note?: string;
    }
  ) {
    return taxRequest<{ ok: boolean; tax_category_id: string }>(
      'POST',
      '/api/v2/tax/categories',
      token,
      body,
      'tax_cat'
    );
  },

  upsertRate(
    token: string,
    body: {
      id?: string;
      jurisdiction_id: string;
      tax_category_id: string;
      rule_version?: string;
      rate_bps: number;
      specific_minor_per_unit?: number;
      calculation_method?: TaxCalculationMethod;
      compound_on_excise?: boolean;
      effective_from: string;
      effective_to?: string | null;
      verification_status?: TaxVerificationStatus;
      note?: string;
    }
  ) {
    return taxRequest<{ ok: boolean; tax_rate_id: string; rule_version: string }>(
      'POST',
      '/api/v2/tax/rates',
      token,
      body,
      'tax_rate'
    );
  },

  upsertClassification(
    token: string,
    body: {
      branch_id?: string;
      sku_id: string;
      jurisdiction_id: string;
      tax_category_id: string;
      excise_category_id?: string | null;
      wht_category_id?: string | null;
      hs_code?: string;
      tax_inclusive?: boolean;
      effective_from: string;
      effective_to?: string | null;
      verification_status?: TaxVerificationStatus;
      note?: string;
    }
  ) {
    return taxRequest<{ ok: boolean; classification_id: string; sku_id: string }>(
      'POST',
      '/api/v2/tax/classifications',
      token,
      body,
      'tax_cls'
    );
  },

  upsertExemption(
    token: string,
    body: {
      id?: string;
      branch_id?: string;
      jurisdiction_id: string;
      exemption_type: TaxExemptionType;
      subject_id: string;
      tax_category_id?: string | null;
      certificate_ref?: string;
      exemption_rate_bps?: number;
      effective_from: string;
      effective_to?: string | null;
      verification_status?: TaxVerificationStatus;
      note?: string;
    }
  ) {
    return taxRequest<{ ok: boolean; exemption_id: string }>(
      'POST',
      '/api/v2/tax/exemptions',
      token,
      body,
      'tax_ex'
    );
  },

  calculateAndRecord(
    token: string,
    body: {
      branch_id?: string;
      tx_date: string;
      direction: TaxDirection;
      doc_type?: TaxDocType;
      adjustment_kind?: TaxAdjustmentKind;
      source_type?: string;
      source_id?: string;
      reference_source_id?: string;
      counterparty_id?: string;
      counterparty_pin?: string;
      etims_invc_no?: string;
      certificate_ref?: string;
      counterpart_account_code?: string;
      apply_wht?: boolean;
      apply_whvat?: boolean;
      commit?: boolean;
      post_journal?: boolean;
      lines: TaxLineInput[];
    }
  ) {
    return taxRequest<{
      ok: boolean;
      committed: boolean;
      source_id?: string;
      record_ids?: string[];
      journal_id?: string | null;
      calculation: TaxDocumentCalculationResult;
    }>('POST', '/api/v2/tax/calculate', token, body, 'tax_calc');
  },

  getTransactions(token: string, periodYm?: string) {
    const q = periodYm ? `?period_ym=${encodeURIComponent(periodYm)}` : '';
    return taxRequest<{ ok: boolean; transactions: StoredTransactionTaxRecord[] }>(
      'GET',
      `/api/v2/tax/transactions${q}`,
      token
    );
  },

  prepareVatReturn(
    token: string,
    body: {
      period_ym: string;
      jurisdiction_id?: string;
      prior_credit_carryforward_minor?: number;
      corp_tax_estimate_minor?: number;
      status?: 'DRAFT' | 'REVIEWED' | 'FILED';
    }
  ) {
    return taxRequest<{
      ok: boolean;
      vat_return_id: string;
      summary: VatReturnBoxSummary;
    }>('POST', '/api/v2/tax/vat-returns/prepare', token, body, 'vat_prep');
  },

  postVatReturn(token: string, vatReturnId: string, body?: { entry_date?: string }) {
    return taxRequest<{ ok: boolean; vat_return_id: string; journal_id: string }>(
      'POST',
      `/api/v2/tax/vat-returns/${encodeURIComponent(vatReturnId)}/post`,
      token,
      body || {},
      'vat_post'
    );
  },

  getReconciliation(token: string, periodYm: string) {
    return taxRequest<{ ok: boolean; report: TaxReconciliationReport }>(
      'GET',
      `/api/v2/tax/reconciliation?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  saveReconciliation(token: string, periodYm: string) {
    return taxRequest<{ ok: boolean; run_id: string; report: TaxReconciliationReport }>(
      'POST',
      '/api/v2/tax/reconciliation',
      token,
      { period_ym: periodYm },
      'tax_recon'
    );
  },

  getExceptions(token: string, periodYm: string, asOfDate?: string) {
    const q = new URLSearchParams({ period_ym: periodYm });
    if (asOfDate) q.set('as_of_date', asOfDate);
    return taxRequest<{ ok: boolean; report: TaxExceptionReport }>(
      'GET',
      `/api/v2/tax/exceptions?${q.toString()}`,
      token
    );
  },

  estimateTax(
    token: string,
    body: {
      tax_family: 'TOT' | 'CORP_TAX';
      as_of_date: string;
      gross_turnover_minor?: number;
      exempt_turnover_minor?: number;
      accounting_profit_minor?: number;
      non_deductible_expenses_minor?: number;
      capital_allowances_minor?: number;
      tax_loss_brought_forward_minor?: number;
      installment_tax_paid_minor?: number;
      post_journal?: boolean;
    }
  ) {
    return taxRequest<{
      ok: boolean;
      tax_family: 'TOT' | 'CORP_TAX';
      estimate: Record<string, unknown>;
      journal_id: string | null;
    }>('POST', '/api/v2/tax/estimates', token, body, 'tax_est');
  },
};
