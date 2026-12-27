import {
  base64ToBytes,
  buildContentHashR2Key,
  bytesToBase64,
  isValidDocumentKind,
  MAX_INLINE_FALLBACK_BYTES,
  sanitizeMimeType,
  sha256HexBytes,
} from '../../../src/shared/storage/service.ts';
import type { DocumentKind } from '../../../src/shared/storage/types.ts';
import type { Env } from '../../index.ts';
import {
  GuardError,
  jsonResponse,
  requireAccountOwner,
  requireBusiness,
  requirePermission,
  requireSessionIdentity,
  resolveConsolidatedOrBranchScope,
  resolveTenantBranchId,
  resolveTenantBusinessId,
  type BusinessContext,
  type SessionIdentity,
} from '../_shared/guards.ts';
import type { WorkerModule } from '../registry.ts';
import { hasR2Binding, WorkerStorageService } from './service.ts';

const FILE_ID_RE = /^[A-Za-z0-9_-]{12,64}$/;
const MAX_ENCRYPTED_BLOB_WIRE_BYTES = 2 * 1024 * 1024 + 4096;
const IDEMPOTENCY_TTL_SEC = 86_400;

async function requireAnySession(request: Request, env: Env): Promise<SessionIdentity> {
  return requireSessionIdentity(request, env);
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

function resolveBusinessId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBusinessId(ctx, requested);
}

function resolveBranchId(ctx: BusinessContext, requested: unknown): string {
  return resolveTenantBranchId(ctx, requested);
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
      ) VALUES (?, ?, ?, ?, 'applied', ?, ?, ?)
      ON CONFLICT(business_id, idempotency_key) DO UPDATE SET
        status = excluded.status,
        result_json = excluded.result_json,
        expires_at = excluded.expires_at`
    )
    .bind(
      businessId,
      idempotencyKey,
      'documents',
      rowKey,
      JSON.stringify(result),
      nowIso,
      expiresAt
    )
    .run()
    .catch(() => undefined);
}

function decodeDocumentPayload(body: Record<string, unknown>): {
  bytes: Uint8Array;
  mimeType: string;
} {
  if (typeof body.data_url === 'string' && body.data_url.trim()) {
    const m = body.data_url.trim().match(/^data:([a-z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)$/i);
    if (!m) {
      throw new GuardError(400, 'INVALID_DATA_URL', 'data_url must be a valid base64 data URL.');
    }
    return {
      bytes: base64ToBytes(m[2]),
      mimeType: sanitizeMimeType(m[1]),
    };
  }
  if (typeof body.content_base64 === 'string' && body.content_base64.trim()) {
    return {
      bytes: base64ToBytes(body.content_base64.trim()),
      mimeType: sanitizeMimeType(body.mime_type || 'application/octet-stream'),
    };
  }
  if (typeof body.text_content === 'string') {
    return {
      bytes: new TextEncoder().encode(body.text_content),
      mimeType: sanitizeMimeType(body.mime_type || 'text/plain'),
    };
  }
  if (body.json_content !== undefined) {
    return {
      bytes: new TextEncoder().encode(JSON.stringify(body.json_content)),
      mimeType: 'application/json',
    };
  }
  throw new GuardError(
    400,
    'MISSING_CONTENT',
    'Provide data_url, content_base64, text_content, or json_content.'
  );
}

function makeBinaryResponse(
  stream: ReadableStream<Uint8Array> | null,
  bytes: Uint8Array | null,
  mimeType: string,
  extraHeaders: Record<string, string> = {}
): Response {
  const payload = stream ? (stream as unknown as BodyInit) : (bytes as unknown as BodyInit);
  return new Response(payload, {
    status: 200,
    headers: {
      'Content-Type': mimeType || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export const storageModule: WorkerModule = {
  name: 'storage',
  register(router) {
    // 1. E2EE Vault Binary Attachments (/api/vault/files) — R2 with graceful D1 inline fallback
    router.get('/api/vault/files', async ({ request, env }) => {
      const user = await requireAnySession(request, env);
      await requireAccountOwner(request, env, user);
      const rows = await env.DB.prepare(
        'SELECT file_id, size_bytes, mime_type, created_at FROM encrypted_files WHERE user_id = ? ORDER BY created_at DESC LIMIT 200'
      )
        .bind(user.uid)
        .all<{ file_id: string; size_bytes: number; mime_type: string; created_at: number }>();
      return jsonResponse({
        files: rows.results || [],
        r2_enabled: hasR2Binding(env),
      });
    });

    router.put('/api/vault/files/:fileId', async ({ request, env, params }) => {
      const fileId = String(params.fileId || '').trim();
      if (!FILE_ID_RE.test(fileId)) {
        throw new GuardError(400, 'INVALID_FILE_ID', 'Invalid encrypted file ID');
      }
      const user = await requireAnySession(request, env);
      await requireAccountOwner(request, env, user);
      const existingFile = await env.DB.prepare(
        'SELECT user_id, r2_key FROM encrypted_files WHERE file_id = ? LIMIT 1'
      )
        .bind(fileId)
        .first<{ user_id: string; r2_key: string }>();
      if (existingFile && existingFile.user_id !== user.uid) {
        throw new GuardError(404, 'FILE_NOT_FOUND', 'Encrypted attachment not found');
      }
      const contentLenHdr = request.headers.get('content-length');
      const contentLen = contentLenHdr ? Number.parseInt(contentLenHdr, 10) : null;
      if (
        contentLen !== null &&
        (!Number.isFinite(contentLen) || contentLen > MAX_ENCRYPTED_BLOB_WIRE_BYTES)
      ) {
        throw new GuardError(413, 'FILE_TOO_LARGE', 'Encrypted attachment exceeds 2 MB cap');
      }
      if (!request.body) {
        throw new GuardError(400, 'MISSING_BODY', 'Missing binary body');
      }

      const rawBuf = new Uint8Array(await request.arrayBuffer());
      if (rawBuf.byteLength > MAX_ENCRYPTED_BLOB_WIRE_BYTES) {
        throw new GuardError(413, 'FILE_TOO_LARGE', 'Encrypted attachment exceeds 2 MB cap');
      }
      if (rawBuf.byteLength < 40) {
        throw new GuardError(400, 'FILE_TOO_SMALL', 'Encrypted attachment is too small');
      }

      const mimeType = sanitizeMimeType(request.headers.get('x-file-mime') || 'image/webp');
      const contentHash = await sha256HexBytes(rawBuf);
      const r2Key = buildContentHashR2Key({
        businessId: user.uid,
        kind: 'vault_file',
        contentHash,
        mimeType: 'application/octet-stream',
      });
      const createdAtSec = Math.floor(Date.now() / 1000);
      const storage = new WorkerStorageService(env);

      let backend: 'r2' | 'inline_d1' = 'inline_d1';
      let inlineFallback: string | null = null;
      let linkedDocumentId: string | null = null;

      if (user.role === 'vendor' || user.admin) {
        const stored = await storage.put({
          businessId: user.uid,
          branchId: 'main',
          kind: 'vault_file',
          bytes: rawBuf,
          mimeType,
          uploadedBy: user.uid,
          linkedEntity: `vault:${fileId}`,
          filename: `${fileId}.enc`,
          r2KeyOverride: r2Key,
        });
        backend = stored.storage_backend;
        linkedDocumentId = stored.document.id;
        if (backend === 'inline_d1') {
          inlineFallback = bytesToBase64(rawBuf);
        }
      } else if (hasR2Binding(env)) {
        await env.VAULT_R2!.put(r2Key, rawBuf, {
          httpMetadata: { contentType: 'application/octet-stream' },
        });
        backend = 'r2';
      } else {
        if (rawBuf.byteLength > MAX_INLINE_FALLBACK_BYTES) {
          throw new GuardError(
            413,
            'INLINE_FALLBACK_LIMIT',
            'VAULT_R2 is absent; inline vault fallback supports attachments up to 950 KB.'
          );
        }
        backend = 'inline_d1';
        inlineFallback = bytesToBase64(rawBuf);
      }

      const upsert = await env.DB.prepare(
        `INSERT INTO encrypted_files (
          file_id, user_id, r2_key, size_bytes, mime_type, created_at, inline_fallback, storage_backend
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(file_id) DO UPDATE SET
          r2_key = excluded.r2_key,
          size_bytes = excluded.size_bytes,
          mime_type = excluded.mime_type,
          created_at = excluded.created_at,
          inline_fallback = excluded.inline_fallback,
          storage_backend = excluded.storage_backend
        WHERE encrypted_files.user_id = excluded.user_id`
      )
        .bind(fileId, user.uid, r2Key, rawBuf.byteLength, mimeType, createdAtSec, inlineFallback, backend)
        .run();
      if (Number(upsert.meta?.changes || 0) === 0) {
        if (linkedDocumentId) {
          await storage.delete({ businessId: user.uid, documentId: linkedDocumentId }).catch(() => undefined);
        } else if (backend === 'r2' && hasR2Binding(env)) {
          await env.VAULT_R2!.delete(r2Key).catch(() => undefined);
        }
        throw new GuardError(404, 'FILE_NOT_FOUND', 'Encrypted attachment not found');
      }
      if (existingFile && existingFile.r2_key !== r2Key && hasR2Binding(env)) {
        await env.VAULT_R2!.delete(existingFile.r2_key).catch(() => undefined);
      }

      return jsonResponse({
        ok: true,
        storage_backend: backend,
        file: {
          file_id: fileId,
          size_bytes: rawBuf.byteLength,
          mime_type: mimeType,
          created_at: createdAtSec,
        },
      });
    });

    router.get('/api/vault/files/:fileId', async ({ request, env, params }) => {
      const fileId = String(params.fileId || '').trim();
      if (!FILE_ID_RE.test(fileId)) {
        throw new GuardError(400, 'INVALID_FILE_ID', 'Invalid encrypted file ID');
      }
      const user = await requireAnySession(request, env);
      await requireAccountOwner(request, env, user);
      const meta = await env.DB.prepare(
        'SELECT r2_key, inline_fallback FROM encrypted_files WHERE file_id = ? AND user_id = ? LIMIT 1'
      )
        .bind(fileId, user.uid)
        .first<{ r2_key: string; inline_fallback: string | null }>();

      if (!meta) {
        throw new GuardError(404, 'FILE_NOT_FOUND', 'Encrypted attachment not found');
      }

      if (hasR2Binding(env)) {
        const obj = await env.VAULT_R2!.get(meta.r2_key);
        if (obj && obj.body) {
          return makeBinaryResponse(obj.body, null, 'application/octet-stream', {
            'Cache-Control': 'private, max-age=31536000, immutable',
          });
        }
      }

      if (meta.inline_fallback) {
        return makeBinaryResponse(
          null,
          base64ToBytes(meta.inline_fallback),
          'application/octet-stream',
          { 'Cache-Control': 'private, max-age=31536000, immutable' }
        );
      }

      throw new GuardError(404, 'FILE_UNAVAILABLE', 'Encrypted attachment not found');
    });

    router.delete('/api/vault/files/:fileId', async ({ request, env, params }) => {
      const fileId = String(params.fileId || '').trim();
      if (!FILE_ID_RE.test(fileId)) {
        throw new GuardError(400, 'INVALID_FILE_ID', 'Invalid encrypted file ID');
      }
      const user = await requireAnySession(request, env);
      await requireAccountOwner(request, env, user);
      const meta = await env.DB.prepare(
        'SELECT r2_key FROM encrypted_files WHERE file_id = ? AND user_id = ? LIMIT 1'
      )
        .bind(fileId, user.uid)
        .first<{ r2_key: string }>();

      if (meta && hasR2Binding(env)) {
        await env.VAULT_R2!.delete(meta.r2_key).catch(() => undefined);
      }
      await env.DB.prepare('DELETE FROM encrypted_files WHERE file_id = ? AND user_id = ?')
        .bind(fileId, user.uid)
        .run();

      if (user.role === 'vendor' || user.admin) {
        const linked = await env.DB.prepare(
          'SELECT id FROM documents WHERE business_id = ? AND linked_entity = ? LIMIT 1'
        )
          .bind(user.uid, `vault:${fileId}`)
          .first<{ id: string }>()
          .catch(() => null);
        if (linked) {
          const storage = new WorkerStorageService(env);
          await storage.delete({ businessId: user.uid, documentId: linked.id }).catch(() => undefined);
        }
      }

      return jsonResponse({ ok: true });
    });

    // 2. Canonical Media (/api/media/upload & /api/media/:id) — unified StorageService + graceful R2/inline fallback
    router.post('/api/media/upload', async ({ request, env }) => {
      const user = await requireAnySession(request, env);
      const body = await readJsonBody(request);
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

      const existingByHash = await env.DB.prepare(
        'SELECT media_id, canonical_id, content_hash, r2_key, mime_type, size_bytes, storage_backend FROM canonical_media WHERE content_hash = ? LIMIT 1'
      )
        .bind(contentHash)
        .first<{
          media_id: string;
          canonical_id: string;
          content_hash: string;
          r2_key: string;
          mime_type: string;
          size_bytes: number;
          storage_backend?: string;
        }>();

      const r2Active = hasR2Binding(env);
      if (existingByHash) {
        return jsonResponse({
          ok: true,
          deduplicated: true,
          storage_adapter: existingByHash.storage_backend === 'r2' || r2Active ? 'cloudflare_r2' : 'd1_inline_webp',
          media_id: existingByHash.media_id,
          canonical_id: existingByHash.canonical_id,
          url: `/api/media/${encodeURIComponent(existingByHash.canonical_id)}`,
          size_bytes: existingByHash.size_bytes,
        });
      }

      const businessScope = user.role === 'vendor' || user.admin ? user.uid : 'platform';
      const existingByCanonical = await env.DB.prepare(
        'SELECT uploaded_by, business_id, content_hash FROM canonical_media WHERE canonical_id = ? LIMIT 1'
      )
        .bind(canonicalId)
        .first<{ uploaded_by: string; business_id: string | null; content_hash: string }>();
      if (existingByCanonical && existingByCanonical.uploaded_by !== user.uid) {
        throw new GuardError(409, 'MEDIA_ID_CONFLICT', 'This canonical media ID is already owned by another account.');
      }
      const r2Key = buildContentHashR2Key({
        businessId: businessScope,
        kind: 'canonical_media',
        contentHash,
        mimeType,
      });

      let usedAdapter: 'cloudflare_r2' | 'd1_inline_webp' = 'd1_inline_webp';
      let inlineFallback: string | null = null;
      let docId: string | null = null;

      if (user.role === 'vendor' || user.admin) {
        const storage = new WorkerStorageService(env);
        const stored = await storage.put({
          businessId: user.uid,
          branchId: 'main',
          kind: 'canonical_media',
          bytes,
          mimeType,
          uploadedBy: user.uid,
          linkedEntity: `canonical:${canonicalId}`,
          filename: `${canonicalId}.webp`,
          r2KeyOverride: r2Key,
        });
        docId = stored.document.id;
        usedAdapter = stored.storage_backend === 'r2' ? 'cloudflare_r2' : 'd1_inline_webp';
        inlineFallback = stored.storage_backend === 'inline_d1' ? m[2] : null;
      } else if (r2Active) {
        await env.VAULT_R2!.put(r2Key, bytes, { httpMetadata: { contentType: mimeType } });
        usedAdapter = 'cloudflare_r2';
      } else {
        inlineFallback = m[2];
        usedAdapter = 'd1_inline_webp';
      }

      const mediaId = `med_${contentHash.slice(0, 12)}`;
      const nowIso = new Date().toISOString();
      const mediaWrite = await env.DB.prepare(
        `INSERT INTO canonical_media (
          media_id, canonical_id, content_hash, r2_key, mime_type, width, height,
          size_bytes, inline_fallback, uploaded_by, created_at, business_id, storage_backend
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(canonical_id) DO UPDATE SET
          media_id = excluded.media_id,
          content_hash = excluded.content_hash,
          r2_key = excluded.r2_key,
          mime_type = excluded.mime_type,
          width = excluded.width,
          height = excluded.height,
          size_bytes = excluded.size_bytes,
          inline_fallback = excluded.inline_fallback,
          created_at = excluded.created_at,
          business_id = excluded.business_id,
          storage_backend = excluded.storage_backend
        WHERE canonical_media.uploaded_by = excluded.uploaded_by
          AND COALESCE(canonical_media.business_id, '') = COALESCE(excluded.business_id, '')`
      )
        .bind(
          mediaId,
          canonicalId,
          contentHash,
          r2Key,
          mimeType,
          Math.max(0, Math.round(Number(body.width || 0))),
          Math.max(0, Math.round(Number(body.height || 0))),
          bytes.byteLength,
          inlineFallback,
          user.uid,
          nowIso,
          user.role === 'vendor' || user.admin ? user.uid : null,
          usedAdapter === 'cloudflare_r2' ? 'r2' : 'inline_d1'
        )
        .run();
      if (Number(mediaWrite.meta?.changes || 0) === 0) {
        if (docId) {
          await new WorkerStorageService(env).delete({ businessId: user.uid, documentId: docId }).catch(() => undefined);
        } else if (usedAdapter === 'cloudflare_r2' && r2Active) {
          await env.VAULT_R2!.delete(r2Key).catch(() => undefined);
        }
        throw new GuardError(409, 'MEDIA_ID_CONFLICT', 'This canonical media ID is already owned by another account.');
      }

      return jsonResponse({
        ok: true,
        deduplicated: false,
        storage_adapter: usedAdapter,
        media_id: mediaId,
        document_id: docId,
        canonical_id: canonicalId,
        url: `/api/media/${encodeURIComponent(canonicalId)}`,
        size_bytes: bytes.byteLength,
      });
    });

    router.get('/api/media/:id', async ({ env, params }) => {
      const rawParam = String(params.id || '').trim();
      if (!rawParam) {
        throw new GuardError(404, 'MEDIA_NOT_FOUND', 'Media not found');
      }
      const row = await env.DB.prepare(
        'SELECT r2_key, mime_type, inline_fallback FROM canonical_media WHERE canonical_id = ? OR media_id = ? LIMIT 1'
      )
        .bind(rawParam, rawParam)
        .first<{ r2_key: string; mime_type: string; inline_fallback: string | null }>();

      if (!row) {
        throw new GuardError(404, 'MEDIA_NOT_FOUND', 'Media not found');
      }

      const headers = {
        'Cache-Control': 'public, max-age=31536000, immutable',
        'Access-Control-Allow-Origin': '*',
      };
      if (hasR2Binding(env)) {
        const obj = await env.VAULT_R2!.get(row.r2_key);
        if (obj && obj.body) {
          return makeBinaryResponse(obj.body, null, row.mime_type || 'image/webp', headers);
        }
      }
      if (row.inline_fallback) {
        return makeBinaryResponse(
          null,
          base64ToBytes(row.inline_fallback),
          row.mime_type || 'image/webp',
          headers
        );
      }
      throw new GuardError(404, 'MEDIA_UNAVAILABLE', 'Media binary unavailable');
    });

    // 3. Tenant-Scoped Storage, Documents, Receipts, Report Exports, Signed URLs & Migration (/api/v2/storage/*)
    router.get('/api/v2/storage/quota', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const storage = new WorkerStorageService(env);
      const quota = await storage.getQuotaSummary(businessId);
      return jsonResponse({ ok: true, quota });
    });

    router.get('/api/v2/storage/documents', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const branchScope = resolveConsolidatedOrBranchScope(ctx, url.searchParams.get('branch_id'));
      requirePermission(ctx, 'sync.read', branchScope === '__consolidated__' ? undefined : branchScope);
      const rawKind = url.searchParams.get('kind');
      const kind: DocumentKind | undefined = isValidDocumentKind(rawKind) ? rawKind : undefined;
      const linkedEntity = url.searchParams.get('linked_entity')?.trim() || undefined;
      const branchId = branchScope === '__consolidated__' ? undefined : branchScope;
      const limit = Number(url.searchParams.get('limit') || 50);

      const storage = new WorkerStorageService(env);
      const [documents, quota] = await Promise.all([
        storage.list({ businessId, kind, linkedEntity, branchId, limit }),
        storage.getQuotaSummary(businessId),
      ]);
      return jsonResponse({
        ok: true,
        business_id: businessId,
        documents,
        quota,
      });
    });

    router.post('/api/v2/storage/documents', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.write');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);

      const rawIdempotencyKey = extractIdempotencyKey(request, body);
      const idempotencyKey = rawIdempotencyKey ? `${branchId}:${rawIdempotencyKey}` : '';
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const rawKind = body.kind || 'uploaded_document';
      if (!isValidDocumentKind(rawKind)) {
        throw new GuardError(400, 'INVALID_KIND', 'Unsupported document kind.');
      }

      const { bytes, mimeType } = decodeDocumentPayload(body);
      const storage = new WorkerStorageService(env);
      const stored = await storage.put({
        businessId,
        branchId,
        kind: rawKind,
        bytes,
        mimeType: body.mime_type ? sanitizeMimeType(body.mime_type) : mimeType,
        uploadedBy: ctx.staff_id || ctx.uid,
        linkedEntity: typeof body.linked_entity === 'string' ? body.linked_entity : null,
        filename: typeof body.filename === 'string' ? body.filename : null,
      });

      const signed = await storage.createSignedUrl({
        baseUrl: url.origin,
        businessId,
        documentId: stored.document.id,
        expiresInSec: Number(body.expires_in_sec || 300),
      });

      const responsePayload = {
        ok: true,
        deduplicated: stored.deduplicated,
        storage_backend: stored.storage_backend,
        document: stored.document,
        signed_url: signed.url,
        signed_expires_at: signed.expires_at,
      };
      await recordIdempotencyReplay(
        env.DB,
        businessId,
        idempotencyKey,
        stored.document.id,
        responsePayload
      );
      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/storage/receipts/archive', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sales.create');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const saleId = typeof body.sale_id === 'string' ? body.sale_id.trim().slice(0, 96) : '';
      if (!saleId) {
        throw new GuardError(400, 'MISSING_SALE_ID', 'sale_id is required to archive a receipt.');
      }

      const rawIdempotencyKey = extractIdempotencyKey(request, body);
      const idempotencyKey = rawIdempotencyKey ? `${branchId}:${rawIdempotencyKey}` : '';
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const sale = await env.DB.prepare(
        `SELECT id FROM vendor_sales
         WHERE business_id = ? AND branch_id = ? AND id = ? AND deleted_at IS NULL
         LIMIT 1`
      )
        .bind(businessId, branchId, saleId)
        .first<{ id: string }>();
      if (!sale) {
        throw new GuardError(404, 'SALE_NOT_FOUND', 'Receipt sale does not belong to this business and branch.');
      }

      const { bytes, mimeType } = decodeDocumentPayload(body);
      const storage = new WorkerStorageService(env);
      const stored = await storage.put({
        businessId,
        branchId,
        kind: 'receipt',
        bytes,
        mimeType: body.mime_type ? sanitizeMimeType(body.mime_type) : mimeType,
        uploadedBy: ctx.staff_id || ctx.uid,
        linkedEntity: saleId,
        filename: typeof body.filename === 'string' ? body.filename : `receipt_${saleId}`,
      });

      const signed = await storage.createSignedUrl({
        baseUrl: url.origin,
        businessId,
        documentId: stored.document.id,
        expiresInSec: Number(body.expires_in_sec || 600),
      });

      const responsePayload = {
        ok: true,
        deduplicated: stored.deduplicated,
        storage_backend: stored.storage_backend,
        document: stored.document,
        signed_url: signed.url,
        signed_expires_at: signed.expires_at,
      };
      await recordIdempotencyReplay(
        env.DB,
        businessId,
        idempotencyKey,
        stored.document.id,
        responsePayload
      );
      return jsonResponse(responsePayload);
    });

    router.post('/api/v2/storage/reports/export', async ({ request, env, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'reports.view');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const branchId = resolveBranchId(ctx, body.branch_id);
      const reportType =
        typeof body.report_type === 'string' && body.report_type.trim()
          ? body.report_type.trim().slice(0, 64)
          : 'erp_export';
      const periodYm =
        typeof body.period_ym === 'string' && body.period_ym.trim()
          ? body.period_ym.trim().slice(0, 16)
          : new Date().toISOString().slice(0, 7);

      const rawIdempotencyKey = extractIdempotencyKey(request, body);
      const idempotencyKey = rawIdempotencyKey ? `${branchId}:${rawIdempotencyKey}` : '';
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const { bytes, mimeType } = decodeDocumentPayload(body);
      const storage = new WorkerStorageService(env);
      const stored = await storage.put({
        businessId,
        branchId,
        kind: 'report_export',
        bytes,
        mimeType: body.mime_type ? sanitizeMimeType(body.mime_type) : mimeType,
        uploadedBy: ctx.staff_id || ctx.uid,
        linkedEntity: `report:${reportType}:${periodYm}`,
        filename:
          typeof body.filename === 'string'
            ? body.filename
            : `${reportType}_${periodYm}`,
      });

      const signed = await storage.createSignedUrl({
        baseUrl: url.origin,
        businessId,
        documentId: stored.document.id,
        expiresInSec: Number(body.expires_in_sec || 600),
      });

      const responsePayload = {
        ok: true,
        deduplicated: stored.deduplicated,
        storage_backend: stored.storage_backend,
        document: stored.document,
        signed_url: signed.url,
        signed_expires_at: signed.expires_at,
      };
      await recordIdempotencyReplay(
        env.DB,
        businessId,
        idempotencyKey,
        stored.document.id,
        responsePayload
      );
      return jsonResponse(responsePayload);
    });

    router.get('/api/v2/storage/documents/:id', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.read');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const documentId = String(params.id || '').trim();
      if (!documentId) {
        throw new GuardError(400, 'MISSING_DOCUMENT_ID', 'Document id is required.');
      }
      const documentScope = await env.DB.prepare(
        'SELECT branch_id FROM documents WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, documentId)
        .first<{ branch_id: string }>();
      if (!documentScope) throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found for this business.');
      requirePermission(ctx, 'sync.read', documentScope.branch_id);
      const storage = new WorkerStorageService(env);
      const fetched = await storage.get({ businessId, documentId });
      return makeBinaryResponse(fetched.stream, fetched.bytes, fetched.document.mime_type, {
        'Cache-Control': 'private, max-age=300',
        'X-Storage-Backend': fetched.document.storage_backend,
      });
    });

    router.post('/api/v2/storage/documents/:id/signed-url', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.read');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);
      const documentId = String(params.id || '').trim();
      if (!documentId) {
        throw new GuardError(400, 'MISSING_DOCUMENT_ID', 'Document id is required.');
      }

      const documentScope = await env.DB.prepare(
        'SELECT branch_id FROM documents WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, documentId)
        .first<{ branch_id: string }>();
      if (!documentScope) throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found for this business.');
      requirePermission(ctx, 'sync.read', documentScope.branch_id);
      const storage = new WorkerStorageService(env);
      const signed = await storage.createSignedUrl({
        baseUrl: url.origin,
        businessId,
        documentId,
        expiresInSec: Number(body.expires_in_sec || 300),
      });
      return jsonResponse({
        ok: true,
        document_id: documentId,
        ...signed,
      });
    });

    router.delete('/api/v2/storage/documents/:id', async ({ request, env, params, url }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'sync.write');
      const businessId = resolveBusinessId(ctx, url.searchParams.get('business_id'));
      const documentId = String(params.id || '').trim();
      if (!documentId) {
        throw new GuardError(400, 'MISSING_DOCUMENT_ID', 'Document id is required.');
      }

      const idempotencyKey = extractIdempotencyKey(request);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const documentScope = await env.DB.prepare(
        'SELECT branch_id FROM documents WHERE business_id = ? AND id = ? LIMIT 1'
      )
        .bind(businessId, documentId)
        .first<{ branch_id: string }>();
      if (!documentScope) throw new GuardError(404, 'DOCUMENT_NOT_FOUND', 'Document not found for this business.');
      requirePermission(ctx, 'sync.write', documentScope.branch_id);
      const storage = new WorkerStorageService(env);
      const result = await storage.delete({ businessId, documentId });
      await recordIdempotencyReplay(env.DB, businessId, idempotencyKey, documentId, result);
      return jsonResponse(result);
    });

    router.get('/api/v2/storage/signed', async ({ env, url }) => {
      const token = String(url.searchParams.get('token') || '').trim();
      if (!token) {
        throw new GuardError(400, 'MISSING_TOKEN', 'Signed URL token is required.');
      }
      const storage = new WorkerStorageService(env);
      const fetched = await storage.resolveSignedDownload(token);
      const disposition = fetched.document.filename
        ? `inline; filename="${fetched.document.filename}"`
        : 'inline';
      return makeBinaryResponse(fetched.stream, fetched.bytes, fetched.document.mime_type, {
        'Cache-Control': 'private, max-age=300',
        'Content-Disposition': disposition,
        'X-Storage-Backend': fetched.document.storage_backend,
      });
    });

    router.post('/api/v2/storage/migrate-inline', async ({ request, env }) => {
      const ctx = await requireBusiness(request, env);
      requirePermission(ctx, 'migration.write');
      const body = await readJsonBody(request);
      const businessId = resolveBusinessId(ctx, body.business_id);

      const idempotencyKey = extractIdempotencyKey(request, body);
      const replay = await checkIdempotencyReplay(env.DB, businessId, idempotencyKey);
      if (replay) {
        return jsonResponse({ ...replay, idempotent_replay: true });
      }

      const storage = new WorkerStorageService(env);
      const result = await storage.migrateInlineBatch({
        businessId,
        limit: Number(body.limit || 10),
        dryRun: Boolean(body.dry_run),
      });

      const responsePayload = {
        ok: true,
        business_id: businessId,
        ...result,
      };
      await recordIdempotencyReplay(
        env.DB,
        businessId,
        idempotencyKey,
        'migrate_inline',
        responsePayload
      );
      return jsonResponse(responsePayload);
    });
  },
};
