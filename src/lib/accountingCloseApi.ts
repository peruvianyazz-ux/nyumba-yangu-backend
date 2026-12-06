import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  AccountingCloseRuleRow,
  EquityTxType,
  PeriodChecklistResult,
  PriorPeriodAdjustmentType,
  ProvisionKind,
  ProvisionMovementType,
  ScheduleCadence,
  ScheduleType,
} from '../shared/accountingClose/closeEngine.ts';
import type { AccountingPeriodStatus } from '../shared/accounting/posting.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function closeRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'close'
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

export interface AccountingPeriodRow {
  business_id: string;
  period_ym: string;
  status: AccountingPeriodStatus;
  fiscal_year?: number | null;
  soft_closed_by?: string | null;
  soft_closed_at?: string | null;
  closed_by?: string | null;
  closed_at?: string | null;
  closing_journal_id?: string | null;
  locked_by?: string | null;
  locked_at?: string | null;
  lock_reason?: string | null;
  opened_next_period_ym?: string | null;
  updated_at: string;
}

export interface DailyCloseRow {
  id: string;
  business_id: string;
  branch_id: string;
  close_date: string;
  period_ym: string;
  status: string;
  sales_count: number;
  gross_sales_minor: number;
  tax_minor: number;
  cash_minor: number;
  mpesa_minor: number;
  card_bank_minor: number;
  unreconciled_count: number;
  unapproved_count: number;
  unposted_count: number;
  closed_by: string;
  closed_at: string;
  notes?: string | null;
}

export interface AnnualCloseRow {
  id: string;
  business_id: string;
  fiscal_year: number;
  start_period_ym: string;
  end_period_ym: string;
  close_date: string;
  total_revenue_minor: number;
  total_expense_minor: number;
  net_profit_minor: number;
  closing_journal_id: string;
  next_fiscal_year: number;
  opened_next_period_ym: string;
  closed_by: string;
  closed_at: string;
}

export interface PriorPeriodAdjustmentRow {
  id: string;
  target_period_ym: string;
  adjustment_date: string;
  adjustment_type: PriorPeriodAdjustmentType;
  description: string;
  amount_minor: number;
  debit_account_code: string;
  credit_account_code: string;
  journal_id: string;
  created_by: string;
  created_at: string;
}

export interface AccountingScheduleRow {
  id: string;
  schedule_type: ScheduleType;
  title: string;
  counterparty?: string | null;
  source_account_code: string;
  recognition_account_code: string;
  settlement_account_code?: string | null;
  total_minor: number;
  recognized_minor: number;
  periods_total: number;
  periods_recognized: number;
  start_period_ym: string;
  next_release_date: string;
  cadence: ScheduleCadence;
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  origin_journal_id?: string | null;
  verification_status: string;
}

export interface AccountingScheduleLineRow {
  id: string;
  schedule_id: string;
  seq: number;
  period_ym: string;
  release_date: string;
  amount_minor: number;
  status: 'PENDING' | 'POSTED' | 'SKIPPED';
  journal_id?: string | null;
  posted_at?: string | null;
}

export interface ProvisionRow {
  id: string;
  kind: ProvisionKind;
  title: string;
  category: string;
  probability_bps: number;
  provision_account_code: string;
  expense_account_code: string;
  initial_minor: number;
  utilised_minor: number;
  released_minor: number;
  remaining_minor: number;
  effective_date: string;
  status: 'DISCLOSED_ONLY' | 'ACTIVE' | 'UTILISED' | 'RELEASED' | 'CLOSED';
  create_journal_id?: string | null;
  notes?: string | null;
  verification_status: string;
}

export interface EquityAccountSummaryRow {
  account_code: string;
  name: string;
  subtype?: string | null;
  normal_side: string;
  debit_minor: number;
  credit_minor: number;
  net_minor: number;
}

export interface EquityTransactionRow {
  id: string;
  tx_type: EquityTxType;
  stakeholder_name?: string | null;
  equity_account_code: string;
  counterpart_account_code: string;
  amount_minor: number;
  tx_date: string;
  journal_id: string;
  memo: string;
  created_by: string;
}

export interface SuspenseJournalRow {
  id: string;
  entry_date: string;
  period_ym: string;
  source_type: string;
  source_id?: string | null;
  memo: string;
  total_debit_minor: number;
  total_credit_minor: number;
  total_debit_kes: number;
  total_credit_kes: number;
  suspense_cleared_by_journal_id?: string | null;
  reversed_by_journal_id?: string | null;
  created_at: string;
}

export interface CloseOverviewResponse {
  ok: boolean;
  business_id: string;
  period_ym: string;
  checklist: PeriodChecklistResult;
  periods: AccountingPeriodRow[];
  daily_closes: DailyCloseRow[];
  annual_closes: AnnualCloseRow[];
  prior_period_adjustments: PriorPeriodAdjustmentRow[];
  schedules: AccountingScheduleRow[];
  due_schedule_lines: AccountingScheduleLineRow[];
  provisions: ProvisionRow[];
  equity_transactions: EquityTransactionRow[];
  close_rules: AccountingCloseRuleRow[];
}

export const accountingCloseApi = {
  getOverview(token: string | null | undefined, periodYm: string): Promise<CloseOverviewResponse> {
    const qs = new URLSearchParams({ period_ym: periodYm });
    return closeRequest('GET', `/api/v2/accounting/close/overview?${qs.toString()}`, token);
  },

  runDailyClose(
    token: string | null | undefined,
    payload: { close_date: string; branch_id?: string; notes?: string; force_override?: boolean }
  ): Promise<{ ok: boolean; daily_close: DailyCloseRow; checklist: PeriodChecklistResult }> {
    return closeRequest('POST', '/api/v2/accounting/close/daily', token, payload, 'dclose');
  },

  runMonthlyClose(
    token: string | null | undefined,
    payload: {
      period_ym: string;
      target_status: AccountingPeriodStatus;
      reason?: string;
      release_due_schedules?: boolean;
      force_override?: boolean;
    }
  ): Promise<{ ok: boolean; period_ym: string; status: AccountingPeriodStatus; checklist: PeriodChecklistResult }> {
    return closeRequest('POST', '/api/v2/accounting/close/monthly', token, payload, 'mclose');
  },

  runAnnualClose(
    token: string | null | undefined,
    payload: { fiscal_year: number; close_date?: string; force_override?: boolean }
  ): Promise<{ ok: boolean; annual_close: AnnualCloseRow; opened_next_periods: string[] }> {
    return closeRequest('POST', '/api/v2/accounting/close/annual', token, payload, 'aclose');
  },

  createPriorPeriodAdjustment(
    token: string | null | undefined,
    payload: {
      target_period_ym: string;
      adjustment_date: string;
      adjustment_type: PriorPeriodAdjustmentType;
      debit_account_code: string;
      credit_account_code: string;
      amount_minor: number;
      description: string;
    }
  ): Promise<{ ok: boolean; adjustment_id: string }> {
    return closeRequest(
      'POST',
      '/api/v2/accounting/close/prior-period-adjustments',
      token,
      payload,
      'ppa'
    );
  },

  createSchedule(
    token: string | null | undefined,
    payload: {
      schedule_type: ScheduleType;
      title: string;
      counterparty?: string;
      source_account_code?: string;
      recognition_account_code?: string;
      settlement_account_code?: string;
      total_minor: number;
      periods_total: number;
      start_period_ym: string;
      release_day?: number;
      cadence?: ScheduleCadence;
      entry_date?: string;
      tax_ty_cd?: string;
      tax_inclusive?: boolean;
    }
  ): Promise<{ ok: boolean; schedule_id: string }> {
    return closeRequest('POST', '/api/v2/accounting/close/schedules', token, payload, 'sched');
  },

  releaseDueSchedules(
    token: string | null | undefined,
    payload: { as_of_date: string; schedule_id?: string; line_id?: string }
  ): Promise<{ ok: boolean; released_count: number; skipped_locked_count: number }> {
    return closeRequest(
      'POST',
      '/api/v2/accounting/close/schedules/release-due',
      token,
      payload,
      'srel'
    );
  },

  createProvision(
    token: string | null | undefined,
    payload: {
      kind: ProvisionKind;
      title: string;
      category: string;
      probability_bps: number;
      amount_minor: number;
      effective_date: string;
      provision_account_code?: string;
      expense_account_code?: string;
      notes?: string;
    }
  ): Promise<{ ok: boolean; provision_id: string; status: string }> {
    return closeRequest('POST', '/api/v2/accounting/close/provisions', token, payload, 'prov');
  },

  moveProvision(
    token: string | null | undefined,
    provisionId: string,
    payload: {
      movement_type: Extract<ProvisionMovementType, 'UTILISE' | 'RELEASE'>;
      amount_minor: number;
      counterpart_account_code?: string;
      movement_date: string;
      memo?: string;
    }
  ): Promise<{ ok: boolean; provision_id: string; status: string; remaining_minor: number }> {
    return closeRequest(
      'POST',
      `/api/v2/accounting/close/provisions/${encodeURIComponent(provisionId)}/move`,
      token,
      payload,
      'pmov'
    );
  },

  getEquity(token: string | null | undefined): Promise<{
    ok: boolean;
    equity_accounts: EquityAccountSummaryRow[];
    transactions: EquityTransactionRow[];
  }> {
    return closeRequest('GET', '/api/v2/accounting/close/equity', token);
  },

  postEquityTransaction(
    token: string | null | undefined,
    payload: {
      tx_type: EquityTxType;
      stakeholder_name?: string;
      equity_account_code?: string;
      counterpart_account_code?: string;
      amount_minor: number;
      tx_date: string;
      memo?: string;
    }
  ): Promise<{ ok: boolean; equity_tx_id: string }> {
    return closeRequest('POST', '/api/v2/accounting/close/equity', token, payload, 'eqtx');
  },

  listSuspense(
    token: string | null | undefined,
    includeCleared = false
  ): Promise<{ ok: boolean; suspense_journals: SuspenseJournalRow[] }> {
    return closeRequest(
      'GET',
      `/api/v2/accounting/suspense?include_cleared=${includeCleared ? 'true' : 'false'}`,
      token
    );
  },

  parkSuspense(
    token: string | null | undefined,
    payload: {
      entry_date: string;
      source_id: string;
      counterpart_account_code: string;
      direction: 'INFLOW' | 'OUTFLOW';
      amount_minor: number;
      memo: string;
    }
  ): Promise<{ ok: boolean }> {
    return closeRequest(
      'POST',
      '/api/v2/accounting/journals',
      token,
      {
        ...payload,
        entry_kind: 'SUSPENSE',
        source_type: 'MANUAL',
      },
      'susp'
    );
  },

  clearSuspense(
    token: string | null | undefined,
    journalId: string,
    payload: {
      clear_date: string;
      memo?: string;
      allocations: Array<{ account_code: string; amount_minor: number; line_memo?: string }>;
    }
  ): Promise<{ ok: boolean }> {
    return closeRequest(
      'POST',
      `/api/v2/accounting/journals/${encodeURIComponent(journalId)}/clear-suspense`,
      token,
      payload,
      'sclr'
    );
  },

  verifyCloseRule(
    token: string | null | undefined,
    payload: {
      id: string;
      rule_code: string;
      rule_name: string;
      numeric_value: number;
      effective_from: string;
      verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
    }
  ): Promise<{ ok: boolean }> {
    return closeRequest('POST', '/api/v2/accounting/close/rules', token, payload, 'rule');
  },
};
