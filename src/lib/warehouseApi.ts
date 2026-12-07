import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  StockReservationRecord,
  StockReservationRefType,
  StocktakeLineRecord,
  StocktakeSessionRecord,
  StocktakeSessionType,
  StockTransferLineRecord,
  StockTransferOrderRecord,
  WarehouseReorderRuleRecord,
  WarehouseStockProjection,
} from '../shared/warehouse/transfersAndStocktake.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function warehouseRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'wh',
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
    headers['Idempotency-Key'] =
      explicitIdempotencyKey || nextIdempotencyKey(idempotencyPrefix);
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

export interface WarehouseBranchDto {
  id: string;
  code: string;
  name: string;
  is_default: number;
  active: number;
}

export interface WarehouseUnitDto {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  is_default: number;
  active: number;
}

export interface WarehouseSkuDto {
  id: string;
  sku_code: string;
  barcode: string | null;
  name: string;
  category: string;
  unit: string;
  cost_price_minor: number;
  reorder_level: number;
}

export interface WarehouseStockResponse {
  ok: boolean;
  business_id: string;
  branches: WarehouseBranchDto[];
  warehouses: WarehouseUnitDto[];
  skus: WarehouseSkuDto[];
  stock: WarehouseStockProjection[];
  reorder_rules: WarehouseReorderRuleRecord[];
  reservations: StockReservationRecord[];
}

export type StockTransferOrderWithLines = StockTransferOrderRecord & {
  lines: StockTransferLineRecord[];
};

export type StocktakeSessionWithLines = StocktakeSessionRecord & {
  blind_count: boolean;
  lines: StocktakeLineRecord[];
};

export async function fetchWarehouseStock(
  token?: string | null,
  filters?: { branch_id?: string; warehouse_id?: string }
): Promise<WarehouseStockResponse> {
  const qs = new URLSearchParams();
  if (filters?.branch_id) qs.set('branch_id', filters.branch_id);
  if (filters?.warehouse_id) qs.set('warehouse_id', filters.warehouse_id);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return warehouseRequest<WarehouseStockResponse>(
    'GET',
    `/api/v2/warehouse/stock${suffix}`,
    token
  );
}

export async function saveWarehouseUnit(
  input: {
    id?: string;
    branch_id: string;
    code: string;
    name: string;
    is_default?: boolean;
  },
  token?: string | null
): Promise<WarehouseUnitDto> {
  const res = await warehouseRequest<{ ok: boolean; warehouse: WarehouseUnitDto }>(
    'POST',
    '/api/v2/warehouse/warehouses',
    token,
    input,
    'wh_unit'
  );
  return res.warehouse;
}

export async function upsertReorderRule(
  input: {
    branch_id: string;
    warehouse_id: string;
    sku_id: string;
    min_qty: number;
    reorder_point: number;
    reorder_qty: number;
    max_qty?: number | null;
    preferred_supplier?: string;
    lead_time_days?: number;
    effective_from: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    note?: string;
  },
  token?: string | null
): Promise<WarehouseReorderRuleRecord> {
  const res = await warehouseRequest<{ ok: boolean; rule: WarehouseReorderRuleRecord }>(
    'POST',
    '/api/v2/warehouse/reorder-rules',
    token,
    input,
    'wh_rule'
  );
  return res.rule;
}

export async function mutateReservation(
  input:
    | {
        action: 'RESERVE';
        branch_id: string;
        warehouse_id: string;
        sku_id: string;
        qty: number;
        reference_type: StockReservationRefType;
        reference_id: string;
        expires_at?: string;
        note?: string;
      }
    | {
        action: 'RELEASE' | 'FULFILL';
        reservation_id: string;
        qty?: number;
      },
  token?: string | null
): Promise<{ reservation: StockReservationRecord; available_after?: number }> {
  return warehouseRequest(
    'POST',
    '/api/v2/warehouse/reservations',
    token,
    input,
    'wh_resv'
  );
}

export async function fetchTransferOrders(
  token?: string | null,
  status?: string
): Promise<StockTransferOrderWithLines[]> {
  const suffix = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await warehouseRequest<{
    ok: boolean;
    transfers: StockTransferOrderWithLines[];
  }>('GET', `/api/v2/warehouse/transfers${suffix}`, token);
  return res.transfers || [];
}

export async function createTransferOrder(
  input: {
    transfer_no?: string;
    from_branch_id: string;
    from_warehouse_id: string;
    to_branch_id: string;
    to_warehouse_id: string;
    transfer_date?: string;
    expected_arrival_date?: string;
    reserve_stock?: boolean;
    notes?: string;
    lines: Array<{
      sku_id: string;
      qty_requested: number;
      lot_or_serial?: string;
      expiry_date?: string;
    }>;
  },
  token?: string | null
): Promise<StockTransferOrderWithLines> {
  const res = await warehouseRequest<{
    ok: boolean;
    transfer: StockTransferOrderWithLines;
  }>('POST', '/api/v2/warehouse/transfers', token, input, 'wh_trf');
  return res.transfer;
}

export async function dispatchTransferOrder(
  transferId: string,
  dispatchDate?: string,
  token?: string | null
): Promise<{ ok: boolean; status: string; journal_id: string; total_cost_minor: number }> {
  return warehouseRequest(
    'POST',
    `/api/v2/warehouse/transfers/${encodeURIComponent(transferId)}/dispatch`,
    token,
    { dispatch_date: dispatchDate },
    'wh_trf_disp'
  );
}

export async function receiveTransferOrder(
  transferId: string,
  input: {
    receive_date?: string;
    lines: Array<{
      line_id: string;
      qty_received: number;
      qty_short?: number;
    }>;
  },
  token?: string | null
): Promise<{
  ok: boolean;
  status: string;
  received_value_minor: number;
  shortage_loss_minor: number;
  journal_ids: string[];
}> {
  return warehouseRequest(
    'POST',
    `/api/v2/warehouse/transfers/${encodeURIComponent(transferId)}/receive`,
    token,
    input,
    'wh_trf_rcv'
  );
}

export async function fetchStocktakeSessions(
  token?: string | null
): Promise<StocktakeSessionWithLines[]> {
  const res = await warehouseRequest<{
    ok: boolean;
    sessions: StocktakeSessionWithLines[];
  }>('GET', '/api/v2/warehouse/stocktakes', token);
  return res.sessions || [];
}

export async function createStocktakeSession(
  input: {
    branch_id: string;
    warehouse_id: string;
    session_type: StocktakeSessionType;
    blind_count?: boolean;
    count_date?: string;
    sku_ids?: string[];
    notes?: string;
  },
  token?: string | null
): Promise<StocktakeSessionWithLines> {
  const res = await warehouseRequest<{
    ok: boolean;
    session: StocktakeSessionWithLines;
  }>('POST', '/api/v2/warehouse/stocktakes', token, input, 'wh_stk');
  return res.session;
}

export async function submitStocktakeCounts(
  sessionId: string,
  counts: Array<{
    sku_id?: string;
    barcode?: string;
    counted_qty: number;
    mode?: 'SET' | 'INCREMENT';
    reason_code?: string;
    reason_note?: string;
    offline_count_uuid?: string;
    counted_at?: string;
  }>,
  token?: string | null,
  explicitIdempotencyKey?: string
): Promise<{ ok: boolean; accepted_count: number; lines: StocktakeLineRecord[] }> {
  return warehouseRequest(
    'POST',
    `/api/v2/warehouse/stocktakes/${encodeURIComponent(sessionId)}/counts`,
    token,
    { counts },
    'wh_stk_cnt',
    explicitIdempotencyKey
  );
}

export async function submitStocktakeForReview(
  sessionId: string,
  token?: string | null
): Promise<{ ok: boolean; status: string; approval_id: string }> {
  return warehouseRequest(
    'POST',
    `/api/v2/warehouse/stocktakes/${encodeURIComponent(sessionId)}/submit-review`,
    token,
    {},
    'wh_stk_rev'
  );
}

export async function approveStocktakeSession(
  sessionId: string,
  input: {
    decision: 'APPROVE' | 'REJECT';
    note?: string;
    allow_owner_override?: boolean;
  },
  token?: string | null
): Promise<{ ok: boolean; status: string }> {
  return warehouseRequest(
    'POST',
    `/api/v2/warehouse/stocktakes/${encodeURIComponent(sessionId)}/approve`,
    token,
    input,
    'wh_stk_apr'
  );
}

export async function postStocktakeAdjustments(
  sessionId: string,
  token?: string | null
): Promise<{
  ok: boolean;
  status: string;
  adjusted_skus: number;
  total_gain_minor: number;
  total_loss_minor: number;
  journal_ids: string[];
}> {
  return warehouseRequest(
    'POST',
    `/api/v2/warehouse/stocktakes/${encodeURIComponent(sessionId)}/post`,
    token,
    {},
    'wh_stk_post'
  );
}
