import {
  buildProposedJournalForApprovedDocument,
  calibrateFieldConfidences,
  defaultApprovalTargetForDocumentType,
  diffExtractionFields,
  DocumentIntelligenceError,
  isDocIntelDocumentType,
  isVisionProviderId,
  normalizeDraftPayload,
  recomputeDraftTotalsMinor,
  resolveEffectiveDocIntelQuotaRule,
  VISION_MODEL_CATALOG,
} from '../../../src/shared/documentIntelligence/engine.ts';
import type {
  DocIntelApprovalTargetChoice,
  DocIntelConfidenceStatRow,
  DocIntelConfidenceSummary,
  DocIntelDocumentType,
  DocIntelDraftPayload,
  DocIntelExtractionRecord,
  DocIntelExtractionStatus,
  DocIntelFieldFeedbackRow,
  DocIntelProposedJournal,
  DocIntelQuotaRuleRow,
  DocIntelQuotaStatus,
  VisionProviderId,
} from '../../../src/shared/documentIntelligence/types.ts';
import type { TaxRateRuleRow } from '../../../src/shared/migration/normalizeVendorState.ts';
import {
  base64ToBytes,
  sanitizeMimeType,
  sha256HexBytes,
} from '../../../src/shared/storage/service.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  resolveConsolidatedOrBranchScope,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
} from '../_shared/guards.ts';
import { ensureBusinessCoa, postJournal } from '../accounting/posting.ts';
import { appendAuditEventD1 } from '../governance/enforce.ts';
import type { WorkerModule } from '../registry.ts';
import {
  resolveTenantStorageTier,
  WorkerStorageService,
} from '../storage/service.ts';
import {
  callVisionModelProxy,
  getConfiguredVisionProviders,
} from './visionProxy.ts';

type D1Statement = ReturnType<Env['DB']['prepare']>;

const IDEMPOTENCY_TTL_SEC = 86_400;
const MAX_D1_BATCH = 80;
const ALLOWED_DOC_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

interface DocIntelExtractionDbRow {
  id: string;
  business_id: string;
  branch_id: string;
  document_id: string;
  storage_r2_key?: string | null;
  file_hash: string;
  filename: string | null;
  mime_type: string;
  file_size: number;
  document_type: DocIntelDocumentType;
  vision_provider: VisionProviderId;
  vision_model: string;
  cache_hit: number;
  cached_from_extraction_id: string | null;
  status: DocIntelExtractionStatus;
  raw_extraction_json: string;
  edited_draft_json: string;
  confidence_summary_json: string;
  approval_target_type: 'SUPPLIER_INVOICE_DRAFT' | 'BUSINESS_EXPENSE_DRAFT' | null;
  approved_target_id: string | null;
  proposed_journal_json: string | null;
  posted_journal_id: string | null;
  posted_ap_bill_id: string | null;
  idempotency_key: string | null;
  cache_expires_at: string | null;
  created_by: string;
  approved_by: string | null;
  approved_at: string | null;
  rejected_by: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  posted_by: string | null;
  posted_at: string | null;
  created_at: string;
  updated_at: string;
}

interface UsageDailyRow {
  business_id: string;
  usage_date: string;
  scans_used: number;
  provider_calls: number;
  cache_hits: number;
  total_bytes: number;
  updated_at: string;
}

function nextId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}_${rand}`;
}

function cleanText(val: unknown, maxLen = 140): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBranchId(ctx, requested);
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    throw new GuardError(400, 'INVALID_JSON', 'Request body must be valid JSON.');
  }
  throw new GuardError(400, 'INVALID_JSON', 'Request body must be a JSON object.');
}

function extractIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey =
    typeof body.idempotency_key === 'string' ? body.idempotency_key.trim().slice(0, 128) : '';
  return bodyKey;
}

function requireIdempotencyKey(request: Request, body: Record<string, unknown>): string {
  const key = extractIdempotencyKey(request, body);
  if (!key) {
    throw new GuardError(400, 'MISSING_IDEMPOTENCY_KEY', 'Idempotency-Key is required.');
  }
  return key;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      'SELECT result_json FROM sync_idempotency WHERE business_id = ? AND idempotency_key = ? AND expires_at > ? LIMIT 1'
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ result_json: string }>();
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function buildIdempotencyStatement(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string,
  tableName: string,
  rowKey: string,
  result: unknown,
  nowIso: string
): D1Statement {
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  return db
    .prepare(
      `INSERT INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(businessId, idempotencyKey, tableName, rowKey, JSON.stringify(result), nowIso, expiresAt);
}

async function runBatches(db: Env['DB'], statements: D1Statement[]): Promise<void> {
  if (statements.length === 0) return;
  for (let i = 0; i < statements.length; i += MAX_D1_BATCH) {
    const chunk = statements.slice(i, i + MAX_D1_BATCH);
    if (typeof db.batch === 'function') {
      await db.batch(chunk);
    } else {
      for (const s of chunk) await s.run();
    }
  }
}

function rethrowDomainOrGuard(err: unknown): never {
  if (err instanceof GuardError) throw err;
  if (err instanceof DocumentIntelligenceError) {
    throw new GuardError(err.status, err.code, err.message);
  }
  throw err;
}

function decodeUploadPayload(body: Record<string, unknown>): {
  bytes: Uint8Array;
  base64Data: string;
  mimeType: string;
} {
  const dataUrl = typeof body.data_url === 'string' ? body.data_url.trim() : '';
  if (dataUrl) {
    const match = dataUrl.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!match) {
      throw new GuardError(400, 'INVALID_DATA_URL', 'data_url must be a valid base64 data URI.');
    }
    const mimeType = sanitizeMimeType(match[1]);
    if (!ALLOWED_DOC_MIMES.has(mimeType)) {
      throw new GuardError(
        400,
        'UNSUPPORTED_MIME_TYPE',
        `Unsupported document format '${mimeType}'. Upload JPEG, PNG, WebP, GIF, or PDF.`
      );
    }
    const cleanB64 = match[2].replace(/\s+/g, '');
    const bytes = base64ToBytes(cleanB64);
    if (bytes.byteLength === 0) {
      throw new GuardError(400, 'EMPTY_FILE', 'Uploaded file cannot be empty.');
    }
    return { bytes, base64Data: cleanB64, mimeType };
  }

  const base64Data = typeof body.base64_data === 'string' ? body.base64_data.replace(/\s+/g, '') : '';
  if (!base64Data) {
    throw new GuardError(400, 'MISSING_FILE', 'Provide data_url or base64_data for extraction.');
  }
  const mimeType = sanitizeMimeType(body.mime_type || 'image/jpeg');
  if (!ALLOWED_DOC_MIMES.has(mimeType)) {
    throw new GuardError(
      400,
      'UNSUPPORTED_MIME_TYPE',
      `Unsupported document format '${mimeType}'. Upload JPEG, PNG, WebP, GIF, or PDF.`
    );
  }
  const bytes = base64ToBytes(base64Data);
  if (bytes.byteLength === 0) {
    throw new GuardError(400, 'EMPTY_FILE', 'Uploaded file cannot be empty.');
  }
  return { bytes, base64Data, mimeType };
}

async function loadTaxRateRules(db: Env['DB']): Promise<TaxRateRuleRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT id, tax_ty_cd, rate_bps, effective_from, effective_to, verification_status
         FROM tax_rate_rules
         ORDER BY effective_from DESC
         LIMIT 50`
      )
      .all<TaxRateRuleRow>();
    return res.results || [];
  } catch {
    return [];
  }
}

async function loadQuotaAndUsage(
  db: Env['DB'],
  businessId: string,
  usageDate: string
): Promise<{
  status: DocIntelQuotaStatus;
  rules: DocIntelQuotaRuleRow[];
}> {
  const [{ tierId }, rulesRes, usageRow] = await Promise.all([
    resolveTenantStorageTier(db, businessId),
    db
      .prepare(
        `SELECT id, business_id, tier_id, daily_scan_limit, daily_cache_hit_limit,
                max_file_bytes, cache_ttl_days, effective_from, effective_to,
                verification_status, active, note, updated_by, created_at, updated_at
         FROM doc_intel_quota_rules
         WHERE business_id IN (?, '*') AND active = 1
         ORDER BY effective_from DESC
         LIMIT 40`
      )
      .bind(businessId)
      .all<DocIntelQuotaRuleRow>(),
    db
      .prepare(
        `SELECT business_id, usage_date, scans_used, provider_calls, cache_hits, total_bytes, updated_at
         FROM doc_intel_usage_daily
         WHERE business_id = ? AND usage_date = ?
         LIMIT 1`
      )
      .bind(businessId, usageDate)
      .first<UsageDailyRow>(),
  ]);

  const rules = rulesRes.results || [];
  const activeRule = resolveEffectiveDocIntelQuotaRule(rules, businessId, tierId, usageDate);
  const dailyScanLimit = activeRule ? Number(activeRule.daily_scan_limit) : 10;
  const dailyCacheHitLimit = activeRule ? Number(activeRule.daily_cache_hit_limit) : 250;
  const maxFileBytes = activeRule ? Number(activeRule.max_file_bytes) : 4_194_304;
  const cacheTtlDays = activeRule ? Number(activeRule.cache_ttl_days) : 30;
  const providerCallsUsed = Math.max(0, Number(usageRow?.provider_calls || 0));
  const cacheHitsUsed = Math.max(0, Number(usageRow?.cache_hits || 0));
  const scansUsed = Math.max(0, Number(usageRow?.scans_used || 0));

  return {
    rules,
    status: {
      business_id: businessId,
      tier_id: tierId,
      usage_date: usageDate,
      daily_scan_limit: dailyScanLimit,
      daily_cache_hit_limit: dailyCacheHitLimit,
      max_file_bytes: maxFileBytes,
      cache_ttl_days: cacheTtlDays,
      scans_used: scansUsed,
      provider_calls_used: providerCallsUsed,
      cache_hits_used: cacheHitsUsed,
      remaining_provider_calls: Math.max(0, dailyScanLimit - providerCallsUsed),
      rule_id: activeRule?.id || null,
      rule_verification_status: activeRule?.verification_status || null,
    },
  };
}

function mapExtractionRow(
  row: DocIntelExtractionDbRow,
  imageUrl?: string
): DocIntelExtractionRecord {
  const rawExtraction = JSON.parse(row.raw_extraction_json) as DocIntelDraftPayload;
  const editedDraft = JSON.parse(row.edited_draft_json) as DocIntelDraftPayload;
  const confidenceSummary = JSON.parse(row.confidence_summary_json) as DocIntelConfidenceSummary;
  const proposedJournal = row.proposed_journal_json
    ? (JSON.parse(row.proposed_journal_json) as DocIntelProposedJournal)
    : null;

  return {
    id: row.id,
    business_id: row.business_id,
    branch_id: row.branch_id,
    document_id: row.document_id,
    file_hash: row.file_hash,
    filename: row.filename,
    mime_type: row.mime_type,
    file_size: Number(row.file_size || 0),
    document_type: row.document_type,
    vision_provider: row.vision_provider,
    vision_model: row.vision_model,
    cache_hit: Number(row.cache_hit || 0) === 1,
    cached_from_extraction_id: row.cached_from_extraction_id,
    status: row.status,
    raw_extraction: rawExtraction,
    edited_draft: editedDraft,
    confidence_summary: confidenceSummary,
    approval_target_type: row.approval_target_type,
    approved_target_id: row.approved_target_id,
    proposed_journal: proposedJournal,
    posted_journal_id: row.posted_journal_id,
    posted_ap_bill_id: row.posted_ap_bill_id,
    cache_expires_at: row.cache_expires_at,
    created_by: row.created_by,
    approved_by: row.approved_by,
    approved_at: row.approved_at,
    rejected_by: row.rejected_by,
    rejected_at: row.rejected_at,
    rejection_reason: row.rejection_reason,
    posted_by: row.posted_by,
    posted_at: row.posted_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    ...(imageUrl ? { image_url: imageUrl } : {}),
  };
}

async function resolveExtractionImageUrl(
  storage: WorkerStorageService,
  baseUrl: string,
  businessId: string,
  documentId: string
): Promise<string | undefined> {
  try {
    const signed = await storage.createSignedUrl({
      baseUrl,
      businessId,
      documentId,
      expiresInSec: 1800,
    });
    return signed.url;
  } catch {
    return undefined;
  }
}

function addDaysIso(dateIso: string, days: number): string {
  const base = new Date(`${dateIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return new Date(Date.now() + days * 86_400_000).toISOString();
  base.setUTCDate(base.getUTCDate() + Math.max(1, Math.trunc(days)));
  return base.toISOString();
}

export const documentIntelligenceModule: WorkerModule = {
  name: 'document-intelligence',
  register(router) {
    // 1. Config, model catalog, daily quota status, and confidence stats
    router.get('/api/v2/document-intelligence/config', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      if (branchScope !== '__consolidated__') {
        throw new GuardError(403, 'FORBIDDEN', 'Document intelligence configuration is business-wide and requires consolidated access.');
      }
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const usageDate = new Date().toISOString().slice(0, 10);

      const [{ status: quotaStatus, rules }, statsRes] = await Promise.all([
        loadQuotaAndUsage(env.DB, businessId, usageDate),
        env.DB.prepare(
          `SELECT business_id, document_type, vision_model, field_name,
                  sample_count, exact_match_count, correction_count,
                  sum_raw_confidence_bps, last_accuracy_bps, updated_at
           FROM doc_intel_confidence_stats
           WHERE business_id = ?
           ORDER BY sample_count DESC, field_name ASC
           LIMIT 100`
        )
          .bind(businessId)
          .all<DocIntelConfidenceStatRow>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        models: VISION_MODEL_CATALOG,
        configured_providers: getConfiguredVisionProviders(env),
        quota_status: quotaStatus,
        quota_rules: rules,
        confidence_stats: statsRes.results || [],
      });
    });

    // 2. Upsert/verify effective-dated daily quota rule for this business
    router.post('/api/v2/document-intelligence/quota-rules', async ({ request, env }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchScope = resolveConsolidatedOrBranchScope(ctx, body.branch_id);
        if (branchScope !== '__consolidated__') {
          throw new GuardError(403, 'FORBIDDEN', 'Document intelligence quota rules are business-wide and require consolidated access.');
        }
        requirePermission(ctx, 'purchases.approve');
        const idempotencyKey = requireIdempotencyKey(request, body);

        const nowIso = new Date().toISOString();
        const ruleId = cleanText(body.id, 64) || `di_quota_biz_${businessId}`;
        const existingRule = await env.DB.prepare(
          'SELECT business_id FROM doc_intel_quota_rules WHERE id = ? LIMIT 1'
        )
          .bind(ruleId)
          .first<{ business_id: string }>();
        if (existingRule && existingRule.business_id !== businessId) {
          throw new GuardError(404, 'QUOTA_RULE_NOT_FOUND', 'Quota rule not found for this business.');
        }
        const dailyScanLimit = Math.max(0, Math.min(10_000, Math.trunc(Number(body.daily_scan_limit ?? 25))));
        const dailyCacheHitLimit = Math.max(
          1,
          Math.min(50_000, Math.trunc(Number(body.daily_cache_hit_limit ?? 500)))
        );
        const maxFileBytes = Math.max(
          65_536,
          Math.min(20_971_520, Math.trunc(Number(body.max_file_bytes ?? 4_194_304)))
        );
        const cacheTtlDays = Math.max(1, Math.min(365, Math.trunc(Number(body.cache_ttl_days ?? 30))));
        const effectiveFrom = cleanText(body.effective_from, 10) || nowIso.slice(0, 10);
        const effectiveTo = cleanText(body.effective_to, 10);
        const rawVerif = String(body.verification_status || 'VERIFIED').toUpperCase();
        const verificationStatus: 'VERIFIED' | 'NEEDS_VERIFICATION' =
          rawVerif === 'NEEDS_VERIFICATION' ? 'NEEDS_VERIFICATION' : 'VERIFIED';
        const active = body.active === false || body.active === 0 ? 0 : 1;
        const note = cleanText(body.note, 250) || 'Business document intelligence daily quota rule';

        const rule: DocIntelQuotaRuleRow = {
          id: ruleId,
          business_id: businessId,
          tier_id: '*',
          daily_scan_limit: dailyScanLimit,
          daily_cache_hit_limit: dailyCacheHitLimit,
          max_file_bytes: maxFileBytes,
          cache_ttl_days: cacheTtlDays,
          effective_from: effectiveFrom,
          effective_to: effectiveTo,
          verification_status: verificationStatus,
          active,
          note,
          updated_by: ctx.staff_id || ctx.uid,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const payload = { ok: true, business_id: businessId, rule };
        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO doc_intel_quota_rules (
              id, business_id, tier_id, daily_scan_limit, daily_cache_hit_limit,
              max_file_bytes, cache_ttl_days, effective_from, effective_to,
              verification_status, active, note, updated_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              daily_scan_limit = excluded.daily_scan_limit,
              daily_cache_hit_limit = excluded.daily_cache_hit_limit,
              max_file_bytes = excluded.max_file_bytes,
              cache_ttl_days = excluded.cache_ttl_days,
              effective_from = excluded.effective_from,
              effective_to = excluded.effective_to,
              verification_status = excluded.verification_status,
              active = excluded.active,
              note = excluded.note,
              updated_by = excluded.updated_by,
              updated_at = excluded.updated_at
            WHERE doc_intel_quota_rules.business_id = excluded.business_id`
          ).bind(
            rule.id,
            rule.business_id,
            rule.tier_id,
            rule.daily_scan_limit,
            rule.daily_cache_hit_limit,
            rule.max_file_bytes,
            rule.cache_ttl_days,
            rule.effective_from,
            rule.effective_to,
            rule.verification_status,
            rule.active,
            rule.note,
            rule.updated_by ?? null,
            rule.created_at ?? nowIso,
            rule.updated_at
          ),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'doc_intel_quota_rules',
            rule.id,
            payload,
            nowIso
          ),
        ]);

        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 3. Upload/photo extraction proxy with file-hash cache, daily quota enforcement, and confidence calibration.
    // IMPORTANT: Nothing posts financially during extraction!
    router.post('/api/v2/document-intelligence/extract', async ({ request, env, url }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const branchId = resolveBranchId(ctx, body.branch_id);
        requirePermission(ctx, 'purchases.create', branchId);
        const idempotencyKey = `${branchId}:${requireIdempotencyKey(request, body)}`;

        if (!isDocIntelDocumentType(body.document_type)) {
          throw new GuardError(
            400,
            'INVALID_DOCUMENT_TYPE',
            'document_type must be one of: supplier_invoice, receipt, delivery_note, bank_statement.'
          );
        }
        const documentType: DocIntelDocumentType = body.document_type;

        const provider: VisionProviderId = isVisionProviderId(body.vision_provider)
          ? body.vision_provider
          : 'gemini';
        const visionModel =
          cleanText(body.vision_model, 120) ||
          (provider === 'gemini'
            ? 'gemini-2.5-flash'
            : provider === 'openai'
              ? 'gpt-4o-mini'
              : provider === 'anthropic'
                ? 'claude-3-5-sonnet-latest'
                : 'custom-vision');

        const { bytes, base64Data, mimeType } = decodeUploadPayload(body);
        const filename = cleanText(body.filename, 120) || `${documentType}_${Date.now()}`;
        const forceRefresh = Boolean(body.force_refresh);
        const nowIso = new Date().toISOString();
        const usageDate = nowIso.slice(0, 10);
        const actorUid = ctx.staff_id || ctx.uid;

        const [fileHash, quotaBundle] = await Promise.all([
          sha256HexBytes(bytes),
          loadQuotaAndUsage(env.DB, businessId, usageDate),
        ]);

        const quotaStatus = quotaBundle.status;
        if (bytes.byteLength > quotaStatus.max_file_bytes) {
          throw new GuardError(
            413,
            'FILE_TOO_LARGE',
            `Document (${bytes.byteLength} bytes) exceeds effective max size (${quotaStatus.max_file_bytes} bytes).`
          );
        }

        const storage = new WorkerStorageService(env);

        // Step A: Check cache by file_hash + document_type + vision_model BEFORE burning external quota
        let cachedRow: DocIntelExtractionDbRow | null = null;
        if (!forceRefresh) {
          cachedRow = await env.DB.prepare(
            `SELECT * FROM doc_intel_extractions
             WHERE business_id = ?
               AND branch_id = ?
               AND file_hash = ?
               AND document_type = ?
               AND vision_model = ?
               AND status != 'REJECTED'
             ORDER BY created_at DESC
             LIMIT 1`
          )
            .bind(businessId, branchId, fileHash, documentType, visionModel)
            .first<DocIntelExtractionDbRow>();
        }

        const cacheValid =
          Boolean(cachedRow) &&
          (!cachedRow!.cache_expires_at || cachedRow!.cache_expires_at > nowIso);

        if (cacheValid && cachedRow) {
          if (quotaStatus.cache_hits_used >= quotaStatus.daily_cache_hit_limit) {
            throw new GuardError(
              429,
              'DAILY_CACHE_QUOTA_EXCEEDED',
              `Daily document cache lookup limit (${quotaStatus.daily_cache_hit_limit}) reached for ${usageDate}.`
            );
          }

          // Refresh calibrated confidence using latest historical accuracy stats
          const statsRes = await env.DB.prepare(
            `SELECT business_id, document_type, vision_model, field_name,
                    sample_count, exact_match_count, correction_count,
                    sum_raw_confidence_bps, last_accuracy_bps, updated_at
             FROM doc_intel_confidence_stats
             WHERE business_id = ? AND document_type = ? AND vision_model = ?
             LIMIT 50`
          )
            .bind(businessId, documentType, visionModel)
            .all<DocIntelConfidenceStatRow>();

          const prevConf = JSON.parse(cachedRow.confidence_summary_json) as DocIntelConfidenceSummary;
          const rawConfMap: Record<string, number> = {};
          for (const [k, v] of Object.entries(prevConf.fields || {})) {
            rawConfMap[k] = Number(v.raw_confidence_bps || 7500);
          }
          const refreshedConf = calibrateFieldConfidences({
            documentType,
            rawConfidencesBps: rawConfMap,
            statsRows: statsRes.results || [],
          });
          const refreshedConfJson = JSON.stringify(refreshedConf);

          let resultRow: DocIntelExtractionDbRow;
          const stmts: D1Statement[] = [];

          if (cachedRow.status === 'EXTRACTED') {
            resultRow = {
              ...cachedRow,
              cache_hit: 1,
              confidence_summary_json: refreshedConfJson,
              updated_at: nowIso,
            };
            stmts.push(
              env.DB.prepare(
                `UPDATE doc_intel_extractions
                 SET cache_hit = 1, confidence_summary_json = ?, updated_at = ?
                 WHERE business_id = ? AND id = ?`
              ).bind(refreshedConfJson, nowIso, businessId, cachedRow.id)
            );
          } else {
            // Prior cached doc was already approved/posted; clone a new editable draft without calling vision API
            const newId = nextId('docint');
            resultRow = {
              ...cachedRow,
              id: newId,
              branch_id: branchId,
              filename,
              cache_hit: 1,
              cached_from_extraction_id: cachedRow.id,
              status: 'EXTRACTED',
              edited_draft_json: cachedRow.raw_extraction_json,
              confidence_summary_json: refreshedConfJson,
              approval_target_type: null,
              approved_target_id: null,
              proposed_journal_json: null,
              posted_journal_id: null,
              posted_ap_bill_id: null,
              idempotency_key: idempotencyKey,
              created_by: actorUid,
              approved_by: null,
              approved_at: null,
              rejected_by: null,
              rejected_at: null,
              rejection_reason: null,
              posted_by: null,
              posted_at: null,
              created_at: nowIso,
              updated_at: nowIso,
            };
            stmts.push(
              env.DB.prepare(
                `INSERT INTO doc_intel_extractions (
                  id, business_id, branch_id, document_id, file_hash, filename, mime_type, file_size,
                  document_type, vision_provider, vision_model, cache_hit, cached_from_extraction_id,
                  status, raw_extraction_json, edited_draft_json, confidence_summary_json,
                  idempotency_key, cache_expires_at, created_by, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'EXTRACTED', ?, ?, ?, ?, ?, ?, ?, ?)`
              ).bind(
                resultRow.id,
                businessId,
                branchId,
                resultRow.document_id,
                fileHash,
                filename,
                mimeType,
                bytes.byteLength,
                documentType,
                provider,
                visionModel,
                cachedRow.id,
                resultRow.raw_extraction_json,
                resultRow.edited_draft_json,
                refreshedConfJson,
                idempotencyKey,
                resultRow.cache_expires_at,
                actorUid,
                nowIso,
                nowIso
              )
            );
          }

          stmts.push(
            env.DB.prepare(
              `INSERT INTO doc_intel_usage_daily (
                business_id, usage_date, scans_used, provider_calls, cache_hits, total_bytes, updated_at
              ) VALUES (?, ?, 1, 0, 1, ?, ?)
              ON CONFLICT(business_id, usage_date) DO UPDATE SET
                scans_used = scans_used + 1,
                cache_hits = cache_hits + 1,
                updated_at = excluded.updated_at`
            ).bind(businessId, usageDate, bytes.byteLength, nowIso)
          );

          const updatedQuota: DocIntelQuotaStatus = {
            ...quotaStatus,
            scans_used: quotaStatus.scans_used + 1,
            cache_hits_used: quotaStatus.cache_hits_used + 1,
          };
          const imageUrl = await resolveExtractionImageUrl(
            storage,
            url.origin,
            businessId,
            resultRow.document_id
          );
          const extraction = mapExtractionRow(resultRow, imageUrl);
          const payload = {
            ok: true,
            cache_hit: true,
            provider_called: false,
            extraction,
            quota_status: updatedQuota,
          };
          stmts.push(
            buildIdempotencyStatement(
              env.DB,
              businessId,
              idempotencyKey,
              'doc_intel_extractions',
              extraction.id,
              payload,
              nowIso
            )
          );
          await runBatches(env.DB, stmts);
          return jsonResponse(payload, 200);
        }

        // Step B: Cache miss -> enforce daily external provider scan quota BEFORE proxying to vision model
        if (quotaStatus.provider_calls_used >= quotaStatus.daily_scan_limit) {
          throw new GuardError(
            429,
            'DAILY_QUOTA_EXCEEDED',
            `Daily vision extraction quota reached (${quotaStatus.provider_calls_used}/${quotaStatus.daily_scan_limit} scans used on ${usageDate}).`
          );
        }

        const extractionId = nextId('docint');
        const userApiKey =
          (request.headers.get('x-vision-api-key') || '').trim() ||
          (typeof body.user_api_key === 'string' ? body.user_api_key.trim() : '');
        const customEndpointUrl = cleanText(body.custom_endpoint_url, 260) || undefined;

        const [storedFile, statsRes, taxRules] = await Promise.all([
          storage.put({
            businessId,
            branchId,
            kind: 'uploaded_document',
            bytes,
            mimeType,
            uploadedBy: actorUid,
            linkedEntity: `doc_intel:${fileHash.slice(0, 24)}`,
            filename,
            nowIso,
          }),
          env.DB.prepare(
            `SELECT business_id, document_type, vision_model, field_name,
                    sample_count, exact_match_count, correction_count,
                    sum_raw_confidence_bps, last_accuracy_bps, updated_at
             FROM doc_intel_confidence_stats
             WHERE business_id = ? AND document_type = ? AND vision_model = ?
             LIMIT 50`
          )
            .bind(businessId, documentType, visionModel)
            .all<DocIntelConfidenceStatRow>(),
          loadTaxRateRules(env.DB),
        ]);

        const visionResult = await callVisionModelProxy({
          env,
          provider,
          model: visionModel,
          documentType,
          mimeType,
          base64Data,
          userApiKey: userApiKey || undefined,
          customEndpointUrl,
        });

        const normalized = normalizeDraftPayload({
          raw: visionResult.parsed,
          documentType,
          fallbackDate: usageDate,
        });
        const draftWithTax = recomputeDraftTotalsMinor({
          draft: normalized.draft,
          taxRules,
        });
        const confidenceSummary = calibrateFieldConfidences({
          documentType,
          rawConfidencesBps: normalized.rawConfidencesBps,
          statsRows: statsRes.results || [],
        });

        const rawJson = JSON.stringify(draftWithTax);
        const confJson = JSON.stringify(confidenceSummary);
        const cacheExpiresAt = addDaysIso(usageDate, quotaStatus.cache_ttl_days);

        const row: DocIntelExtractionDbRow = {
          id: extractionId,
          business_id: businessId,
          branch_id: branchId,
          document_id: storedFile.document.id,
          file_hash: fileHash,
          filename,
          mime_type: mimeType,
          file_size: bytes.byteLength,
          document_type: documentType,
          vision_provider: provider,
          vision_model: visionModel,
          cache_hit: 0,
          cached_from_extraction_id: null,
          status: 'EXTRACTED',
          raw_extraction_json: rawJson,
          edited_draft_json: rawJson,
          confidence_summary_json: confJson,
          approval_target_type: null,
          approved_target_id: null,
          proposed_journal_json: null,
          posted_journal_id: null,
          posted_ap_bill_id: null,
          idempotency_key: idempotencyKey,
          cache_expires_at: cacheExpiresAt,
          created_by: actorUid,
          approved_by: null,
          approved_at: null,
          rejected_by: null,
          rejected_at: null,
          rejection_reason: null,
          posted_by: null,
          posted_at: null,
          created_at: nowIso,
          updated_at: nowIso,
        };

        const imageUrl = await resolveExtractionImageUrl(
          storage,
          url.origin,
          businessId,
          storedFile.document.id
        );
        const extraction = mapExtractionRow(row, imageUrl);
        const updatedQuota: DocIntelQuotaStatus = {
          ...quotaStatus,
          scans_used: quotaStatus.scans_used + 1,
          provider_calls_used: quotaStatus.provider_calls_used + 1,
          remaining_provider_calls: Math.max(0, quotaStatus.remaining_provider_calls - 1),
        };
        const payload = {
          ok: true,
          cache_hit: false,
          provider_called: true,
          extraction,
          quota_status: updatedQuota,
        };

        await runBatches(env.DB, [
          env.DB.prepare(
            `INSERT INTO doc_intel_extractions (
              id, business_id, branch_id, document_id, file_hash, filename, mime_type, file_size,
              document_type, vision_provider, vision_model, cache_hit, cached_from_extraction_id,
              status, raw_extraction_json, edited_draft_json, confidence_summary_json,
              idempotency_key, cache_expires_at, created_by, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 'EXTRACTED', ?, ?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            row.id,
            businessId,
            branchId,
            row.document_id,
            fileHash,
            filename,
            mimeType,
            bytes.byteLength,
            documentType,
            provider,
            visionModel,
            rawJson,
            rawJson,
            confJson,
            idempotencyKey,
            cacheExpiresAt,
            actorUid,
            nowIso,
            nowIso
          ),
          env.DB.prepare(
            `INSERT INTO doc_intel_usage_daily (
              business_id, usage_date, scans_used, provider_calls, cache_hits, total_bytes, updated_at
            ) VALUES (?, ?, 1, 1, 0, ?, ?)
            ON CONFLICT(business_id, usage_date) DO UPDATE SET
              scans_used = scans_used + 1,
              provider_calls = provider_calls + 1,
              total_bytes = total_bytes + excluded.total_bytes,
              updated_at = excluded.updated_at`
          ).bind(businessId, usageDate, bytes.byteLength, nowIso),
          buildIdempotencyStatement(
            env.DB,
            businessId,
            idempotencyKey,
            'doc_intel_extractions',
            row.id,
            payload,
            nowIso
          ),
        ]);

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId,
          eventType: 'DOC_INTEL_EXTRACTED',
          entityType: 'doc_intel_extraction',
          entityId: row.id,
          actorUid,
          actorRole: ctx.role,
          payload: {
            document_type: documentType,
            vision_provider: provider,
            vision_model: visionModel,
            file_hash: fileHash,
            total_minor: draftWithTax.total_minor,
          },
          createdAt: nowIso,
        });

        return jsonResponse(payload, 201);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 4. List extractions (bounded LIMIT 100)
    router.get('/api/v2/document-intelligence/extractions', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'reports.view', branchScope === '__consolidated__' ? undefined : branchScope);
      const statusFilter = cleanText(url.searchParams.get('status'), 24);
      const docTypeFilter = cleanText(url.searchParams.get('document_type'), 32);

      const where: string[] = [];
      const binds: unknown[] = [businessId];
      if (branchScope !== '__consolidated__') {
        where.push('e.branch_id = ?');
        binds.push(branchScope);
      }
      if (statusFilter) {
        where.push('e.status = ?');
        binds.push(statusFilter.toUpperCase());
      }
      if (docTypeFilter && isDocIntelDocumentType(docTypeFilter)) {
        where.push('e.document_type = ?');
        binds.push(docTypeFilter);
      }

      const res = await env.DB.prepare(
        `SELECT e.*, d.r2_key AS storage_r2_key
         FROM doc_intel_extractions e
         LEFT JOIN documents d
           ON d.id = e.document_id AND d.business_id = e.business_id
         WHERE e.business_id = ?${where.length ? ` AND ${where.join(' AND ')}` : ''}
         ORDER BY e.created_at DESC
         LIMIT 50`
      )
        .bind(...binds)
        .all<DocIntelExtractionDbRow>();

      const storage = new WorkerStorageService(env);
      const rows = res.results || [];
      const signedUrls = await storage.createSignedUrlsForDocuments({
        baseUrl: url.origin,
        businessId,
        documents: rows
          .filter((row) => Boolean(row.storage_r2_key))
          .map((row) => ({ id: row.document_id, r2Key: String(row.storage_r2_key) })),
        expiresInSec: 1800,
      });
      const extractions: DocIntelExtractionRecord[] = rows.map((row) =>
        mapExtractionRow(row, signedUrls.get(row.document_id))
      );

      return jsonResponse({ ok: true, business_id: businessId, extractions });
    });

    // 5. Get single extraction + logged field feedback
    router.get('/api/v2/document-intelligence/extractions/:id', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const extractionId = String(params.id || '').trim();

      const [row, feedbackRes] = await Promise.all([
        env.DB.prepare(
          'SELECT * FROM doc_intel_extractions WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, extractionId)
          .first<DocIntelExtractionDbRow>(),
        env.DB.prepare(
          `SELECT * FROM doc_intel_field_feedback
           WHERE business_id = ? AND extraction_id = ?
           ORDER BY field_name ASC
           LIMIT 50`
        )
          .bind(businessId, extractionId)
          .all<DocIntelFieldFeedbackRow>(),
      ]);

      if (!row) {
        throw new GuardError(404, 'EXTRACTION_NOT_FOUND', `Extraction '${extractionId}' not found.`);
      }
      requirePermission(ctx, 'reports.view', row.branch_id);

      const storage = new WorkerStorageService(env);
      const imgUrl = await resolveExtractionImageUrl(
        storage,
        url.origin,
        businessId,
        row.document_id
      );

      return jsonResponse({
        ok: true,
        business_id: businessId,
        extraction: mapExtractionRow(row, imgUrl),
        field_feedback: feedbackRes.results || [],
      });
    });

    // 6. Authenticated image preview endpoint for side-by-side review
    router.get('/api/v2/document-intelligence/extractions/:id/image', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const extractionId = String(params.id || '').trim();

      const row = await env.DB.prepare(
        'SELECT document_id, mime_type, branch_id FROM doc_intel_extractions WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, extractionId)
        .first<{ document_id: string; mime_type: string; branch_id: string }>();

      if (!row) {
        throw new GuardError(404, 'EXTRACTION_NOT_FOUND', `Extraction '${extractionId}' not found.`);
      }
      requirePermission(ctx, 'reports.view', row.branch_id);

      const storage = new WorkerStorageService(env);
      const fetched = await storage.get({ businessId, documentId: row.document_id });
      const headers = new Headers({
        'Content-Type': fetched.document.mime_type || row.mime_type || 'application/octet-stream',
        'Cache-Control': 'private, max-age=300',
        'X-Storage-Backend': fetched.document.storage_backend,
      });
      if (fetched.stream) {
        return new Response(fetched.stream, { status: 200, headers });
      }
      const bytes = fetched.bytes || new Uint8Array();
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return new Response(copy, { status: 200, headers });
    });

    // 7. Save editable draft changes WITHOUT posting or approving yet
    router.patch('/api/v2/document-intelligence/extractions/:id/draft', async ({ request, env, params, url }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const extractionId = String(params.id || '').trim();

        const row = await env.DB.prepare(
          'SELECT * FROM doc_intel_extractions WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, extractionId)
          .first<DocIntelExtractionDbRow>();

        if (!row) {
          throw new GuardError(404, 'EXTRACTION_NOT_FOUND', `Extraction '${extractionId}' not found.`);
        }
        requirePermission(ctx, 'purchases.create', row.branch_id);

        if (row.status !== 'EXTRACTED') {
          throw new GuardError(
            409,
            'DRAFT_LOCKED',
            `Extraction is already ${row.status} and cannot be edited as an unapproved draft.`
          );
        }

        const taxRules = await loadTaxRateRules(env.DB);
        const currentDraft = JSON.parse(row.edited_draft_json) as DocIntelDraftPayload;
        const incoming =
          body.draft && typeof body.draft === 'object' && !Array.isArray(body.draft)
            ? (body.draft as Record<string, unknown>)
            : body;

        const mergedRaw: Record<string, unknown> = {
          ...currentDraft,
          ...incoming,
          document_type: row.document_type,
        };
        const normalized = normalizeDraftPayload({
          raw: mergedRaw,
          documentType: row.document_type,
          fallbackDate: currentDraft.document_date,
        });
        const updatedDraft = recomputeDraftTotalsMinor({
          draft: normalized.draft,
          taxRules,
        });
        const nowIso = new Date().toISOString();
        const updatedJson = JSON.stringify(updatedDraft);

        await env.DB.prepare(
          `UPDATE doc_intel_extractions
           SET edited_draft_json = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        )
          .bind(updatedJson, nowIso, businessId, extractionId)
          .run();

        const storage = new WorkerStorageService(env);
        const imgUrl = await resolveExtractionImageUrl(
          storage,
          url.origin,
          businessId,
          row.document_id
        );

        return jsonResponse({
          ok: true,
          business_id: businessId,
          extraction: mapExtractionRow(
            { ...row, edited_draft_json: updatedJson, updated_at: nowIso },
            imgUrl
          ),
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 8. Approve reviewed draft -> logs per-field accuracy, updates confidence stats,
    // creates ONLY a DRAFT bill (supplier_invoices) or unposted expense (business_expenses),
    // and attaches a balanced PROPOSED journal (nothing posts to GL yet!).
    router.post('/api/v2/document-intelligence/extractions/:id/approve', async ({ request, env, params, url }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const extractionId = String(params.id || '').trim();
        const row = await env.DB.prepare(
          'SELECT * FROM doc_intel_extractions WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, extractionId)
          .first<DocIntelExtractionDbRow>();

        if (!row) {
          throw new GuardError(404, 'EXTRACTION_NOT_FOUND', `Extraction '${extractionId}' not found.`);
        }
        requirePermission(ctx, 'purchases.approve', row.branch_id);
        const scopedIdempotencyKey = `${row.branch_id}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        if (row.status === 'REJECTED') {
          throw new GuardError(409, 'ALREADY_REJECTED', 'Rejected documents cannot be approved.');
        }

        const storage = new WorkerStorageService(env);
        if (row.status === 'APPROVED' || row.status === 'POSTED') {
          const imgUrl = await resolveExtractionImageUrl(
            storage,
            url.origin,
            businessId,
            row.document_id
          );
          return jsonResponse({
            ok: true,
            idempotent: true,
            business_id: businessId,
            extraction: mapExtractionRow(row, imgUrl),
            proposed_journal: row.proposed_journal_json
              ? JSON.parse(row.proposed_journal_json)
              : null,
          });
        }

        const [taxRules, coa] = await Promise.all([
          loadTaxRateRules(env.DB),
          ensureBusinessCoa(env.DB, businessId),
        ]);

        const rawDraft = JSON.parse(row.raw_extraction_json) as DocIntelDraftPayload;
        const storedEdited = JSON.parse(row.edited_draft_json) as DocIntelDraftPayload;
        const confidenceSummary = JSON.parse(row.confidence_summary_json) as DocIntelConfidenceSummary;

        const draftInput =
          body.draft && typeof body.draft === 'object' && !Array.isArray(body.draft)
            ? (body.draft as Record<string, unknown>)
            : null;

        let approvedDraft = storedEdited;
        if (draftInput) {
          const normalized = normalizeDraftPayload({
            raw: { ...storedEdited, ...draftInput, document_type: row.document_type },
            documentType: row.document_type,
            fallbackDate: storedEdited.document_date,
          });
          approvedDraft = normalized.draft;
        }
        approvedDraft = recomputeDraftTotalsMinor({
          draft: approvedDraft,
          taxRules,
        });

        const rawTarget = cleanText(body.approval_target, 16);
        const targetChoice: DocIntelApprovalTargetChoice =
          rawTarget === 'bill' || rawTarget === 'expense'
            ? rawTarget
            : defaultApprovalTargetForDocumentType(row.document_type);

        const nowIso = new Date().toISOString();
        const actorUid = ctx.staff_id || ctx.uid;
        const legalEntityId = ctx.branch_legal_entity_map[row.branch_id] || ctx.legal_entity_id || undefined;

        const targetRecordId =
          targetChoice === 'bill' ? nextId('supinv_draft') : nextId('exp_draft');

        const proposedJournal = buildProposedJournalForApprovedDocument({
          businessId,
          legalEntityId,
          branchId: row.branch_id,
          extractionId: row.id,
          targetChoice,
          targetRecordId,
          draft: approvedDraft,
          taxRules,
          coa,
          actorUid,
          createdAt: nowIso,
        });

        const fieldDiffs = diffExtractionFields({
          rawDraft,
          approvedDraft,
          confidenceSummary,
        });

        const stmts: D1Statement[] = [];

        if (targetChoice === 'bill') {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO supplier_invoices (
                id, business_id, legal_entity_id, branch_id, po_id, invoice_no,
                supplier_name, supplier_kra_pin, invoice_date, due_date,
                subtotal_minor, tax_minor, total_minor, tax_ty_cd,
                approval_status, approval_id, payment_status, paid_minor,
                journal_id, created_by_uid, created_at, updated_at
              ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', NULL, 'UNPAID', 0, NULL, ?, ?, ?)`
            ).bind(
              targetRecordId,
              businessId,
              legalEntityId ?? null,
              row.branch_id,
              approvedDraft.document_no,
              approvedDraft.supplier_name,
              approvedDraft.supplier_kra_pin,
              approvedDraft.document_date,
              approvedDraft.due_date,
              approvedDraft.subtotal_minor,
              approvedDraft.tax_minor,
              approvedDraft.total_minor,
              approvedDraft.tax_ty_cd || 'B',
              actorUid,
              nowIso,
              nowIso
            )
          );
        } else {
          const title = `${
            row.document_type === 'bank_statement' ? 'Bank Statement' : 'Receipt'
          }: ${approvedDraft.document_no} (${approvedDraft.supplier_name})`.slice(0, 140);
          stmts.push(
            env.DB.prepare(
              `INSERT INTO business_expenses (
                id, business_id, legal_entity_id, branch_id, expense_date, category_code,
                title, payee_name, payment_method, subtotal_minor, tax_minor, total_minor,
                tax_ty_cd, approval_status, approval_id, submitted_by_uid, approved_by_uid,
                journal_id, created_at, updated_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_APPROVAL', NULL, ?, ?, NULL, ?, ?)`
            ).bind(
              targetRecordId,
              businessId,
              legalEntityId ?? null,
              row.branch_id,
              approvedDraft.document_date,
              approvedDraft.default_account_code || '5230',
              title,
              approvedDraft.supplier_name,
              approvedDraft.payment_method || 'mpesa',
              approvedDraft.subtotal_minor,
              approvedDraft.tax_minor,
              approvedDraft.total_minor,
              approvedDraft.tax_ty_cd || 'D',
              actorUid,
              actorUid,
              nowIso,
              nowIso
            )
          );
        }

        // Log per-field accuracy and update O(1) confidence calibration stats
        for (const diff of fieldDiffs) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO doc_intel_field_feedback (
                id, business_id, branch_id, extraction_id, document_type, vision_provider, vision_model,
                field_name, extracted_value, approved_value, was_corrected,
                raw_confidence_bps, calibrated_confidence_bps, reviewed_by, created_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
              nextId('difb'),
              businessId,
              row.branch_id,
              row.id,
              row.document_type,
              row.vision_provider,
              row.vision_model,
              diff.field_name,
              diff.extracted_value,
              diff.approved_value,
              diff.was_corrected ? 1 : 0,
              diff.raw_confidence_bps,
              diff.calibrated_confidence_bps,
              actorUid,
              nowIso
            )
          );

          const exactMatchInc = diff.was_corrected ? 0 : 1;
          const correctionInc = diff.was_corrected ? 1 : 0;
          const initialAcc = diff.was_corrected ? 0 : 10_000;

          stmts.push(
            env.DB.prepare(
              `INSERT INTO doc_intel_confidence_stats (
                business_id, document_type, vision_model, field_name,
                sample_count, exact_match_count, correction_count,
                sum_raw_confidence_bps, last_accuracy_bps, updated_at
              ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
              ON CONFLICT(business_id, document_type, vision_model, field_name) DO UPDATE SET
                sample_count = sample_count + 1,
                exact_match_count = exact_match_count + excluded.exact_match_count,
                correction_count = correction_count + excluded.correction_count,
                sum_raw_confidence_bps = sum_raw_confidence_bps + excluded.sum_raw_confidence_bps,
                last_accuracy_bps = CAST(
                  ROUND(((exact_match_count + excluded.exact_match_count) * 10000.0) / (sample_count + 1))
                  AS INTEGER
                ),
                updated_at = excluded.updated_at`
            ).bind(
              businessId,
              row.document_type,
              row.vision_model,
              diff.field_name,
              exactMatchInc,
              correctionInc,
              diff.raw_confidence_bps,
              initialAcc,
              nowIso
            )
          );
        }

        const editedJson = JSON.stringify(approvedDraft);
        const proposedJson = JSON.stringify(proposedJournal);
        const updatedRow: DocIntelExtractionDbRow = {
          ...row,
          status: 'APPROVED',
          edited_draft_json: editedJson,
          approval_target_type: proposedJournal.approval_target_type,
          approved_target_id: targetRecordId,
          proposed_journal_json: proposedJson,
          approved_by: actorUid,
          approved_at: nowIso,
          updated_at: nowIso,
        };

        stmts.push(
          env.DB.prepare(
            `UPDATE doc_intel_extractions
             SET status = 'APPROVED',
                 edited_draft_json = ?,
                 approval_target_type = ?,
                 approved_target_id = ?,
                 proposed_journal_json = ?,
                 approved_by = ?,
                 approved_at = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(
            editedJson,
            proposedJournal.approval_target_type,
            targetRecordId,
            proposedJson,
            actorUid,
            nowIso,
            nowIso,
            businessId,
            row.id
          )
        );

        const imgUrl = await resolveExtractionImageUrl(
          storage,
          url.origin,
          businessId,
          row.document_id
        );
        const extraction = mapExtractionRow(updatedRow, imgUrl);
        const correctedCount = fieldDiffs.filter((d) => d.was_corrected).length;
        const payload = {
          ok: true,
          business_id: businessId,
          extraction,
          draft_record: {
            target_type: proposedJournal.approval_target_type,
            target_id: targetRecordId,
            status: targetChoice === 'bill' ? 'DRAFT' : 'PENDING_APPROVAL',
          },
          proposed_journal: proposedJournal,
          field_accuracy_logged: {
            total_fields: fieldDiffs.length,
            exact_matches: fieldDiffs.length - correctedCount,
            corrections: correctedCount,
          },
        };

        stmts.push(
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'doc_intel_extractions',
            row.id,
            payload,
            nowIso
          )
        );

        await runBatches(env.DB, stmts);

        await appendAuditEventD1(env.DB, {
          businessId,
          branchId: row.branch_id,
          eventType: 'DOC_INTEL_APPROVED_TO_DRAFT',
          entityType: 'doc_intel_extraction',
          entityId: row.id,
          actorUid,
          actorRole: ctx.role,
          payload: {
            target_type: proposedJournal.approval_target_type,
            target_id: targetRecordId,
            total_minor: approvedDraft.total_minor,
            corrections: correctedCount,
          },
          createdAt: nowIso,
        });

        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 9. Explicit follow-on endpoint: Post the proposed balanced journal from an approved draft
    router.post('/api/v2/document-intelligence/extractions/:id/post-journal', async ({ request, env, params, url }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const idempotencyKey = requireIdempotencyKey(request, body);

        const extractionId = String(params.id || '').trim();
        const row = await env.DB.prepare(
          'SELECT * FROM doc_intel_extractions WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, extractionId)
          .first<DocIntelExtractionDbRow>();

        if (!row) {
          throw new GuardError(404, 'EXTRACTION_NOT_FOUND', `Extraction '${extractionId}' not found.`);
        }
        requirePermission(ctx, 'ledger.post', row.branch_id);
        const scopedIdempotencyKey = `${row.branch_id}:${idempotencyKey}`;
        const replay = await checkIdempotencyReplay(env.DB, businessId, scopedIdempotencyKey);
        if (replay) return jsonResponse(replay, 200);

        if (row.status !== 'APPROVED') {
          throw new GuardError(
            409,
            'REQUIRES_APPROVAL_FIRST',
            `Extraction status is '${row.status}'. Approve draft before posting journal.`
          );
        }
        if (!row.proposed_journal_json) {
          throw new GuardError(400, 'MISSING_PROPOSED_JOURNAL', 'No proposed journal found on extraction.');
        }

        const proposed = JSON.parse(row.proposed_journal_json) as DocIntelProposedJournal;
        const nowIso = new Date().toISOString();
        const actorUid = ctx.staff_id || ctx.uid;
        const coa = await ensureBusinessCoa(env.DB, businessId);

        const extraStmts: D1Statement[] = [
          env.DB.prepare(
            `UPDATE doc_intel_extractions
             SET status = 'POSTED',
                 posted_journal_id = ?,
                 posted_by = ?,
                 posted_at = ?,
                 updated_at = ?
             WHERE business_id = ? AND id = ?`
          ).bind(
            proposed.posting_input.id!,
            actorUid,
            nowIso,
            nowIso,
            businessId,
            row.id
          ),
        ];

        if (row.approval_target_type === 'SUPPLIER_INVOICE_DRAFT' && row.approved_target_id) {
          extraStmts.push(
            env.DB.prepare(
              `UPDATE supplier_invoices
               SET approval_status = 'APPROVED', journal_id = ?, updated_at = ?
               WHERE business_id = ? AND id = ?`
            ).bind(proposed.posting_input.id!, nowIso, businessId, row.approved_target_id)
          );
        } else if (row.approval_target_type === 'BUSINESS_EXPENSE_DRAFT' && row.approved_target_id) {
          extraStmts.push(
            env.DB.prepare(
              `UPDATE business_expenses
               SET approval_status = 'APPROVED', approved_by_uid = ?, journal_id = ?, updated_at = ?
               WHERE business_id = ? AND id = ?`
            ).bind(actorUid, proposed.posting_input.id!, nowIso, businessId, row.approved_target_id)
          );
        }

        const posted = await postJournal(env.DB, proposed.posting_input, `${scopedIdempotencyKey}:docint`, {
          coa,
          extraStatements: extraStmts,
        });

        const storage = new WorkerStorageService(env);
        const imgUrl = await resolveExtractionImageUrl(
          storage,
          url.origin,
          businessId,
          row.document_id
        );
        const updatedRow: DocIntelExtractionDbRow = {
          ...row,
          status: 'POSTED',
          posted_journal_id: posted.entry.id,
          posted_by: actorUid,
          posted_at: nowIso,
          updated_at: nowIso,
        };
        const payload = {
          ok: true,
          business_id: businessId,
          journal_id: posted.entry.id,
          extraction: mapExtractionRow(updatedRow, imgUrl),
        };

        await runBatches(env.DB, [
          buildIdempotencyStatement(
            env.DB,
            businessId,
            scopedIdempotencyKey,
            'doc_intel_extractions',
            row.id,
            payload,
            nowIso
          ),
        ]);

        return jsonResponse(payload, 200);
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 10. Reject extraction (no draft bill/expense or journal created)
    router.post('/api/v2/document-intelligence/extractions/:id/reject', async ({ request, env, params, url }) => {
      try {
        const ctx = await requireBusiness(request, env);
        const body = await readJsonBody(request);
        const businessId = resolveBusinessId(ctx, body.business_id);
        const extractionId = String(params.id || '').trim();

        const row = await env.DB.prepare(
          'SELECT * FROM doc_intel_extractions WHERE business_id = ? AND id = ? LIMIT 1'
        )
          .bind(businessId, extractionId)
          .first<DocIntelExtractionDbRow>();

        if (!row) {
          throw new GuardError(404, 'EXTRACTION_NOT_FOUND', `Extraction '${extractionId}' not found.`);
        }
        requirePermission(ctx, 'purchases.create', row.branch_id);

        if (row.status === 'POSTED') {
          throw new GuardError(409, 'ALREADY_POSTED', 'Posted documents cannot be rejected.');
        }

        const nowIso = new Date().toISOString();
        const actorUid = ctx.staff_id || ctx.uid;
        const reason = cleanText(body.reason, 200) || 'Rejected during document review';

        await env.DB.prepare(
          `UPDATE doc_intel_extractions
           SET status = 'REJECTED', rejected_by = ?, rejected_at = ?, rejection_reason = ?, updated_at = ?
           WHERE business_id = ? AND id = ?`
        )
          .bind(actorUid, nowIso, reason, nowIso, businessId, row.id)
          .run();

        const storage = new WorkerStorageService(env);
        const imgUrl = await resolveExtractionImageUrl(
          storage,
          url.origin,
          businessId,
          row.document_id
        );

        return jsonResponse({
          ok: true,
          business_id: businessId,
          extraction: mapExtractionRow(
            {
              ...row,
              status: 'REJECTED',
              rejected_by: actorUid,
              rejected_at: nowIso,
              rejection_reason: reason,
              updated_at: nowIso,
            },
            imgUrl
          ),
        });
      } catch (err) {
        rethrowDomainOrGuard(err);
      }
    });

    // 11. Per-field accuracy & confidence calibration report (bounded queries)
    router.get('/api/v2/document-intelligence/accuracy', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      if (branchScope !== '__consolidated__') {
        throw new GuardError(403, 'FORBIDDEN', 'Document intelligence accuracy data is business-wide and requires consolidated access.');
      }
      requirePermission(ctx, 'reports.view');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const docType = cleanText(url.searchParams.get('document_type'), 32);
      const model = cleanText(url.searchParams.get('vision_model'), 120);

      const whereStats: string[] = ['business_id = ?'];
      const bindsStats: unknown[] = [businessId];
      if (docType && isDocIntelDocumentType(docType)) {
        whereStats.push('document_type = ?');
        bindsStats.push(docType);
      }
      if (model) {
        whereStats.push('vision_model = ?');
        bindsStats.push(model);
      }

      const [statsRes, feedbackRes] = await Promise.all([
        env.DB.prepare(
          `SELECT business_id, document_type, vision_model, field_name,
                  sample_count, exact_match_count, correction_count,
                  sum_raw_confidence_bps, last_accuracy_bps, updated_at
           FROM doc_intel_confidence_stats
           WHERE ${whereStats.join(' AND ')}
           ORDER BY sample_count DESC, last_accuracy_bps ASC
           LIMIT 100`
        )
          .bind(...bindsStats)
          .all<DocIntelConfidenceStatRow>(),
        env.DB.prepare(
          `SELECT * FROM doc_intel_field_feedback
           WHERE business_id = ?
           ORDER BY created_at DESC
           LIMIT 50`
        )
          .bind(businessId)
          .all<DocIntelFieldFeedbackRow>(),
      ]);

      return jsonResponse({
        ok: true,
        business_id: businessId,
        stats: statsRes.results || [],
        recent_feedback: feedbackRes.results || [],
      });
    });
  },
};
