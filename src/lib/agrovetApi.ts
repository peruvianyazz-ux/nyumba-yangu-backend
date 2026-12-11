import { getStoredToken, resolveApiUrl } from './api.ts';
import type {
  AgrovetBatchRecord,
  AgrovetBatchStatus,
  AgrovetBatchWriteoffRecord,
  AgrovetBootstrapPayload,
  AgrovetCashMethod,
  AgrovetCreditPaymentRecord,
  AgrovetFarmerRecord,
  AgrovetFarmerStatus,
  AgrovetFertiliserForm,
  AgrovetFertiliserStage,
  AgrovetIntakePaymentMethod,
  AgrovetLegalityStatus,
  AgrovetPlantingPlanRecord,
  AgrovetPolicyRuleKey,
  AgrovetPolicyRuleRecord,
  AgrovetProductCategory,
  AgrovetProductRecord,
  AgrovetRecallNotifStatus,
  AgrovetRecallNotificationRecord,
  AgrovetRecallRecord,
  AgrovetSalePaymentMethod,
  AgrovetSaleRecord,
  AgrovetSeasonalCreditRecord,
  AgrovetSeasonWindow,
  AgrovetSeedAltitudeZone,
  AgrovetStorageCondition,
  AgrovetVerificationStatus,
  AgrovetWriteoffReason,
} from '../shared/agrovet/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function agrovetRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'agrovet'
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
    throw new Error(text || `Agrovet request failed (${res.status})`);
  }
  if (!res.ok) {
    const nestedErr =
      parsed.error && typeof parsed.error === 'object'
        ? (parsed.error as { message?: unknown }).message
        : undefined;
    throw new Error(
      typeof nestedErr === 'string'
        ? nestedErr
        : typeof parsed.message === 'string'
          ? parsed.message
          : `Agrovet request failed (${res.status})`
    );
  }
  return parsed as T;
}

export const agrovetApi = {
  bootstrap(token?: string | null): Promise<AgrovetBootstrapPayload> {
    return agrovetRequest<AgrovetBootstrapPayload>(
      'GET',
      '/api/v2/agrovet/bootstrap',
      token
    );
  },

  saveProduct(
    payload: {
      id?: string;
      product_code?: string;
      product_name: string;
      category: AgrovetProductCategory;
      unit_name?: string;
      pack_size_label?: string;
      manufacturer_or_brand?: string;
      registration_body?: string;
      registration_no?: string;
      legality_status?: AgrovetLegalityStatus;
      verification_status?: AgrovetVerificationStatus;
      restricted_flag?: boolean;
      permit_required?: boolean;
      restriction_note?: string;
      storage_condition?: AgrovetStorageCondition;
      storage_instructions?: string;
      seed_crop?: string;
      seed_variety?: string;
      seed_maturity_days?: number;
      seed_altitude_zone?: AgrovetSeedAltitudeZone;
      seed_germination_pct?: number;
      seed_rate_kg_per_acre_x100?: number;
      npk_ratio?: string;
      fertiliser_form?: AgrovetFertiliserForm;
      bag_weight_kg_x100?: number;
      application_stage?: AgrovetFertiliserStage;
      active_ingredient?: string;
      target_species_or_crop?: string;
      withdrawal_phi_note?: string;
      preferred_season?: AgrovetSeasonWindow;
      default_cost_minor?: number;
      default_price_minor?: number;
      apply_vat?: boolean;
      reorder_level_qty?: number;
    },
    token?: string | null
  ): Promise<{ ok: boolean; product: AgrovetProductRecord }> {
    return agrovetRequest('POST', '/api/v2/agrovet/products', token, payload, 'agprod');
  },

  receiveBatch(
    payload: {
      product_id: string;
      batch_no: string;
      lot_no?: string;
      supplier_name?: string;
      received_date?: string;
      manufacture_date?: string;
      expiry_date: string;
      storage_condition?: AgrovetStorageCondition;
      storage_location?: string;
      initial_qty: number;
      unit_cost_minor: number;
      unit_price_minor: number;
      payment_method?: AgrovetIntakePaymentMethod;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; batch: AgrovetBatchRecord; journal_id: string | null }> {
    return agrovetRequest('POST', '/api/v2/agrovet/batches', token, payload, 'agbat');
  },

  setBatchStatus(
    batchId: string,
    payload: { status: 'QUARANTINED' | 'ACTIVE' },
    token?: string | null
  ): Promise<{ ok: boolean; batch_id: string; status: AgrovetBatchStatus }> {
    return agrovetRequest(
      'POST',
      `/api/v2/agrovet/batches/${encodeURIComponent(batchId)}/status`,
      token,
      payload,
      'agbst'
    );
  },

  writeOffBatch(
    batchId: string,
    payload: {
      qty: number;
      reason_code: AgrovetWriteoffReason;
      writeoff_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    writeoff: AgrovetBatchWriteoffRecord;
    new_remaining_qty: number;
    next_status: AgrovetBatchStatus;
    journal_id: string | null;
  }> {
    return agrovetRequest(
      'POST',
      `/api/v2/agrovet/batches/${encodeURIComponent(batchId)}/writeoff`,
      token,
      payload,
      'agwo'
    );
  },

  recordSale(
    payload: {
      batch_id: string;
      qty: number;
      unit_price_minor?: number;
      payment_method: AgrovetSalePaymentMethod;
      farmer_id?: string;
      customer_name?: string;
      customer_phone?: string;
      customer_id_no?: string;
      permit_ref_note?: string;
      expected_harvest_date?: string;
      crop_name?: string;
      season_code?: AgrovetSeasonWindow;
      sale_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    sale: AgrovetSaleRecord;
    seasonal_credit: AgrovetSeasonalCreditRecord | null;
    batch_remaining_qty: number;
    batch_status: AgrovetBatchStatus;
    journal_id: string | null;
  }> {
    return agrovetRequest('POST', '/api/v2/agrovet/sales', token, payload, 'agsale');
  },

  initiateRecall(
    payload: {
      batch_id: string;
      recall_reason: string;
      recall_source?: string;
      recall_date?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    recall: AgrovetRecallRecord;
    affected_notifications: AgrovetRecallNotificationRecord[];
    batch_status: AgrovetBatchStatus;
  }> {
    return agrovetRequest('POST', '/api/v2/agrovet/recalls', token, payload, 'agrec');
  },

  updateRecallNotification(
    recallId: string,
    notifId: string,
    payload: {
      status: AgrovetRecallNotifStatus;
      returned_qty?: number;
      refund_minor?: number;
      refund_method?: AgrovetSalePaymentMethod;
      refund_date?: string;
      resolve_recall?: boolean;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    notification_id: string;
    status: AgrovetRecallNotifStatus;
    returned_qty: number;
    refund_minor: number;
    return_journal_id: string | null;
  }> {
    return agrovetRequest(
      'POST',
      `/api/v2/agrovet/recalls/${encodeURIComponent(recallId)}/notifications/${encodeURIComponent(notifId)}`,
      token,
      payload,
      'agrnf'
    );
  },

  saveFarmer(
    payload: {
      id?: string;
      farmer_no?: string;
      full_name: string;
      phone?: string;
      national_id_or_ref?: string;
      ward_location?: string;
      farm_size_acres_x100?: number;
      primary_crops?: string;
      preferred_season?: AgrovetSeasonWindow;
      expected_harvest_date?: string;
      credit_limit_minor?: number;
      status?: AgrovetFarmerStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; farmer: AgrovetFarmerRecord }> {
    return agrovetRequest('POST', '/api/v2/agrovet/farmers', token, payload, 'agfrm');
  },

  repayCredit(
    creditId: string,
    payload: {
      amount_minor: number;
      payment_method: AgrovetCashMethod;
      payment_date?: string;
      payment_reference?: string;
      notes?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    payment: AgrovetCreditPaymentRecord;
    credit_balance_minor: number;
    journal_id: string | null;
  }> {
    return agrovetRequest(
      'POST',
      `/api/v2/agrovet/credits/${encodeURIComponent(creditId)}/repay`,
      token,
      payload,
      'agpay'
    );
  },

  evaluateCredits(
    payload?: { as_of_date?: string },
    token?: string | null
  ): Promise<{ ok: boolean; updated_count: number; as_of_date: string }> {
    return agrovetRequest(
      'POST',
      '/api/v2/agrovet/credits/evaluate',
      token,
      payload || {},
      'ageval'
    );
  },

  savePlantingPlan(
    payload: {
      season_code?: string;
      season_window: AgrovetSeasonWindow;
      crop_name: string;
      target_acres_x100: number;
      product_id: string;
      planned_qty: number;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; planting_plan: AgrovetPlantingPlanRecord }> {
    return agrovetRequest('POST', '/api/v2/agrovet/planting-plans', token, payload, 'agpln');
  },

  savePolicy(
    payload: {
      id?: string;
      rule_key: AgrovetPolicyRuleKey;
      value_int: number;
      text_value?: string | null;
      effective_from: string;
      effective_to?: string | null;
      verification_status: AgrovetVerificationStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; policy: AgrovetPolicyRuleRecord }> {
    return agrovetRequest('POST', '/api/v2/agrovet/policies', token, payload, 'agpol');
  },
};
