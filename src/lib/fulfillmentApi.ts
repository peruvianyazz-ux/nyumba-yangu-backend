import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  DeliveryNoteRecord,
  DispatchEventType,
  PackListRecord,
  PickListRecord,
  PickSourceType,
} from '../shared/fulfillment/engine.ts';
import type { OperationsEngineRuleRecord } from '../shared/engineSwitches.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function fulRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'ful'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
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
    throw new ApiHttpError(
      res.status,
      errObj?.message || `Request failed (${res.status})`,
      errObj?.code
    );
  }
  return parsed as unknown as T;
}

export async function listPickLists(token?: string | null): Promise<PickListRecord[]> {
  const res = await fulRequest<{ pick_lists: PickListRecord[] }>(
    'GET',
    '/api/v2/fulfillment/pick-lists',
    token
  );
  return res.pick_lists || [];
}

export async function createPickList(
  input: {
    source_type?: PickSourceType;
    source_id?: string;
    customer_name?: string;
    assigned_to?: string;
    pick_date?: string;
    notes?: string;
    lines: Array<{
      sku_id: string;
      sku_code: string;
      sku_name: string;
      requested_qty: number;
      bin_location?: string;
      unit?: string;
    }>;
  },
  token?: string | null
) {
  return fulRequest('POST', '/api/v2/fulfillment/pick-lists', token, input, 'pkl');
}

export async function confirmPickList(
  pickListId: string,
  lines: Array<{ line_id: string; picked_qty: number }>,
  token?: string | null
) {
  return fulRequest(
    'POST',
    `/api/v2/fulfillment/pick-lists/${encodeURIComponent(pickListId)}/confirm`,
    token,
    { lines },
    'pkc'
  );
}

export async function listPackLists(token?: string | null): Promise<PackListRecord[]> {
  const res = await fulRequest<{ pack_lists: PackListRecord[] }>(
    'GET',
    '/api/v2/fulfillment/pack-lists',
    token
  );
  return res.pack_lists || [];
}

export async function createPackList(
  input: {
    pick_list_id: string;
    package_count?: number;
    notes?: string;
    mark_packed?: boolean;
  },
  token?: string | null
) {
  return fulRequest('POST', '/api/v2/fulfillment/pack-lists', token, input, 'pck');
}

export async function listDeliveryNotes(token?: string | null): Promise<DeliveryNoteRecord[]> {
  const res = await fulRequest<{ delivery_notes: DeliveryNoteRecord[] }>(
    'GET',
    '/api/v2/fulfillment/delivery-notes',
    token
  );
  return res.delivery_notes || [];
}

export async function createDeliveryNote(
  input: {
    pick_list_id?: string;
    pack_list_id?: string;
    recipient_name: string;
    recipient_phone?: string;
    delivery_address?: string;
    carrier_name?: string;
    driver_name?: string;
    vehicle_reg?: string;
    dispatch_date?: string;
    expected_delivery_date?: string;
    lines?: Array<{
      sku_id: string;
      sku_code: string;
      sku_name: string;
      unit?: string;
      qty_dispatched: number;
    }>;
  },
  token?: string | null
) {
  return fulRequest('POST', '/api/v2/fulfillment/delivery-notes', token, input, 'dn');
}

export async function dispatchDeliveryNote(
  dnId: string,
  input: { driver_name?: string; vehicle_reg?: string; notes?: string },
  token?: string | null
) {
  return fulRequest(
    'POST',
    `/api/v2/fulfillment/delivery-notes/${encodeURIComponent(dnId)}/dispatch`,
    token,
    input,
    'dndisp'
  );
}

export async function trackDeliveryNoteEvent(
  dnId: string,
  input: {
    event_type: DispatchEventType;
    location_name?: string;
    signed_by?: string;
    notes?: string;
  },
  token?: string | null
) {
  return fulRequest(
    'POST',
    `/api/v2/fulfillment/delivery-notes/${encodeURIComponent(dnId)}/track`,
    token,
    input,
    'dntrk'
  );
}

export async function getFulfillmentRules(token?: string | null): Promise<{
  rules: OperationsEngineRuleRecord[];
  effective: Record<string, unknown>;
}> {
  return fulRequest('GET', '/api/v2/fulfillment/rules', token);
}
