import { getStoredToken, resolveApiUrl, assertFrontendApiReady } from './api.ts';
import { v2Request, type StaffActorHeadersInput } from './v2Fetch.ts';
import type {
  DocIntelApprovalTargetChoice,
  DocIntelConfidenceStatRow,
  DocIntelDocumentType,
  DocIntelDraftPayload,
  DocIntelExtractionRecord,
  DocIntelFieldFeedbackRow,
  DocIntelProposedJournal,
  DocIntelQuotaRuleRow,
  DocIntelQuotaStatus,
  VisionModelOption,
  VisionProviderId,
} from '../shared/documentIntelligence/types.ts';
import { currentStaffToken } from './staffSession.ts';

export interface DocIntelConfigResponse {
  ok: boolean;
  business_id: string;
  models: VisionModelOption[];
  configured_providers: Record<VisionProviderId, boolean>;
  quota_status: DocIntelQuotaStatus;
  quota_rules: DocIntelQuotaRuleRow[];
  confidence_stats: DocIntelConfidenceStatRow[];
}

export interface DocIntelExtractInput {
  document_type: DocIntelDocumentType;
  vision_provider: VisionProviderId;
  vision_model: string;
  data_url?: string;
  base64_data?: string;
  mime_type?: string;
  filename?: string;
  force_refresh?: boolean;
  custom_endpoint_url?: string;
  user_api_key?: string;
  branch_id?: string;
}

export interface DocIntelExtractResponse {
  ok: boolean;
  cache_hit: boolean;
  provider_called: boolean;
  extraction: DocIntelExtractionRecord;
  quota_status: DocIntelQuotaStatus;
}

export interface DocIntelListExtractionsResponse {
  ok: boolean;
  business_id: string;
  extractions: DocIntelExtractionRecord[];
}

export interface DocIntelGetExtractionResponse {
  ok: boolean;
  business_id: string;
  extraction: DocIntelExtractionRecord;
  field_feedback: DocIntelFieldFeedbackRow[];
}

export interface DocIntelApproveResponse {
  ok: boolean;
  idempotent?: boolean;
  business_id: string;
  extraction: DocIntelExtractionRecord;
  draft_record?: {
    target_type: 'SUPPLIER_INVOICE_DRAFT' | 'BUSINESS_EXPENSE_DRAFT';
    target_id: string;
    status: 'DRAFT' | 'PENDING_APPROVAL';
  };
  proposed_journal: DocIntelProposedJournal | null;
  field_accuracy_logged?: {
    total_fields: number;
    exact_matches: number;
    corrections: number;
  };
}

export interface DocIntelAccuracyResponse {
  ok: boolean;
  business_id: string;
  stats: DocIntelConfidenceStatRow[];
  recent_feedback: DocIntelFieldFeedbackRow[];
}

export interface DocIntelQuotaRuleInput {
  id?: string;
  daily_scan_limit: number;
  daily_cache_hit_limit?: number;
  max_file_bytes?: number;
  cache_ttl_days?: number;
  effective_from: string;
  effective_to?: string | null;
  verification_status?: 'VERIFIED' | 'NEEDS_VERIFICATION';
  note?: string;
}

export const documentIntelligenceApi = {
  getConfig(sessionToken?: string | null, staffHeaders?: StaffActorHeadersInput) {
    return v2Request<DocIntelConfigResponse>({
      method: 'GET',
      path: '/api/v2/document-intelligence/config',
      token: sessionToken,
      staffHeaders,
    });
  },

  upsertQuotaRule(
    sessionToken: string | null | undefined,
    payload: DocIntelQuotaRuleInput,
    staffHeaders?: StaffActorHeadersInput
  ) {
    return v2Request<{ ok: boolean; business_id: string; rule: DocIntelQuotaRuleRow }>({
      method: 'POST',
      path: '/api/v2/document-intelligence/quota-rules',
      token: sessionToken,
      body: payload,
      idempotencyPrefix: 'docintel_quota',
      staffHeaders,
    });
  },

  extractDocument(
    sessionToken: string | null | undefined,
    input: DocIntelExtractInput,
    staffHeaders?: StaffActorHeadersInput
  ) {
    const { user_api_key, ...body } = input;
    const extraHeaders: Record<string, string> = {};
    if (user_api_key && user_api_key.trim()) {
      extraHeaders['X-Vision-Api-Key'] = user_api_key.trim();
    }
    return v2Request<DocIntelExtractResponse>({
      method: 'POST',
      path: '/api/v2/document-intelligence/extract',
      token: sessionToken,
      body,
      idempotencyPrefix: 'docintel_ext',
      extraHeaders,
      staffHeaders,
      timeoutMs: 65_000,
    });
  },

  listExtractions(
    sessionToken?: string | null,
    params?: { status?: string; document_type?: DocIntelDocumentType },
    staffHeaders?: StaffActorHeadersInput
  ) {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.document_type) qs.set('document_type', params.document_type);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return v2Request<DocIntelListExtractionsResponse>({
      method: 'GET',
      path: `/api/v2/document-intelligence/extractions${suffix}`,
      token: sessionToken,
      staffHeaders,
    });
  },

  getExtraction(
    sessionToken: string | null | undefined,
    extractionId: string,
    staffHeaders?: StaffActorHeadersInput
  ) {
    return v2Request<DocIntelGetExtractionResponse>({
      method: 'GET',
      path: `/api/v2/document-intelligence/extractions/${encodeURIComponent(extractionId)}`,
      token: sessionToken,
      staffHeaders,
    });
  },

  updateDraft(
    sessionToken: string | null | undefined,
    extractionId: string,
    draft: Partial<DocIntelDraftPayload>,
    staffHeaders?: StaffActorHeadersInput
  ) {
    return v2Request<{ ok: boolean; business_id: string; extraction: DocIntelExtractionRecord }>({
      method: 'PATCH',
      path: `/api/v2/document-intelligence/extractions/${encodeURIComponent(extractionId)}/draft`,
      token: sessionToken,
      body: { draft },
      idempotencyPrefix: 'docintel_draft',
      staffHeaders,
    });
  },

  approveDraft(
    sessionToken: string | null | undefined,
    extractionId: string,
    input: {
      approval_target: DocIntelApprovalTargetChoice;
      draft?: Partial<DocIntelDraftPayload>;
    },
    staffHeaders?: StaffActorHeadersInput
  ) {
    return v2Request<DocIntelApproveResponse>({
      method: 'POST',
      path: `/api/v2/document-intelligence/extractions/${encodeURIComponent(extractionId)}/approve`,
      token: sessionToken,
      body: input,
      idempotencyPrefix: 'docintel_approve',
      staffHeaders,
    });
  },

  postProposedJournal(
    sessionToken: string | null | undefined,
    extractionId: string,
    staffHeaders?: StaffActorHeadersInput
  ) {
    return v2Request<{
      ok: boolean;
      business_id: string;
      journal_id: string;
      extraction: DocIntelExtractionRecord;
    }>({
      method: 'POST',
      path: `/api/v2/document-intelligence/extractions/${encodeURIComponent(extractionId)}/post-journal`,
      token: sessionToken,
      body: {},
      idempotencyPrefix: 'docintel_post',
      staffHeaders,
    });
  },

  rejectExtraction(
    sessionToken: string | null | undefined,
    extractionId: string,
    reason: string,
    staffHeaders?: StaffActorHeadersInput
  ) {
    return v2Request<{ ok: boolean; business_id: string; extraction: DocIntelExtractionRecord }>({
      method: 'POST',
      path: `/api/v2/document-intelligence/extractions/${encodeURIComponent(extractionId)}/reject`,
      token: sessionToken,
      body: { reason },
      idempotencyPrefix: 'docintel_reject',
      staffHeaders,
    });
  },

  getAccuracy(
    sessionToken?: string | null,
    params?: { document_type?: DocIntelDocumentType; vision_model?: string },
    staffHeaders?: StaffActorHeadersInput
  ) {
    const qs = new URLSearchParams();
    if (params?.document_type) qs.set('document_type', params.document_type);
    if (params?.vision_model) qs.set('vision_model', params.vision_model);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return v2Request<DocIntelAccuracyResponse>({
      method: 'GET',
      path: `/api/v2/document-intelligence/accuracy${suffix}`,
      token: sessionToken,
      staffHeaders,
    });
  },

  async fetchExtractionPreviewObjectUrl(
    sessionToken: string | null | undefined,
    extractionId: string,
    staffHeaders?: StaffActorHeadersInput
  ): Promise<string | null> {
    const token = sessionToken || getStoredToken();
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const staffTok = token ? currentStaffToken() : null;
    if (staffTok) headers['x-staff-token'] = staffTok;
    if (staffHeaders?.staffId) headers['x-staff-id'] = staffHeaders.staffId;
    if (staffHeaders?.staffRole) headers['x-staff-role'] = staffHeaders.staffRole;

    assertFrontendApiReady();
    const url = resolveApiUrl(
      `/api/v2/document-intelligence/extractions/${encodeURIComponent(extractionId)}/image`
    );
    const res = await fetch(url, {
      method: 'GET',
      headers,
      credentials: 'include',
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },
};
