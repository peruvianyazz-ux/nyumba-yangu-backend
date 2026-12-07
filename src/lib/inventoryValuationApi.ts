import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  InventoryPolicyAuditRecord,
  InventoryValuationMethod,
  InventoryValuationPolicyRecord,
  LandedCostBasis,
  SkuValuationState,
  StandardCostRuleRecord,
  StockAdjustmentReasonCode,
} from '../shared/inventory/valuation.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function invRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'inv'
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

export interface InventoryPoliciesResponse {
  ok: boolean;
  business_id: string;
  as_of_date: string;
  effective: {
    method: InventoryValuationMethod;
    policy_id: string | null;
    source: string;
  };
  policies: InventoryValuationPolicyRecord[];
  policy_audit: InventoryPolicyAuditRecord[];
  standard_costs: StandardCostRuleRecord[];
}

export interface InventorySkuSummaryRow {
  sku_id: string;
  category: string;
  active_layers: number;
  total_qty: number;
  total_value_minor: number;
}

export interface InventoryMovementRow {
  id: string;
  sku_id: string;
  movement_type: string;
  movement_date: string;
  valuation_method: InventoryValuationMethod;
  qty_delta: number;
  unit_cost_minor: number;
  total_cost_minor: number;
  landed_cost_minor: number;
  variance_minor: number;
  nrv_writedown_minor: number;
  impairment_minor: number;
  lot_or_serial?: string | null;
  reason_code?: string | null;
  reason_note?: string | null;
  reference_id?: string | null;
  journal_id?: string | null;
  created_at: string;
}

export interface InventoryValuationOverviewResponse {
  ok: boolean;
  business_id: string;
  branch_id: string;
  warehouse_id: string;
  as_of_date?: string;
  sku_summaries?: InventorySkuSummaryRow[];
  recent_movements?: InventoryMovementRow[];
  policy?: {
    method: InventoryValuationMethod;
    policy_id: string | null;
    source: string;
  };
  standard_cost?: StandardCostRuleRecord | null;
  valuation?: SkuValuationState;
  movements?: InventoryMovementRow[];
}

export const inventoryValuationApi = {
  getPolicies: (
    token: string | null,
    opts?: { asOfDate?: string; category?: string }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.asOfDate) qs.set('as_of_date', opts.asOfDate);
    if (opts?.category) qs.set('category', opts.category);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return invRequest<InventoryPoliciesResponse>('GET', `/api/v2/inventory/policies${suffix}`, token);
  },

  savePolicy: (
    token: string | null,
    payload: {
      category?: string;
      method: InventoryValuationMethod;
      effective_from: string;
      effective_to?: string | null;
      reason?: string;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    }
  ) =>
    invRequest<{
      ok: boolean;
      business_id: string;
      policy: InventoryValuationPolicyRecord;
      audit: InventoryPolicyAuditRecord;
    }>('POST', '/api/v2/inventory/policies', token, payload, 'inv_pol'),

  saveStandardCost: (
    token: string | null,
    payload: {
      sku_id: string;
      standard_cost_minor: number;
      effective_from: string;
      effective_to?: string | null;
      reason?: string;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    }
  ) =>
    invRequest<{
      ok: boolean;
      business_id: string;
      standard_cost: StandardCostRuleRecord;
    }>('POST', '/api/v2/inventory/standard-costs', token, payload, 'inv_std'),

  getValuation: (
    token: string | null,
    opts?: { skuId?: string; branchId?: string; warehouseId?: string; asOfDate?: string }
  ) => {
    const qs = new URLSearchParams();
    if (opts?.skuId) qs.set('sku_id', opts.skuId);
    if (opts?.branchId) qs.set('branch_id', opts.branchId);
    if (opts?.warehouseId) qs.set('warehouse_id', opts.warehouseId);
    if (opts?.asOfDate) qs.set('as_of_date', opts.asOfDate);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return invRequest<InventoryValuationOverviewResponse>(
      'GET',
      `/api/v2/inventory/valuation${suffix}`,
      token
    );
  },

  postReceipt: (
    token: string | null,
    payload: {
      sku_id: string;
      branch_id?: string;
      warehouse_id?: string;
      receipt_date: string;
      qty: number;
      unit_cost_minor: number;
      landed_addon_minor?: number;
      lot_or_serial?: string;
      batch_no?: string;
      expiry_date?: string;
      credit_account_code?: string;
      memo?: string;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/receipts',
      token,
      payload,
      'inv_rcpt'
    ),

  postIssue: (
    token: string | null,
    payload: {
      sku_id: string;
      branch_id?: string;
      warehouse_id?: string;
      issue_date: string;
      qty: number;
      lot_or_serial?: string;
      layer_id?: string;
      cogs_account_code?: string;
      memo?: string;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/issues',
      token,
      payload,
      'inv_iss'
    ),

  postLandedCosts: (
    token: string | null,
    payload: {
      branch_id?: string;
      warehouse_id?: string;
      allocation_date: string;
      basis: LandedCostBasis;
      freight_minor: number;
      customs_minor: number;
      handling_minor: number;
      memo?: string;
      lines: Array<{
        sku_id: string;
        qty: number;
        base_value_minor: number;
        weight_kg?: number;
      }>;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/landed-costs',
      token,
      payload,
      'inv_lnd'
    ),

  postWriteDown: (
    token: string | null,
    payload: {
      sku_id: string;
      branch_id?: string;
      warehouse_id?: string;
      entry_date: string;
      estimated_selling_price_per_unit_minor: number;
      estimated_costs_to_sell_per_unit_minor?: number;
      reason_note?: string;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/writedowns',
      token,
      payload,
      'inv_nrv'
    ),

  postImpairment: (
    token: string | null,
    payload: {
      sku_id: string;
      branch_id?: string;
      warehouse_id?: string;
      entry_date: string;
      recoverable_amount_minor: number;
      lot_or_serial?: string;
      reason: string;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/impairments',
      token,
      payload,
      'inv_imp'
    ),

  postGitDispatch: (
    token: string | null,
    payload: {
      sku_id: string;
      supplier_name: string;
      shipment_ref?: string;
      dispatch_date: string;
      qty: number;
      unit_cost_minor: number;
      freight_minor?: number;
      customs_minor?: number;
      handling_minor?: number;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/git/dispatch',
      token,
      payload,
      'inv_gitd'
    ),

  postGitReceive: (
    token: string | null,
    payload: {
      git_id: string;
      receive_date: string;
      qty_received: number;
      qty_short?: number;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/git/receive',
      token,
      payload,
      'inv_gitr'
    ),

  postConsignment: (
    token: string | null,
    payload: {
      action:
        | 'OUT_DISPATCH'
        | 'OUT_SALE'
        | 'OUT_RETURN'
        | 'IN_RECEIPT'
        | 'IN_SALE'
        | 'IN_RETURN';
      consignment_id?: string;
      sku_id?: string;
      counterparty_name?: string;
      qty: number;
      agreed_remit_minor?: number;
      entry_date: string;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/consignment',
      token,
      payload,
      'inv_cns'
    ),

  postAdjustment: (
    token: string | null,
    payload: {
      sku_id: string;
      branch_id?: string;
      warehouse_id?: string;
      entry_date: string;
      qty_delta: number;
      unit_cost_minor?: number;
      reason_code: StockAdjustmentReasonCode;
      reason_note: string;
    }
  ) =>
    invRequest<Record<string, unknown>>(
      'POST',
      '/api/v2/inventory/adjustments',
      token,
      payload,
      'inv_adj'
    ),
};
