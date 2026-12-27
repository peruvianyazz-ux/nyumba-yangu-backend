import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Landmark,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Scale,
  Settings,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  fixedAssetsApi,
  type FixedAssetRegisterReportResponse,
  type FixedAssetsOverviewResponse,
} from '../../lib/fixedAssetsApi.ts';
import {
  exportAssetRegisterCsv,
  exportDepreciationScheduleCsv,
  exportFixedAssetsPdf,
  exportFixedAssetsWorkbook,
} from '../../lib/fixedAssetsExports.ts';
import type {
  DepreciationMethod,
  FixedAssetEntityRow,
  FixedAssetRuleRow,
  LeaseFrequency,
} from '../../shared/fixedAssets/fixedAssetEngine.ts';

interface FixedAssetsConsoleProps {
  sessionToken: string;
  shopName: string;
  periodYm: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type FaTab = 'register' | 'depreciation' | 'leases' | 'tax_settings' | 'reports';

function fmtMinorKes(minor: number): string {
  const kes = Number(minor || 0) / 100;
  return `KES ${kes.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export const FixedAssetsConsole: React.FC<FixedAssetsConsoleProps> = ({
  sessionToken,
  shopName,
  periodYm,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<FaTab>('register');
  const [overview, setOverview] = useState<FixedAssetsOverviewResponse | null>(null);
  const [report, setReport] = useState<FixedAssetRegisterReportResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Asset creation form
  const [showAssetForm, setShowAssetForm] = useState(false);
  const [aName, setAName] = useState('');
  const [aCode, setACode] = useState('');
  const [aSerial, setASerial] = useState('');
  const [aCatId, setACatId] = useState('');
  const [aCatName, setACatName] = useState('Equipment & Machinery');
  const [aLocId, setALocId] = useState('');
  const [aDate, setADate] = useState(() => new Date().toISOString().slice(0, 10));
  const [aMethod, setAMethod] = useState<DepreciationMethod>('STRAIGHT_LINE');
  const [aCostKes, setACostKes] = useState('');
  const [aSalvageKes, setASalvageKes] = useState('0');
  const [aLifeMonths, setALifeMonths] = useState('48');
  const [aRbRatePct, setARbRatePct] = useState('25');
  const [aTotalUnits, setATotalUnits] = useState('10000');
  const [aTaxWdvKes, setATaxWdvKes] = useState('');
  const [aFunding, setAFunding] = useState<'1010' | '1020' | '1030' | '2010' | '3010'>('1030');

  // Category & Location forms
  const [catCode, setCatCode] = useState('');
  const [catName, setCatName] = useState('');
  const [catMethod, setCatMethod] = useState<DepreciationMethod>('STRAIGHT_LINE');
  const [catLife, setCatLife] = useState('48');
  const [locCode, setLocCode] = useState('');
  const [locName, setLocName] = useState('');
  const [locCustodian, setLocCustodian] = useState('');

  // Asset action modals (Revalue / Impair / Dispose)
  const [actionModal, setActionModal] = useState<{
    kind: 'revalue' | 'impair' | 'dispose';
    asset: FixedAssetEntityRow;
  } | null>(null);
  const [actDate, setActDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [actAmountKes, setActAmountKes] = useState('');
  const [actSecondKes, setActSecondKes] = useState('');
  const [actAccount, setActAccount] = useState('1030');
  const [actAllowReversal, setActAllowReversal] = useState(false);
  const [actNotes, setActNotes] = useState('');

  // Units-of-production period usage inputs
  const [unitsByAsset, setUnitsByAsset] = useState<Record<string, string>>({});

  // IFRS 16 Lease form & active schedule view
  const [lLessor, setLLessor] = useState('');
  const [lAssetDesc, setLAssetDesc] = useState('');
  const [lCode, setLCode] = useState('');
  const [lStartDate, setLStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [lTermMonths, setLTermMonths] = useState('12');
  const [lFreq, setLFreq] = useState<LeaseFrequency>('monthly');
  const [lPaymentKes, setLPaymentKes] = useState('');
  const [lIbrPct, setLIbrPct] = useState('12');
  const [lDirectCostKes, setLDirectCostKes] = useState('0');
  const [selectedLeaseId, setSelectedLeaseId] = useState<string | null>(null);

  // Rule editor & deferred tax
  const [editingRule, setEditingRule] = useState<FixedAssetRuleRow | null>(null);
  const [ruleValInput, setRuleValInput] = useState('');
  const [ruleStatusInput, setRuleStatusInput] = useState<'VERIFIED' | 'NEEDS_VERIFICATION'>('VERIFIED');
  const [horizonMonths, setHorizonMonths] = useState(12);

  const loadAll = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const [ov, rep] = await Promise.all([
        fixedAssetsApi.getOverview(sessionToken, periodYm),
        fixedAssetsApi.getRegisterReport(sessionToken, periodYm, horizonMonths).catch(() => null),
      ]);
      setOverview(ov);
      if (rep) setReport(rep);
      if (!selectedLeaseId && ov.leases.length > 0) {
        setSelectedLeaseId(ov.leases[0].id);
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load fixed assets module', 'err');
    } finally {
      setLoading(false);
    }
  }, [horizonMonths, onNotify, periodYm, selectedLeaseId, sessionToken]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await fixedAssetsApi.upsertCategory(sessionToken, {
        code: catCode.trim().toUpperCase(),
        name: catName.trim(),
        default_method: catMethod,
        default_life_months: Math.max(1, Number(catLife || 48)),
      });
      setCatCode('');
      setCatName('');
      onNotify('Asset category saved', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save category', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await fixedAssetsApi.upsertLocation(sessionToken, {
        code: locCode.trim().toUpperCase(),
        name: locName.trim(),
        custodian: locCustodian.trim() || undefined,
      });
      setLocCode('');
      setLocName('');
      setLocCustodian('');
      onNotify('Asset location saved', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save location', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const costMinor = Math.round(Number(aCostKes || 0) * 100);
      const salvageMinor = Math.round(Number(aSalvageKes || 0) * 100);
      const taxWdvMinor = aTaxWdvKes.trim()
        ? Math.round(Number(aTaxWdvKes) * 100)
        : costMinor;
      const selectedCat = overview?.categories.find((c) => c.id === aCatId);
      await fixedAssetsApi.createAsset(sessionToken, {
        name: aName.trim(),
        asset_code: aCode.trim() || undefined,
        serial_no: aSerial.trim() || undefined,
        asset_category: selectedCat ? selectedCat.name : aCatName.trim() || 'General PPE',
        category_id: aCatId || undefined,
        location_id: aLocId || undefined,
        purchase_date: aDate,
        depreciation_method: aMethod,
        reducing_balance_rate_bps:
          aMethod === 'REDUCING_BALANCE' ? Math.round(Number(aRbRatePct || 0) * 100) : 0,
        total_estimated_units:
          aMethod === 'UNITS_OF_PRODUCTION' ? Math.round(Number(aTotalUnits || 0)) : 0,
        useful_life_months: Math.max(1, Math.round(Number(aLifeMonths || 48))),
        cost_minor: costMinor,
        salvage_value_minor: salvageMinor,
        tax_wdv_minor: taxWdvMinor,
        funding_account: aFunding,
      });
      setShowAssetForm(false);
      setAName('');
      setACode('');
      setASerial('');
      setACostKes('');
      setATaxWdvKes('');
      onNotify('Fixed asset capitalized & GL journal posted', 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to capitalize fixed asset', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actionModal || isReadOnlyRole) return;
    setBusy(true);
    try {
      const { kind, asset } = actionModal;
      if (kind === 'revalue') {
        const res = await fixedAssetsApi.revalueAsset(sessionToken, asset.id, {
          reval_date: actDate,
          fair_value_minor: Math.round(Number(actAmountKes || 0) * 100),
          reason: actNotes.trim() || undefined,
        });
        onNotify(
          `Revaluation posted (${fmtMinorKes(res.delta_minor)})`,
          'ok'
        );
      } else if (kind === 'impair') {
        const fvlcdMinor = Math.round(Number(actAmountKes || 0) * 100);
        const viuMinor = Math.round(Number(actSecondKes || 0) * 100);
        const res = await fixedAssetsApi.impairAsset(sessionToken, asset.id, {
          test_date: actDate,
          fair_value_less_costs_minor: fvlcdMinor,
          value_in_use_minor: viuMinor,
          allow_reversal: actAllowReversal,
          notes: actNotes.trim() || undefined,
        });
        onNotify(`Impairment test complete: ${res.outcome}`, 'ok');
      } else if (kind === 'dispose') {
        const proceedsMinor = Math.round(Number(actAmountKes || 0) * 100);
        const res = await fixedAssetsApi.disposeAsset(sessionToken, asset.id, {
          disposal_date: actDate,
          proceeds_minor: proceedsMinor,
          proceeds_account_code: actAccount,
          notes: actNotes.trim() || undefined,
        });
        onNotify(
          `Asset disposed (${res.gain_loss_minor >= 0 ? 'Gain' : 'Loss'}: ${fmtMinorKes(
            Math.abs(res.gain_loss_minor)
          )})`,
          'ok'
        );
      }
      setActionModal(null);
      setActAmountKes('');
      setActSecondKes('');
      setActNotes('');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Asset action failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRunDepreciation = async (mode: 'immediate' | 'enqueue') => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const numericUnits: Record<string, number> = {};
      for (const [k, v] of Object.entries(unitsByAsset)) {
        const num = Math.trunc(Number(v || 0));
        if (num > 0) numericUnits[k] = num;
      }
      const res = await fixedAssetsApi.runDepreciation(sessionToken, {
        period_ym: periodYm,
        mode,
        units_by_asset: numericUnits,
      });
      if (mode === 'enqueue') {
        onNotify(`Monthly depreciation job queued (${res.job?.id || 'pending'})`, 'ok');
      } else {
        onNotify(
          `Depreciated ${res.posted_count || 0} asset(s): ${fmtMinorKes(
            res.total_depreciation_minor || 0
          )}`,
          'ok'
        );
      }
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Depreciation run failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateLease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await fixedAssetsApi.createLease(sessionToken, {
        lease_code: lCode.trim() || undefined,
        lessor_name: lLessor.trim(),
        asset_description: lAssetDesc.trim(),
        start_date: lStartDate,
        term_months: Math.max(1, Math.round(Number(lTermMonths || 12))),
        payment_frequency: lFreq,
        payment_minor: Math.round(Number(lPaymentKes || 0) * 100),
        discount_rate_bps: Math.round(Number(lIbrPct || 0) * 100),
        initial_direct_costs_minor: Math.round(Number(lDirectCostKes || 0) * 100),
      });
      setLLessor('');
      setLAssetDesc('');
      setLCode('');
      setLPaymentKes('');
      setSelectedLeaseId(res.lease_id);
      onNotify(`IFRS 16 Lease ${res.lease_code} recognized`, 'ok');
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to create lease', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePostLeaseLine = async (leaseId: string, lineId: string) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await fixedAssetsApi.postLeasePeriod(sessionToken, leaseId, {
        line_id: lineId,
        cash_account_code: '1030',
      });
      onNotify(
        `Lease period #${res.seq} posted (Liability bal: ${fmtMinorKes(res.closing_liability_minor)})`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post lease period', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSetting = async (
    key: 'deferred_tax_enabled' | 'revaluation_model_enabled' | 'auto_monthly_dep_job',
    val: boolean
  ) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      await fixedAssetsApi.updateSettings(sessionToken, { [key]: val });
      onNotify('Fixed asset setting updated', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update setting', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRule || isReadOnlyRole) return;
    setBusy(true);
    try {
      await fixedAssetsApi.upsertRule(sessionToken, {
        id: editingRule.id,
        rule_code: editingRule.rule_code,
        rule_name: editingRule.rule_name,
        numeric_value: Math.max(0, Math.round(Number(ruleValInput || 0))),
        effective_from: editingRule.effective_from,
        verification_status: ruleStatusInput,
        note: editingRule.note || undefined,
      });
      setEditingRule(null);
      onNotify('Effective-dated rule updated', 'ok');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save rule', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleComputeDeferredTax = async (postJournal: boolean) => {
    if (isReadOnlyRole) return;
    setBusy(true);
    try {
      const res = await fixedAssetsApi.computeDeferredTax(sessionToken, {
        period_ym: periodYm,
        post_journal: postJournal,
      });
      onNotify(
        `Deferred Tax snapshot saved (DTL: ${fmtMinorKes(res.dtl_minor)} · DTA: ${fmtMinorKes(
          res.dta_minor
        )})`,
        'ok'
      );
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Deferred tax computation failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const activeLease =
    overview?.leases.find((l) => l.id === selectedLeaseId) || overview?.leases[0] || null;
  const activeLeaseLines = activeLease
    ? (overview?.lease_schedule_lines || []).filter((ln) => ln.lease_id === activeLease.id)
    : [];

  return (
    <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Fixed Assets, IFRS 16 Leases &amp; Deferred Tax Register
          </h3>
          <p className="text-xs text-slate-500">
            Straight-line, reducing-balance &amp; units-of-production depreciation, revaluations,
            impairment tests, disposals, lease schedules &amp; reports
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          {!isReadOnlyRole && (
            <button
              type="button"
              onClick={() => {
                setTab('register');
                setShowAssetForm((v) => !v);
              }}
              className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Capitalize Asset
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="px-4 sm:px-5 py-2.5 border-b border-slate-200 bg-slate-50 grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1.5">
        {(
          [
            { id: 'register', label: 'Asset Register & Setup', icon: Layers },
            { id: 'depreciation', label: 'Monthly Depreciation Job', icon: CalendarClock },
            { id: 'leases', label: 'IFRS 16 Leases', icon: Building2 },
            { id: 'tax_settings', label: 'Deferred Tax & Rules', icon: Settings },
            { id: 'reports', label: 'Reports & Export', icon: FileSpreadsheet },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-2.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 min-w-0 transition-colors ${
                tab === t.id
                  ? 'bg-white text-slate-900 border border-slate-200 shadow-xs'
                  : 'bg-white/60 border border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>

      <div className="p-5 space-y-5 text-xs">
        {/* ==================== TAB 1: ASSET REGISTER & SETUP ==================== */}
        {tab === 'register' && (
          <div className="space-y-5">
            {showAssetForm && !isReadOnlyRole && (
              <Allow need="ledger.post"><form
                onSubmit={handleCreateAsset}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-slate-900">Capitalize Fixed Asset</h4>
                  <button
                    type="button"
                    onClick={() => setShowAssetForm(false)}
                    className="text-slate-500 hover:text-slate-900"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Asset Name *</label>
                    <input
                      type="text"
                      required
                      value={aName}
                      onChange={(e) => setAName(e.target.value)}
                      placeholder="e.g. Delivery Van KDM"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Asset Code</label>
                    <input
                      type="text"
                      value={aCode}
                      onChange={(e) => setACode(e.target.value)}
                      placeholder="Auto (FA-...)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Category</label>
                    {overview && overview.categories.length > 0 ? (
                      <MazeSelect
                        value={aCatId}
                        onChange={(e) => {
                          const cat = overview.categories.find((c) => c.id === e.target.value);
                          setACatId(e.target.value);
                          if (cat) {
                            setACatName(cat.name);
                            setAMethod(cat.default_method);
                            setALifeMonths(String(cat.default_life_months || 48));
                            if (cat.default_rb_rate_bps > 0) {
                              setARbRatePct(String(cat.default_rb_rate_bps / 100));
                            }
                          }
                        }}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                      >
                        <option value="">Custom Category...</option>
                        {overview.categories.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} - {c.name}
                          </option>
                        ))}
                      </MazeSelect>
                    ) : (
                      <input
                        type="text"
                        value={aCatName}
                        onChange={(e) => setACatName(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                      />
                    )}
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Location</label>
                    <MazeSelect
                      value={aLocId}
                      onChange={(e) => setALocId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="">Main Branch</option>
                      {(overview?.locations || []).map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.code} - {l.name}
                        </option>
                      ))}
                    </MazeSelect>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Purchase Date</label>
                    <input
                      type="date"
                      value={aDate}
                      onChange={(e) => setADate(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Dep Method</label>
                    <MazeSelect
                      value={aMethod}
                      onChange={(e) => setAMethod(e.target.value as DepreciationMethod)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="STRAIGHT_LINE">Straight-Line</option>
                      <option value="REDUCING_BALANCE">Reducing-Balance</option>
                      <option value="UNITS_OF_PRODUCTION">Units-of-Production</option>
                      <option value="NONE">Non-Depreciable (Land)</option>
                    </MazeSelect>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Cost (KES) *</label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="0.01"
                      value={aCostKes}
                      onChange={(e) => setACostKes(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Salvage (KES)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={aSalvageKes}
                      onChange={(e) => setASalvageKes(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  {aMethod === 'REDUCING_BALANCE' ? (
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Annual Rate %</label>
                      <input
                        type="number"
                        min="0.1"
                        max="100"
                        step="0.1"
                        value={aRbRatePct}
                        onChange={(e) => setARbRatePct(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                      />
                    </div>
                  ) : aMethod === 'UNITS_OF_PRODUCTION' ? (
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Est. Total Units</label>
                      <input
                        type="number"
                        min="1"
                        value={aTotalUnits}
                        onChange={(e) => setATotalUnits(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">Life (Months)</label>
                      <input
                        type="number"
                        min="1"
                        value={aLifeMonths}
                        onChange={(e) => setALifeMonths(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Funding Acct</label>
                    <MazeSelect
                      value={aFunding}
                      onChange={(e) =>
                        setAFunding(e.target.value as '1010' | '1020' | '1030' | '2010' | '3010')
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="1030">Bank (1030)</option>
                      <option value="1020">M-Pesa (1020)</option>
                      <option value="1010">Cash Till (1010)</option>
                      <option value="2010">AP Supplier (2010)</option>
                      <option value="3010">Owner Capital (3010)</option>
                    </MazeSelect>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <div className="flex items-center gap-3">
                    <input
                      type="text"
                      value={aSerial}
                      onChange={(e) => setASerial(e.target.value)}
                      placeholder="Serial / Reg No (optional)"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={aTaxWdvKes}
                      onChange={(e) => setATaxWdvKes(e.target.value)}
                      placeholder="Initial Tax WDV KES (defaults Cost)"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-4 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                  >
                    {busy ? 'Capitalizing...' : 'Save & Post Acquisition'}
                  </button>
                </div>
              </form></Allow>
            )}

            {/* Asset Register Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2 px-3 text-left font-semibold">Code / Asset</th>
                    <th className="py-2 px-3 text-left font-semibold">Category / Branch</th>
                    <th className="py-2 px-3 text-left font-semibold">Method</th>
                    <th className="py-2 px-3 text-right font-semibold">Cost</th>
                    <th className="py-2 px-3 text-right font-semibold">Accum Dep</th>
                    <th className="py-2 px-3 text-right font-semibold">Impair / Reval</th>
                    <th className="py-2 px-3 text-right font-semibold">Carrying NBV</th>
                    <th className="py-2 px-3 text-left font-semibold">Status</th>
                    {!isReadOnlyRole && <th className="py-2 px-3 text-right font-semibold">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {!overview || overview.assets.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-6 text-center text-slate-500">
                        No fixed assets registered yet. Click &ldquo;Capitalize Asset&rdquo; above.
                      </td>
                    </tr>
                  ) : (
                    overview.assets.map((asset) => (
                      <tr key={asset.id}>
                        <td className="py-2 px-3">
                          <p className="font-semibold text-slate-900">{asset.name}</p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {asset.asset_code || asset.id}
                            {asset.serial_no ? ` · ${asset.serial_no}` : ''}
                          </p>
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          <p>{asset.asset_category}</p>
                          <p className="text-[11px] text-slate-400">{asset.branch_id}</p>
                        </td>
                        <td className="py-2 px-3 text-slate-700">
                          <p>{asset.depreciation_method.replace(/_/g, ' ')}</p>
                          <p className="text-[11px] font-mono text-slate-400">
                            {asset.depreciation_method === 'REDUCING_BALANCE'
                              ? `${(asset.reducing_balance_rate_bps / 100).toFixed(1)}% p.a.`
                              : asset.depreciation_method === 'UNITS_OF_PRODUCTION'
                              ? `${asset.units_produced_total}/${asset.total_estimated_units} u`
                              : `${asset.useful_life_months}m`}
                          </p>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {fmtMinorKes(asset.cost_minor)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-amber-700">
                          {fmtMinorKes(asset.accumulated_dep_minor)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          <span className="text-slate-600">
                            {fmtMinorKes(asset.net_revaluation_minor - asset.impairment_loss_minor)}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                          {fmtMinorKes(asset.carrying_amount_minor)}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold text-[10px] ${
                              asset.status === 'ACTIVE'
                                ? 'bg-emerald-50 text-emerald-700'
                                : asset.status === 'DISPOSED'
                                ? 'bg-slate-100 text-slate-500'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {asset.status}
                          </span>
                        </td>
                        {!isReadOnlyRole && (
                          <td className="py-2 px-3 text-right whitespace-nowrap space-x-1">
                            {asset.status !== 'DISPOSED' && (
                              <>
                                <Allow need="ledger.post"><button
                                  type="button"
                                  onClick={() => {
                                    setActionModal({ kind: 'revalue', asset });
                                    setActAmountKes(String(asset.carrying_amount_minor / 100));
                                  }}
                                  className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px] font-medium"
                                  title="Revalue Asset"
                                >
                                  Revalue
                                </button></Allow>
                                <Allow need="ledger.post"><button
                                  type="button"
                                  onClick={() => {
                                    setActionModal({ kind: 'impair', asset });
                                    setActAmountKes(String(asset.carrying_amount_minor / 100));
                                    setActSecondKes(String(asset.carrying_amount_minor / 100));
                                  }}
                                  className="px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-[11px] font-medium"
                                  title="Run Impairment Test"
                                >
                                  Impair
                                </button></Allow>
                                <Allow need="ledger.post"><button
                                  type="button"
                                  onClick={() => {
                                    setActionModal({ kind: 'dispose', asset });
                                    setActAmountKes(String(asset.carrying_amount_minor / 100));
                                  }}
                                  className="px-2 py-1 rounded border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-medium inline-flex items-center gap-0.5"
                                  title="Dispose Asset"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Dispose
                                </button></Allow>
                              </>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Categories & Locations Quick Setup */}
            {!isReadOnlyRole && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Allow need="ledger.post"><form
                  onSubmit={handleCreateCategory}
                  className="rounded-lg border border-slate-200 p-3.5 space-y-2.5"
                >
                  <p className="font-bold text-slate-800">
                    Asset Categories ({overview?.categories.length || 0})
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <input
                      type="text"
                      required
                      value={catCode}
                      onChange={(e) => setCatCode(e.target.value)}
                      placeholder="Code (e.g. VEH)"
                      className="px-2 py-1.5 rounded border border-slate-200 font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={catName}
                      onChange={(e) => setCatName(e.target.value)}
                      placeholder="Category Name"
                      className="px-2 py-1.5 rounded border border-slate-200"
                    />
                    <MazeSelect
                      value={catMethod}
                      onChange={(e) => setCatMethod(e.target.value as DepreciationMethod)}
                      className="px-2 py-1.5 rounded border border-slate-200 bg-white"
                    >
                      <option value="STRAIGHT_LINE">SL</option>
                      <option value="REDUCING_BALANCE">RB</option>
                      <option value="UNITS_OF_PRODUCTION">UOP</option>
                    </MazeSelect>
                    <div className="flex gap-1">
                      <input
                        type="number"
                        min="1"
                        value={catLife}
                        onChange={(e) => setCatLife(e.target.value)}
                        placeholder="Mo"
                        className="w-16 px-2 py-1.5 rounded border border-slate-200 font-mono"
                      />
                      <button
                        type="submit"
                        disabled={busy}
                        className="flex-1 px-2.5 py-1.5 rounded bg-slate-900 text-white font-semibold"
                      >
                        Add
                      </button>
                    </div>
                  </div>
                </form></Allow>

                <Allow need="ledger.post"><form
                  onSubmit={handleCreateLocation}
                  className="rounded-lg border border-slate-200 p-3.5 space-y-2.5"
                >
                  <p className="font-bold text-slate-800">
                    Asset Locations ({overview?.locations.length || 0})
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                    <input
                      type="text"
                      required
                      value={locCode}
                      onChange={(e) => setLocCode(e.target.value)}
                      placeholder="Code (e.g. WH1)"
                      className="px-2 py-1.5 rounded border border-slate-200 font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={locName}
                      onChange={(e) => setLocName(e.target.value)}
                      placeholder="Location Name"
                      className="px-2 py-1.5 rounded border border-slate-200"
                    />
                    <input
                      type="text"
                      value={locCustodian}
                      onChange={(e) => setLocCustodian(e.target.value)}
                      placeholder="Custodian"
                      className="px-2 py-1.5 rounded border border-slate-200"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="px-2.5 py-1.5 rounded bg-slate-900 text-white font-semibold"
                    >
                      Add Location
                    </button>
                  </div>
                </form></Allow>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 2: MONTHLY DEPRECIATION JOB ==================== */}
        {tab === 'depreciation' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="font-bold text-slate-900">
                  Monthly Depreciation Run ({periodYm})
                </h4>
                <p className="text-slate-600">
                  Posts balanced GL entries (DR 5240 / CR 1510) idempotently per asset &amp; period.
                </p>
              </div>
              {!isReadOnlyRole && (
                <div className="flex items-center gap-2">
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRunDepreciation('enqueue')}
                    className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-700 inline-flex items-center gap-1"
                  >
                    <CalendarClock className="w-3.5 h-3.5" />
                    Enqueue Monthly Job
                  </button></Allow>
                  <Allow need="ledger.post"><button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRunDepreciation('immediate')}
                    className="px-3.5 py-1.5 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold inline-flex items-center gap-1"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Run {periodYm} Now
                  </button></Allow>
                </div>
              )}
            </div>

            {/* Units-of-production usage inputs */}
            {(overview?.assets || []).some((a) => a.depreciation_method === 'UNITS_OF_PRODUCTION' && a.status === 'ACTIVE') && (
              <div className="rounded-lg border border-slate-200 p-4 space-y-2.5">
                <p className="font-bold text-slate-900">
                  Units-of-Production Usage for {periodYm}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {overview?.assets
                    .filter((a) => a.depreciation_method === 'UNITS_OF_PRODUCTION' && a.status === 'ACTIVE')
                    .map((a) => (
                      <div key={a.id} className="flex items-center justify-between gap-2 border border-slate-200 rounded-lg p-2.5">
                        <div>
                          <p className="font-semibold text-slate-800">{a.name}</p>
                          <p className="text-[11px] text-slate-500">
                            {a.units_produced_total}/{a.total_estimated_units} used
                          </p>
                        </div>
                        <input
                          type="number"
                          min="0"
                          placeholder="Period units"
                          value={unitsByAsset[a.id] || ''}
                          onChange={(e) =>
                            setUnitsByAsset((prev) => ({ ...prev, [a.id]: e.target.value }))
                          }
                          className="w-28 px-2 py-1 rounded border border-slate-200 font-mono"
                        />
                      </div>
                    ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">
                  Depreciation Run History
                </div>
                <div className="w-full min-w-0 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-3 text-left">Period</th>
                      <th className="py-2 px-3 text-left">Trigger</th>
                      <th className="py-2 px-3 text-right">Assets</th>
                      <th className="py-2 px-3 text-right">Total Charge</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(overview?.depreciation_runs || []).map((r) => (
                      <tr key={r.id}>
                        <td className="py-2 px-3 font-mono font-semibold">{r.period_ym}</td>
                        <td className="py-2 px-3 text-slate-600">{r.triggered_by}</td>
                        <td className="py-2 px-3 text-right font-mono">{r.asset_count}</td>
                        <td className="py-2 px-3 text-right font-mono font-semibold">
                          {fmtMinorKes(r.total_depreciation_minor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">
                  Recent Lifecycle Events
                </div>
                <div className="w-full min-w-0 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-3 text-left">Date</th>
                      <th className="py-2 px-3 text-left">Event</th>
                      <th className="py-2 px-3 text-right">Amount</th>
                      <th className="py-2 px-3 text-right">Carrying After</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(overview?.recent_events || []).slice(0, 12).map((ev) => (
                      <tr key={ev.id}>
                        <td className="py-2 px-3 font-mono text-slate-600">{ev.event_date}</td>
                        <td className="py-2 px-3 font-semibold text-slate-800">{ev.event_type}</td>
                        <td className="py-2 px-3 text-right font-mono">
                          {fmtMinorKes(ev.amount_minor)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono">
                          {fmtMinorKes(ev.carrying_after_minor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 3: SIMPLIFIED IFRS 16 LEASES ==================== */}
        {tab === 'leases' && (
          <div className="space-y-4">
            {!isReadOnlyRole && (
              <Allow need="ledger.post"><form
                onSubmit={handleCreateLease}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
              >
                <h4 className="font-bold text-slate-900">
                  Recognize IFRS 16 Lease (ROU Asset 1530 / Lease Liability 2510)
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Lessor *</label>
                    <input
                      type="text"
                      required
                      value={lLessor}
                      onChange={(e) => setLLessor(e.target.value)}
                      placeholder="Landlord / Leasing Co"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Leased Asset *</label>
                    <input
                      type="text"
                      required
                      value={lAssetDesc}
                      onChange={(e) => setLAssetDesc(e.target.value)}
                      placeholder="Shop Premises / Forklift"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Lease Code</label>
                    <input
                      type="text"
                      value={lCode}
                      onChange={(e) => setLCode(e.target.value)}
                      placeholder="Auto (LSE-...)"
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Commencement Date</label>
                    <input
                      type="date"
                      value={lStartDate}
                      onChange={(e) => setLStartDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Term (Months)</label>
                    <input
                      type="number"
                      min="1"
                      max="360"
                      value={lTermMonths}
                      onChange={(e) => setLTermMonths(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Frequency</label>
                    <MazeSelect
                      value={lFreq}
                      onChange={(e) => setLFreq(e.target.value as LeaseFrequency)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="monthly">Monthly</option>
                      <option value="quarterly">Quarterly</option>
                    </MazeSelect>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Payment (KES) *</label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="0.01"
                      value={lPaymentKes}
                      onChange={(e) => setLPaymentKes(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">IBR % p.a.</label>
                    <input
                      type="number"
                      min="0"
                      max="50"
                      step="0.1"
                      value={lIbrPct}
                      onChange={(e) => setLIbrPct(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">Direct Cost (KES)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={lDirectCostKes}
                      onChange={(e) => setLDirectCostKes(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-3 py-2 rounded-lg bg-[#2EAB48] hover:bg-[#248F3B] text-white font-semibold"
                  >
                    Recognize Lease
                  </button>
                </div>
              </form></Allow>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-5 border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">
                  Active &amp; Completed Leases
                </div>
                <div className="divide-y divide-slate-100">
                  {(overview?.leases || []).length === 0 ? (
                    <p className="p-4 text-slate-500">No IFRS 16 leases recognized yet.</p>
                  ) : (
                    overview?.leases.map((l) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => setSelectedLeaseId(l.id)}
                        className={`w-full text-left p-3 hover:bg-slate-50 transition-colors ${
                          activeLease?.id === l.id ? 'bg-emerald-50/60' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-slate-900">
                            {l.lease_code} · {l.asset_description}
                          </span>
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                            {l.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {l.lessor_name} · {(l.discount_rate_bps / 100).toFixed(2)}% IBR ·{' '}
                          {l.term_months}m
                        </p>
                        <div className="flex justify-between mt-1.5 font-mono text-[11px]">
                          <span>ROU NBV: {fmtMinorKes(l.initial_rou_minor - l.rou_accum_dep_minor)}</span>
                          <span>Liab: {fmtMinorKes(l.liability_balance_minor)}</span>
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div className="lg:col-span-7 border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">
                  {activeLease
                    ? `Amortisation & ROU Depreciation Schedule (${activeLease.lease_code})`
                    : 'Amortisation Schedule'}
                </div>
                <div className="overflow-x-auto max-h-96 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 px-2.5 text-left">#</th>
                        <th className="py-2 px-2.5 text-left">Due</th>
                        <th className="py-2 px-2.5 text-right">Payment</th>
                        <th className="py-2 px-2.5 text-right">Interest</th>
                        <th className="py-2 px-2.5 text-right">Principal</th>
                        <th className="py-2 px-2.5 text-right">Closing Liab</th>
                        <th className="py-2 px-2.5 text-right">ROU Dep</th>
                        <th className="py-2 px-2.5 text-right">Post</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeLeaseLines.map((ln) => (
                        <tr key={ln.id}>
                          <td className="py-1.5 px-2.5 font-mono">{ln.seq}</td>
                          <td className="py-1.5 px-2.5 font-mono text-slate-600">{ln.due_date}</td>
                          <td className="py-1.5 px-2.5 text-right font-mono">
                            {fmtMinorKes(ln.payment_minor)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-amber-700">
                            {fmtMinorKes(ln.interest_minor)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono">
                            {fmtMinorKes(ln.principal_minor)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono font-semibold">
                            {fmtMinorKes(ln.closing_liability_minor)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-mono text-slate-600">
                            {fmtMinorKes(ln.rou_dep_minor)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {ln.status === 'POSTED' ? (
                              <span className="text-emerald-700 font-semibold">Posted</span>
                            ) : !isReadOnlyRole ? (
                              <Allow need="ledger.post"><button
                                type="button"
                                disabled={busy}
                                onClick={() => void handlePostLeaseLine(ln.lease_id, ln.id)}
                                className="px-2 py-0.5 rounded bg-slate-900 text-white text-[10px] font-semibold"
                              >
                                Post
                              </button></Allow>
                            ) : (
                              'Pending'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ==================== TAB 4: DEFERRED TAX PLACEHOLDERS & RULES ==================== */}
        {tab === 'tax_settings' && overview && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5 cursor-pointer">
                <div>
                  <p className="font-bold text-slate-900">Deferred Tax Placeholders</p>
                  <p className="text-[11px] text-slate-500">
                    Compute temporary differences (NBV vs Tax WDV) behind setting
                  </p>
                </div>
                <input
                  type="checkbox"
                  disabled={isReadOnlyRole || busy}
                  checked={overview.settings.deferred_tax_enabled}
                  onChange={(e) => void handleToggleSetting('deferred_tax_enabled', e.target.checked)}
                  className="rounded border-slate-300 text-[#2EAB48]"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5 cursor-pointer">
                <div>
                  <p className="font-bold text-slate-900">Revaluation Model (IAS 16)</p>
                  <p className="text-[11px] text-slate-500">
                    Allow revaluation surplus OCI reserve entries
                  </p>
                </div>
                <input
                  type="checkbox"
                  disabled={isReadOnlyRole || busy}
                  checked={overview.settings.revaluation_model_enabled}
                  onChange={(e) =>
                    void handleToggleSetting('revaluation_model_enabled', e.target.checked)
                  }
                  className="rounded border-slate-300 text-[#2EAB48]"
                />
              </label>

              <label className="flex items-center justify-between rounded-lg border border-slate-200 p-3.5 cursor-pointer">
                <div>
                  <p className="font-bold text-slate-900">Auto Monthly Depreciation Job</p>
                  <p className="text-[11px] text-slate-500">
                    Auto-enqueue monthly depreciation batch in scheduled queue
                  </p>
                </div>
                <input
                  type="checkbox"
                  disabled={isReadOnlyRole || busy}
                  checked={overview.settings.auto_monthly_dep_job}
                  onChange={(e) =>
                    void handleToggleSetting('auto_monthly_dep_job', e.target.checked)
                  }
                  className="rounded border-slate-300 text-[#2EAB48]"
                />
              </label>
            </div>

            {/* Effective-Dated DB Rules */}
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">
                Effective-Dated Tax &amp; Policy Rules (Database Rows)
              </div>
              <div className="w-full min-w-0 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-3 text-left">Rule</th>
                    <th className="py-2 px-3 text-right">Value (bps)</th>
                    <th className="py-2 px-3 text-left">Effective From</th>
                    <th className="py-2 px-3 text-left">Verification</th>
                    {!isReadOnlyRole && <th className="py-2 px-3 text-right">Edit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.rules.map((r) => (
                    <tr key={r.id}>
                      <td className="py-2 px-3">
                        <p className="font-semibold text-slate-900">{r.rule_code}</p>
                        <p className="text-[11px] text-slate-500">{r.rule_name}</p>
                      </td>
                      <td className="py-2 px-3 text-right font-mono font-bold">
                        {r.numeric_value} bps ({(r.numeric_value / 100).toFixed(2)}%)
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-600">{r.effective_from}</td>
                      <td className="py-2 px-3">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold ${
                            r.verification_status === 'VERIFIED'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {r.verification_status === 'VERIFIED' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <AlertTriangle className="w-3 h-3" />
                          )}
                          {r.verification_status}
                        </span>
                      </td>
                      {!isReadOnlyRole && (
                        <td className="py-2 px-3 text-right">
                          <Allow need="ledger.post"><button
                            type="button"
                            onClick={() => {
                              setEditingRule(r);
                              setRuleValInput(String(r.numeric_value));
                              setRuleStatusInput(r.verification_status);
                            }}
                            className="px-2.5 py-1 rounded border border-slate-200 hover:bg-slate-50 font-semibold"
                          >
                            Update
                          </button></Allow>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            {editingRule && (
              <Allow need="ledger.post"><form
                onSubmit={handleSaveRule}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-end gap-3"
              >
                <div className="flex-1 min-w-[200px]">
                  <p className="font-bold text-slate-900">{editingRule.rule_code}</p>
                  <p className="text-[11px] text-slate-500">{editingRule.note}</p>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">
                    Rate in Basis Points (100 bps = 1%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="10000"
                    value={ruleValInput}
                    onChange={(e) => setRuleValInput(e.target.value)}
                    className="w-32 px-2.5 py-1.5 rounded border border-slate-200 bg-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Verification</label>
                  <MazeSelect
                    value={ruleStatusInput}
                    onChange={(e) =>
                      setRuleStatusInput(e.target.value as 'VERIFIED' | 'NEEDS_VERIFICATION')
                    }
                    className="px-2.5 py-1.5 rounded border border-slate-200 bg-white"
                  >
                    <option value="VERIFIED">VERIFIED</option>
                    <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  </MazeSelect>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3.5 py-1.5 rounded bg-slate-900 text-white font-semibold"
                >
                  Save Rule
                </button>
                <button
                  type="button"
                  onClick={() => setEditingRule(null)}
                  className="px-3 py-1.5 rounded border border-slate-200 bg-white"
                >
                  Cancel
                </button>
              </form></Allow>
            )}

            {/* Deferred Tax Placeholder Preview & Snapshot Action */}
            {overview.settings.deferred_tax_enabled ? (
              <div className="rounded-lg border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-bold text-slate-900">
                      Deferred Tax Temporary Differences ({periodYm})
                    </h4>
                    {overview.deferred_tax_preview.verification_warning && (
                      <p className="text-amber-700 text-[11px] mt-0.5">
                        {overview.deferred_tax_preview.verification_warning}
                      </p>
                    )}
                  </div>
                  {!isReadOnlyRole && (
                    <div className="flex items-center gap-2">
                      <Allow need="ledger.post"><button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleComputeDeferredTax(false)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold"
                      >
                        Save Snapshot Only
                      </button></Allow>
                      <Allow need="ledger.post"><button
                        type="button"
                        disabled={
                          busy ||
                          overview.deferred_tax_preview.tax_rate_bps <= 0 ||
                          overview.deferred_tax_preview.verification_status !== 'VERIFIED'
                        }
                        onClick={() => void handleComputeDeferredTax(true)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 disabled:opacity-40 text-white font-semibold"
                      >
                        Post Placeholder Journal
                      </button></Allow>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded border border-slate-200 p-2.5">
                    <p className="text-slate-500">Taxable Temp Diff</p>
                    <p className="font-mono font-bold text-slate-900">
                      {fmtMinorKes(overview.deferred_tax_preview.taxable_temp_diff_minor)}
                    </p>
                  </div>
                  <div className="rounded border border-slate-200 p-2.5">
                    <p className="text-slate-500">Deductible Temp Diff</p>
                    <p className="font-mono font-bold text-slate-900">
                      {fmtMinorKes(overview.deferred_tax_preview.deductible_temp_diff_minor)}
                    </p>
                  </div>
                  <div className="rounded border border-slate-200 p-2.5">
                    <p className="text-slate-500">Deferred Tax Liability (2590)</p>
                    <p className="font-mono font-bold text-amber-700">
                      {fmtMinorKes(overview.deferred_tax_preview.dtl_minor)}
                    </p>
                  </div>
                  <div className="rounded border border-slate-200 p-2.5">
                    <p className="text-slate-500">Deferred Tax Asset (1590)</p>
                    <p className="font-mono font-bold text-emerald-700">
                      {fmtMinorKes(overview.deferred_tax_preview.dta_minor)}
                    </p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-300 p-4 text-slate-500">
                Enable &ldquo;Deferred Tax Placeholders&rdquo; above to compute accounting NBV vs
                tax WDV temporary differences.
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 5: REPORTS & EXPORTS ==================== */}
        {tab === 'reports' && report && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900">Projection Horizon</span>
                <MazeSelect
                  value={horizonMonths}
                  onChange={(e) => setHorizonMonths(Number(e.target.value))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono"
                >
                  <option value={6}>6 Months</option>
                  <option value={12}>12 Months</option>
                  <option value={24}>24 Months</option>
                  <option value={36}>36 Months</option>
                </MazeSelect>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportAssetRegisterCsv(shopName, report)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  Register CSV
                </button>
                <button
                  type="button"
                  onClick={() => exportDepreciationScheduleCsv(shopName, report)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold inline-flex items-center gap-1"
                >
                  <Download className="w-3.5 h-3.5" />
                  Schedule CSV
                </button>
                <button
                  type="button"
                  onClick={() => exportFixedAssetsWorkbook(shopName, report)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold inline-flex items-center gap-1"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  Export .xlsx
                </button>
                <button
                  type="button"
                  onClick={() => exportFixedAssetsPdf(shopName, report)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 font-semibold inline-flex items-center gap-1"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Export PDF
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 font-bold text-slate-800">
                Projected Monthly Depreciation Schedule ({report.projected_depreciation_schedule.length}{' '}
                entries)
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 px-3 text-left">Period</th>
                      <th className="py-2 px-3 text-left">Asset</th>
                      <th className="py-2 px-3 text-left">Method</th>
                      <th className="py-2 px-3 text-right">Opening NBV</th>
                      <th className="py-2 px-3 text-right">Depreciation</th>
                      <th className="py-2 px-3 text-right">Closing NBV</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.projected_depreciation_schedule.slice(0, 100).map((p, idx) => (
                      <tr key={`${p.asset_id}_${p.period_ym}_${idx}`}>
                        <td className="py-1.5 px-3 font-mono">{p.period_ym}</td>
                        <td className="py-1.5 px-3 font-medium text-slate-900">
                          {p.asset_code} · {p.asset_name}
                        </td>
                        <td className="py-1.5 px-3 text-slate-500">{p.method}</td>
                        <td className="py-1.5 px-3 text-right font-mono">
                          {fmtMinorKes(p.opening_nbv_minor)}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono text-amber-700">
                          {fmtMinorKes(p.depreciation_minor)}
                        </td>
                        <td className="py-1.5 px-3 text-right font-mono font-semibold">
                          {fmtMinorKes(p.closing_nbv_minor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Revalue / Impair / Dispose Action Modal */}
      {actionModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                {actionModal.kind === 'revalue' && <TrendingUp className="w-4 h-4" />}
                {actionModal.kind === 'impair' && <Scale className="w-4 h-4" />}
                {actionModal.kind === 'dispose' && <Landmark className="w-4 h-4" />}
                {actionModal.kind === 'revalue'
                  ? 'Revalue Fixed Asset'
                  : actionModal.kind === 'impair'
                  ? 'IAS 36 Impairment Test'
                  : 'Dispose Fixed Asset'}{' '}
                · {actionModal.asset.name}
              </h4>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                className="p-1 rounded hover:bg-slate-100 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <Allow need="ledger.post"><form onSubmit={handleSubmitAction} className="p-5 space-y-3 text-xs">
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5 flex justify-between">
                <span className="text-slate-600">Current Carrying NBV</span>
                <span className="font-mono font-bold text-slate-900">
                  {fmtMinorKes(actionModal.asset.carrying_amount_minor)}
                </span>
              </div>
              <div>
                <label className="block font-medium text-slate-600 mb-1">Effective Date</label>
                <input
                  type="date"
                  required
                  value={actDate}
                  onChange={(e) => setActDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                />
              </div>

              {actionModal.kind === 'revalue' && (
                <div>
                  <label className="block font-medium text-slate-600 mb-1">
                    Assessed Fair Value (KES) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={actAmountKes}
                    onChange={(e) => setActAmountKes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                </div>
              )}

              {actionModal.kind === 'impair' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">
                        Fair Value Less Costs (KES)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={actAmountKes}
                        onChange={(e) => setActAmountKes(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 mb-1">
                        Value In Use (KES)
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={actSecondKes}
                        onChange={(e) => setActSecondKes(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                      />
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={actAllowReversal}
                      onChange={(e) => setActAllowReversal(e.target.checked)}
                    />
                    Allow reversal of prior impairment loss if recoverable &gt; carrying
                  </label>
                </>
              )}

              {actionModal.kind === 'dispose' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">
                      Disposal Proceeds (KES)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={actAmountKes}
                      onChange={(e) => setActAmountKes(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-600 mb-1">
                      Proceeds Account
                    </label>
                    <MazeSelect
                      value={actAccount}
                      onChange={(e) => setActAccount(e.target.value)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                    >
                      <option value="1030">Bank (1030)</option>
                      <option value="1020">M-Pesa (1020)</option>
                      <option value="1010">Cash (1010)</option>
                      <option value="1100">AR Receivable (1100)</option>
                    </MazeSelect>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-600 mb-1">Notes / Basis</label>
                <input
                  type="text"
                  value={actNotes}
                  onChange={(e) => setActNotes(e.target.value)}
                  placeholder="Optional valuation / disposal reference"
                  className="w-full px-3 py-2 rounded-lg border border-slate-200"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setActionModal(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white font-semibold"
                >
                  {busy ? 'Posting...' : 'Confirm & Post GL'}
                </button>
              </div>
            </form></Allow>
          </div>
        </div>
      )}
    </section>
  );
};
