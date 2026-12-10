import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  AccessoryCompatibilityType,
  RefurbConditionGrade,
  RepairLineType,
  RepairOrderStatus,
  SupplierClaimSettlementMethod,
  VerificationStatus,
  WarrantyBootstrapResponse,
  WarrantyPolicyRuleKey,
  WarrantyStatus,
} from '../shared/warranty/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function warrantyRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'war'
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

export const warrantyApi = {
  getBootstrap(token?: string | null, asOfDate?: string): Promise<WarrantyBootstrapResponse> {
    const qs = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : '';
    return warrantyRequest<WarrantyBootstrapResponse>('GET', `/api/v2/warranty/bootstrap${qs}`, token);
  },

  saveRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      rule_key: WarrantyPolicyRuleKey;
      value_int: number;
      unit?: string;
      effective_from: string;
      verification_status?: VerificationStatus;
      notes?: string;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/rules', token, payload, 'wpr');
  },

  captureSerial(
    token: string | null | undefined,
    payload: {
      capture_mode: 'RECEIPT' | 'SALE';
      sku_id: string;
      item_name: string;
      serial_no: string;
      imei_1?: string;
      imei_2?: string;
      warranty_months?: number;
      unit_cost_minor?: number;
      supplier_name?: string;
      restock_id?: string;
      receipt_date?: string;
      sale_id?: string;
      receipt_no?: string;
      sale_date?: string;
      customer_name?: string;
      customer_phone?: string;
      register_warranty?: boolean;
      coverage_terms?: string;
      notes?: string;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/serials/capture', token, payload, 'wser');
  },

  saveWarrantyRegistration(
    token: string | null | undefined,
    payload: {
      warranty_id?: string;
      status?: WarrantyStatus;
      serial_unit_id?: string;
      serial_no?: string;
      customer_name?: string;
      customer_phone?: string;
      purchase_date?: string;
      warranty_start_date?: string;
      warranty_months?: number;
      coverage_terms?: string;
      notes?: string;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/registrations', token, payload, 'wreg');
  },

  saveAccessoryLink(
    token: string | null | undefined,
    payload: {
      primary_sku_id: string;
      primary_sku_name: string;
      accessory_sku_id: string;
      accessory_sku_name: string;
      compatibility_type: AccessoryCompatibilityType;
      notes?: string;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/accessories', token, payload, 'wacc');
  },

  removeAccessoryLink(token: string | null | undefined, id: string) {
    return warrantyRequest('POST', '/api/v2/warranty/accessories/remove', token, { id }, 'waccd');
  },

  createRepairOrder(
    token: string | null | undefined,
    payload: {
      serial_unit_id?: string;
      serial_no?: string;
      imei_1?: string;
      sku_id?: string;
      item_name: string;
      customer_name: string;
      customer_phone?: string;
      warranty_registration_id?: string;
      is_warranty_covered?: boolean;
      provision_id?: string;
      fault_description: string;
      diagnosis_notes?: string;
      technician_name?: string;
      opened_date?: string;
      payment_method?: string;
      lines?: Array<{
        line_type: RepairLineType;
        sku_id?: string;
        description: string;
        qty: number;
        unit_cost_minor: number;
        unit_price_minor: number;
        deduct_stock?: boolean;
      }>;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/repairs', token, payload, 'wrep');
  },

  updateRepairStatus(
    token: string | null | undefined,
    repairId: string,
    payload: {
      status: RepairOrderStatus;
      diagnosis_notes?: string;
      technician_name?: string;
      completed_date?: string;
      payment_method?: string;
      is_warranty_covered?: boolean;
      provision_id?: string;
      add_lines?: Array<{
        line_type: RepairLineType;
        sku_id?: string;
        description: string;
        qty: number;
        unit_cost_minor: number;
        unit_price_minor: number;
        deduct_stock?: boolean;
      }>;
    }
  ) {
    return warrantyRequest('POST', `/api/v2/warranty/repairs/${encodeURIComponent(repairId)}/status`, token, payload, 'wreps');
  },

  gradeRefurbishedUnit(
    token: string | null | undefined,
    payload: {
      serial_unit_id: string;
      condition_grade: RefurbConditionGrade;
      repair_order_id?: string;
      grading_date?: string;
      inspector_name?: string;
      checklist_notes?: string;
      original_cost_minor?: number;
      refurb_cost_minor?: number;
      assessed_value_minor?: number;
      resale_price_minor?: number;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/refurbish', token, payload, 'wrfb');
  },

  createReplacement(
    token: string | null | undefined,
    payload: {
      warranty_registration_id?: string;
      repair_order_id?: string;
      original_serial_unit_id: string;
      replacement_serial_unit_id: string;
      replacement_date?: string;
      replacement_reason: string;
      replacement_cost_minor?: number;
      defective_disposition?: 'RETURNED' | 'MAINTENANCE' | 'WRITTEN_OFF';
      provision_id?: string;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/replacements', token, payload, 'wswp');
  },

  createSupplierClaim(
    token: string | null | undefined,
    payload: {
      supplier_name: string;
      serial_unit_id?: string;
      serial_no?: string;
      sku_id?: string;
      item_name: string;
      warranty_registration_id?: string;
      repair_order_id?: string;
      claim_date?: string;
      defect_summary: string;
      expected_recovery_minor: number;
      recognize_receivable?: boolean;
      notes?: string;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/supplier-claims', token, payload, 'wscl');
  },

  settleSupplierClaim(
    token: string | null | undefined,
    claimId: string,
    payload: {
      settlement_method: SupplierClaimSettlementMethod;
      settlement_account_code?: string;
      recovered_minor: number;
      written_off_minor?: number;
      settled_date?: string;
      close_claim?: boolean;
    }
  ) {
    return warrantyRequest(
      'POST',
      `/api/v2/warranty/supplier-claims/${encodeURIComponent(claimId)}/settle`,
      token,
      payload,
      'wscls'
    );
  },

  syncWarrantyProvision(
    token: string | null | undefined,
    payload: {
      title?: string;
      amount_minor?: number;
      probability_bps?: number;
      effective_date?: string;
    }
  ) {
    return warrantyRequest('POST', '/api/v2/warranty/provisions/sync', token, payload, 'wprov');
  },
};
