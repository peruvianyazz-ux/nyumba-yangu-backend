import { buildBalancedJournalEntry } from '../erpAccounting.ts';
import {
  minorToKes,
  resolveEffectiveTaxRule,
  type TaxRateRuleRow,
} from '../migration/normalizeVendorState.ts';
import type { JournalEntryRecord, JournalLineInput, SubscriptionTierId } from '../types.ts';

export const DOCUMENT_KINDS = [
  'canonical_media',
  'receipt',
  'report_export',
  'uploaded_document',
  'vault_file',
] as const;

export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
export type StorageBackend = 'r2' | 'inline';

export const DEFAULT_SIGNED_URL_TTL_SEC = 300;
export const MAX_SIGNED_URL_TTL_SEC = 3600;
export const MIN_SIGNED_URL_TTL_SEC = 30;
export const MAX_INLINE_FALLBACK_BYTES = 700 * 1024; // Keeps base64 payload comfortably under D1's 1 MB row limit

export interface DocumentRecord {
  id: string;
  business_id: string;
  branch_id: string;
  kind: DocumentKind;
  r2_key: string;
  content_hash: string;
  mime_type: string;
  size: number;
  storage_backend: StorageBackend;
  uploaded_by: string;
  linked_entity: string;
  linked_entity_id: string | null;
  filename: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface StorageQuotaRuleRow {
  id: string;
  tier_id: SubscriptionTierId;
  quota_bytes: number;
  max_file_bytes: number;
  overage_unit_bytes: number;
  overage_rate_minor: number;
  tax_ty_cd: string;
  effective_from: string; // YYYY-MM-DD
  effective_to?: string | null; // YYYY-MM-DD inclusive, null = open-ended
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION';
}

export interface TenantStorageUsage {
  business_id: string;
  used_bytes: number;
  document_count: number;
  updated_at: string;
}

export interface StorageQuotaEvaluation {
  allowed: boolean;
  tier_id: SubscriptionTierId;
  rule_id: string | null;
  verification_status: 'VERIFIED' | 'NEEDS_VERIFICATION' | 'UNCONFIGURED';
  used_bytes: number;
  incoming_bytes: number;
  projected_used_bytes: number;
  quota_bytes: number;
  max_file_bytes: number;
  remaining_bytes: number;
  overage_bytes: number;
  reason?: string;
}

export interface StorageOverageChargeCalculation {
  overageBytes: number;
  billableUnits: number;
  unitRateMinor: number;
  subtotalMinor: number;
  taxRateBps: number;
  taxMinor: number;
  totalMinor: number;
  quotaRuleId: string | null;
  taxRuleId: string | null;
}

export function isValidDocumentKind(value: unknown): value is DocumentKind {
  return typeof value === 'string' && (DOCUMENT_KINDS as readonly string[]).includes(value);
}

export function extensionForMimeType(mimeType: string): string {
  const clean = String(mimeType || '').split(';')[0].trim().toLowerCase();
  if (clean === 'image/webp') return 'webp';
  if (clean === 'image/jpeg' || clean === 'image/jpg') return 'jpg';
  if (clean === 'image/png') return 'png';
  if (clean === 'application/pdf') return 'pdf';
  if (clean === 'text/csv') return 'csv';
  if (clean === 'application/json') return 'json';
  if (clean === 'application/gzip' || clean === 'application/x-gzip') return 'gz';
  if (
    clean === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return 'xlsx';
  }
  if (clean === 'application/octet-stream') return 'bin';
  return 'bin';
}

export function buildContentHashR2Key(opts: {
  businessId: string;
  kind: DocumentKind;
  contentHash: string;
  mimeType: string;
}): string {
  const cleanHash = String(opts.contentHash || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-f0-9]/g, '')
    .slice(0, 64);
  if (cleanHash.length < 16) {
    throw new Error('Valid SHA-256 content_hash is required to build an R2 object key.');
  }
  const cleanBiz = String(opts.businessId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
  const ext = opts.kind === 'vault_file' ? 'enc' : extensionForMimeType(opts.mimeType);
  if (opts.kind === 'canonical_media') {
    return `canonical_media/${cleanHash}.${ext}`;
  }
  if (!cleanBiz) {
    throw new Error('business_id is required for tenant-scoped R2 object keys.');
  }
  const folder =
    opts.kind === 'receipt'
      ? 'receipts'
      : opts.kind === 'report_export'
        ? 'reports'
        : opts.kind === 'vault_file'
          ? 'vault'
          : 'documents';
  return `tenants/${cleanBiz}/${folder}/${cleanHash}.${ext}`;
}

export function resolveEffectiveStorageQuotaRule(
  rules: readonly StorageQuotaRuleRow[],
  tierId: SubscriptionTierId,
  asOfDate: string
): StorageQuotaRuleRow | null {
  const dateKey = String(asOfDate || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;

  const eligible = rules
    .filter((r) => {
      if (r.tier_id !== tierId) return false;
      if (r.effective_from > dateKey) return false;
      if (r.effective_to && dateKey > r.effective_to) return false;
      return true;
    })
    .sort((a, b) => b.effective_from.localeCompare(a.effective_from));

  return eligible[0] ?? null;
}

export function evaluateStorageQuota(opts: {
  tierId: SubscriptionTierId;
  rule: StorageQuotaRuleRow | null;
  currentUsedBytes: number;
  incomingBytes: number;
  exempt?: boolean;
  isDeduplicated?: boolean;
}): StorageQuotaEvaluation {
  const usedBytes = Math.max(0, Math.trunc(Number(opts.currentUsedBytes || 0)));
  const incomingBytes = Math.max(0, Math.trunc(Number(opts.incomingBytes || 0)));
  const effectiveIncoming = opts.isDeduplicated ? 0 : incomingBytes;
  const projectedUsedBytes = usedBytes + effectiveIncoming;

  if (!opts.rule) {
    if (opts.exempt) {
      return {
        allowed: true,
        tier_id: opts.tierId,
        rule_id: null,
        verification_status: 'UNCONFIGURED',
        used_bytes: usedBytes,
        incoming_bytes: incomingBytes,
        projected_used_bytes: projectedUsedBytes,
        quota_bytes: Number.MAX_SAFE_INTEGER,
        max_file_bytes: Number.MAX_SAFE_INTEGER,
        remaining_bytes: Number.MAX_SAFE_INTEGER,
        overage_bytes: 0,
      };
    }
    return {
      allowed: false,
      tier_id: opts.tierId,
      rule_id: null,
      verification_status: 'UNCONFIGURED',
      used_bytes: usedBytes,
      incoming_bytes: incomingBytes,
      projected_used_bytes: projectedUsedBytes,
      quota_bytes: 0,
      max_file_bytes: 0,
      remaining_bytes: 0,
      overage_bytes: effectiveIncoming,
      reason: `No active storage_quota_rules row configured for tier '${opts.tierId}'.`,
    };
  }

  const quotaBytes = Math.max(0, Math.trunc(opts.rule.quota_bytes));
  const maxFileBytes = Math.max(0, Math.trunc(opts.rule.max_file_bytes));

  if (opts.exempt) {
    return {
      allowed: true,
      tier_id: opts.tierId,
      rule_id: opts.rule.id,
      verification_status: opts.rule.verification_status,
      used_bytes: usedBytes,
      incoming_bytes: incomingBytes,
      projected_used_bytes: projectedUsedBytes,
      quota_bytes: quotaBytes,
      max_file_bytes: maxFileBytes,
      remaining_bytes: Math.max(0, quotaBytes - projectedUsedBytes),
      overage_bytes: 0,
    };
  }

  if (incomingBytes > maxFileBytes) {
    return {
      allowed: false,
      tier_id: opts.tierId,
      rule_id: opts.rule.id,
      verification_status: opts.rule.verification_status,
      used_bytes: usedBytes,
      incoming_bytes: incomingBytes,
      projected_used_bytes: projectedUsedBytes,
      quota_bytes: quotaBytes,
      max_file_bytes: maxFileBytes,
      remaining_bytes: Math.max(0, quotaBytes - usedBytes),
      overage_bytes: Math.max(0, projectedUsedBytes - quotaBytes),
      reason: `File size (${incomingBytes} bytes) exceeds ${opts.tierId} tier per-file cap (${maxFileBytes} bytes).`,
    };
  }

  if (!opts.isDeduplicated && projectedUsedBytes > quotaBytes) {
    return {
      allowed: false,
      tier_id: opts.tierId,
      rule_id: opts.rule.id,
      verification_status: opts.rule.verification_status,
      used_bytes: usedBytes,
      incoming_bytes: incomingBytes,
      projected_used_bytes: projectedUsedBytes,
      quota_bytes: quotaBytes,
      max_file_bytes: maxFileBytes,
      remaining_bytes: Math.max(0, quotaBytes - usedBytes),
      overage_bytes: projectedUsedBytes - quotaBytes,
      reason: `Storage quota exceeded for ${opts.tierId} tier (${projectedUsedBytes} > ${quotaBytes} bytes).`,
    };
  }

  return {
    allowed: true,
    tier_id: opts.tierId,
    rule_id: opts.rule.id,
    verification_status: opts.rule.verification_status,
    used_bytes: usedBytes,
    incoming_bytes: incomingBytes,
    projected_used_bytes: projectedUsedBytes,
    quota_bytes: quotaBytes,
    max_file_bytes: maxFileBytes,
    remaining_bytes: Math.max(0, quotaBytes - projectedUsedBytes),
    overage_bytes: 0,
  };
}

export function computeStorageOverageChargeMinor(opts: {
  overageBytes: number;
  quotaRule: StorageQuotaRuleRow | null;
  taxRules: readonly TaxRateRuleRow[];
  asOfDate: string;
}): StorageOverageChargeCalculation {
  const overageBytes = Math.max(0, Math.trunc(Number(opts.overageBytes || 0)));
  if (overageBytes <= 0 || !opts.quotaRule) {
    return {
      overageBytes,
      billableUnits: 0,
      unitRateMinor: 0,
      subtotalMinor: 0,
      taxRateBps: 0,
      taxMinor: 0,
      totalMinor: 0,
      quotaRuleId: opts.quotaRule?.id ?? null,
      taxRuleId: null,
    };
  }

  const unitBytes = Math.max(1, Math.trunc(opts.quotaRule.overage_unit_bytes));
  const unitRateMinor = Math.max(0, Math.trunc(opts.quotaRule.overage_rate_minor));
  const billableUnits = Math.ceil(overageBytes / unitBytes);
  const subtotalMinor = billableUnits * unitRateMinor;

  const taxRule = resolveEffectiveTaxRule(
    [...opts.taxRules],
    opts.quotaRule.tax_ty_cd || 'B',
    opts.asOfDate
  );
  const taxRateBps = taxRule ? Math.max(0, Math.trunc(taxRule.rate_bps)) : 0;
  const taxMinor =
    subtotalMinor > 0 && taxRateBps > 0
      ? Math.round((subtotalMinor * taxRateBps) / 10_000)
      : 0;

  return {
    overageBytes,
    billableUnits,
    unitRateMinor,
    subtotalMinor,
    taxRateBps,
    taxMinor,
    totalMinor: subtotalMinor + taxMinor,
    quotaRuleId: opts.quotaRule.id,
    taxRuleId: taxRule?.id ?? null,
  };
}

export function buildJournalForStorageOverage(opts: {
  journalId: string;
  businessId: string;
  branchId?: string;
  legalEntityId?: string | null;
  referenceId: string;
  entryDate: string;
  subtotalMinor: number;
  taxMinor: number;
  createdBy: string;
  createdAt: string;
}): JournalEntryRecord | null {
  const subtotalMinor = Math.max(0, Math.trunc(opts.subtotalMinor));
  const taxMinor = Math.max(0, Math.trunc(opts.taxMinor));
  const totalMinor = subtotalMinor + taxMinor;
  if (totalMinor <= 0) return null;

  const lines: JournalLineInput[] = [];
  if (subtotalMinor > 0) {
    lines.push({
      account_code: '5230',
      debit_kes: minorToKes(subtotalMinor),
      credit_kes: 0,
      line_memo: `Cloud R2 storage overage (${opts.referenceId})`,
      dimension_tag: opts.branchId || 'main',
    });
  }
  if (taxMinor > 0) {
    lines.push({
      account_code: '1350',
      debit_kes: minorToKes(taxMinor),
      credit_kes: 0,
      line_memo: `Input VAT on storage overage (${opts.referenceId})`,
      dimension_tag: opts.branchId || 'main',
    });
  }
  lines.push({
    account_code: '2010',
    debit_kes: 0,
    credit_kes: minorToKes(totalMinor),
    line_memo: `Storage overage payable (${opts.referenceId})`,
    dimension_tag: opts.branchId || 'main',
  });

  return buildBalancedJournalEntry({
    id: opts.journalId,
    business_id: opts.businessId,
    legal_entity_id: opts.legalEntityId ?? undefined,
    branch_id: opts.branchId || 'main',
    entry_date: opts.entryDate,
    source_type: 'SAAS_BILLING',
    source_id: opts.referenceId,
    memo: `Storage overage billing ${opts.referenceId}`,
    lines,
    created_by: opts.createdBy,
    created_at: opts.createdAt,
  });
}

export function buildSignedUrlCanonicalMessage(opts: {
  documentId: string;
  businessId: string;
  r2Key: string;
  contentHash: string;
  expSec: number;
}): string {
  return [
    'maze-r2-v1',
    String(opts.documentId || ''),
    String(opts.businessId || ''),
    String(opts.r2Key || ''),
    String(opts.contentHash || ''),
    String(Math.trunc(opts.expSec)),
  ].join('|');
}

export function clampSignedUrlTtlSeconds(rawTtl: unknown): number {
  const n = Math.trunc(Number(rawTtl || DEFAULT_SIGNED_URL_TTL_SEC));
  if (!Number.isFinite(n)) return DEFAULT_SIGNED_URL_TTL_SEC;
  return Math.max(MIN_SIGNED_URL_TTL_SEC, Math.min(MAX_SIGNED_URL_TTL_SEC, n));
}

export function isSignedUrlTimestampValid(opts: {
  expSec: number;
  nowSec?: number;
  maxTtlSec?: number;
}): boolean {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const expSec = Math.trunc(Number(opts.expSec || 0));
  const maxTtl = opts.maxTtlSec ?? MAX_SIGNED_URL_TTL_SEC;
  if (!Number.isFinite(expSec) || expSec <= nowSec) return false;
  if (expSec - nowSec > maxTtl + 60) return false;
  return true;
}
