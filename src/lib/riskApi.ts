import { v2Request } from './v2Fetch.ts';
import type {
  RiskDatasetPayload,
  RiskEngineResult,
  RiskPolicyBundle,
  RiskRuleKey,
  RiskRuleRecord,
  RiskSnapshotRecord,
  RiskStressScenarioRecord,
  RiskStressShocks,
  StressScenarioComparison,
} from '../shared/risk/types.ts';

async function riskRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'rk'
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix,
  });
}

export async function getRiskRules(
  token?: string | null,
  opts?: { branch_id?: string; as_of_date?: string }
): Promise<{ rules: RiskRuleRecord[]; policy: RiskPolicyBundle }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return riskRequest('GET', `/api/v2/risk/rules${q}`, token);
}

export async function upsertRiskRule(
  input: {
    rule_key: RiskRuleKey;
    value_int: number;
    branch_id?: string;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    note?: string;
  },
  token?: string | null
): Promise<{ rules: RiskRuleRecord[]; policy: RiskPolicyBundle }> {
  return riskRequest('POST', '/api/v2/risk/rules', token, input, 'rk_rule');
}

export async function fetchRiskInputs(
  token?: string | null,
  opts?: {
    branch_id?: string;
    as_of_date?: string;
    horizon_days?: number;
  }
): Promise<{
  dataset: RiskDatasetPayload;
  rules: RiskRuleRecord[];
  estimate_disclaimer: string;
}> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  if (opts?.horizon_days) qs.set('horizon_days', String(opts.horizon_days));
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return riskRequest('GET', `/api/v2/risk/inputs${q}`, token);
}

export async function listRiskSnapshots(
  token?: string | null,
  opts?: { branch_id?: string }
): Promise<{ snapshots: RiskSnapshotRecord[] }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return riskRequest('GET', `/api/v2/risk/snapshots${q}`, token);
}

export async function saveRiskSnapshot(
  result: RiskEngineResult,
  token?: string | null
): Promise<{ snapshot: RiskSnapshotRecord; updated_at: string }> {
  return riskRequest('POST', '/api/v2/risk/snapshots', token, { result }, 'rk_snap');
}

export async function listRiskStressScenarios(
  token?: string | null,
  opts?: { branch_id?: string }
): Promise<{ scenarios: RiskStressScenarioRecord[] }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return riskRequest('GET', `/api/v2/risk/scenarios${q}`, token);
}

export async function saveRiskStressScenario(
  input: {
    branch_id?: string;
    name: string;
    notes?: string | null;
    shocks: RiskStressShocks;
    comparison: StressScenarioComparison;
  },
  token?: string | null
): Promise<{ scenario: RiskStressScenarioRecord }> {
  return riskRequest('POST', '/api/v2/risk/scenarios', token, input, 'rk_scen');
}

export async function postEclManagementProvision(
  input: {
    branch_id?: string;
    entry_date?: string;
    delta_minor: number;
    expense_account_code?: string;
    allowance_account_code?: string;
  },
  token?: string | null
): Promise<{ ok: boolean; journal_id: string; delta_minor: number; estimate_disclaimer: string }> {
  return riskRequest('POST', '/api/v2/risk/ecl-provision', token, input, 'rk_ecl');
}
