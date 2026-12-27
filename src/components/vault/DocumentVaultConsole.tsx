import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Download,
  FileText,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import { storageApi } from '../../lib/storageApi.ts';
import { vaultApi } from '../../lib/vaultApi.ts';
import type {
  DocumentExpiryReminderRecord,
  VaultCategory,
  VaultDocumentRecord,
} from '../../shared/vault/contractVault.ts';

interface DocumentVaultConsoleProps {
  sessionToken: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const VAULT_CATEGORIES: VaultCategory[] = [
  'CONTRACT',
  'FRANCHISE_AGREEMENT',
  'LEASE',
  'LICENSE_PERMIT',
  'COMPLIANCE',
  'SUPPLIER_CONTRACT',
  'EMPLOYEE_CONTRACT',
  'OTHER',
];

export const DocumentVaultConsole: React.FC<DocumentVaultConsoleProps> = ({
  sessionToken,
  isReadOnlyRole = false,
  onNotify,
}) => {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [documents, setDocuments] = useState<VaultDocumentRecord[]>([]);
  const [reminders, setReminders] = useState<DocumentExpiryReminderRecord[]>([]);
  const [summary, setSummary] = useState({
    total: 0,
    expired: 0,
    due_soon: 0,
    active: 0,
    pending_reminders: 0,
  });

  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [alertFilter, setAlertFilter] = useState<string>('ALL');
  const [searchQ, setSearchQ] = useState('');

  // Upload form
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<VaultCategory>('CONTRACT');
  const [counterparty, setCounterparty] = useState('');
  const [contractRef, setContractRef] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [reminderDays, setReminderDays] = useState('30');
  const [notes, setNotes] = useState('');
  const [fileBase64, setFileBase64] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [fileMime, setFileMime] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await vaultApi.list(
        {
          category: categoryFilter,
          alert_state: alertFilter,
          q: searchQ,
        },
        sessionToken
      );
      setDocuments(res.documents || []);
      setReminders(res.reminders || []);
      setSummary(res.summary);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load contract vault', 'err');
    } finally {
      setLoading(false);
    }
  }, [alertFilter, categoryFilter, onNotify, searchQ, sessionToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setFileMime(file.type || 'application/octet-stream');
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const comma = dataUrl.indexOf(',');
      setFileBase64(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
    };
    reader.readAsDataURL(file);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      await vaultApi.uploadContract(
        {
          title: title.trim(),
          vault_category: category,
          counterparty_name: counterparty.trim() || undefined,
          contract_ref: contractRef.trim() || undefined,
          expiry_date: expiryDate || undefined,
          reminder_days_before: Math.max(0, Math.trunc(Number(reminderDays || 30))),
          filename: fileName || undefined,
          mime_type: fileMime || undefined,
          content_base64: fileBase64 || undefined,
          notes: notes.trim() || undefined,
        },
        sessionToken
      );
      setTitle('');
      setCounterparty('');
      setContractRef('');
      setExpiryDate('');
      setNotes('');
      setFileBase64(null);
      setFileName(null);
      onNotify('Document stored in encrypted Vault (`documents` registry).', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to upload document', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRunExpiryCheck = async () => {
    setBusy(true);
    try {
      const res = await vaultApi.checkExpiryReminders({}, sessionToken);
      onNotify(
        `Checked ${res.checked_count} expiring document(s); ${res.reminders_generated} reminder(s) queued.`,
        'ok'
      );
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Expiry check failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleAckReminder = async (remId: string) => {
    setBusy(true);
    try {
      await vaultApi.acknowledgeReminder(remId, 'ACKNOWLEDGED', sessionToken);
      onNotify('Reminder acknowledged.', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to acknowledge reminder', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async (docId: string) => {
    try {
      const signed = await storageApi.createSignedUrl(docId, {}, sessionToken);
      window.open(signed.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to generate signed URL', 'err');
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Document &amp; Contract Vault with Expiry Reminders
          </h3>
          <p className="text-xs text-slate-500">
            Built on the multi-tenant `documents` registry (R2/D1 storage, signed downloads, contract expiry windows &amp; reminder inbox).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!isReadOnlyRole && (
            <Allow need="purchases.create"><button
              type="button"
              disabled={busy}
              onClick={() => void handleRunExpiryCheck()}
              className="px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-bold hover:bg-amber-700 flex items-center gap-1.5 disabled:opacity-50"
            >
              <Bell className="w-3.5 h-3.5" />
              Check Expiries
            </button></Allow>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 bg-white p-3">
          <p className="text-[11px] text-slate-500">Vault Documents</p>
          <p className="text-lg font-bold text-slate-900">{summary.total}</p>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3">
          <p className="text-[11px] text-amber-800">Expiring Soon</p>
          <p className="text-lg font-bold text-amber-900">{summary.due_soon}</p>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50/70 p-3">
          <p className="text-[11px] text-red-700">Expired</p>
          <p className="text-lg font-bold text-red-800">{summary.expired}</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
          <p className="text-[11px] text-emerald-800">Active Reminders</p>
          <p className="text-lg font-bold text-emerald-900">{summary.pending_reminders}</p>
        </div>
      </div>

      {/* Active Expiry Reminders */}
      {reminders.filter((r) => r.status === 'PENDING' || r.status === 'SENT').length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 space-y-2">
          <h4 className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" /> Pending Contract &amp; License Expiry Reminders
          </h4>
          <div className="space-y-1.5">
            {reminders
              .filter((r) => r.status === 'PENDING' || r.status === 'SENT')
              .map((rem) => (
                <div
                  key={rem.id}
                  className="bg-white rounded-lg border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-xs font-semibold text-slate-900">{rem.message}</p>
                    <p className="text-[10px] text-slate-500">
                      Expiry: {rem.expiry_date} · Reminder date: {rem.remind_on_date}
                    </p>
                  </div>
                  {!isReadOnlyRole && (
                    <Allow need="purchases.create"><button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAckReminder(rem.id)}
                      className="px-2.5 py-1 rounded bg-emerald-700 text-white text-[11px] font-bold hover:bg-emerald-800 flex items-center gap-1"
                    >
                      <Check className="w-3 h-3" /> Acknowledge
                    </button></Allow>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {!isReadOnlyRole && (
          <Allow need="purchases.create"><form
            onSubmit={handleUpload}
            className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
          >
            <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
              <Plus className="w-3.5 h-3.5" /> Store Contract or License
            </h4>
            <input
              type="text"
              placeholder="Document Title *"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
              required
            />
            <MazeSelect
              value={category}
              onChange={(e) => setCategory(e.target.value as VaultCategory)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs bg-white"
            >
              {VAULT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c.replace(/_/g, ' ')}
                </option>
              ))}
            </MazeSelect>
            <input
              type="text"
              placeholder="Counterparty / Authority (e.g. KRA, Landlord)"
              value={counterparty}
              onChange={(e) => setCounterparty(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
            <input
              type="text"
              placeholder="Contract / Permit Ref #"
              value={contractRef}
              onChange={(e) => setContractRef(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                  Expiry Date
                </label>
                <input
                  type="date"
                  value={expiryDate}
                  onChange={(e) => setExpiryDate(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-0.5">
                  Remind Days Before
                </label>
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={reminderDays}
                  onChange={(e) => setReminderDays(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs"
                />
              </div>
            </div>
            <input
              type="file"
              onChange={handleFileChange}
              className="w-full text-[11px] text-slate-600"
            />
            <textarea
              rows={2}
              placeholder="Notes or renewal terms..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 text-xs"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2 rounded-lg bg-[#2EAB48] text-white text-xs font-bold hover:bg-[#248F3B] disabled:opacity-50"
            >
              Save to Vault
            </button>
          </form></Allow>
        )}

        <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[160px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                placeholder="Search contract, ref, counterparty..."
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <MazeSelect
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="ALL">All Categories</option>
              {VAULT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c.replace(/_/g, ' ')}
                </option>
              ))}
            </MazeSelect>
            <MazeSelect
              value={alertFilter}
              onChange={(e) => setAlertFilter(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="EXPIRED">Expired</option>
              <option value="DUE_SOON">Due Soon</option>
              <option value="ACTIVE">Active</option>
            </MazeSelect>
          </div>

          {documents.length === 0 ? (
            <p className="text-xs text-slate-500 py-8 text-center">
              No vault documents match your filter.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {documents.map((doc) => {
                const badgeClass =
                  doc.expiry_alert_state === 'EXPIRED'
                    ? 'bg-red-100 text-red-800'
                    : doc.expiry_alert_state === 'DUE_SOON'
                      ? 'bg-amber-100 text-amber-900'
                      : 'bg-emerald-50 text-emerald-800';
                return (
                  <div
                    key={doc.id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-start gap-2.5">
                      <FileText className="w-4 h-4 text-slate-400 mt-0.5 shrink-0" />
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-900">
                            {doc.title || doc.filename || doc.id}
                          </span>
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${badgeClass}`}>
                            {doc.expiry_alert_state}
                            {typeof doc.days_to_expiry === 'number'
                              ? ` (${doc.days_to_expiry}d)`
                              : ''}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {doc.vault_category || 'DOCUMENT'} · {doc.counterparty_name || 'No party'} · Ref:{' '}
                          {doc.contract_ref || '—'} · Expiry: {doc.expiry_date || 'None'}
                        </p>
                      </div>
                    </div>
                    <Allow need="sync.read"><button
                      type="button"
                      onClick={() => void handleDownload(doc.id)}
                      className="px-2.5 py-1 rounded border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1"
                    >
                      <Download className="w-3 h-3" /> Open
                    </button></Allow>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
