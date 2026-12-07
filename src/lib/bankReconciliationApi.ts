import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  AutoMatchProposal,
  BankReconciliationRuleRow,
  BankReconciliationSignoffRecord,
  BankStatementLineRecord,
  C2bPoolReconcileCandidate,
  LedgerReconcileCandidate,
  NormalizedStatementLineInput,
  ReconAccountCode,
  ReconJournalKind,
  StatementFormat,
  UnreconciledItemsReport,
} from '../shared/bankReconciliation/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function reconRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'brecon'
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

export interface BankReconSummaryResponse {
  ok: boolean;
  business_id: string;
  account_code: ReconAccountCode;
  period_ym: string;
  gl_closing_minor: number;
  rules: BankReconciliationRuleRow[];
  statement_lines: BankStatementLineRecord[];
  ledger_candidates: LedgerReconcileCandidate[];
  c2b_pool: C2bPoolReconcileCandidate[];
  unreconciled_report: UnreconciledItemsReport;
  signoff: BankReconciliationSignoffRecord | null;
  recent_imports: Array<{
    id: string;
    file_name: string;
    statement_format: StatementFormat;
    row_count: number;
    inserted_count: number;
    skipped_duplicate_count: number;
    created_at: string;
  }>;
}

export async function getBankReconSummary(
  accountCode: ReconAccountCode,
  periodYm: string,
  token?: string | null
): Promise<BankReconSummaryResponse> {
  const q = new URLSearchParams({ account_code: accountCode, period_ym: periodYm });
  return reconRequest<BankReconSummaryResponse>(
    'GET',
    `/api/v2/bank-reconciliation/summary?${q.toString()}`,
    token
  );
}

export async function importBankStatementLines(
  input: {
    account_code: ReconAccountCode;
    statement_format: StatementFormat | 'AUTO';
    file_name: string;
    file_hash?: string;
    lines: NormalizedStatementLineInput[];
  },
  token?: string | null
): Promise<{
  ok: boolean;
  import_id: string;
  inserted_count: number;
  skipped_duplicate_count: number;
}> {
  return reconRequest(
    'POST',
    '/api/v2/bank-reconciliation/import',
    token,
    input,
    'bimp'
  );
}

export async function runBankAutoMatch(
  input: {
    account_code: ReconAccountCode;
    period_ym: string;
    claim_c2b_pool?: boolean;
  },
  token?: string | null
): Promise<{
  ok: boolean;
  matched_count: number;
  ambiguous_count: number;
  proposals: AutoMatchProposal[];
}> {
  return reconRequest(
    'POST',
    '/api/v2/bank-reconciliation/auto-match',
    token,
    input,
    'bauto'
  );
}

export async function manualMatchStatementLine(
  input: {
    statement_line_id: string;
    target_type: 'JOURNAL_LINE' | 'C2B_POOL';
    journal_line_id?: string;
    c2b_trans_id?: string;
    claim_c2b_pool?: boolean;
    reason?: string;
  },
  token?: string | null
): Promise<{ ok: boolean }> {
  return reconRequest(
    'POST',
    '/api/v2/bank-reconciliation/manual-match',
    token,
    input,
    'bman'
  );
}

export async function unmatchStatementLine(
  statementLineId: string,
  token?: string | null
): Promise<{ ok: boolean }> {
  return reconRequest(
    'POST',
    '/api/v2/bank-reconciliation/unmatch',
    token,
    { statement_line_id: statementLineId },
    'bunm'
  );
}

export async function createJournalFromStatementLine(
  input: {
    statement_line_id: string;
    kind: ReconJournalKind;
    counterpart_account_code?: string;
    tax_ty_cd?: string;
    memo?: string;
  },
  token?: string | null
): Promise<{
  ok: boolean;
  journal_id: string;
  net_minor: number;
  tax_minor: number;
  total_minor: number;
}> {
  return reconRequest(
    'POST',
    '/api/v2/bank-reconciliation/create-journal',
    token,
    input,
    'bjrn'
  );
}

export async function signOffBankReconPeriod(
  input: {
    account_code: ReconAccountCode;
    period_ym: string;
    statement_opening_minor: number;
    statement_closing_minor: number;
    status?: 'SIGNED_OFF' | 'REOPENED';
    notes?: string;
  },
  token?: string | null
): Promise<{ ok: boolean; signoff: BankReconciliationSignoffRecord }> {
  return reconRequest(
    'POST',
    '/api/v2/bank-reconciliation/sign-off',
    token,
    input,
    'bsign'
  );
}

export async function saveBankReconRule(
  input: {
    id?: string;
    rule_code: string;
    rule_name: string;
    numeric_value: number;
    text_value?: string | null;
    effective_from: string;
    verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
    note?: string;
  },
  token?: string | null
): Promise<{ ok: boolean; rule: BankReconciliationRuleRow }> {
  return reconRequest(
    'POST',
    '/api/v2/bank-reconciliation/rules',
    token,
    input,
    'brul'
  );
}
