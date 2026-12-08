import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  BatchStatus,
  FefoAllocationResult,
  ItemBatchLotRecord,
  ItemModelBundle,
  ItemModelPolicyRecord,
  ItemModelProfile,
  ItemRentalContractRecord,
  ItemSerialUnitRecord,
  ItemUnitConversion,
  ItemVariantMatrixInput,
  ItemVariantRecord,
  PickingPolicy,
  RentalRateUnit,
  StockDimension,
  VerificationStatus,
} from '../shared/inventory/itemModel.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function itemModelRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'im'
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

  return parsed as unknown as T;
}

export interface ItemModelCatalogResponse {
  ok: boolean;
  business_id: string;
  branch_id: string;
  profiles: ItemModelProfile[];
  conversions: ItemUnitConversion[];
  variants: ItemVariantRecord[];
  batches: ItemBatchLotRecord[];
  serials: ItemSerialUnitRecord[];
  rentals: ItemRentalContractRecord[];
  policies: ItemModelPolicyRecord[];
}

export function indexItemModelCatalogBySku(
  catalog: Partial<ItemModelCatalogResponse> | null | undefined
): Record<string, ItemModelBundle> {
  const map: Record<string, ItemModelBundle> = {};
  const ensure = (skuId: string): ItemModelBundle => {
    if (!map[skuId]) {
      map[skuId] = {
        profile: null,
        conversions: [],
        variants: [],
        batches: [],
        serials: [],
        rentals: [],
      };
    }
    return map[skuId];
  };

  for (const p of catalog?.profiles || []) {
    ensure(p.sku_id).profile = p;
  }
  for (const c of catalog?.conversions || []) {
    ensure(c.sku_id).conversions.push(c);
  }
  for (const v of catalog?.variants || []) {
    ensure(v.sku_id).variants.push(v);
  }
  for (const b of catalog?.batches || []) {
    ensure(b.sku_id).batches.push(b);
  }
  for (const s of catalog?.serials || []) {
    ensure(s.sku_id).serials.push(s);
  }
  for (const r of catalog?.rentals || []) {
    ensure(r.sku_id).rentals?.push(r);
  }
  return map;
}

const ITEM_MODEL_CACHE_PREFIX = 'maze_item_model_catalog_v1:';

export function saveCachedItemModelCatalog(
  uid: string,
  catalog: ItemModelCatalogResponse
): void {
  try {
    if (typeof localStorage === 'undefined' || !uid) return;
    localStorage.setItem(`${ITEM_MODEL_CACHE_PREFIX}${uid}`, JSON.stringify(catalog));
  } catch {
    // ignore storage quota failures cleanly
  }
}

export function loadCachedItemModelCatalog(uid: string): ItemModelCatalogResponse | null {
  try {
    if (typeof localStorage === 'undefined' || !uid) return null;
    const raw = localStorage.getItem(`${ITEM_MODEL_CACHE_PREFIX}${uid}`);
    if (!raw) return null;
    return JSON.parse(raw) as ItemModelCatalogResponse;
  } catch {
    return null;
  }
}

export const itemModelApi = {
  getCatalog(
    token?: string | null,
    opts?: { sku_id?: string; branch_id?: string; vertical_id?: string }
  ): Promise<ItemModelCatalogResponse> {
    const qs = new URLSearchParams();
    if (opts?.sku_id) qs.set('sku_id', opts.sku_id);
    if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
    if (opts?.vertical_id) qs.set('vertical_id', opts.vertical_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return itemModelRequest<ItemModelCatalogResponse>(
      'GET',
      `/api/v2/item-model/catalog${suffix}`,
      token
    );
  },

  saveProfile(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      branch_id?: string;
      stock_dimension: StockDimension;
      base_unit: string;
      allow_fractional_qty?: boolean;
      shelf_life_days?: number | null;
      min_sell_remaining_days?: number;
      picking_policy?: PickingPolicy;
      track_variants?: boolean;
      track_serials?: boolean;
      track_batches?: boolean;
      is_rental_asset?: boolean;
      rental_rate_unit?: RentalRateUnit;
      rental_rate_kes?: number;
      rental_deposit_kes?: number;
      notes?: string;
      verification_status?: VerificationStatus;
    }
  ): Promise<{ ok: boolean; profile: ItemModelProfile }> {
    return itemModelRequest('POST', '/api/v2/item-model/profile', token, payload, 'im_prof');
  },

  saveConversions(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      base_unit: string;
      conversions: Array<{
        id?: string;
        unit_code: string;
        unit_label?: string;
        parent_unit_code?: string | null;
        units_per_parent?: number;
        to_base_factor?: number;
        barcode?: string | null;
        sell_price_kes?: number | null;
        cost_price_kes?: number | null;
        is_default_pos?: boolean;
        is_purchase_default?: boolean;
        active?: boolean;
      }>;
    }
  ): Promise<{ ok: boolean; sku_id: string; conversions: ItemUnitConversion[] }> {
    return itemModelRequest(
      'POST',
      '/api/v2/item-model/conversions',
      token,
      payload,
      'im_conv'
    );
  },

  saveVariants(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      sku_code?: string;
      branch_id?: string;
      replace_all?: boolean;
      matrix?: ItemVariantMatrixInput;
      variants?: Array<{
        id?: string;
        variant_code?: string;
        barcode?: string | null;
        size?: string | null;
        colour?: string | null;
        style?: string | null;
        season?: string | null;
        price_override_kes?: number | null;
        cost_override_kes?: number | null;
        stock_qty?: number;
        reorder_level?: number;
        active?: boolean;
      }>;
    }
  ): Promise<{ ok: boolean; sku_id: string; variants: ItemVariantRecord[] }> {
    return itemModelRequest('POST', '/api/v2/item-model/variants', token, payload, 'im_var');
  },

  saveBatch(
    token: string | null | undefined,
    payload: {
      id?: string;
      sku_id: string;
      variant_id?: string | null;
      branch_id?: string;
      batch_no: string;
      lot_code?: string | null;
      mfg_date?: string | null;
      expiry_date?: string | null;
      shelf_life_days?: number | null;
      received_date?: string;
      qty_on_hand: number;
      unit_cost_kes?: number;
      status?: BatchStatus;
      notes?: string;
    }
  ): Promise<{ ok: boolean; batch: ItemBatchLotRecord }> {
    return itemModelRequest('POST', '/api/v2/item-model/batches', token, payload, 'im_bat');
  },

  saveSerials(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      branch_id?: string;
      skip_imei_luhn?: boolean;
      serials: Array<{
        id?: string;
        variant_id?: string | null;
        serial_no: string;
        imei_1?: string | null;
        imei_2?: string | null;
        asset_tag?: string | null;
        condition_grade?: string | null;
        warranty_months?: number | null;
        notes?: string | null;
      }>;
    }
  ): Promise<{ ok: boolean; sku_id: string; serials: ItemSerialUnitRecord[] }> {
    return itemModelRequest('POST', '/api/v2/item-model/serials', token, payload, 'im_ser');
  },

  fefoPick(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      qty: number;
      variant_id?: string | null;
      branch_id?: string;
      vertical_id?: string;
      as_of_date?: string;
      commit?: boolean;
    }
  ): Promise<{ ok: boolean; committed: boolean; allocation: FefoAllocationResult }> {
    return itemModelRequest('POST', '/api/v2/item-model/fefo-pick', token, payload, 'im_fefo');
  },

  issueRental(
    token: string | null | undefined,
    payload: {
      sku_id: string;
      variant_id?: string | null;
      serial_unit_id?: string | null;
      customer_name: string;
      customer_phone?: string;
      start_at?: string;
      due_at?: string;
      rate_unit: RentalRateUnit;
      rate_kes: number;
      deposit_kes?: number;
      periods_billed?: number;
      payment_method?: string;
      notes?: string;
    }
  ): Promise<{ ok: boolean; contract: ItemRentalContractRecord }> {
    return itemModelRequest(
      'POST',
      '/api/v2/item-model/rentals',
      token,
      { action: 'issue', ...payload },
      'im_rent'
    );
  },

  returnRental(
    token: string | null | undefined,
    payload: {
      contract_id: string;
      damage_fee_kes?: number;
    }
  ): Promise<{ ok: boolean; contract: ItemRentalContractRecord }> {
    return itemModelRequest(
      'POST',
      '/api/v2/item-model/rentals',
      token,
      { action: 'return', ...payload },
      'im_rret'
    );
  },
};
