import {
  buildContentHashR2Key,
  clampSignedUrlTtlSeconds,
  evaluateStorageQuota,
  isValidDocumentKind,
  MAX_INLINE_FALLBACK_BYTES,
  type DocumentKind,
} from '../../../src/shared/storage/storageCore.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireBusiness,
  requirePermission,
  type BusinessContext,
} from '../_shared/guards.ts';
import type { WorkerModule } from '../registry.ts';
import {
  base64ToBytes,
  bytesToBase64,
  createSignedStorageUrl,
  deleteStorageObject,
  getStorageObject,
  hasR2Binding,
  migrateInlineImagesBatch,
  postStorageOverageCharge,
  putStorageObject,
  resolveTenantTierAndQuota,
  sha256HexBytes,
  toPublicDocument,
  verifySignedStorageUrl,
  type StoredDocumentRow,
} from './r2Service.ts';

const IDEMPOTENCY_TTL_SEC = 86_400;
const MAX_ENCRYPTED_BLOB_WIRE_BYTES = 2 * 1024 * 1024 + 4096;
const FILE_ID_RE = /^[A-Za-z0-9_-]{12,64}$/;
const SESSION_COOKIE = 'maze_session';

interface SessionUser {
  uid: string;
  username: string;
  role: string;
  admin: number;
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.get('cookie') || '';
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

async function sha256HexString(text: string): Promise<string> {
  return sha256HexBytes(new TextEncoder().encode(text));
}

async function requireAnySessionUser(
  request: Request,
  env: Env
): Promise<SessionUser> {
  const auth = request.headers.get('authorization') || '';
  let token: string | null = null;
  let viaCookie = false;
  if (auth.toLowerCase().startsWith('bearer ')) {
    token = auth.slice(7).trim() || null;
  } else {
    const cookieToken = parseCookies(request)[SESSION_COOKIE];
    if (cookieToken) {
      token = cookieToken;
      viaCookie = true;
    }
  }
  if (!token) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  if (viaCookie && request.method !== 'GET' && request.method !== 'HEAD') {
    const origin = request.headers.get('origin');
    const host = request.headers.get('x-forwarded-host') || request.headers.get('host');
    const hasXhr = Boolean(request.headers.get('x-requested-with'));
    let sameOrigin = false;
    if (origin && host) {
      try {
        sameOrigin = new URL(origin).host === host;
      } catch {
        sameOrigin = false;
      }
    }
    if (!hasXhr && !sameOrigin) {
      throw new GuardError(403, 'CSRF_BLOCKED', 'Cross-site request blocked');
    }
  }

  const digest = await sha256HexString(token);
  const nowSec = Math.floor(Date.now() / 1000);
  const user = await env.DB.prepare(
    'SELECT u.uid, u.username, u.role, u.admin FROM sessions s JOIN users u ON s.uid = u.uid WHERE s.digest = ? AND s.expires > ? AND u.pending = 0 AND u.approved = 1'
  )
    .bind(digest, nowSec)
    .first<SessionUser>();
  if (!user) {
    throw new GuardError(401, 'UNAUTHORIZED', 'Please sign in again');
  }
  return user;
}

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  const clean = typeof requested === 'string' ? requested.trim() : '';
  if (ctx.role !== 'admin') {
    if (clean && clean !== ctx.business_id) {
      throw new GuardError(
        403,
        'FORBIDDEN',
        'Tenancy violation: cannot access storage for another business.'
      );
    }
    return ctx.business_id;
  }
  return clean || ctx.business_id;
}

function assertValidBranch(ctx: BusinessContext, branchId: string): string {
  const clean = String(branchId || '').trim().slice(0, 48) || ctx.branch_ids[0] || 'main';
  if (
    ctx.role !== 'admin' &&
    clean !== 'main' &&
    ctx.branch_ids.length > 0 &&
    !ctx.branch_ids.includes(clean)
  ) {
    throw new GuardError(403, 'FORBIDDEN', `Branch '${clean}' does not belong to business.`);
  }
  return clean;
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

function extractIdempotencyKey(
  request: Request,
  body?: Record<string, unknown>
): string | null {
  const hdr = (request.headers.get('idempotency-key') || '').trim().slice(0, 128);
  if (hdr) return hdr;
  const bodyKey =
    body && typeof body.idempotency_key === 'string'
      ? body.idempotency_key.trim().slice(0, 128)
      : '';
  return bodyKey || null;
}

async function checkIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string | null
): Promise<Record<string, unknown> | null> {
  if (!idempotencyKey) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare(
      `SELECT result_json FROM sync_idempotency
       WHERE business_id = ? AND idempotency_key = ? AND expires_at > ?
       LIMIT 1`
    )
    .bind(businessId, idempotencyKey, nowSec)
    .first<{ result_json: string }>()
    .catch(() => null);
  if (!row) return null;
  try {
    return JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function recordIdempotencyReplay(
  db: Env['DB'],
  businessId: string,
  idempotencyKey: string | null,
  rowKey: string,
  result: unknown
): Promise<void> {
  if (!idempotencyKey) return;
  const nowIso = new Date().toISOString();
  const expiresAt = Math.floor(Date.now() / 1000) + IDEMPOTENCY_TTL_SEC;
  await db
    .prepare(
      `INSERT INTO sync_idempotency (
        business_id, idempotency_key, table_name, row_key, status, result_json, created_at, expires_at
      ) VALUES (?, ?, 'documents', ?, 'applied', ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(
      businessId,
      idempotencyKey,
      rowKey,
      JSON.stringify(result),
      nowIso,
      expiresAt
    )
    .run()
    .catch(() => undefined);
}

function decodePayloadBytes(body: Record<string, unknown>): {
  bytes: Uint8Array;
  mimeType: string;
} {
  if (typeof body.data_url === 'string' && body.data_url.trim()) {
    const m = body.data_url
      .trim()
      .match(/^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) {
      throw new GuardError(400, 'INVALID_DATA_URL', 'Invalid base64 data_url.');
    }
    return {
      bytes: base64ToBytes(m[2]),
      mimeType: m[1].toLowerCase(),
    };
  }
  if (typeof body.data_b64 === 'string' && body.data_b64.trim()) {
    return {
      bytes: base64ToBytes(body.data_b64.trim()),
      mimeType: String(body.mime_type || 'application/octet-stream').slice(0, 120),
    };
  }
  if (typeof body.content_text === 'string' && body.content_text.length > 0) {
    return {
      bytes: new TextEncoder().encode(body.content_text),
      mimeType: String(body.mime_type || 'text/csv').slice(0, 120),
    };
  }
  if (body.content_json !== undefined) {
    return {
      bytes: new TextEncoder().encode(JSON.stringify(body.content_json)),
      mimeType: String(body.mime_type || 'application/json').slice(0, 120),
    };
  }
  throw new GuardError(
    400,
    'MISSING_CONTENT',
    'Provide data_url, data_b64, content_text, or content_json.'
  );
}

export const storageModule: WorkerModule = {
  name: 'storage',
  register(router) {
    // 1. Canonical WebP Media Upload & Serving (VAULT_R2 primary, inline fallback)
    router.post('/api/media/upload', async ({ request, env }) => {
      const user = await requireAnySessionUser(request, env);
      const body = await readJsonBody(request);
      const idemKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, user.uid, idemKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const dataUrl = String(body.data_url || '').trim();
      const m = dataUrl.match(/^data:(image\/(?:webp|jpeg|png));base64,([A-Za-z0-9+/=]+)$/i);
      if (!m) {
        throw new GuardError(
          400,
          'INVALID_MEDIA',
          'Upload a compressed WebP or JPEG data URL (under 80KB).'
        );
      }
      const mimeType = m[1].toLowerCase();
      const bytes = base64ToBytes(m[2]);
      if (bytes.byteLength > 105 * 1024) {
        throw new GuardError(
          413,
          'MEDIA_TOO_LARGE',
          'Media exceeds 80KB WebP target. Please compress before upload.'
        );
      }

      const contentHash = await sha256HexBytes(bytes);
      const requestedCanon = String(body.canonical_id || '').trim().slice(0, 120);
      const canonicalId = requestedCanon || `hash_${contentHash.slice(0, 24)}`;
      const nowIso = new Date().toISOString();

      const putRes = await putStorageObject({
        env,
        businessId: user.uid,
        branchId: String(body.branch_id || 'main').trim().slice(0, 48) || 'main',
        kind: 'canonical_media',
        bytes,
        mimeType,
        uploadedBy: user.uid,
        linkedEntity: String(body.kind || 'product').trim().slice(0, 64) || 'product',
        linkedEntityId: canonicalId,
        filename: `${canonicalId}.webp`,
        nowIso,
      });

      const mediaId = `med_${contentHash.slice(0, 12)}`;
      const inlineFallback = putRes.storage_backend === 'inline' ? m[2] : null;
      await env.DB.prepare(
        `INSERT OR IGNORE INTO canonical_media (
          media_id, canonical_id, content_hash, r2_key, mime_type, width, height,
          size_bytes, inline_fallback, uploaded_by, business_id, storage_backend, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          mediaId,
          canonicalId,
          contentHash,
          putRes.document.r2_key,
          mimeType,
          Math.max(0, Math.round(Number(body.width || 0))),
          Math.max(0, Math.round(Number(body.height || 0))),
          bytes.byteLength,
          inlineFallback,
          user.uid,
          user.uid,
          putRes.storage_backend,
          nowIso
        )
        .run()
        .catch(() => undefined);

      const result = {
        ok: true,
        deduplicated: putRes.deduplicated,
        storage_adapter:
          putRes.storage_backend === 'r2' ? 'cloudflare_r2' : 'd1_inline_webp',
        storage_backend: putRes.storage_backend,
        media_id: mediaId,
        canonical_id: canonicalId,
        document_id: putRes.document.id,
        r2_key: putRes.document.r2_key,
        url: `/api/media/${encodeURIComponent(canonicalId)}`,
        size_bytes: bytes.byteLength,
      };
      await recordIdempotencyReplay(env.DB, user.uid, idemKey, canonicalId, result);
      return jsonResponse(result);
    });

    router.get('/api/media/:id', async ({ env, params }) => {
      const rawParam = String(params.id || '').trim();
      if (!rawParam) {
        throw new GuardError(404, 'NOT_FOUND', 'Media not found');
      }
      const row = await env.DB.prepare(
        `SELECT r2_key, mime_type, inline_fallback
         FROM canonical_media
         WHERE canonical_id = ? OR media_id = ?
         LIMIT 1`
      )
        .bind(rawParam, rawParam)
        .first<{ r2_key: string; mime_type: string; inline_fallback: string | null }>();

      const docRow = !row
        ? await env.DB.prepare(
            `SELECT r2_key, mime_type, inline_data_b64
             FROM documents
             WHERE kind = 'canonical_media' AND (id = ? OR linked_entity_id = ?) AND deleted_at IS NULL
             LIMIT 1`
          )
            .bind(rawParam, rawParam)
            .first<{ r2_key: string; mime_type: string; inline_data_b64: string | null }>()
        : null;

      const r2Key = row?.r2_key || docRow?.r2_key;
      const mimeType = row?.mime_type || docRow?.mime_type || 'image/webp';
      const inlineB64 = row?.inline_fallback || docRow?.inline_data_b64 || null;
      if (!r2Key) {
        throw new GuardError(404, 'MEDIA_NOT_FOUND', 'Media not found');
      }

      const headers = {
        'Content-Type': mimeType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Access-Control-Allow-Origin': '*',
        'X-Content-Type-Options': 'nosniff',
      };

      if (hasR2Binding(env) && env.VAULT_R2) {
        const obj = await env.VAULT_R2.get(r2Key);
        if (obj && obj.body) {
          return new Response(obj.body as unknown as BodyInit, { status: 200, headers });
        }
      }

      if (inlineB64) {
        return new Response(base64ToBytes(inlineB64) as unknown as BodyInit, {
          status: 200,
          headers,
        });
      }
      throw new GuardError(404, 'MEDIA_BINARY_UNAVAILABLE', 'Media binary unavailable');
    });

    // 2. E2EE Vault Binary Attachments (VAULT_R2 primary, graceful inline fallback)
    router.get('/api/vault/files', async ({ request, env }) => {
      const user = await requireAnySessionUser(request, env);
      const rows = await env.DB.prepare(
        'SELECT file_id, size_bytes, mime_type, created_at FROM encrypted_files WHERE user_id = ? ORDER BY created_at DESC LIMIT 200'
      )
        .bind(user.uid)
        .all<{ file_id: string; size_bytes: number; mime_type: string; created_at: number }>();
      return jsonResponse({ files: rows.results || [] });
    });

    router.put('/api/vault/files/:id', async ({ request, env, params }) => {
      const fileId = String(params.id || '').trim();
      if (!FILE_ID_RE.test(fileId)) {
        throw new GuardError(400, 'INVALID_FILE_ID', 'Invalid encrypted file ID');
      }
      const user = await requireAnySessionUser(request, env);
      if (!request.body) {
        throw new GuardError(400, 'MISSING_BODY', 'Missing binary body');
      }

      const buf = await request.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (bytes.byteLength > MAX_ENCRYPTED_BLOB_WIRE_BYTES || bytes.byteLength < 40) {
        throw new GuardError(
          bytes.byteLength > MAX_ENCRYPTED_BLOB_WIRE_BYTES ? 413 : 400,
          bytes.byteLength > MAX_ENCRYPTED_BLOB_WIRE_BYTES ? 'FILE_TOO_LARGE' : 'INVALID_BLOB',
          bytes.byteLength > MAX_ENCRYPTED_BLOB_WIRE_BYTES
            ? 'Encrypted attachment exceeds 2 MB cap'
            : 'Encrypted attachment is invalid'
        );
      }

      const mimeType = String(request.headers.get('x-file-mime') || 'image/webp').slice(0, 80);
      const nowIso = new Date().toISOString();
      const createdAtSec = Math.floor(Date.now() / 1000);

      const putRes = await putStorageObject({
        env,
        businessId: user.uid,
        kind: 'vault_file',
        bytes,
        mimeType,
        uploadedBy: user.uid,
        linkedEntity: 'encrypted_vault_file',
        linkedEntityId: fileId,
        filename: `${fileId}.enc`,
        documentId: `doc_vf_${fileId}`,
        nowIso,
      });

      const inlineFallback =
        putRes.storage_backend === 'inline' ? bytesToBase64(bytes) : null;
      await env.DB.prepare(
        `INSERT OR REPLACE INTO encrypted_files (
          file_id, user_id, r2_key, content_hash, size_bytes, mime_type,
          inline_fallback, storage_backend, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          fileId,
          user.uid,
          putRes.document.r2_key,
          putRes.document.content_hash,
          bytes.byteLength,
          mimeType,
          inlineFallback,
          putRes.storage_backend,
          createdAtSec
        )
        .run();

      return jsonResponse({
        ok: true,
        storage_backend: putRes.storage_backend,
        file: {
          file_id: fileId,
          size_bytes: bytes.byteLength,
          mime_type: mimeType,
          created_at: createdAtSec,
        },
      });
    });

    router.get('/api/vault/files/:id', async ({ request, env, params }) => {
      const fileId = String(params.id || '').trim();
      if (!FILE_ID_RE.test(fileId)) {
        throw new GuardError(400, 'INVALID_FILE_ID', 'Invalid encrypted file ID');
      }
      const user = await requireAnySessionUser(request, env);
      const meta = await env.DB.prepare(
        'SELECT r2_key, inline_fallback FROM encrypted_files WHERE file_id = ? AND user_id = ? LIMIT 1'
      )
        .bind(fileId, user.uid)
        .first<{ r2_key: string; inline_fallback: string | null }>();
      if (!meta) {
        throw new GuardError(404, 'FILE_NOT_FOUND', 'Encrypted attachment not found');
      }

      const headers = {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      };

      if (hasR2Binding(env) && env.VAULT_R2) {
        const obj = await env.VAULT_R2.get(meta.r2_key);
        if (obj && obj.body) {
          return new Response(obj.body as unknown as BodyInit, { status: 200, headers });
        }
      }
      if (meta.inline_fallback) {
        return new Response(base64ToBytes(meta.inline_fallback) as unknown as BodyInit, {
          status: 200,
          headers,
        });
      }
      throw new GuardError(404, 'FILE_NOT_FOUND', 'Encrypted attachment not found');
    });

    router.delete('/api/vault/files/:id', async ({ request, env, params }) => {
      const fileId = String(params.id || '').trim();
      if (!FILE_ID_RE.test(fileId)) {
        throw new GuardError(400, 'INVALID_FILE_ID', 'Invalid encrypted file ID');
      }
      const user = await requireAnySessionUser(request, env);
      const meta = await env.DB.prepare(
        'SELECT r2_key FROM encrypted_files WHERE file_id = ? AND user_id = ? LIMIT 1'
      )
        .bind(fileId, user.uid)
        .first<{ r2_key: string }>();

      await env.DB.prepare('DELETE FROM encrypted_files WHERE file_id = ? AND user_id = ?')
        .bind(fileId, user.uid)
        .run();

      await deleteStorageObject({
        env,
        businessId: user.uid,
        documentId: `doc_vf_${fileId}`,
      }).catch(async () => {
        if (meta && hasR2Binding(env) && env.VAULT_R2 && typeof env.VAULT_R2.delete === 'function') {
          await env.VAULT_R2.delete(meta.r2_key).catch(() => undefined);
        }
      });
      return jsonResponse({ ok: true });
    });

    // 3. Per-Tenant Storage Quota & Documents API
    router.get('/api/v2/storage/quota', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const { tierId, exempt, rule, usage } = await resolveTenantTierAndQuota({
        db: env.DB,
        businessId,
        forceExempt: ctx.role === 'admin' && businessId === ctx.business_id,
      });
      const evaluation = evaluateStorageQuota({
        tierId,
        rule,
        currentUsedBytes: usage.used_bytes,
        incomingBytes: 0,
        exempt,
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        r2_enabled: hasR2Binding(env),
        inline_fallback_cap_bytes: MAX_INLINE_FALLBACK_BYTES,
        usage,
        quota: evaluation,
        rule,
      });
    });

    router.get('/api/v2/storage/documents', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const kindParam = url.searchParams.get('kind');
      const linkedEntity = url.searchParams.get('linked_entity')?.trim() || '';
      const linkedEntityId = url.searchParams.get('linked_entity_id')?.trim() || '';
      const limit = Math.max(1, Math.min(100, Math.trunc(Number(url.searchParams.get('limit') || 50))));

      let sql = `SELECT id, business_id, branch_id, kind, r2_key, content_hash, mime_type, size,
                        storage_backend, uploaded_by, linked_entity, linked_entity_id, filename,
                        created_at, updated_at, deleted_at
                 FROM documents
                 WHERE business_id = ? AND deleted_at IS NULL`;
      const bindings: unknown[] = [businessId];

      if (kindParam && isValidDocumentKind(kindParam)) {
        sql += ' AND kind = ?';
        bindings.push(kindParam);
      }
      if (linkedEntity) {
        sql += ' AND linked_entity = ?';
        bindings.push(linkedEntity);
      }
      if (linkedEntityId) {
        sql += ' AND linked_entity_id = ?';
        bindings.push(linkedEntityId);
      }
      sql += ' ORDER BY created_at DESC LIMIT ?';
      bindings.push(limit);

      const rows = await env.DB.prepare(sql)
        .bind(...bindings)
        .all<StoredDocumentRow>();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        r2_enabled: hasR2Binding(env),
        documents: (rows.results || []).map(toPublicDocument),
      });
    });

    router.post('/api/v2/storage/documents', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.write');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertValidBranch(ctx, String(body.branch_id || 'main'));

      const idemKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const rawKind = body.kind || 'uploaded_document';
      const kind: DocumentKind = isValidDocumentKind(rawKind)
        ? rawKind
        : (() => {
            throw new GuardError(400, 'INVALID_DOCUMENT_KIND', 'Unsupported document kind.');
          })();

      const { bytes, mimeType } = decodePayloadBytes(body);
      const putRes = await putStorageObject({
        env,
        businessId,
        branchId,
        kind,
        bytes,
        mimeType,
        uploadedBy: ctx.staff_id || ctx.uid,
        linkedEntity: String(body.linked_entity || 'general'),
        linkedEntityId:
          typeof body.linked_entity_id === 'string' ? body.linked_entity_id : null,
        filename: typeof body.filename === 'string' ? body.filename : null,
        exempt: ctx.role === 'admin' && businessId === ctx.business_id,
      });

      const signed = await createSignedStorageUrl({
        env,
        origin: url.origin,
        document: putRes.document,
        expiresInSec: body.expires_in_sec as number | undefined,
      });

      const response = {
        ok: true,
        deduplicated: putRes.deduplicated,
        storage_backend: putRes.storage_backend,
        document: putRes.document,
        signed_url: signed.url,
        signed_expires_at: signed.exp,
        quota: putRes.quota,
      };
      await recordIdempotencyReplay(
        env.DB,
        businessId,
        idemKey,
        putRes.document.id,
        response
      );
      return jsonResponse(response);
    });

    // 4. POS Receipts & Receipt Batches in R2/Documents
    router.post('/api/v2/storage/receipts', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertValidBranch(ctx, String(body.branch_id || 'main'));

      const idemKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const receiptId = String(body.receipt_id || body.batch_id || '').trim().slice(0, 96);
      if (!receiptId) {
        throw new GuardError(400, 'MISSING_RECEIPT_ID', 'receipt_id or batch_id is required.');
      }

      const { bytes, mimeType } = decodePayloadBytes(body);
      const putRes = await putStorageObject({
        env,
        businessId,
        branchId,
        kind: 'receipt',
        bytes,
        mimeType,
        uploadedBy: ctx.staff_id || ctx.uid,
        linkedEntity: body.batch_id ? 'pos_receipt_batch' : 'pos_receipt',
        linkedEntityId: receiptId,
        filename:
          typeof body.filename === 'string' && body.filename.trim()
            ? body.filename.trim()
            : `receipt_${receiptId}.${mimeType.includes('pdf') ? 'pdf' : 'json'}`,
        exempt: ctx.role === 'admin' && businessId === ctx.business_id,
      });

      if (typeof body.batch_id === 'string' && body.batch_id.trim()) {
        await env.DB.prepare(
          `UPDATE pos_receipt_batches
           SET r2_key = ?, document_id = ?
           WHERE batch_id = ? AND uid = ?`
        )
          .bind(
            putRes.document.r2_key,
            putRes.document.id,
            body.batch_id.trim(),
            businessId
          )
          .run()
          .catch(() => undefined);
      }

      const signed = await createSignedStorageUrl({
        env,
        origin: url.origin,
        document: putRes.document,
      });

      const response = {
        ok: true,
        receipt_id: receiptId,
        deduplicated: putRes.deduplicated,
        storage_backend: putRes.storage_backend,
        document: putRes.document,
        signed_url: signed.url,
        quota: putRes.quota,
      };
      await recordIdempotencyReplay(env.DB, businessId, idemKey, receiptId, response);
      return jsonResponse(response);
    });

    router.get('/api/v2/storage/receipts/:batchId', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const batchId = String(params.batchId || '').trim();
      if (!batchId) {
        throw new GuardError(400, 'MISSING_BATCH_ID', 'batchId is required.');
      }

      const batchRow = await env.DB.prepare(
        `SELECT batch_id, r2_key, document_id, items_gz
         FROM pos_receipt_batches
         WHERE batch_id = ? AND uid = ?
         LIMIT 1`
      )
        .bind(batchId, businessId)
        .first<{
          batch_id: string;
          r2_key: string | null;
          document_id: string | null;
          items_gz: ArrayBuffer | Uint8Array | null;
        }>()
        .catch(() => null);

      if (batchRow?.document_id) {
        const res = await getStorageObject({
          env,
          businessId,
          documentId: batchRow.document_id,
        });
        return new Response(res.body as unknown as BodyInit, {
          status: 200,
          headers: {
            'Content-Type': res.document.mime_type || 'application/json',
            'Cache-Control': 'private, max-age=300',
            'X-Content-Type-Options': 'nosniff',
            'X-Maze-Storage-Backend': res.storage_backend,
          },
        });
      }

      if (batchRow?.r2_key && hasR2Binding(env) && env.VAULT_R2) {
        const obj = await env.VAULT_R2.get(batchRow.r2_key);
        if (obj && obj.body) {
          return new Response(obj.body as unknown as BodyInit, {
            status: 200,
            headers: {
              'Content-Type': obj.httpMetadata?.contentType || 'application/json',
              'Cache-Control': 'private, max-age=300',
              'X-Content-Type-Options': 'nosniff',
              'X-Maze-Storage-Backend': 'r2',
            },
          });
        }
      }

      if (batchRow?.items_gz) {
        return new Response(batchRow.items_gz as unknown as BodyInit, {
          status: 200,
          headers: {
            'Content-Type': 'application/gzip',
            'Cache-Control': 'private, max-age=300',
            'X-Content-Type-Options': 'nosniff',
            'X-Maze-Storage-Backend': 'inline',
          },
        });
      }

      const doc = await env.DB.prepare(
        `SELECT id FROM documents
         WHERE business_id = ? AND kind = 'receipt' AND linked_entity_id = ? AND deleted_at IS NULL
         ORDER BY created_at DESC
         LIMIT 1`
      )
        .bind(businessId, batchId)
        .first<{ id: string }>();

      if (!doc) {
        throw new GuardError(404, 'RECEIPT_NOT_FOUND', 'Receipt not found.');
      }

      const res = await getStorageObject({ env, businessId, documentId: doc.id });
      return new Response(res.body as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': res.document.mime_type || 'application/json',
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff',
          'X-Maze-Storage-Backend': res.storage_backend,
        },
      });
    });

    // 5. Report Exports in R2/Documents
    router.post('/api/v2/storage/reports/export', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertValidBranch(ctx, String(body.branch_id || 'main'));

      const idemKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const reportType = String(body.report_type || 'z_report').trim().slice(0, 64) || 'z_report';
      const periodYm = String(body.period_ym || new Date().toISOString().slice(0, 7)).slice(0, 16);
      const { bytes, mimeType } = decodePayloadBytes(body);

      const putRes = await putStorageObject({
        env,
        businessId,
        branchId,
        kind: 'report_export',
        bytes,
        mimeType,
        uploadedBy: ctx.staff_id || ctx.uid,
        linkedEntity: 'report_export',
        linkedEntityId: `${reportType}:${periodYm}`,
        filename:
          typeof body.filename === 'string' && body.filename.trim()
            ? body.filename.trim()
            : `${reportType}_${periodYm}.csv`,
        exempt: ctx.role === 'admin' && businessId === ctx.business_id,
      });

      const signed = await createSignedStorageUrl({
        env,
        origin: url.origin,
        document: putRes.document,
        expiresInSec: body.expires_in_sec as number | undefined,
      });

      const response = {
        ok: true,
        report_type: reportType,
        period_ym: periodYm,
        deduplicated: putRes.deduplicated,
        storage_backend: putRes.storage_backend,
        document: putRes.document,
        signed_url: signed.url,
        signed_expires_at: signed.exp,
        quota: putRes.quota,
      };
      await recordIdempotencyReplay(
        env.DB,
        businessId,
        idemKey,
        putRes.document.id,
        response
      );
      return jsonResponse(response);
    });

    // 6. Document Download, Soft-Delete & Signed URL Mint/Serve
    router.get('/api/v2/storage/documents/:id', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const docId = String(params.id || '').trim();
      if (!docId) {
        throw new GuardError(400, 'MISSING_DOCUMENT_ID', 'Document id is required.');
      }

      const res = await getStorageObject({ env, businessId, documentId: docId });
      return new Response(res.body as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': res.document.mime_type || 'application/octet-stream',
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff',
          'X-Maze-Storage-Backend': res.storage_backend,
          'X-Maze-Content-Hash': res.document.content_hash,
        },
      });
    });

    router.delete('/api/v2/storage/documents/:id', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.write');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(
        ctx,
        body.business_id || url.searchParams.get('business_id')
      );
      const docId = String(params.id || '').trim();
      if (!docId) {
        throw new GuardError(400, 'MISSING_DOCUMENT_ID', 'Document id is required.');
      }

      const idemKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const result = await deleteStorageObject({ env, businessId, documentId: docId });
      await recordIdempotencyReplay(env.DB, businessId, idemKey, docId, result);
      return jsonResponse(result);
    });

    router.post('/api/v2/storage/documents/:id/signed-url', async ({ request, env, url, params }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.read');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const docId = String(params.id || '').trim();
      if (!docId) {
        throw new GuardError(400, 'MISSING_DOCUMENT_ID', 'Document id is required.');
      }

      const row = await env.DB.prepare(
        `SELECT * FROM documents
         WHERE id = ? AND business_id = ? AND deleted_at IS NULL
         LIMIT 1`
      )
        .bind(docId, businessId)
        .first<StoredDocumentRow>();
      if (!row) {
        throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
      }

      const signed = await createSignedStorageUrl({
        env,
        origin: url.origin,
        document: toPublicDocument(row),
        expiresInSec: clampSignedUrlTtlSeconds(body.expires_in_sec),
      });

      return jsonResponse({
        ok: true,
        business_id: businessId,
        document_id: row.id,
        r2_key: row.r2_key,
        content_hash: row.content_hash,
        signed_url: signed.url,
        exp: signed.exp,
        ttl_sec: signed.ttl_sec,
      });
    });

    router.get('/api/v2/storage/signed/:id', async ({ env, url, params }) => {
      const docId = String(params.id || '').trim();
      const businessId = String(url.searchParams.get('biz') || '').trim();
      const expSec = Number.parseInt(String(url.searchParams.get('exp') || '0'), 10);
      const sig = String(url.searchParams.get('sig') || '').trim();
      if (!docId || !businessId || !sig || !Number.isFinite(expSec)) {
        throw new GuardError(403, 'INVALID_SIGNED_URL', 'Invalid or expired signed URL.');
      }

      const row = await env.DB.prepare(
        `SELECT * FROM documents
         WHERE id = ? AND business_id = ? AND deleted_at IS NULL
         LIMIT 1`
      )
        .bind(docId, businessId)
        .first<StoredDocumentRow>();
      if (!row) {
        throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
      }

      const valid = await verifySignedStorageUrl({
        env,
        document: toPublicDocument(row),
        businessId,
        expSec,
        sig,
      });
      if (!valid) {
        throw new GuardError(403, 'INVALID_SIGNED_URL', 'Signed URL expired or invalid.');
      }

      const res = await getStorageObject({ env, businessId, documentId: docId });
      return new Response(res.body as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': res.document.mime_type || 'application/octet-stream',
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff',
          'X-Maze-Storage-Backend': res.storage_backend,
        },
      });
    });

    // 7. Storage Overage Ledger Posting (integer minor units + effective-dated tax + erpAccounting)
    router.post('/api/v2/storage/overage/post', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'ledger.post');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = assertValidBranch(ctx, String(body.branch_id || 'main'));

      const idemKey = extractIdempotencyKey(request, body);
      if (!idemKey) {
        throw new GuardError(
          400,
          'MISSING_IDEMPOTENCY_KEY',
          'Idempotency-Key header or idempotency_key field is required.'
        );
      }
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const overageBytes = Math.max(0, Math.trunc(Number(body.overage_bytes || 0)));
      const entryDate =
        typeof body.entry_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(body.entry_date)
          ? body.entry_date.slice(0, 10)
          : new Date().toISOString().slice(0, 10);
      const referenceId =
        typeof body.reference_id === 'string' && body.reference_id.trim()
          ? body.reference_id.trim().slice(0, 64)
          : idemKey;

      const posted = await postStorageOverageCharge({
        db: env.DB,
        businessId,
        branchId,
        legalEntityId: ctx.branch_legal_entity_map[branchId] || ctx.legal_entity_id,
        overageBytes,
        referenceId,
        entryDate,
        createdBy: ctx.staff_id || ctx.uid,
      });

      const response = {
        ok: true,
        business_id: businessId,
        calculation: posted.calculation,
        journal_id: posted.journal?.id || null,
      };
      await recordIdempotencyReplay(env.DB, businessId, idemKey, referenceId, response);
      return jsonResponse(response);
    });

    // 8. Small-Batch Migration Utility: Inline Images -> VAULT_R2
    router.post('/api/v2/storage/migrate-inline', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'migration.write');
      const body = await readJsonBody(request);
      const includeAllTenants = ctx.role === 'admin' && body.all_tenants === true;
      const businessId = resolveBusinessId(ctx, body.business_id);

      const idemKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idemKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const result = await migrateInlineImagesBatch({
        env,
        businessId,
        includeAllTenants,
        batchSize: typeof body.batch_size === 'number' ? body.batch_size : 10,
      });

      await recordIdempotencyReplay(env.DB, businessId, idemKey, 'migrate_inline', result);
      return jsonResponse(result);
    });

    router.get('/api/v2/storage/migrate-inline/status', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'migration.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const scopeId =
        ctx.role === 'admin' && url.searchParams.get('all_tenants') === 'true'
          ? '*'
          : businessId;

      const progress = await env.DB.prepare(
        'SELECT * FROM storage_migration_progress WHERE scope_id = ? LIMIT 1'
      )
        .bind(scopeId)
        .first();

      return jsonResponse({
        ok: true,
        business_id: businessId,
        r2_enabled: hasR2Binding(env),
        progress: progress || null,
      });
    });
  },
};
