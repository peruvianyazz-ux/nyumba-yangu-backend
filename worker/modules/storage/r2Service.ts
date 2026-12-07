import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  buildContentHashR2Key,
  buildJournalForStorageOverage,
  buildSignedUrlCanonicalMessage,
  clampSignedUrlTtlSeconds,
  computeStorageOverageChargeMinor,
  evaluateStorageQuota,
  isSignedUrlTimestampValid,
  isValidDocumentKind,
  MAX_INLINE_FALLBACK_BYTES,
  resolveEffectiveStorageQuotaRule,
  type DocumentKind,
  type DocumentRecord,
  type StorageBackend,
  type StorageQuotaEvaluation,
  type StorageQuotaRuleRow,
  type TenantStorageUsage,
} from '../../../src/shared/storage/storageCore.ts';
import {
  DAY_MS,
  isOverrideActive,
  isSubscriptionExemptAccount,
  maxSubscriptionTier,
} from '../../../src/shared/subscriptionEntitlements.ts';
import { normalizeSubscriptionTierId } from '../../../src/shared/syncCore.ts';
import type {
  CoaAccount,
  JournalEntryRecord,
  SubscriptionTierId,
  VendorSubscriptionOverride,
} from '../../../src/shared/types.ts';
import type { Env } from '../../index.ts';
import { GuardError } from '../_shared/guards.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

export interface StoredDocumentRow {
  id: string;
  business_id: string;
  branch_id: string;
  kind: DocumentKind;
  r2_key: string;
  content_hash: string;
  mime_type: string;
  size: number;
  storage_backend: StorageBackend;
  inline_data_b64: string | null;
  uploaded_by: string;
  linked_entity: string;
  linked_entity_id: string | null;
  filename: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface PutStorageObjectInput {
  env: Env;
  businessId: string;
  branchId?: string;
  kind: DocumentKind;
  bytes: Uint8Array;
  mimeType: string;
  uploadedBy: string;
  linkedEntity: string;
  linkedEntityId?: string | null;
  filename?: string | null;
  documentId?: string;
  exempt?: boolean;
  nowIso?: string;
}

export interface PutStorageObjectResult {
  document: DocumentRecord;
  deduplicated: boolean;
  storage_backend: StorageBackend;
  quota: StorageQuotaEvaluation;
}

export interface GetStorageObjectResult {
  document: DocumentRecord;
  body: ReadableStream<Uint8Array> | Uint8Array;
  storage_backend: StorageBackend;
}

export interface BatchInlineMigrationSummary {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  business_id: string;
  batch_size: number;
  migrated_canonical_media: number;
  migrated_documents: number;
  migrated_encrypted_files: number;
  migrated_sku_images: number;
  total_migrated: number;
  bytes_migrated: number;
  has_more: boolean;
}

const textEncoder = new TextEncoder();

export function hasR2Binding(env: Env): boolean {
  return Boolean(
    env.VAULT_R2 &&
      typeof env.VAULT_R2.put === 'function' &&
      typeof env.VAULT_R2.get === 'function'
  );
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(b64Url: string): Uint8Array {
  const padded =
    b64Url.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((b64Url.length + 3) % 4);
  return base64ToBytes(padded);
}

function makeDocId(prefix = 'doc'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function toPublicDocument(row: StoredDocumentRow): DocumentRecord {
  return {
    id: row.id,
    business_id: row.business_id,
    branch_id: row.branch_id,
    kind: row.kind,
    r2_key: row.r2_key,
    content_hash: row.content_hash,
    mime_type: row.mime_type,
    size: Number(row.size || 0),
    storage_backend: row.storage_backend,
    uploaded_by: row.uploaded_by,
    linked_entity: row.linked_entity,
    linked_entity_id: row.linked_entity_id,
    filename: row.filename,
    created_at: row.created_at,
    updated_at: row.updated_at,
    deleted_at: row.deleted_at,
  };
}

function resolveSigningSecret(env: Env): string {
  const extra = env as unknown as Record<string, string | undefined>;
  const secret = (
    extra.VAULT_SIGNING_SECRET ||
    env.MAZE_LICENSE_SECRET ||
    env.DARAJA_KEK_SECRET ||
    env.ETIMS_KEK_SECRET ||
    ''
  ).trim();
  if (secret) return secret;
  return 'maze-dev-r2-signing-secret';
}

async function importHmacSigningKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function createSignedStorageUrl(opts: {
  env: Env;
  origin: string;
  document: Pick<DocumentRecord, 'id' | 'business_id' | 'r2_key' | 'content_hash'>;
  expiresInSec?: number;
  nowSec?: number;
}): Promise<{ url: string; exp: number; ttl_sec: number }> {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const ttlSec = clampSignedUrlTtlSeconds(opts.expiresInSec);
  const exp = nowSec + ttlSec;
  const msg = buildSignedUrlCanonicalMessage({
    documentId: opts.document.id,
    businessId: opts.document.business_id,
    r2Key: opts.document.r2_key,
    contentHash: opts.document.content_hash,
    expSec: exp,
  });
  const key = await importHmacSigningKey(resolveSigningSecret(opts.env));
  const sigBuf = await crypto.subtle.sign('HMAC', key, textEncoder.encode(msg));
  const sig = toBase64Url(new Uint8Array(sigBuf));
  const cleanOrigin = String(opts.origin || '').replace(/\/+$/, '');
  const qs = new URLSearchParams({
    biz: opts.document.business_id,
    exp: String(exp),
    sig,
  });
  return {
    url: `${cleanOrigin}/api/v2/storage/signed/${encodeURIComponent(opts.document.id)}?${qs.toString()}`,
    exp,
    ttl_sec: ttlSec,
  };
}

export async function verifySignedStorageUrl(opts: {
  env: Env;
  document: Pick<DocumentRecord, 'id' | 'business_id' | 'r2_key' | 'content_hash'>;
  businessId: string;
  expSec: number;
  sig: string;
  nowSec?: number;
}): Promise<boolean> {
  if (!opts.businessId || opts.document.business_id !== opts.businessId) {
    return false;
  }
  if (!isSignedUrlTimestampValid({ expSec: opts.expSec, nowSec: opts.nowSec })) {
    return false;
  }
  if (!opts.sig) return false;
  try {
    const msg = buildSignedUrlCanonicalMessage({
      documentId: opts.document.id,
      businessId: opts.document.business_id,
      r2Key: opts.document.r2_key,
      contentHash: opts.document.content_hash,
      expSec: opts.expSec,
    });
    const key = await importHmacSigningKey(resolveSigningSecret(opts.env));
    const sigBytes = fromBase64Url(opts.sig);
    const sigCopy = new Uint8Array(sigBytes.byteLength);
    sigCopy.set(sigBytes);
    return await crypto.subtle.verify('HMAC', key, sigCopy, textEncoder.encode(msg));
  } catch {
    return false;
  }
}

export async function resolveTenantTierAndQuota(opts: {
  db: Env['DB'];
  businessId: string;
  asOfDate?: string;
  forceExempt?: boolean;
}): Promise<{
  tierId: SubscriptionTierId;
  exempt: boolean;
  rule: StorageQuotaRuleRow | null;
  usage: TenantStorageUsage;
}> {
  const nowMs = Date.now();
  const asOfDate = (opts.asOfDate || new Date(nowMs).toISOString()).slice(0, 10);

  const [licRow, ovRow, userRow, usageRow, rulesRes] = await Promise.all([
    opts.db
      .prepare(
        'SELECT tier_id, expires_at_ms, grace_days FROM business_licenses WHERE uid = ? LIMIT 1'
      )
      .bind(opts.businessId)
      .first<{ tier_id: string; expires_at_ms: number; grace_days: number }>()
      .catch(() => null),
    opts.db
      .prepare(
        'SELECT comp_free_tier, expires_at, lifetime_founding FROM vendor_subscription_overrides WHERE uid = ? LIMIT 1'
      )
      .bind(opts.businessId)
      .first<VendorSubscriptionOverride>()
      .catch(() => null),
    opts.db
      .prepare('SELECT username, admin, vendor_profile FROM users WHERE uid = ? LIMIT 1')
      .bind(opts.businessId)
      .first<{ username: string; admin: number; vendor_profile: string | null }>()
      .catch(() => null),
    opts.db
      .prepare(
        'SELECT business_id, used_bytes, document_count, updated_at FROM tenant_storage_usage WHERE business_id = ? LIMIT 1'
      )
      .bind(opts.businessId)
      .first<TenantStorageUsage>()
      .catch(() => null),
    opts.db
      .prepare(
        `SELECT id, tier_id, quota_bytes, max_file_bytes, overage_unit_bytes, overage_rate_minor,
                tax_ty_cd, effective_from, effective_to, verification_status
         FROM storage_quota_rules
         WHERE effective_from <= ?
         ORDER BY effective_from DESC
         LIMIT 25`
      )
      .bind(asOfDate)
      .all<StorageQuotaRuleRow>()
      .catch(() => ({ results: [] as StorageQuotaRuleRow[] })),
  ]);

  const exemption = isSubscriptionExemptAccount({
    uid: opts.businessId,
    username: userRow?.username,
    admin: userRow?.admin,
  });
  const exempt = Boolean(opts.forceExempt || exemption.exempt);

  let tierId: SubscriptionTierId = 'free';
  if (exempt) {
    tierId = 'enterprise';
  } else {
    if (licRow) {
      const graceMs = Math.max(0, Number(licRow.grace_days ?? 3)) * DAY_MS;
      if (Number(licRow.expires_at_ms || 0) + graceMs > nowMs) {
        tierId = maxSubscriptionTier(tierId, normalizeSubscriptionTierId(licRow.tier_id));
      }
    }
    if (userRow?.vendor_profile) {
      try {
        const vp = JSON.parse(userRow.vendor_profile) as { growth_trial_ends_at?: string };
        const trialEndsMs = vp?.growth_trial_ends_at
          ? Date.parse(vp.growth_trial_ends_at)
          : NaN;
        if (Number.isFinite(trialEndsMs) && trialEndsMs + 3 * DAY_MS > nowMs) {
          tierId = maxSubscriptionTier(tierId, 'growth');
        }
      } catch {
        // Ignore malformed vendor_profile JSON
      }
    }
    if (ovRow && isOverrideActive(ovRow, nowMs) && ovRow.comp_free_tier) {
      tierId = maxSubscriptionTier(tierId, normalizeSubscriptionTierId(ovRow.comp_free_tier));
    }
  }

  const rule = resolveEffectiveStorageQuotaRule(
    rulesRes.results || [],
    tierId,
    asOfDate
  );

  const usage: TenantStorageUsage = usageRow || {
    business_id: opts.businessId,
    used_bytes: 0,
    document_count: 0,
    updated_at: new Date(nowMs).toISOString(),
  };

  return { tierId, exempt, rule, usage };
}

async function runD1Statements(
  db: Env['DB'],
  stmts: D1Statement[]
): Promise<void> {
  if (stmts.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(stmts);
    return;
  }
  for (const s of stmts) {
    await s.run();
  }
}

export async function putStorageObject(
  input: PutStorageObjectInput
): Promise<PutStorageObjectResult> {
  const { env, businessId, kind, bytes, mimeType } = input;
  if (!isValidDocumentKind(kind)) {
    throw new GuardError(400, 'INVALID_DOCUMENT_KIND', 'Unsupported document kind.');
  }
  if (!businessId) {
    throw new GuardError(400, 'MISSING_BUSINESS_ID', 'business_id is required.');
  }
  if (bytes.byteLength <= 0) {
    throw new GuardError(400, 'EMPTY_FILE', 'File content cannot be empty.');
  }

  const nowIso = input.nowIso || new Date().toISOString();
  const branchId = String(input.branchId || 'main').trim().slice(0, 48) || 'main';
  const contentHash = await sha256HexBytes(bytes);
  const r2Key = buildContentHashR2Key({
    businessId,
    kind,
    contentHash,
    mimeType,
  });

  const existing = await env.DB.prepare(
    `SELECT * FROM documents
     WHERE business_id = ? AND kind = ? AND content_hash = ? AND deleted_at IS NULL
     LIMIT 1`
  )
    .bind(businessId, kind, contentHash)
    .first<StoredDocumentRow>();

  const { tierId, exempt, rule, usage } = await resolveTenantTierAndQuota({
    db: env.DB,
    businessId,
    asOfDate: nowIso.slice(0, 10),
    forceExempt: input.exempt,
  });

  const quotaEval = evaluateStorageQuota({
    tierId,
    rule,
    currentUsedBytes: usage.used_bytes,
    incomingBytes: bytes.byteLength,
    exempt,
    isDeduplicated: Boolean(existing),
  });

  if (!quotaEval.allowed) {
    const status =
      quotaEval.rule_id && bytes.byteLength > quotaEval.max_file_bytes ? 413 : 402;
    throw new GuardError(
      status,
      status === 413 ? 'FILE_TOO_LARGE' : 'STORAGE_QUOTA_EXCEEDED',
      quotaEval.reason || 'Storage quota exceeded.'
    );
  }

  const useR2 = hasR2Binding(env);
  if (existing && (existing.storage_backend === 'r2' ? useR2 : Boolean(existing.inline_data_b64))) {
    return {
      document: toPublicDocument(existing),
      deduplicated: true,
      storage_backend: existing.storage_backend,
      quota: quotaEval,
    };
  }

  let storageBackend: StorageBackend = 'inline';
  let inlineDataB64: string | null = null;

  if (useR2 && env.VAULT_R2) {
    await env.VAULT_R2.put(r2Key, bytes, {
      httpMetadata: { contentType: mimeType || 'application/octet-stream' },
    });
    storageBackend = 'r2';
  } else {
    if (bytes.byteLength > MAX_INLINE_FALLBACK_BYTES) {
      throw new GuardError(
        413,
        'INLINE_SIZE_CAP_EXCEEDED',
        `VAULT_R2 binding is absent and inline fallback supports up to ${MAX_INLINE_FALLBACK_BYTES} bytes.`
      );
    }
    inlineDataB64 = bytesToBase64(bytes);
    storageBackend = 'inline';
  }

  const docId = existing?.id || input.documentId || makeDocId('doc');
  const cleanFilename = input.filename
    ? String(input.filename).trim().slice(0, 180)
    : null;
  const cleanLinkedEntity =
    String(input.linkedEntity || 'general').trim().slice(0, 64) || 'general';
  const cleanLinkedEntityId = input.linkedEntityId
    ? String(input.linkedEntityId).trim().slice(0, 96)
    : null;

  const stmts: D1Statement[] = [
    env.DB.prepare(
      `INSERT INTO documents (
        id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
        storage_backend, inline_data_b64, uploaded_by, linked_entity, linked_entity_id,
        filename, created_at, updated_at, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
      ON CONFLICT(id) DO UPDATE SET
        r2_key = excluded.r2_key,
        content_hash = excluded.content_hash,
        mime_type = excluded.mime_type,
        size = excluded.size,
        storage_backend = excluded.storage_backend,
        inline_data_b64 = excluded.inline_data_b64,
        updated_at = excluded.updated_at,
        deleted_at = NULL`
    ).bind(
      docId,
      businessId,
      branchId,
      kind,
      r2Key,
      contentHash,
      mimeType || 'application/octet-stream',
      bytes.byteLength,
      storageBackend,
      inlineDataB64,
      input.uploadedBy,
      cleanLinkedEntity,
      cleanLinkedEntityId,
      cleanFilename,
      existing?.created_at || nowIso,
      nowIso
    ),
  ];

  if (!existing) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO tenant_storage_usage (business_id, used_bytes, document_count, updated_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(business_id) DO UPDATE SET
           used_bytes = used_bytes + excluded.used_bytes,
           document_count = document_count + 1,
           updated_at = excluded.updated_at`
      ).bind(businessId, bytes.byteLength, nowIso)
    );
  }

  await runD1Statements(env.DB, stmts);

  const savedDoc: DocumentRecord = {
    id: docId,
    business_id: businessId,
    branch_id: branchId,
    kind,
    r2_key: r2Key,
    content_hash: contentHash,
    mime_type: mimeType || 'application/octet-stream',
    size: bytes.byteLength,
    storage_backend: storageBackend,
    uploaded_by: input.uploadedBy,
    linked_entity: cleanLinkedEntity,
    linked_entity_id: cleanLinkedEntityId,
    filename: cleanFilename,
    created_at: existing?.created_at || nowIso,
    updated_at: nowIso,
    deleted_at: null,
  };

  return {
    document: savedDoc,
    deduplicated: false,
    storage_backend: storageBackend,
    quota: quotaEval,
  };
}

export async function getStorageObject(opts: {
  env: Env;
  businessId: string;
  documentId: string;
}): Promise<GetStorageObjectResult> {
  const row = await opts.env.DB.prepare(
    `SELECT * FROM documents
     WHERE id = ? AND business_id = ? AND deleted_at IS NULL
     LIMIT 1`
  )
    .bind(opts.documentId, opts.businessId)
    .first<StoredDocumentRow>();

  if (!row) {
    throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
  }

  if (hasR2Binding(opts.env) && opts.env.VAULT_R2) {
    const obj = await opts.env.VAULT_R2.get(row.r2_key);
    if (obj && obj.body) {
      return {
        document: toPublicDocument(row),
        body: obj.body,
        storage_backend: 'r2',
      };
    }
  }

  if (row.inline_data_b64) {
    return {
      document: toPublicDocument(row),
      body: base64ToBytes(row.inline_data_b64),
      storage_backend: 'inline',
    };
  }

  throw new GuardError(404, 'DOCUMENT_BINARY_UNAVAILABLE', 'Document binary unavailable.');
}

export async function deleteStorageObject(opts: {
  env: Env;
  businessId: string;
  documentId: string;
  nowIso?: string;
}): Promise<{ ok: true; deleted_id: string; reclaimed_bytes: number }> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const row = await opts.env.DB.prepare(
    `SELECT id, business_id, r2_key, size FROM documents
     WHERE id = ? AND business_id = ? AND deleted_at IS NULL
     LIMIT 1`
  )
    .bind(opts.documentId, opts.businessId)
    .first<{ id: string; business_id: string; r2_key: string; size: number }>();

  if (!row) {
    throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
  }

  const stmts: D1Statement[] = [
    opts.env.DB.prepare(
      `UPDATE documents
       SET deleted_at = ?, inline_data_b64 = NULL, updated_at = ?
       WHERE id = ? AND business_id = ? AND deleted_at IS NULL`
    ).bind(nowIso, nowIso, row.id, opts.businessId),
    opts.env.DB.prepare(
      `UPDATE tenant_storage_usage
       SET used_bytes = MAX(0, used_bytes - ?),
           document_count = MAX(0, document_count - 1),
           updated_at = ?
       WHERE business_id = ?`
    ).bind(Math.max(0, Number(row.size || 0)), nowIso, opts.businessId),
  ];

  await runD1Statements(opts.env.DB, stmts);

  if (hasR2Binding(opts.env) && opts.env.VAULT_R2 && typeof opts.env.VAULT_R2.delete === 'function') {
    const otherRef = await opts.env.DB.prepare(
      'SELECT id FROM documents WHERE r2_key = ? AND deleted_at IS NULL LIMIT 1'
    )
      .bind(row.r2_key)
      .first<{ id: string }>();
    if (!otherRef) {
      await opts.env.VAULT_R2.delete(row.r2_key).catch(() => undefined);
    }
  }

  return {
    ok: true,
    deleted_id: row.id,
    reclaimed_bytes: Math.max(0, Number(row.size || 0)),
  };
}

export async function postStorageOverageCharge(opts: {
  db: Env['DB'];
  businessId: string;
  branchId: string;
  legalEntityId?: string | null;
  overageBytes: number;
  referenceId: string;
  entryDate: string;
  createdBy: string;
  nowIso?: string;
}): Promise<{
  journal: JournalEntryRecord | null;
  calculation: ReturnType<typeof computeStorageOverageChargeMinor>;
}> {
  const nowIso = opts.nowIso || new Date().toISOString();
  const entryDate = opts.entryDate.slice(0, 10);

  const [{ rule }, taxRulesRes, coaRes] = await Promise.all([
    resolveTenantTierAndQuota({
      db: opts.db,
      businessId: opts.businessId,
      asOfDate: entryDate,
    }),
    opts.db
      .prepare(
        `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
         FROM tax_rate_rules
         ORDER BY effective_from DESC
         LIMIT 20`
      )
      .all<TaxRateRuleRow>()
      .catch(() => ({ results: [] as TaxRateRuleRow[] })),
    opts.db
      .prepare('SELECT account_code, normal_side FROM coa_accounts WHERE business_id = ? LIMIT 200')
      .bind(opts.businessId)
      .all<CoaAccount>()
      .catch(() => ({ results: [] as CoaAccount[] })),
  ]);

  const calculation = computeStorageOverageChargeMinor({
    overageBytes: opts.overageBytes,
    quotaRule: rule,
    taxRules: taxRulesRes.results || [],
    asOfDate: entryDate,
  });

  const journalId = `j_stg_${opts.referenceId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}`;
  const journal = buildJournalForStorageOverage({
    journalId,
    businessId: opts.businessId,
    branchId: opts.branchId,
    legalEntityId: opts.legalEntityId,
    referenceId: opts.referenceId,
    entryDate,
    subtotalMinor: calculation.subtotalMinor,
    taxMinor: calculation.taxMinor,
    createdBy: opts.createdBy,
    createdAt: nowIso,
  });

  if (journal) {
    const coaByCode = new Map((coaRes.results || []).map((c) => [c.account_code, c]));
    const stmts: D1Statement[] = [
      opts.db
        .prepare(
          `INSERT OR IGNORE INTO journal_entries (
            id, business_id, legal_entity_id, branch_id, entry_date, period_ym,
            source_type, source_id, memo, currency, fx_rate,
            total_debit_kes, total_credit_kes, created_by, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          journal.id,
          journal.business_id,
          journal.legal_entity_id || null,
          journal.branch_id || null,
          journal.entry_date,
          journal.period_ym,
          journal.source_type,
          journal.source_id || null,
          journal.memo,
          journal.currency,
          journal.fx_rate,
          journal.total_debit_kes,
          journal.total_credit_kes,
          journal.created_by || null,
          journal.created_at
        ),
    ];

    const lines = journal.lines || [];
    for (let i = 0; i < lines.length; i += 1) {
      const ln = lines[i];
      const acct = coaByCode.get(ln.account_code);
      const debitNormal = acct
        ? acct.normal_side === 'DEBIT'
        : ln.account_code.startsWith('1') || ln.account_code.startsWith('5');
      const netDelta = debitNormal
        ? ln.debit_kes - ln.credit_kes
        : ln.credit_kes - ln.debit_kes;
      stmts.push(
        opts.db
          .prepare(
            `INSERT OR IGNORE INTO journal_lines (
              id, journal_id, business_id, period_ym, account_code,
              debit_kes, credit_kes, line_memo, dimension_tag
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            `${journal.id}_l${i + 1}`,
            journal.id,
            journal.business_id,
            journal.period_ym,
            ln.account_code,
            ln.debit_kes,
            ln.credit_kes,
            ln.line_memo || null,
            ln.dimension_tag || null
          )
      );
      stmts.push(
        opts.db
          .prepare(
            `INSERT INTO account_balances (
              business_id, account_code, period_ym, debit_total, credit_total, net_balance, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(business_id, account_code, period_ym) DO UPDATE SET
              debit_total = debit_total + excluded.debit_total,
              credit_total = credit_total + excluded.credit_total,
              net_balance = net_balance + excluded.net_balance,
              updated_at = excluded.updated_at`
          )
          .bind(
            journal.business_id,
            ln.account_code,
            journal.period_ym,
            ln.debit_kes,
            ln.credit_kes,
            netDelta,
            journal.created_at
          )
      );
    }

    await runD1Statements(opts.db, stmts);
  }

  return { journal, calculation };
}

export async function migrateInlineImagesBatch(opts: {
  env: Env;
  businessId: string;
  includeAllTenants?: boolean;
  batchSize?: number;
  nowIso?: string;
}): Promise<BatchInlineMigrationSummary> {
  const batchSize = Math.max(1, Math.min(25, Math.trunc(Number(opts.batchSize || 10))));
  const nowIso = opts.nowIso || new Date().toISOString();

  if (!hasR2Binding(opts.env) || !opts.env.VAULT_R2) {
    return {
      ok: true,
      skipped: true,
      reason: 'VAULT_R2 binding is absent; inline storage fallback remains active.',
      business_id: opts.businessId,
      batch_size: batchSize,
      migrated_canonical_media: 0,
      migrated_documents: 0,
      migrated_encrypted_files: 0,
      migrated_sku_images: 0,
      total_migrated: 0,
      bytes_migrated: 0,
      has_more: false,
    };
  }

  let remaining = batchSize;
  let migratedCanonical = 0;
  let migratedDocs = 0;
  let migratedVault = 0;
  let migratedSkuImgs = 0;
  let bytesMigrated = 0;

  // 1. Migrate inline canonical_media rows
  if (remaining > 0) {
    const mediaRes = opts.includeAllTenants
      ? await opts.env.DB.prepare(
          `SELECT media_id, canonical_id, content_hash, r2_key, mime_type, size_bytes, inline_fallback, uploaded_by, business_id, created_at
           FROM canonical_media
           WHERE inline_fallback IS NOT NULL AND (storage_backend IS NULL OR storage_backend != 'r2')
           LIMIT ?`
        )
          .bind(remaining)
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
            created_at: string;
          }>()
      : await opts.env.DB.prepare(
          `SELECT media_id, canonical_id, content_hash, r2_key, mime_type, size_bytes, inline_fallback, uploaded_by, business_id, created_at
           FROM canonical_media
           WHERE (business_id = ? OR uploaded_by = ?)
             AND inline_fallback IS NOT NULL
             AND (storage_backend IS NULL OR storage_backend != 'r2')
           LIMIT ?`
        )
          .bind(opts.businessId, opts.businessId, remaining)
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
            created_at: string;
          }>();

    for (const row of mediaRes.results || []) {
      const bytes = base64ToBytes(row.inline_fallback);
      const hash = row.content_hash || (await sha256HexBytes(bytes));
      const ownerBiz = row.business_id || row.uploaded_by || opts.businessId;
      const targetKey = buildContentHashR2Key({
        businessId: ownerBiz,
        kind: 'canonical_media',
        contentHash: hash,
        mimeType: row.mime_type || 'image/webp',
      });
      await opts.env.VAULT_R2.put(targetKey, bytes, {
        httpMetadata: { contentType: row.mime_type || 'image/webp' },
      });

      const docId = `doc_med_${row.media_id}`;
      await runD1Statements(opts.env.DB, [
        opts.env.DB.prepare(
          `UPDATE canonical_media
           SET r2_key = ?, storage_backend = 'r2', inline_fallback = NULL, business_id = COALESCE(business_id, ?)
           WHERE media_id = ?`
        ).bind(targetKey, ownerBiz, row.media_id),
        opts.env.DB.prepare(
          `INSERT INTO documents (
            id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
            storage_backend, inline_data_b64, uploaded_by, linked_entity, linked_entity_id,
            filename, created_at, updated_at, deleted_at
          ) VALUES (?, ?, 'main', 'canonical_media', ?, ?, ?, ?, 'r2', NULL, ?, 'canonical_media', ?, ?, ?, ?, NULL)
          ON CONFLICT(id) DO UPDATE SET
            r2_key = excluded.r2_key,
            storage_backend = 'r2',
            inline_data_b64 = NULL,
            updated_at = excluded.updated_at`
        ).bind(
          docId,
          ownerBiz,
          targetKey,
          hash,
          row.mime_type || 'image/webp',
          bytes.byteLength,
          row.uploaded_by || ownerBiz,
          row.canonical_id,
          `${row.canonical_id}.webp`,
          row.created_at || nowIso,
          nowIso
        ),
      ]);
      migratedCanonical += 1;
      bytesMigrated += bytes.byteLength;
      remaining -= 1;
    }
  }

  // 2. Migrate inline documents rows
  if (remaining > 0) {
    const docsRes = opts.includeAllTenants
      ? await opts.env.DB.prepare(
          `SELECT id, business_id, r2_key, mime_type, size, inline_data_b64
           FROM documents
           WHERE storage_backend = 'inline' AND inline_data_b64 IS NOT NULL AND deleted_at IS NULL
           LIMIT ?`
        )
          .bind(remaining)
          .all<{
            id: string;
            business_id: string;
            r2_key: string;
            mime_type: string;
            size: number;
            inline_data_b64: string;
          }>()
      : await opts.env.DB.prepare(
          `SELECT id, business_id, r2_key, mime_type, size, inline_data_b64
           FROM documents
           WHERE business_id = ? AND storage_backend = 'inline' AND inline_data_b64 IS NOT NULL AND deleted_at IS NULL
           LIMIT ?`
        )
          .bind(opts.businessId, remaining)
          .all<{
            id: string;
            business_id: string;
            r2_key: string;
            mime_type: string;
            size: number;
            inline_data_b64: string;
          }>();

    for (const doc of docsRes.results || []) {
      const bytes = base64ToBytes(doc.inline_data_b64);
      await opts.env.VAULT_R2.put(doc.r2_key, bytes, {
        httpMetadata: { contentType: doc.mime_type || 'application/octet-stream' },
      });
      await opts.env.DB.prepare(
        `UPDATE documents
         SET storage_backend = 'r2', inline_data_b64 = NULL, updated_at = ?
         WHERE id = ? AND business_id = ?`
      )
        .bind(nowIso, doc.id, doc.business_id)
        .run();
      migratedDocs += 1;
      bytesMigrated += bytes.byteLength;
      remaining -= 1;
    }
  }

  // 3. Migrate inline encrypted_files rows
  if (remaining > 0) {
    const efRes = opts.includeAllTenants
      ? await opts.env.DB.prepare(
          `SELECT file_id, user_id, r2_key, mime_type, inline_fallback
           FROM encrypted_files
           WHERE storage_backend = 'inline' AND inline_fallback IS NOT NULL
           LIMIT ?`
        )
          .bind(remaining)
          .all<{
            file_id: string;
            user_id: string;
            r2_key: string;
            mime_type: string;
            inline_fallback: string;
          }>()
      : await opts.env.DB.prepare(
          `SELECT file_id, user_id, r2_key, mime_type, inline_fallback
           FROM encrypted_files
           WHERE user_id = ? AND storage_backend = 'inline' AND inline_fallback IS NOT NULL
           LIMIT ?`
        )
          .bind(opts.businessId, remaining)
          .all<{
            file_id: string;
            user_id: string;
            r2_key: string;
            mime_type: string;
            inline_fallback: string;
          }>();

    for (const ef of efRes.results || []) {
      const bytes = base64ToBytes(ef.inline_fallback);
      await opts.env.VAULT_R2.put(ef.r2_key, bytes, {
        httpMetadata: { contentType: 'application/octet-stream' },
      });
      await opts.env.DB.prepare(
        `UPDATE encrypted_files
         SET storage_backend = 'r2', inline_fallback = NULL
         WHERE file_id = ? AND user_id = ?`
      )
        .bind(ef.file_id, ef.user_id)
        .run();
      migratedVault += 1;
      bytesMigrated += bytes.byteLength;
      remaining -= 1;
    }
  }

  // 4. Migrate inline data:image/... URLs from vendor_skus to R2 + /api/media/...
  if (remaining > 0) {
    const skuRes = opts.includeAllTenants
      ? await opts.env.DB.prepare(
          `SELECT business_id, id, branch_id, image_url
           FROM vendor_skus
           WHERE image_url LIKE 'data:image/%' AND deleted_at IS NULL
           LIMIT ?`
        )
          .bind(remaining)
          .all<{ business_id: string; id: string; branch_id: string; image_url: string }>()
      : await opts.env.DB.prepare(
          `SELECT business_id, id, branch_id, image_url
           FROM vendor_skus
           WHERE business_id = ? AND image_url LIKE 'data:image/%' AND deleted_at IS NULL
           LIMIT ?`
        )
          .bind(opts.businessId, remaining)
          .all<{ business_id: string; id: string; branch_id: string; image_url: string }>();

    for (const sku of skuRes.results || []) {
      const m = sku.image_url.match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/i);
      if (!m) continue;
      const mimeType = m[1].toLowerCase();
      const bytes = base64ToBytes(m[2]);
      const putRes = await putStorageObject({
        env: opts.env,
        businessId: sku.business_id,
        branchId: sku.branch_id || 'main',
        kind: 'canonical_media',
        bytes,
        mimeType,
        uploadedBy: sku.business_id,
        linkedEntity: 'vendor_sku',
        linkedEntityId: sku.id,
        filename: `${sku.id}.webp`,
        nowIso,
      });
      const canonicalId = `hash_${putRes.document.content_hash.slice(0, 24)}`;
      await runD1Statements(opts.env.DB, [
        opts.env.DB.prepare(
          `INSERT OR IGNORE INTO canonical_media (
            media_id, canonical_id, content_hash, r2_key, mime_type, width, height,
            size_bytes, inline_fallback, uploaded_by, business_id, storage_backend, created_at
          ) VALUES (?, ?, ?, ?, ?, 0, 0, ?, NULL, ?, ?, 'r2', ?)`
        ).bind(
          `med_${putRes.document.content_hash.slice(0, 12)}`,
          canonicalId,
          putRes.document.content_hash,
          putRes.document.r2_key,
          mimeType,
          bytes.byteLength,
          sku.business_id,
          sku.business_id,
          nowIso
        ),
        opts.env.DB.prepare(
          `UPDATE vendor_skus
           SET image_url = ?, rev = rev + 1, updated_at = ?
           WHERE business_id = ? AND id = ?`
        ).bind(`/api/media/${encodeURIComponent(canonicalId)}`, nowIso, sku.business_id, sku.id),
      ]);
      migratedSkuImgs += 1;
      bytesMigrated += bytes.byteLength;
      remaining -= 1;
    }
  }

  const totalMigrated =
    migratedCanonical + migratedDocs + migratedVault + migratedSkuImgs;
  const scopeId = opts.includeAllTenants ? '*' : opts.businessId;
  const hasMore = remaining === 0;

  await opts.env.DB.prepare(
    `INSERT INTO storage_migration_progress (
      scope_id, phase, cursor_offset, migrated_count, bytes_migrated, status, last_error, updated_at
    ) VALUES (?, 'completed', 0, ?, ?, ?, NULL, ?)
    ON CONFLICT(scope_id) DO UPDATE SET
      migrated_count = migrated_count + excluded.migrated_count,
      bytes_migrated = bytes_migrated + excluded.bytes_migrated,
      status = excluded.status,
      last_error = NULL,
      updated_at = excluded.updated_at`
  )
    .bind(
      scopeId,
      totalMigrated,
      bytesMigrated,
      hasMore ? 'in_progress' : 'completed',
      nowIso
    )
    .run()
    .catch(() => undefined);

  return {
    ok: true,
    business_id: opts.businessId,
    batch_size: batchSize,
    migrated_canonical_media: migratedCanonical,
    migrated_documents: migratedDocs,
    migrated_encrypted_files: migratedVault,
    migrated_sku_images: migratedSkuImgs,
    total_migrated: totalMigrated,
    bytes_migrated: bytesMigrated,
    has_more: hasMore,
  };
}
