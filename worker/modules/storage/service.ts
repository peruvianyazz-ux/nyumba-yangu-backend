import {
  assertWithinStorageQuota,
  resolveEffectiveStorageQuotaRule,
  StorageQuotaError,
} from '../../../src/shared/storage/quotas.ts';
import { resolveSecretWithKvFallback } from '../../../src/shared/runtimeEnv.ts';
import {
  base64ToBytes,
  buildContentHashR2Key,
  buildSignedStorageUrl,
  bytesToBase64,
  MAX_INLINE_FALLBACK_BYTES,
  sanitizeMimeType,
  sanitizeSegment,
  sha256HexBytes,
  verifyStorageUrlToken,
} from '../../../src/shared/storage/service.ts';
import type {
  DocumentKind,
  DocumentRecord,
  InlineMigrationBatchResult,
  StorageBackend,
  StorageQuotaRuleRow,
  TenantStorageQuotaSummary,
} from '../../../src/shared/storage/types.ts';
import {
  isSubscriptionExemptAccount,
  maxSubscriptionTier,
} from '../../../src/shared/subscriptionEntitlements.ts';
import { normalizeSubscriptionTierId } from '../../../src/shared/syncCore.ts';
import type { SubscriptionTierId } from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import { GuardError } from '../_shared/guards.ts';
import { evaluateBusinessEntitlementsFromWorker } from '../entitlements/service.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

interface TenantEntitlementRow {
  uid: string;
  username: string;
  admin: number;
  vendor_profile: string | null;
}

interface LicenseRow {
  tier_id: string;
  expires_at_ms: number;
}

interface OverrideRow {
  comp_free_tier: string | null;
  expires_at: string | null;
  lifetime_founding: number;
}

interface UsageRow {
  business_id: string;
  used_bytes: number;
  document_count: number;
  updated_at: string;
}

interface DocumentDbRow {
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
  inline_fallback?: string | null;
  created_at: string;
  updated_at: string;
}

function makeDocId(prefix = 'doc'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function randomHex(byteCount = 32): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function runD1Batch(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(statements);
    return;
  }
  for (const stmt of statements) {
    await stmt.run();
  }
}

export function hasR2Binding(env: Env): boolean {
  return Boolean(
    env.VAULT_R2 &&
      typeof env.VAULT_R2.put === 'function' &&
      typeof env.VAULT_R2.get === 'function'
  );
}

export async function resolveStorageSigningSecret(env: Env): Promise<string> {
  const kvKey = 'sys:r2_signing_hmac_key';
  return resolveSecretWithKvFallback({
    chain: [
      { name: 'R2_SIGNING_SECRET', value: env.R2_SIGNING_SECRET },
      { name: 'MAZE_LICENSE_SECRET', value: env.MAZE_LICENSE_SECRET },
      { name: 'DARAJA_KEK_SECRET', value: env.DARAJA_KEK_SECRET },
      { name: 'ETIMS_KEK_SECRET', value: env.ETIMS_KEK_SECRET },
    ],
    missingLabel: 'R2_SIGNING_SECRET',
    input: env,
    readExisting: async () => {
      const existing = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return existing?.v;
    },
    generateAndStore: async () => {
      const generated = randomHex(32);
      await env.DB.prepare('INSERT OR IGNORE INTO kv_store (k, v, expires_at) VALUES (?, ?, NULL)')
        .bind(kvKey, generated)
        .run()
        .catch(() => undefined);
      const stored = await env.DB.prepare('SELECT v FROM kv_store WHERE k = ? LIMIT 1')
        .bind(kvKey)
        .first<{ v: string }>()
        .catch(() => null);
      return stored?.v || generated;
    },
  });
}

export async function resolveTenantStorageTier(
  db: Env['DB'],
  businessId: string,
  nowMs = Date.now()
): Promise<{
  tierId: SubscriptionTierId;
  exempt: boolean;
  storageBytesLimit?: number | null;
  maxFileBytes?: number | null;
  suspended?: boolean;
}> {
  try {
    const ent = await evaluateBusinessEntitlementsFromWorker(db, businessId, { nowMs });
    return {
      tierId: ent.effective_tier,
      exempt: ent.exempt,
      storageBytesLimit: ent.storage_bytes_limit,
      maxFileBytes: ent.max_file_bytes,
      suspended: ent.is_suspended,
    };
  } catch {
    // Fall back to legacy lookup only on partial-schema unit fixtures lacking 0084 tables
  }
  const [userRow, licenseRow, overrideRow] = await Promise.all([
    db
      .prepare('SELECT uid, username, admin, vendor_profile FROM users WHERE uid = ? LIMIT 1')
      .bind(businessId)
      .first<TenantEntitlementRow>()
      .catch(() => null),
    db
      .prepare('SELECT tier_id, expires_at_ms FROM business_licenses WHERE uid = ? LIMIT 1')
      .bind(businessId)
      .first<LicenseRow>()
      .catch(() => null),
    db
      .prepare(
        'SELECT comp_free_tier, expires_at, lifetime_founding FROM vendor_subscription_overrides WHERE uid = ? LIMIT 1'
      )
      .bind(businessId)
      .first<OverrideRow>()
      .catch(() => null),
  ]);

  const exemption = isSubscriptionExemptAccount({
    uid: businessId,
    username: userRow?.username,
    admin: userRow?.admin,
  });
  if (exemption.exempt) {
    return { tierId: 'enterprise', exempt: true };
  }

  let effectiveTier: SubscriptionTierId = 'free';
  const graceMs = 3 * 86_400_000;

  if (licenseRow && licenseRow.tier_id !== 'free') {
    const expMs = Number(licenseRow.expires_at_ms || 0);
    if (expMs + graceMs > nowMs) {
      effectiveTier = maxSubscriptionTier(
        effectiveTier,
        normalizeSubscriptionTierId(licenseRow.tier_id)
      );
    }
  }

  if (userRow?.vendor_profile) {
    try {
      const prof = JSON.parse(userRow.vendor_profile) as { growth_trial_ends_at?: string };
      const trialEndsMs = prof?.growth_trial_ends_at
        ? Date.parse(prof.growth_trial_ends_at)
        : NaN;
      if (Number.isFinite(trialEndsMs) && trialEndsMs + graceMs > nowMs) {
        effectiveTier = maxSubscriptionTier(effectiveTier, 'growth');
      }
    } catch {
      // Ignore malformed profile JSON
    }
  }

  if (overrideRow?.comp_free_tier) {
    const expMs = overrideRow.expires_at ? Date.parse(overrideRow.expires_at) : NaN;
    const overrideActive = Number.isFinite(expMs)
      ? expMs > nowMs
      : Boolean(overrideRow.lifetime_founding);
    if (overrideActive) {
      effectiveTier = maxSubscriptionTier(
        effectiveTier,
        normalizeSubscriptionTierId(overrideRow.comp_free_tier)
      );
    }
  }

  return { tierId: effectiveTier, exempt: false };
}

export async function loadActiveStorageQuotaRule(
  db: Env['DB'],
  tierId: SubscriptionTierId,
  asOfDate: string
): Promise<StorageQuotaRuleRow | null> {
  const res = await db
    .prepare(
      `SELECT id, tier_id, quota_bytes, max_file_bytes, effective_from, effective_to, verification_status, note
       FROM storage_quota_rules
       WHERE tier_id = ?
       ORDER BY effective_from DESC
       LIMIT 20`
    )
    .bind(tierId)
    .all<StorageQuotaRuleRow>();
  return resolveEffectiveStorageQuotaRule(res.results || [], tierId, asOfDate);
}

function mapDocRow(row: DocumentDbRow): DocumentRecord {
  return {
    id: row.id,
    business_id: row.business_id,
    branch_id: row.branch_id || 'main',
    kind: row.kind,
    r2_key: row.r2_key,
    content_hash: row.content_hash,
    mime_type: row.mime_type,
    size: Number(row.size || 0),
    uploaded_by: row.uploaded_by,
    linked_entity: row.linked_entity || null,
    filename: row.filename || null,
    storage_backend: row.storage_backend,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export class WorkerStorageService {
  private readonly env: Env;

  constructor(env: Env) {
    this.env = env;
  }

  get r2Enabled(): boolean {
    return hasR2Binding(this.env);
  }

  async getQuotaSummary(businessId: string, nowIso = new Date().toISOString()): Promise<TenantStorageQuotaSummary> {
    const asOfDate = nowIso.slice(0, 10);
    const [resolvedTier, usageRow] = await Promise.all([
      resolveTenantStorageTier(this.env.DB, businessId),
      this.env.DB.prepare(
        'SELECT business_id, used_bytes, document_count, updated_at FROM tenant_storage_usage WHERE business_id = ? LIMIT 1'
      )
        .bind(businessId)
        .first<UsageRow>(),
    ]);
    const { tierId, exempt, storageBytesLimit, maxFileBytes: entMaxFileBytes } = resolvedTier;
    const rule = await loadActiveStorageQuotaRule(this.env.DB, tierId, asOfDate);
    const usedBytes = Math.max(0, Number(usageRow?.used_bytes || 0));
    const docCount = Math.max(0, Number(usageRow?.document_count || 0));
    const ruleQuotaBytes = rule ? Number(rule.quota_bytes) : 0;
    const quotaBytes = exempt
      ? null
      : storageBytesLimit !== undefined
        ? storageBytesLimit
        : rule
          ? ruleQuotaBytes
          : 0;
    const maxFileBytes = exempt
      ? null
      : entMaxFileBytes !== undefined
        ? entMaxFileBytes
        : rule
          ? Number(rule.max_file_bytes)
          : 0;
    const remainingBytes =
      quotaBytes === null ? null : Math.max(0, quotaBytes - usedBytes);
    const utilizationBps =
      quotaBytes === null || quotaBytes <= 0
        ? 0
        : Math.min(10000, Math.round((usedBytes * 10000) / quotaBytes));

    return {
      business_id: businessId,
      tier_id: tierId,
      exempt,
      used_bytes: usedBytes,
      document_count: docCount,
      quota_bytes: quotaBytes,
      max_file_bytes: maxFileBytes,
      remaining_bytes: remainingBytes,
      utilization_bps: utilizationBps,
      r2_enabled: this.r2Enabled,
      rule_id: rule?.id || null,
      rule_verification_status: rule?.verification_status || null,
    };
  }

  async put(opts: {
    businessId: string;
    branchId?: string;
    kind: DocumentKind;
    bytes: Uint8Array;
    mimeType: string;
    uploadedBy: string;
    linkedEntity?: string | null;
    filename?: string | null;
    r2KeyOverride?: string;
    skipQuotaCheck?: boolean;
    nowIso?: string;
  }): Promise<{ document: DocumentRecord; deduplicated: boolean; storage_backend: StorageBackend }> {
    const nowIso = opts.nowIso || new Date().toISOString();
    const asOfDate = nowIso.slice(0, 10);
    const mimeType = sanitizeMimeType(opts.mimeType);
    const branchId = sanitizeSegment(opts.branchId, 'main', 48);
    const linkedEntity = opts.linkedEntity ? String(opts.linkedEntity).trim().slice(0, 160) : null;
    const filename = opts.filename ? sanitizeSegment(opts.filename, 'file', 120) : null;
    const bytes = opts.bytes;

    if (!bytes || bytes.byteLength === 0) {
      throw new GuardError(400, 'EMPTY_FILE', 'Cannot store an empty file.');
    }

    const contentHash = await sha256HexBytes(bytes);
    const r2Key =
      opts.r2KeyOverride ||
      buildContentHashR2Key({
        businessId: opts.businessId,
        kind: opts.kind,
        contentHash,
        mimeType,
      });

    const existing = await this.env.DB.prepare(
      `SELECT id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
              uploaded_by, linked_entity, filename, storage_backend, inline_fallback,
              created_at, updated_at
       FROM documents
       WHERE business_id = ? AND content_hash = ? AND kind = ?
       LIMIT 1`
    )
      .bind(opts.businessId, contentHash, opts.kind)
      .first<DocumentDbRow>();

    if (existing && (existing.linked_entity || null) === linkedEntity) {
      // If R2 became available and existing row was inline, promote it transparently
      if (this.r2Enabled && existing.storage_backend === 'inline_d1' && existing.inline_fallback) {
        const rawBytes = base64ToBytes(existing.inline_fallback);
        await this.env.VAULT_R2!.put(existing.r2_key, rawBytes, {
          httpMetadata: { contentType: existing.mime_type },
        });
        await this.env.DB.prepare(
          `UPDATE documents
           SET storage_backend = 'r2', inline_fallback = NULL, updated_at = ?
           WHERE id = ? AND business_id = ?`
        )
          .bind(nowIso, existing.id, opts.businessId)
          .run();
        existing.storage_backend = 'r2';
      }
      return {
        document: mapDocRow(existing),
        deduplicated: true,
        storage_backend: existing.storage_backend,
      };
    }

    const billableBytes = existing ? 0 : bytes.byteLength;

    if (!opts.skipQuotaCheck) {
      const [resolvedTier, usageRow] = await Promise.all([
        resolveTenantStorageTier(this.env.DB, opts.businessId),
        this.env.DB.prepare(
          'SELECT used_bytes FROM tenant_storage_usage WHERE business_id = ? LIMIT 1'
        )
          .bind(opts.businessId)
          .first<{ used_bytes: number }>(),
      ]);
      const { tierId, exempt, storageBytesLimit, maxFileBytes, suspended } = resolvedTier;
      if (suspended) {
        throw new GuardError(402, 'SUBSCRIPTION_SUSPENDED', 'Subscription suspended; file uploads are disabled.');
      }
      const quotaRule = await loadActiveStorageQuotaRule(this.env.DB, tierId, asOfDate);
      const effectiveQuotaRule =
        storageBytesLimit === null
          ? quotaRule
          : storageBytesLimit !== undefined || maxFileBytes !== undefined
            ? {
                id: quotaRule?.id || `plan_ent_${tierId}`,
                tier_id: tierId,
                quota_bytes:
                  storageBytesLimit !== undefined
                    ? Number(storageBytesLimit)
                    : Number(quotaRule?.quota_bytes || 0),
                max_file_bytes:
                  maxFileBytes !== undefined && maxFileBytes !== null
                    ? Number(maxFileBytes)
                    : Number(quotaRule?.max_file_bytes || 0),
                effective_from: quotaRule?.effective_from || asOfDate,
                effective_to: quotaRule?.effective_to ?? null,
                verification_status: quotaRule?.verification_status || 'NEEDS_VERIFICATION',
                note: quotaRule?.note ?? null,
              }
            : quotaRule;
      const unlimitedPlan = storageBytesLimit === null;
      try {
        assertWithinStorageQuota({
          currentUsedBytes: Number(usageRow?.used_bytes || 0),
          incomingBytes: billableBytes > 0 ? billableBytes : bytes.byteLength,
          quotaRule: effectiveQuotaRule,
          exempt: exempt || unlimitedPlan,
          tierId,
        });
      } catch (err) {
        if (err instanceof StorageQuotaError) {
          throw new GuardError(err.status, err.code, err.message);
        }
        throw err;
      }
    }

    let storageBackend: StorageBackend = 'inline_d1';
    let inlineFallback: string | null = null;
    const effectiveR2Key = existing ? existing.r2_key : r2Key;

    if (this.r2Enabled) {
      if (!existing || existing.storage_backend !== 'r2') {
        await this.env.VAULT_R2!.put(effectiveR2Key, bytes, {
          httpMetadata: { contentType: mimeType },
        });
      }
      storageBackend = 'r2';
      inlineFallback = null;
    } else {
      if (bytes.byteLength > MAX_INLINE_FALLBACK_BYTES) {
        throw new GuardError(
          413,
          'INLINE_FALLBACK_LIMIT',
          `VAULT_R2 binding is absent; inline D1 fallback supports objects up to ${MAX_INLINE_FALLBACK_BYTES} bytes.`
        );
      }
      storageBackend = 'inline_d1';
      inlineFallback = existing?.inline_fallback || bytesToBase64(bytes);
    }

    const docId = makeDocId('doc');
    const stmts: D1Statement[] = [
      this.env.DB.prepare(
        `INSERT INTO documents (
          id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
          uploaded_by, linked_entity, filename, storage_backend, inline_fallback,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        docId,
        opts.businessId,
        branchId,
        opts.kind,
        effectiveR2Key,
        contentHash,
        mimeType,
        billableBytes > 0 ? bytes.byteLength : 0,
        opts.uploadedBy,
        linkedEntity,
        filename,
        storageBackend,
        inlineFallback,
        nowIso,
        nowIso
      ),
      this.env.DB.prepare(
        `INSERT INTO tenant_storage_usage (business_id, used_bytes, document_count, updated_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(business_id) DO UPDATE SET
           used_bytes = used_bytes + excluded.used_bytes,
           document_count = document_count + 1,
           updated_at = excluded.updated_at`
      ).bind(opts.businessId, billableBytes, nowIso),
    ];

    await runD1Batch(this.env.DB, stmts);

    return {
      document: {
        id: docId,
        business_id: opts.businessId,
        branch_id: branchId,
        kind: opts.kind,
        r2_key: effectiveR2Key,
        content_hash: contentHash,
        mime_type: mimeType,
        size: billableBytes > 0 ? bytes.byteLength : 0,
        uploaded_by: opts.uploadedBy,
        linked_entity: linkedEntity,
        filename,
        storage_backend: storageBackend,
        created_at: nowIso,
        updated_at: nowIso,
      },
      deduplicated: false,
      storage_backend: storageBackend,
    };
  }

  async get(opts: {
    businessId: string;
    documentId: string;
  }): Promise<{
    document: DocumentRecord;
    stream: ReadableStream<Uint8Array> | null;
    bytes: Uint8Array | null;
  }> {
    const row = await this.env.DB.prepare(
      `SELECT id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
              uploaded_by, linked_entity, filename, storage_backend, inline_fallback,
              created_at, updated_at
       FROM documents
       WHERE id = ? AND business_id = ?
       LIMIT 1`
    )
      .bind(opts.documentId, opts.businessId)
      .first<DocumentDbRow>();

    if (!row) {
      throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found for this business.');
    }

    if (this.r2Enabled) {
      const obj = await this.env.VAULT_R2!.get(row.r2_key);
      if (obj && obj.body) {
        return {
          document: mapDocRow(row),
          stream: obj.body,
          bytes: null,
        };
      }
    }

    if (row.inline_fallback) {
      return {
        document: mapDocRow(row),
        stream: null,
        bytes: base64ToBytes(row.inline_fallback),
      };
    }

    throw new GuardError(404, 'OBJECT_UNAVAILABLE', 'Stored object binary is unavailable.');
  }

  async list(opts: {
    businessId: string;
    kind?: DocumentKind;
    linkedEntity?: string;
    branchId?: string;
    limit?: number;
  }): Promise<DocumentRecord[]> {
    const limit = Math.max(1, Math.min(100, Math.trunc(Number(opts.limit || 50))));
    const clauses = ['business_id = ?'];
    const params: unknown[] = [opts.businessId];

    if (opts.kind) {
      clauses.push('kind = ?');
      params.push(opts.kind);
    }
    if (opts.linkedEntity) {
      clauses.push('linked_entity = ?');
      params.push(opts.linkedEntity);
    }
    if (opts.branchId) {
      clauses.push('branch_id = ?');
      params.push(opts.branchId);
    }
    params.push(limit);

    const res = await this.env.DB.prepare(
      `SELECT id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
              uploaded_by, linked_entity, filename, storage_backend, created_at, updated_at
       FROM documents
       WHERE ${clauses.join(' AND ')}
       ORDER BY created_at DESC
       LIMIT ?`
    )
      .bind(...params)
      .all<DocumentDbRow>();

    return (res.results || []).map(mapDocRow);
  }

  async createSignedUrl(opts: {
    baseUrl?: string;
    businessId: string;
    documentId: string;
    expiresInSec?: number;
  }): Promise<{ url: string; token: string; expires_at: string; expires_in_sec: number }> {
    const row = await this.env.DB.prepare(
      `SELECT id, business_id, r2_key FROM documents WHERE id = ? AND business_id = ? LIMIT 1`
    )
      .bind(opts.documentId, opts.businessId)
      .first<{ id: string; business_id: string; r2_key: string }>();

    if (!row) {
      throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found for this business.');
    }

    const secret = await resolveStorageSigningSecret(this.env);
    return buildSignedStorageUrl({
      baseUrl: opts.baseUrl,
      documentId: row.id,
      businessId: row.business_id,
      r2Key: row.r2_key,
      secret,
      expiresInSec: opts.expiresInSec,
    });
  }

  async createSignedUrlsForDocuments(opts: {
    baseUrl?: string;
    businessId: string;
    documents: ReadonlyArray<{ id: string; r2Key: string }>;
    expiresInSec?: number;
  }): Promise<Map<string, string>> {
    const uniqueDocuments = new Map(opts.documents.map((document) => [document.id, document]));
    if (uniqueDocuments.size === 0) return new Map();

    let secret: string;
    try {
      secret = await resolveStorageSigningSecret(this.env);
    } catch {
      return new Map();
    }

    const signedEntries = await Promise.all(
      Array.from(uniqueDocuments.values()).map(async (document) => {
        try {
          const signed = await buildSignedStorageUrl({
            baseUrl: opts.baseUrl,
            documentId: document.id,
            businessId: opts.businessId,
            r2Key: document.r2Key,
            secret,
            expiresInSec: opts.expiresInSec ?? 1800,
          });
          return [document.id, signed.url] as const;
        } catch {
          return null;
        }
      })
    );
    return new Map(
      signedEntries.filter((entry): entry is readonly [string, string] => entry !== null)
    );
  }

  async resolveSignedDownload(token: string): Promise<{
    document: DocumentRecord;
    stream: ReadableStream<Uint8Array> | null;
    bytes: Uint8Array | null;
  }> {
    const secret = await resolveStorageSigningSecret(this.env);
    const claims = await verifyStorageUrlToken(token, secret);
    if (!claims) {
      throw new GuardError(403, 'INVALID_OR_EXPIRED_URL', 'Signed storage URL is invalid or expired.');
    }

    const fetched = await this.get({
      businessId: claims.business_id,
      documentId: claims.doc_id,
    });
    if (fetched.document.r2_key !== claims.r2_key) {
      throw new GuardError(403, 'KEY_MISMATCH', 'Signed token key mismatch.');
    }
    return fetched;
  }

  async delete(opts: {
    businessId: string;
    documentId: string;
    nowIso?: string;
  }): Promise<{ ok: boolean; deleted_id: string; freed_bytes: number }> {
    const nowIso = opts.nowIso || new Date().toISOString();
    const row = await this.env.DB.prepare(
      `SELECT id, business_id, r2_key, size, storage_backend
       FROM documents
       WHERE id = ? AND business_id = ?
       LIMIT 1`
    )
      .bind(opts.documentId, opts.businessId)
      .first<{
        id: string;
        business_id: string;
        r2_key: string;
        size: number;
        storage_backend: StorageBackend;
      }>();

    if (!row) {
      throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found for this business.');
    }

    const refCountRow = await this.env.DB.prepare(
      'SELECT COUNT(*) AS cnt FROM documents WHERE business_id = ? AND r2_key = ? AND id != ?'
    )
      .bind(opts.businessId, row.r2_key, row.id)
      .first<{ cnt: number }>();

    const freedBytes = Math.max(0, Number(row.size || 0));
    await runD1Batch(this.env.DB, [
      this.env.DB.prepare('DELETE FROM documents WHERE id = ? AND business_id = ?').bind(
        row.id,
        opts.businessId
      ),
      this.env.DB.prepare(
        `UPDATE tenant_storage_usage
         SET used_bytes = MAX(0, used_bytes - ?),
             document_count = MAX(0, document_count - 1),
             updated_at = ?
         WHERE business_id = ?`
      ).bind(freedBytes, nowIso, opts.businessId),
    ]);

    if (Number(refCountRow?.cnt || 0) === 0 && this.r2Enabled && row.storage_backend === 'r2') {
      await this.env.VAULT_R2!.delete(row.r2_key).catch(() => undefined);
    }

    return {
      ok: true,
      deleted_id: row.id,
      freed_bytes: freedBytes,
    };
  }

  async migrateInlineBatch(opts: {
    businessId: string;
    limit?: number;
    dryRun?: boolean;
    nowIso?: string;
  }): Promise<InlineMigrationBatchResult> {
    if (!this.r2Enabled) {
      throw new GuardError(
        503,
        'R2_BINDING_ABSENT',
        'VAULT_R2 binding is not configured; cannot migrate inline D1 objects to R2.'
      );
    }

    const nowIso = opts.nowIso || new Date().toISOString();
    const batchLimit = Math.max(1, Math.min(25, Math.trunc(Number(opts.limit || 10))));
    let remainingBudget = batchLimit;
    let migratedCount = 0;
    let bytesMoved = 0;
    let skippedCount = 0;
    const migratedIds: string[] = [];

    // 1. Migrate inline rows in documents table for this business_id
    const inlineDocs = await this.env.DB.prepare(
      `SELECT id, business_id, kind, r2_key, content_hash, mime_type, size, inline_fallback
       FROM documents
       WHERE business_id = ? AND storage_backend = 'inline_d1' AND inline_fallback IS NOT NULL
       ORDER BY created_at ASC
       LIMIT ?`
    )
      .bind(opts.businessId, remainingBudget + 1)
      .all<{
        id: string;
        business_id: string;
        kind: DocumentKind;
        r2_key: string;
        content_hash: string;
        mime_type: string;
        size: number;
        inline_fallback: string;
      }>();

    const docRows = inlineDocs.results || [];
    const docHasMore = docRows.length > remainingBudget;
    const docSlice = docRows.slice(0, remainingBudget);

    for (const d of docSlice) {
      const rawBytes = base64ToBytes(d.inline_fallback);
      if (rawBytes.byteLength === 0) {
        skippedCount += 1;
        continue;
      }
      if (!opts.dryRun) {
        const hash = d.content_hash || (await sha256HexBytes(rawBytes));
        const key =
          d.r2_key ||
          buildContentHashR2Key({
            businessId: d.business_id,
            kind: d.kind,
            contentHash: hash,
            mimeType: d.mime_type,
          });
        await this.env.VAULT_R2!.put(key, rawBytes, {
          httpMetadata: { contentType: d.mime_type || 'application/octet-stream' },
        });
        await this.env.DB.prepare(
          `UPDATE documents
           SET r2_key = ?, content_hash = ?, storage_backend = 'r2', inline_fallback = NULL, updated_at = ?
           WHERE id = ? AND business_id = ?`
        )
          .bind(key, hash, nowIso, d.id, opts.businessId)
          .run();
      }
      migratedCount += 1;
      bytesMoved += rawBytes.byteLength;
      migratedIds.push(d.id);
      remainingBudget -= 1;
    }

    // 2. Migrate inline rows in canonical_media owned by this business (or unassigned legacy rows)
    let mediaHasMore = false;
    if (remainingBudget > 0) {
      const inlineMedia = await this.env.DB.prepare(
        `SELECT media_id, canonical_id, content_hash, r2_key, mime_type, size_bytes, inline_fallback, uploaded_by, business_id
         FROM canonical_media
         WHERE (business_id = ? OR (business_id IS NULL AND uploaded_by = ?))
           AND inline_fallback IS NOT NULL
           AND storage_backend != 'r2'
         ORDER BY created_at ASC
         LIMIT ?`
      )
        .bind(opts.businessId, opts.businessId, remainingBudget + 1)
        .all<{
          media_id: string;
          canonical_id: string;
          content_hash: string;
          r2_key: string;
          mime_type: string;
          size_bytes: number;
          inline_fallback: string;
          uploaded_by: string;
          business_id: string | null;
        }>()
        .catch(() => ({ results: [] }));

      const mediaRows = inlineMedia.results || [];
      mediaHasMore = mediaRows.length > remainingBudget;
      const mediaSlice = mediaRows.slice(0, remainingBudget);

      for (const m of mediaSlice) {
        const rawBytes = base64ToBytes(m.inline_fallback);
        if (rawBytes.byteLength === 0) {
          skippedCount += 1;
          continue;
        }
        if (!opts.dryRun) {
          const hash = m.content_hash || (await sha256HexBytes(rawBytes));
          const key = buildContentHashR2Key({
            businessId: opts.businessId,
            kind: 'canonical_media',
            contentHash: hash,
            mimeType: m.mime_type || 'image/webp',
          });
          await this.env.VAULT_R2!.put(key, rawBytes, {
            httpMetadata: { contentType: m.mime_type || 'image/webp' },
          });
          await this.env.DB.prepare(
            `UPDATE canonical_media
             SET r2_key = ?, business_id = COALESCE(business_id, ?), storage_backend = 'r2', inline_fallback = NULL
             WHERE media_id = ?`
          )
            .bind(key, opts.businessId, m.media_id)
            .run();
        }
        migratedCount += 1;
        bytesMoved += rawBytes.byteLength;
        migratedIds.push(m.media_id);
        remainingBudget -= 1;
      }
    }

    // 3. Migrate inline rows in encrypted_files for this user/business
    let vaultHasMore = false;
    if (remainingBudget > 0) {
      const inlineVault = await this.env.DB.prepare(
        `SELECT file_id, user_id, r2_key, size_bytes, mime_type, inline_fallback
         FROM encrypted_files
         WHERE user_id = ? AND inline_fallback IS NOT NULL AND storage_backend != 'r2'
         ORDER BY created_at ASC
         LIMIT ?`
      )
        .bind(opts.businessId, remainingBudget + 1)
        .all<{
          file_id: string;
          user_id: string;
          r2_key: string;
          size_bytes: number;
          mime_type: string;
          inline_fallback: string;
        }>()
        .catch(() => ({ results: [] }));

      const vaultRows = inlineVault.results || [];
      vaultHasMore = vaultRows.length > remainingBudget;
      const vaultSlice = vaultRows.slice(0, remainingBudget);

      for (const v of vaultSlice) {
        const rawBytes = base64ToBytes(v.inline_fallback);
        if (rawBytes.byteLength === 0) {
          skippedCount += 1;
          continue;
        }
        if (!opts.dryRun) {
          await this.env.VAULT_R2!.put(v.r2_key, rawBytes, {
            httpMetadata: { contentType: 'application/octet-stream' },
          });
          await this.env.DB.prepare(
            `UPDATE encrypted_files
             SET storage_backend = 'r2', inline_fallback = NULL
             WHERE file_id = ? AND user_id = ?`
          )
            .bind(v.file_id, opts.businessId)
            .run();
        }
        migratedCount += 1;
        bytesMoved += rawBytes.byteLength;
        migratedIds.push(v.file_id);
        remainingBudget -= 1;
      }
    }

    return {
      r2_enabled: true,
      migrated_count: migratedCount,
      bytes_moved: bytesMoved,
      skipped_count: skippedCount,
      has_more: docHasMore || mediaHasMore || vaultHasMore,
      migrated_ids: migratedIds,
    };
  }
}
