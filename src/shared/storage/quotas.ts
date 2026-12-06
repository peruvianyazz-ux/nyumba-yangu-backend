import type { SubscriptionTierId } from '../types.ts';
import type { StorageQuotaRuleRow } from './types.ts';

export class StorageQuotaError extends Error {
  readonly status: number;
  readonly code: 'STORAGE_QUOTA_EXCEEDED' | 'FILE_TOO_LARGE' | 'QUOTA_RULE_MISSING';
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: 'STORAGE_QUOTA_EXCEEDED' | 'FILE_TOO_LARGE' | 'QUOTA_RULE_MISSING',
    message: string,
    details: Record<string, unknown> = {}
  ) {
    super(message);
    this.name = 'StorageQuotaError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function resolveEffectiveStorageQuotaRule(
  rules: readonly StorageQuotaRuleRow[],
  tierId: SubscriptionTierId,
  asOfDate: string
): StorageQuotaRuleRow | null {
  const cleanDate = String(asOfDate || '').slice(0, 10);
  const matching = rules.filter((r) => {
    if (r.tier_id !== tierId) return false;
    if (r.effective_from > cleanDate) return false;
    if (r.effective_to && r.effective_to < cleanDate) return false;
    return true;
  });
  if (matching.length === 0) return null;
  matching.sort((a, b) => b.effective_from.localeCompare(a.effective_from));
  return matching[0];
}

export interface StorageQuotaEvaluation {
  allowed: boolean;
  projectedBytes: number;
  quotaBytes: number | null;
  maxFileBytes: number | null;
  remainingBytes: number | null;
  utilizationBps: number;
  code?: 'STORAGE_QUOTA_EXCEEDED' | 'FILE_TOO_LARGE' | 'QUOTA_RULE_MISSING';
  reason?: string;
}

export function evaluateStorageQuota(opts: {
  currentUsedBytes: number;
  incomingBytes: number;
  quotaRule: StorageQuotaRuleRow | null;
  exempt?: boolean;
  tierId: SubscriptionTierId;
}): StorageQuotaEvaluation {
  const used = Math.max(0, Math.trunc(Number(opts.currentUsedBytes || 0)));
  const incoming = Math.max(0, Math.trunc(Number(opts.incomingBytes || 0)));
  const projectedBytes = used + incoming;

  if (opts.exempt) {
    return {
      allowed: true,
      projectedBytes,
      quotaBytes: null,
      maxFileBytes: null,
      remainingBytes: null,
      utilizationBps: 0,
    };
  }

  if (!opts.quotaRule) {
    return {
      allowed: false,
      projectedBytes,
      quotaBytes: 0,
      maxFileBytes: 0,
      remainingBytes: 0,
      utilizationBps: 10000,
      code: 'QUOTA_RULE_MISSING',
      reason: `No active storage quota rule found for tier '${opts.tierId}'.`,
    };
  }

  const quotaBytes = Math.max(0, Math.trunc(Number(opts.quotaRule.quota_bytes || 0)));
  const maxFileBytes = Math.max(0, Math.trunc(Number(opts.quotaRule.max_file_bytes || 0)));
  const remainingBytes = Math.max(0, quotaBytes - used);
  const utilizationBps =
    quotaBytes > 0 ? Math.min(10000, Math.round((used * 10000) / quotaBytes)) : 10000;

  if (maxFileBytes > 0 && incoming > maxFileBytes) {
    return {
      allowed: false,
      projectedBytes,
      quotaBytes,
      maxFileBytes,
      remainingBytes,
      utilizationBps,
      code: 'FILE_TOO_LARGE',
      reason: `File size (${incoming} bytes) exceeds ${opts.tierId.toUpperCase()} tier single-file limit (${maxFileBytes} bytes).`,
    };
  }

  if (quotaBytes > 0 && projectedBytes > quotaBytes) {
    return {
      allowed: false,
      projectedBytes,
      quotaBytes,
      maxFileBytes,
      remainingBytes,
      utilizationBps,
      code: 'STORAGE_QUOTA_EXCEEDED',
      reason: `Tenant storage quota exceeded for ${opts.tierId.toUpperCase()} tier (${projectedBytes} / ${quotaBytes} bytes). Upgrade subscription or delete unused documents.`,
    };
  }

  return {
    allowed: true,
    projectedBytes,
    quotaBytes,
    maxFileBytes,
    remainingBytes: Math.max(0, quotaBytes - projectedBytes),
    utilizationBps,
  };
}

export function assertWithinStorageQuota(opts: {
  currentUsedBytes: number;
  incomingBytes: number;
  quotaRule: StorageQuotaRuleRow | null;
  exempt?: boolean;
  tierId: SubscriptionTierId;
}): StorageQuotaEvaluation {
  const result = evaluateStorageQuota(opts);
  if (!result.allowed) {
    const code = result.code || 'STORAGE_QUOTA_EXCEEDED';
    const status = code === 'FILE_TOO_LARGE' ? 413 : code === 'QUOTA_RULE_MISSING' ? 500 : 402;
    throw new StorageQuotaError(status, code, result.reason || 'Storage quota exceeded.', {
      tier_id: opts.tierId,
      used_bytes: opts.currentUsedBytes,
      incoming_bytes: opts.incomingBytes,
      quota_bytes: result.quotaBytes,
      max_file_bytes: result.maxFileBytes,
      remaining_bytes: result.remainingBytes,
    });
  }
  return result;
}
