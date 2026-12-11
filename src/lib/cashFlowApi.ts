import { v2Request } from './v2Fetch.ts';
import type {
  CashFlowCadence,
  CashFlowCommitmentCategory,
  CashFlowCommitmentRecord,
  CashFlowDatasetPayload,
  CashFlowForecastResult,
  CashFlowPolicyBundle,
  CashFlowRuleKey,
  CashFlowRuleRecord,
  CashFlowSnapshotRecord,
} from '../shared/cashFlow/types.ts';

async function cashFlowRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'cf'
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix,
  });
}

export async function getCashFlowRules(
  token?: string | null,
  opts?: { branch_id?: string; as_of_date?: string }
): Promise<{ rules: CashFlowRuleRecord[]; policy: CashFlowPolicyBundle }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return cashFlowRequest('GET', `/api/v2/cash-flow/rules${q}`, token);
}

export async function upsertCashFlowRule(
  input: {
    rule_key: CashFlowRuleKey;
    value_int: number;
    branch_id?: string;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    note?: string;
  },
  token?: string | null
): Promise<{ rules: CashFlowRuleRecord[]; policy: CashFlowPolicyBundle }> {
  return cashFlowRequest('POST', '/api/v2/cash-flow/rules', token, input, 'cfr_rule');
}

export async function fetchCashFlowInputs(
  token?: string | null,
  opts?: {
    branch_id?: string;
    as_of_date?: string;
    horizon_days?: number;
  }
): Promise<{
  dataset: CashFlowDatasetPayload;
  rules: CashFlowRuleRecord[];
}> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  if (opts?.horizon_days) qs.set('horizon_days', String(opts.horizon_days));
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return cashFlowRequest('GET', `/api/v2/cash-flow/inputs${q}`, token);
}

export async function listCashFlowSnapshots(
  token?: string | null,
  opts?: { branch_id?: string }
): Promise<{ snapshots: CashFlowSnapshotRecord[] }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return cashFlowRequest('GET', `/api/v2/cash-flow/snapshots${q}`, token);
}

export async function saveCashFlowSnapshot(
  forecast: CashFlowForecastResult,
  token?: string | null
): Promise<{ snapshot: CashFlowSnapshotRecord; updated_at: string }> {
  return cashFlowRequest('POST', '/api/v2/cash-flow/snapshots', token, { forecast }, 'cf_snap');
}

export async function listCashFlowCommitments(
  token?: string | null,
  opts?: { branch_id?: string }
): Promise<{ commitments: CashFlowCommitmentRecord[] }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return cashFlowRequest('GET', `/api/v2/cash-flow/commitments${q}`, token);
}

export async function saveCashFlowCommitment(
  input: {
    id?: string;
    branch_id?: string;
    direction?: 'INFLOW' | 'OUTFLOW';
    category: CashFlowCommitmentCategory;
    title: string;
    counterparty_name?: string | null;
    amount_minor: number;
    currency?: string;
    cadence?: CashFlowCadence;
    start_date?: string;
    end_date?: string | null;
    due_day_of_month?: number | null;
    expense_or_liability_account_code?: string | null;
    cash_account_code?: string | null;
    probability_bps?: number;
    status?: 'ACTIVE' | 'PAUSED' | 'SETTLED' | 'CANCELLED';
    notes?: string | null;
  },
  token?: string | null
): Promise<{ commitment: CashFlowCommitmentRecord }> {
  return cashFlowRequest('POST', '/api/v2/cash-flow/commitments', token, input, 'cf_comm');
}

export async function settleCashFlowCommitment(
  commitmentId: string,
  input: {
    amount_minor?: number;
    entry_date?: string;
    mark_settled?: boolean;
  },
  token?: string | null
): Promise<{ commitment: CashFlowCommitmentRecord; journal_id: string }> {
  return cashFlowRequest(
    'POST',
    `/api/v2/cash-flow/commitments/${encodeURIComponent(commitmentId)}/settle`,
    token,
    input,
    'cf_settle'
  );
}
