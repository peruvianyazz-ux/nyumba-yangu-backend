import { getStoredToken, resolveApiUrl } from './api.ts';
import type { ProductionCostVarianceRecord, ProductionOrderRecord } from '../shared/manufacturing/bomEngine.ts';
import type { ProjectRecord } from '../shared/projects/projectEngine.ts';
import type {
  FabricRollSellMode,
  FurnitureCustomOrderRecord,
  FurnitureStage,
  FurnitureStageLogRecord,
  HlkfPaymentMethod,
  HlkfPolicyRuleKey,
  HlkfPolicyRuleRecord,
  HomeKitchenFurnitureReport,
  KitchenBreakageLogRecord,
  KitchenBreakageReason,
  KitchenBreakageResolution,
  KitchenSetDefinitionRecord,
  LinenBeddingSetRecord,
  LinenCustomOrderCategory,
  LinenCustomOrderRecord,
  LinenCustomOrderStatus,
  LinenCutLogRecord,
  LinenFabricRollRecord,
} from '../shared/homeKitchenFurniture/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function hlkfRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'hlkf'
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
        ? (parsed.error as { message?: string })
        : null;
    const message =
      errObj?.message ||
      (typeof parsed.error === 'string' ? parsed.error : '') ||
      `Request failed (${res.status})`;
    throw new Error(message);
  }
  return parsed as T;
}

export interface HomeKitchenFurnitureBootstrapResponse {
  ok: boolean;
  business_id: string;
  policies: HlkfPolicyRuleRecord[];
  rolls: LinenFabricRollRecord[];
  cut_logs: LinenCutLogRecord[];
  bedding_sets: LinenBeddingSetRecord[];
  linen_orders: LinenCustomOrderRecord[];
  kitchen_sets: KitchenSetDefinitionRecord[];
  breakage_logs: KitchenBreakageLogRecord[];
  furniture_orders: FurnitureCustomOrderRecord[];
  furniture_stage_logs: FurnitureStageLogRecord[];
  production_orders: ProductionOrderRecord[];
  production_variances: ProductionCostVarianceRecord[];
  projects: ProjectRecord[];
  skus: Array<{
    id: string;
    sku_code: string;
    name: string;
    category: string;
    unit: string;
    sell_price_minor: number;
    cost_price_minor: number;
    total_stock_qty: number;
  }>;
  branches: Array<{ id: string; name: string; branch_code?: string }>;
  report: HomeKitchenFurnitureReport;
}

export const homeKitchenFurnitureApi = {
  bootstrap(token?: string | null, branchId?: string) {
    const qs = branchId ? `?branch_id=${encodeURIComponent(branchId)}` : '';
    return hlkfRequest<HomeKitchenFurnitureBootstrapResponse>(
      'GET',
      `/api/v2/home-kitchen-furniture/bootstrap${qs}`,
      token
    );
  },

  getReports(token?: string | null, branchId?: string) {
    const qs = branchId ? `?branch_id=${encodeURIComponent(branchId)}` : '';
    return hlkfRequest<{ ok: boolean; report: HomeKitchenFurnitureReport }>(
      'GET',
      `/api/v2/home-kitchen-furniture/reports${qs}`,
      token
    );
  },

  savePolicy(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      rule_key: HlkfPolicyRuleKey;
      value_int: number;
      unit?: string;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      notes?: string;
    }
  ) {
    return hlkfRequest<{ ok: boolean; policy: HlkfPolicyRuleRecord }>(
      'POST',
      '/api/v2/home-kitchen-furniture/policies',
      token,
      payload,
      'hlkfpol'
    );
  },

  createRoll(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      roll_code?: string;
      sku_id?: string;
      item_name: string;
      fabric_type: string;
      colour_pattern?: string;
      sell_mode: FabricRollSellMode;
      width_cm: number;
      initial_length_cm: number;
      cost_per_metre_minor: number;
      sell_price_per_metre_minor: number;
      sell_price_per_roll_minor?: number;
      bin_location?: string;
      notes?: string;
    }
  ) {
    return hlkfRequest<{ ok: boolean; roll: LinenFabricRollRecord }>(
      'POST',
      '/api/v2/home-kitchen-furniture/rolls',
      token,
      payload,
      'froll'
    );
  },

  cutRoll(
    token: string | null | undefined,
    rollId: string,
    payload: {
      cut_date?: string;
      cut_length_cm: number;
      scrap_cm?: number;
      create_offcut_roll?: boolean;
      offcut_length_cm?: number;
      custom_order_id?: string;
      customer_name?: string;
      record_counter_sale?: boolean;
      sale_revenue_minor?: number;
      payment_method?: HlkfPaymentMethod;
      notes?: string;
    }
  ) {
    return hlkfRequest<{
      ok: boolean;
      cut_log: LinenCutLogRecord;
      offcut_roll: LinenFabricRollRecord | null;
      journal_id: string | null;
    }>(
      'POST',
      `/api/v2/home-kitchen-furniture/rolls/${encodeURIComponent(rollId)}/cut`,
      token,
      payload,
      'fcut'
    );
  },

  saveBeddingSet(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      set_code?: string;
      sku_id?: string;
      name: string;
      bed_size: string;
      dimensions_label?: string;
      material: string;
      thread_count?: number;
      gsm?: number;
      pieces_count?: number;
      pieces_breakdown: string;
      stock_qty: number;
      cost_minor: number;
      sell_price_minor: number;
      notes?: string;
    }
  ) {
    return hlkfRequest<{ ok: boolean; bedding_set: LinenBeddingSetRecord }>(
      'POST',
      '/api/v2/home-kitchen-furniture/bedding-sets',
      token,
      payload,
      'bset'
    );
  },

  createCustomOrder(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      order_category: LinenCustomOrderCategory;
      customer_name: string;
      customer_phone?: string;
      roll_id?: string;
      sku_id?: string;
      fabric_name?: string;
      width_cm?: number;
      drop_cm?: number;
      fullness_ratio_bps?: number;
      pleat_style?: string;
      hem_allowance_cm?: number;
      panels_count?: number;
      fabric_width_cm?: number;
      quoted_total_minor: number;
      deposit_paid_minor: number;
      actual_material_cost_minor?: number;
      actual_labour_cost_minor?: number;
      payment_method?: HlkfPaymentMethod;
      due_date?: string;
      notes?: string;
    }
  ) {
    return hlkfRequest<{ ok: boolean; order: LinenCustomOrderRecord }>(
      'POST',
      '/api/v2/home-kitchen-furniture/custom-orders',
      token,
      payload,
      'lco'
    );
  },

  updateCustomOrderStatus(
    token: string | null | undefined,
    orderId: string,
    payload: {
      status: LinenCustomOrderStatus;
      deposit_add_minor?: number;
      actual_material_cost_minor?: number;
      actual_labour_cost_minor?: number;
      actual_scrap_cost_minor?: number;
      payment_method?: HlkfPaymentMethod;
      final_payment_method?: HlkfPaymentMethod;
      notes?: string;
    }
  ) {
    return hlkfRequest<{ ok: boolean; order: LinenCustomOrderRecord }>(
      'POST',
      `/api/v2/home-kitchen-furniture/custom-orders/${encodeURIComponent(orderId)}/status`,
      token,
      payload,
      'lcost'
    );
  },

  createKitchenSet(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      set_code?: string;
      set_sku_id?: string;
      name: string;
      category_tag: string;
      material?: string;
      heat_compatibility?: string;
      set_sell_price_minor: number;
      allow_loose_sale?: boolean;
      assembled_stock_qty?: number;
      notes?: string;
      components: Array<{
        component_sku_id?: string;
        component_name: string;
        qty_per_set: number;
        unit?: string;
        unit_cost_minor: number;
        loose_sell_price_minor: number;
        is_breakable?: boolean;
      }>;
    }
  ) {
    return hlkfRequest<{ ok: boolean; kitchen_set: KitchenSetDefinitionRecord }>(
      'POST',
      '/api/v2/home-kitchen-furniture/kitchen-sets',
      token,
      payload,
      'kset'
    );
  },

  assembleKitchenSet(
    token: string | null | undefined,
    setId: string,
    payload: { action: 'ASSEMBLE' | 'DISASSEMBLE'; qty: number; warehouse_id?: string }
  ) {
    return hlkfRequest<{
      ok: boolean;
      set_id: string;
      action: string;
      qty: number;
      assembled_stock_qty: number;
    }>(
      'POST',
      `/api/v2/home-kitchen-furniture/kitchen-sets/${encodeURIComponent(setId)}/assemble`,
      token,
      payload,
      'kasm'
    );
  },

  recordKitchenBreakage(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      set_id?: string;
      component_sku_id: string;
      item_name: string;
      qty_broken: number;
      reason: KitchenBreakageReason;
      resolution_action: KitchenBreakageResolution;
      replacement_sku_id?: string;
      replacement_qty?: number;
      unit_cost_minor?: number;
      incident_date?: string;
      notes?: string;
    }
  ) {
    return hlkfRequest<{ ok: boolean; breakage_log: KitchenBreakageLogRecord }>(
      'POST',
      '/api/v2/home-kitchen-furniture/kitchen-breakage',
      token,
      payload,
      'kbrk'
    );
  },

  createFurnitureOrder(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      customer_name: string;
      customer_phone?: string;
      piece_name: string;
      piece_category: string;
      finished_sku_id?: string;
      dimensions_label?: string;
      primary_material: string;
      finish_option: string;
      upholstery_option?: string;
      upholstery_colour?: string;
      qty?: number;
      quoted_price_minor: number;
      installation_fee_minor?: number;
      deposit_paid_minor?: number;
      payment_method?: HlkfPaymentMethod;
      std_material_minor?: number;
      std_labour_minor?: number;
      std_overhead_minor?: number;
      due_date?: string;
      delivery_address?: string;
      warranty_months?: number;
      warranty_terms?: string;
      notes?: string;
      materials?: Array<{
        material_sku_id?: string;
        material_sku_name: string;
        qty_per_batch_milli: number;
        unit?: string;
        std_unit_cost_minor: number;
      }>;
      operations?: Array<{
        operation_name: string;
        work_centre?: string;
        std_hours_milli: number;
        labour_rate_minor_per_hr: number;
        overhead_bps?: number;
      }>;
    }
  ) {
    return hlkfRequest<{ ok: boolean; furniture_order: FurnitureCustomOrderRecord }>(
      'POST',
      '/api/v2/home-kitchen-furniture/furniture-orders',
      token,
      payload,
      'furn'
    );
  },

  advanceFurnitureStage(
    token: string | null | undefined,
    orderId: string,
    payload: {
      to_stage: FurnitureStage;
      work_date?: string;
      assigned_staff?: string;
      hours_milli?: number;
      hourly_rate_minor?: number;
      labour_cost_minor?: number;
      material_cost_minor?: number;
      overhead_cost_minor?: number;
      materials_used?: Array<{
        material_sku_id?: string;
        qty: number;
        unit_cost_minor?: number;
        total_cost_minor?: number;
      }>;
      notes?: string;
    }
  ) {
    return hlkfRequest<{
      ok: boolean;
      furniture_order_id: string;
      stage: FurnitureStage;
      stage_log: FurnitureStageLogRecord;
      wip_added_minor: number;
    }>(
      'POST',
      `/api/v2/home-kitchen-furniture/furniture-orders/${encodeURIComponent(orderId)}/stage`,
      token,
      payload,
      'fstg'
    );
  },

  scheduleFurnitureDelivery(
    token: string | null | undefined,
    orderId: string,
    payload: {
      scheduled_delivery_date: string;
      delivery_time_slot?: string;
      delivery_address: string;
      installer_crew_name: string;
      installer_phone?: string;
      vehicle_reg?: string;
      installation_required?: boolean;
      installation_fee_minor?: number;
      delivery_notes?: string;
    }
  ) {
    return hlkfRequest<{
      ok: boolean;
      furniture_order_id: string;
      stage: string;
      scheduled_delivery_date: string;
    }>(
      'POST',
      `/api/v2/home-kitchen-furniture/furniture-orders/${encodeURIComponent(orderId)}/schedule-delivery`,
      token,
      payload,
      'fdel'
    );
  },

  completeFurnitureOrder(
    token: string | null | undefined,
    orderId: string,
    payload: {
      installed_date?: string;
      pod_signed_by?: string;
      final_payment_method?: HlkfPaymentMethod;
    }
  ) {
    return hlkfRequest<{
      ok: boolean;
      furniture_order_id: string;
      stage: string;
      completion_journal_id: string;
      delivered_cogs_minor: number;
      total_variance_minor: number;
      warranty_registration_id: string;
      warranty_start_date: string;
      warranty_end_date: string;
    }>(
      'POST',
      `/api/v2/home-kitchen-furniture/furniture-orders/${encodeURIComponent(orderId)}/complete`,
      token,
      payload,
      'fcmp'
    );
  },
};
