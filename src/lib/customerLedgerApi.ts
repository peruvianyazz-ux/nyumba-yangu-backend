import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ArAgeingReport,
  ArCreditLimitEvaluation,
  ArCustomerRecord,
  ArCustomerStatement,
  ArCustomerStatus,
  ArDunningChannel,
  ArDunningLogRecord,
  ArDunningRuleRow,
  ArInvoiceLineInput,
  ArInvoiceRecord,
  ArNoteRecord,
  ArNoteType,
  ArReceiptAllocationInput,
  ArReceiptRecord,
  ArWriteOffRecord,
} from '../shared/customerLedger/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function arRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'ar',
  extraHeaders?: Record<string, string>
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
    ...(extraHeaders || {}),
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

export async function listArCustomers(
  token?: string | null,
  extraHeaders?: Record<string, string>
): Promise<ArCustomerRecord[]> {
  const res = await arRequest<{ ok: boolean; customers: ArCustomerRecord[] }>(
    'GET',
    '/api/v2/ar/customers',
    token,
    undefined,
    'ar',
    extraHeaders
  );
  return res.customers || [];
}

export async function upsertArCustomer(
  input: {
    id?: string;
    name: string;
    phone?: string;
    email?: string;
    kra_pin?: string;
    credit_limit_minor: number;
    credit_limit_enforced?: boolean;
    payment_terms_days?: number;
    receivable_account_code?: string;
    status?: ArCustomerStatus;
    notes?: string;
  },
  token?: string | null,
  extraHeaders?: Record<string, string>
): Promise<ArCustomerRecord> {
  const res = await arRequest<{ ok: boolean; customer: ArCustomerRecord }>(
    'POST',
    '/api/v2/ar/customers',
    token,
    input,
    'arcust',
    extraHeaders
  );
  return res.customer;
}

export async function checkArCustomerCreditLimit(
  input: {
    customer_id?: string;
    customer_name?: string;
    customer_phone?: string;
    amount_minor: number;
    extra_open_exposure_minor?: number;
    as_of_date?: string;
  },
  token?: string | null
): Promise<{
  matched: boolean;
  customer: ArCustomerRecord | null;
  evaluation: ArCreditLimitEvaluation | null;
}> {
  return arRequest(
    'POST',
    '/api/v2/ar/credit-check',
    token,
    input,
    'archeck'
  );
}

export async function listArInvoices(
  customerId?: string,
  token?: string | null
): Promise<ArInvoiceRecord[]> {
  const q = customerId ? `?customer_id=${encodeURIComponent(customerId)}` : '';
  const res = await arRequest<{ ok: boolean; invoices: ArInvoiceRecord[] }>(
    'GET',
    `/api/v2/ar/invoices${q}`,
    token
  );
  return res.invoices || [];
}

export async function createArInvoice(
  input: {
    customer_id: string;
    invoice_no?: string;
    invoice_date?: string;
    due_date?: string;
    receivable_account_code?: string;
    revenue_account_code?: string;
    notes?: string;
    lines: ArInvoiceLineInput[];
  },
  token?: string | null
): Promise<{ invoice: ArInvoiceRecord; journal_id: string }> {
  return arRequest('POST', '/api/v2/ar/invoices', token, input, 'arinv');
}

export async function listArReceipts(
  customerId?: string,
  token?: string | null
): Promise<ArReceiptRecord[]> {
  const q = customerId ? `?customer_id=${encodeURIComponent(customerId)}` : '';
  const res = await arRequest<{ ok: boolean; receipts: ArReceiptRecord[] }>(
    'GET',
    `/api/v2/ar/receipts${q}`,
    token
  );
  return res.receipts || [];
}

export async function createArReceipt(
  input: {
    customer_id: string;
    receipt_no?: string;
    receipt_date?: string;
    payment_method: string;
    payment_reference?: string;
    cash_account_code?: string;
    receivable_account_code?: string;
    amount_minor: number;
    allocations: ArReceiptAllocationInput[];
    notes?: string;
  },
  token?: string | null
): Promise<{ receipt: ArReceiptRecord; journal_id: string }> {
  return arRequest('POST', '/api/v2/ar/receipts', token, input, 'arrcpt');
}

export async function listArNotes(token?: string | null): Promise<ArNoteRecord[]> {
  const res = await arRequest<{ ok: boolean; notes: ArNoteRecord[] }>(
    'GET',
    '/api/v2/ar/notes',
    token
  );
  return res.notes || [];
}

export async function createArNote(
  input: {
    customer_id: string;
    invoice_id?: string;
    note_type: ArNoteType;
    note_no?: string;
    note_date?: string;
    account_code?: string;
    receivable_account_code?: string;
    tax_ty_cd?: string;
    tax_inclusive?: boolean;
    amount_minor: number;
    reason: string;
  },
  token?: string | null
): Promise<{ note: ArNoteRecord; journal_id: string }> {
  return arRequest('POST', '/api/v2/ar/notes', token, input, 'arnote');
}

export async function listArWriteOffs(token?: string | null): Promise<ArWriteOffRecord[]> {
  const res = await arRequest<{ ok: boolean; write_offs: ArWriteOffRecord[] }>(
    'GET',
    '/api/v2/ar/write-offs',
    token
  );
  return res.write_offs || [];
}

export async function requestArWriteOff(
  input: {
    invoice_id: string;
    write_off_date?: string;
    amount_minor: number;
    expense_or_allowance_account_code?: string;
    receivable_account_code?: string;
    reason: string;
  },
  token?: string | null
): Promise<{ write_off: ArWriteOffRecord; approval_id: string }> {
  return arRequest('POST', '/api/v2/ar/write-offs', token, input, 'arwo');
}

export async function getArAgeingReport(
  asOfDate?: string,
  token?: string | null
): Promise<ArAgeingReport> {
  const q = asOfDate ? `?as_of_date=${encodeURIComponent(asOfDate)}` : '';
  const res = await arRequest<{ ok: boolean; report: ArAgeingReport }>(
    'GET',
    `/api/v2/ar/ageing${q}`,
    token
  );
  return res.report;
}

export async function getArCustomerStatement(
  customerId: string,
  opts?: { from_date?: string; to_date?: string; as_of_date?: string },
  token?: string | null
): Promise<ArCustomerStatement> {
  const params = new URLSearchParams();
  if (opts?.from_date) params.set('from_date', opts.from_date);
  if (opts?.to_date) params.set('to_date', opts.to_date);
  if (opts?.as_of_date) params.set('as_of_date', opts.as_of_date);
  const q = params.toString() ? `?${params.toString()}` : '';
  const res = await arRequest<{ ok: boolean; statement: ArCustomerStatement }>(
    'GET',
    `/api/v2/ar/customers/${encodeURIComponent(customerId)}/statement${q}`,
    token
  );
  return res.statement;
}

export async function listArDunningRules(token?: string | null): Promise<ArDunningRuleRow[]> {
  const res = await arRequest<{ ok: boolean; rules: ArDunningRuleRow[] }>(
    'GET',
    '/api/v2/ar/dunning/rules',
    token
  );
  return res.rules || [];
}

export async function upsertArDunningRule(
  input: {
    id?: string;
    stage_code: string;
    days_overdue_min: number;
    days_overdue_max: number | null;
    channel: ArDunningChannel;
    template_text: string;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'NEEDS_VERIFICATION' | 'VERIFIED';
    active?: boolean;
    note?: string;
  },
  token?: string | null
): Promise<ArDunningRuleRow> {
  const res = await arRequest<{ ok: boolean; rule: ArDunningRuleRow }>(
    'POST',
    '/api/v2/ar/dunning/rules',
    token,
    input,
    'ardunrule'
  );
  return res.rule;
}

export async function listArDunningLogs(token?: string | null): Promise<ArDunningLogRecord[]> {
  const res = await arRequest<{ ok: boolean; logs: ArDunningLogRecord[] }>(
    'GET',
    '/api/v2/ar/dunning/logs',
    token
  );
  return res.logs || [];
}

export async function queueArDunningReminders(
  input?: {
    customer_id?: string;
    invoice_id?: string;
    channel?: 'sms' | 'whatsapp_link';
    as_of_date?: string;
  },
  token?: string | null
): Promise<{ queued_count: number; logs: ArDunningLogRecord[] }> {
  return arRequest(
    'POST',
    '/api/v2/ar/dunning/queue',
    token,
    input || {},
    'ardunq'
  );
}
