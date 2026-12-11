import { v2Request } from './v2Fetch.ts';
import type {
  InventoryScienceDatasetPayload,
  InventorySciencePolicyBundle,
  InventoryScienceRuleKey,
  InventoryScienceRuleRecord,
  InventoryScienceSkuMetric,
  ScienceDraftPoPlan,
} from '../shared/inventoryScience/types.ts';
import type { PurchaseOrderRecord } from '../shared/procurement/types.ts';

async function scienceRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'sci'
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix,
  });
}

export async function getInventoryScienceRules(
  token?: string | null,
  opts?: { branch_id?: string; as_of_date?: string }
): Promise<{ rules: InventoryScienceRuleRecord[]; policy: InventorySciencePolicyBundle }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return scienceRequest('GET', `/api/v2/inventory-science/rules${q}`, token);
}

export async function upsertInventoryScienceRule(
  input: {
    rule_key: InventoryScienceRuleKey;
    value_int: number;
    branch_id?: string;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    note?: string;
  },
  token?: string | null
): Promise<{ rules: InventoryScienceRuleRecord[]; policy: InventorySciencePolicyBundle }> {
  return scienceRequest('POST', '/api/v2/inventory-science/rules', token, input, 'isr_rule');
}

export async function fetchInventoryScienceInputs(
  token?: string | null,
  opts?: {
    branch_id?: string;
    warehouse_id?: string;
    as_of_date?: string;
    from_date?: string;
    window_days?: number;
  }
): Promise<{
  dataset: InventoryScienceDatasetPayload;
  rules: InventoryScienceRuleRecord[];
}> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.warehouse_id) qs.set('warehouse_id', opts.warehouse_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  if (opts?.from_date) qs.set('from_date', opts.from_date);
  if (opts?.window_days) qs.set('window_days', String(opts.window_days));
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return scienceRequest('GET', `/api/v2/inventory-science/inputs${q}`, token);
}

export async function listInventoryScienceSnapshots(
  token?: string | null,
  opts?: { branch_id?: string; warehouse_id?: string }
): Promise<InventoryScienceSkuMetric[]> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.warehouse_id) qs.set('warehouse_id', opts.warehouse_id);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  const res = await scienceRequest<{ snapshots: InventoryScienceSkuMetric[] }>(
    'GET',
    `/api/v2/inventory-science/snapshots${q}`,
    token
  );
  return res.snapshots || [];
}

export async function saveInventoryScienceSnapshots(
  input: {
    branch_id?: string;
    warehouse_id?: string;
    metrics: InventoryScienceSkuMetric[];
  },
  token?: string | null
): Promise<{ saved_count: number; updated_at: string }> {
  return scienceRequest('POST', '/api/v2/inventory-science/snapshots', token, input, 'iss_save');
}

export async function createDraftPosFromInventoryScience(
  input: {
    branch_id?: string;
    warehouse_id?: string;
    as_of_date?: string;
    sku_ids?: string[];
    plans?: ScienceDraftPoPlan[];
  },
  token?: string | null
): Promise<{ drafted_count: number; purchase_orders: PurchaseOrderRecord[] }> {
  return scienceRequest(
    'POST',
    '/api/v2/inventory-science/draft-pos',
    token,
    input,
    'sci_draft_po'
  );
}
