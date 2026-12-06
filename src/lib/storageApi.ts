import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type { StaffActorHeaders } from './governanceApi.ts';
import type {
  DocumentKind,
  DocumentRecord,
  InlineMigrationBatchResult,
  StorageBackend,
  TenantStorageQuotaSummary,
} from '../shared/storage/types.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function storageRequest<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  token?: string | null,
  body?: unknown,
  opts?: {
    idempotencyPrefix?: string;
    staffHeaders?: StaffActorHeaders;
  }
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) {
    headers.Authorization = `Bearer ${effectiveToken}`;
  }
  if (opts?.staffHeaders?.staffId) {
    headers['x-staff-id'] = opts.staffHeaders.staffId;
  }
  if (opts?.staffHeaders?.staffRole) {
    headers['x-staff-role'] = opts.staffHeaders.staffRole;
  }
  if (method === 'POST' || method === 'DELETE') {
    headers['Idempotency-Key'] = nextIdempotencyKey(opts?.idempotencyPrefix || 'stor');
  }
  if (method === 'POST') {
    headers['Content-Type'] = 'application/json';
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

export interface StorageDocumentsListResponse {
  ok: boolean;
  business_id: string;
  documents: DocumentRecord[];
  quota: TenantStorageQuotaSummary;
}

export interface StorageUploadResponse {
  ok: boolean;
  deduplicated: boolean;
  storage_backend: StorageBackend;
  document: DocumentRecord;
  signed_url: string;
  signed_expires_at: string;
  idempotent_replay?: boolean;
}

export interface SignedUrlResponse {
  ok: boolean;
  document_id: string;
  url: string;
  token: string;
  expires_at: string;
  expires_in_sec: number;
}

export interface InlineMigrationApiResponse extends InlineMigrationBatchResult {
  ok: boolean;
  business_id: string;
  idempotent_replay?: boolean;
}

export const storageApi = {
  getQuota(
    opts?: { businessId?: string },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; quota: TenantStorageQuotaSummary }> {
    const qs = new URLSearchParams();
    if (opts?.businessId?.trim()) qs.set('business_id', opts.businessId.trim());
    const q = qs.toString();
    return storageRequest(
      'GET',
      `/api/v2/storage/quota${q ? `?${q}` : ''}`,
      token,
      undefined,
      { staffHeaders }
    );
  },

  listDocuments(
    opts?: {
      businessId?: string;
      kind?: DocumentKind | 'all';
      linkedEntity?: string;
      branchId?: string;
      limit?: number;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<StorageDocumentsListResponse> {
    const qs = new URLSearchParams();
    if (opts?.businessId?.trim()) qs.set('business_id', opts.businessId.trim());
    if (opts?.kind && opts.kind !== 'all') qs.set('kind', opts.kind);
    if (opts?.linkedEntity?.trim()) qs.set('linked_entity', opts.linkedEntity.trim());
    if (opts?.branchId?.trim()) qs.set('branch_id', opts.branchId.trim());
    if (opts?.limit) qs.set('limit', String(opts.limit));
    const q = qs.toString();
    return storageRequest(
      'GET',
      `/api/v2/storage/documents${q ? `?${q}` : ''}`,
      token,
      undefined,
      { staffHeaders }
    );
  },

  uploadDocument(
    input: {
      businessId?: string;
      branchId?: string;
      kind?: DocumentKind;
      dataUrl?: string;
      contentBase64?: string;
      textContent?: string;
      jsonContent?: unknown;
      mimeType?: string;
      filename?: string;
      linkedEntity?: string;
      expiresInSec?: number;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<StorageUploadResponse> {
    return storageRequest(
      'POST',
      '/api/v2/storage/documents',
      token,
      {
        business_id: input.businessId,
        branch_id: input.branchId,
        kind: input.kind || 'uploaded_document',
        data_url: input.dataUrl,
        content_base64: input.contentBase64,
        text_content: input.textContent,
        json_content: input.jsonContent,
        mime_type: input.mimeType,
        filename: input.filename,
        linked_entity: input.linkedEntity,
        expires_in_sec: input.expiresInSec,
      },
      { idempotencyPrefix: 'stor_doc', staffHeaders }
    );
  },

  archiveReceipt(
    input: {
      businessId?: string;
      branchId?: string;
      saleId: string;
      dataUrl?: string;
      contentBase64?: string;
      textContent?: string;
      jsonContent?: unknown;
      mimeType?: string;
      filename?: string;
      expiresInSec?: number;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<StorageUploadResponse> {
    return storageRequest(
      'POST',
      '/api/v2/storage/receipts/archive',
      token,
      {
        business_id: input.businessId,
        branch_id: input.branchId,
        sale_id: input.saleId,
        data_url: input.dataUrl,
        content_base64: input.contentBase64,
        text_content: input.textContent,
        json_content: input.jsonContent,
        mime_type: input.mimeType,
        filename: input.filename,
        expires_in_sec: input.expiresInSec,
      },
      { idempotencyPrefix: 'stor_rcpt', staffHeaders }
    );
  },

  exportReport(
    input: {
      businessId?: string;
      branchId?: string;
      reportType?: string;
      periodYm?: string;
      jsonContent?: unknown;
      textContent?: string;
      contentBase64?: string;
      mimeType?: string;
      filename?: string;
      expiresInSec?: number;
    },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<StorageUploadResponse> {
    return storageRequest(
      'POST',
      '/api/v2/storage/reports/export',
      token,
      {
        business_id: input.businessId,
        branch_id: input.branchId,
        report_type: input.reportType,
        period_ym: input.periodYm,
        json_content: input.jsonContent,
        text_content: input.textContent,
        content_base64: input.contentBase64,
        mime_type: input.mimeType,
        filename: input.filename,
        expires_in_sec: input.expiresInSec,
      },
      { idempotencyPrefix: 'stor_rep', staffHeaders }
    );
  },

  createSignedUrl(
    documentId: string,
    opts?: { businessId?: string; expiresInSec?: number },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<SignedUrlResponse> {
    return storageRequest(
      'POST',
      `/api/v2/storage/documents/${encodeURIComponent(documentId)}/signed-url`,
      token,
      {
        business_id: opts?.businessId,
        expires_in_sec: opts?.expiresInSec || 300,
      },
      { idempotencyPrefix: 'stor_sign', staffHeaders }
    );
  },

  deleteDocument(
    documentId: string,
    opts?: { businessId?: string },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<{ ok: boolean; deleted_id: string; freed_bytes: number }> {
    const qs = new URLSearchParams();
    if (opts?.businessId?.trim()) qs.set('business_id', opts.businessId.trim());
    const q = qs.toString();
    return storageRequest(
      'DELETE',
      `/api/v2/storage/documents/${encodeURIComponent(documentId)}${q ? `?${q}` : ''}`,
      token,
      undefined,
      { idempotencyPrefix: 'stor_del', staffHeaders }
    );
  },

  migrateInlineBatch(
    opts?: { businessId?: string; limit?: number; dryRun?: boolean },
    token?: string | null,
    staffHeaders?: StaffActorHeaders
  ): Promise<InlineMigrationApiResponse> {
    return storageRequest(
      'POST',
      '/api/v2/storage/migrate-inline',
      token,
      {
        business_id: opts?.businessId,
        limit: opts?.limit ?? 10,
        dry_run: Boolean(opts?.dryRun),
      },
      { idempotencyPrefix: 'stor_mig', staffHeaders }
    );
  },
};
