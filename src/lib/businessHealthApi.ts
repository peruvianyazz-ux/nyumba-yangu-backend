import { v2Request } from './v2Fetch.ts';
import type {
  BenchmarkComparisonResponse,
  BenchmarkConsentRecord,
  BusinessHealthAssessment,
  HealthChallengeRecord,
  HealthChallengeStatus,
  HealthChallengeType,
  HealthDatasetPayload,
  HealthPillarKey,
  HealthRuleKey,
  HealthRuleRecord,
  HealthSnapshotRecord,
  HealthVerificationStatus,
  ResolvedHealthPolicyBundle,
} from '../shared/businessHealth/types.ts';

async function healthRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'bh'
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix,
  });
}

export const businessHealthApi = {
  getInputs(
    params: {
      branch_id?: string | null;
      as_of_date?: string | null;
      period_ym?: string | null;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    dataset: HealthDatasetPayload;
    rules: HealthRuleRecord[];
    policy: ResolvedHealthPolicyBundle;
  }> {
    const qs = new URLSearchParams();
    if (params.branch_id) qs.set('branch_id', params.branch_id);
    if (params.as_of_date) qs.set('as_of_date', params.as_of_date);
    if (params.period_ym) qs.set('period_ym', params.period_ym);
    const q = qs.toString() ? `?${qs.toString()}` : '';
    return healthRequest('GET', `/api/v2/health-index/inputs${q}`, token);
  },

  upsertRule(
    input: {
      rule_key: HealthRuleKey;
      value_int: number;
      branch_id?: string;
      effective_from?: string;
      effective_to?: string | null;
      verification_status?: HealthVerificationStatus;
      note?: string;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    rules: HealthRuleRecord[];
    policy: ResolvedHealthPolicyBundle;
  }> {
    return healthRequest('POST', '/api/v2/health-index/rules', token, input, 'bh_rule');
  },

  listSnapshots(
    branchId?: string | null,
    token?: string | null
  ): Promise<{ ok: boolean; snapshots: HealthSnapshotRecord[] }> {
    const qs = new URLSearchParams();
    if (branchId) qs.set('branch_id', branchId);
    const q = qs.toString() ? `?${qs.toString()}` : '';
    return healthRequest('GET', `/api/v2/health-index/snapshots${q}`, token);
  },

  saveSnapshot(
    assessment: BusinessHealthAssessment,
    token?: string | null
  ): Promise<{ ok: boolean; snapshot: HealthSnapshotRecord; updated_at: string }> {
    return healthRequest(
      'POST',
      '/api/v2/health-index/snapshots',
      token,
      { assessment },
      'bh_snap'
    );
  },

  listChallenges(
    token?: string | null
  ): Promise<{ ok: boolean; challenges: HealthChallengeRecord[] }> {
    return healthRequest('GET', '/api/v2/health-index/challenges', token);
  },

  createChallenge(
    input: {
      branch_id?: string;
      snapshot_id?: string | null;
      pillar_key: HealthPillarKey;
      indicator_key: string;
      challenge_type: HealthChallengeType;
      reason: string;
      proposed_value_text?: string;
      evidence_ref?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; challenge: HealthChallengeRecord }> {
    return healthRequest('POST', '/api/v2/health-index/challenges', token, input, 'bh_chl');
  },

  resolveChallenge(
    challengeId: string,
    input: { status: HealthChallengeStatus; resolution_note?: string },
    token?: string | null
  ): Promise<{ ok: boolean; challenge: HealthChallengeRecord }> {
    return healthRequest(
      'POST',
      `/api/v2/health-index/challenges/${encodeURIComponent(challengeId)}/resolve`,
      token,
      input,
      'bh_res'
    );
  },

  getBenchmarkConsent(
    token?: string | null
  ): Promise<{ ok: boolean; consent: BenchmarkConsentRecord }> {
    return healthRequest('GET', '/api/v2/health-index/benchmark/consent', token);
  },

  updateBenchmarkConsent(
    input: { opted_in: boolean; vertical_norm?: string; county_norm?: string },
    token?: string | null
  ): Promise<{ ok: boolean; consent: BenchmarkConsentRecord }> {
    return healthRequest(
      'POST',
      '/api/v2/health-index/benchmark/consent',
      token,
      input,
      'bh_cns'
    );
  },

  getBenchmarks(
    params: { period_ym?: string; vertical_norm?: string; county_norm?: string },
    token?: string | null
  ): Promise<BenchmarkComparisonResponse> {
    const qs = new URLSearchParams();
    if (params.period_ym) qs.set('period_ym', params.period_ym);
    if (params.vertical_norm) qs.set('vertical_norm', params.vertical_norm);
    if (params.county_norm) qs.set('county_norm', params.county_norm);
    const q = qs.toString() ? `?${qs.toString()}` : '';
    return healthRequest('GET', `/api/v2/health-index/benchmark${q}`, token);
  },
};
