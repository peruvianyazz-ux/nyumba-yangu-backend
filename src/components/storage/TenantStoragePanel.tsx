import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileArchive,
  HardDrive,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { ApiHttpError, resolveApiUrl } from '../../lib/api.ts';
import type { StaffActorHeaders } from '../../lib/governanceApi.ts';
import {
  storageApi,
  type InlineMigrationApiResponse,
} from '../../lib/storageApi.ts';
import {
  DOCUMENT_KINDS,
  type DocumentKind,
  type DocumentRecord,
  type TenantStorageQuotaSummary,
} from '../../shared/storage/types.ts';

interface TenantStoragePanelProps {
  sessionToken: string | null;
  businessId?: string;
  allowBusinessOverride?: boolean;
  staffHeaders?: StaffActorHeaders;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

function formatBytes(bytes: number | null | undefined): string {
  const n = Math.max(0, Number(bytes || 0));
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export const TenantStoragePanel: React.FC<TenantStoragePanelProps> = ({
  sessionToken,
  businessId: propBusinessId,
  allowBusinessOverride = false,
  staffHeaders,
  onNotify,
}) => {
  const [targetBusinessId, setTargetBusinessId] = useState(propBusinessId || '');
  const [kindFilter, setKindFilter] = useState<'all' | DocumentKind>('all');
  const [uploadKind, setUploadKind] = useState<DocumentKind>('uploaded_document');
  const [linkedEntityInput, setLinkedEntityInput] = useState('');
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [quota, setQuota] = useState<TenantStorageQuotaSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [lastMigration, setLastMigration] = useState<InlineMigrationApiResponse | null>(null);
  const [signedLinks, setSignedLinks] = useState<Record<string, { url: string; expiresAt: string }>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [workerUnavailable, setWorkerUnavailable] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (propBusinessId !== undefined) {
      setTargetBusinessId(propBusinessId);
    }
  }, [propBusinessId]);

  const effectiveBusinessId = targetBusinessId.trim() || undefined;

  const loadStorage = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await storageApi.listDocuments(
        {
          businessId: effectiveBusinessId,
          kind: kindFilter,
          limit: 50,
        },
        sessionToken,
        staffHeaders
      );
      setDocuments(res.documents || []);
      setQuota(res.quota || null);
      setWorkerUnavailable(false);
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 501) {
        setWorkerUnavailable(true);
        setDocuments([]);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load tenant storage.');
      }
    } finally {
      setLoading(false);
    }
  }, [effectiveBusinessId, kindFilter, sessionToken, staffHeaders]);

  useEffect(() => {
    void loadStorage();
  }, [loadStorage]);

  const handleFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploading(true);
    setErrorMsg(null);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await storageApi.uploadDocument(
        {
          businessId: effectiveBusinessId,
          kind: uploadKind,
          dataUrl,
          mimeType: file.type || 'application/octet-stream',
          filename: file.name,
          linkedEntity: linkedEntityInput.trim() || undefined,
        },
        sessionToken,
        staffHeaders
      );
      setSignedLinks((prev) => ({
        ...prev,
        [res.document.id]: {
          url: resolveApiUrl(res.signed_url),
          expiresAt: res.signed_expires_at,
        },
      }));
      onNotify?.(
        res.deduplicated
          ? `Content already stored (${res.storage_backend}).`
          : `Uploaded ${file.name} via ${res.storage_backend}.`,
        'ok'
      );
      setLinkedEntityInput('');
      await loadStorage();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed.';
      setErrorMsg(msg);
      onNotify?.(msg, 'err');
    } finally {
      setUploading(false);
    }
  };

  const handleSignUrl = async (doc: DocumentRecord) => {
    setBusyDocId(doc.id);
    try {
      const res = await storageApi.createSignedUrl(
        doc.id,
        { businessId: effectiveBusinessId, expiresInSec: 300 },
        sessionToken,
        staffHeaders
      );
      const fullUrl = res.url.startsWith('http') ? res.url : resolveApiUrl(res.url);
      setSignedLinks((prev) => ({
        ...prev,
        [doc.id]: { url: fullUrl, expiresAt: res.expires_at },
      }));
      onNotify?.(`Signed URL valid until ${res.expires_at.slice(11, 19)} UTC.`, 'ok');
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Unable to generate signed URL.', 'err');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleCopySigned = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      onNotify?.('Signed URL copied to clipboard.', 'ok');
    } catch {
      onNotify?.('Copy failed — use the Open link directly.', 'err');
    }
  };

  const handleDelete = async (doc: DocumentRecord) => {
    setBusyDocId(doc.id);
    try {
      await storageApi.deleteDocument(
        doc.id,
        { businessId: effectiveBusinessId },
        sessionToken,
        staffHeaders
      );
      setConfirmDeleteId(null);
      onNotify?.(`Deleted ${doc.filename || doc.id}.`, 'ok');
      await loadStorage();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : 'Delete failed.', 'err');
    } finally {
      setBusyDocId(null);
    }
  };

  const handleMigrateInline = async (dryRun: boolean) => {
    setMigrating(true);
    setErrorMsg(null);
    try {
      const res = await storageApi.migrateInlineBatch(
        { businessId: effectiveBusinessId, limit: 10, dryRun },
        sessionToken,
        staffHeaders
      );
      setLastMigration(res);
      onNotify?.(
        dryRun
          ? `Dry run: ${res.migrated_count} inline items (${formatBytes(res.bytes_moved)}) ready for R2.`
          : `Migrated ${res.migrated_count} inline items (${formatBytes(res.bytes_moved)}) to VAULT_R2.`,
        'ok'
      );
      if (!dryRun) {
        await loadStorage();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Inline migration failed.';
      setErrorMsg(msg);
      onNotify?.(msg, 'err');
    } finally {
      setMigrating(false);
    }
  };

  const utilizationPct = quota ? Math.min(100, (quota.utilization_bps || 0) / 100) : 0;

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-slate-700" />
            R2 Document Vault &amp; Tenant Quotas
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            SHA-256 content-addressed storage for canonical media, archived receipts, report exports, and documents, with inline D1 fallback when VAULT_R2 is absent.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleMigrateInline(true)}
            disabled={migrating || workerUnavailable || !quota?.r2_enabled}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <ArrowRightLeft className="w-3.5 h-3.5" />
            Dry Run Migration
          </button>
          <button
            type="button"
            onClick={() => void handleMigrateInline(false)}
            disabled={migrating || workerUnavailable || !quota?.r2_enabled}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
          >
            <FileArchive className="w-3.5 h-3.5" />
            {migrating ? 'Migrating…' : 'Migrate Batch (10)'}
          </button>
          <button
            type="button"
            onClick={() => void loadStorage()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Quota & Adapter Summary */}
      {quota && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 tabular-nums">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Storage Backend
              </p>
              <p className="text-sm font-bold text-slate-900 mt-0.5">
                {quota.r2_enabled ? 'Cloudflare VAULT_R2' : 'Inline D1 Fallback'}
              </p>
              <p className="text-[11px] text-slate-500">
                Tier: <span className="font-mono uppercase">{quota.tier_id}</span>
                {quota.exempt ? ' (exempt)' : ''}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Used / Quota
              </p>
              <p className="text-sm font-bold text-slate-900 mt-0.5">
                {formatBytes(quota.used_bytes)}
                {quota.quota_bytes !== null ? ` / ${formatBytes(quota.quota_bytes)}` : ' / Unlimited'}
              </p>
              <p className="text-[11px] text-slate-500">
                {quota.remaining_bytes !== null
                  ? `${formatBytes(quota.remaining_bytes)} remaining`
                  : 'Exempt tenant'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Documents
              </p>
              <p className="text-sm font-bold text-slate-900 mt-0.5">{quota.document_count}</p>
              <p className="text-[11px] text-slate-500">
                Max file:{' '}
                {quota.max_file_bytes !== null ? formatBytes(quota.max_file_bytes) : '2 MB wire'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Quota Rule Status
              </p>
              <p className="text-xs font-mono font-semibold text-slate-800 mt-1">
                {quota.rule_id || 'none'}
              </p>
              {quota.rule_verification_status && (
                <span className="inline-block mt-1 px-1.5 py-0.5 rounded-[4px] bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                  {quota.rule_verification_status}
                </span>
              )}
            </div>
          </div>

          {quota.quota_bytes !== null && quota.quota_bytes > 0 && (
            <div className="space-y-1">
              <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    utilizationPct >= 90
                      ? 'bg-red-600'
                      : utilizationPct >= 75
                        ? 'bg-amber-500'
                        : 'bg-emerald-600'
                  }`}
                  style={{ width: `${utilizationPct}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500 text-right">
                {utilizationPct.toFixed(1)}% utilized
              </p>
            </div>
          )}
        </div>
      )}

      {lastMigration && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
          <span>
            Migration batch: <strong>{lastMigration.migrated_count}</strong> objects (
            {formatBytes(lastMigration.bytes_moved)})
            {lastMigration.has_more ? ' — more inline objects remaining.' : ' — batch clear.'}
          </span>
          <span className="font-mono text-[11px]">
            skipped: {lastMigration.skipped_count}
          </span>
        </div>
      )}

      {/* Controls & Upload */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 flex flex-wrap items-center gap-2.5">
        {allowBusinessOverride && (
          <input
            type="text"
            value={targetBusinessId}
            onChange={(e) => setTargetBusinessId(e.target.value)}
            placeholder="Target business_id (blank = own)"
            className="min-h-[36px] min-w-[190px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-mono"
          />
        )}

        <MazeSelect
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value as 'all' | DocumentKind)}
          aria-label="Filter documents by kind"
          className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
        >
          <option value="all">All Document Kinds</option>
          {DOCUMENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </MazeSelect>

        <div className="flex-1" />

        <MazeSelect
          value={uploadKind}
          onChange={(e) => setUploadKind(e.target.value as DocumentKind)}
          aria-label="Upload document kind"
          className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800"
        >
          <option value="uploaded_document">uploaded_document</option>
          <option value="canonical_media">canonical_media</option>
          <option value="receipt">receipt</option>
          <option value="report_export">report_export</option>
        </MazeSelect>

        <input
          type="text"
          value={linkedEntityInput}
          onChange={(e) => setLinkedEntityInput(e.target.value)}
          placeholder="Linked entity (optional)"
          className="min-h-[36px] w-44 rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
        />

        <input
          ref={fileInputRef}
          type="file"
          className="hidden"
          onChange={(e) => void handleFilePicked(e)}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading || workerUnavailable}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50"
        >
          <Upload className="w-3.5 h-3.5" />
          {uploading ? 'Uploading…' : 'Upload File'}
        </button>
      </div>

      {workerUnavailable && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Cloudflare Worker v2 Storage Runtime Offline</p>
            <p className="mt-0.5">
              Start the Worker locally with <code className="font-mono">npm run dev:worker</code> to manage R2 documents, signed URLs, and tier quotas.
            </p>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-3.5 text-xs text-red-700">
          {errorMsg}
        </div>
      )}

      {!loading && !workerUnavailable && documents.length === 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center">
          <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
          <p className="text-sm font-semibold text-slate-900">No stored documents yet</p>
          <p className="text-xs text-slate-500 mt-1">
            Uploaded files, archived receipts, canonical media, and exported reports for this business appear here.
          </p>
        </div>
      )}

      {documents.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                  <th className="py-2.5 px-3">File &amp; Hash Key</th>
                  <th className="py-2.5 px-3">Kind &amp; Entity</th>
                  <th className="py-2.5 px-3">Backend &amp; Size</th>
                  <th className="py-2.5 px-3">Signed Access</th>
                  <th className="py-2.5 px-3 text-right">Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {documents.map((doc) => {
                  const signed = signedLinks[doc.id];
                  const busy = busyDocId === doc.id;
                  const confirming = confirmDeleteId === doc.id;
                  return (
                    <tr key={doc.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900">
                          {doc.filename || doc.id}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500 mt-0.5 break-all">
                          {doc.r2_key}
                        </div>
                        <div className="font-mono text-[10px] text-slate-400 mt-0.5">
                          {doc.mime_type} · {doc.created_at.replace('T', ' ').slice(0, 19)}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-block px-2 py-0.5 rounded-[4px] bg-slate-100 text-slate-800 border border-slate-200 font-mono text-[10px] font-semibold">
                          {doc.kind}
                        </span>
                        {doc.linked_entity && (
                          <div className="font-mono text-[10px] text-slate-500 mt-1">
                            {doc.linked_entity}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-[4px] text-[10px] font-semibold uppercase ${
                            doc.storage_backend === 'r2'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              : 'bg-amber-100 text-amber-800 border border-amber-200'
                          }`}
                        >
                          {doc.storage_backend}
                        </span>
                        <div className="font-mono text-[11px] text-slate-700 mt-1">
                          {formatBytes(doc.size)}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        {signed ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <a
                              href={signed.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-semibold hover:bg-slate-800"
                            >
                              <ExternalLink className="w-3 h-3" />
                              Open
                            </a>
                            <button
                              type="button"
                              onClick={() => void handleCopySigned(signed.url)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 text-slate-700 text-[11px] font-semibold hover:bg-slate-50"
                            >
                              <Copy className="w-3 h-3" />
                              Copy
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleSignUrl(doc)}
                            disabled={busy}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            Generate Signed URL
                          </button>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right">
                        {confirming ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDelete(doc)}
                              disabled={busy}
                              className="px-2 py-1 rounded-lg bg-red-600 text-white text-[11px] font-semibold hover:bg-red-700 disabled:opacity-50"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded-lg border border-slate-200 text-slate-600 text-[11px]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(doc.id)}
                            disabled={busy}
                            aria-label={`Delete ${doc.filename || doc.id}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-red-200 text-red-700 text-[11px] font-semibold hover:bg-red-50 disabled:opacity-50"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};

interface TenantStorageModalProps extends TenantStoragePanelProps {
  open: boolean;
  onClose: () => void;
}

export const TenantStorageModal: React.FC<TenantStorageModalProps> = ({
  open,
  onClose,
  ...panelProps
}) => {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 bg-[#111827]/60 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Documents and R2 Storage Quota"
    >
      <div className="bg-slate-50 rounded-2xl border border-slate-200 max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        <div className="flex items-center justify-between px-5 py-3.5 bg-white border-b border-slate-200">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-slate-800" />
            <h2 className="text-sm font-bold text-slate-900">
              Documents, Exports &amp; R2 Storage Quota
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close storage vault dialog"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto">
          <TenantStoragePanel {...panelProps} />
        </div>
      </div>
    </div>
  );
};
