import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ConsolidatedStatementResult,
  FxPolicyRuleRecord,
  FxRateRecord,
  FxRateType,
  IntercompanyTxKind,
  LegalEntityCurrencyConfig,
  TreasuryLiquidityScheduleResult,
  VerificationStatus,
} from '../shared/treasuryFx/engine.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function treasuryFxRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'tfx'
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

export interface TreasuryFxOverviewResponse {
  ok: boolean;
  period_ym: string;
  presentation_currency: string;
  entities: LegalEntityCurrencyConfig[];
  branches: Array<{
    id: string;
    legal_entity_id: string;
    code: string;
    name: string;
    is_default: number;
    active: number;
  }>;
  rates: FxRateRecord[];
  policies: FxPolicyRuleRecord[];
  active_policy: FxPolicyRuleRecord;
  fx_transactions: Array<{
    id: string;
    tx_date: string;
    tx_type: 'FX_JOURNAL' | 'FX_SETTLEMENT';
    source_ref: string;
    trans_currency: string;
    functional_currency: string;
    booked_rate_micros: number;
    settled_rate_micros: number | null;
    trans_amount_minor: number;
    booked_functional_minor: number;
    settled_functional_minor: number;
    realised_fx_delta_minor: number;
    journal_id: string;
  }>;
  revaluations: Array<{
    id: string;
    period_ym: string;
    as_of_date: string;
    functional_currency: string;
    total_unrealised_delta_minor: number;
    journal_id: string;
    status: string;
  }>;
  intercompany_transactions: Array<{
    id: string;
    tx_date: string;
    source_entity_id: string;
    target_entity_id: string;
    source_branch_id: string;
    target_branch_id: string;
    tx_kind: IntercompanyTxKind;
    description: string;
    trans_currency: string;
    fx_rate_micros: number;
    trans_amount_minor: number;
    functional_amount_minor: number;
    source_journal_id: string;
    mirror_journal_id: string;
    elimination_journal_id: string | null;
    status: string;
  }>;
  treasury: TreasuryLiquidityScheduleResult;
}

export const treasuryFxApi = {
  getOverview(periodYm: string, token?: string | null): Promise<TreasuryFxOverviewResponse> {
    return treasuryFxRequest(
      'GET',
      `/api/v2/treasury-fx/overview?period_ym=${encodeURIComponent(periodYm)}`,
      token
    );
  },

  getConsolidated(
    periodYm: string,
    presentationCurrency?: string,
    token?: string | null
  ): Promise<{ ok: boolean; consolidated: ConsolidatedStatementResult }> {
    const q = new URLSearchParams({ period_ym: periodYm });
    if (presentationCurrency) q.set('presentation_currency', presentationCurrency);
    return treasuryFxRequest('GET', `/api/v2/treasury-fx/consolidated?${q.toString()}`, token);
  },

  saveEntityCurrency(
    payload: {
      entity_id?: string;
      legal_name?: string;
      functional_currency: string;
      presentation_currency: string;
      ownership_bps: number;
      parent_entity_id?: string | null;
      is_consolidated?: boolean;
    },
    token?: string | null
  ): Promise<{ ok: boolean; entity_id: string }> {
    return treasuryFxRequest('POST', '/api/v2/treasury-fx/entities/currency', token, payload, 'ent');
  },

  saveFxRate(
    payload: {
      base_currency: string;
      quote_currency: string;
      rate: number;
      rate_type: FxRateType;
      effective_from: string;
      effective_to?: string | null;
      verification_status: VerificationStatus;
      source_note?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean }> {
    return treasuryFxRequest('POST', '/api/v2/treasury-fx/rates', token, payload, 'fxr');
  },

  postFxJournal(
    payload: {
      mode: 'FX_JOURNAL';
      entry_date: string;
      legal_entity_id?: string;
      branch_id?: string;
      trans_currency: string;
      functional_currency: string;
      fx_rate?: number;
      memo: string;
      lines: Array<{
        account_code: string;
        trans_debit_minor: number;
        trans_credit_minor: number;
        line_memo?: string;
      }>;
    },
    token?: string | null
  ): Promise<{ ok: boolean; tx_id: string; journal_id: string }> {
    return treasuryFxRequest('POST', '/api/v2/treasury-fx/transactions/fx-journal', token, payload, 'fxj');
  },

  postRealisedFxSettlement(
    payload: {
      mode: 'FX_SETTLEMENT';
      entry_date: string;
      legal_entity_id?: string;
      branch_id?: string;
      settlement_direction: 'RECEIVABLE_COLLECTION' | 'PAYABLE_PAYMENT';
      trans_currency: string;
      trans_amount_minor: number;
      booked_rate: number;
      settled_rate: number;
      cash_account_code: string;
      counterparty_account_code: string;
      memo?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; tx_id: string; journal_id: string; realised_delta_minor: number }> {
    return treasuryFxRequest('POST', '/api/v2/treasury-fx/transactions/fx-journal', token, payload, 'fxs');
  },

  runMonthEndRevaluation(
    payload: {
      as_of_date: string;
      period_ym: string;
      legal_entity_id?: string;
      branch_id?: string;
      functional_currency: string;
      positions: Array<{
        account_code: string;
        currency: string;
        foreign_balance_minor: number;
        carrying_functional_minor: number;
        closing_rate?: number;
      }>;
    },
    token?: string | null
  ): Promise<{ ok: boolean; revaluation_id: string | null; total_unrealised_delta_minor: number }> {
    return treasuryFxRequest('POST', '/api/v2/treasury-fx/revalue', token, payload, 'reval');
  },

  postIntercompanyTransaction(
    payload: {
      tx_date: string;
      source_entity_id: string;
      target_entity_id: string;
      source_branch_id?: string;
      target_branch_id?: string;
      tx_kind: IntercompanyTxKind;
      description: string;
      trans_currency: string;
      fx_rate?: number;
      trans_amount_minor: number;
      post_elimination: boolean;
    },
    token?: string | null
  ): Promise<{ ok: boolean }> {
    return treasuryFxRequest('POST', '/api/v2/treasury-fx/intercompany', token, payload, 'ic');
  },

  saveTreasuryAccount(
    payload: {
      account_name: string;
      account_code: string;
      institution_name?: string;
      account_number_masked?: string;
      account_kind: 'CASH' | 'MPESA' | 'BANK' | 'FX_WALLET';
      currency: string;
      current_balance_minor: number;
      available_balance_minor?: number;
      legal_entity_id?: string;
      branch_id?: string;
      verification_status: VerificationStatus;
    },
    token?: string | null
  ): Promise<{ ok: boolean }> {
    return treasuryFxRequest('POST', '/api/v2/treasury-fx/treasury/accounts', token, payload, 'trac');
  },

  saveLiquidityItem(
    payload: {
      direction: 'INFLOW' | 'OUTFLOW';
      category: string;
      counterparty_name: string;
      due_date: string;
      currency: string;
      fx_rate?: number;
      amount_minor: number;
    },
    token?: string | null
  ): Promise<{ ok: boolean }> {
    return treasuryFxRequest('POST', '/api/v2/treasury-fx/treasury/liquidity-items', token, payload, 'trliq');
  },
};
