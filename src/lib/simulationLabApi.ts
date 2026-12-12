import { v2Request } from './v2Fetch.ts';
import type {
  BusinessDigitalTwin,
  MonteCarloSimulationSummary,
  SavedSimulationScenarioRecord,
  SimulationLabDatasetResponse,
  SimulationLabRuleRecord,
  SimulationPolicyBundle,
  SimulationRuleKey,
  WhatIfPresetId,
  WhatIfScenarioDeltas,
  WhatIfScenarioLevers,
} from '../shared/simulationLab/types.ts';

async function simLabRequest<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'simlab'
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix,
  });
}

export async function fetchSimulationLabInputs(
  token?: string | null,
  opts?: {
    branch_id?: string;
    as_of_date?: string;
    horizon_days?: number;
    reset_to_live?: boolean;
  }
): Promise<SimulationLabDatasetResponse> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  if (opts?.horizon_days) qs.set('horizon_days', String(opts.horizon_days));
  if (opts?.reset_to_live) qs.set('reset_to_live', '1');
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return simLabRequest<SimulationLabDatasetResponse>(
    'GET',
    `/api/v2/simulation-lab/inputs${q}`,
    token
  );
}

export async function getSimulationRules(
  token?: string | null,
  opts?: { branch_id?: string; as_of_date?: string }
): Promise<{ rules: SimulationLabRuleRecord[]; policy: SimulationPolicyBundle }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return simLabRequest('GET', `/api/v2/simulation-lab/rules${q}`, token);
}

export async function upsertSimulationRule(
  input: {
    rule_key: SimulationRuleKey;
    value_int: number;
    branch_id?: string;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    note?: string;
  },
  token?: string | null
): Promise<{ rules: SimulationLabRuleRecord[]; policy: SimulationPolicyBundle }> {
  return simLabRequest(
    'POST',
    '/api/v2/simulation-lab/rules',
    token,
    input,
    'sim_rule'
  );
}

export async function saveDigitalTwin(
  input: {
    branch_id?: string;
    twin: BusinessDigitalTwin;
  },
  token?: string | null
): Promise<{ twin: BusinessDigitalTwin; updated_at: string }> {
  return simLabRequest(
    'POST',
    '/api/v2/simulation-lab/twin',
    token,
    input,
    'sim_twin'
  );
}

export async function listSimulationScenarios(
  token?: string | null,
  opts?: { branch_id?: string }
): Promise<{ scenarios: SavedSimulationScenarioRecord[] }> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return simLabRequest('GET', `/api/v2/simulation-lab/scenarios${q}`, token);
}

export async function saveSimulationScenario(
  input: {
    branch_id?: string;
    name: string;
    scenario_preset: WhatIfPresetId;
    notes?: string | null;
    seed: number;
    run_count: number;
    horizon_days: number;
    levers: WhatIfScenarioLevers;
    twin_snapshot: BusinessDigitalTwin;
    baseline_summary: MonteCarloSimulationSummary;
    scenario_summary: MonteCarloSimulationSummary;
    delta_summary: WhatIfScenarioDeltas;
  },
  token?: string | null
): Promise<{ scenario: SavedSimulationScenarioRecord }> {
  return simLabRequest(
    'POST',
    '/api/v2/simulation-lab/scenarios',
    token,
    input,
    'sim_scen'
  );
}

export async function deleteSimulationScenario(
  scenarioId: string,
  token?: string | null
): Promise<{ ok: boolean; deleted_id: string }> {
  return simLabRequest(
    'DELETE',
    `/api/v2/simulation-lab/scenarios/${encodeURIComponent(scenarioId)}`,
    token,
    undefined,
    'sim_del'
  );
}
