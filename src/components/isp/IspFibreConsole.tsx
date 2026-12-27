import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PasswordInput } from '../ui/PasswordInput.tsx';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Cpu,
  Grid3X3,
  KeyRound,
  LifeBuoy,
  Network,
  Plus,
  Receipt,
  RefreshCw,
  Router,
  Send,
  ShieldAlert,
  Ticket,
  Users,
  Webhook,
  Wifi,
} from 'lucide-react';
import { IspZoneSubscriberBoard } from './IspZoneSubscriberBoard.tsx';
import { ispApi } from '../../lib/ispApi.ts';
import {
  evaluateTicketSla,
  kesToMinorInt,
  minorToKesDisplay,
} from '../../shared/isp/engine.ts';
import type {
  IspBootstrapPayload,
  IspConnectionType,
  IspCpeDeviceType,
  IspCpeStatus,
  IspPaymentMethod,
  IspPolicyRuleKey,
  IspPolicyVerificationStatus,
  IspSubscriberStatus,
  IspTicketCategory,
  IspTicketPriority,
  IspTicketStatus,
  IspWebhookProtocol,
} from '../../shared/isp/types.ts';

export type IspConsoleSubTab =
  | 'noc_board'
  | 'subscribers'
  | 'billing_deferred'
  | 'cpe_inventory'
  | 'hotspot_webhooks'
  | 'tickets_outages'
  | 'reports_policies';

interface IspFibreConsoleProps {
  sessionToken?: string | null;
  shopName?: string;
  isReadOnlyRole?: boolean;
  initialSubTab?: IspConsoleSubTab;
  requestedNonce?: number;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const IspFibreConsole: React.FC<IspFibreConsoleProps> = ({
  sessionToken,
  shopName,
  isReadOnlyRole = false,
  initialSubTab,
  requestedNonce,
  onNotify,
  onRefreshErp,
}) => {
  const [subTab, setSubTab] = useState<IspConsoleSubTab>(initialSubTab || 'noc_board');
  const [data, setData] = useState<IspBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, requestedNonce]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await ispApi.bootstrap(sessionToken);
      setData(res);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load ISP ERP console.', 'err');
    } finally {
      setLoading(false);
    }
  }, [onNotify, sessionToken]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // --- Form States ---
  // Plan form
  const [planCode, setPlanCode] = useState('');
  const [planName, setPlanName] = useState('');
  const [planConnType, setPlanConnType] = useState<IspConnectionType>('FIBER');
  const [planDownMbps, setPlanDownMbps] = useState('20');
  const [planUpMbps, setPlanUpMbps] = useState('20');
  const [planFupGb, setPlanFupGb] = useState('0');
  const [planCycleDays, setPlanCycleDays] = useState('30');
  const [planRecurringKes, setPlanRecurringKes] = useState('2500');
  const [planInstallKes, setPlanInstallKes] = useState('3000');
  const [planSlaRespMins, setPlanSlaRespMins] = useState('60');
  const [planSlaResHours, setPlanSlaResHours] = useState('24');

  // Subscriber form
  const [subName, setSubName] = useState('');
  const [subPhone, setSubPhone] = useState('');
  const [subPlanId, setPlanIdForSub] = useState('');
  const [subPppoe, setSubPppoe] = useState('');
  const [subZone, setSubZone] = useState('Kilimani');
  const [subAddress, setSubAddress] = useState('');
  const [subBillingDay, setSubBillingDay] = useState('1');
  const [subSearch, setSubSearch] = useState('');

  // Billing & Deferred form
  const [billSubId, setBillSubId] = useState('');
  const [billIncludeInstall, setBillIncludeInstall] = useState(true);
  const [billIncludeRecurring, setBillIncludeRecurring] = useState(true);
  const [billDeferRevenue, setBillDeferRevenue] = useState(true);
  const [billPeriodCount, setBillPeriodCount] = useState('3');
  const [payInvId, setPayInvId] = useState('');
  const [payAmountKes, setPayAmountKes] = useState('');
  const [payMethod, setPayMethod] = useState<IspPaymentMethod>('mpesa');
  const [payRef, setPayRef] = useState('');

  // CPE form
  const [cpeSerial, setCpeSerial] = useState('');
  const [cpeMac, setCpeMac] = useState('');
  const [cpeType, setCpeType] = useState<IspCpeDeviceType>('ONT');
  const [cpeModel, setCpeModel] = useState('');
  const [cpeCostKes, setCpeCostKes] = useState('4500');
  const [cpeAssignTargets, setCpeAssignTargets] = useState<Record<string, string>>({});

  // Hotspot & Webhook form
  const [hsProfile, setHsProfile] = useState('1DAY-UNLIMITED');
  const [hsQty, setHsQty] = useState('10');
  const [hsDurationMins, setHsDurationMins] = useState('1440');
  const [hsDataCapMb, setHsDataCapMb] = useState('0');
  const [hsPriceKes, setHsPriceKes] = useState('50');
  const [hsPayMethod, setHsPayMethod] = useState<IspPaymentMethod>('mpesa');
  const [whName, setWhName] = useState('MikroTik / RADIUS Provisioning Bridge');
  const [whUrl, setWhUrl] = useState('https://radius-bridge.example.co.ke/webhooks/maze-isp');
  const [whProtocol, setWhProtocol] = useState<IspWebhookProtocol>('RADIUS_BRIDGE');
  const [whSecret, setWhSecret] = useState('');
  const [whDeliverLive, setWhDeliverLive] = useState(false);

  // Tickets & Outages form
  const [tktSubId, setTktSubId] = useState('');
  const [tktCat, setTktCat] = useState<IspTicketCategory>('LOS_RED_LIGHT');
  const [tktPriority, setTktPriority] = useState<IspTicketPriority>('HIGH');
  const [tktSubject, setTktSubject] = useState('');
  const [outZone, setOutZone] = useState('Kilimani');
  const [outTitle, setOutTitle] = useState('');
  const [outCause, setOutCause] = useState('Fiber cut on feeder trunk');
  const [outMinutes, setOutMinutes] = useState('240');

  // Network Utilisation form
  const [utPopNode, setUtPopNode] = useState('POP-KILIMANI-OLT1');
  const [utCapMbps, setUtCapMbps] = useState('10000');
  const [utPeakMbps, setUtPeakMbps] = useState('6800');
  const [utAvgMbps, setUtAvgMbps] = useState('3400');
  const [utSessions, setUtSessions] = useState('420');
  const [utBwCostKes, setUtBwCostKes] = useState('120000');
  const [utTowerCostKes, setUtTowerCostKes] = useState('45000');

  // Policy edits
  const [polKey, setPolKey] = useState<IspPolicyRuleKey>('ISP_VAT_RATE_BPS');
  const [polValInt, setPolValInt] = useState('0');
  const [polTextVal, setPolTextVal] = useState('');
  const [polVerStatus, setPolVerStatus] = useState<IspPolicyVerificationStatus>('NEEDS_VERIFICATION');

  const plansById = useMemo(() => {
    const map = new Map<string, IspBootstrapPayload['plans'][number]>();
    for (const p of data?.plans || []) map.set(p.id, p);
    return map;
  }, [data?.plans]);

  const subsById = useMemo(() => {
    const map = new Map<string, IspBootstrapPayload['subscribers'][number]>();
    for (const s of data?.subscribers || []) map.set(s.id, s);
    return map;
  }, [data?.subscribers]);

  useEffect(() => {
    if (data?.plans.length && !subPlanId) {
      setPlanIdForSub(data.plans[0].id);
    }
    if (data?.subscribers.length) {
      if (!billSubId) setBillSubId(data.subscribers[0].id);
      if (!tktSubId) setTktSubId(data.subscribers[0].id);
    }
    if (data?.invoices.length && !payInvId) {
      const openInv = data.invoices.find((i) => i.balance_minor > 0);
      if (openInv) {
        setPayInvId(openInv.id);
        setPayAmountKes(String(minorToKesDisplay(openInv.balance_minor)));
      }
    }
  }, [data, subPlanId, billSubId, tktSubId, payInvId]);

  const filteredSubs = useMemo(() => {
    const list = data?.subscribers || [];
    const q = subSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        s.account_no.toLowerCase().includes(q) ||
        (s.estate_zone || '').toLowerCase().includes(q) ||
        (s.pppoe_username || '').toLowerCase().includes(q)
    );
  }, [data?.subscribers, subSearch]);

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    if (!planName.trim()) {
      onNotify('Enter a bandwidth plan name.', 'err');
      return;
    }
    setSaving(true);
    try {
      await ispApi.savePlan(
        {
          plan_code: planCode.trim() || undefined,
          name: planName.trim(),
          connection_type: planConnType,
          download_mbps: Number(planDownMbps || 10),
          upload_mbps: Number(planUpMbps || 10),
          billing_cycle_days: Number(planCycleDays || 30),
          fup_gb: Number(planFupGb || 0),
          recurring_fee_minor: kesToMinorInt(Number(planRecurringKes || 0)),
          installation_fee_minor: kesToMinorInt(Number(planInstallKes || 0)),
          sla_response_mins: Number(planSlaRespMins || 60),
          sla_resolution_hours: Number(planSlaResHours || 24),
        },
        sessionToken
      );
      onNotify(`Saved broadband plan ${planName.trim()}.`, 'ok');
      setPlanCode('');
      setPlanName('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save plan.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSubscriber = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    if (!subName.trim() || !subPlanId) {
      onNotify('Enter subscriber name and select a plan.', 'err');
      return;
    }
    setSaving(true);
    try {
      await ispApi.saveSubscriber(
        {
          full_name: subName.trim(),
          phone: subPhone.trim() || undefined,
          plan_id: subPlanId,
          pppoe_username: subPppoe.trim() || undefined,
          estate_zone: subZone.trim() || undefined,
          installation_address: subAddress.trim() || undefined,
          billing_day: Number(subBillingDay || 1),
        },
        sessionToken
      );
      onNotify(`Added subscriber ${subName.trim()}.`, 'ok');
      setSubName('');
      setSubPhone('');
      setSubPppoe('');
      setSubAddress('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save subscriber.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSubscriberStatus = async (subId: string, nextStatus: IspSubscriberStatus) => {
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      await ispApi.saveSubscriber(
        {
          id: subId,
          status: nextStatus,
          churn_reason: nextStatus === 'CHURNED' ? 'Marked churned by operator' : undefined,
        },
        sessionToken
      );
      onNotify(`Subscriber status updated to ${nextStatus}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update subscriber status.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !billSubId) return;
    setSaving(true);
    try {
      const res = await ispApi.generateInvoice(
        {
          subscriber_id: billSubId,
          include_installation: billIncludeInstall,
          include_recurring: billIncludeRecurring,
          defer_revenue: billDeferRevenue,
          period_count: Number(billPeriodCount || 1),
        },
        sessionToken
      );
      onNotify(
        `Generated invoice ${res.invoice.invoice_no} (${fmtKes(res.invoice.total_minor)}).`,
        'ok'
      );
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to generate invoice.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleReleaseDeferred = async () => {
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      const res = await ispApi.releaseDeferredRevenue({}, sessionToken);
      onNotify(
        `Released ${res.released_lines_count} deferred schedule line(s): ${fmtKes(res.released_minor)}.`,
        'ok'
      );
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to release deferred revenue.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !payInvId) return;
    setSaving(true);
    try {
      const res = await ispApi.recordPayment(
        {
          invoice_id: payInvId,
          amount_minor: kesToMinorInt(Number(payAmountKes || 0)),
          payment_method: payMethod,
          payment_reference: payRef.trim() || undefined,
        },
        sessionToken
      );
      onNotify(`Posted receipt ${res.payment.receipt_no}.`, 'ok');
      setPayRef('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to record payment.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateCpe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    if (!cpeSerial.trim() || !cpeModel.trim()) {
      onNotify('Enter device serial number and model.', 'err');
      return;
    }
    setSaving(true);
    try {
      await ispApi.createCpe(
        {
          serial_no: cpeSerial.trim().toUpperCase(),
          mac_address: cpeMac.trim().toUpperCase() || undefined,
          device_type: cpeType,
          vendor_model: cpeModel.trim(),
          unit_cost_minor: kesToMinorInt(Number(cpeCostKes || 0)),
        },
        sessionToken
      );
      onNotify(`Registered CPE ${cpeSerial.trim().toUpperCase()}.`, 'ok');
      setCpeSerial('');
      setCpeMac('');
      setCpeModel('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to register CPE.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAssignCpe = async (cpeId: string) => {
    if (isReadOnlyRole) return;
    const subId = cpeAssignTargets[cpeId] || data?.subscribers[0]?.id;
    if (!subId) {
      onNotify('Select a subscriber to assign CPE.', 'err');
      return;
    }
    setSaving(true);
    try {
      await ispApi.assignCpe(cpeId, { subscriber_id: subId }, sessionToken);
      onNotify('Assigned router/ONT serial to subscriber.', 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to assign CPE.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCpeStatus = async (cpeId: string, nextStatus: IspCpeStatus) => {
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      await ispApi.updateCpeStatus(cpeId, { status: nextStatus }, sessionToken);
      onNotify(`Updated CPE status to ${nextStatus}.`, 'ok');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update CPE status.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleGenerateVouchers = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      const res = await ispApi.generateVouchers(
        {
          quantity: Number(hsQty || 1),
          profile_name: hsProfile.trim() || '1DAY-UNLIMITED',
          duration_minutes: Number(hsDurationMins || 60),
          data_cap_mb: Number(hsDataCapMb || 0),
          price_minor: kesToMinorInt(Number(hsPriceKes || 0)),
          payment_method: hsPayMethod,
          deliver_live: whDeliverLive,
        },
        sessionToken
      );
      onNotify(
        `Generated ${res.vouchers.length} voucher(s) in batch ${res.batch_code}${
          res.webhook_delivery ? ' + signed webhook envelope' : ''
        }.`,
        'ok'
      );
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to generate hotspot vouchers.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      await ispApi.saveWebhookConfig(
        {
          endpoint_name: whName.trim(),
          webhook_url: whUrl.trim(),
          target_protocol: whProtocol,
          signing_secret: whSecret.trim() || undefined,
          active: true,
        },
        sessionToken
      );
      onNotify('Saved vendor-neutral provisioning webhook configuration.', 'ok');
      setWhSecret('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save webhook config.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleTestWebhook = async () => {
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      const res = await ispApi.dispatchWebhook(
        {
          event_type: 'voucher.provision',
          data: { test: true, note: 'HMAC-SHA256 verification envelope' },
          deliver_live: whDeliverLive,
        },
        sessionToken
      );
      onNotify(`Created signed webhook delivery (${res.delivery.delivery_status}).`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to dispatch webhook.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !tktSubId || !tktSubject.trim()) {
      onNotify('Select a subscriber and enter ticket subject.', 'err');
      return;
    }
    setSaving(true);
    try {
      const res = await ispApi.saveTicket(
        {
          subscriber_id: tktSubId,
          category: tktCat,
          priority: tktPriority,
          subject: tktSubject.trim(),
        },
        sessionToken
      );
      onNotify(`Opened service ticket ${res.ticket.ticket_no}.`, 'ok');
      setTktSubject('');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create service ticket.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleTicketStatus = async (ticketId: string, status: IspTicketStatus) => {
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      await ispApi.saveTicket({ id: ticketId, status }, sessionToken);
      onNotify(`Ticket updated to ${status}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update ticket.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleLogOutage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole || !outTitle.trim()) {
      onNotify('Enter outage title.', 'err');
      return;
    }
    const mins = Math.max(1, Math.round(Number(outMinutes || 60)));
    const endedAt = new Date();
    const startedAt = new Date(endedAt.getTime() - mins * 60000);
    setSaving(true);
    try {
      const res = await ispApi.logOutage(
        {
          node_zone: outZone.trim() || 'ALL',
          title: outTitle.trim(),
          root_cause: outCause.trim() || undefined,
          started_at: startedAt.toISOString(),
          ended_at: endedAt.toISOString(),
          duration_minutes: mins,
        },
        sessionToken
      );
      onNotify(
        `Outage ${res.outage.outage_no} logged: ${res.credits.length} subscriber credit(s) totalling ${fmtKes(
          res.outage.total_credits_minor
        )}.`,
        'ok'
      );
      setOutTitle('');
      await loadData();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to log outage.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleLogUtilisation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      await ispApi.logUtilisation(
        {
          pop_node: utPopNode.trim() || 'MAIN-POP',
          capacity_mbps: Number(utCapMbps || 1000),
          peak_throughput_mbps: Number(utPeakMbps || 0),
          avg_throughput_mbps: Number(utAvgMbps || 0),
          active_sessions: Number(utSessions || 0),
          upstream_bandwidth_cost_minor: kesToMinorInt(Number(utBwCostKes || 0)),
          tower_opex_minor: kesToMinorInt(Number(utTowerCostKes || 0)),
        },
        sessionToken
      );
      onNotify(`Logged POP utilisation for ${utPopNode.trim()}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to log network utilisation.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setSaving(true);
    try {
      await ispApi.savePolicy(
        {
          rule_key: polKey,
          value_int: Number(polValInt || 0),
          text_value: polTextVal.trim() || null,
          verification_status: polVerStatus,
        },
        sessionToken
      );
      onNotify(`Saved effective-dated rule ${polKey}.`, 'ok');
      await loadData();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save policy rule.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const rpt = data?.reports;
  const pol = data?.resolved_policy;

  const tabs: Array<{ id: IspConsoleSubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'noc_board', label: 'Zone & NOC Board', icon: Grid3X3 },
    { id: 'subscribers', label: 'Plans & Subscribers', icon: Users },
    { id: 'billing_deferred', label: 'Billing & Deferred (2300)', icon: Receipt },
    { id: 'cpe_inventory', label: 'Router & ONT Serials', icon: Router },
    { id: 'hotspot_webhooks', label: 'Hotspot & Webhooks', icon: Webhook },
    { id: 'tickets_outages', label: 'SLA Tickets & Outages', icon: LifeBuoy },
    { id: 'reports_policies', label: 'ARPU, Utilisation & Tax', icon: BarChart3 },
  ];

  return (
    <div className="space-y-4">
      {/* Header & KPI Bar */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#0891B2] text-white flex items-center justify-center shrink-0">
              <Wifi className="w-4.5 h-4.5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {shopName ? `${shopName} · ` : ''}ISP &amp; Fibre Operations Console
              </h2>
              <p className="text-xs text-slate-600">
                Subscribers, bandwidth plans, deferred revenue schedules (2300 → 4035), ONT serials,
                HMAC hotspot webhooks, SLA tickets &amp; outage auto-credits.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {pol?.has_unverified_rules && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-amber-300 bg-amber-50 text-amber-800 text-[11px] font-semibold">
                <AlertTriangle className="w-3.5 h-3.5" />
                Tax/SLA Rules: NEEDS_VERIFICATION
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">Active / Churn</p>
            <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
              {rpt?.active_subscribers ?? 0} active · {rpt?.churn_rate_pct ?? 0}% churn
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">ARPU / Cost per Sub</p>
            <p className="text-sm font-bold text-[#0891B2] tabular-nums mt-0.5">
              {fmtKes(rpt?.arpu_minor ?? 0)}
            </p>
            <p className="text-[10px] text-slate-500 tabular-nums">
              Cost: {fmtKes(rpt?.cost_per_subscriber_minor ?? 0)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">Deferred (2300)</p>
            <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
              {fmtKes(rpt?.total_deferred_liability_minor ?? 0)}
            </p>
            <p className="text-[10px] text-emerald-700 tabular-nums">
              Earned: {fmtKes(rpt?.total_recognized_revenue_minor ?? 0)}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">CPE / ONT Fleet</p>
            <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
              {rpt?.cpe_in_stock_count ?? 0} stock · {rpt?.cpe_assigned_count ?? 0} live
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">SLA Compliance</p>
            <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
              {rpt?.sla_compliance_pct ?? 100}% ({rpt?.open_tickets_count ?? 0} open)
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
            <p className="text-[10px] font-bold uppercase text-slate-500">Peak Utilisation</p>
            <p className="text-sm font-bold text-slate-900 tabular-nums mt-0.5">
              {rpt?.overall_peak_utilisation_pct ?? 0}% ({rpt?.total_peak_throughput_mbps ?? 0} Mbps)
            </p>
          </div>
        </div>

        {/* Tab Nav */}
        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#0891B2] text-white'
                    : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* TAB 0: VISUAL ZONE, SUBSCRIBER & POP NOC BOARD */}
      {subTab === 'noc_board' && (
        <IspZoneSubscriberBoard
          plans={data?.plans || []}
          subscribers={data?.subscribers || []}
          cpeInventory={data?.cpe_inventory || []}
          invoices={data?.invoices || []}
          deferredSchedules={data?.deferred_schedules || []}
          tickets={data?.tickets || []}
          popUtilisation={rpt?.pop_utilisation || []}
          webhooks={data?.webhooks || []}
          vouchers={data?.vouchers || []}
          isReadOnlyRole={isReadOnlyRole}
          onBillSubscriber={(sub) => {
            setBillSubId(sub.id);
            setSubTab('billing_deferred');
          }}
          onCollectInvoice={(inv) => {
            setPayInvId(inv.id);
            setPayAmountKes(String(minorToKesDisplay(inv.balance_minor)));
            setSubTab('billing_deferred');
          }}
          onAssignCpeForSubscriber={() => setSubTab('cpe_inventory')}
          onOpenTicketForSubscriber={(sub) => {
            setTktSubId(sub.id);
            setSubTab('tickets_outages');
          }}
          onChangeSubscriberStatus={(subId, nextStatus) =>
            void handleSubscriberStatus(subId, nextStatus)
          }
          onManagePlansAndSubs={() => setSubTab('subscribers')}
          onOpenHotspotWebhooks={() => setSubTab('hotspot_webhooks')}
        />
      )}

      {/* TAB 1: PLANS & SUBSCRIBERS */}
      {subTab === 'subscribers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Create Plan + Subscriber */}
          <div className="lg:col-span-5 space-y-4">
            <Allow need="inventory.adjust"><form
              onSubmit={handleSavePlan}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">Package &amp; Bandwidth Plan</h3>
                <span className="text-[11px] font-semibold text-slate-500">
                  {data?.plans.length ?? 0} plans
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={planCode}
                  onChange={(e) => setPlanCode(e.target.value.toUpperCase())}
                  placeholder="Code (auto if blank)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono uppercase"
                />
                <MazeSelect
                  value={planConnType}
                  onChange={(e) => setPlanConnType(e.target.value as IspConnectionType)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="FIBER">FTTH Fiber</option>
                  <option value="WISP">Fixed Wireless (WISP)</option>
                  <option value="DEDICATED_DIA">Dedicated DIA</option>
                  <option value="HOTSPOT">Hotspot Tier</option>
                </MazeSelect>
                <input
                  type="text"
                  required
                  value={planName}
                  onChange={(e) => setPlanName(e.target.value)}
                  placeholder="Plan Name (e.g. Home 25 Mbps) *"
                  className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Down Mbps</span>
                  <input
                    type="number"
                    min="1"
                    value={planDownMbps}
                    onChange={(e) => setPlanDownMbps(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Up Mbps</span>
                  <input
                    type="number"
                    min="1"
                    value={planUpMbps}
                    onChange={(e) => setPlanUpMbps(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Recurring (KES)</span>
                  <input
                    type="number"
                    min="0"
                    value={planRecurringKes}
                    onChange={(e) => setPlanRecurringKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Install Fee (KES)</span>
                  <input
                    type="number"
                    min="0"
                    value={planInstallKes}
                    onChange={(e) => setPlanInstallKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Cycle Days</span>
                  <input
                    type="number"
                    min="1"
                    value={planCycleDays}
                    onChange={(e) => setPlanCycleDays(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">FUP GB (0 = Unl.)</span>
                  <input
                    type="number"
                    min="0"
                    value={planFupGb}
                    onChange={(e) => setPlanFupGb(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">SLA Resp (Mins)</span>
                  <input
                    type="number"
                    min="1"
                    value={planSlaRespMins}
                    onChange={(e) => setPlanSlaRespMins(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">SLA Resolve (Hrs)</span>
                  <input
                    type="number"
                    min="1"
                    value={planSlaResHours}
                    onChange={(e) => setPlanSlaResHours(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] disabled:opacity-50 text-white font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                Save Bandwidth Plan
              </button>
            </form></Allow>

            <Allow need="inventory.adjust"><form
              onSubmit={handleSaveSubscriber}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">Onboard Subscriber</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder="Full Name / Business *"
                  className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  value={subPhone}
                  onChange={(e) => setSubPhone(e.target.value)}
                  placeholder="Phone (07xx...)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
                <MazeSelect
                  value={subPlanId}
                  onChange={(e) => setPlanIdForSub(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="">Select Plan *</option>
                  {(data?.plans || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.download_mbps}M · {fmtKes(p.recurring_fee_minor)})
                    </option>
                  ))}
                </MazeSelect>
                <input
                  type="text"
                  value={subPppoe}
                  onChange={(e) => setSubPppoe(e.target.value)}
                  placeholder="PPPoE Username"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="text"
                  value={subZone}
                  onChange={(e) => setSubZone(e.target.value)}
                  placeholder="Estate / Node Zone"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
                <input
                  type="text"
                  value={subAddress}
                  onChange={(e) => setSubAddress(e.target.value)}
                  placeholder="Apt / House / Plot Address"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={subBillingDay}
                  onChange={(e) => setSubBillingDay(e.target.value)}
                  placeholder="Bill Day (1-28)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Subscriber Record
              </button>
            </form></Allow>
          </div>

          {/* Right: Plans & Subscribers Directory */}
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">Active Bandwidth Plans</h3>
              {(data?.plans.length ?? 0) === 0 ? (
                <p className="text-xs text-slate-500">No bandwidth plans yet. Create one on the left.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  {(data?.plans || []).map((p) => (
                    <div key={p.id} className="rounded-lg border border-slate-200 p-3 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{p.name}</span>
                        <span className="px-2 py-0.5 rounded bg-cyan-50 text-[#0E7490] font-mono text-[10px] font-bold">
                          {p.download_mbps}/{p.upload_mbps} Mbps
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-600 font-mono">
                        {p.plan_code} · {p.connection_type} · SLA {p.sla_response_mins}m/{p.sla_resolution_hours}h
                      </p>
                      <p className="text-xs font-bold text-slate-900 tabular-nums">
                        {fmtKes(p.recurring_fee_minor)} / {p.billing_cycle_days}d · Install{' '}
                        {fmtKes(p.installation_fee_minor)}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900">
                  Subscribers ({filteredSubs.length})
                </h3>
                <input
                  type="search"
                  value={subSearch}
                  onChange={(e) => setSubSearch(e.target.value)}
                  placeholder="Filter name, account, PPPoE, zone..."
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs w-60"
                />
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {filteredSubs.map((sub) => {
                  const plan = plansById.get(sub.plan_id);
                  return (
                    <div
                      key={sub.id}
                      className="py-2.5 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900">
                          {sub.full_name}{' '}
                          <span className="font-mono text-[11px] text-slate-500">
                            ({sub.account_no})
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {plan?.name || sub.plan_id} · PPPoE:{' '}
                          <span className="font-mono">{sub.pppoe_username || '-'}</span> · Zone:{' '}
                          {sub.estate_zone || '-'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                            sub.status === 'ACTIVE'
                              ? 'bg-emerald-50 text-emerald-800'
                              : sub.status === 'CHURNED'
                                ? 'bg-rose-50 text-rose-800'
                                : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {sub.status}
                        </span>
                        {!isReadOnlyRole && sub.status !== 'ACTIVE' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            onClick={() => void handleSubscriberStatus(sub.id, 'ACTIVE')}
                            className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold"
                          >
                            Activate
                          </button></Allow>
                        )}
                        {!isReadOnlyRole && sub.status === 'ACTIVE' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            onClick={() => void handleSubscriberStatus(sub.id, 'SUSPENDED')}
                            className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold"
                          >
                            Suspend
                          </button></Allow>
                        )}
                        {!isReadOnlyRole && sub.status !== 'CHURNED' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            onClick={() => void handleSubscriberStatus(sub.id, 'CHURNED')}
                            className="px-2 py-1 rounded border border-rose-200 text-rose-700 bg-white hover:bg-rose-50 text-[11px] font-semibold"
                          >
                            Churn
                          </button></Allow>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BILLING & DEFERRED REVENUE */}
      {subTab === 'billing_deferred' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-4">
            <Allow need="ledger.post"><form
              onSubmit={handleGenerateInvoice}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Recurring &amp; Installation Fee Invoice
              </h3>
              <MazeSelect
                required
                value={billSubId}
                onChange={(e) => setBillSubId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="">Select Subscriber *</option>
                {(data?.subscribers || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({s.account_no})
                  </option>
                ))}
              </MazeSelect>
              <div className="space-y-1.5">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={billIncludeInstall}
                    onChange={(e) => setBillIncludeInstall(e.target.checked)}
                  />
                  <span>Include Plan Installation Fee (4036)</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={billIncludeRecurring}
                    onChange={(e) => setBillIncludeRecurring(e.target.checked)}
                  />
                  <span>Include Recurring Subscription</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={billDeferRevenue}
                    onChange={(e) => setBillDeferRevenue(e.target.checked)}
                  />
                  <span>Defer Recurring Revenue into 2300 Schedule</span>
                </label>
              </div>
              {billDeferRevenue && (
                <label className="block space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">
                    Deferral Recognition Slices (Periods)
                  </span>
                  <input
                    type="number"
                    min="1"
                    max="36"
                    value={billPeriodCount}
                    onChange={(e) => setBillPeriodCount(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
              )}
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full px-3 py-2 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] disabled:opacity-50 text-white font-bold"
              >
                Generate Invoice &amp; Post Journal
              </button>
            </form></Allow>

            <Allow need="ledger.post"><form
              onSubmit={handleRecordPayment}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">Collect Subscriber Payment</h3>
              <MazeSelect
                required
                value={payInvId}
                onChange={(e) => {
                  setPayInvId(e.target.value);
                  const inv = (data?.invoices || []).find((i) => i.id === e.target.value);
                  if (inv) setPayAmountKes(String(minorToKesDisplay(inv.balance_minor)));
                }}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="">Select Open Invoice *</option>
                {(data?.invoices || [])
                  .filter((i) => i.balance_minor > 0)
                  .map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.invoice_no} · {subsById.get(i.subscriber_id)?.full_name || i.subscriber_id} · Bal{' '}
                      {fmtKes(i.balance_minor)}
                    </option>
                  ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="number"
                  min="1"
                  step="0.01"
                  required
                  value={payAmountKes}
                  onChange={(e) => setPayAmountKes(e.target.value)}
                  placeholder="Amount KES"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
                <MazeSelect
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as IspPaymentMethod)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="mpesa">M-Pesa (1020)</option>
                  <option value="bank">Bank (1030)</option>
                  <option value="cash">Cash (1010)</option>
                </MazeSelect>
              </div>
              <input
                type="text"
                value={payRef}
                onChange={(e) => setPayRef(e.target.value)}
                placeholder="M-Pesa / Bank Ref"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold"
              >
                Post Payment Receipt
              </button>
            </form></Allow>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Deferred Revenue Schedules (2300 → 4035)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Release due slices to recognize unearned subscription revenue in profit &amp; loss.
                  </p>
                </div>
                <Allow need="ledger.post"><button
                  type="button"
                  disabled={saving || isReadOnlyRole}
                  onClick={() => void handleReleaseDeferred()}
                  className="px-3 py-1.5 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] text-white text-xs font-bold"
                >
                  Release Due Revenue Now
                </button></Allow>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {(data?.deferred_schedules || []).map((sched) => (
                  <div key={sched.id} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900">
                        {subsById.get(sched.subscriber_id)?.full_name || sched.subscriber_id} ·{' '}
                        <span className="font-mono text-[11px] text-slate-500">
                          {sched.start_date} → {sched.end_date} ({sched.period_count} slices)
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-600 tabular-nums">
                        Total {fmtKes(sched.total_deferred_minor)} · Recognized{' '}
                        {fmtKes(sched.recognized_minor)} · Remaining {fmtKes(sched.remaining_minor)}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-slate-700">
                      {sched.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">Subscriber Invoices</h3>
              <div className="divide-y divide-slate-100 text-xs">
                {(data?.invoices || []).slice(0, 20).map((inv) => (
                  <div key={inv.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900 font-mono">
                        {inv.invoice_no}{' '}
                        <span className="font-sans font-semibold text-slate-700">
                          · {subsById.get(inv.subscriber_id)?.full_name || inv.subscriber_id}
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {inv.invoice_kind} · Total {fmtKes(inv.total_minor)} · Paid{' '}
                        {fmtKes(inv.paid_minor)} · Credits {fmtKes(inv.credited_minor)} · Bal{' '}
                        <strong className="text-slate-900">{fmtKes(inv.balance_minor)}</strong>
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                      {inv.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ROUTER & ONT CPE INVENTORY */}
      {subTab === 'cpe_inventory' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Allow need="inventory.adjust"><form
            onSubmit={handleCreateCpe}
            className="lg:col-span-4 rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs h-fit"
          >
            <h3 className="text-sm font-bold text-slate-900">Register Router / ONT Serial</h3>
            <input
              type="text"
              required
              value={cpeSerial}
              onChange={(e) => setCpeSerial(e.target.value.toUpperCase())}
              placeholder="Serial Number (SN) *"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono uppercase"
            />
            <input
              type="text"
              value={cpeMac}
              onChange={(e) => setCpeMac(e.target.value.toUpperCase())}
              placeholder="MAC Address (AA:BB:CC:...)"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono uppercase"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <MazeSelect
                value={cpeType}
                onChange={(e) => setCpeType(e.target.value as IspCpeDeviceType)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="ONT">Fiber ONT</option>
                <option value="ROUTER">Wi-Fi Router</option>
                <option value="CPE_RADIO">WISP CPE Radio</option>
                <option value="AP">Hotspot AP</option>
                <option value="MESH_NODE">Mesh Node</option>
              </MazeSelect>
              <input
                type="number"
                min="0"
                value={cpeCostKes}
                onChange={(e) => setCpeCostKes(e.target.value)}
                placeholder="Unit Cost KES"
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
            </div>
            <input
              type="text"
              required
              value={cpeModel}
              onChange={(e) => setCpeModel(e.target.value)}
              placeholder="Vendor & Model (e.g. Huawei HG8145V5) *"
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
            />
            <button
              type="submit"
              disabled={saving || isReadOnlyRole}
              className="w-full px-3 py-2 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] disabled:opacity-50 text-white font-bold"
            >
              Stock In CPE Device (1215)
            </button>
          </form></Allow>

          <div className="lg:col-span-8 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              CPE Serial Registry ({data?.cpe_inventory.length ?? 0})
            </h3>
            <div className="divide-y divide-slate-100 text-xs">
              {(data?.cpe_inventory || []).map((cpe) => (
                <div key={cpe.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold text-slate-900 font-mono">
                      {cpe.serial_no}{' '}
                      <span className="font-sans text-slate-700">
                        · {cpe.device_type} · {cpe.vendor_model}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      MAC: <span className="font-mono">{cpe.mac_address || '-'}</span> · Cost:{' '}
                      {fmtKes(cpe.unit_cost_minor)}
                      {cpe.subscriber_id
                        ? ` · Assigned to ${subsById.get(cpe.subscriber_id)?.full_name || cpe.subscriber_id}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                      {cpe.status}
                    </span>
                    {!isReadOnlyRole && cpe.status === 'IN_STOCK' && (
                      <>
                        <MazeSelect
                          value={cpeAssignTargets[cpe.id] || data?.subscribers[0]?.id || ''}
                          onChange={(e) =>
                            setCpeAssignTargets((prev) => ({ ...prev, [cpe.id]: e.target.value }))
                          }
                          className="px-2 py-1 rounded border border-slate-300 bg-white text-[11px]"
                        >
                          {(data?.subscribers || []).map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.full_name}
                            </option>
                          ))}
                        </MazeSelect>
                        <Allow need="inventory.adjust"><button
                          type="button"
                          onClick={() => void handleAssignCpe(cpe.id)}
                          className="px-2.5 py-1 rounded bg-slate-900 text-white text-[11px] font-semibold"
                        >
                          Assign
                        </button></Allow>
                      </>
                    )}
                    {!isReadOnlyRole && cpe.status === 'ASSIGNED' && (
                      <Allow need="inventory.adjust"><button
                        type="button"
                        onClick={() => void handleCpeStatus(cpe.id, 'IN_STOCK')}
                        className="px-2 py-1 rounded border border-slate-200 text-[11px] font-semibold"
                      >
                        Return to Stock
                      </button></Allow>
                    )}
                    {!isReadOnlyRole && cpe.status !== 'FAULTY' && cpe.status !== 'RETIRED' && (
                      <Allow need="inventory.adjust"><button
                        type="button"
                        onClick={() => void handleCpeStatus(cpe.id, 'FAULTY')}
                        className="px-2 py-1 rounded border border-rose-200 text-rose-700 text-[11px] font-semibold"
                      >
                        Flag Faulty
                      </button></Allow>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: HOTSPOT VOUCHERS & VENDOR-NEUTRAL SIGNED WEBHOOKS */}
      {subTab === 'hotspot_webhooks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-4">
            <Allow need="inventory.adjust"><form
              onSubmit={handleGenerateVouchers}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">Generate Hotspot Voucher Batch</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={hsProfile}
                  onChange={(e) => setHsProfile(e.target.value)}
                  placeholder="Profile (e.g. 1DAY-UNLIMITED)"
                  className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Quantity</span>
                  <input
                    type="number"
                    min="1"
                    max="50"
                    value={hsQty}
                    onChange={(e) => setHsQty(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Duration (Mins)</span>
                  <input
                    type="number"
                    min="5"
                    value={hsDurationMins}
                    onChange={(e) => setHsDurationMins(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Price KES</span>
                  <input
                    type="number"
                    min="0"
                    value={hsPriceKes}
                    onChange={(e) => setHsPriceKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Data Cap MB</span>
                  <input
                    type="number"
                    min="0"
                    value={hsDataCapMb}
                    onChange={(e) => setHsDataCapMb(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
              </div>
              <MazeSelect
                value={hsPayMethod}
                onChange={(e) => setHsPayMethod(e.target.value as IspPaymentMethod)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="mpesa">M-Pesa (1020)</option>
                <option value="cash">Cash (1010)</option>
                <option value="bank">Bank (1030)</option>
              </MazeSelect>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full px-3 py-2 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] text-white font-bold"
              >
                Issue Vouchers &amp; Post Revenue (4037)
              </button>
            </form></Allow>

            <Allow need="branches.manage"><form
              onSubmit={handleSaveWebhook}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  MikroTik / RADIUS Provisioning Webhook
                </h3>
                <span className="text-[10px] font-semibold text-cyan-800 bg-cyan-50 px-2 py-0.5 rounded">
                  HMAC-SHA256
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Vendor-neutral HTTPS webhook interface emitting signed `maze.isp.webhook.v1`
                envelopes (`X-Maze-Signature`). No vendor lock-in.
              </p>
              <input
                type="text"
                required
                value={whName}
                onChange={(e) => setWhName(e.target.value)}
                placeholder="Bridge Name"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
              <input
                type="url"
                required
                value={whUrl}
                onChange={(e) => setWhUrl(e.target.value)}
                placeholder="https://your-radius-or-mikrotik-bridge/webhook"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
              <MazeSelect
                value={whProtocol}
                onChange={(e) => setWhProtocol(e.target.value as IspWebhookProtocol)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="GENERIC_WEBHOOK">Generic Signed Webhook</option>
                <option value="MIKROTIK_BRIDGE">MikroTik RouterOS Bridge</option>
                <option value="RADIUS_BRIDGE">FreeRADIUS / CoA Bridge</option>
              </MazeSelect>
              <PasswordInput
                value={whSecret}
                onChange={(e) => setWhSecret(e.target.value)}
                placeholder="Signing Secret (auto-generated if blank)"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={whDeliverLive}
                  onChange={(e) => setWhDeliverLive(e.target.checked)}
                />
                <span>Attempt live HTTPS POST immediately (otherwise sign-only log)</span>
              </label>
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={saving || isReadOnlyRole}
                  className="flex-1 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold"
                >
                  Save Webhook
                </button>
                <Allow need="inventory.adjust"><button
                  type="button"
                  disabled={saving || isReadOnlyRole}
                  onClick={() => void handleTestWebhook()}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 font-bold"
                >
                  <Send className="w-3.5 h-3.5" />
                  Sign Event
                </button></Allow>
              </div>
            </form></Allow>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Hotspot Vouchers ({data?.vouchers.length ?? 0})
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {(data?.vouchers || []).slice(0, 16).map((v) => (
                  <div
                    key={v.id}
                    className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-bold font-mono text-slate-900">{v.voucher_code}</p>
                      <p className="text-[11px] text-slate-500">
                        {v.profile_name} · {v.duration_minutes}m · {fmtKes(v.total_minor)}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                      {v.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Signed Webhook Deliveries ({data?.webhook_deliveries.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs">
                {(data?.webhook_deliveries || []).slice(0, 10).map((del) => (
                  <div key={del.id} className="py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900 font-mono">
                        {del.event_type} · {del.delivery_id}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                        {del.delivery_status}
                      </span>
                    </div>
                    <p className="text-[10px] font-mono text-slate-500 truncate">
                      X-Maze-Signature: {del.signature_header}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: SLA SERVICE TICKETS & OUTAGE AUTO-CREDITS */}
      {subTab === 'tickets_outages' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-4">
            <Allow need="inventory.adjust"><form
              onSubmit={handleCreateTicket}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">Open Service Ticket (SLA)</h3>
              <MazeSelect
                required
                value={tktSubId}
                onChange={(e) => setTktSubId(e.target.value)}
                className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white"
              >
                <option value="">Select Subscriber *</option>
                {(data?.subscribers || []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({s.account_no})
                  </option>
                ))}
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={tktCat}
                  onChange={(e) => setTktCat(e.target.value as IspTicketCategory)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="LOS_RED_LIGHT">LOS / Fiber Cut</option>
                  <option value="SLOW_SPEED">Slow Throughput</option>
                  <option value="NO_AUTH">PPPoE No Auth</option>
                  <option value="CPE_FAULT">Router/ONT Fault</option>
                  <option value="INSTALLATION">Installation</option>
                  <option value="BILLING">Billing Query</option>
                </MazeSelect>
                <MazeSelect
                  value={tktPriority}
                  onChange={(e) => setTktPriority(e.target.value as IspTicketPriority)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
                >
                  <option value="LOW">Low</option>
                  <option value="MEDIUM">Medium</option>
                  <option value="HIGH">High</option>
                  <option value="CRITICAL">Critical</option>
                </MazeSelect>
              </div>
              <input
                type="text"
                required
                value={tktSubject}
                onChange={(e) => setTktSubject(e.target.value)}
                placeholder="Ticket Subject *"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full px-3 py-2 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] text-white font-bold"
              >
                Create Ticket with Plan SLA
              </button>
            </form></Allow>

            <Allow need="ledger.post"><form
              onSubmit={handleLogOutage}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Log Network Outage &amp; Auto-Calculate Credits
              </h3>
              <p className="text-[11px] text-slate-500">
                Policy threshold: <strong>{pol?.outage_credit_threshold_mins ?? 60} mins</strong> ·
                Multiplier: <strong>{((pol?.outage_credit_multiplier_bps ?? 10000) / 10000).toFixed(2)}x</strong>{' '}
                pro-rata posted to Contra-Revenue (4038) / AR (1100).
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={outZone}
                  onChange={(e) => setOutZone(e.target.value)}
                  placeholder="Affected Zone or ALL"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300"
                />
                <input
                  type="number"
                  min="1"
                  value={outMinutes}
                  onChange={(e) => setOutMinutes(e.target.value)}
                  placeholder="Duration (Mins)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <input
                type="text"
                required
                value={outTitle}
                onChange={(e) => setOutTitle(e.target.value)}
                placeholder="Outage Title (e.g. Feeder 2 Splice Cut) *"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
              <input
                type="text"
                value={outCause}
                onChange={(e) => setOutCause(e.target.value)}
                placeholder="Root Cause"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300"
              />
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold"
              >
                Log Outage &amp; Post Auto-Credits
              </button>
            </form></Allow>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Service Tickets &amp; SLA Timers ({data?.tickets.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs">
                {(data?.tickets || []).map((t) => {
                  const sla = evaluateTicketSla(t);
                  const breached =
                    Boolean(t.response_breached) ||
                    Boolean(t.resolution_breached) ||
                    sla.response_breached ||
                    sla.resolution_breached;
                  return (
                    <div key={t.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900">
                          {t.ticket_no} · {t.subject}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {subsById.get(t.subscriber_id)?.full_name || t.subscriber_id} · SLA{' '}
                          {t.sla_response_mins}m / {t.sla_resolution_hours}h ·{' '}
                          <span className={breached ? 'text-rose-700 font-bold' : 'text-emerald-700'}>
                            {breached ? 'SLA BREACHED' : 'WITHIN SLA'}
                          </span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                          {t.status}
                        </span>
                        {!isReadOnlyRole && t.status === 'OPEN' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            onClick={() => void handleTicketStatus(t.id, 'IN_PROGRESS')}
                            className="px-2 py-1 rounded border border-slate-200 text-[11px] font-semibold"
                          >
                            Acknowledge
                          </button></Allow>
                        )}
                        {!isReadOnlyRole && t.status !== 'RESOLVED' && t.status !== 'CLOSED' && (
                          <Allow need="inventory.adjust"><button
                            type="button"
                            onClick={() => void handleTicketStatus(t.id, 'RESOLVED')}
                            className="px-2 py-1 rounded bg-emerald-700 text-white text-[11px] font-semibold"
                          >
                            Resolve
                          </button></Allow>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900">
                Outage Events &amp; Credited Ledger Runs ({data?.outages.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs">
                {(data?.outages || []).map((o) => (
                  <div key={o.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-bold text-slate-900">
                        {o.outage_no} · {o.title} ({o.node_zone})
                      </p>
                      <p className="text-[11px] text-slate-500 tabular-nums">
                        {o.duration_minutes} mins · {o.affected_subscribers_count} credited ·{' '}
                        {fmtKes(o.total_credits_minor)}
                      </p>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-[10px] font-bold">
                      {o.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 6: REPORTS, NETWORK UTILISATION & POLICY RULES */}
      {subTab === 'reports_policies' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-4">
            <Allow need="reports.view"><form
              onSubmit={handleLogUtilisation}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Log POP Capacity, Utilisation &amp; Cost Inputs
              </h3>
              <input
                type="text"
                required
                value={utPopNode}
                onChange={(e) => setUtPopNode(e.target.value)}
                placeholder="POP / OLT Node Name"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Capacity (Mbps)</span>
                  <input
                    type="number"
                    min="1"
                    value={utCapMbps}
                    onChange={(e) => setUtCapMbps(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Peak Mbps</span>
                  <input
                    type="number"
                    min="0"
                    value={utPeakMbps}
                    onChange={(e) => setUtPeakMbps(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Avg Mbps</span>
                  <input
                    type="number"
                    min="0"
                    value={utAvgMbps}
                    onChange={(e) => setUtAvgMbps(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Active Sessions</span>
                  <input
                    type="number"
                    min="0"
                    value={utSessions}
                    onChange={(e) => setUtSessions(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Upstream Cost (KES)</span>
                  <input
                    type="number"
                    min="0"
                    value={utBwCostKes}
                    onChange={(e) => setUtBwCostKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[10px] font-semibold text-slate-500">Tower / Power (KES)</span>
                  <input
                    type="number"
                    min="0"
                    value={utTowerCostKes}
                    onChange={(e) => setUtTowerCostKes(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full px-3 py-2 rounded-lg bg-[#0891B2] hover:bg-[#0E7490] text-white font-bold"
              >
                Save Network Utilisation Log
              </button>
            </form></Allow>

            <Allow need="branches.manage"><form
              onSubmit={handleSavePolicy}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900">
                Effective-Dated ISP Tax &amp; Policy Rules
              </h3>
              <MazeSelect
                value={polKey}
                onChange={(e) => setPolKey(e.target.value as IspPolicyRuleKey)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="ISP_VAT_RATE_BPS">ISP_VAT_RATE_BPS (bps)</option>
                <option value="ISP_EXCISE_DUTY_BPS">ISP_EXCISE_DUTY_BPS (bps)</option>
                <option value="OUTAGE_CREDIT_THRESHOLD_MINS">OUTAGE_CREDIT_THRESHOLD_MINS</option>
                <option value="OUTAGE_CREDIT_MULTIPLIER_BPS">OUTAGE_CREDIT_MULTIPLIER_BPS</option>
                <option value="DEFAULT_SLA_RESPONSE_MINS">DEFAULT_SLA_RESPONSE_MINS</option>
                <option value="DEFAULT_SLA_RESOLUTION_HOURS">DEFAULT_SLA_RESOLUTION_HOURS</option>
                <option value="DEFAULT_DEFERRED_REVENUE_DAYS">DEFAULT_DEFERRED_REVENUE_DAYS</option>
              </MazeSelect>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="number"
                  value={polValInt}
                  onChange={(e) => setPolValInt(e.target.value)}
                  placeholder="Numeric Value"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
                <input
                  type="text"
                  value={polTextVal}
                  onChange={(e) => setPolTextVal(e.target.value)}
                  placeholder="Text Value (optional)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <MazeSelect
                value={polVerStatus}
                onChange={(e) => setPolVerStatus(e.target.value as IspPolicyVerificationStatus)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white"
              >
                <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                <option value="VERIFIED">VERIFIED</option>
              </MazeSelect>
              <button
                type="submit"
                disabled={saving || isReadOnlyRole}
                className="w-full px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold"
              >
                Save Policy Rule
              </button>
            </form></Allow>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900">
                Unit Economics &amp; POP Utilisation Summary
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-slate-500">ARPU</p>
                  <p className="text-sm font-bold text-slate-900 tabular-nums">
                    {fmtKes(rpt?.arpu_minor ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Cost / Sub</p>
                  <p className="text-sm font-bold text-slate-900 tabular-nums">
                    {fmtKes(rpt?.cost_per_subscriber_minor ?? 0)}
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Churn Rate</p>
                  <p className="text-sm font-bold text-slate-900 tabular-nums">
                    {rpt?.churn_rate_pct ?? 0}%
                  </p>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-slate-500">Total Network Cost</p>
                  <p className="text-sm font-bold text-slate-900 tabular-nums">
                    {fmtKes(rpt?.total_network_cost_minor ?? 0)}
                  </p>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                {(rpt?.pop_utilisation || []).map((pop) => (
                  <div key={pop.pop_node} className="rounded-lg border border-slate-200 p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900 font-mono">{pop.pop_node}</span>
                      <span className="font-bold tabular-nums text-[#0E7490]">
                        Peak {pop.peak_utilisation_pct}% ({pop.peak_throughput_mbps}/{pop.capacity_mbps} Mbps)
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full bg-[#0891B2]"
                        style={{ width: `${Math.min(100, Math.max(0, pop.peak_utilisation_pct))}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 tabular-nums">
                      Avg {pop.avg_utilisation_pct}% · {pop.active_sessions} sessions · Backhaul +
                      Tower {fmtKes(pop.upstream_bandwidth_cost_minor + pop.tower_opex_minor)}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900">
                Active Policy &amp; Regulatory Rules ({data?.policies.length ?? 0})
              </h3>
              <div className="divide-y divide-slate-100 text-xs">
                {(data?.policies || []).map((rule) => (
                  <div key={rule.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-mono font-bold text-slate-900">{rule.rule_key}</p>
                      <p className="text-[11px] text-slate-500">
                        Effective {rule.effective_from} · Value:{' '}
                        <span className="font-mono font-semibold text-slate-800">
                          {rule.text_value || rule.value_int}
                        </span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                          rule.verification_status === 'VERIFIED'
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-amber-50 text-amber-800'
                        }`}
                      >
                        {rule.verification_status}
                      </span>
                      <Allow need="branches.manage"><button
                        type="button"
                        onClick={() => {
                          setPolKey(rule.rule_key);
                          setPolValInt(String(rule.value_int));
                          setPolTextVal(rule.text_value || '');
                          setPolVerStatus(rule.verification_status);
                        }}
                        className="px-2 py-0.5 rounded border border-slate-200 hover:bg-slate-50 font-semibold"
                      >
                        Edit
                      </button></Allow>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
