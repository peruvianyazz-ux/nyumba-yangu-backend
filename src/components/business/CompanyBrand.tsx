import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api.ts';
import { DETAIL_LABELS, type CompanyBranding } from '../../shared/orgRegistry/branding.ts';
import { ProfilePageEditor } from './ProfilePageEditor.tsx';

/** The company's saved look and the signed-in person's role. `reload` picks up a fresh save. */
export function useCompanyBranding(token: string | null, actorKey = '') {
  const [state, setState] = useState<{ branding: CompanyBranding | null; role: string | null }>({ branding: null, role: null });
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let cancelled = false;
    api.getBranding(token)
      .then((res) => { if (!cancelled) setState({ branding: res.branding, role: res.actor_role }); })
      .catch(() => undefined); // The default look stays if this cannot be loaded.
    return () => { cancelled = true; };
  }, [token, version, actorKey]);
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  return { ...state, reload };
}

export const CompanyBrandBanner: React.FC<{ branding: CompanyBranding | null }> = ({ branding }) => {
  if (!branding) return null;
  const { company_name, logo, description, colors, details } = branding;
  if (!logo && !description && !colors.length && !details.length) return null;
  return (
    <section aria-label="Company" className="rounded-2xl border border-[var(--maze-border)] bg-[var(--maze-surface)] overflow-hidden">
      {colors.length > 0 && (
        <div aria-hidden="true" className="flex h-2">
          {colors.map((c, i) => <span key={i} className="flex-1" style={{ backgroundColor: c }} />)}
        </div>
      )}
      <div className="flex items-start gap-3 p-3">
        {logo && <img src={logo} alt="" className="h-14 w-14 shrink-0 rounded-xl object-contain bg-white" />}
        <div className="min-w-0 space-y-1">
          <p className="text-base font-bold text-[var(--maze-text)] break-words">{company_name}</p>
          {description && <p className="text-xs text-[var(--maze-text-muted)] whitespace-pre-line line-clamp-3">{description}</p>}
          {details.length > 0 && (
            <ul className="text-xs text-[var(--maze-text-muted)] break-words">
              {details.map((d) => <li key={d.key}><span className="font-semibold">{DETAIL_LABELS[d.key]}:</span> {d.value}</li>)}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
};

/** Small settings widget; the full editor opens over the whole screen. */
export const CompanyDashboardWidget: React.FC<{
  token: string | null;
  branding: CompanyBranding | null;
  defaultName: string;
  onSaved: () => void;
}> = ({ token, branding, defaultName, onSaved }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full flex items-center gap-3 rounded-[12px] border border-[var(--maze-border)] bg-[var(--maze-surface)] p-3 text-left"
      >
        {branding?.logo && <img src={branding.logo} alt="" className="h-10 w-10 rounded-lg object-contain bg-white" />}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-[var(--maze-text)]">Company dashboard</span>
          <span className="block text-xs text-[var(--maze-text-muted)]">Name, logo, colours and business details</span>
        </span>
        <span aria-hidden="true">›</span>
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Company dashboard" className="fixed inset-0 z-50 overflow-y-auto bg-[var(--maze-surface)]">
          <div className="mx-auto max-w-2xl p-4 pb-16 space-y-4">
            <button type="button" onClick={() => setOpen(false)} className="min-h-[44px] text-sm underline">Back to settings</button>
            <ProfilePageEditor token={token} canManage defaultName={defaultName} onSaved={onSaved} />
          </div>
        </div>
      )}
    </>
  );
};
