import { v2Request } from './v2Fetch.ts';
import type { StaffActorHeaders } from './governanceApi.ts';
import type {
  DocumentExpiryReminderRecord,
  VaultCategory,
  VaultDocumentRecord,
  VaultDocumentStatus,
} from '../shared/vault/contractVault.ts';

async function vaultRequest<T>(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  token?: string | null,
  body?: unknown,
  opts?: { idempotencyPrefix?: string; staffHeaders?: StaffActorHeaders }
): Promise<T> {
  return v2Request<T>({
    method,
    path,
    token,
    body,
    idempotencyPrefix: opts?.idempotencyPrefix || 'vault',
    staffHeaders: opts?.staffHeaders,
  });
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
