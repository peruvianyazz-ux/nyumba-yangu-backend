import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type { ApprovalRecord } from '../shared/governance/approvals.ts';
import type {
  ApAgeingReport,
  ApB2cDestinationType,
  ApBillLineInput,
  ApBillRecord,
  ApCreditNoteRecord,
  ApMpesaB2cIntentRecord,
  ApPaymentAllocationInput,
  ApPaymentAllocationRecord,
  ApPaymentRecord,
  ApSupplierRecord,
  ApSupplierStatement,
  ApSupplierStatus,
} from '../shared/supplierLedger/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function apRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'ap',
  explicitIdempotencyKey?: string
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
    headers['Idempotency-Key'] = explicitIdempotencyKey || nextIdempotencyKey(idempotencyPrefix);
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
    const err = new ApiHttpError(
      res.status,
      message,
      errObj?.code || (typeof parsed.code === 'string' ? parsed.code : undefined)
    ) as ApiHttpError & { approval?: ApprovalRecord | null };
    if (parsed.approval && typeof parsed.approval === 'object') {
      err.approval = parsed.approval as ApprovalRecord;
    }
    throw err;
  }

  return parsed as unknown as T;
}

export async function listApSuppliers(token?: string | null): Promise<ApSupplierRecord[]> {
  const res = await apRequest<{ ok: boolean; suppliers: ApSupplierRecord[] }>(
    'GET',
    '/api/v2/ap/suppliers',
    token
  );
  return res.suppliers || [];
}

export async function upsertApSupplier(
  input: {
    id?: string;
    name: string;
    phone?: string;
    email?: string;
    kra_pin?: string;
    mpesa_paybill?: string;
    mpesa_till?: string;
    mpesa_account_no?: string;
    payable_account_code?: string;
    payment_terms_days?: number;
    early_discount_days?: number;
    early_discount_bps?: number;
    credit_limit_minor?: number;
    status?: ApSupplierStatus;
    notes?: string;
  },
  token?: string | null
): Promise<ApSupplierRecord> {
  const res = await apRequest<{ ok: boolean; supplier: ApSupplierRecord }>(
    'POST',
    '/api/v2/ap/suppliers',
    token,
    input,
    'apsup'
  );
  return res.supplier;
}

export async function listApBills(
  supplierId?: string,
  token?: string | null
): Promise<ApBillRecord[]> {
  const q = supplierId ? `?supplier_id=${encodeURIComponent(supplierId)}` : '';
  const res = await apRequest<{ ok: boolean; bills: ApBillRecord[] }>(
    'GET',
    `/api/v2/ap/bills${q}`,
    token
  );
  return res.bills || [];
}

export async function createApBill(
  input: {
    supplier_id: string;
    bill_no: string;
    bill_date?: string;
    due_date?: string;
    payment_terms_days?: number;
    early_discount_days?: number;
    discount_bps?: number;
    discount_due_date?: string;
    payable_account_code?: string;
    expense_or_asset_account_code?: string;
    notes?: string;
    lines: ApBillLineInput[];
  },
  token?: string | null
): Promise<{ bill: ApBillRecord; journal_id: string }> {
  return apRequest('POST', '/api/v2/ap/bills', token, input, 'apbill');
}

export async function listApPayments(
  supplierId?: string,
  token?: string | null
): Promise<{ payments: ApPaymentRecord[]; allocations: ApPaymentAllocationRecord[] }> {
  const q = supplierId ? `?supplier_id=${encodeURIComponent(supplierId)}` : '';
  const res = await apRequest<{
    ok: boolean;
    payments: ApPaymentRecord[];
    allocations: ApPaymentAllocationRecord[];
  }>('GET', `/api/v2/ap/payments${q}`, token);
  return { payments: res.payments || [], allocations: res.allocations || [] };
}

export async function createApPayment(
  input: {
    supplier_id?: string;
    payment_no?: string;
    payment_date?: string;
    payment_method: string;
    payment_reference?: string;
    cash_account_code?: string;
    payable_account_code?: string;
    discount_account_code?: string;
    approval_id?: string;
    record_b2c_intent?: boolean;
    b2c_destination_type?: ApB2cDestinationType;
    b2c_destination_value?: string;
    b2c_account_reference?: string;
    allocations: ApPaymentAllocationInput[];
    notes?: string;
  },
  token?: string | null
): Promise<{
  payment: ApPaymentRecord;
  b2c_intent: ApMpesaB2cIntentRecord | null;
  journal_id: string;
}> {
  return apRequest('POST', '/api/v2/ap/payments', token, input, 'appay');
}

export async function listApB2cIntents(token?: string | null): Promise<ApMpesaB2cIntentRecord[]> {
  const res = await apRequest<{ ok: boolean; intents: ApMpesaB2cIntentRecord[] }>(
    'GET',
    '/api/v2/ap/b2c-intents',
    token
  );
  return res.intents || [];
}

export async function createApB2cIntent(
  input: {
    supplier_id?: string;
    payment_id?: string;
    approval_id?: string;
    destination_type: ApB2cDestinationType;
    destination_value: string;
    account_reference?: string;
    amount_minor: number;
    reason?: string;
  },
  token?: string | null
): Promise<{ intent: ApMpesaB2cIntentRecord }> {
  return apRequest('POST', '/api/v2/ap/b2c-intents', token, input, 'apb2c');
}

export async function listApCreditNotes(token?: string | null): Promise<ApCreditNoteRecord[]> {
  const res = await apRequest<{ ok: boolean; credit_notes: ApCreditNoteRecord[] }>(
    'GET',
    '/api/v2/ap/credit-notes',
    token
  );
  return res.credit_notes || [];
}

export async function createApCreditNote(
  input: {
    supplier_id: string;
    bill_id?: string;
    note_no?: string;
    note_date?: string;
    credit_account_code?: string;
    payable_account_code?: string;
    tax_ty_cd?: string;
    tax_inclusive?: boolean;
    amount_minor: number;
    reason: string;
  },
  token?: string | null
): Promise<{ credit_note: ApCreditNoteRecord; journal_id: string }> {
  return apRequest('POST', '/api/v2/ap/credit-notes', token, input, 'apcn');
}

export async function getApAgeingReport(
  asOfDate?: string,
  token?: string | null
): Promise<ApAgeingReport> {
  const q = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : '';
  const res = await apRequest<{ ok: boolean; report: ApAgeingReport }>(
    'GET',
    `/api/v2/ap/ageing${q}`,
    token
  );
  return res.report;
}

export async function getApSupplierStatement(
  supplierId: string,
  opts?: { from_date?: string; to_date?: string; as_of_date?: string },
  token?: string | null
): Promise<ApSupplierStatement> {
  const params = new URLSearchParams();
  if (opts?.from_date) params.set('from_date', opts.from_date);
  if (opts?.to_date) params.set('to_date', opts.to_date);
  if (opts?.as_of_date) params.set('as_of_date', opts.as_of_date);
  const q = params.toString() ? `?${params.toString()}` : '';
  const res = await apRequest<{ ok: boolean; statement: ApSupplierStatement }>(
    'GET',
    `/api/v2/ap/suppliers/${encodeURIComponent(supplierId)}/statement${q}`,
    token
  );
  return res.statement;
}
