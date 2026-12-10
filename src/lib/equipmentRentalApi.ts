import { getStoredToken, resolveApiUrl } from './api.ts';
import type {
  RentalConditionGrade,
  RentalContractConsumableRecord,
  RentalContractRecord,
  RentalEquipmentRecord,
  RentalEquipmentStatus,
  RentalFixedAssetSummary,
  RentalInspectionChecklist,
  RentalInspectionRecord,
  RentalMaintenanceLogRecord,
  RentalMaintenanceStatus,
  RentalMaintenanceType,
  RentalMeterLogRecord,
  RentalMeterUnit,
  RentalPaymentMethod,
  RentalPolicyRuleKey,
  RentalPolicyRuleRecord,
  RentalRateUnit,
} from '../shared/equipmentRental/types.ts';
import type { TaxRateRuleRow } from '../shared/migration/normalizeVendorState.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function rentalRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'eqrent'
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

export interface EquipmentRentalConsumableSku {
  id: string;
  sku_code: string;
  name: string;
  category: string;
  unit: string;
  cost_price_minor: number;
  sell_price_minor: number;
  tax_ty_cd: string | null;
  stock_qty: number;
}

export interface EquipmentRentalBootstrapResponse {
  ok: boolean;
  business_id: string;
  policies: RentalPolicyRuleRecord[];
  tax_rules: TaxRateRuleRow[];
  equipment: RentalEquipmentRecord[];
  contracts: RentalContractRecord[];
  consumables: RentalContractConsumableRecord[];
  inspections: RentalInspectionRecord[];
  meter_logs: RentalMeterLogRecord[];
  maintenance_logs: RentalMaintenanceLogRecord[];
  fixed_assets: RentalFixedAssetSummary[];
  consumable_skus: EquipmentRentalConsumableSku[];
  branches: Array<{ id: string; name: string; branch_code?: string }>;
}

export const equipmentRentalApi = {
  bootstrap(token?: string | null) {
    return rentalRequest<EquipmentRentalBootstrapResponse>(
      'GET',
      '/api/v2/equipment-rental/bootstrap',
      token
    );
  },

  savePolicy(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      rule_key: RentalPolicyRuleKey;
      value_int: number;
      text_value?: string | null;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      notes?: string;
    }
  ) {
    return rentalRequest<{ ok: boolean; policy: RentalPolicyRuleRecord }>(
      'POST',
      '/api/v2/equipment-rental/policies',
      token,
      payload,
      'rpol'
    );
  },

  saveEquipment(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      equipment_code?: string;
      serial_no: string;
      name: string;
      category?: string;
      brand_model?: string | null;
      hourly_rate_minor: number;
      daily_rate_minor: number;
      weekly_rate_minor: number;
      deposit_minor: number;
      tax_ty_cd?: string;
      meter_unit?: RentalMeterUnit;
      current_meter_reading?: number;
      maintenance_interval_meter?: number;
      next_maintenance_meter?: number;
      maintenance_interval_days?: number;
      next_maintenance_date?: string | null;
      purchase_cost_minor?: number;
      fixed_asset_id?: string | null;
      sku_id?: string | null;
      status?: RentalEquipmentStatus;
      condition_grade?: RentalConditionGrade;
      notes?: string | null;
      create_fixed_asset?: boolean;
      useful_life_months?: number;
      salvage_value_minor?: number;
      depreciation_method?: 'STRAIGHT_LINE' | 'REDUCING_BALANCE' | 'UNITS_OF_PRODUCTION' | 'NONE';
      funding_account_code?: string;
      post_acquisition_journal?: boolean;
      purchase_date?: string;
    }
  ) {
    return rentalRequest<{
      ok: boolean;
      equipment: RentalEquipmentRecord;
      fixed_asset: RentalFixedAssetSummary | null;
    }>('POST', '/api/v2/equipment-rental/equipment', token, payload, 'reqp');
  },

  linkFixedAsset(
    token: string | null | undefined,
    equipmentId: string,
    payload: {
      fixed_asset_id?: string;
      cost_minor?: number;
      salvage_value_minor?: number;
      useful_life_months?: number;
      depreciation_method?: 'STRAIGHT_LINE' | 'REDUCING_BALANCE' | 'UNITS_OF_PRODUCTION' | 'NONE';
      funding_account_code?: string;
      post_acquisition_journal?: boolean;
      purchase_date?: string;
    }
  ) {
    return rentalRequest<{
      ok: boolean;
      equipment_id: string;
      fixed_asset_id: string;
      fixed_asset: RentalFixedAssetSummary | null;
    }>(
      'POST',
      `/api/v2/equipment-rental/equipment/${encodeURIComponent(equipmentId)}/link-fixed-asset`,
      token,
      payload,
      'rlfa'
    );
  },

  createContract(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      equipment_id: string;
      contract_no?: string;
      customer_name: string;
      customer_phone?: string;
      customer_id_no?: string;
      site_location?: string;
      rate_unit: RentalRateUnit;
      rate_qty: number;
      unit_rate_minor?: number;
      start_at?: string;
      due_return_at?: string;
      tax_ty_cd?: string;
      tax_inclusive?: boolean;
      deposit_required_minor?: number;
      deposit_held_minor?: number;
      deposit_method?: RentalPaymentMethod;
      status?: 'RESERVED' | 'ACTIVE_OUT';
      checkout_meter_reading?: number;
      payment_reference?: string;
      notes?: string;
      inspector_name?: string;
      checkout_notes?: string;
      checklist?: RentalInspectionChecklist;
      consumables?: Array<{
        sku_id?: string | null;
        item_name?: string;
        unit?: string;
        qty: number;
        unit_price_minor?: number;
        unit_cost_minor?: number;
        tax_ty_cd?: string;
        tax_inclusive?: boolean;
      }>;
    }
  ) {
    return rentalRequest<{
      ok: boolean;
      contract: RentalContractRecord;
      consumables: RentalContractConsumableRecord[];
      inspection: RentalInspectionRecord | null;
      meter_log: RentalMeterLogRecord | null;
      equipment_status: RentalEquipmentStatus;
    }>('POST', '/api/v2/equipment-rental/contracts', token, payload, 'rcnt');
  },

  dispatchContract(
    token: string | null | undefined,
    contractId: string,
    payload: {
      checkout_meter_reading?: number;
      additional_deposit_minor?: number;
      deposit_method?: RentalPaymentMethod;
      inspector_name?: string;
    }
  ) {
    return rentalRequest<{
      ok: boolean;
      contract_id: string;
      status: 'ACTIVE_OUT';
      deposit_held_minor: number;
      checkout_meter_reading: number;
    }>(
      'POST',
      `/api/v2/equipment-rental/contracts/${encodeURIComponent(contractId)}/dispatch`,
      token,
      payload,
      'rdsp'
    );
  },

  extendContract(
    token: string | null | undefined,
    contractId: string,
    payload: {
      rate_unit?: RentalRateUnit;
      add_qty?: number;
      rate_qty?: number;
      due_return_at?: string;
      unit_rate_minor?: number;
      tax_inclusive?: boolean;
    }
  ) {
    return rentalRequest<{
      ok: boolean;
      contract_id: string;
      rate_unit: RentalRateUnit;
      rate_qty: number;
      due_return_at: string;
      rental_subtotal_minor: number;
      tax_minor: number;
      rental_total_minor: number;
    }>(
      'POST',
      `/api/v2/equipment-rental/contracts/${encodeURIComponent(contractId)}/extend`,
      token,
      payload,
      'rext'
    );
  },

  addConsumable(
    token: string | null | undefined,
    contractId: string,
    payload: {
      sku_id?: string | null;
      item_name?: string;
      unit?: string;
      qty: number;
      unit_price_minor?: number;
      unit_cost_minor?: number;
      tax_ty_cd?: string;
      tax_inclusive?: boolean;
      payment_method?: RentalPaymentMethod;
    }
  ) {
    return rentalRequest<{
      ok: boolean;
      consumable: RentalContractConsumableRecord;
      consumables_total_minor: number;
    }>(
      'POST',
      `/api/v2/equipment-rental/contracts/${encodeURIComponent(contractId)}/consumables`,
      token,
      payload,
      'rcon'
    );
  },

  returnContract(
    token: string | null | undefined,
    contractId: string,
    payload: {
      actual_return_at?: string;
      return_meter_reading?: number;
      condition_grade?: RentalConditionGrade;
      requires_maintenance?: boolean;
      damage_fee_minor?: number;
      cleaning_fee_minor?: number;
      late_fee_minor?: number;
      fee_tax_inclusive?: boolean;
      settlement_method?: RentalPaymentMethod;
      payment_reference?: string;
      inspector_name?: string;
      damage_notes?: string;
      checklist?: RentalInspectionChecklist;
    }
  ) {
    return rentalRequest<{
      ok: boolean;
      contract_id: string;
      status: 'RETURNED_SETTLED';
      equipment_status: RentalEquipmentStatus;
      inspection: RentalInspectionRecord;
      meter_log: RentalMeterLogRecord;
      auto_maintenance: RentalMaintenanceLogRecord | null;
      settlement: {
        total_charges_minor: number;
        deposit_applied_minor: number;
        deposit_refunded_minor: number;
        balance_due_minor: number;
        journal_id: string | null;
      };
    }>(
      'POST',
      `/api/v2/equipment-rental/contracts/${encodeURIComponent(contractId)}/return`,
      token,
      payload,
      'rret'
    );
  },

  cancelContract(
    token: string | null | undefined,
    contractId: string,
    payload: { refund_method?: RentalPaymentMethod }
  ) {
    return rentalRequest<{
      ok: boolean;
      contract_id: string;
      status: 'CANCELLED';
      deposit_refunded_minor: number;
      journal_id: string | null;
    }>(
      'POST',
      `/api/v2/equipment-rental/contracts/${encodeURIComponent(contractId)}/cancel`,
      token,
      payload,
      'rcxl'
    );
  },

  logMeter(
    token: string | null | undefined,
    payload: {
      equipment_id: string;
      contract_id?: string | null;
      reading_value: number;
      recorded_at?: string;
      notes?: string;
    }
  ) {
    return rentalRequest<{ ok: boolean; meter_log: RentalMeterLogRecord }>(
      'POST',
      '/api/v2/equipment-rental/meter-logs',
      token,
      payload,
      'rmtr'
    );
  },

  saveMaintenance(
    token: string | null | undefined,
    payload: {
      id?: string;
      equipment_id: string;
      contract_id?: string | null;
      maintenance_type: RentalMaintenanceType;
      status: RentalMaintenanceStatus;
      description: string;
      vendor_name?: string;
      parts_cost_minor?: number;
      labor_cost_minor?: number;
      tax_ty_cd?: string;
      payment_method?: RentalPaymentMethod;
      meter_at_service?: number;
      scheduled_date?: string;
      completed_date?: string;
      next_due_meter?: number | null;
      next_due_date?: string | null;
    }
  ) {
    return rentalRequest<{
      ok: boolean;
      maintenance: RentalMaintenanceLogRecord;
      equipment_status: RentalEquipmentStatus;
    }>('POST', '/api/v2/equipment-rental/maintenance', token, payload, 'rmnt');
  },
};
