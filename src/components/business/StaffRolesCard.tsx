import React, { useState } from 'react';
import type { VendorStaffMember, VendorStaffRole } from '../../shared/types.ts';
import { canManageRole, manageableRoles, roleTitle } from '../../shared/orgRbac/assignableRoles.ts';
import { SearchableSelect } from '../SearchableSelect.tsx';

/** Role assignment inside the ERP. Shown only to people who may give roles; the server enforces it. */
export const StaffRolesCard: React.FC<{
  staff: VendorStaffMember[];
  actorRole: string;
  onAssign: (member: VendorStaffMember, role: VendorStaffRole) => Promise<void>;
  onManageStaff: () => void;
}> = ({ staff, actorRole, onAssign, onManageStaff }) => {
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const roles = manageableRoles(actorRole);
  if (!roles.length) return null;
  const q = query.trim().toLowerCase();
  const shown = staff.filter((m) => !q || `${m.name} ${roleTitle(m.role)}`.toLowerCase().includes(q));
  const options = roles.map((r) => ({ value: r.id, label: r.title }));

  const assign = async (member: VendorStaffMember, role: string) => {
    if (!role || role === member.role) return;
    setError('');
    setBusyId(member.id);
    try {
      await onAssign(member, role as VendorStaffRole);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the role');
    } finally {
      setBusyId('');
    }
  };

  return (
    <section aria-label="Staff roles" className="rounded-2xl border border-[var(--maze-border)] bg-[var(--maze-surface)] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[var(--maze-text)]">Staff roles</h2>
        <button type="button" onClick={onManageStaff} className="min-h-[40px] rounded-full bg-[var(--maze-accent)] px-4 text-xs font-semibold text-[var(--maze-accent-ink,#fff)]">
          Add or manage staff
        </button>
      </div>
      {staff.length > 0 && (
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search staff or role" aria-label="Search staff or role" className="w-full min-h-[40px] rounded-xl border border-[var(--maze-border)] bg-[var(--maze-surface)] px-3 text-sm" />
      )}
      {error && <p role="alert" className="text-xs text-[var(--maze-danger)]">{error}</p>}
      {staff.length === 0 && <p className="text-xs text-[var(--maze-text-muted)]">No staff yet.</p>}
      <ul className="space-y-3">
        {shown.map((m) => (
          <li key={m.id} className="space-y-1">
            <p className="text-sm font-semibold text-[var(--maze-text)]">{m.name}</p>
            {m.role !== 'owner' && canManageRole(actorRole, m.role) && busyId !== m.id ? (
              <SearchableSelect
                ariaLabel={`Role for ${m.name}`}
                value={m.role}
                options={options}
                onChange={(role) => void assign(m, role)}
                emptyLabel="Search roles"
                includeEmpty={false}
              />
            ) : (
              <p className="text-xs text-[var(--maze-text-muted)]">{busyId === m.id ? 'Saving…' : roleTitle(m.role)}</p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
};
