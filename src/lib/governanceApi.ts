import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ApprovalRecord,
  BusinessExpenseRecord,
  SupplierInvoiceRecord,
} from '../shared/governance/approvals.ts';
import type {
  AuditChainVerifyResult,
  AuditEventRecord,
} from '../shared/governance/auditChain.ts';
import type {
  BusinessRuleRow,
  RuleAction,
  RuleEvaluationOutcome,
  RuleFlow,
  RuleOperator,
} from '../shared/rules.ts';

export interface StaffActorHeaders {
  staffId?: string | null;
  staffRole?: string | null;
}

export interface AuditVerifyApiResponse extends AuditChainVerifyResult {
  ok: boolean;
  business_id: string;
  has_more: boolean;
  next_cursor_seq: number | null;
}

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function governanceRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  opts?: {
    idempotencyPrefix?: string;
    staffHeaders?: StaffActorHeaders;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (opts?.staffHeaders?.staffId) {
    headers['x-staff-id'] = opts.staffHeaders.staffId;
  }
  if (opts?.staffHeaders?.staffRole) {
    headers['x-staff-role'] = opts.staffHeaders.staffRole;
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(opts?.idempotencyPrefix || 'gov');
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
    throw new ApiHttpError(res.status, message, errObj?.code || (typeof parsed.code === 'string' ? parsed.code : undefined));
  }

  return parsed as unknown as T;
}

export const governanceApi = {
  listAuditEvents(
    token?: string | null,
    limit = 50,
    beforeSeq?: number | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    business_id: string;
    events: AuditEventRecord[];
    has_more: boolean;
    next_before_seq: number | null;
  }> {
    const qs = new URLSearchParams({ limit: String(limit) });
    if (beforeSeq) qs.set('before_seq', String(beforeSeq));
    return governanceRequest('GET', `/api/v2/business/audit/events?${qs.toString()}`, token, undefined, {
      staffHeaders,
    });
  },

  verifyAuditChain(
    token?: string | null,
    sinceSeq = 1,
    limit = 200,
    staffHeaders?: StaffActorHeaders
  ): Promise<AuditVerifyApiResponse> {
    const qs = new URLSearchParams({
      since_seq: String(sinceSeq),
      limit: String(limit),
    });
    return governanceRequest('GET', `/api/v2/business/audit/verify?${qs.toString()}`, token, undefined, {
      staffHeaders,
    });
  },

  listRules(
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; business_id: string; rules: BusinessRuleRow[] }> {
    return governanceRequest('GET', '/api/v2/business/rules', token, undefined, { staffHeaders });
  },

  saveRule(
    payload: {
      id?: string;
      branch_id?: string;
      flow: RuleFlow | string;
      name: string;
      metric: string;
      op: RuleOperator;
      threshold: number;
      action: RuleAction;
      required_approvals?: number;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
      active?: boolean;
      note?: string | null;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; business_id: string; rule: BusinessRuleRow }> {
    return governanceRequest('POST', '/api/v2/business/rules', token, payload, {
      idempotencyPrefix: 'rule',
      staffHeaders,
    });
  },

  evaluateRules(
    payload: {
      flow: RuleFlow | string;
      branch_id?: string;
      as_of_date?: string;
      metrics: Record<string, number>;
      mode?: 'preview' | 'enforce';
      entity_type?: string;
      entity_id?: string;
      summary?: string;
      amount_minor?: number;
      approval_id?: string;
      payload?: Record<string, unknown>;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    allowed: boolean;
    outcome: RuleEvaluationOutcome;
    approval?: ApprovalRecord | null;
  }> {
    return governanceRequest('POST', '/api/v2/business/rules/evaluate', token, payload, {
      idempotencyPrefix: 'ruleeval',
      staffHeaders,
    });
  },

  listApprovals(
    status?: string,
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    business_id: string;
    actor_uid: string;
    approvals: ApprovalRecord[];
  }> {
    const qs = status && status !== 'ALL' ? `?status=${encodeURIComponent(status)}` : '';
    return governanceRequest('GET', `/api/v2/business/approvals${qs}`, token, undefined, {
      staffHeaders,
    });
  },

  decideApproval(
    approvalId: string,
    payload: {
      decision: 'APPROVE' | 'REJECT';
      note?: string;
      approver_name?: string;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    business_id: string;
    approval: ApprovalRecord;
    posted_journal_id: string | null;
  }> {
    return governanceRequest(
      'POST',
      `/api/v2/business/approvals/${encodeURIComponent(approvalId)}/decide`,
      token,
      payload,
      {
        idempotencyPrefix: 'apr_dec',
        staffHeaders,
      }
    );
  },

  listSupplierInvoices(
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; business_id: string; invoices: SupplierInvoiceRecord[] }> {
    return governanceRequest('GET', '/api/v2/business/supplier-invoices', token, undefined, {
      staffHeaders,
    });
  },

  createSupplierInvoice(
    payload: {
      invoice_no: string;
      supplier_name: string;
      supplier_kra_pin?: string;
      branch_id?: string;
      invoice_date?: string;
      due_date?: string;
      total_minor: number;
      tax_ty_cd?: string;
      tax_inclusive?: boolean;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    business_id: string;
    invoice: SupplierInvoiceRecord;
    approval_id: string;
  }> {
    return governanceRequest('POST', '/api/v2/business/supplier-invoices', token, payload, {
      idempotencyPrefix: 'sinv',
      staffHeaders,
    });
  },

  paySupplierInvoice(
    invoiceId: string,
    payload: {
      payment_method: 'cash' | 'mpesa' | 'bank_transfer' | 'card' | 'wallet_qr';
      payment_reference?: string;
      paid_date?: string;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    business_id: string;
    invoice: SupplierInvoiceRecord;
    journal_id: string | null;
  }> {
    return governanceRequest(
      'POST',
      `/api/v2/business/supplier-invoices/${encodeURIComponent(invoiceId)}/pay`,
      token,
      payload,
      {
        idempotencyPrefix: 'sinv_pay',
        staffHeaders,
      }
    );
  },

  listExpenses(
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; business_id: string; expenses: BusinessExpenseRecord[] }> {
    return governanceRequest('GET', '/api/v2/business/expenses', token, undefined, {
      staffHeaders,
    });
  },

  submitExpense(
    payload: {
      title: string;
      payee_name?: string;
      branch_id?: string;
      expense_date?: string;
      category_code?: string;
      payment_method?: string;
      total_minor: number;
      tax_ty_cd?: string;
      tax_inclusive?: boolean;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{
    ok: boolean;
    business_id: string;
    expense: BusinessExpenseRecord;
    approval_id: string;
  }> {
    return governanceRequest('POST', '/api/v2/business/expenses', token, payload, {
      idempotencyPrefix: 'exp',
      staffHeaders,
    });
  },
};
