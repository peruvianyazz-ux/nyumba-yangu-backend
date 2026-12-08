import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  BillOfMaterialsRecord,
  BomExplosionResult,
  ProductionOrderRecord,
} from '../shared/manufacturing/bomEngine.ts';
import type { OperationsEngineRuleRecord } from '../shared/engineSwitches.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function mfgRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'mfg'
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

export async function listBoms(token?: string | null): Promise<BillOfMaterialsRecord[]> {
  const res = await mfgRequest<{ boms: BillOfMaterialsRecord[] }>(
    'GET',
    '/api/v2/manufacturing/boms',
    token
  );
  return res.boms || [];
}

export async function createBom(
  input: {
    bom_code?: string;
    name: string;
    finished_sku_id: string;
    finished_sku_code: string;
    finished_sku_name: string;
    output_qty: number;
    output_unit?: string;
    components: Array<{
      material_sku_id: string;
      material_sku_code: string;
      material_sku_name: string;
      unit?: string;
      qty_per_batch_milli: number;
      scrap_bps?: number;
      std_unit_cost_minor: number;
    }>;
    operations?: Array<{
      operation_name: string;
      std_hours_milli: number;
      labour_rate_minor_per_hr: number;
      overhead_bps?: number;
    }>;
  },
  token?: string | null
) {
  return mfgRequest('POST', '/api/v2/manufacturing/boms', token, input, 'bom');
}

export async function explodeBom(
  bomId: string,
  qty: number,
  token?: string | null
): Promise<BomExplosionResult> {
  const res = await mfgRequest<{ explosion: BomExplosionResult }>(
    'GET',
    `/api/v2/manufacturing/boms/${encodeURIComponent(bomId)}/explode?qty=${encodeURIComponent(String(qty))}`,
    token
  );
  return res.explosion;
}

export async function listProductionOrders(
  token?: string | null
): Promise<ProductionOrderRecord[]> {
  const res = await mfgRequest<{ production_orders: ProductionOrderRecord[] }>(
    'GET',
    '/api/v2/manufacturing/production-orders',
    token
  );
  return res.production_orders || [];
}

export async function createProductionOrder(
  input: {
    bom_id: string;
    planned_qty: number;
    order_date?: string;
    due_date?: string;
    notes?: string;
  },
  token?: string | null
) {
  return mfgRequest('POST', '/api/v2/manufacturing/production-orders', token, input, 'pro');
}

export async function issueProductionMaterials(
  orderId: string,
  input?: { issue_date?: string },
  token?: string | null
) {
  return mfgRequest(
    'POST',
    `/api/v2/manufacturing/production-orders/${encodeURIComponent(orderId)}/issue-materials`,
    token,
    input || {},
    'piss'
  );
}

export async function recordProductionLabour(
  orderId: string,
  input: {
    staff_name: string;
    operation_name: string;
    actual_hours_milli: number;
    actual_rate_minor: number;
    work_date?: string;
  },
  token?: string | null
) {
  return mfgRequest(
    'POST',
    `/api/v2/manufacturing/production-orders/${encodeURIComponent(orderId)}/record-labour`,
    token,
    input,
    'plab'
  );
}

export async function completeProductionOrder(
  orderId: string,
  input: { produced_qty?: number; scrap_qty?: number; post_variance?: boolean },
  token?: string | null
) {
  return mfgRequest(
    'POST',
    `/api/v2/manufacturing/production-orders/${encodeURIComponent(orderId)}/complete`,
    token,
    input,
    'pcomp'
  );
}

export async function getManufacturingRules(token?: string | null): Promise<{
  rules: OperationsEngineRuleRecord[];
  effective: Record<string, unknown>;
}> {
  return mfgRequest('GET', '/api/v2/manufacturing/rules', token);
}
