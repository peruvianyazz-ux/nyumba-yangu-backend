import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import { PasswordInput } from '../ui/PasswordInput.tsx';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  Image,
  Link2,
  Plus,
  RefreshCw,
  RotateCcw,
  Scale,
  Upload,
} from 'lucide-react';
import {
  createPartner,
  enqueuePartnerFeedSync,
  fetchPartnerPerformanceReport,
  fetchPartnerRules,
  getPartnerReconciliationDetail,
  importConversionReport,
  importMonthlyReconciliation,
  importPartnerFeed,
  listCommissionSchedules,
  listPartnerCatalog,
  listPartnerClicks,
  listPartnerConversions,
  listPartnerReconciliations,
  listPartners,
  reversePartnerConversion,
  settlePartnerReconciliation,
  signPartnerClick,
  submitConversionPostback,
  syncPartnerImages,
  updatePartner,
  upsertCommissionSchedule,
  upsertPartnerRule,
  type PartnerWithFreshness,
} from '../../lib/partnerAffiliateApi.ts';
import type {
  PartnerCatalogItemRecord,
  PartnerClickRecord,
  PartnerCommissionScheduleRecord,
  PartnerConversionRecord,
  PartnerFeedFormat,
  PartnerListingType,
  PartnerPerformanceSummary,
  PartnerReconciliationLineRecord,
  PartnerReconciliationRecord,
  PartnerRuleKey,
  PartnerRuleRecord,
  PartnerSettlementChannel,
  ResolvedPartnerConfig,
} from '../../shared/partnerAffiliate/types.ts';

type PartnerTab =
  | 'onboarding'
  | 'feeds'
  | 'schedules_links'
  | 'conversions'
  | 'reconciliation'
  | 'reports';

interface PartnerAffiliateConsoleProps {
  sessionToken?: string | null;
  businessUid: string;
  shopName?: string;
  onNotify?: (msg: string, tone?: 'ok' | 'err') => void;
}

function fmtKes(minor: number): string {
  return `KES ${(Number(minor || 0) / 100).toLocaleString('en-KE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function escapeCsvCell(raw: unknown): string {
  const s = String(raw ?? '');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

export const PartnerAffiliateConsole: React.FC<PartnerAffiliateConsoleProps> = ({
  sessionToken,
  businessUid,
  shopName,
  onNotify,
}) => {
  const [tab, setTab] = useState<PartnerTab>('onboarding');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selectedPartnerId, setSelectedPartnerId] = useState<string>('');

  const [config, setConfig] = useState<ResolvedPartnerConfig | null>(null);
  const [rules, setRules] = useState<PartnerRuleRecord[]>([]);
  const [partners, setPartners] = useState<PartnerWithFreshness[]>([]);
  const [schedules, setSchedules] = useState<PartnerCommissionScheduleRecord[]>([]);
  const [catalogItems, setCatalogItems] = useState<PartnerCatalogItemRecord[]>([]);
  const [clicks, setClicks] = useState<PartnerClickRecord[]>([]);
  const [conversions, setConversions] = useState<PartnerConversionRecord[]>([]);
  const [reconciliations, setReconciliations] = useState<PartnerReconciliationRecord[]>([]);
  const [selectedReconDetail, setSelectedReconDetail] = useState<{
    reconciliation: PartnerReconciliationRecord;
    lines: PartnerReconciliationLineRecord[];
  } | null>(null);
  const [report, setReport] = useState<PartnerPerformanceSummary | null>(null);

  // Onboarding form
  const [newCode, setNewCode] = useState('');
  const [newName, setNewName] = useState('');
  const [newListingType, setNewListingType] = useState<PartnerListingType>('partner');
  const [newFeedFormat, setNewFeedFormat] = useState<PartnerFeedFormat>('CSV');
  const [newFeedUrl, setNewFeedUrl] = useState('');
  const [newDeepLinkBase, setNewDeepLinkBase] = useState('');
  const [newPostbackSecret, setNewPostbackSecret] = useState('');
  const [newFreshnessTtl, setNewFreshnessTtl] = useState('180');
  const [newRetentionDays, setNewRetentionDays] = useState('30');
  const [newSyncInterval, setNewSyncInterval] = useState('60');
  const [newChannel, setNewChannel] = useState<PartnerSettlementChannel>('mpesa');

  // Rule form
  const [ruleKey, setRuleKey] = useState<PartnerRuleKey>('PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES');
  const [ruleValue, setRuleValue] = useState('180');
  const [ruleStatus, setRuleStatus] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>('VERIFIED');

  // Feed import form
  const [feedImportFormat, setFeedImportFormat] = useState<'CSV' | 'JSON' | 'XML'>('CSV');
  const [feedImportText, setFeedImportText] = useState('');

  // Schedule & click forms
  const [schedCat, setSchedCat] = useState('*');
  const [schedRateBps, setSchedRateBps] = useState('500');
  const [schedFixedMinor, setSchedFixedMinor] = useState('0');
  const [schedVerified, setSchedVerified] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>('VERIFIED');
  const [clickTargetUrl, setClickTargetUrl] = useState('');
  const [clickRefTag, setClickRefTag] = useState('');
  const [lastDeepLink, setLastDeepLink] = useState('');

  // Postback / report / reversal forms
  const [pbOrderId, setPbOrderId] = useState('');
  const [pbOrderMinor, setPbOrderMinor] = useState('250000');
  const [pbCategory, setPbCategory] = useState('*');
  const [pbClickToken, setPbClickToken] = useState('');
  const [reportFormat, setReportFormat] = useState<'CSV' | 'JSON'>('CSV');
  const [reportText, setReportText] = useState('');
  const [reverseReason, setReverseReason] = useState('Customer return / cancellation');

  // Monthly reconciliation forms
  const [reconPeriodYm, setReconPeriodYm] = useState(() => new Date().toISOString().slice(0, 7));
  const [reconRef, setReconRef] = useState(() => `STMT_${new Date().toISOString().slice(0, 7)}`);
  const [reconFormat, setReconFormat] = useState<'CSV' | 'JSON'>('CSV');
  const [reconPayload, setReconPayload] = useState('');
  const [settleRef, setSettleRef] = useState('');
  const [settleChannel, setSettleChannel] = useState<PartnerSettlementChannel>('mpesa');

  const notify = useCallback(
    (msg: string, tone: 'ok' | 'err' = 'ok') => {
      if (onNotify) onNotify(msg, tone);
    },
    [onNotify]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const pid = selectedPartnerId || undefined;
      const [rulesRes, prtRes, schedRes, catRes, clkRes, convRes, recRes, repRes] = await Promise.all([
        fetchPartnerRules({ token: sessionToken, businessId: businessUid }),
        listPartners({ token: sessionToken, businessId: businessUid }),
        listCommissionSchedules({ token: sessionToken, businessId: businessUid, partnerId: pid }),
        listPartnerCatalog({ token: sessionToken, businessId: businessUid, partnerId: pid }),
        listPartnerClicks({ token: sessionToken, businessId: businessUid, partnerId: pid }),
        listPartnerConversions({ token: sessionToken, businessId: businessUid, partnerId: pid }),
        listPartnerReconciliations({ token: sessionToken, businessId: businessUid, partnerId: pid }),
        fetchPartnerPerformanceReport({ token: sessionToken, businessId: businessUid, partnerId: pid }),
      ]);
      setConfig(rulesRes.config);
      setRules(rulesRes.rules);
      setPartners(prtRes.partners);
      if (!selectedPartnerId && prtRes.partners.length > 0) {
        setSelectedPartnerId(prtRes.partners[0].id);
      }
      setSchedules(schedRes.schedules);
      setCatalogItems(catRes.items);
      setClicks(clkRes.clicks);
      setConversions(convRes.conversions);
      setReconciliations(recRes.reconciliations);
      setReport(repRes.report);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load partner platform data', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, businessUid, selectedPartnerId, notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const activePartner = partners.find((p) => p.id === selectedPartnerId) || partners[0] || null;

  const handleCreatePartner = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await createPartner({
        token: sessionToken,
        business_id: businessUid,
        partner_code: newCode,
        name: newName,
        listing_type: newListingType,
        status: 'ACTIVE',
        feed_format: newFeedFormat,
        feed_url: newFeedUrl || null,
        deep_link_base_url: newDeepLinkBase || null,
        postback_secret: newPostbackSecret || null,
        freshness_ttl_minutes: Number(newFreshnessTtl || 180),
        retention_window_days: Number(newRetentionDays || 30),
        sync_interval_minutes: Number(newSyncInterval || 60),
        settlement_channel: newChannel,
      });
      setSelectedPartnerId(res.partner.id);
      setNewCode('');
      setNewName('');
      setNewFeedUrl('');
      setNewPostbackSecret('');
      notify(`Partner ${res.partner.partner_code} onboarded.`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Partner creation failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleImportFeed = async () => {
    if (!activePartner) return notify('Select or onboard a partner first.', 'err');
    setBusy(true);
    try {
      const res = await importPartnerFeed(activePartner.id, {
        token: sessionToken,
        business_id: businessUid,
        format: feedImportFormat,
        payload: feedImportText || undefined,
      });
      notify(
        `Imported ${res.imported_rows} items (${res.matched_canonical} canonical, ${res.queued_moderation} moderation, ${res.images_queued} images queued).`
      );
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Feed import failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleEnqueueSync = async () => {
    if (!activePartner) return;
    setBusy(true);
    try {
      const res = await enqueuePartnerFeedSync(activePartner.id, {
        token: sessionToken,
        business_id: businessUid,
      });
      notify(`Queued feed sync job ${res.job.id} (${res.job.status}).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to enqueue job', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSyncImages = async () => {
    if (!activePartner) return;
    setBusy(true);
    try {
      const res = await syncPartnerImages(activePartner.id, {
        token: sessionToken,
        business_id: businessUid,
      });
      notify(`R2 image sync processed ${res.processed}: ${res.synced} synced, ${res.failed} failed.`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Image sync failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePartner) return notify('Select a partner first.', 'err');
    setBusy(true);
    try {
      await upsertCommissionSchedule({
        token: sessionToken,
        business_id: businessUid,
        partner_id: activePartner.id,
        category: schedCat || '*',
        rate_bps: Number(schedRateBps || 0),
        fixed_fee_minor: Number(schedFixedMinor || 0),
        verification_status: schedVerified,
      });
      notify('Partner commission schedule saved.');
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save schedule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSignClick = async () => {
    if (!activePartner) return notify('Select a partner first.', 'err');
    setBusy(true);
    try {
      const res = await signPartnerClick({
        token: sessionToken,
        business_id: businessUid,
        partner_id: activePartner.id,
        target_url: clickTargetUrl || activePartner.deep_link_base_url || undefined,
        referral_tag: clickRefTag || undefined,
      });
      setLastDeepLink(res.click.deep_link_url);
      setPbClickToken(res.click.click_token);
      notify(`Signed click recorded (${res.click.id}).`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to sign click', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitPostback = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePartner) return notify('Select a partner first.', 'err');
    setBusy(true);
    try {
      const res = await submitConversionPostback({
        token: sessionToken,
        business_id: businessUid,
        partner_id: activePartner.id,
        external_order_id: pbOrderId,
        order_total_minor: Number(pbOrderMinor || 0),
        category: pbCategory || '*',
        click_token: pbClickToken || undefined,
      });
      setPbOrderId('');
      notify(
        `Conversion ${res.conversion.external_order_id} accrued (${fmtKes(res.conversion.gross_commission_minor)}).`
      );
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Postback failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleImportReport = async () => {
    if (!activePartner) return;
    setBusy(true);
    try {
      const res = await importConversionReport(activePartner.id, {
        token: sessionToken,
        business_id: businessUid,
        format: reportFormat,
        payload: reportText,
      });
      notify(`Report imported: ${res.created_count} created, ${res.reversed_count} reversed.`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Report import failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleReverseConversion = async (convId: string) => {
    setBusy(true);
    try {
      const res = await reversePartnerConversion(convId, {
        token: sessionToken,
        business_id: businessUid,
        reason: reverseReason || 'Order cancelled / returned',
      });
      notify(
        `Conversion reversed (${res.conversion.status}); reversal journal ${res.reversal_journal_id || 'N/A'}.`
      );
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reversal failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleImportReconciliation = async () => {
    if (!activePartner) return;
    setBusy(true);
    try {
      const res = await importMonthlyReconciliation(activePartner.id, {
        token: sessionToken,
        business_id: businessUid,
        period_ym: reconPeriodYm,
        statement_ref: reconRef,
        format: reconFormat,
        payload: reconPayload,
      });
      setSelectedReconDetail({ reconciliation: res.reconciliation, lines: res.lines });
      notify(`Reconciliation ${res.reconciliation.statement_ref}: ${res.reconciliation.status}.`);
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Reconciliation failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSettleReconciliation = async (reconId: string) => {
    setBusy(true);
    try {
      const res = await settlePartnerReconciliation(reconId, {
        token: sessionToken,
        business_id: businessUid,
        settlement_channel: settleChannel,
        settlement_reference: settleRef || `RCPT_${reconPeriodYm}`,
      });
      notify(`Settled & posted ERP receipt journal ${res.receipt_journal_id || ''}.`);
      await loadAll();
      const det = await getPartnerReconciliationDetail(reconId, {
        token: sessionToken,
        businessId: businessUid,
      });
      setSelectedReconDetail({ reconciliation: det.reconciliation, lines: det.lines });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Settlement failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleExportPerformanceCsv = () => {
    if (!report) return;
    const headers = [
      'partner_code',
      'partner_name',
      'listing_type',
      'status',
      'catalog_items',
      'live_stock_items',
      'stale_stock_items',
      'r2_synced_images',
      'clicks',
      'conversions',
      'conversion_rate_bps',
      'gmv_minor',
      'gross_commission_minor',
      'reversed_commission_minor',
      'net_commission_minor',
      'settled_commission_minor',
      'receivable_balance_minor',
    ];
    const lines = [
      headers.join(','),
      ...report.partners.map((p) =>
        [
          p.partner_code,
          p.partner_name,
          p.listing_type,
          p.status,
          p.catalog_items_count,
          p.live_stock_items_count,
          p.stale_stock_items_count,
          p.r2_synced_images_count,
          p.clicks_count,
          p.conversions_count,
          p.conversion_rate_bps,
          p.gmv_minor,
          p.gross_commission_minor,
          p.reversed_commission_minor,
          p.net_commission_minor,
          p.settled_commission_minor,
          p.receivable_balance_minor,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `maze_partner_performance_${businessUid}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Partner Integration &amp; Affiliate Platform {shopName ? `· ${shopName}` : ''}
          </h3>
          <p className="text-xs text-slate-500">
            CSV/JSON/XML feeds, R2 image sync, canonical mapping, signed click attribution, category commissions, reversals &amp; monthly ERP reconciliation.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <MazeSelect
            value={selectedPartnerId}
            onChange={(e) => setSelectedPartnerId(e.target.value)}
            className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800"
          >
            <option value="">All Partners ({partners.length})</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.partner_code} — {p.name} ({p.listing_type})
              </option>
            ))}
          </MazeSelect>

          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {config?.verification_status === 'NEEDS_VERIFICATION' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700" />
          <span>
            Effective-dated partner rules include default seed rows marked <strong>NEEDS_VERIFICATION</strong>. Review and verify TTL, retention window, and VAT rules below before production billing.
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500 font-medium">Active Partners</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums">
            {report?.active_partners ?? 0} / {report?.total_partners ?? 0}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500 font-medium">Signed Clicks</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums">{report?.total_clicks ?? 0}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500 font-medium">Conversions (CVR)</p>
          <p className="text-lg font-bold text-slate-900 tabular-nums">
            {report?.total_conversions ?? 0} ({((report?.conversion_rate_bps ?? 0) / 100).toFixed(1)}%)
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500 font-medium">Attributed GMV</p>
          <p className="text-sm font-bold text-slate-900 tabular-nums">
            {fmtKes(report?.total_gmv_minor ?? 0)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500 font-medium">Net Commission</p>
          <p className="text-sm font-bold text-emerald-700 tabular-nums">
            {fmtKes(report?.total_net_commission_minor ?? 0)}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500 font-medium">Receivable (1100)</p>
          <p className="text-sm font-bold text-indigo-700 tabular-nums">
            {fmtKes(report?.total_receivable_balance_minor ?? 0)}
          </p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            { id: 'onboarding', label: 'Partners & Rules', icon: Plus },
            { id: 'feeds', label: 'Catalogue Feeds & R2', icon: Upload },
            { id: 'schedules_links', label: 'Schedules & Deep Links', icon: Link2 },
            { id: 'conversions', label: 'Postbacks & Reversals', icon: RotateCcw },
            { id: 'reconciliation', label: 'Monthly Reconciliation', icon: Scale },
            { id: 'reports', label: 'Performance Reports', icon: BarChart3 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Onboarding & Rules */}
      {tab === 'onboarding' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <form onSubmit={handleCreatePartner} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h4 className="text-xs font-bold text-slate-900">Onboard Partner / Affiliate Merchant</h4>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <input
                required
                placeholder="Partner Code (e.g. JUMIA_KE)"
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300"
              />
              <input
                required
                placeholder="Partner Display Name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300"
              />
              <MazeSelect
                value={newListingType}
                onChange={(e) => setNewListingType(e.target.value as PartnerListingType)}
                className="px-3 py-2 rounded-xl border border-slate-300"
              >
                <option value="partner">Partner (Live-TTL Stock)</option>
                <option value="affiliate">Affiliate (External Referral)</option>
              </MazeSelect>
              <MazeSelect
                value={newFeedFormat}
                onChange={(e) => setNewFeedFormat(e.target.value as PartnerFeedFormat)}
                className="px-3 py-2 rounded-xl border border-slate-300"
              >
                <option value="CSV">CSV Feed</option>
                <option value="JSON">JSON Feed</option>
                <option value="XML">XML Feed</option>
                <option value="NONE">No Feed (Links Only)</option>
              </MazeSelect>
              <input
                placeholder="Feed URL (https://...)"
                value={newFeedUrl}
                onChange={(e) => setNewFeedUrl(e.target.value)}
                className="col-span-2 px-3 py-2 rounded-xl border border-slate-300"
              />
              <input
                placeholder="Default Deep Link Base URL"
                value={newDeepLinkBase}
                onChange={(e) => setNewDeepLinkBase(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300"
              />
              <PasswordInput
                placeholder="Postback Secret (optional)"
                value={newPostbackSecret}
                onChange={(e) => setNewPostbackSecret(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-300"
              />
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500">Freshness TTL (min)</span>
                <input
                  type="number"
                  min={1}
                  value={newFreshnessTtl}
                  onChange={(e) => setNewFreshnessTtl(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500">Retention Window (days)</span>
                <input
                  type="number"
                  min={1}
                  value={newRetentionDays}
                  onChange={(e) => setNewRetentionDays(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500">Sync Interval (min)</span>
                <input
                  type="number"
                  min={5}
                  value={newSyncInterval}
                  onChange={(e) => setNewSyncInterval(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-slate-500">Receipt Channel</span>
                <MazeSelect
                  value={newChannel}
                  onChange={(e) => setNewChannel(e.target.value as PartnerSettlementChannel)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300"
                >
                  <option value="mpesa">M-Pesa (1020)</option>
                  <option value="bank">Bank (1030)</option>
                  <option value="cash">Cash (1010)</option>
                </MazeSelect>
              </label>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              Onboard Partner
            </button>
          </form>

          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
              <h4 className="text-xs font-bold text-slate-900">Onboarded Partners</h4>
              {partners.length === 0 ? (
                <p className="text-xs text-slate-500">No partners onboarded yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                  {partners.map((p) => (
                    <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">
                          {p.partner_code} · {p.name}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          {p.listing_type} · {p.feed_format} · TTL {p.freshness_ttl_minutes}m · Retention {p.retention_window_days}d ·{' '}
                          <span className={p.feed_is_fresh ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                            {p.feed_freshness_label || p.status}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await updatePartner(p.id, {
                            token: sessionToken,
                            business_id: businessUid,
                            status: p.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE',
                          });
                          await loadAll();
                        }}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
                      >
                        {p.status}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
              <h4 className="text-xs font-bold text-slate-900">Effective-Dated Platform Rules</h4>
              <div className="flex flex-wrap gap-2 text-xs">
                <MazeSelect
                  value={ruleKey}
                  onChange={(e) => setRuleKey(e.target.value as PartnerRuleKey)}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300"
                >
                  <option value="PARTNER_DEFAULT_FRESHNESS_TTL_MINUTES">Default Freshness TTL (min)</option>
                  <option value="AFFILIATE_DEFAULT_RETENTION_DAYS">Default Retention Window (days)</option>
                  <option value="PARTNER_COMMISSION_TAX_APPLICABLE">Output VAT Applicable (0/1)</option>
                  <option value="PARTNER_SYNC_MAX_ITEMS_PER_RUN">Max Feed Items/Run</option>
                  <option value="PARTNER_IMAGE_SYNC_MAX_PER_RUN">Max R2 Images/Run</option>
                </MazeSelect>
                <input
                  type="number"
                  min={0}
                  value={ruleValue}
                  onChange={(e) => setRuleValue(e.target.value)}
                  className="w-20 px-2.5 py-1.5 rounded-xl border border-slate-300"
                />
                <MazeSelect
                  value={ruleStatus}
                  onChange={(e) => setRuleStatus(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await upsertPartnerRule({
                        token: sessionToken,
                        business_id: businessUid,
                        rule_key: ruleKey,
                        value_int: Number(ruleValue || 0),
                        verification_status: ruleStatus,
                      });
                      notify('Partner rule saved.');
                      await loadAll();
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-semibold"
                >
                  Save Rule
                </button>
              </div>
              <div className="text-[11px] text-slate-500 space-y-1 max-h-28 overflow-y-auto">
                {rules.map((r) => (
                  <div key={r.id} className="flex justify-between">
                    <span>
                      {r.rule_key} ({r.business_id}) = <strong>{r.value_int}</strong> {r.unit}
                    </span>
                    <span className={r.verification_status === 'VERIFIED' ? 'text-emerald-700' : 'text-amber-700'}>
                      {r.verification_status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Catalogue Feeds, Canonical Mapping & R2 Images */}
      {tab === 'feeds' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-900">
                Catalogue Feed Import (CSV / JSON / XML) {activePartner ? `· ${activePartner.partner_code}` : ''}
              </h4>
              <div className="flex flex-wrap gap-2 text-xs">
                <MazeSelect
                  value={feedImportFormat}
                  onChange={(e) => setFeedImportFormat(e.target.value as 'CSV' | 'JSON' | 'XML')}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300"
                >
                  <option value="CSV">CSV</option>
                  <option value="JSON">JSON</option>
                  <option value="XML">XML</option>
                </MazeSelect>
                <button
                  type="button"
                  onClick={() => {
                    if (feedImportFormat === 'CSV') {
                      setFeedImportText(
                        'sku,title,brand,category,unit,price,stock,url,image_url,gtin\nPART-101,Mumias Sugar 2kg,Mumias,Pantry,2kg,340,18,https://shop.partner.ke/p/101,,6161100000018'
                      );
                    } else if (feedImportFormat === 'JSON') {
                      setFeedImportText(
                        JSON.stringify(
                          {
                            items: [
                              {
                                external_item_id: 'PART-102',
                                title: 'Elianto Corn Oil 2L',
                                category: 'Cooking Oil',
                                price_minor: 52000,
                                reported_stock_qty: 9,
                                external_url: 'https://shop.partner.ke/p/102',
                              },
                            ],
                          },
                          null,
                          2
                        )
                      );
                    } else {
                      setFeedImportText(
                        '<catalog><item><id>PART-103</id><title>Pishori Rice 2kg</title><category>Grains</category><price>410</price><stock>12</stock><url>https://shop.partner.ke/p/103</url></item></catalog>'
                      );
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-200 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Load Sample
                </button>
                <button
                  type="button"
                  disabled={busy || !activePartner}
                  onClick={() => void handleEnqueueSync()}
                  className="px-3 py-1.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Queue Sync Job
                </button>
                <button
                  type="button"
                  disabled={busy || !activePartner}
                  onClick={() => void handleSyncImages()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Image className="w-3.5 h-3.5" />
                  Sync Pending Images to R2
                </button>
              </div>
            </div>

            <textarea
              rows={5}
              value={feedImportText}
              onChange={(e) => setFeedImportText(e.target.value)}
              placeholder="Paste CSV, JSON, or XML catalogue feed (leave blank to fetch from partner feed_url)..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono text-xs"
            />
            <button
              type="button"
              disabled={busy || !activePartner}
              onClick={() => void handleImportFeed()}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50"
            >
              Import &amp; Map to Canonical Catalog
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
            <h4 className="text-xs font-bold text-slate-900">
              Partner Catalogue Items ({catalogItems.length}) — Live Stock Only When Feed Is Fresh
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 pr-3">Item</th>
                    <th className="py-2 pr-3">Canonical Map</th>
                    <th className="py-2 pr-3">Price</th>
                    <th className="py-2 pr-3">Stock Freshness</th>
                    <th className="py-2">R2 Image</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {catalogItems.map((it) => (
                    <tr key={it.id}>
                      <td className="py-2 pr-3">
                        <p className="font-semibold text-slate-900">{it.title}</p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {it.partner_code || it.partner_id} · {it.external_item_id}
                        </p>
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                            it.mapping_status === 'MATCHED'
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {it.mapping_status}
                        </span>
                        {it.canonical_id && (
                          <p className="text-[10px] font-mono text-slate-500 mt-0.5">{it.canonical_id}</p>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-semibold tabular-nums">
                        {fmtKes(it.promo_price_minor ?? it.price_minor)}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold ${
                            it.stock_is_live
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {it.stock_is_live ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <AlertTriangle className="w-3 h-3 text-amber-600" />
                          )}
                          {it.stock_is_live ? 'LIVE' : it.freshness_status || 'STALE'}
                        </span>
                        <p className="text-[10px] text-slate-500 mt-0.5">{it.stock_display_label}</p>
                      </td>
                      <td className="py-2 text-[11px] font-mono text-slate-600">
                        {it.image_sync_status} {it.r2_key ? `· ${it.r2_key.slice(0, 20)}...` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Commission Schedules & Signed Deep Links */}
      {tab === 'schedules_links' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h4 className="text-xs font-bold text-slate-900">Effective-Dated Commission Schedules</h4>
            <form onSubmit={handleSaveSchedule} className="grid grid-cols-2 gap-2 text-xs">
              <input
                placeholder="Category (* = all)"
                value={schedCat}
                onChange={(e) => setSchedCat(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300"
              />
              <input
                type="number"
                min={0}
                max={10000}
                placeholder="Rate (bps, 500 = 5%)"
                value={schedRateBps}
                onChange={(e) => setSchedRateBps(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300"
              />
              <input
                type="number"
                min={0}
                placeholder="Fixed fee (minor units)"
                value={schedFixedMinor}
                onChange={(e) => setSchedFixedMinor(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300"
              />
              <MazeSelect
                value={schedVerified}
                onChange={(e) => setSchedVerified(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')}
                className="px-3 py-1.5 rounded-xl border border-slate-300"
              >
                <option value="VERIFIED">VERIFIED</option>
                <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
              </MazeSelect>
              <button
                type="submit"
                disabled={busy || !activePartner}
                className="col-span-2 py-2 rounded-xl bg-slate-900 text-white font-semibold"
              >
                Save Partner + Category Schedule
              </button>
            </form>
            <div className="divide-y divide-slate-100 text-xs max-h-56 overflow-y-auto">
              {schedules.map((s) => (
                <div key={s.id} className="py-2 flex justify-between">
                  <div>
                    <p className="font-semibold text-slate-900">
                      Category: {s.category} · {(s.rate_bps / 100).toFixed(2)}%
                      {s.fixed_fee_minor > 0 ? ` + ${fmtKes(s.fixed_fee_minor)}` : ''}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      From {s.effective_from} {s.effective_to ? `to ${s.effective_to}` : '(open)'}
                    </p>
                  </div>
                  <span className="text-[11px] font-semibold text-slate-600">{s.verification_status}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h4 className="text-xs font-bold text-slate-900">Deep Links &amp; HMAC-Signed Click Tracking</h4>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <input
                placeholder="Target URL (https://...)"
                value={clickTargetUrl}
                onChange={(e) => setClickTargetUrl(e.target.value)}
                className="col-span-2 px-3 py-1.5 rounded-xl border border-slate-300"
              />
              <input
                placeholder="Referral Tag (optional)"
                value={clickRefTag}
                onChange={(e) => setClickRefTag(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300"
              />
              <button
                type="button"
                disabled={busy || !activePartner}
                onClick={() => void handleSignClick()}
                className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-semibold"
              >
                Generate Signed Click
              </button>
            </div>
            {lastDeepLink && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 text-[11px] break-all flex items-center justify-between gap-2">
                <span className="font-mono">{lastDeepLink}</span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(lastDeepLink)}
                  className="p-1 text-slate-600 hover:text-slate-900 shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <div className="divide-y divide-slate-100 text-xs max-h-48 overflow-y-auto">
              {clicks.map((c) => (
                <div key={c.id} className="py-1.5 flex justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] truncate">{c.click_token}</p>
                    <p className="text-[10px] text-slate-500">
                      Clicked {c.clicked_at.slice(0, 16)} · Expires {c.expires_at.slice(0, 10)}
                    </p>
                  </div>
                  <span className="text-[10px] font-semibold text-emerald-700 shrink-0">
                    {c.signature_verified ? 'HMAC OK' : 'UNVERIFIED'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Postbacks, Manual Reports & Cancellation Reversals */}
      {tab === 'conversions' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <form onSubmit={handleSubmitPostback} className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 text-xs">
              <h4 className="font-bold text-slate-900">Record / Test Conversion Postback</h4>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="External Order ID"
                  value={pbOrderId}
                  onChange={(e) => setPbOrderId(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  required
                  type="number"
                  min={0}
                  placeholder="Order Total (minor units)"
                  value={pbOrderMinor}
                  onChange={(e) => setPbOrderMinor(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  placeholder="Category (* = default)"
                  value={pbCategory}
                  onChange={(e) => setPbCategory(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300"
                />
                <input
                  placeholder="Signed Click Token (optional)"
                  value={pbClickToken}
                  onChange={(e) => setPbClickToken(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-300"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !activePartner}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white font-semibold"
              >
                Accrue Conversion &amp; Post ERP Journal (Dr 1100 / Cr 4045)
              </button>
            </form>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="font-bold text-slate-900">Manual Partner Report Import</h4>
                <MazeSelect
                  value={reportFormat}
                  onChange={(e) => setReportFormat(e.target.value as 'CSV' | 'JSON')}
                  className="px-2.5 py-1 rounded-xl border border-slate-300"
                >
                  <option value="CSV">CSV</option>
                  <option value="JSON">JSON</option>
                </MazeSelect>
              </div>
              <textarea
                rows={3}
                value={reportText}
                onChange={(e) => setReportText(e.target.value)}
                placeholder="external_order_id,order_total_minor,category,status&#10;ORD-901,150000,Electronics,APPROVED"
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 font-mono"
              />
              <button
                type="button"
                disabled={busy || !activePartner || !reportText.trim()}
                onClick={() => void handleImportReport()}
                className="px-4 py-1.5 rounded-xl bg-slate-900 text-white font-semibold disabled:opacity-50"
              >
                Import Partner Report
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-900">Conversions &amp; Cancellation Reversals ({conversions.length})</h4>
              <input
                placeholder="Default reversal reason..."
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                className="px-3 py-1 rounded-xl border border-slate-300 text-xs w-64"
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-[11px] text-slate-500 border-b border-slate-200">
                  <tr>
                    <th className="py-2 pr-3">Order Ref</th>
                    <th className="py-2 pr-3">Attribution</th>
                    <th className="py-2 pr-3">GMV</th>
                    <th className="py-2 pr-3">Net Comm</th>
                    <th className="py-2 pr-3">Journals (Accrual / Reversal)</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {conversions.map((c) => (
                    <tr key={c.id}>
                      <td className="py-2 pr-3">
                        <p className="font-semibold text-slate-900">{c.external_order_id}</p>
                        <p className="text-[10px] text-slate-500">
                          {c.category} · {c.status}
                        </p>
                      </td>
                      <td className="py-2 pr-3 text-[11px] text-slate-600">{c.attributed_by}</td>
                      <td className="py-2 pr-3 tabular-nums">{fmtKes(c.order_total_minor)}</td>
                      <td className="py-2 pr-3 tabular-nums font-semibold">
                        {fmtKes(c.net_commission_minor)}
                        {c.reversed_commission_minor > 0 && (
                          <span className="block text-[10px] text-red-600">
                            -{fmtKes(c.reversed_commission_minor)} rev
                          </span>
                        )}
                      </td>
                      <td className="py-2 pr-3 font-mono text-[10px] text-slate-500">
                        {c.accrual_journal_id || '—'} / {c.reversal_journal_id || '—'}
                      </td>
                      <td className="py-2">
                        {c.status !== 'REVERSED' && c.status !== 'SETTLED' && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleReverseConversion(c.id)}
                            className="px-2.5 py-1 rounded-lg border border-red-200 text-red-700 text-[11px] font-semibold hover:bg-red-50"
                          >
                            Reverse Return
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: Monthly Reconciliation & ERP Receipt Settlement */}
      {tab === 'reconciliation' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 text-xs">
            <h4 className="font-bold text-slate-900">Import Partner Monthly Statement for Reconciliation</h4>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                value={reconPeriodYm}
                onChange={(e) => setReconPeriodYm(e.target.value)}
                placeholder="YYYY-MM"
                className="px-3 py-1.5 rounded-xl border border-slate-300"
              />
              <input
                value={reconRef}
                onChange={(e) => setReconRef(e.target.value)}
                placeholder="Statement Ref"
                className="px-3 py-1.5 rounded-xl border border-slate-300"
              />
              <MazeSelect
                value={reconFormat}
                onChange={(e) => setReconFormat(e.target.value as 'CSV' | 'JSON')}
                className="px-3 py-1.5 rounded-xl border border-slate-300"
              >
                <option value="CSV">CSV</option>
                <option value="JSON">JSON</option>
              </MazeSelect>
              <button
                type="button"
                disabled={busy || !activePartner || !reconPayload.trim()}
                onClick={() => void handleImportReconciliation()}
                className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-semibold disabled:opacity-50"
              >
                Reconcile Statement
              </button>
            </div>
            <textarea
              rows={3}
              value={reconPayload}
              onChange={(e) => setReconPayload(e.target.value)}
              placeholder="external_order_id,commission_minor,status&#10;ORD-901,12500,APPROVED"
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 font-mono"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5 text-xs">
              <h4 className="font-bold text-slate-900">Monthly Reconciliations</h4>
              <div className="flex gap-2">
                <MazeSelect
                  value={settleChannel}
                  onChange={(e) => setSettleChannel(e.target.value as PartnerSettlementChannel)}
                  className="px-2.5 py-1 rounded-xl border border-slate-300"
                >
                  <option value="mpesa">M-Pesa (1020)</option>
                  <option value="bank">Bank (1030)</option>
                  <option value="cash">Cash (1010)</option>
                </MazeSelect>
                <input
                  placeholder="Receipt Ref (e.g. MPESA_REF)"
                  value={settleRef}
                  onChange={(e) => setSettleRef(e.target.value)}
                  className="flex-1 px-2.5 py-1 rounded-xl border border-slate-300"
                />
              </div>
              <div className="divide-y divide-slate-100 max-h-60 overflow-y-auto">
                {reconciliations.map((r) => (
                  <div key={r.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900">
                        {r.period_ym} · {r.statement_ref} ({r.status})
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Maze {fmtKes(r.maze_commission_minor)} vs Stmt {fmtKes(r.statement_commission_minor)} · Var{' '}
                        {fmtKes(r.variance_minor)}
                      </p>
                    </div>
                    <div className="flex gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          const det = await getPartnerReconciliationDetail(r.id, {
                            token: sessionToken,
                            businessId: businessUid,
                          });
                          setSelectedReconDetail({ reconciliation: det.reconciliation, lines: det.lines });
                        }}
                        className="px-2 py-1 rounded-lg border border-slate-200 font-semibold"
                      >
                        Inspect
                      </button>
                      {r.status !== 'SETTLED' && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSettleReconciliation(r.id)}
                          className="px-2 py-1 rounded-lg bg-emerald-700 text-white font-semibold"
                        >
                          Post Receipt
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2 text-xs">
              <h4 className="font-bold text-slate-900">
                Statement Line Variances {selectedReconDetail ? `· ${selectedReconDetail.reconciliation.statement_ref}` : ''}
              </h4>
              {!selectedReconDetail ? (
                <p className="text-slate-500">Select or import a reconciliation to inspect matched/unmatched lines.</p>
              ) : (
                <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto">
                  {selectedReconDetail.lines.map((ln) => (
                    <div key={ln.id} className="py-1.5 flex justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900">{ln.external_order_id}</p>
                        <p className="text-[10px] text-slate-500">{ln.match_status}</p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p>Maze {fmtKes(ln.maze_commission_minor)} / Stmt {fmtKes(ln.statement_commission_minor)}</p>
                        <p className="text-[10px] text-slate-500">Var {fmtKes(ln.variance_minor)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 6: Performance Reports */}
      {tab === 'reports' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-slate-900">Partner Performance &amp; Feed Health Report</h4>
            <button
              type="button"
              disabled={!report}
              onClick={handleExportPerformanceCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
              Export CSV
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[11px] text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 pr-3">Partner</th>
                  <th className="py-2 pr-3">Feed Stock (Live / Stale)</th>
                  <th className="py-2 pr-3">R2 Images</th>
                  <th className="py-2 pr-3">Clicks / Convs (CVR)</th>
                  <th className="py-2 pr-3">GMV</th>
                  <th className="py-2 pr-3">Net Comm</th>
                  <th className="py-2">Receivable</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(report?.partners || []).map((p) => (
                  <tr key={p.partner_id}>
                    <td className="py-2 pr-3">
                      <p className="font-semibold text-slate-900">{p.partner_name}</p>
                      <p className="text-[10px] text-slate-500 font-mono">
                        {p.partner_code} · {p.listing_type}
                      </p>
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      <span className={p.feed_is_fresh ? 'text-emerald-700 font-semibold' : 'text-amber-700'}>
                        {p.live_stock_items_count} live
                      </span>{' '}
                      / {p.stale_stock_items_count} stale
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {p.r2_synced_images_count} / {p.catalog_items_count}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {p.clicks_count} / {p.conversions_count} ({(p.conversion_rate_bps / 100).toFixed(1)}%)
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{fmtKes(p.gmv_minor)}</td>
                    <td className="py-2 pr-3 tabular-nums font-semibold text-emerald-700">
                      {fmtKes(p.net_commission_minor)}
                    </td>
                    <td className="py-2 tabular-nums font-semibold text-indigo-700">
                      {fmtKes(p.receivable_balance_minor)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
