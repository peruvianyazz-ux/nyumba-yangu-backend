import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, CheckCircle2, GitBranch, Layers, Plus, Shield, Users, X } from 'lucide-react';
import { ApiHttpError } from '../../lib/api.ts';
import {
  orgRbacApi,
  type OrgStructureResponse,
  type RbacRoleInfo,
  type RbacRolesResponse,
} from '../../lib/orgRbacApi.ts';
import {
  CANONICAL_ROLE_PERMISSIONS,
  type BranchRecord,
  type OrgScopeType,
  type ScopedRoleAssignment,
} from '../../shared/orgRbac/permissions.ts';
import type { VendorStaffMember } from '../../shared/types.ts';

interface BranchStaffRoleManagerProps {
  open: boolean;
  businessId: string;
  businessName?: string;
  staff: VendorStaffMember[];
  token?: string | null;
  onClose: () => void;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

type ManagerTab = 'branches' | 'roles';

function buildPreviewStructure(businessId: string, businessName?: string): OrgStructureResponse {
  const nowIso = new Date().toISOString();
  const displayName = (businessName || 'My Maze Shop').trim() || 'My Maze Shop';
  return {
    ok: true,
    business_id: businessId,
    organisation: {
      id: `org_${businessId}`,
      owner_uid: businessId,
      name: `${displayName} Group`,
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    legal_entities: [
      {
        id: `ent_${businessId}`,
        organisation_id: `org_${businessId}`,
        business_id: businessId,
        legal_name: displayName,
        kra_pin: null,
        registration_no: null,
        tax_regime: 'kenya_vat',
        verification_status: 'NEEDS_VERIFICATION',
        is_default: 1,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
    business: {
      id: businessId,
      owner_uid: businessId,
      organisation_id: `org_${businessId}`,
      legal_entity_id: `ent_${businessId}`,
      business_type: null,
      display_name: displayName,
      default_branch_id: 'main',
      status: 'active',
      created_at: nowIso,
      updated_at: nowIso,
    },
    branches: [
      {
        business_id: businessId,
        id: 'main',
        legal_entity_id: `ent_${businessId}`,
        code: 'MAIN',
        name: 'Main Branch',
        county: null,
        town: null,
        address: null,
        phone: null,
        is_default: 1,
        active: 1,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
    warehouses: [
      {
        business_id: businessId,
        id: 'default',
        branch_id: 'main',
        code: 'WH-MAIN',
        name: 'Main Warehouse',
        is_default: 1,
        active: 1,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
    departments: [
      {
        business_id: businessId,
        id: 'dept_sales',
        branch_id: 'main',
        code: 'SALES',
        name: 'Front Counter & Sales',
        active: 1,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
    terminals: [
      {
        business_id: businessId,
        id: 'term_main_1',
        branch_id: 'main',
        department_id: 'dept_sales',
        code: 'POS-01',
        name: 'Counter Terminal 1',
        device_id: null,
        etims_scu_id: null,
        verification_status: 'NEEDS_VERIFICATION',
        active: 1,
        created_at: nowIso,
        updated_at: nowIso,
      },
    ],
  };
}

function buildPreviewRoles(businessId: string, staff: VendorStaffMember[]): RbacRolesResponse {
  const roles: RbacRoleInfo[] = (
    ['owner', 'manager', 'cashier', 'accountant', 'auditor'] as const
  ).map((code) => ({
    id: code,
    business_id: null,
    code,
    name: code.charAt(0).toUpperCase() + code.slice(1),
    description: null,
    is_system: 1,
    permissions: [...CANONICAL_ROLE_PERMISSIONS[code]],
  }));

  const assignments: ScopedRoleAssignment[] = [
    {
      id: `ra_owner_${businessId}`,
      business_id: businessId,
      subject_uid: businessId,
      subject_type: 'user',
      staff_id: null,
      role_id: 'owner',
      scope_type: 'organisation',
      scope_id: `org_${businessId}`,
      active: true,
      permissions: [...CANONICAL_ROLE_PERMISSIONS.owner],
    },
    ...staff.map((m) => ({
      id: `ra_staff_${m.id}`,
      business_id: businessId,
      subject_uid: m.id,
      subject_type: 'staff' as const,
      staff_id: m.id,
      role_id: m.role,
      scope_type: 'branch' as const,
      scope_id: 'main',
      active: Boolean(m.active),
      permissions: [...(CANONICAL_ROLE_PERMISSIONS[m.role as keyof typeof CANONICAL_ROLE_PERMISSIONS] || [])],
    })),
  ];

  return {
    ok: true,
    business_id: businessId,
    roles,
    assignments,
    staff: staff.map((s) => ({
      id: s.id,
      business_id: businessId,
      name: s.name,
      role: s.role,
      active: s.active ? 1 : 0,
      created: s.created,
    })),
  };
}

export const BranchStaffRoleManager: React.FC<BranchStaffRoleManagerProps> = ({
  open,
  businessId,
  businessName,
  staff,
  token,
  onClose,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<ManagerTab>('branches');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [workerOffline, setWorkerOffline] = useState(false);
  const [error, setError] = useState('');

  const [structure, setStructure] = useState<OrgStructureResponse | null>(null);
  const [rbacData, setRbacData] = useState<RbacRolesResponse | null>(null);

  // Branch form
  const [branchName, setBranchName] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [branchCounty, setBranchCounty] = useState('');
  const [branchTown, setBranchTown] = useState('');

  // Unit form
  const [unitType, setUnitType] = useState<'warehouse' | 'department' | 'terminal'>('warehouse');
  const [unitBranchId, setUnitBranchId] = useState('main');
  const [unitName, setUnitName] = useState('');
  const [unitCode, setUnitCode] = useState('');

  // Role assignment form
  const [subjectUid, setSubjectUid] = useState('');
  const [roleId, setRoleId] = useState('cashier');
  const [scopeType, setScopeType] = useState<OrgScopeType>('branch');
  const [scopeId, setScopeId] = useState('main');

  const loadData = useCallback(async () => {
    if (!open || !businessId) return;
    setLoading(true);
    setError('');
    try {
      const [orgRes, roleRes] = await Promise.all([
        orgRbacApi.getStructure(token),
        orgRbacApi.getRoles(token),
      ]);
      setStructure(orgRes);
      setRbacData(roleRes);
      setWorkerOffline(false);
    } catch (err) {
      if (err instanceof ApiHttpError && err.status === 501) {
        setWorkerOffline(true);
        setStructure(buildPreviewStructure(businessId, businessName));
        setRbacData(buildPreviewRoles(businessId, staff));
      } else {
        setError(err instanceof Error ? err.message : 'Could not load organisation & RBAC data');
        setStructure((prev) => prev || buildPreviewStructure(businessId, businessName));
        setRbacData((prev) => prev || buildPreviewRoles(businessId, staff));
      }
    } finally {
      setLoading(false);
    }
  }, [open, businessId, businessName, staff, token]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const staffOptions = useMemo(() => {
    const merged = new Map<string, { id: string; name: string; role: string; type: 'user' | 'staff' }>();
    merged.set(businessId, {
      id: businessId,
      name: `${businessName || 'Business Owner'} (Owner)`,
      role: 'owner',
      type: 'user',
    });
    for (const s of rbacData?.staff || []) {
      merged.set(s.id, { id: s.id, name: s.name, role: s.role, type: 'staff' });
    }
    for (const s of staff) {
      if (!merged.has(s.id)) {
        merged.set(s.id, { id: s.id, name: s.name, role: s.role, type: 'staff' });
      }
    }
    return Array.from(merged.values());
  }, [businessId, businessName, rbacData?.staff, staff]);

  useEffect(() => {
    if (!subjectUid && staffOptions.length > 0) {
      setSubjectUid(staffOptions[staffOptions.length - 1].id);
    }
  }, [staffOptions, subjectUid]);

  const scopeTargetOptions = useMemo(() => {
    if (!structure) return [{ id: businessId, label: 'Business' }];
    if (scopeType === 'organisation') {
      return structure.organisation
        ? [{ id: structure.organisation.id, label: structure.organisation.name }]
        : [{ id: `org_${businessId}`, label: 'Default Organisation' }];
    }
    if (scopeType === 'entity') {
      return structure.legal_entities.map((e) => ({
        id: e.id,
        label: `${e.legal_name} (${e.verification_status})`,
      }));
    }
    if (scopeType === 'business') {
      return [
        {
          id: structure.business?.id || businessId,
          label: structure.business?.display_name || businessName || businessId,
        },
      ];
    }
    return structure.branches.map((b) => ({
      id: b.id,
      label: `${b.name} (${b.code})`,
    }));
  }, [structure, scopeType, businessId, businessName]);

  useEffect(() => {
    if (scopeTargetOptions.length > 0 && !scopeTargetOptions.some((o) => o.id === scopeId)) {
      setScopeId(scopeTargetOptions[0].id);
    }
  }, [scopeTargetOptions, scopeId]);

  if (!open) return null;

  const handleSaveBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchName.trim()) {
      setError('Enter a branch name');
      return;
    }
    if (workerOffline) {
      setError('Start Cloudflare Worker (`npm run dev:worker`) to save branches to D1.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await orgRbacApi.saveBranch(
        {
          name: branchName.trim(),
          code: branchCode.trim() || undefined,
          county: branchCounty.trim() || undefined,
          town: branchTown.trim() || undefined,
          legal_entity_id: structure?.legal_entities[0]?.id,
        },
        token
      );
      setBranchName('');
      setBranchCode('');
      setBranchCounty('');
      setBranchTown('');
      onNotify?.('Branch saved to D1', 'ok');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save branch');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unitName.trim()) {
      setError('Enter a unit name');
      return;
    }
    if (workerOffline) {
      setError('Start Cloudflare Worker (`npm run dev:worker`) to save units to D1.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await orgRbacApi.saveUnit(
        {
          unit_type: unitType,
          branch_id: unitBranchId || 'main',
          name: unitName.trim(),
          code: unitCode.trim() || undefined,
        },
        token
      );
      setUnitName('');
      setUnitCode('');
      onNotify?.(`${unitType} added`, 'ok');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save org unit');
    } finally {
      setSaving(false);
    }
  };

  const handleAssignRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjectUid || !roleId || !scopeId) {
      setError('Select a staff member, role, and scope target');
      return;
    }
    if (workerOffline) {
      setError('Start Cloudflare Worker (`npm run dev:worker`) to persist RBAC role assignments.');
      return;
    }
    setSaving(true);
    setError('');
    const picked = staffOptions.find((s) => s.id === subjectUid);
    try {
      await orgRbacApi.saveRoleAssignment(
        {
          subject_uid: subjectUid,
          subject_type: picked?.type || 'staff',
          staff_id: picked?.type === 'staff' ? subjectUid : null,
          role_id: roleId,
          scope_type: scopeType,
          scope_id: scopeId,
          active: true,
        },
        token
      );
      onNotify?.('Role assignment saved', 'ok');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save role assignment');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleAssignment = async (assignment: ScopedRoleAssignment) => {
    if (workerOffline) {
      setError('Start Cloudflare Worker (`npm run dev:worker`) to update RBAC assignments.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await orgRbacApi.saveRoleAssignment(
        {
          id: assignment.id,
          subject_uid: assignment.subject_uid,
          subject_type: assignment.subject_type,
          staff_id: assignment.staff_id,
          role_id: assignment.role_id,
          scope_type: assignment.scope_type,
          scope_id: assignment.scope_id,
          active: !assignment.active,
        },
        token
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle assignment');
    } finally {
      setSaving(false);
    }
  };

  const branches: BranchRecord[] = structure?.branches || [];

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Branches and Staff Roles"
    >
      <div className="bg-white rounded-2xl border border-slate-200 max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-xl">
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Building2 className="w-4 h-4 text-[#2EAB48]" />
              Branches, Hierarchy &amp; Staff Roles
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage legal entities, branches, warehouses, terminals, and scoped RBAC permissions.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close branches and roles manager"
            className="p-1.5 text-slate-400 hover:text-slate-700"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 sm:px-5 pt-3 border-b border-slate-100 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('branches')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-t-xl text-xs font-bold border-b-2 transition-colors ${
              activeTab === 'branches'
                ? 'border-[#2EAB48] text-[#248F3B] bg-[#ECF9F0]/60'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" />
            Branches &amp; Units ({branches.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('roles')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-t-xl text-xs font-bold border-b-2 transition-colors ${
              activeTab === 'roles'
                ? 'border-[#2EAB48] text-[#248F3B] bg-[#ECF9F0]/60'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Staff Roles &amp; Scopes ({rbacData?.assignments.length || 0})
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1 min-h-0">
          {workerOffline && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              Local Express dev mode does not serve Worker D1 `/api/v2` routes. Showing local preview; run <code className="font-mono font-semibold">npm run dev:worker</code> to persist changes to D1.
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-[#D92B2B]">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500">Loading hierarchy and RBAC roles...</div>
          ) : activeTab === 'branches' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-[#2EAB48]" />
                    Organisation
                  </p>
                  <p className="text-sm font-bold text-slate-900">
                    {structure?.organisation?.name || `${businessName || 'Maze'} Group`}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500">
                    {structure?.organisation?.id || `org_${businessId}`}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    Default Legal Entity
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-slate-900 truncate">
                      {structure?.legal_entities[0]?.legal_name || businessName || 'Default Entity'}
                    </p>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        structure?.legal_entities[0]?.verification_status === 'VERIFIED'
                          ? 'bg-[#ECF9F0] text-[#248F3B] border border-[#BCE6C6]'
                          : 'bg-amber-100 text-amber-900 border border-amber-300'
                      }`}
                    >
                      {structure?.legal_entities[0]?.verification_status || 'NEEDS_VERIFICATION'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    KRA PIN: {structure?.legal_entities[0]?.kra_pin || 'Pending verification'}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Branches ({branches.length})
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {branches.map((br) => {
                    const whCount = (structure?.warehouses || []).filter((w) => w.branch_id === br.id).length;
                    const deptCount = (structure?.departments || []).filter((d) => d.branch_id === br.id).length;
                    const termCount = (structure?.terminals || []).filter((t) => t.branch_id === br.id).length;
                    return (
                      <div key={br.id} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <p className="font-bold text-slate-900 flex items-center gap-1.5">
                            <span>{br.name}</span>
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                              {br.code}
                            </span>
                            {Boolean(br.is_default) && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#ECF9F0] text-[#248F3B] font-semibold">
                                Default
                              </span>
                            )}
                          </p>
                          <p className="text-slate-500">
                            {[br.town, br.county].filter(Boolean).join(', ') || 'Location not set'} · {whCount} warehouse{whCount === 1 ? '' : 's'} · {deptCount} dept{deptCount === 1 ? '' : 's'} · {termCount} terminal{termCount === 1 ? '' : 's'}
                          </p>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400">{br.id}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <form
                  onSubmit={handleSaveBranch}
                  className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5 space-y-2.5"
                >
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-[#2EAB48]" />
                    Add Branch
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={branchName}
                      onChange={(e) => setBranchName(e.target.value)}
                      placeholder="Branch name (e.g. Westlands)"
                      className="sm:col-span-2 min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                    <input
                      type="text"
                      value={branchCode}
                      onChange={(e) => setBranchCode(e.target.value.toUpperCase())}
                      placeholder="Code (WEST)"
                      className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono"
                    />
                    <input
                      type="text"
                      value={branchTown}
                      onChange={(e) => setBranchTown(e.target.value)}
                      placeholder="Town / Estate"
                      className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                    <input
                      type="text"
                      value={branchCounty}
                      onChange={(e) => setBranchCounty(e.target.value)}
                      placeholder="County (e.g. Nairobi)"
                      className="sm:col-span-2 min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full min-h-[38px] rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
                  >
                    {saving ? 'Saving...' : 'Create Branch'}
                  </button>
                </form>

                <form
                  onSubmit={handleSaveUnit}
                  className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-3.5 space-y-2.5"
                >
                  <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
                    <Plus className="w-3.5 h-3.5 text-[#2EAB48]" />
                    Add Warehouse / Dept / Terminal
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={unitType}
                      onChange={(e) =>
                        setUnitType(e.target.value as 'warehouse' | 'department' | 'terminal')
                      }
                      className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                    >
                      <option value="warehouse">Warehouse</option>
                      <option value="department">Department</option>
                      <option value="terminal">Terminal</option>
                    </select>
                    <select
                      value={unitBranchId}
                      onChange={(e) => setUnitBranchId(e.target.value)}
                      className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={unitName}
                      onChange={(e) => setUnitName(e.target.value)}
                      placeholder="Unit name"
                      className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                    />
                    <input
                      type="text"
                      value={unitCode}
                      onChange={(e) => setUnitCode(e.target.value.toUpperCase())}
                      placeholder="Code"
                      className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full min-h-[38px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold"
                  >
                    {saving ? 'Saving...' : `Add ${unitType}`}
                  </button>
                </form>
              </div>
            </>
          ) : (
            <>
              <form
                onSubmit={handleAssignRole}
                className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-3"
              >
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-[#2EAB48]" />
                  Assign Scoped Staff Role
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <select
                    value={subjectUid}
                    onChange={(e) => setSubjectUid(e.target.value)}
                    className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    {staffOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.role})
                      </option>
                    ))}
                  </select>
                  <select
                    value={roleId}
                    onChange={(e) => setRoleId(e.target.value)}
                    className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    {(rbacData?.roles || [])
                      .filter((r) => r.code !== 'admin')
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                  </select>
                  <select
                    value={scopeType}
                    onChange={(e) => setScopeType(e.target.value as OrgScopeType)}
                    className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    <option value="branch">Branch Scope</option>
                    <option value="business">Business Scope</option>
                    <option value="entity">Legal Entity Scope</option>
                    <option value="organisation">Organisation Scope</option>
                  </select>
                  <select
                    value={scopeId}
                    onChange={(e) => setScopeId(e.target.value)}
                    className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs"
                  >
                    {scopeTargetOptions.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2EAB48] hover:bg-[#248F3B] text-white text-xs font-semibold"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {saving ? 'Saving...' : 'Assign Role'}
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Active &amp; Configured Assignments ({rbacData?.assignments.length || 0})
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {(rbacData?.assignments || []).map((a) => {
                    const subjectLabel =
                      staffOptions.find((s) => s.id === a.subject_uid)?.name || a.subject_uid;
                    return (
                      <div
                        key={a.id}
                        className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                            <span>{subjectLabel}</span>
                            <span className="px-1.5 py-0.5 rounded bg-[#ECF9F0] text-[#248F3B] uppercase text-[10px] font-bold">
                              {a.role_id}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                              {a.scope_type}:{a.scope_id}
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {a.permissions.slice(0, 6).join(', ')}
                            {a.permissions.length > 6 ? ` +${a.permissions.length - 6} more` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleToggleAssignment(a)}
                          className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-semibold ${
                            a.active
                              ? 'border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B]'
                              : 'border-slate-200 bg-slate-50 text-slate-500'
                          }`}
                        >
                          {a.active ? 'Active' : 'Disabled'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
