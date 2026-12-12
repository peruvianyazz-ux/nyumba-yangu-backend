import { v2Request, type StaffActorHeadersInput } from './v2Fetch.ts';
import type {
  FraudAlertRecord,
  FraudAlertStatus,
  FraudDatasetInput,
  FraudDetectedAlert,
  FraudDetectorKey,
  FraudDetectorRuleRecord,
  FraudEvidencePack,
  FraudEvidenceRecord,
  FraudRuleKey,
  FraudScanRunRecord,
  FraudScanSummary,
  FraudSeverity,
  FraudThresholdPolicy,
} from '../shared/fraud/types.ts';

async function fraudRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  token?: string | null,
  body?: unknown,
  idempotencyPrefix = 'fd',
  staffHeaders?: StaffActorHeadersInput
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix,
    staffHeaders,
  });
}

export async function getFraudRules(
  token?: string | null,
  opts?: { branch_id?: string; as_of_date?: string; staffHeaders?: StaffActorHeadersInput }
): Promise<{
  rules: FraudDetectorRuleRecord[];
  policy: FraudThresholdPolicy;
  as_of_date: string;
  branch_id: string;
}> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return fraudRequest('GET', `/api/v2/fraud/rules${q}`, token, undefined, 'fd', opts?.staffHeaders);
}

export async function upsertFraudRule(
  input: {
    rule_key: FraudRuleKey;
    value_int: number;
    branch_id?: string;
    effective_from?: string;
    effective_to?: string | null;
    verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
    active?: boolean;
    note?: string | null;
  },
  token?: string | null,
  staffHeaders?: StaffActorHeadersInput
): Promise<{ rules: FraudDetectorRuleRecord[]; policy: FraudThresholdPolicy }> {
  return fraudRequest('POST', '/api/v2/fraud/rules', token, input, 'fd_rule', staffHeaders);
}

export async function fetchFraudInputs(
  token?: string | null,
  opts?: {
    branch_id?: string;
    as_of_date?: string;
    lookback_days?: number;
    tz_offset?: number;
    staffHeaders?: StaffActorHeadersInput;
  }
): Promise<{
  dataset: FraudDatasetInput;
  rules: FraudDetectorRuleRecord[];
  policy: FraudThresholdPolicy;
}> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
  if (opts?.lookback_days) qs.set('lookback_days', String(opts.lookback_days));
  if (opts?.tz_offset !== undefined) qs.set('tz_offset', String(opts.tz_offset));
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return fraudRequest('GET', `/api/v2/fraud/inputs${q}`, token, undefined, 'fd', opts?.staffHeaders);
}

export async function recordFraudScanRun(
  input: {
    branch_id: string;
    as_of_date: string;
    lookback_days: number;
    alerts: FraudDetectedAlert[];
    summary: FraudScanSummary;
  },
  token?: string | null,
  staffHeaders?: StaffActorHeadersInput
): Promise<{
  run: FraudScanRunRecord;
  alerts_upserted: number;
  alerts: FraudAlertRecord[];
}> {
  return fraudRequest('POST', '/api/v2/fraud/runs', token, input, 'fd_run', staffHeaders);
}

export async function listFraudAlerts(
  token?: string | null,
  opts?: {
    branch_id?: string;
    status?: FraudAlertStatus | '';
    severity?: FraudSeverity | '';
    detector_key?: FraudDetectorKey | '';
    limit?: number;
    staffHeaders?: StaffActorHeadersInput;
  }
): Promise<{
  alerts: FraudAlertRecord[];
  counts_by_status: Record<FraudAlertStatus, number>;
  open_exposure_minor: number;
  recent_runs: FraudScanRunRecord[];
}> {
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.status) qs.set('status', opts.status);
  if (opts?.severity) qs.set('severity', opts.severity);
  if (opts?.detector_key) qs.set('detector_key', opts.detector_key);
  if (opts?.limit) qs.set('limit', String(opts.limit));
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return fraudRequest('GET', `/api/v2/fraud/alerts${q}`, token, undefined, 'fd', opts?.staffHeaders);
}

export async function getFraudAlertDetail(
  alertId: string,
  token?: string | null,
  staffHeaders?: StaffActorHeadersInput
): Promise<{
  alert: FraudAlertRecord;
  evidence: FraudEvidenceRecord[];
}> {
  return fraudRequest(
    'GET',
    `/api/v2/fraud/alerts/${encodeURIComponent(alertId)}`,
    token,
    undefined,
    'fd',
    staffHeaders
  );
}

export async function updateFraudAlertStatus(
  alertId: string,
  input: {
    status: FraudAlertStatus;
    resolution_note?: string;
  },
  token?: string | null,
  staffHeaders?: StaffActorHeadersInput
): Promise<{
  alert: FraudAlertRecord;
  previous_status: FraudAlertStatus;
}> {
  return fraudRequest(
    'POST',
    `/api/v2/fraud/alerts/${encodeURIComponent(alertId)}/status`,
    token,
    input,
    'fd_stat',
    staffHeaders
  );
}

export async function fetchFraudEvidencePack(
  token?: string | null,
  opts?: {
    alert_id?: string;
    branch_id?: string;
    status?: FraudAlertStatus | '';
    staffHeaders?: StaffActorHeadersInput;
  }
): Promise<{ pack: FraudEvidencePack }> {
  if (opts?.alert_id) {
    return fraudRequest(
      'GET',
      `/api/v2/fraud/alerts/${encodeURIComponent(opts.alert_id)}/evidence-pack`,
      token,
      undefined,
      'fd',
      opts?.staffHeaders
    );
  }
  const qs = new URLSearchParams();
  if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
  if (opts?.status) qs.set('status', opts.status);
  const q = qs.toString() ? `?${qs.toString()}` : '';
  return fraudRequest(
    'GET',
    `/api/v2/fraud/evidence-pack${q}`,
    token,
    undefined,
    'fd',
    opts?.staffHeaders
  );
}
