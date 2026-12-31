import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Clock3, Laptop, RefreshCw, ShieldCheck, Smartphone, Tablet, Users, Wifi, WifiOff } from 'lucide-react';
import { api } from '../lib/api.ts';

type Device = { device_id: string; branch_id: string; label: string; platform: string; last_seen: string; last_sync_at: string | null };
function dateLabel(value: string | null | undefined): string {
  if (!value) return 'No successful sync recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
}
function deviceState(value: string): { label: string; tone: string } {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return { label: 'Unknown', tone: 'text-slate-500 bg-slate-100' };
  const age = Date.now() - timestamp;
  if (age <= 5 * 60_000) return { label: 'Recently active', tone: 'text-emerald-700 bg-emerald-50' };
  if (age <= 60 * 60_000) return { label: 'Idle', tone: 'text-amber-700 bg-amber-50' };
  return { label: 'Stale', tone: 'text-rose-700 bg-rose-50' };
}
function DeviceGlyph({ platform }: { platform: string }) {
  const value = platform.toLowerCase();
  if (/android|ios|phone|mobile/.test(value)) return <Smartphone className="h-4 w-4" />;
  if (/tablet|ipad/.test(value)) return <Tablet className="h-4 w-4" />;
  return <Laptop className="h-4 w-4" />;
}
export interface ItAdminWorkspaceProps {
  token: string | null; businessName: string; online: boolean;
  onOpenStaff: () => void; onNotify: (message: string, tone?: 'ok' | 'err') => void;
}
export const ItAdminWorkspace: React.FC<ItAdminWorkspaceProps> = ({ token, businessName, online, onOpenStaff, onNotify }) => {
  const [devices, setDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const loadDevices = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    setError('');
    try { const result = await api.listPosDevices(token); setDevices(result.devices || []); }
    catch (err) {
      const message = err instanceof Error ? err.message : 'Could not load registered devices.';
      setError(message); if (quiet) onNotify(message, 'err');
    } finally { setLoading(false); setRefreshing(false); }
  }, [token, onNotify]);
  useEffect(() => { void loadDevices(); }, [loadDevices]);
  const recentlyActive = useMemo(() => devices.filter((device) => Date.now() - Date.parse(device.last_seen) <= 5 * 60_000).length, [devices]);
  const neverSynced = useMemo(() => devices.filter((device) => !device.last_sync_at).length, [devices]);
  return (
    <div className="mx-auto w-full max-w-6xl space-y-5" data-testid="it-admin-workspace">
      <header className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-slate-500"><ShieldCheck className="h-4 w-4" /> Technical operations</div>
            <h1 className="mt-2 text-xl font-semibold text-slate-900">IT & Systems Administration</h1>
            <p className="mt-1 text-sm text-slate-600">{businessName} · Device health and staff sign-in support</p>
          </div>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${online ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>
            {online ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}{online ? 'Connected' : 'Offline'}
          </span>
        </div>
      </header>
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <article className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2 text-xs text-slate-500"><Laptop className="h-4 w-4" /> Registered devices</div><p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{devices.length}</p><p className="mt-1 text-xs text-slate-500">Business device inventory</p></article>
        <article className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2 text-xs text-slate-500"><Activity className="h-4 w-4" /> Recently active</div><p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{recentlyActive}</p><p className="mt-1 text-xs text-slate-500">Seen in the last five minutes</p></article>
        <article className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2 text-xs text-slate-500"><Clock3 className="h-4 w-4" /> Never synced</div><p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{neverSynced}</p><p className="mt-1 text-xs text-slate-500">No successful sync timestamp</p></article>
      </section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <div><h2 className="text-sm font-semibold text-slate-900">Device inventory & sync freshness</h2><p className="mt-1 text-xs text-slate-500">Stable app/device IDs, platform labels and server-reported activity.</p></div>
          <button type="button" onClick={() => void loadDevices(true)} disabled={refreshing || !online} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh</button>
        </div>
        {loading ? <div className="p-6 text-sm text-slate-500">Loading registered devices…</div> : error ? <div className="p-6 text-sm text-rose-700">{error}</div> : devices.length === 0 ? <div className="p-6 text-sm text-slate-500">No registered devices yet. Devices appear after the app completes its first online registration.</div> : (
          <div className="divide-y divide-slate-100">
            {devices.map((device) => {
              const state = deviceState(device.last_seen);
              return <article key={device.device_id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 items-start gap-3"><span className="mt-0.5 rounded-lg bg-slate-100 p-2 text-slate-600"><DeviceGlyph platform={device.platform || ''} /></span><div className="min-w-0"><h3 className="truncate text-sm font-semibold text-slate-900">{device.label || 'Maze device'}</h3><p className="mt-0.5 break-all font-mono text-[11px] text-slate-500">{device.device_id}</p><p className="mt-1 text-xs text-slate-600">{device.platform || 'Unknown platform'} · Branch {device.branch_id || '—'}</p><p className="mt-1 text-xs text-slate-500">Last sync: {dateLabel(device.last_sync_at)}</p></div></div>
                <div className="text-left sm:text-right"><span className={`inline-flex rounded-full px-2 py-1 text-[11px] font-semibold ${state.tone}`}>{state.label}</span><p className="mt-1 text-xs text-slate-500">Seen: {dateLabel(device.last_seen)}</p></div>
              </article>;
            })}
          </div>
        )}
      </section>
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-start gap-3"><span className="rounded-lg bg-slate-100 p-2 text-slate-700"><Users className="h-4 w-4" /></span><div><h2 className="text-sm font-semibold text-slate-900">Staff sign-in support</h2><p className="mt-1 max-w-2xl text-xs leading-5 text-slate-600">Issue or reissue Company IDs and passwords for eligible staff. Reissuing credentials invalidates their previous staff sign-in token. Employment records, role assignment and termination remain with the owner and HR.</p></div></div><button type="button" onClick={onOpenStaff} className="min-h-10 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-700">Manage staff sign-ins</button></div>
      </section>
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">Security boundary: this workspace does not expose business records, finance, integration secrets or owner account sessions. Device identity is an app-generated identifier, not proof of physical hardware identity.</p>
    </div>
  );
};
