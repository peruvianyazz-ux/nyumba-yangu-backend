import type { DocumentKind, StorageBackend } from '../storage/types.ts';

export type VaultCategory =
  | 'CONTRACT'
  | 'FRANCHISE_AGREEMENT'
  | 'LEASE'
  | 'LICENSE_PERMIT'
  | 'COMPLIANCE'
  | 'SUPPLIER_CONTRACT'
  | 'EMPLOYEE_CONTRACT'
  | 'OTHER';

export type VaultDocumentStatus = 'ACTIVE' | 'RENEWED' | 'EXPIRED' | 'ARCHIVED';
export type ExpiryAlertState = 'EXPIRED' | 'DUE_SOON' | 'ACTIVE' | 'ARCHIVED' | 'NO_EXPIRY';
export type ReminderStatus = 'PENDING' | 'SENT' | 'ACKNOWLEDGED' | 'DISMISSED';

export interface VaultDocumentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  kind: DocumentKind;
  r2_key: string;
  content_hash: string;
  mime_type: string;
  size: number;
  uploaded_by: string;
  linked_entity: string | null;
  filename: string | null;
  storage_backend: StorageBackend;
  vault_category: VaultCategory | null;
  title: string | null;
  counterparty_name: string | null;
  contract_ref: string | null;
  effective_date: string | null;
  expiry_date: string | null;
  reminder_days_before: number;
  vault_status: VaultDocumentStatus | string;
  owner_uid: string | null;
  notes: string | null;
  last_reminded_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  // Computed fields on read
  expiry_alert_state?: ExpiryAlertState;
  days_to_expiry?: number | null;
}

export interface DocumentExpiryReminderRecord {
  id: string;
  business_id: string;
  branch_id: string;
  document_id: string;
  remind_on_date: string;
  expiry_date: string;
  days_remaining: number;
  channel: 'INBOX' | 'EMAIL' | 'SMS' | 'ALL';
  status: ReminderStatus;
  message: string;
  acknowledged_by?: string | null;
  acknowledged_at?: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
}

const MS_PER_DAY = 86_400_000;

export function diffDaysIso(fromDate: string, toDate: string): number {
  const fromMs = Date.parse(`${fromDate.slice(0, 10)}T00:00:00Z`);
  const toMs = Date.parse(`${toDate.slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

export function evaluateDocumentExpiry(opts: {
  expiryDate?: string | null;
  reminderDaysBefore?: number | null;
  vaultStatus?: string | null;
  archivedAt?: string | null;
  asOfDate: string;
}): {
  expiry_alert_state: ExpiryAlertState;
  days_to_expiry: number | null;
  should_remind: boolean;
} {
  if (opts.archivedAt || opts.vaultStatus === 'ARCHIVED') {
    return { expiry_alert_state: 'ARCHIVED', days_to_expiry: null, should_remind: false };
  }
  const expiry = opts.expiryDate ? opts.expiryDate.slice(0, 10) : null;
  if (!expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry)) {
    return { expiry_alert_state: 'NO_EXPIRY', days_to_expiry: null, should_remind: false };
  }
  const days = diffDaysIso(opts.asOfDate.slice(0, 10), expiry);
  const windowDays = Math.max(0, Math.trunc(Number(opts.reminderDaysBefore ?? 30)));
  if (days < 0) {
    return { expiry_alert_state: 'EXPIRED', days_to_expiry: days, should_remind: true };
  }
  if (days <= windowDays) {
    return { expiry_alert_state: 'DUE_SOON', days_to_expiry: days, should_remind: true };
  }
  return { expiry_alert_state: 'ACTIVE', days_to_expiry: days, should_remind: false };
}

export function buildExpiryReminderMessage(doc: {
  title?: string | null;
  filename?: string | null;
  contract_ref?: string | null;
  counterparty_name?: string | null;
  expiry_date: string;
  days_remaining: number;
}): string {
  const label = doc.title || doc.filename || doc.contract_ref || 'Vault Document';
  const party = doc.counterparty_name ? ` (${doc.counterparty_name})` : '';
  if (doc.days_remaining < 0) {
    return `${label}${party} expired ${Math.abs(doc.days_remaining)} day(s) ago on ${doc.expiry_date}.`;
  }
  if (doc.days_remaining === 0) {
    return `${label}${party} expires today (${doc.expiry_date}).`;
  }
  return `${label}${party} expires in ${doc.days_remaining} day(s) on ${doc.expiry_date}.`;
}
