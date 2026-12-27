import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Grid3X3,
  LifeBuoy,
  Plus,
  Receipt,
  RefreshCw,
  Router,
  Users,
  Webhook,
  Wifi,
} from 'lucide-react';
import { ispApi } from '../../lib/ispApi.ts';
import {
  evaluateTicketSla,
  kesToMinorInt,
  minorToKesDisplay,
} from '../../shared/isp/engine.ts';
import type {
  IspBootstrapPayload,
  IspConnectionType,
} from '../../shared/isp/types.ts';
import type { IspConsoleSubTab } from './IspFibreConsole.tsx';
import type { VerticalErpModuleId } from '../verticals/VerticalWorkspaceLauncher.tsx';

interface IspInlineWorkbenchProps {
  sessionToken: string;
  onOpenErpModule: (erpTab: VerticalErpModuleId, subTab?: IspConsoleSubTab) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;

export const IspInlineWorkbench: React.FC<IspInlineWorkbenchProps> = ({
  sessionToken,
  onOpenErpModule,
  onNotify,
}) => {
  const [data, setData] = useState<IspBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [quickMode, setQuickMode] = useState<'subscriber' | 'plan'>('subscriber');

  // Quick Subscriber state
  const [qSubName, setQSubName] = useState('');
  const [qSubPhone, setQSubPhone] = useState('');
  const [qSubZone, setQSubZone] = useState('Kilimani');
  const [qSubPppoe, setQSubPppoe] = useState('');
  const [qSubPlanId, setQSubPlanId] = useState('');
  const [qSaving, setQSaving] = useState(false);

  // Quick Plan state
  const [qPlanName, setQPlanName] = useState('');
  const [qPlanConnType, setQPlanConnType] = useState<IspConnectionType>('FIBER');
  const [qPlanDownMbps, setQPlanDownMbps] = useState('25');
  const [qPlanRecurringKes, setQPlanRecurringKes] = useState('2999');
  const [qPlanInstallKes, setQPlanInstallKes] = useState('3000');

  const loadWorkbench = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await ispApi.bootstrap(sessionToken);
      setData(res);
      if (res.plans.length === 0) {
        setQuickMode('plan');
      }
    } catch {
      // Non-blocking while offline or before provisioning
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void loadWorkbench();
  }, [loadWorkbench]);

  useEffect(() => {
    if (data?.plans.length && !qSubPlanId) {
      setQSubPlanId(data.plans[0].id);
    }
  }, [data?.plans, qSubPlanId]);

  const handleQuickCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qPlanName.trim()) {
      onNotify('Enter bandwidth plan name.', 'err');
      return;
    }
    setQSaving(true);
    try {
      const res = await ispApi.savePlan(
        {
          name: qPlanName.trim(),
          connection_type: qPlanConnType,
          download_mbps: Number(qPlanDownMbps || 20),
          upload_mbps: Number(qPlanDownMbps || 20),
          recurring_fee_minor: kesToMinorInt(Number(qPlanRecurringKes || 0)),
          installation_fee_minor: kesToMinorInt(Number(qPlanInstallKes || 0)),
        },
        sessionToken
      );
      onNotify(`Saved broadband plan ${res.plan.name}.`, 'ok');
      setQPlanName('');
      setQSubPlanId(res.plan.id);
      setQuickMode('subscriber');
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save plan.', 'err');
    } finally {
      setQSaving(false);
    }
  };

  const handleQuickOnboardSubscriber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!qSubName.trim() || !qSubPlanId) {
      onNotify('Enter subscriber name and select a bandwidth plan.', 'err');
      return;
    }
    setQSaving(true);
    try {
      const res = await ispApi.saveSubscriber(
        {
          full_name: qSubName.trim(),
          phone: qSubPhone.trim() || undefined,
          estate_zone: qSubZone.trim() || undefined,
          pppoe_username: qSubPppoe.trim() || undefined,
          plan_id: qSubPlanId,
        },
        sessionToken
      );
      onNotify(
        `Onboarded ${res.subscriber.full_name} (${res.subscriber.account_no}).`,
        'ok'
      );
      setQSubName('');
      setQSubPhone('');
      setQSubPppoe('');
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to add subscriber.', 'err');
    } finally {
      setQSaving(false);
    }
  };

  const rpt = data?.reports;
  const pol = data?.resolved_policy;
  const openTickets = (data?.tickets || []).filter(
    (t) => t.status !== 'RESOLVED' && t.status !== 'CLOSED'
  );
  const openInvoices = (data?.invoices || []).filter(
    (i) => i.balance_minor > 0 && i.status !== 'VOID'
  );

  return (
    <div className="rounded-xl border border-cyan-200 bg-cyan-50/40 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-[#0891B2] text-white flex items-center justify-center">
            <Wifi className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              ISP &amp; Fibre NOC Desk — Subscribers, Deferred Revenue (2300), ONTs &amp; SLA
            </h3>
            <p className="text-[11px] text-slate-600">
              Monitor active vs churned links, deferred subscription schedules, ONT/router serials, signed MikroTik/RADIUS webhooks, SLA tickets &amp; POP utilisation.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadWorkbench()}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          Sync Network ({data?.plans.length ?? 0} plans · {data?.subscribers.length ?? 0} subs ·{' '}
          {data?.cpe_inventory.length ?? 0} CPEs)
        </button>
      </div>

      {/* Live KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-bold uppercase text-slate-500">Active Subs / Churn</p>
          <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
            {rpt?.active_subscribers ?? 0} active · {rpt?.churn_rate_pct ?? 0}% churn
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-bold uppercase text-slate-500">ARPU / Cost per Sub</p>
          <p className="text-base font-bold text-[#0891B2] font-mono tabular-nums">
            {fmtKes(rpt?.arpu_minor ?? 0)} · Cost {fmtKes(rpt?.cost_per_subscriber_minor ?? 0)}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-bold uppercase text-slate-500">Deferred (2300) &amp; ONTs</p>
          <p className="text-base font-bold text-slate-900 font-mono tabular-nums">
            {fmtKes(rpt?.total_deferred_liability_minor ?? 0)} · {rpt?.cpe_in_stock_count ?? 0}/
            {rpt?.cpe_assigned_count ?? 0} CPE
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-2.5">
          <p className="text-[10px] font-bold uppercase text-slate-500">SLA &amp; Peak POP Load</p>
          <p className="text-base font-bold text-emerald-800 font-mono tabular-nums">
            {rpt?.sla_compliance_pct ?? 100}% SLA · {rpt?.overall_peak_utilisation_pct ?? 0}% peak
          </p>
        </div>
      </div>

      {pol?.has_unverified_rules && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-700" />
          <span>
            ISP VAT, Excise Duty &amp; SLA policy rules are marked <strong>NEEDS_VERIFICATION</strong>. Review effective-dated rates under <strong>ARPU, Utilisation &amp; Tax</strong> before posting statutory tax charges.
          </span>
        </div>
      )}

      {/* Quick Toggle + Inline Form */}
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setQuickMode('subscriber')}
            className={`px-2.5 py-1 rounded-md font-semibold ${
              quickMode === 'subscriber'
                ? 'bg-[#0891B2] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            Quick Onboard Subscriber
          </button>
          <button
            type="button"
            onClick={() => setQuickMode('plan')}
            className={`px-2.5 py-1 rounded-md font-semibold ${
              quickMode === 'plan'
                ? 'bg-[#0891B2] text-white'
                : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            + Quick Bandwidth Plan ({data?.plans.length ?? 0})
          </button>
        </div>

        {quickMode === 'subscriber' ? (
          <form
            onSubmit={handleQuickOnboardSubscriber}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs"
          >
            <input
              type="text"
              required
              value={qSubName}
              onChange={(e) => setQSubName(e.target.value)}
              placeholder="Subscriber / Estate Client *"
              className="lg:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            />
            <MazeSelect
              required
              value={qSubPlanId}
              onChange={(e) => setQSubPlanId(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="">Select Plan *</option>
              {(data?.plans || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.download_mbps}M)
                </option>
              ))}
            </MazeSelect>
            <input
              type="text"
              value={qSubZone}
              onChange={(e) => setQSubZone(e.target.value)}
              placeholder="Estate / POP Zone"
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            />
            <input
              type="text"
              value={qSubPppoe}
              onChange={(e) => setQSubPppoe(e.target.value)}
              placeholder="PPPoE Username"
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
            />
            <div className="flex gap-1.5">
              <input
                type="text"
                value={qSubPhone}
                onChange={(e) => setQSubPhone(e.target.value)}
                placeholder="07xx..."
                className="w-full min-w-0 px-2 py-2 rounded-lg border border-slate-300 bg-white"
              />
              <button
                type="submit"
                disabled={qSaving || (data?.plans.length ?? 0) === 0}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] disabled:opacity-50 text-white font-bold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{qSaving ? '...' : 'Add'}</span>
              </button>
            </div>
          </form>
        ) : (
          <form
            onSubmit={handleQuickCreatePlan}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs"
          >
            <input
              type="text"
              required
              value={qPlanName}
              onChange={(e) => setQPlanName(e.target.value)}
              placeholder="Plan Name (e.g. Home Fiber 25M) *"
              className="lg:col-span-2 px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            />
            <MazeSelect
              value={qPlanConnType}
              onChange={(e) => setQPlanConnType(e.target.value as IspConnectionType)}
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
            >
              <option value="FIBER">FTTH Fiber</option>
              <option value="WISP">Fixed Wireless (WISP)</option>
              <option value="DEDICATED_DIA">Dedicated DIA</option>
              <option value="HOTSPOT">Hotspot Tier</option>
            </MazeSelect>
            <input
              type="number"
              min="1"
              value={qPlanDownMbps}
              onChange={(e) => setQPlanDownMbps(e.target.value)}
              placeholder="Mbps"
              title="Symmetric Down/Up Mbps"
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
            />
            <input
              type="number"
              min="0"
              value={qPlanRecurringKes}
              onChange={(e) => setQPlanRecurringKes(e.target.value)}
              placeholder="Monthly KES"
              title="Recurring Monthly Fee KES"
              className="px-2.5 py-2 rounded-lg border border-slate-300 bg-white font-mono"
            />
            <div className="flex gap-1.5">
              <input
                type="number"
                min="0"
                value={qPlanInstallKes}
                onChange={(e) => setQPlanInstallKes(e.target.value)}
                placeholder="Install KES"
                title="One-time Installation Fee KES"
                className="w-full min-w-0 px-2 py-2 rounded-lg border border-slate-300 bg-white font-mono"
              />
              <button
                type="submit"
                disabled={qSaving}
                className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] disabled:opacity-50 text-white font-bold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{qSaving ? '...' : 'Save'}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Live Operational Snapshot: Open Tickets/Outages + POP Utilisation / Open AR */}
      {data &&
        (openTickets.length > 0 ||
          (rpt?.pop_utilisation.length ?? 0) > 0 ||
          openInvoices.length > 0 ||
          data.outages.length > 0) && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  Open SLA Tickets &amp; Outage Watch ({openTickets.length} open)
                </span>
                <button
                  type="button"
                  onClick={() => onOpenErpModule('isp', 'tickets_outages')}
                  className="text-[11px] font-bold text-[#0891B2] hover:underline"
                >
                  Open NOC Tickets
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {openTickets.slice(0, 3).map((t) => {
                  const sla = evaluateTicketSla(t);
                  const breached =
                    Boolean(t.response_breached) ||
                    Boolean(t.resolution_breached) ||
                    sla.response_breached ||
                    sla.resolution_breached;
                  return (
                    <div key={t.id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-slate-800">
                        <strong className="font-mono">{t.ticket_no}</strong> · {t.subject}
                      </span>
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          breached ? 'text-rose-700' : 'text-amber-700'
                        }`}
                      >
                        {breached ? 'BREACHED' : t.priority}
                      </span>
                    </div>
                  );
                })}
                {openTickets.length === 0 && (
                  <p className="text-[11px] text-emerald-700 py-1">
                    No open subscriber fault tickets; SLA compliance is {rpt?.sla_compliance_pct ?? 100}%.
                  </p>
                )}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-900">
                  POP Load &amp; Unpaid Billing Watch ({openInvoices.length} open inv)
                </span>
                <button
                  type="button"
                  onClick={() => onOpenErpModule('isp', 'billing_deferred')}
                  className="text-[11px] font-bold text-[#0891B2] hover:underline"
                >
                  Collect / Release 2300
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {(rpt?.pop_utilisation || []).slice(0, 2).map((pop) => (
                  <div key={pop.pop_node} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-slate-800">
                      {pop.pop_node} ({pop.active_sessions} sessions)
                    </span>
                    <span
                      className={`font-mono font-bold shrink-0 tabular-nums ${
                        pop.peak_utilisation_pct >= 80 ? 'text-rose-700' : 'text-[#0E7490]'
                      }`}
                    >
                      {pop.peak_utilisation_pct}% ({pop.peak_throughput_mbps}/{pop.capacity_mbps}M)
                    </span>
                  </div>
                ))}
                {openInvoices.slice(0, 2).map((inv) => {
                  const sub = data.subscribers.find((s) => s.id === inv.subscriber_id);
                  return (
                    <div key={inv.id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-slate-800">
                        <strong className="font-mono">{inv.invoice_no}</strong> · {sub?.full_name || inv.subscriber_id}
                      </span>
                      <span className="font-mono font-bold text-rose-700 shrink-0 tabular-nums">
                        {fmtKes(inv.balance_minor)}
                      </span>
                    </div>
                  );
                })}
                {(rpt?.pop_utilisation.length ?? 0) === 0 && openInvoices.length === 0 && (
                  <p className="text-[11px] text-slate-500 py-1">
                    Log POP utilisation inputs or generate subscriber invoices to track load &amp; AR.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

      {/* Deep-Link Shortcut Strip Matching Real Estate & Tools Verticals */}
      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-cyan-200/70">
        <button
          type="button"
          onClick={() => onOpenErpModule('isp', 'noc_board')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0891B2] text-white text-xs font-semibold hover:bg-[#0E7490]"
        >
          <Grid3X3 className="w-3.5 h-3.5" />
          Zone &amp; NOC Board
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('isp', 'subscribers')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <Users className="w-3.5 h-3.5" />
          Plans &amp; Subscribers
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('isp', 'billing_deferred')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <Receipt className="w-3.5 h-3.5" />
          Billing &amp; Deferred (2300)
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('isp', 'cpe_inventory')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <Router className="w-3.5 h-3.5" />
          Router &amp; ONT Serials
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('isp', 'hotspot_webhooks')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <Webhook className="w-3.5 h-3.5" />
          Hotspot &amp; Webhooks
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('isp', 'tickets_outages')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <LifeBuoy className="w-3.5 h-3.5" />
          SLA Tickets &amp; Outages
        </button>
        <button
          type="button"
          onClick={() => onOpenErpModule('isp', 'reports_policies')}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50"
        >
          <BarChart3 className="w-3.5 h-3.5" />
          ARPU, Utilisation &amp; Tax
        </button>
      </div>
    </div>
  );
};
