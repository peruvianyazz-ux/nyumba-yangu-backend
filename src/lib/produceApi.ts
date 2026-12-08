import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ProduceBootstrapResponse,
  ProduceGradeRecord,
  ProduceMarketComparisonRecord,
  ProducePaymentMode,
  ProducePolicyRuleKey,
  ProducePolicyRuleRecord,
  ProducePriceChangeRecord,
  ProduceSourcingBatchRecord,
  ProduceSupplierSettlementRecord,
  ProduceVariableItemRecord,
  ProduceWastageEventRecord,
  VerificationStatus,
} from '../shared/produce/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function produceRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'prd'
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

export const produceApi = {
  getBootstrap(token?: string | null, asOfDate?: string): Promise<ProduceBootstrapResponse> {
    const qs = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : '';
    return produceRequest<ProduceBootstrapResponse>('GET', `/api/v2/produce/bootstrap${qs}`, token);
  },

  savePolicyRule(
    token: string | null | undefined,
    payload: {
      id?: string;
      rule_key: ProducePolicyRuleKey;
      value_int: number;
      value_text?: string | null;
      unit?: string;
      effective_from: string;
      effective_to?: string | null;
      verification_status?: VerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; policy: ProducePolicyRuleRecord }> {
    return produceRequest('POST', '/api/v2/produce/policies', token, payload, 'prd_pol');
  },

  saveGrade(
    token: string | null | undefined,
    payload: {
      id?: string;
      grade_code: string;
      label: string;
      price_multiplier_bps: number;
      shelf_life_days: number;
      effective_from: string;
      verification_status?: VerificationStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; grade: ProduceGradeRecord }> {
    return produceRequest('POST', '/api/v2/produce/grades', token, payload, 'prd_grd');
  },

  saveVariableItem(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      sku_name: string;
      price_per_kg_minor: number;
      cost_per_kg_minor?: number;
      tare_grams?: number;
      default_grade_code?: string;
      default_shelf_life_days?: number;
      near_expiry_days?: number;
      plu_code?: string;
      origin_region?: string;
    }
  ): Promise<{ ok: boolean; item: ProduceVariableItemRecord }> {
    return produceRequest('POST', '/api/v2/produce/variable-items', token, payload, 'prd_var');
  },

  recordSourcingBatch(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      item_name: string;
      grade_code: string;
      farmer_or_farm_name: string;
      origin_county: string;
      origin_town?: string;
      market_source?: string;
      harvest_date: string;
      intake_date: string;
      shelf_life_days?: number;
      gross_weight_grams: number;
      tare_grams?: number;
      cost_per_kg_minor: number;
      transport_cost_minor?: number;
      payment_mode: ProducePaymentMode;
      notes?: string;
    }
  ): Promise<{ ok: boolean; batch: ProduceSourcingBatchRecord; intake_journal_id: string | null }> {
    return produceRequest('POST', '/api/v2/produce/batches', token, payload, 'prd_bat');
  },

  applyDailyReprice(
    token: string | null | undefined,
    payload: {
      effective_date: string;
      reason?: string;
      changes: Array<{
        sku_id: string;
        item_name?: string;
        grade_code?: string;
        new_price_per_kg_minor: number;
        sync_to_listing?: boolean;
      }>;
    }
  ): Promise<{
    ok: boolean;
    updated_count: number;
    synced_listings: number;
    changes: ProducePriceChangeRecord[];
  }> {
    return produceRequest('POST', '/api/v2/produce/reprice', token, payload, 'prd_rpr');
  },

  recordWastage(
    token: string | null | undefined,
    payload: {
      batch_id?: string | null;
      sku_id?: string;
      item_name?: string;
      reason_code: string;
      wastage_date: string;
      weight_grams: number;
      unit_cost_per_kg_minor?: number;
      notes?: string;
    }
  ): Promise<{ ok: boolean; wastage: ProduceWastageEventRecord; journal_id: string | null }> {
    return produceRequest('POST', '/api/v2/produce/wastage', token, payload, 'prd_wst');
  },

  recordSupplierSettlement(
    token: string | null | undefined,
    payload: {
      farmer_or_farm_name?: string;
      supplier_id?: string | null;
      settlement_date: string;
      payment_method: 'cash' | 'mpesa' | 'bank';
      payment_reference?: string;
      deduction_minor?: number;
      allocations: Array<{ batch_id: string; amount_minor: number }>;
      notes?: string;
    }
  ): Promise<{ ok: boolean; settlement: ProduceSupplierSettlementRecord; journal_id: string | null }> {
    return produceRequest('POST', '/api/v2/produce/settlements', token, payload, 'prd_set');
  },

  recordMarketPriceComparison(
    token: string | null | undefined,
    payload: {
      sku_id?: string | null;
      product_name: string;
      brand?: string;
      market_name: string;
      county?: string;
      qty: number;
      unit: string;
      market_price_minor: number;
      our_price_per_kg_minor?: number;
      recorded_date: string;
      anonymous?: boolean;
      notes?: string;
    }
  ): Promise<{
    ok: boolean;
    comparison: ProduceMarketComparisonRecord;
    market_price_id: string;
    position: 'BELOW_MARKET' | 'AT_MARKET' | 'ABOVE_MARKET';
  }> {
    return produceRequest('POST', '/api/v2/produce/market-prices', token, payload, 'prd_mkt');
  },
};
