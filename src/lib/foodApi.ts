import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  FoodBootstrapResponse,
  FoodComboRecord,
  FoodDailyMenuRecord,
  FoodDayPart,
  FoodKdsStatus,
  FoodModifierRecord,
  FoodOrderChannel,
  FoodOrderRecord,
  FoodOrderSplitRecord,
  FoodPaymentMethod,
  FoodPolicyRuleKey,
  FoodPolicyRuleRecord,
  FoodRecipeIngredientInput,
  FoodRecipeRecord,
  FoodReservationRecord,
  FoodReservationStatus,
  FoodStaffRoleStation,
  FoodStaffShiftRecord,
  FoodTableRecord,
  FoodTableStatus,
  FoodTaxRuleRecord,
  FoodVerificationStatus,
  FoodWastageEventRecord,
  FoodWastageReasonCode,
} from '../shared/food/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function foodRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'fd'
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

export const foodApi = {
  getBootstrap(token?: string | null, asOfDate?: string): Promise<FoodBootstrapResponse> {
    const qs = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : '';
    return foodRequest<FoodBootstrapResponse>('GET', `/api/v2/food/bootstrap${qs}`, token);
  },

  savePolicyRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      rule_key: FoodPolicyRuleKey;
      value_int: number;
      value_text?: string | null;
      unit?: string;
      effective_from: string;
      verification_status?: FoodVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; policy: FoodPolicyRuleRecord }> {
    return foodRequest('POST', '/api/v2/food/policies', token, payload, 'fd_pol');
  },

  saveTaxRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      tax_code: string;
      label: string;
      rate_bps: number;
      tax_inclusive?: boolean;
      output_account_code?: string;
      effective_from: string;
      verification_status?: FoodVerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; tax_rule: FoodTaxRuleRecord }> {
    return foodRequest('POST', '/api/v2/food/tax-rules', token, payload, 'fd_tax');
  },

  saveRecipe(
    token: string | null | undefined,
    payload: {
      id?: string;
      bom_id?: string;
      dish_sku_id?: string;
      dish_code?: string;
      dish_name: string;
      category?: string;
      station?: string;
      yield_qty: number;
      yield_unit?: string;
      prep_time_mins?: number;
      menu_price_minor: number;
      tax_code?: string;
      std_labour_minor?: number;
      std_overhead_minor?: number;
      is_available?: boolean;
      verification_status?: FoodVerificationStatus;
      notes?: string;
      ingredients: FoodRecipeIngredientInput[];
    }
  ): Promise<{ ok: boolean; recipe: FoodRecipeRecord }> {
    return foodRequest('POST', '/api/v2/food/recipes', token, payload, 'fd_rcp');
  },

  saveModifier(
    token: string | null | undefined,
    payload: {
      id?: string;
      recipe_id?: string | null;
      group_name: string;
      modifier_name: string;
      price_delta_minor: number;
      material_sku_id?: string | null;
      material_sku_code?: string | null;
      material_sku_name?: string | null;
      qty_milli?: number;
      unit?: string;
      std_unit_cost_minor?: number;
    }
  ): Promise<{ ok: boolean; modifier: FoodModifierRecord }> {
    return foodRequest('POST', '/api/v2/food/modifiers', token, payload, 'fd_mod');
  },

  saveCombo(
    token: string | null | undefined,
    payload: {
      id?: string;
      combo_code?: string;
      name: string;
      combo_price_minor: number;
      tax_code?: string;
      items: Array<{ recipe_id: string; qty: number }>;
    }
  ): Promise<{ ok: boolean; combo: FoodComboRecord }> {
    return foodRequest('POST', '/api/v2/food/combos', token, payload, 'fd_cmb');
  },

  saveTable(
    token: string | null | undefined,
    payload: {
      id?: string;
      table_code: string;
      zone?: string;
      seats: number;
      status?: FoodTableStatus;
    }
  ): Promise<{ ok: boolean; table: FoodTableRecord }> {
    return foodRequest('POST', '/api/v2/food/tables', token, payload, 'fd_tbl');
  },

  createReservation(
    token: string | null | undefined,
    payload: {
      table_id?: string | null;
      table_code?: string | null;
      guest_name: string;
      guest_phone?: string;
      party_size: number;
      reservation_date: string;
      slot_time: string;
      duration_mins?: number;
      notes?: string;
    }
  ): Promise<{ ok: boolean; reservation: FoodReservationRecord }> {
    return foodRequest('POST', '/api/v2/food/reservations', token, payload, 'fd_res');
  },

  updateReservationStatus(
    token: string | null | undefined,
    payload: { reservation_id: string; status: FoodReservationStatus }
  ): Promise<{ ok: boolean; reservation_id: string; status: FoodReservationStatus }> {
    return foodRequest('POST', '/api/v2/food/reservations/status', token, payload, 'fd_ress');
  },

  createOrder(
    token: string | null | undefined,
    payload: {
      channel: FoodOrderChannel;
      table_id?: string | null;
      table_code?: string | null;
      reservation_id?: string | null;
      guest_name?: string;
      guest_phone?: string;
      delivery_address?: string;
      rider_name?: string;
      order_date?: string;
      discount_minor?: number;
      delivery_fee_minor?: number;
      packaging_fee_minor?: number;
      priority?: 'NORMAL' | 'RUSH';
      settle_now?: boolean;
      payment_method?: FoodPaymentMethod;
      payment_ref?: string;
      notes?: string;
      lines: Array<{
        item_type: 'RECIPE' | 'COMBO';
        recipe_id?: string;
        combo_id?: string;
        qty: number;
        modifier_ids?: string[];
        notes?: string;
      }>;
    }
  ): Promise<{ ok: boolean; order: FoodOrderRecord }> {
    return foodRequest('POST', '/api/v2/food/orders', token, payload, 'fd_ord');
  },

  splitOrder(
    token: string | null | undefined,
    payload: {
      order_id: string;
      split_count?: number;
      splits?: Array<{
        split_label: string;
        payer_name?: string;
        amount_minor: number;
        payment_method?: FoodPaymentMethod;
      }>;
    }
  ): Promise<{ ok: boolean; order_id: string; splits: FoodOrderSplitRecord[] }> {
    return foodRequest('POST', '/api/v2/food/orders/split', token, payload, 'fd_spl');
  },

  settleOrder(
    token: string | null | undefined,
    payload: {
      order_id: string;
      split_id?: string;
      amount_minor?: number;
      payment_method: FoodPaymentMethod;
      payment_ref?: string;
    }
  ): Promise<{
    ok: boolean;
    order_id: string;
    tab_status: string;
    paid_minor: number;
    balance_minor: number;
    cogs_minor: number;
  }> {
    return foodRequest('POST', '/api/v2/food/orders/settle', token, payload, 'fd_stl');
  },

  updateKdsStatus(
    token: string | null | undefined,
    payload: { ticket_id: string; status: FoodKdsStatus }
  ): Promise<{ ok: boolean; ticket_id: string; status: FoodKdsStatus }> {
    return foodRequest('POST', '/api/v2/food/kds/status', token, payload, 'fd_kds');
  },

  saveDailyMenu(
    token: string | null | undefined,
    payload: {
      menu_date: string;
      day_part: FoodDayPart;
      title: string;
      items: Array<{
        recipe_id?: string;
        combo_id?: string;
        item_name: string;
        planned_portions: number;
        special_price_minor?: number | null;
        is_86?: boolean;
      }>;
    }
  ): Promise<{ ok: boolean; daily_menu: FoodDailyMenuRecord }> {
    return foodRequest('POST', '/api/v2/food/daily-menus', token, payload, 'fd_dm');
  },

  saveStaffShift(
    token: string | null | undefined,
    payload: {
      id?: string;
      action?: 'SCHEDULE' | 'CLOCK_IN' | 'CLOCK_OUT';
      staff_name?: string;
      role_station?: FoodStaffRoleStation;
      shift_date?: string;
      scheduled_start?: string;
      scheduled_end?: string;
      hourly_rate_minor?: number;
      tips_minor?: number;
      notes?: string;
    }
  ): Promise<{ ok: boolean; shift?: FoodStaffShiftRecord }> {
    return foodRequest('POST', '/api/v2/food/shifts', token, payload, 'fd_shf');
  },

  recordWastage(
    token: string | null | undefined,
    payload: {
      wastage_date?: string;
      item_type: 'INGREDIENT' | 'RECIPE';
      material_sku_id: string;
      recipe_id?: string | null;
      item_name: string;
      reason_code: FoodWastageReasonCode;
      qty_milli: number;
      unit?: string;
      unit_cost_minor: number;
      notes?: string;
    }
  ): Promise<{ ok: boolean; wastage: FoodWastageEventRecord }> {
    return foodRequest('POST', '/api/v2/food/wastage', token, payload, 'fd_wst');
  },
};
