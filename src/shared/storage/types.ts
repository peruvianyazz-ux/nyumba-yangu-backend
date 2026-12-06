import type { SubscriptionTierId } from '../types.ts';

export const DOCUMENT_KINDS = [
  'canonical_media',
  'receipt',
  'report_export',
  'uploaded_document',
  'vault_file',
] as const;

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export type StorageBackend = 'r2' | 'inline_d1';

export interface DocumentRecord {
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
  created_at: string;
  updated_at: string;
}

export interface StorageQuotaRuleRow {
  id: string;
  tier_id: SubscriptionTierId;
  quota_bytes: number;
  max_file_bytes: number;
  effective_from: string;
  effective_to: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
  note?: string | null;
}

export interface TenantStorageQuotaSummary {
  business_id: string;
  tier_id: SubscriptionTierId;
  exempt: boolean;
  used_bytes: number;
  document_count: number;
  quota_bytes: number | null;
  max_file_bytes: number | null;
  remaining_bytes: number | null;
  utilization_bps: number;
  r2_enabled: boolean;
  rule_id: string | null;
  rule_verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION' | null;
}

export interface SignedUrlTokenClaims {
  v: 1;
  doc_id: string;
  business_id: string;
  r2_key: string;
  exp: number;
}

export interface InlineMigrationBatchResult {
  r2_enabled: boolean;
  migrated_count: number;
  bytes_moved: number;
  skipped_count: number;
  has_more: boolean;
  migrated_ids: string[];
}
