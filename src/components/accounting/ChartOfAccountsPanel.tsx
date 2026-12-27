import { Allow } from '../Allow.tsx';
import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  FolderTree,
  Lock,
  Plus,
  Power,
  RefreshCw,
  Search,
  Sliders,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, ApiHttpError } from '../../lib/api.ts';
import {
  buildCoaFromTemplate,
  computeCoaHierarchyDepthOrder,
  exportCoaToCsv,
  SYSTEM_ROLE_DEFINITIONS,
  type SystemRoleKey,
} from '../../shared/accounting/coaTemplates.ts';
import { BUSINESS_VERTICALS } from '../../shared/businessVerticals.ts';
import type { CoaAccount, ErpAccountType, ErpNormalSide } from '../../shared/types.ts';

interface ChartOfAccountsPanelProps {
  sessionToken: string;
  businessType?: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onCoaChanged?: () => void;
}

type CoaSubTab = 'tree' | 'roles';

const ACCOUNT_TYPES: Array<'ALL' | ErpAccountType> = [
  'ALL',
  'ASSET',
  'LIABILITY',
  'EQUITY',
  'REVENUE',
  'EXPENSE',
];

function defaultNormalForType(accountType: ErpAccountType): ErpNormalSide {
  return accountType === 'ASSET' || accountType === 'EXPENSE' ? 'DEBIT' : 'CREDIT';
}

export const ChartOfAccountsPanel: React.FC<ChartOfAccountsPanelProps> = ({
  sessionToken,
  businessType,
  isReadOnlyRole = false,
  onNotify,
  onCoaChanged,
}) => {
  const [subTab, setSubTab] = useState<CoaSubTab>('tree');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [accounts, setAccounts] = useState<CoaAccount[]>([]);
  const [systemRoles, setSystemRoles] = useState<Record<string, string>>({});
  const [draftRoles, setDraftRoles] = useState<Record<string, string>>({});
  const [usedCodes, setUsedCodes] = useState<string[]>([]);
  const [activeVertical, setActiveVertical] = useState(businessType || 'Shopping');
  const [selectedVertical, setSelectedVertical] = useState(businessType || 'Shopping');
  const [overwriteTemplateNames, setOverwriteTemplateNames] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ErpAccountType>('ALL');
  const [showInactive, setShowInactive] = useState(true);
  const [workerPreviewOnly, setWorkerPreviewOnly] = useState(false);

  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  // Add account modal state
  const [addOpen, setAddOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<ErpAccountType>('EXPENSE');
  const [newNormal, setNewNormal] = useState<ErpNormalSide>('DEBIT');
  const [newParentCode, setNewParentCode] = useState('5200');
  const [newPostable, setNewPostable] = useState(true);
  const [newTags, setNewTags] = useState('');
  const [newSystemRole, setNewSystemRole] = useState<string>('');

  // Edit / Rename modal state
  const [editingAccount, setEditingAccount] = useState<CoaAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editParentCode, setEditParentCode] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editPostable, setEditPostable] = useState(true);

  // CSV import modal state
  const [importOpen, setImportOpen] = useState(false);
  const [csvText, setCsvText] = useState('');

  const usedSet = useMemo(() => new Set(usedCodes), [usedCodes]);
  const effectiveReadOnly = isReadOnlyRole || workerPreviewOnly;

  const loadDetails = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAccountingCoaDetails(sessionToken);
      const ordered = computeCoaHierarchyDepthOrder(res.coa || []);
      setAccounts(ordered);
      setSystemRoles(res.system_roles || {});
      setDraftRoles(res.system_roles || {});
      setUsedCodes(res.used_codes || []);
      setWorkerPreviewOnly(false);
      if (res.business_type) {
        setActiveVertical(res.business_type);
        setSelectedVertical(res.business_type);
      }
    } catch (err) {
      if (err instanceof ApiHttpError && (err.status === 501 || err.code === 'NOT_IMPLEMENTED')) {
        const fallback = buildCoaFromTemplate('preview', businessType);
        setAccounts(computeCoaHierarchyDepthOrder(fallback.coa));
        setSystemRoles(fallback.system_roles);
        setDraftRoles(fallback.system_roles);
        setUsedCodes([]);
        setActiveVertical(fallback.vertical);
        setSelectedVertical(fallback.vertical);
        setWorkerPreviewOnly(true);
      } else {
        onNotifyRef.current(
          err instanceof Error ? err.message : 'Unable to load Chart of Accounts',
          'err'
        );
      }
    } finally {
      setLoading(false);
    }
  }, [businessType, sessionToken]);

  useEffect(() => {
    void loadDetails();
  }, [loadDetails]);

  const orderedAccounts = useMemo(
    () => computeCoaHierarchyDepthOrder(accounts),
    [accounts]
  );

  const parentCandidates = useMemo(
    () => orderedAccounts.filter((a) => a.active),
    [orderedAccounts]
  );

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orderedAccounts.filter((a) => {
      if (!showInactive && !a.active) return false;
      if (typeFilter !== 'ALL' && a.account_type !== typeFilter) return false;
      if (!q) return true;
      return (
        a.account_code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        (a.system_role || '').toLowerCase().includes(q) ||
        (a.tags || []).some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [orderedAccounts, searchQuery, showInactive, typeFilter]);

  const postableByType = useMemo(() => {
    const map = new Map<ErpAccountType, CoaAccount[]>();
    for (const t of ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as ErpAccountType[]) {
      map.set(
        t,
        orderedAccounts.filter((a) => a.account_type === t && a.active && a.is_postable !== false)
      );
    }
    return map;
  }, [orderedAccounts]);

  const roleAssignmentsDirty = useMemo(() => {
    return SYSTEM_ROLE_DEFINITIONS.some(
      (def) => (draftRoles[def.key] || '') !== (systemRoles[def.key] || '')
    );
  }, [draftRoles, systemRoles]);

  const handleOpenAdd = () => {
    setNewCode('');
    setNewName('');
    setNewType('EXPENSE');
    setNewNormal('DEBIT');
    setNewParentCode('5200');
    setNewPostable(true);
    setNewTags('');
    setNewSystemRole('');
    setAddOpen(true);
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const tags = newTags
        .split(/[,;|]/)
        .map((t) => t.trim())
        .filter(Boolean);
      await api.createAccountingCoaAccount(sessionToken, {
        account_code: newCode.trim(),
        name: newName.trim(),
        account_type: newType,
        normal_balance: newNormal,
        parent_code: newParentCode.trim() || null,
        is_postable: newPostable,
        active: true,
        tags,
        system_role: (newSystemRole.trim() || null) as SystemRoleKey | null,
      });
      setAddOpen(false);
      onNotify(`Added account ${newCode.trim()}`, 'ok');
      await loadDetails();
      onCoaChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create account', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenEdit = (acct: CoaAccount) => {
    setEditingAccount(acct);
    setEditName(acct.name);
    setEditParentCode(acct.parent_code || '');
    setEditTags((acct.tags || []).join(', '));
    setEditPostable(acct.is_postable !== false);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingAccount || isReadOnlyRole) return;
    setBusy(true);
    try {
      const tags = editTags
        .split(/[,;|]/)
        .map((t) => t.trim())
        .filter(Boolean);
      await api.updateAccountingCoaAccount(sessionToken, editingAccount.account_code, {
        name: editName.trim(),
        parent_code: editParentCode.trim() || null,
        tags,
        is_postable: editPostable,
      });
      setEditingAccount(null);
      onNotify(`Updated account ${editingAccount.account_code}`, 'ok');
      await loadDetails();
      onCoaChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update account', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleActive = async (acct: CoaAccount) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await api.updateAccountingCoaAccount(sessionToken, acct.account_code, {
        active: !acct.active,
      });
      onNotify(
        `${acct.active ? 'Deactivated' : 'Activated'} account ${acct.account_code}`,
        'ok'
      );
      await loadDetails();
      onCoaChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update account status', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccount = async (acct: CoaAccount) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await api.deleteAccountingCoaAccount(sessionToken, acct.account_code);
      onNotify(`Deleted unused account ${acct.account_code}`, 'ok');
      await loadDetails();
      onCoaChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to delete account', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSystemRoles = async () => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const changed: Partial<Record<SystemRoleKey, string>> = {};
      for (const def of SYSTEM_ROLE_DEFINITIONS) {
        if (draftRoles[def.key] && draftRoles[def.key] !== systemRoles[def.key]) {
          changed[def.key] = draftRoles[def.key];
        }
      }
      if (Object.keys(changed).length === 0) return;
      const res = await api.updateAccountingSystemRoles(sessionToken, changed);
      setSystemRoles(res.system_roles);
      setDraftRoles(res.system_roles);
      onNotify('Saved posting system role mappings', 'ok');
      await loadDetails();
      onCoaChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save system roles', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyTemplate = async () => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await api.applyAccountingCoaTemplate(sessionToken, {
        business_type: selectedVertical,
        overwrite_existing_names: overwriteTemplateNames,
        overwrite_roles: true,
      });
      setAccounts(computeCoaHierarchyDepthOrder(res.coa || []));
      setSystemRoles(res.system_roles || {});
      setDraftRoles(res.system_roles || {});
      setActiveVertical(res.business_type);
      onNotify(`Applied ${res.business_type} Chart of Accounts template`, 'ok');
      await loadDetails();
      onCoaChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to apply template', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleExportCsv = async () => {
    setBusy(true);
    try {
      const csv = workerPreviewOnly
        ? exportCoaToCsv(orderedAccounts, systemRoles)
        : await api.downloadAccountingCoaCsv(sessionToken);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const slug = activeVertical.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      link.href = url;
      link.download = `maze-coa-${slug}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      onNotify('Exported Chart of Accounts CSV', 'ok');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to export CSV', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCsvFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setCsvText(text);
    } catch {
      onNotify('Unable to read selected CSV file', 'err');
    } finally {
      e.target.value = '';
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (effectiveReadOnly || !csvText.trim()) return;
    setBusy(true);
    try {
      const res = await api.importAccountingCoaCsv(sessionToken, csvText);
      setImportOpen(false);
      setCsvText('');
      onNotify(
        `Imported ${res.imported_count} accounts (${res.inserted_count} added, ${res.updated_count} updated)`,
        'ok'
      );
      await loadDetails();
      onCoaChanged?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV import failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Chart of Accounts &amp; Posting Roles · {activeVertical}
          </h3>
          <p className="text-xs text-slate-500">
            Hierarchical ledger structure, role-based auto-posting mappings, and CSV import/export
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportCsv()}
            className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
          {!effectiveReadOnly && (
            <>
              <Allow need="ledger.post"><button
                type="button"
                disabled={busy}
                onClick={() => setImportOpen(true)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                Import CSV
              </button></Allow>
              <Allow need="ledger.post"><button
                type="button"
                disabled={busy}
                onClick={handleOpenAdd}
                className="px-3.5 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Account
              </button></Allow>
            </>
          )}
        </div>
      </div>

      {workerPreviewOnly && (
        <div className="px-5 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-900">
          Showing the <strong>{activeVertical}</strong> template preview in Node preview mode. Live Chart of Accounts edits and role mapping persistence require the Cloudflare Worker backend.
        </div>
      )}

      {/* Sub-navigation + Vertical Template Bar */}
      <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('tree')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
              subTab === 'tree'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FolderTree className="w-3.5 h-3.5" />
            Accounts Hierarchy ({accounts.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('roles')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 ${
              subTab === 'roles'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            System Posting Roles ({SYSTEM_ROLE_DEFINITIONS.length})
          </button>
        </div>

        {!effectiveReadOnly && (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <MazeSelect
              value={selectedVertical}
              onChange={(e) => setSelectedVertical(e.target.value)}
              aria-label="Vertical COA Template"
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800"
            >
              {BUSINESS_VERTICALS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.shortLabel}
                </option>
              ))}
            </MazeSelect>
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={overwriteTemplateNames}
                onChange={(e) => setOverwriteTemplateNames(e.target.checked)}
                className="rounded border-slate-300 text-[#2EAB48]"
              />
              Reset names
            </label>
            <Allow need="ledger.post"><button
              type="button"
              disabled={busy}
              onClick={() => void handleApplyTemplate()}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 font-semibold text-slate-800"
            >
              Apply Vertical Template
            </button></Allow>
          </div>
        )}
      </div>

      {loading ? (
        <div className="p-6 text-xs text-slate-500 flex items-center gap-2">
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          Loading Chart of Accounts...
        </div>
      ) : subTab === 'tree' ? (
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by code, name, role, or tag..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs"
              />
            </div>
            <MazeSelect
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value as 'ALL' | ErpAccountType)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              {ACCOUNT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t === 'ALL' ? 'All Types' : t}
                </option>
              ))}
            </MazeSelect>
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
                className="rounded border-slate-300 text-[#2EAB48]"
              />
              Show inactive
            </label>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3 text-left font-semibold">Code &amp; Hierarchy</th>
                  <th className="py-2 px-3 text-left font-semibold">Type / Normal</th>
                  <th className="py-2 px-3 text-left font-semibold">Posting</th>
                  <th className="py-2 px-3 text-left font-semibold">Role / Tags</th>
                  <th className="py-2 px-3 text-left font-semibold">Status</th>
                  {!effectiveReadOnly && (
                    <th className="py-2 px-3 text-right font-semibold">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAccounts.map((acct) => {
                  const lvl = Math.max(1, Math.min(5, acct.level || (acct.is_postable === false ? 2 : 3)));
                  const isUsed = usedSet.has(acct.account_code);
                  const isHeader = acct.is_postable === false;
                  const indentPx = Math.max(0, lvl - 1) * 16;
                  return (
                    <tr
                      key={acct.account_code}
                      className={`${isHeader ? 'bg-slate-50/70 font-semibold' : ''} ${
                        !acct.active ? 'opacity-55' : ''
                      }`}
                    >
                      <td className="py-2 px-3">
                        <div
                          className="flex items-center gap-2"
                          style={{ paddingLeft: `${indentPx}px` }}
                        >
                          <span className="font-mono text-slate-500 shrink-0">
                            {acct.account_code}
                          </span>
                          <span className="text-slate-900">{acct.name}</span>
                          {acct.parent_code && (
                            <span className="text-[11px] font-mono text-slate-400">
                              ↳ {acct.parent_code}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap text-slate-700">
                        {acct.account_type} ·{' '}
                        <span className="font-mono text-[11px]">
                          {acct.normal_balance || acct.normal_side}
                        </span>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span
                          className={
                            isHeader
                              ? 'text-slate-600 font-medium'
                              : 'text-emerald-700 font-medium'
                          }
                        >
                          {isHeader ? `Header (L${lvl})` : `Postable (L${lvl})`}
                        </span>
                      </td>
                      <td className="py-2 px-3">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          {acct.system_role && (
                            <span className="font-mono text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">
                              role:{acct.system_role}
                            </span>
                          )}
                          {(acct.tags || []).slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="text-slate-500 border border-slate-200 px-1.5 py-0.5 rounded"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={
                              acct.active
                                ? 'text-emerald-700 font-medium'
                                : 'text-slate-500 font-medium'
                            }
                          >
                            {acct.active ? 'Active' : 'Inactive'}
                          </span>
                          {isUsed && (
                            <span
                              title="Referenced in journal history (cannot delete)"
                              className="text-slate-400 inline-flex items-center gap-0.5 text-[11px]"
                            >
                              <Lock className="w-3 h-3" />
                              Used
                            </span>
                          )}
                        </div>
                      </td>
                      {!effectiveReadOnly && (
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => handleOpenEdit(acct)}
                              title="Rename or re-parent account"
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button></Allow>
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleActive(acct)}
                              title={acct.active ? 'Deactivate account' : 'Reactivate account'}
                              className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button></Allow>
                            <Allow need="ledger.post"><button
                              type="button"
                              disabled={busy || acct.is_system || isUsed}
                              onClick={() => void handleDeleteAccount(acct)}
                              title={
                                acct.is_system
                                  ? 'System accounts cannot be deleted'
                                  : isUsed
                                    ? 'Used accounts cannot be deleted (deactivate instead)'
                                    : 'Delete unused custom account'
                              }
                              className="p-1.5 rounded hover:bg-red-50 text-red-600 disabled:opacity-30 disabled:hover:bg-transparent"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button></Allow>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-600">
              All automated POS, Inventory, VAT, Depreciation, and Affiliate postings look up
              target accounts using these roles rather than hardcoded account numbers.
            </p>
            {!effectiveReadOnly && (
              <Allow need="ledger.post"><button
                type="button"
                disabled={busy || !roleAssignmentsDirty}
                onClick={() => void handleSaveSystemRoles()}
                className="px-4 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white text-xs font-semibold"
              >
                Save Role Mappings
              </button></Allow>
            )}
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2 px-3 text-left font-semibold">System Role</th>
                  <th className="py-2 px-3 text-left font-semibold">Required Type</th>
                  <th className="py-2 px-3 text-left font-semibold">Mapped Ledger Account</th>
                  <th className="py-2 px-3 text-left font-semibold">Posting Usage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {SYSTEM_ROLE_DEFINITIONS.map((def) => {
                  const candidates = postableByType.get(def.account_type) || [];
                  const currentValue = draftRoles[def.key] || '';
                  return (
                    <tr key={def.key}>
                      <td className="py-2 px-3 font-semibold text-slate-900 whitespace-nowrap">
                        <div>{def.label}</div>
                        <div className="font-mono text-[11px] font-normal text-slate-500">
                          {def.key}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-600">{def.account_type}</td>
                      <td className="py-2 px-3 min-w-[230px]">
                        <MazeSelect
                          disabled={effectiveReadOnly || busy}
                          value={currentValue}
                          onChange={(e) =>
                            setDraftRoles((prev) => ({
                              ...prev,
                              [def.key]: e.target.value,
                            }))
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                        >
                          {candidates.map((acct) => (
                            <option key={acct.account_code} value={acct.account_code}>
                              {acct.account_code} · {acct.name}
                            </option>
                          ))}
                        </MazeSelect>
                      </td>
                      <td className="py-2 px-3 text-slate-600">{def.description}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ---------------- ADD ACCOUNT MODAL ---------------- */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">Add Ledger Account</h4>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <Allow need="ledger.post"><form onSubmit={handleCreateAccount} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Account Code *</label>
                  <input
                    type="text"
                    required
                    value={newCode}
                    onChange={(e) => setNewCode(e.target.value)}
                    placeholder="e.g. 5270"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Parent Header</label>
                  <MazeSelect
                    value={newParentCode}
                    onChange={(e) => setNewParentCode(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">None (Top Level)</option>
                    {parentCandidates.map((p) => (
                      <option key={p.account_code} value={p.account_code}>
                        {p.account_code} · {p.name}
                      </option>
                    ))}
                  </MazeSelect>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">Account Name *</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Cold Chain Packaging Expense"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Account Type</label>
                  <MazeSelect
                    value={newType}
                    onChange={(e) => {
                      const next = e.target.value as ErpAccountType;
                      setNewType(next);
                      setNewNormal(defaultNormalForType(next));
                    }}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    {(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as ErpAccountType[]).map(
                      (t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      )
                    )}
                  </MazeSelect>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Normal Balance</label>
                  <MazeSelect
                    value={newNormal}
                    onChange={(e) => setNewNormal(e.target.value as ErpNormalSide)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="DEBIT">DEBIT</option>
                    <option value="CREDIT">CREDIT</option>
                  </MazeSelect>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">System Role (Optional)</label>
                  <MazeSelect
                    value={newSystemRole}
                    onChange={(e) => setNewSystemRole(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">None</option>
                    {SYSTEM_ROLE_DEFINITIONS.filter((d) => d.account_type === newType).map((d) => (
                      <option key={d.key} value={d.key}>
                        {d.label} ({d.key})
                      </option>
                    ))}
                  </MazeSelect>
                </div>
                <div className="flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newPostable}
                      onChange={(e) => setNewPostable(e.target.checked)}
                      className="rounded border-slate-300 text-[#2EAB48]"
                    />
                    Postable Leaf Account
                  </label>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">Tags (comma separated)</label>
                <input
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="e.g. cold_chain, opex, branch"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                >
                  {busy ? 'Saving...' : 'Create Account'}
                </button>
              </div>
            </form></Allow>
          </div>
        </div>
      )}

      {/* ---------------- EDIT / RENAME ACCOUNT MODAL ---------------- */}
      {editingAccount && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">
                Edit Account · {editingAccount.account_code}
              </h4>
              <button
                type="button"
                onClick={() => setEditingAccount(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <Allow need="ledger.post"><form onSubmit={handleSaveEdit} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-600 mb-1">Account Name *</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">Parent Account</label>
                <MazeSelect
                  value={editParentCode}
                  onChange={(e) => setEditParentCode(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">None (Top Level)</option>
                  {parentCandidates
                    .filter((p) => p.account_code !== editingAccount.account_code)
                    .map((p) => (
                      <option key={p.account_code} value={p.account_code}>
                        {p.account_code} · {p.name}
                      </option>
                    ))}
                </MazeSelect>
              </div>

              <div>
                <label className="block font-medium text-slate-600 mb-1">Tags</label>
                <input
                  type="text"
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={usedSet.has(editingAccount.account_code)}
                  checked={editPostable}
                  onChange={(e) => setEditPostable(e.target.checked)}
                  className="rounded border-slate-300 text-[#2EAB48]"
                />
                Postable Account
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingAccount(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                >
                  {busy ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form></Allow>
          </div>
        </div>
      )}

      {/* ---------------- CSV IMPORT MODAL ---------------- */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">Import Chart of Accounts CSV</h4>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <Allow need="ledger.post"><form onSubmit={handleImportCsv} className="p-5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-600">
                  Columns: <code>account_code,name,account_type,normal_balance,parent_code,level,is_postable,active,tags,system_role</code>
                </span>
                <label className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold text-slate-700 cursor-pointer inline-flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  Choose .csv
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleCsvFileSelect}
                    className="hidden"
                  />
                </label>
              </div>
              <textarea
                rows={8}
                required
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder="Paste CSV exported from Maze or another ERP..."
                className="w-full p-3 rounded-lg border border-slate-200 font-mono text-[11px]"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setImportOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || !csvText.trim()}
                  className="px-4 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] disabled:opacity-50 text-white font-semibold"
                >
                  {busy ? 'Importing...' : 'Import CSV'}
                </button>
              </div>
            </form></Allow>
          </div>
        </div>
      )}
    </section>
  );
};
