import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type {
  ApplicabilityDecision,
  ComplianceBusinessProfile,
  ComplianceChecklistItem,
  ComplianceChecklistStatus,
  ComplianceDashboardSummary,
  ComplianceDueCadence,
  ComplianceEvidenceDocument,
  ComplianceLegalEntityType,
  ComplianceLicenceStatus,
  CompliancePackCode,
  CompliancePackRecord,
  ComplianceRoleCapabilities,
  ComplianceRuleHistoryEntry,
  ComplianceVerificationStatus,
  RegulatoryRuleHistoryRow,
  RegulatoryRuleRow,
} from '../shared/compliance/types.ts';

export interface ComplianceStaffHeaders {
  staffId?: string;
  staffRole?: string;
}

export interface ComplianceBranchOption {
  id: string;
  name: string;
  county: string | null;
  town: string | null;
  is_hq: number;
}

export interface ComplianceOverviewResponse {
  ok: true;
  business_id: string;
  branch_id: string;
  as_of_date: string;
  disclaimer: string;
  actor_capabilities: ComplianceRoleCapabilities;
  profile: ComplianceBusinessProfile;
  branches: ComplianceBranchOption[];
  rules: RegulatoryRuleRow[];
  effective_rules: RegulatoryRuleRow[];
  decisions: ApplicabilityDecision[];
  packs: CompliancePackRecord[];
  checklist_items: ComplianceChecklistItem[];
  evidence_documents: ComplianceEvidenceDocument[];
  dashboard: ComplianceDashboardSummary;
}

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function complianceRequest<T>(
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  token?: string | null,
  body?: unknown,
  staffHeaders?: ComplianceStaffHeaders,
  idempotencyPrefix = 'comp'
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (staffHeaders?.staffId) {
    headers['x-staff-id'] = staffHeaders.staffId;
  }
  if (staffHeaders?.staffRole) {
    headers['x-staff-role'] = staffHeaders.staffRole;
  }
  if (method === 'POST' || method === 'PUT') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(idempotencyPrefix);
  }

  const res = await fetch(resolveApiUrl(path), {
    method,
    headers,
    credentials: 'include',
    body: method === 'POST' || method === 'PUT' ? JSON.stringify(body ?? {}) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { error: text };
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof parsed.error === 'string'
        ? parsed.error
        : typeof parsed.message === 'string'
          ? parsed.message
          : `Request failed (${res.status})`;
    const errCode = typeof parsed.code === 'string' ? parsed.code : 'COMPLIANCE_ERROR';
    const retryAfter =
      typeof parsed.retryAfter === 'number' ? parsed.retryAfter : undefined;
    throw new ApiHttpError(res.status, errMsg, errCode, retryAfter);
  }
  return parsed as T;
}

export const complianceApi = {
  getOverview(
    token: string,
    opts?: {
      business_id?: string;
      branch_id?: string;
      as_of_date?: string;
      staffHeaders?: ComplianceStaffHeaders;
    }
  ) {
    const qs = new URLSearchParams();
    if (opts?.business_id) qs.set('business_id', opts.business_id);
    if (opts?.branch_id) qs.set('branch_id', opts.branch_id);
    if (opts?.as_of_date) qs.set('as_of_date', opts.as_of_date);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return complianceRequest<ComplianceOverviewResponse>(
      'GET',
      `/api/v2/compliance/overview${suffix}`,
      token,
      undefined,
      opts?.staffHeaders
    );
  },

  getRuleHistory(
    token: string,
    ruleId: string,
    opts?: { business_id?: string; staffHeaders?: ComplianceStaffHeaders }
  ) {
    const qs = opts?.business_id
      ? `?business_id=${encodeURIComponent(opts.business_id)}`
      : '';
    return complianceRequest<{
      ok: true;
      rule: RegulatoryRuleRow;
      inline_history: ComplianceRuleHistoryEntry[];
      history_rows: RegulatoryRuleHistoryRow[];
    }>(
      'GET',
      `/api/v2/compliance/rules/${encodeURIComponent(ruleId)}/history${qs}`,
      token,
      undefined,
      opts?.staffHeaders
    );
  },

  saveRuleVersion(
    token: string,
    payload: {
      business_id?: string;
      pack_code: CompliancePackCode;
      identifier: string;
      title: string;
      authority: string;
      jurisdiction: string;
      industry: string;
      effective_from: string;
      expiry_date?: string | null;
      due_cadence: ComplianceDueCadence;
      due_day_of_month?: number | null;
      lead_alert_days?: number;
      fee_minor?: number;
      verification_status?: ComplianceVerificationStatus;
      notes?: string | null;
      change_note?: string;
      deactivate_previous?: boolean;
    },
    staffHeaders?: ComplianceStaffHeaders
  ) {
    return complianceRequest<{
      ok: true;
      rule_id: string;
      identifier: string;
      version: number;
      verification_status: ComplianceVerificationStatus;
      rule: RegulatoryRuleRow;
    }>('POST', '/api/v2/compliance/rules', token, payload, staffHeaders, 'comp_rule');
  },

  verifyRule(
    token: string,
    ruleId: string,
    payload: {
      business_id?: string;
      verification_status: ComplianceVerificationStatus;
      due_cadence?: ComplianceDueCadence;
      due_day_of_month?: number | null;
      fee_minor?: number;
      effective_from?: string;
      expiry_date?: string | null;
      notes?: string | null;
      change_note?: string;
    },
    staffHeaders?: ComplianceStaffHeaders
  ) {
    return complianceRequest<{
      ok: true;
      rule_id: string;
      verification_status: ComplianceVerificationStatus;
      rule: RegulatoryRuleRow;
    }>(
      'POST',
      `/api/v2/compliance/rules/${encodeURIComponent(ruleId)}/verify`,
      token,
      payload,
      staffHeaders,
      'comp_verify'
    );
  },

  updateProfile(
    token: string,
    payload: {
      business_id?: string;
      branch_id?: string;
      business_vertical: string;
      county: string;
      town: string;
      legal_entity_type: ComplianceLegalEntityType;
      employee_count: number;
      handles_personal_data: boolean;
      operates_delivery_fleet: boolean;
      sells_agrochemicals_or_pesticides: boolean;
      handles_energy_or_fuel_lpg: boolean;
      operates_isp_or_telecom: boolean;
      handles_pharmaceuticals: boolean;
      as_of_date?: string;
    },
    staffHeaders?: ComplianceStaffHeaders
  ) {
    return complianceRequest<{
      ok: true;
      profile: ComplianceBusinessProfile;
      packs: CompliancePackRecord[];
    }>('PUT', '/api/v2/compliance/profile', token, payload, staffHeaders, 'comp_profile');
  },

  reEvaluate(
    token: string,
    payload?: { business_id?: string; branch_id?: string; as_of_date?: string },
    staffHeaders?: ComplianceStaffHeaders
  ) {
    return complianceRequest<{ ok: true; packs_count: number; packs: CompliancePackRecord[] }>(
      'POST',
      '/api/v2/compliance/evaluate',
      token,
      payload || {},
      staffHeaders,
      'comp_eval'
    );
  },

  updatePack(
    token: string,
    packId: string,
    payload: {
      business_id?: string;
      licence_status?: ComplianceLicenceStatus;
      registration_no?: string | null;
      issued_date?: string | null;
      expiry_date?: string | null;
      next_due_date?: string | null;
      declared_fee_minor?: number;
      declared_data?: Record<string, unknown>;
      owner_notes?: string | null;
      record_fee_payment?: boolean;
      funding_account?: '1010' | '1020' | '1030';
    },
    staffHeaders?: ComplianceStaffHeaders
  ) {
    return complianceRequest<{
      ok: true;
      pack_id: string;
      fee_journal_id: string | null;
      validation_passed: boolean;
      pack: CompliancePackRecord;
    }>(
      'PUT',
      `/api/v2/compliance/packs/${encodeURIComponent(packId)}`,
      token,
      payload,
      staffHeaders,
      'comp_pack'
    );
  },

  updateChecklistItem(
    token: string,
    itemId: string,
    payload: {
      business_id?: string;
      status?: ComplianceChecklistStatus;
      due_date?: string | null;
      notes?: string | null;
      evidence_document_id?: string | null;
    },
    staffHeaders?: ComplianceStaffHeaders
  ) {
    return complianceRequest<{
      ok: true;
      checklist_id: string;
      status: ComplianceChecklistStatus;
      item: ComplianceChecklistItem;
    }>(
      'POST',
      `/api/v2/compliance/checklist/${encodeURIComponent(itemId)}`,
      token,
      payload,
      staffHeaders,
      'comp_ck'
    );
  },

  uploadEvidence(
    token: string,
    payload: {
      business_id?: string;
      pack_id: string;
      checklist_item_id?: string | null;
      evidence_code: string;
      title: string;
      filename?: string;
      mime_type?: string;
      content_base64?: string;
      content_text?: string;
      issued_date?: string | null;
      expiry_date?: string | null;
      notes?: string | null;
    },
    staffHeaders?: ComplianceStaffHeaders
  ) {
    return complianceRequest<{
      ok: true;
      evidence_id: string;
      document_id: string;
      signed_url: string;
      validation_passed: boolean;
      evidence: ComplianceEvidenceDocument;
    }>('POST', '/api/v2/compliance/evidence', token, payload, staffHeaders, 'comp_evid');
  },

  getEvidenceSignedUrl(
    token: string,
    evidenceId: string,
    opts?: { business_id?: string; staffHeaders?: ComplianceStaffHeaders }
  ) {
    const qs = opts?.business_id
      ? `?business_id=${encodeURIComponent(opts.business_id)}`
      : '';
    return complianceRequest<{
      ok: true;
      evidence_id: string;
      document_id: string;
      signed_url: string;
      expires_at: string;
    }>(
      'GET',
      `/api/v2/compliance/evidence/${encodeURIComponent(evidenceId)}/url${qs}`,
      token,
      undefined,
      opts?.staffHeaders
    );
  },
};
