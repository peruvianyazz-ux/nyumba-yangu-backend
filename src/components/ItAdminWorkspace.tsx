import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Clock3, Laptop, RefreshCw, ShieldCheck, Smartphone, Tablet, Users, Wifi, WifiOff } from 'lucide-react';
import { api } from '../lib/api.ts';
import type { VendorStaffMember } from '../shared/types.ts';

type Device = { device_id: string; branch_id: string; label: string; platform: string; last_seen: string; last_sync_at: string | null; revoked_at: string | null };
function dateLabel(value: string | null | undefined): string {
  if (!value) return 'No successful sync recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
}
function deviceState(value: string, revokedAt?: string | null): { label: string; tone: string } {
  if (revokedAt) return { label: 'Revoked', tone: 'text-rose-800 bg-rose-100' };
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
  const [staff, setStaff] = useState<VendorStaffMember[]>([]);
  const [syncQueues, setSyncQueues] = useState<Array<{ branch_id: string; status: string; count: number; latest_update: string | null }>>([]);
  const [securityEvents, setSecurityEvents] = useState<Array<{ event_type: string; entity_type: string; entity_id: string; actor_role: string | null; created_at: string }>>([]);
  const [staffSessions, setStaffSessions] = useState<Array<{
    session_id: string; staff_id: string; staff_name: string; staff_role: string; device_label: string;
    device_id: string | null; device_type: string | null; device_name: string | null; os: string | null;
    os_version: string | null; browser: string | null; browser_version: string | null; firmware: string | null;
    created: string; last_seen: string; expires: number;
  }>>([]);
  const [integrations, setIntegrations] = useState<{ etims: string; mpesa: string; card: string } | null>(null);
  const [confirmDeviceId, setConfirmDeviceId] = useState<string | null>(null);
  const [registerOpen, setRegisterOpen] = useState(false);
  const [registerDeviceId, setRegisterDeviceId] = useState('');
  const [registerDeviceLabel, setRegisterDeviceLabel] = useState('');
  const [registerDevicePlatform, setRegisterDevicePlatform] = useState('web');
  const [registerBranchId, setRegisterBranchId] = useState('');
  const [registering, setRegistering] = useState(false);
  const [confirmStaffId, setConfirmStaffId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const loadDevices = useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    setError('');
    try { const result = await api.listPosDevices(token); setDevices(result.devices || []); }
    catch (err) {
      const message = err instanceof Error ? err.message : 'Could not load registered devices.';
      setError(message); if (quiet) onNotify(message, 'err');
    } finally { setLoading(false); setRefreshing(false); }
  }, [token, onNotify]);
  const loadOperations = useCallback(async () => {
    const results = await Promise.allSettled([
      api.listStaff(token), api.getItAdminSyncHealth(token), api.getItAdminSecurityEvents(token),
      api.getItAdminIntegrations(token), api.getItAdminStaffSessions(token),
    ]);
    if (results[0].status === 'fulfilled') setStaff(results[0].value.staff || []);
    if (results[1].status === 'fulfilled') setSyncQueues(results[1].value.queues || []);
    if (results[2].status === 'fulfilled') setSecurityEvents(results[2].value.events || []);
    if (results[3].status === 'fulfilled') setIntegrations(results[3].value.integrations || null);
    if (results[4].status === 'fulfilled') setStaffSessions(results[4].value.sessions || []);
    if (results.some((result) => result.status === 'rejected')) onNotify('Some IT diagnostics could not be loaded. Check your connection and refresh.', 'err');
  }, [token, onNotify]);
  useEffect(() => { void loadDevices(); void loadOperations(); }, [loadDevices, loadOperations]);

  const revokeDevice = async (deviceId: string) => {
    setActionBusy(deviceId);
    try { await api.revokePosDevice(token, { device_id: deviceId, reason: 'Revoked by IT administrator' }); onNotify('Device access revoked.', 'ok'); setConfirmDeviceId(null); await loadDevices(true); }
    catch (err) { onNotify(err instanceof Error ? err.message : 'Could not revoke device.', 'err'); }
    finally { setActionBusy(null); }
  };
  const registerDevice = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const deviceId = registerDeviceId.trim();
    const label = registerDeviceLabel.trim();
    if (!deviceId || !label) { onNotify('Enter the device ID and a display name.', 'err'); return; }
    setRegistering(true);
    try {
      await api.registerPosDevice(token, {
        device_id: deviceId, label, platform: registerDevicePlatform,
        ...(registerBranchId.trim() ? { branch_id: registerBranchId.trim() } : {}),
      });
      onNotify('Device registered.', 'ok');
      setRegisterDeviceId(''); setRegisterDeviceLabel(''); setRegisterBranchId('');
      setRegisterOpen(false);
      await loadDevices(true);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not register device.', 'err');
    } finally { setRegistering(false); }
  };
  const revokeStaffSessions = async (staffId: string) => {
    setActionBusy(staffId);
    try { await api.revokeStaffSessions(token, staffId); onNotify('All staff sessions revoked.', 'ok'); setConfirmStaffId(null); await loadOperations(); }
    catch (err) { onNotify(err instanceof Error ? err.message : 'Could not revoke staff sessions.', 'err'); }
    finally { setActionBusy(null); }
  };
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
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => setRegisterOpen((open) => !open)} disabled={!online} className="inline-flex min-h-10 items-center rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-50">{registerOpen ? 'Close registration' : 'Register device'}</button>
            <button type="button" onClick={() => void loadDevices(true)} disabled={refreshing || !online} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700 disabled:opacity-50"><RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} /> Refresh</button>
          </div>
        </div>
        {registerOpen && <form onSubmit={(event) => void registerDevice(event)} className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50 p-4 sm:grid-cols-2">
          <label className="text-xs font-medium text-slate-700">Stable Maze device ID
            <input value={registerDeviceId} onChange={(event) => setRegisterDeviceId(event.target.value)} required maxLength={96} autoComplete="off" className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" placeholder="Device ID from the target device" />
          </label>
          <label className="text-xs font-medium text-slate-700">Device display name
            <input value={registerDeviceLabel} onChange={(event) => setRegisterDeviceLabel(event.target.value)} required maxLength={120} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" placeholder="e.g. Front counter tablet" />
          </label>
          <label className="text-xs font-medium text-slate-700">Platform
            <select value={registerDevicePlatform} onChange={(event) => setRegisterDevicePlatform(event.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm">
              <option value="web">Web browser</option><option value="android">Android</option><option value="ios">iOS</option><option value="windows">Windows</option><option value="macos">macOS</option><option value="linux">Linux</option>
            </select>
          </label>
          <label className="text-xs font-medium text-slate-700">Branch ID (optional)
            <input value={registerBranchId} onChange={(event) => setRegisterBranchId(event.target.value)} maxLength={96} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm" placeholder="Default branch if blank" />
          </label>
          <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-xl text-[11px] leading-5 text-slate-500">Use the stable app-generated ID shown on the target device. A different ID will register a separate device, not identify the physical hardware.</p>
            <button type="submit" disabled={registering || !online} className="min-h-10 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white disabled:opacity-50">{registering ? 'Registering…' : 'Confirm registration'}</button>
          </div>
        </form>}
        {loading ? <div className="p-6 text-sm text-slate-500">Loading registered devices…</div> : error ? <div className="p-6 text-sm text-rose-700">{error}</div> : devices.length === 0 ? <div className="p-6 text-sm text-slate-500">No registered devices yet. Devices appear after the app completes its first online registration.</div> : (
          <div className="divide-y divide-slate-100">
            {devices.map((device) => {
              const state = deviceState(device.last_seen, device.revoked_at);
              return <article key={device.device_id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="flex min-w-0 items-start gap-3"><span className="mt-0.5 rounded-lg bg-slate-100 p-2 text-slate-600"><DeviceGlyph platform={device.platform || ''} /></span><div className="min-w-0"><h3 className="truncate text-sm font-semibold text-slate-900">{device.label || 'Maze device'}</h3><p className="mt-0.5 break-all font-mono text-[11px] text-slate-500">{device.device_id}</p><p className="mt-1 text-xs text-slate-600">{device.platform || 'Unknown platform'} · Branch {device.branch_id || '—'}</p><p className="mt-1 text-xs text-slate-500">Last sync: {dateLabel(device.last_sync_at)}</p></div></div>
                <div className="text-left sm:text-right"><span className={`inline-flex rounded-full px-2 py-1 text-[11px] font-semibold ${state.tone}`}>{state.label}</span><p className="mt-1 text-xs text-slate-500">Seen: {dateLabel(device.last_seen)}</p>{!device.revoked_at && <div className="mt-2">{confirmDeviceId === device.device_id ? <div className="flex gap-2 sm:justify-end"><button type="button" onClick={() => setConfirmDeviceId(null)} className="text-xs text-slate-500">Cancel</button><button type="button" disabled={actionBusy === device.device_id} onClick={() => void revokeDevice(device.device_id)} className="text-xs font-semibold text-rose-700 disabled:opacity-50">Confirm revoke</button></div> : <button type="button" onClick={() => setConfirmDeviceId(device.device_id)} className="text-xs font-semibold text-rose-700">Revoke device</button>}</div>}</div>
              </article>;
            })}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-900">Signed-in staff devices</h2>
          <p className="mt-1 text-xs text-slate-500">Browser, operating system and app-generated device identity for active staff sessions. Firmware is shown only when the platform supplies it.</p>
        </div>
        {staffSessions.length === 0 ? <p className="p-4 text-sm text-slate-500">No active staff sessions with device details yet. Older sessions may not have metadata.</p> : (
          <div className="divide-y divide-slate-100">
            {staffSessions.map((session) => (
              <article key={session.session_id} className="flex flex-wrap items-start justify-between gap-3 p-4">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">{session.staff_name} · {session.staff_role}</p>
                  <p className="mt-1 text-xs text-slate-600">{session.device_name || session.device_label} · {session.device_type || 'Device type unavailable'}</p>
                  <p className="mt-1 text-xs text-slate-500">{[session.os && [session.os, session.os_version].filter(Boolean).join(' '), session.browser && [session.browser, session.browser_version].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || 'Browser and OS details unavailable'}</p>
                  <p className="mt-1 break-all font-mono text-[10px] text-slate-400">{session.device_id || 'Stable device ID unavailable for this session'}</p>
                  {session.firmware && <p className="mt-1 text-[10px] text-slate-500">Firmware: {session.firmware}</p>}
                </div>
                <div className="text-right text-xs text-slate-500">
                  <p>Last active: {dateLabel(session.last_seen)}</p>
                  <p className="mt-1">Signed in: {dateLabel(session.created)}</p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 p-4"><h2 className="text-sm font-semibold text-slate-900">Staff account security</h2><p className="mt-1 text-xs text-slate-500">Lockout state and failed-attempt counters only; passwords and credential hashes are never exposed.</p></div>
        {staff.length === 0 ? <p className="p-4 text-sm text-slate-500">No staff accounts found.</p> : <div className="divide-y divide-slate-100">{staff.map((member) => {
          const locked = Boolean(member.permanently_locked || (member.locked_until && member.locked_until > Date.now() / 1000));
          const canRevoke = !['owner', 'admin', 'it_admin'].includes(member.role);
          return <div key={member.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div className="min-w-0"><p className="text-sm font-semibold text-slate-900">{member.name}</p><p className="mt-0.5 text-xs text-slate-500">{member.role} · {member.active ? 'Active' : 'Inactive'} · {member.failed_attempts || 0} failed attempts</p><p className={locked ? 'mt-1 text-xs font-semibold text-rose-700' : 'mt-1 text-xs text-slate-500'}>{member.permanently_locked ? 'Permanently locked' : locked ? 'Temporary lockout' : 'No active lockout'}</p></div>{canRevoke && member.active && <div>{confirmStaffId === member.id ? <div className="flex gap-2"><button type="button" onClick={() => setConfirmStaffId(null)} className="text-xs text-slate-500">Cancel</button><button type="button" disabled={actionBusy === member.id} onClick={() => void revokeStaffSessions(member.id)} className="text-xs font-semibold text-rose-700 disabled:opacity-50">Confirm revoke</button></div> : <button type="button" onClick={() => setConfirmStaffId(member.id)} className="text-xs font-semibold text-rose-700">Revoke sessions</button>}</div>}</div>;
        })}</div>}
      </section>
      <section className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <article className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="text-sm font-semibold text-slate-900">Sync queue diagnostics</h2><p className="mt-1 text-xs text-slate-500">Aggregate counts only. Job payloads and retry controls are not exposed.</p>{syncQueues.length ? <div className="mt-3 space-y-2">{syncQueues.map((queue, index) => <div key={queue.branch_id + '-' + queue.status + '-' + index} className="flex items-center justify-between gap-3 text-xs"><span className="text-slate-600">{queue.branch_id} · {queue.status}</span><strong className="tabular-nums text-slate-900">{queue.count}</strong></div>)}</div> : <p className="mt-3 text-xs text-slate-500">No queued jobs or diagnostics unavailable.</p>}</article>
        <article className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="text-sm font-semibold text-slate-900">Integration configuration</h2><p className="mt-1 text-xs text-slate-500">Configuration presence only; no credentials or live connection tests are exposed.</p><div className="mt-3 space-y-2">{(['etims', 'mpesa', 'card'] as const).map((key) => <div key={key} className="flex items-center justify-between text-xs"><span className="uppercase text-slate-600">{key === 'mpesa' ? 'M-Pesa' : key === 'etims' ? 'KRA eTIMS' : 'Card terminal'}</span><strong className="text-slate-900">{integrations?.[key] || 'unknown'}</strong></div>)}</div></article>
      </section>
      <section className="rounded-xl border border-slate-200 bg-white p-4"><h2 className="text-sm font-semibold text-slate-900">Recent security activity</h2>{securityEvents.length ? <div className="mt-3 divide-y divide-slate-100">{securityEvents.map((event, index) => <div key={event.event_type + '-' + event.entity_id + '-' + index} className="flex flex-wrap justify-between gap-2 py-2 text-xs"><span className="text-slate-700">{event.event_type} · {event.entity_id}</span><span className="text-slate-500">{event.actor_role || 'system'} · {dateLabel(event.created_at)}</span></div>)}</div> : <p className="mt-2 text-xs text-slate-500">No recorded staff or device security events.</p>}</section>
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-start gap-3"><span className="rounded-lg bg-slate-100 p-2 text-slate-700"><Users className="h-4 w-4" /></span><div><h2 className="text-sm font-semibold text-slate-900">Staff sign-in support</h2><p className="mt-1 max-w-2xl text-xs leading-5 text-slate-600">Issue or reissue Company IDs and passwords for eligible staff. Reissuing credentials invalidates their previous staff sign-in token. Employment records, role assignment and termination remain with the owner and HR.</p></div></div><button type="button" onClick={onOpenStaff} className="min-h-10 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-700">Manage staff sign-ins</button></div>
      </section>
      <p className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs leading-5 text-slate-600">Security boundary: this workspace does not expose business records, finance, integration secrets or owner account sessions. Device identity is an app-generated identifier, not proof of physical hardware identity.</p>
    </div>
  );
};
