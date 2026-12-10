import { getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ApparelSellThroughReport,
  ExtendedVariantStockRow,
  FashionCollectionRecord,
  FashionCollectionStatus,
  FashionCustomOrderRecord,
  FashionItemValuationRecord,
  FashionJewellerySpecRecord,
  FashionMarkdownScheduleRecord,
  FashionMarkdownScope,
  FashionMarkdownType,
  FashionPaymentMethod,
  FashionPolicyRuleKey,
  FashionPolicyRuleRecord,
  FashionRepairOrderRecord,
  FashionReservationRecord,
  FashionReservationStatus,
  FashionStockAdjustmentRecord,
  MultiLocationVariantSummary,
} from '../shared/apparelFashion/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function apparelRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'af'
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

export interface ApparelFashionBootstrapResponse {
  ok: boolean;
  business_id: string;
  collections: FashionCollectionRecord[];
  markdowns: FashionMarkdownScheduleRecord[];
  jewellery_specs: FashionJewellerySpecRecord[];
  custom_orders: FashionCustomOrderRecord[];
  repairs: FashionRepairOrderRecord[];
  reservations: FashionReservationRecord[];
  valuations: FashionItemValuationRecord[];
  stock_adjustments: FashionStockAdjustmentRecord[];
  policies: FashionPolicyRuleRecord[];
  variants: ExtendedVariantStockRow[];
  multi_location: MultiLocationVariantSummary[];
  sell_through: ApparelSellThroughReport;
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
  branches: Array<{ id: string; code: string; name: string }>;
}

export const apparelFashionApi = {
  bootstrap(token?: string | null, branchId?: string) {
    const qs = branchId ? `?branch_id=${encodeURIComponent(branchId)}` : '';
    return apparelRequest<ApparelFashionBootstrapResponse>(
      'GET',
      `/api/v2/apparel-fashion/bootstrap${qs}`,
      token
    );
  },

  saveCollection(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      collection_code?: string;
      name: string;
      style_tag?: string;
      season_name: string;
      year?: number;
      launch_date?: string;
      end_date?: string;
      target_sell_through_bps?: number;
      status?: FashionCollectionStatus;
      notes?: string;
    }
  ) {
    return apparelRequest<{ ok: boolean; collection: FashionCollectionRecord }>(
      'POST',
      '/api/v2/apparel-fashion/collections',
      token,
      payload,
      'afcol'
    );
  },

  saveBulkGrid(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      sku_id: string;
      sku_code?: string;
      style?: string;
      season?: string;
      collection_id?: string;
      cells: Array<{
        size: string;
        colour: string;
        qty: number;
        barcode?: string | null;
        price_override_kes?: number | null;
        cost_override_kes?: number | null;
        reorder_level?: number;
      }>;
    }
  ) {
    return apparelRequest<{
      ok: boolean;
      sku_id: string;
      branch_id: string;
      saved_count: number;
      total_branch_qty: number;
      variants: ExtendedVariantStockRow[];
    }>('POST', '/api/v2/apparel-fashion/variants/bulk-grid', token, payload, 'afgrid');
  },

  saveMarkdown(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      rule_name: string;
      scope_type: FashionMarkdownScope;
      sku_id?: string;
      variant_id?: string;
      collection_id?: string;
      category_name?: string;
      markdown_type: FashionMarkdownType;
      discount_bps?: number;
      promo_price_kes?: number;
      effective_from?: string;
      effective_to?: string;
      notes?: string;
    }
  ) {
    return apparelRequest<{ ok: boolean; markdown: FashionMarkdownScheduleRecord }>(
      'POST',
      '/api/v2/apparel-fashion/markdowns',
      token,
      payload,
      'afmd'
    );
  },

  applyMarkdown(token: string | null | undefined, scheduleId: string, asOfDate?: string) {
    return apparelRequest<{ ok: boolean; updated_variants: number }>(
      'POST',
      `/api/v2/apparel-fashion/markdowns/${encodeURIComponent(scheduleId)}/apply`,
      token,
      { as_of_date: asOfDate },
      'afmdapp'
    );
  },

  uploadCertificateDoc(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      filename: string;
      data_url: string;
      linked_entity?: string;
    }
  ) {
    return apparelRequest<{
      ok: boolean;
      document: { id: string; r2_key: string; filename: string | null; storage_backend: string };
      signed_url: string;
      storage_backend: string;
    }>('POST', '/api/v2/apparel-fashion/documents/upload', token, payload, 'afdoc');
  },

  saveJewellerySpec(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      sku_id: string;
      variant_id?: string;
      material_type: string;
      metal_type?: string;
      metal_purity_karat?: string;
      precious_metal_weight_grams?: number;
      gemstone_type?: string;
      gemstone_carat?: number;
      gemstone_cut_clarity?: string;
      hallmark_no?: string;
      certificate_no?: string;
      certificate_issuer?: string;
      certificate_doc_id?: string;
      certificate_r2_key?: string;
      is_high_value?: boolean;
      appraised_value_kes?: number;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      notes?: string;
    }
  ) {
    return apparelRequest<{ ok: boolean; spec: FashionJewellerySpecRecord }>(
      'POST',
      '/api/v2/apparel-fashion/specs',
      token,
      payload,
      'afspec'
    );
  },

  saveValuation(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      sku_id: string;
      variant_id?: string;
      serial_or_cert_no?: string;
      valuation_date?: string;
      appraiser_name?: string;
      appraised_value_kes: number;
      insured_value_kes?: number;
      insurer_name?: string;
      policy_no?: string;
      policy_expiry_date?: string;
      valuation_doc_id?: string;
      r2_key?: string;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      notes?: string;
    }
  ) {
    return apparelRequest<{ ok: boolean; valuation: FashionItemValuationRecord }>(
      'POST',
      '/api/v2/apparel-fashion/valuations',
      token,
      payload,
      'afval'
    );
  },

  createCustomOrder(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      customer_name: string;
      customer_phone?: string;
      garment_or_piece_type: string;
      sku_id?: string;
      collection_id?: string;
      measurements: Record<string, string>;
      design_specs?: string;
      fabric_or_metal_notes?: string;
      quoted_total_kes: number;
      deposit_paid_kes: number;
      payment_method: FashionPaymentMethod;
      due_date?: string;
    }
  ) {
    return apparelRequest<{ ok: boolean; custom_order: FashionCustomOrderRecord }>(
      'POST',
      '/api/v2/apparel-fashion/custom-orders',
      token,
      payload,
      'afco'
    );
  },

  settleCustomOrder(
    token: string | null | undefined,
    orderId: string,
    payload: { status?: string; payment_method?: FashionPaymentMethod }
  ) {
    return apparelRequest<{ ok: boolean; custom_order: FashionCustomOrderRecord }>(
      'POST',
      `/api/v2/apparel-fashion/custom-orders/${encodeURIComponent(orderId)}/settle`,
      token,
      payload,
      'afcoset'
    );
  },

  createRepairOrder(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      customer_name: string;
      customer_phone?: string;
      item_description: string;
      sku_id?: string;
      service_type: string;
      metal_weight_in_grams?: number;
      metal_weight_out_grams?: number;
      fault_or_work_notes?: string;
      parts_cost_kes?: number;
      labour_charge_kes?: number;
      deposit_kes?: number;
      payment_method?: FashionPaymentMethod;
      promised_date?: string;
    }
  ) {
    return apparelRequest<{ ok: boolean; repair: FashionRepairOrderRecord }>(
      'POST',
      '/api/v2/apparel-fashion/repairs',
      token,
      payload,
      'afrep'
    );
  },

  completeRepairOrder(
    token: string | null | undefined,
    repairId: string,
    payload: { metal_weight_out_grams?: number; payment_method?: FashionPaymentMethod }
  ) {
    return apparelRequest<{ ok: boolean; repair: FashionRepairOrderRecord }>(
      'POST',
      `/api/v2/apparel-fashion/repairs/${encodeURIComponent(repairId)}/complete`,
      token,
      payload,
      'afrepcmp'
    );
  },

  createReservation(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      customer_name: string;
      customer_phone?: string;
      sku_id: string;
      variant_id?: string;
      item_name: string;
      qty: number;
      reserved_price_kes: number;
      deposit_kes?: number;
      payment_method?: FashionPaymentMethod;
      expires_at?: string;
      notes?: string;
    }
  ) {
    return apparelRequest<{ ok: boolean; reservation: FashionReservationRecord }>(
      'POST',
      '/api/v2/apparel-fashion/reservations',
      token,
      payload,
      'afres'
    );
  },

  updateReservationStatus(
    token: string | null | undefined,
    reservationId: string,
    status: FashionReservationStatus
  ) {
    return apparelRequest<{ ok: boolean; reservation: FashionReservationRecord }>(
      'POST',
      `/api/v2/apparel-fashion/reservations/${encodeURIComponent(reservationId)}/status`,
      token,
      { status },
      'afresst'
    );
  },

  requestStockAdjustment(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      sku_id: string;
      variant_id?: string;
      item_name: string;
      qty_delta: number;
      unit_value_kes: number;
      reason_code: string;
      notes?: string;
    }
  ) {
    return apparelRequest<{
      ok: boolean;
      adjustment: FashionStockAdjustmentRecord;
      control_reason: string;
    }>('POST', '/api/v2/apparel-fashion/stock-adjustments', token, payload, 'afadj');
  },

  decideStockAdjustment(
    token: string | null | undefined,
    adjustmentId: string,
    decision: 'APPROVE' | 'REJECT',
    rejectionReason?: string
  ) {
    return apparelRequest<{ ok: boolean; adjustment: FashionStockAdjustmentRecord }>(
      'POST',
      `/api/v2/apparel-fashion/stock-adjustments/${encodeURIComponent(adjustmentId)}/decide`,
      token,
      { decision, rejection_reason: rejectionReason },
      'afadjdec'
    );
  },

  savePolicyRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      rule_key: FashionPolicyRuleKey;
      value_int: number;
      unit?: string;
      effective_from?: string;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      notes?: string;
    }
  ) {
    return apparelRequest<{ ok: boolean; policy: FashionPolicyRuleRecord }>(
      'POST',
      '/api/v2/apparel-fashion/policies',
      token,
      payload,
      'afpol'
    );
  },
};
