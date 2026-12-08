import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  GoodsReceivedNoteRecord,
  GrnLineInput,
  ProcurementPolicyBundle,
  ProcurementRuleKey,
  ProcurementRuleRecord,
  PurchaseOrderLineInput,
  PurchaseOrderRecord,
  PurchaseRequisitionLineInput,
  PurchaseRequisitionRecord,
  ReorderDraftPoPlan,
  SupplierPriceComparisonRow,
  SupplierPriceHistoryRecord,
  SupplierScoreSnapshot,
  ThreeWayMatchBillLineInput,
  ThreeWayMatchRecord,
} from '../shared/procurement/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function procRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'proc',
  explicitIdempotencyKey?: string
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
    headers['Idempotency-Key'] = explicitIdempotencyKey || nextIdempotencyKey(idempotencyPrefix);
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

export async function getProcurementRules(
  token?: string | null,
  branchId?: string
): Promise<{ rules: ProcurementRuleRecord[]; policy: ProcurementPolicyBundle }> {
  const q = branchId ? `?branch_id=${encodeURIComponent(branchId)}` : '';
  return procRequest('GET', `/api/v2/procurement/rules${q}`, token);
}

export async function upsertProcurementRule(
  input: {
    rule_key: ProcurementRuleKey;
    value_int: number;
    branch_id?: string;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    note?: string;
  },
  token?: string | null
): Promise<{ rules: ProcurementRuleRecord[]; policy: ProcurementPolicyBundle }> {
  return procRequest('POST', '/api/v2/procurement/rules', token, input, 'pr_rule');
}

export async function listPurchaseRequisitions(
  token?: string | null,
  status?: string
): Promise<PurchaseRequisitionRecord[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await procRequest<{ requisitions: PurchaseRequisitionRecord[] }>(
    'GET',
    `/api/v2/procurement/requisitions${q}`,
    token
  );
  return res.requisitions || [];
}

export async function createPurchaseRequisition(
  input: {
    branch_id?: string;
    warehouse_id?: string;
    req_date?: string;
    needed_by_date?: string;
    department?: string;
    preferred_supplier_id?: string;
    submit_immediately?: boolean;
    notes?: string;
    lines: PurchaseRequisitionLineInput[];
  },
  token?: string | null
): Promise<PurchaseRequisitionRecord> {
  const res = await procRequest<{ requisition: PurchaseRequisitionRecord }>(
    'POST',
    '/api/v2/procurement/requisitions',
    token,
    input,
    'prq'
  );
  return res.requisition;
}

export async function decidePurchaseRequisition(
  id: string,
  input: {
    decision: 'SUBMIT' | 'APPROVE' | 'REJECT';
    reason?: string;
    allow_owner_override?: boolean;
  },
  token?: string | null
): Promise<PurchaseRequisitionRecord> {
  const res = await procRequest<{ requisition: PurchaseRequisitionRecord }>(
    'POST',
    `/api/v2/procurement/requisitions/${encodeURIComponent(id)}/decide`,
    token,
    input,
    'prq_dec'
  );
  return res.requisition;
}

export async function convertRequisitionToPo(
  id: string,
  input: {
    supplier_id?: string;
    po_date?: string;
    expected_delivery_date?: string;
    default_tax_ty_cd?: string;
    notes?: string;
  },
  token?: string | null
): Promise<PurchaseOrderRecord> {
  const res = await procRequest<{ purchase_order: PurchaseOrderRecord }>(
    'POST',
    `/api/v2/procurement/requisitions/${encodeURIComponent(id)}/convert-to-po`,
    token,
    input,
    'prq_po'
  );
  return res.purchase_order;
}

export async function listPurchaseOrders(
  token?: string | null,
  status?: string
): Promise<PurchaseOrderRecord[]> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await procRequest<{ purchase_orders: PurchaseOrderRecord[] }>(
    'GET',
    `/api/v2/procurement/purchase-orders${q}`,
    token
  );
  return res.purchase_orders || [];
}

export async function createPurchaseOrder(
  input: {
    supplier_id: string;
    supplier_name?: string;
    branch_id?: string;
    warehouse_id?: string;
    po_date?: string;
    expected_delivery_date?: string;
    notes?: string;
    lines: PurchaseOrderLineInput[];
  },
  token?: string | null
): Promise<PurchaseOrderRecord> {
  const res = await procRequest<{ purchase_order: PurchaseOrderRecord }>(
    'POST',
    '/api/v2/procurement/purchase-orders',
    token,
    input,
    'po'
  );
  return res.purchase_order;
}

export async function submitPurchaseOrder(
  id: string,
  token?: string | null
): Promise<PurchaseOrderRecord> {
  const res = await procRequest<{ purchase_order: PurchaseOrderRecord }>(
    'POST',
    `/api/v2/procurement/purchase-orders/${encodeURIComponent(id)}/submit`,
    token,
    {},
    'po_sub'
  );
  return res.purchase_order;
}

export async function approvePurchaseOrder(
  id: string,
  input: {
    decision: 'APPROVE' | 'REJECT';
    allow_owner_override?: boolean;
  },
  token?: string | null
): Promise<PurchaseOrderRecord> {
  const res = await procRequest<{ purchase_order: PurchaseOrderRecord }>(
    'POST',
    `/api/v2/procurement/purchase-orders/${encodeURIComponent(id)}/approve`,
    token,
    input,
    'po_apr'
  );
  return res.purchase_order;
}

export async function issuePurchaseOrder(
  id: string,
  token?: string | null
): Promise<PurchaseOrderRecord> {
  const res = await procRequest<{ purchase_order: PurchaseOrderRecord }>(
    'POST',
    `/api/v2/procurement/purchase-orders/${encodeURIComponent(id)}/issue`,
    token,
    {},
    'po_iss'
  );
  return res.purchase_order;
}

export async function cancelPurchaseOrder(
  id: string,
  token?: string | null
): Promise<PurchaseOrderRecord> {
  const res = await procRequest<{ purchase_order: PurchaseOrderRecord }>(
    'POST',
    `/api/v2/procurement/purchase-orders/${encodeURIComponent(id)}/cancel`,
    token,
    {},
    'po_can'
  );
  return res.purchase_order;
}

export async function listGrns(
  token?: string | null,
  poId?: string
): Promise<GoodsReceivedNoteRecord[]> {
  const q = poId ? `?po_id=${encodeURIComponent(poId)}` : '';
  const res = await procRequest<{ grns: GoodsReceivedNoteRecord[] }>(
    'GET',
    `/api/v2/procurement/grns${q}`,
    token
  );
  return res.grns || [];
}

export async function createGrn(
  input: {
    po_id: string;
    received_date?: string;
    delivery_note_ref?: string;
    notes?: string;
    lines: GrnLineInput[];
  },
  token?: string | null
): Promise<{ grn: GoodsReceivedNoteRecord; po_status: string; journal_id: string }> {
  return procRequest('POST', '/api/v2/procurement/grns', token, input, 'grn');
}

export async function listThreeWayMatches(
  token?: string | null,
  poId?: string
): Promise<ThreeWayMatchRecord[]> {
  const q = poId ? `?po_id=${encodeURIComponent(poId)}` : '';
  const res = await procRequest<{ matches: ThreeWayMatchRecord[] }>(
    'GET',
    `/api/v2/procurement/three-way-match${q}`,
    token
  );
  return res.matches || [];
}

export async function postThreeWayMatch(
  input: {
    po_id: string;
    bill_no: string;
    bill_id?: string;
    match_date?: string;
    due_date?: string;
    allow_override?: boolean;
    variance_reason?: string;
    bill_lines: ThreeWayMatchBillLineInput[];
  },
  token?: string | null
): Promise<{
  posted: boolean;
  match: ThreeWayMatchRecord;
  bill_id?: string;
  journal_id?: string;
}> {
  return procRequest('POST', '/api/v2/procurement/three-way-match', token, input, '3way');
}

export async function listSupplierScores(
  token?: string | null
): Promise<SupplierScoreSnapshot[]> {
  const res = await procRequest<{ scores: SupplierScoreSnapshot[] }>(
    'GET',
    '/api/v2/procurement/suppliers/scores',
    token
  );
  return res.scores || [];
}

export async function recomputeSupplierScores(
  token?: string | null
): Promise<SupplierScoreSnapshot[]> {
  const res = await procRequest<{ scores: SupplierScoreSnapshot[] }>(
    'POST',
    '/api/v2/procurement/suppliers/scores/recompute',
    token,
    {},
    'supscore'
  );
  return res.scores || [];
}

export async function listSupplierPrices(
  token?: string | null,
  skuId?: string
): Promise<{ history: SupplierPriceHistoryRecord[]; comparisons: SupplierPriceComparisonRow[] }> {
  const q = skuId ? `?sku_id=${encodeURIComponent(skuId)}` : '';
  return procRequest('GET', `/api/v2/procurement/prices${q}`, token);
}

export async function recordSupplierQuote(
  input: {
    supplier_id: string;
    supplier_name?: string;
    sku_id: string;
    item_name: string;
    unit_cost_minor: number;
    effective_date?: string;
    lead_time_days?: number;
    min_order_qty?: number;
    quote_ref?: string;
    notes?: string;
  },
  token?: string | null
): Promise<SupplierPriceHistoryRecord> {
  const res = await procRequest<{ price_entry: SupplierPriceHistoryRecord }>(
    'POST',
    '/api/v2/procurement/prices',
    token,
    input,
    'quote'
  );
  return res.price_entry;
}

export async function previewReorderDrafts(
  token?: string | null,
  branchId?: string,
  warehouseId?: string
): Promise<ReorderDraftPoPlan[]> {
  const params = new URLSearchParams();
  if (branchId) params.set('branch_id', branchId);
  if (warehouseId) params.set('warehouse_id', warehouseId);
  const q = params.toString() ? `?${params.toString()}` : '';
  const res = await procRequest<{ plans: ReorderDraftPoPlan[] }>(
    'GET',
    `/api/v2/procurement/reorder-drafts${q}`,
    token
  );
  return res.plans || [];
}

export async function generateReorderDraftPos(
  input: { branch_id?: string; warehouse_id?: string; as_of_date?: string },
  token?: string | null
): Promise<{ drafted_count: number; purchase_orders: PurchaseOrderRecord[] }> {
  return procRequest('POST', '/api/v2/procurement/reorder-drafts', token, input, 'rdr_po');
}
