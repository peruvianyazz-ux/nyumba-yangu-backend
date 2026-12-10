import { getStoredToken, resolveApiUrl } from './api.ts';
import type {
  AcademicLevel,
  BookshopImportBatchRecord,
  BookshopPaymentMethod,
  BookshopPolicyRuleKey,
  BookshopPolicyRuleRecord,
  BookshopReport,
  ConsignmentBatchRecord,
  ConsignmentEventRecord,
  ConsignmentSettlementRecord,
  CourseCatalogueRecord,
  EditionObsolescenceStatus,
  IsbnCatalogueRecord,
  ParsedIsbnImportRow,
  SchoolOrderRecord,
  StationeryCategory,
  StationeryItemRecord,
  TermDemandMarker,
} from '../shared/schoolBookshop/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function bookshopRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'schbk'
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

export interface SchoolBookshopBootstrapResponse {
  ok: boolean;
  business_id: string;
  policies: BookshopPolicyRuleRecord[];
  import_batches: BookshopImportBatchRecord[];
  isbn_catalogue: IsbnCatalogueRecord[];
  course_catalogues: CourseCatalogueRecord[];
  stationery_items: StationeryItemRecord[];
  consignment_batches: ConsignmentBatchRecord[];
  consignment_events: ConsignmentEventRecord[];
  consignment_settlements: ConsignmentSettlementRecord[];
  school_orders: SchoolOrderRecord[];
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
  report: BookshopReport;
}

export const schoolBookshopApi = {
  bootstrap(token?: string | null) {
    return bookshopRequest<SchoolBookshopBootstrapResponse>(
      'GET',
      '/api/v2/school-bookshop/bootstrap',
      token
    );
  },

  savePolicy(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      rule_key: BookshopPolicyRuleKey;
      value_int: number;
      unit?: string;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      notes?: string;
    }
  ) {
    return bookshopRequest<{ ok: boolean; policy: BookshopPolicyRuleRecord }>(
      'POST',
      '/api/v2/school-bookshop/policies',
      token,
      payload,
      'schpol'
    );
  },

  importIsbnBatch(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      filename: string;
      file_format: 'CSV' | 'TSV' | 'JSON';
      total_rows: number;
      skipped_rows: number;
      notes?: string;
      rows: ParsedIsbnImportRow[];
    }
  ) {
    return bookshopRequest<{
      ok: boolean;
      batch: BookshopImportBatchRecord;
      imported_count: number;
    }>('POST', '/api/v2/school-bookshop/isbn/import', token, payload, 'isbnimp');
  },

  updateIsbnEntry(
    token: string | null | undefined,
    payload: {
      id: string;
      branch_id?: string;
      academic_level?: AcademicLevel;
      cbc_grade?: string;
      edition?: string;
      stock_qty?: number;
      reorder_level?: number;
      unit_cost_minor?: number;
      sell_price_minor?: number;
      term_demand_marker?: TermDemandMarker;
      term_demand_multiplier_bps?: number;
      obsolescence_status?: EditionObsolescenceStatus;
      superseded_by_isbn?: string | null;
      obsolescence_reason?: string | null;
      obsolete_since_date?: string | null;
    }
  ) {
    return bookshopRequest<{ ok: boolean; entry: IsbnCatalogueRecord }>(
      'POST',
      '/api/v2/school-bookshop/isbn/entry',
      token,
      payload,
      'isbnupd'
    );
  },

  writedownObsoleteIsbn(
    token: string | null | undefined,
    isbnEntryId: string,
    payload: { qty?: number; writedown_bps?: number; reason?: string }
  ) {
    return bookshopRequest<{
      ok: boolean;
      isbn_entry_id: string;
      writedown_minor: number;
      remaining_stock_qty: number;
      journal_id: string;
    }>(
      'POST',
      `/api/v2/school-bookshop/isbn/${encodeURIComponent(isbnEntryId)}/obsolescence-writedown`,
      token,
      payload,
      'obswd'
    );
  },

  saveCourseCatalogue(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      catalogue_code?: string;
      title: string;
      school_name?: string;
      academic_level: AcademicLevel;
      class_or_course_name: string;
      term_label: string;
      academic_year: string;
      student_headcount_est: number;
      notes?: string;
      items?: Array<{
        item_kind: 'ISBN_BOOK' | 'STATIONERY';
        isbn_entry_id?: string | null;
        stationery_item_id?: string | null;
        item_label: string;
        isbn_13?: string | null;
        subject?: string | null;
        qty_per_student: number;
        is_mandatory?: boolean;
        unit_price_minor: number;
      }>;
    }
  ) {
    return bookshopRequest<{ ok: boolean; course: CourseCatalogueRecord }>(
      'POST',
      '/api/v2/school-bookshop/courses',
      token,
      payload,
      'ccat'
    );
  },

  saveStationeryItem(
    token: string | null | undefined,
    payload: {
      id?: string;
      branch_id?: string;
      item_code?: string;
      name: string;
      category: StationeryCategory;
      brand?: string;
      unit: string;
      pack_size: number;
      stock_qty: number;
      reorder_level: number;
      unit_cost_minor: number;
      sell_price_minor: number;
      term_demand_marker: TermDemandMarker;
      term_demand_multiplier_bps?: number;
      tax_category: 'STANDARD' | 'EXEMPT';
      notes?: string;
    }
  ) {
    return bookshopRequest<{ ok: boolean; item: StationeryItemRecord }>(
      'POST',
      '/api/v2/school-bookshop/stationery',
      token,
      payload,
      'stat'
    );
  },

  adjustStationeryStock(
    token: string | null | undefined,
    itemId: string,
    payload: { delta_qty: number }
  ) {
    return bookshopRequest<{ ok: boolean; id: string; stock_qty: number }>(
      'POST',
      `/api/v2/school-bookshop/stationery/${encodeURIComponent(itemId)}/adjust`,
      token,
      payload,
      'stadj'
    );
  },

  createConsignmentBatch(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      batch_no?: string;
      publisher_name: string;
      publisher_contact?: string;
      isbn_entry_id?: string;
      isbn_13: string;
      book_title: string;
      received_date?: string;
      return_deadline_date?: string;
      qty_received: number;
      publisher_unit_cost_minor?: number;
      retail_unit_price_minor: number;
      commission_bps?: number;
      notes?: string;
    }
  ) {
    return bookshopRequest<{ ok: boolean; batch: ConsignmentBatchRecord }>(
      'POST',
      '/api/v2/school-bookshop/consignment/batches',
      token,
      payload,
      'cbat'
    );
  },

  recordConsignmentEvent(
    token: string | null | undefined,
    batchId: string,
    payload: {
      event_type: 'SALE' | 'RETURN';
      qty: number;
      event_date?: string;
      sale_revenue_minor?: number;
      payment_method?: BookshopPaymentMethod;
      notes?: string;
    }
  ) {
    return bookshopRequest<{
      ok: boolean;
      event: ConsignmentEventRecord;
      batch_status: string;
      qty_on_hand: number;
      publisher_payable_due_minor: number;
      journal_id: string | null;
    }>(
      'POST',
      `/api/v2/school-bookshop/consignment/batches/${encodeURIComponent(batchId)}/sale-return`,
      token,
      payload,
      'cevt'
    );
  },

  settleConsignmentBatch(
    token: string | null | undefined,
    payload: {
      batch_id: string;
      qty_settled?: number;
      gross_publisher_amount_minor?: number;
      payment_method: BookshopPaymentMethod;
      payment_reference?: string;
      settlement_date?: string;
      notes?: string;
    }
  ) {
    return bookshopRequest<{
      ok: boolean;
      settlement: ConsignmentSettlementRecord;
      batch_status: string;
      remaining_payable_minor: number;
    }>(
      'POST',
      '/api/v2/school-bookshop/consignment/settlements',
      token,
      payload,
      'cset'
    );
  },

  createSchoolOrder(
    token: string | null | undefined,
    payload: {
      branch_id?: string;
      school_name: string;
      contact_person?: string;
      contact_phone?: string;
      school_kra_pin?: string;
      catalogue_id?: string;
      academic_term: string;
      academic_year: string;
      status?: 'QUOTATION' | 'CONFIRMED';
      quote_date?: string;
      valid_until_date?: string;
      expected_delivery_date?: string;
      discount_minor?: number;
      deposit_paid_minor?: number;
      payment_method?: BookshopPaymentMethod;
      notes?: string;
      lines: Array<{
        item_kind: 'ISBN_BOOK' | 'STATIONERY';
        isbn_entry_id?: string;
        stationery_item_id?: string;
        isbn_13?: string;
        description: string;
        qty_ordered: number;
        unit_price_minor: number;
        unit_cost_minor: number;
        tax_exempt?: boolean;
        is_consignment?: boolean;
      }>;
    }
  ) {
    return bookshopRequest<{ ok: boolean; order: SchoolOrderRecord }>(
      'POST',
      '/api/v2/school-bookshop/school-orders',
      token,
      payload,
      'schord'
    );
  },

  addSchoolOrderDeposit(
    token: string | null | undefined,
    orderId: string,
    payload: {
      deposit_minor: number;
      payment_method: BookshopPaymentMethod;
      payment_date?: string;
    }
  ) {
    return bookshopRequest<{
      ok: boolean;
      order_id: string;
      deposit_paid_minor: number;
      balance_due_minor: number;
      status: string;
      journal_id: string;
    }>(
      'POST',
      `/api/v2/school-bookshop/school-orders/${encodeURIComponent(orderId)}/deposit`,
      token,
      payload,
      'schdep'
    );
  },

  fulfillSchoolOrder(
    token: string | null | undefined,
    orderId: string,
    payload: {
      final_payment_method?: BookshopPaymentMethod;
      fulfill_date?: string;
    }
  ) {
    return bookshopRequest<{
      ok: boolean;
      order_id: string;
      status: string;
      fulfillment_journal_id: string;
    }>(
      'POST',
      `/api/v2/school-bookshop/school-orders/${encodeURIComponent(orderId)}/fulfill`,
      token,
      payload,
      'schful'
    );
  },
};
