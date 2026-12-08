import { ApiHttpError, getStoredToken, resolveApiUrl } from './api.ts';
import type { StaffActorHeaders } from './governanceApi.ts';
import type {
  DocumentExpiryReminderRecord,
  VaultCategory,
  VaultDocumentRecord,
  VaultDocumentStatus,
} from '../shared/vault/contractVault.ts';

function nextIdempotencyKey(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function vaultRequest<T>(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  token?: string | null,
  body?: unknown,
  opts?: { idempotencyPrefix?: string; staffHeaders?: StaffActorHeaders }
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Requested-With': 'maze-web',
  };
  const effectiveToken = token || getStoredToken();
  if (effectiveToken) headers.Authorization = `Bearer ${effectiveToken}`;
  if (opts?.staffHeaders?.staffId) headers['x-staff-id'] = opts.staffHeaders.staffId;
  if (opts?.staffHeaders?.staffRole) headers['x-staff-role'] = opts.staffHeaders.staffRole;
  if (method === 'POST' || method === 'PATCH') {
    headers['Content-Type'] = 'application/json';
    headers['Idempotency-Key'] = nextIdempotencyKey(opts?.idempotencyPrefix || 'vlt');
  }

  const res = await fetch(resolveApiUrl(path), {
    method,
    headers,
    credentials: 'include',
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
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
    throw new ApiHttpError(
      res.status,
      errObj?.message || `Request failed (${res.status})`,
      errObj?.code
    );
  }
  return parsed as unknown as T;
}

export interface VaultListResponse {
  ok: boolean;
  business_id: string;
  as_of_date: string;
  documents: VaultDocumentRecord[];
  reminders: DocumentExpiryReminderRecord[];
  summary: {
    total: number;
    expired: number;
    due_soon: number;
    active: number;
    pending_reminders: number;
  };
}

export const vaultApi = {
  list(
    opts?: { category?: string; alert_state?: string; q?: string },
    token?: string | null
  ): Promise<VaultListResponse> {
    const qs = new URLSearchParams();
    if (opts?.category && opts.category !== 'ALL') qs.set('category', opts.category);
    if (opts?.alert_state && opts.alert_state !== 'ALL') qs.set('alert_state', opts.alert_state);
    if (opts?.q?.trim()) qs.set('q', opts.q.trim());
    const q = qs.toString();
    return vaultRequest('GET', `/api/v2/vault-contracts${q ? `?${q}` : ''}`, token);
  },

  uploadContract(
    payload: {
      title: string;
      vault_category: VaultCategory;
      counterparty_name?: string;
      contract_ref?: string;
      effective_date?: string;
      expiry_date?: string;
      reminder_days_before?: number;
      filename?: string;
      mime_type?: string;
      content_base64?: string;
      content_text?: string;
      notes?: string;
      require_renewal_approval?: boolean;
    },
    token?: string | null
  ): Promise<{
    ok: boolean;
    document: VaultDocumentRecord;
    signed_url: string;
  }> {
    return vaultRequest('POST', '/api/v2/vault-contracts', token, payload, {
      idempotencyPrefix: 'vlt_up',
    });
  },

  updateMetadata(
    documentId: string,
    payload: {
      title?: string;
      counterparty_name?: string;
      contract_ref?: string;
      expiry_date?: string | null;
      reminder_days_before?: number;
      vault_status?: VaultDocumentStatus;
      notes?: string;
    },
    token?: string | null
  ): Promise<{ ok: boolean; document: VaultDocumentRecord }> {
    return vaultRequest(
      'PATCH',
      `/api/v2/vault-contracts/${encodeURIComponent(documentId)}`,
      token,
      payload,
      { idempotencyPrefix: 'vlt_upd' }
    );
  },

  checkExpiryReminders(
    payload?: { as_of_date?: string; channel?: 'INBOX' | 'EMAIL' | 'SMS' | 'ALL' },
    token?: string | null
  ): Promise<{
    ok: boolean;
    checked_count: number;
    reminders_generated: number;
    reminders: DocumentExpiryReminderRecord[];
  }> {
    return vaultRequest('POST', '/api/v2/vault-contracts/check-expiry', token, payload || {}, {
      idempotencyPrefix: 'vlt_rem',
    });
  },

  acknowledgeReminder(
    reminderId: string,
    status: 'ACKNOWLEDGED' | 'DISMISSED' = 'ACKNOWLEDGED',
    token?: string | null
  ): Promise<{ ok: boolean; id: string; status: string }> {
    return vaultRequest(
      'POST',
      `/api/v2/vault-contracts/reminders/${encodeURIComponent(reminderId)}/ack`,
      token,
      { status },
      { idempotencyPrefix: 'vlt_ack' }
    );
  },
};
