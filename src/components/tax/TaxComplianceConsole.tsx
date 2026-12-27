import { MazeSelect } from '../MazeSelect.tsx';
import { Allow } from '../Allow.tsx';
import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Calculator,
  CheckCircle2,
  FileCheck2,
  GitCompare,
  Plus,
  RefreshCw,
  ShieldAlert,
  Tag,
} from 'lucide-react';
import { taxApi, type TaxOverviewResponse } from '../../lib/taxApi.ts';
import { EtimsCompliancePanel } from '../etims/EtimsCompliancePanel.tsx';
import type {
  TaxAdjustmentKind,
  TaxCalculationMethod,
  TaxDirection,
  TaxDocumentCalculationResult,
  TaxExceptionReport,
  TaxExemptionType,
  TaxReconciliationReport,
  TaxVerificationStatus,
} from '../../shared/tax/engine.ts';

interface TaxComplianceConsoleProps {
  sessionToken: string;
  shopName: string;
  periodYm: string;
  isReadOnlyRole?: boolean;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onRefreshErp?: () => void;
}

type TaxTab =
  | 'registry'
  | 'products'
  | 'returns'
  | 'reconciliation'
  | 'etims'
  | 'exceptions'
  | 'transactions';

function fmtMinorKes(minor: number): string {
  return `KES ${(Number(minor || 0) / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtBps(bps: number): string {
  return `${(Number(bps || 0) / 100).toFixed(2)}%`;
}

export const TaxComplianceConsole: React.FC<TaxComplianceConsoleProps> = ({
  sessionToken,
  shopName,
  periodYm,
  isReadOnlyRole = false,
  onNotify,
  onRefreshErp,
}) => {
  const [tab, setTab] = useState<TaxTab>('registry');
  const [overview, setOverview] = useState<TaxOverviewResponse | null>(null);
  const [recon, setRecon] = useState<TaxReconciliationReport | null>(null);
  const [exceptions, setExceptions] = useState<TaxExceptionReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  // Rate form
  const [rateId, setRateId] = useState('');
  const [rateCatId, setRateCatId] = useState('');
  const [rateBps, setRateBps] = useState('0');
  const [rateSpecificMinor, setRateSpecificMinor] = useState('0');
  const [rateMethod, setRateMethod] = useState<TaxCalculationMethod>('PERCENTAGE');
  const [rateCompound, setRateCompound] = useState(false);
  const [rateFrom, setRateFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [rateVersion, setRateVersion] = useState('');
  const [rateStatus, setRateStatus] = useState<TaxVerificationStatus>('NEEDS_VERIFICATION');
  const [rateNote, setRateNote] = useState('');

  // Per-product classification form
  const [clsSkuId, setClsSkuId] = useState('');
  const [clsCatId, setClsCatId] = useState('');
  const [clsExciseCatId, setClsExciseCatId] = useState('');
  const [clsWhtCatId, setClsWhtCatId] = useState('');
  const [clsInclusive, setClsInclusive] = useState(true);
  const [clsFrom, setClsFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [clsStatus, setClsStatus] = useState<TaxVerificationStatus>('VERIFIED');

  // Exemption form
  const [exType, setExType] = useState<TaxExemptionType>('CUSTOMER');
  const [exSubject, setExSubject] = useState('');
  const [exCertRef, setExCertRef] = useState('');
  const [exRateBps, setExRateBps] = useState('0');
  const [exFrom, setExFrom] = useState(() => new Date().toISOString().slice(0, 10));
  const [exTo, setExTo] = useState('');
  const [exStatus, setExStatus] = useState<TaxVerificationStatus>('VERIFIED');

  // Estimate form (TOT / Corp Tax)
  const [estFamily, setEstFamily] = useState<'TOT' | 'CORP_TAX'>('TOT');
  const [estGrossKes, setEstGrossKes] = useState('0');
  const [estExemptKes, setEstExemptKes] = useState('0');
  const [estProfitKes, setEstProfitKes] = useState('0');
  const [estAddBackKes, setEstAddBackKes] = useState('0');
  const [estCapAllowKes, setEstCapAllowKes] = useState('0');
  const [estResult, setEstResult] = useState<Record<string, unknown> | null>(null);

  // Calculator / Transaction form
  const [txDate, setTxDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [txDir, setTxDir] = useState<TaxDirection>('OUTPUT');
  const [txAdj, setTxAdj] = useState<TaxAdjustmentKind>('NONE');
  const [txSkuId, setTxSkuId] = useState('');
  const [txQty, setTxQty] = useState('1');
  const [txPriceKes, setTxPriceKes] = useState('1000');
  const [txInclusive, setTxInclusive] = useState(true);
  const [txPin, setTxPin] = useState('');
  const [txRefSourceId, setTxRefSourceId] = useState('');
  const [txApplyWht, setTxApplyWht] = useState(false);
  const [txApplyWhvat, setTxApplyWhvat] = useState(false);
  const [calcPreview, setCalcPreview] = useState<TaxDocumentCalculationResult | null>(null);

  const loadAll = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const [ov, rec, exc] = await Promise.all([
        taxApi.getOverview(sessionToken, periodYm),
        taxApi.getReconciliation(sessionToken, periodYm),
        taxApi.getExceptions(sessionToken, periodYm),
      ]);
      setOverview(ov);
      setRecon(rec.report);
      setExceptions(exc.report);
      if (!rateCatId && ov.tax_categories.length > 0) {
        setRateCatId(ov.tax_categories[0].id);
      }
      if (!clsCatId && ov.tax_categories.length > 0) {
        setClsCatId(ov.tax_categories[0].id);
      }
      if (!clsSkuId && ov.skus.length > 0) {
        setClsSkuId(ov.skus[0].id);
        setTxSkuId(ov.skus[0].id);
      }
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Failed to load tax compliance data', 'err');
    } finally {
      setLoading(false);
    }
  }, [sessionToken, periodYm, onNotify, rateCatId, clsCatId, clsSkuId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const defaultJurId = overview?.jurisdictions[0]?.id || '';

  const handleSaveRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defaultJurId || !rateCatId) return;
    setBusy(true);
    try {
      await taxApi.upsertRate(sessionToken, {
        ...(rateId ? { id: rateId } : {}),
        jurisdiction_id: defaultJurId,
        tax_category_id: rateCatId,
        rate_bps: Math.max(0, Math.trunc(Number(rateBps || 0))),
        specific_minor_per_unit: Math.max(0, Math.trunc(Number(rateSpecificMinor || 0))),
        calculation_method: rateMethod,
        compound_on_excise: rateCompound,
        effective_from: rateFrom,
        ...(rateVersion.trim() ? { rule_version: rateVersion.trim() } : {}),
        verification_status: rateStatus,
        note: rateNote.trim() || undefined,
      });
      onNotify('Effective-dated tax rate saved. Historical transactions remain pinned.');
      setRateId('');
      setRateVersion('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save tax rate', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClassification = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defaultJurId || !clsSkuId || !clsCatId) return;
    setBusy(true);
    try {
      await taxApi.upsertClassification(sessionToken, {
        sku_id: clsSkuId,
        jurisdiction_id: defaultJurId,
        tax_category_id: clsCatId,
        excise_category_id: clsExciseCatId || null,
        wht_category_id: clsWhtCatId || null,
        tax_inclusive: clsInclusive,
        effective_from: clsFrom,
        verification_status: clsStatus,
      });
      onNotify('Per-product tax classification saved.');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to classify product', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveExemption = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!defaultJurId || !exSubject.trim()) return;
    setBusy(true);
    try {
      await taxApi.upsertExemption(sessionToken, {
        jurisdiction_id: defaultJurId,
        exemption_type: exType,
        subject_id: exSubject.trim(),
        certificate_ref: exCertRef.trim() || undefined,
        exemption_rate_bps: Math.max(0, Math.trunc(Number(exRateBps || 0))),
        effective_from: exFrom,
        effective_to: exTo.trim() || null,
        verification_status: exStatus,
      });
      onNotify('Effective-dated tax exemption saved.');
      setExSubject('');
      setExCertRef('');
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save exemption', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePrepareVatReturn = async () => {
    setBusy(true);
    try {
      await taxApi.prepareVatReturn(sessionToken, {
        period_ym: periodYm,
        jurisdiction_id: defaultJurId || undefined,
        status: 'DRAFT',
      });
      onNotify(`Prepared VAT return for ${periodYm}.`);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to prepare VAT return', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handlePostVatReturn = async (id: string) => {
    setBusy(true);
    try {
      const res = await taxApi.postVatReturn(sessionToken, id);
      onNotify(`Posted VAT settlement journal ${res.journal_id}.`);
      await loadAll();
      onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to post VAT return', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRecon = async () => {
    setBusy(true);
    try {
      const res = await taxApi.saveReconciliation(sessionToken, periodYm);
      setRecon(res.report);
      onNotify(`Saved Ledger vs eTIMS reconciliation run (${res.run_id}).`);
      await loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save reconciliation', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleRunEstimate = async (postJournal: boolean) => {
    setBusy(true);
    try {
      const res = await taxApi.estimateTax(sessionToken, {
        tax_family: estFamily,
        as_of_date: `${periodYm}-01`,
        gross_turnover_minor: Math.round(Number(estGrossKes || 0) * 100),
        exempt_turnover_minor: Math.round(Number(estExemptKes || 0) * 100),
        accounting_profit_minor: Math.round(Number(estProfitKes || 0) * 100),
        non_deductible_expenses_minor: Math.round(Number(estAddBackKes || 0) * 100),
        capital_allowances_minor: Math.round(Number(estCapAllowKes || 0) * 100),
        post_journal: postJournal,
      });
      setEstResult(res.estimate);
      onNotify(
        res.journal_id
          ? `Computed & posted ${estFamily} provision journal ${res.journal_id}.`
          : `Computed ${estFamily} estimate from effective DB tax rate.`
      );
      if (res.journal_id) onRefreshErp?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Tax estimate failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const handleCalculateTx = async (commit: boolean, postJournal: boolean) => {
    if (!txSkuId) {
      onNotify('Select a SKU first (classification is strictly per product).', 'err');
      return;
    }
    setBusy(true);
    try {
      const res = await taxApi.calculateAndRecord(sessionToken, {
        tx_date: txDate,
        direction: txDir,
        adjustment_kind: txAdj,
        reference_source_id: txRefSourceId.trim() || undefined,
        counterparty_pin: txPin.trim() || undefined,
        apply_wht: txApplyWht,
        apply_whvat: txApplyWhvat,
        commit,
        post_journal: postJournal,
        lines: [
          {
            sku_id: txSkuId,
            qty: Math.max(0.01, Number(txQty || 1)),
            unit_price_minor: Math.round(Number(txPriceKes || 0) * 100),
            tax_inclusive: txInclusive,
          },
        ],
      });
      setCalcPreview(res.calculation);
      if (commit) {
        onNotify(
          res.journal_id
            ? `Recorded immutable tax transaction ${res.source_id} & posted journal ${res.journal_id}.`
            : `Recorded immutable tax transaction ${res.source_id} (rule pinned).`
        );
        await loadAll();
        if (res.journal_id) onRefreshErp?.();
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Tax calculation failed', 'err');
    } finally {
      setBusy(false);
    }
  };

  const subTabs: Array<{ id: TaxTab; label: string; icon: React.ReactNode }> = [
    { id: 'registry', label: 'Rates & Rules Registry', icon: <Tag className="w-3.5 h-3.5" /> },
    { id: 'products', label: 'Product Rules & Exemptions', icon: <CheckCircle2 className="w-3.5 h-3.5" /> },
    { id: 'returns', label: 'VAT Return & Estimates', icon: <FileCheck2 className="w-3.5 h-3.5" /> },
    { id: 'reconciliation', label: 'Ledger vs eTIMS', icon: <GitCompare className="w-3.5 h-3.5" /> },
    { id: 'etims', label: 'eTIMS Tracker, Reverse Inv & Stock', icon: <FileCheck2 className="w-3.5 h-3.5" /> },
    { id: 'exceptions', label: `Exceptions (${exceptions?.total_count ?? 0})`, icon: <ShieldAlert className="w-3.5 h-3.5" /> },
    { id: 'transactions', label: 'Tax Calc & History', icon: <Calculator className="w-3.5 h-3.5" /> },
  ];

  const unverifiedRatesCount = (overview?.tax_rates || []).filter(
    (r) => r.verification_status === 'NEEDS_VERIFICATION'
  ).length;

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            Tax Compliance Registry, VAT Returns &amp; eTIMS Reconciliation — {shopName}
          </h3>
          <p className="text-xs text-slate-600">
            Period {periodYm} · Effective-dated rules, per-product tax classification, and immutable historical rule pinning.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {unverifiedRatesCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-semibold text-amber-800">
              <AlertTriangle className="w-3.5 h-3.5" />
              {unverifiedRatesCount} rate(s) NEEDS_VERIFICATION
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:flex lg:flex-wrap items-stretch gap-1.5">
        {subTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-semibold min-w-0 transition-colors ${
              tab === t.id
                ? 'bg-emerald-600 text-white'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span className="shrink-0">{t.icon}</span>
            <span className="truncate">{t.label}</span>
          </button>
        ))}
      </div>

      {tab === 'etims' && (
        <EtimsCompliancePanel
          sessionToken={sessionToken}
          periodYm={periodYm}
          isReadOnlyRole={isReadOnlyRole}
          onNotify={onNotify}
          onRefreshErp={onRefreshErp}
        />
      )}

      {tab === 'registry' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Effective-Dated Tax Rates</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2">Category</th>
                    <th className="py-2 pr-2">Version</th>
                    <th className="py-2 pr-2">Rate / Specific</th>
                    <th className="py-2 pr-2">Effective</th>
                    <th className="py-2 pr-2">Status</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.tax_rates.map((r) => {
                    const cat = overview.tax_categories.find((c) => c.id === r.tax_category_id);
                    return (
                      <tr key={r.id}>
                        <td className="py-2 pr-2 font-medium text-slate-900">
                          {cat?.name || r.tax_category_id}
                          <div className="text-[11px] text-slate-500">{cat?.tax_family} · {cat?.supply_type}</div>
                        </td>
                        <td className="py-2 pr-2 font-mono text-[11px] text-slate-600">{r.rule_version}</td>
                        <td className="py-2 pr-2">
                          {fmtBps(r.rate_bps)}
                          {r.specific_minor_per_unit > 0 && ` + ${fmtMinorKes(r.specific_minor_per_unit)}/unit`}
                        </td>
                        <td className="py-2 pr-2 text-slate-600">
                          {r.effective_from} {r.effective_to ? `→ ${r.effective_to}` : '→ open'}
                        </td>
                        <td className="py-2 pr-2">
                          <span
                            className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                              r.verification_status === 'VERIFIED'
                                ? 'bg-emerald-50 text-emerald-700'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {r.verification_status}
                          </span>
                        </td>
                        <td className="py-2">
                          {!isReadOnlyRole && (
                            <Allow need="ledger.post"><button
                              type="button"
                              onClick={() => {
                                setRateId(r.id);
                                setRateCatId(r.tax_category_id);
                                setRateBps(String(r.rate_bps));
                                setRateSpecificMinor(String(r.specific_minor_per_unit));
                                setRateMethod(r.calculation_method);
                                setRateCompound(Boolean(r.compound_on_excise));
                                setRateFrom(r.effective_from);
                                setRateVersion(r.rule_version);
                                setRateStatus(r.verification_status);
                                setRateNote(r.note || '');
                              }}
                              className="text-emerald-700 font-semibold hover:underline"
                            >
                              Edit / Verify
                            </button></Allow>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <Allow need="ledger.post"><form onSubmit={handleSaveRate} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">
              {rateId ? 'Update / Version Tax Rate' : 'Add Effective-Dated Rate'}
            </h4>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tax Category</label>
              <MazeSelect
                value={rateCatId}
                onChange={(e) => setRateCatId(e.target.value)}
                disabled={isReadOnlyRole}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                {overview.tax_categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {c.name}
                  </option>
                ))}
              </MazeSelect>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Rate (bps, 1600=16%)</label>
                <input
                  type="number"
                  min={0}
                  value={rateBps}
                  onChange={(e) => setRateBps(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Specific (minor/unit)</label>
                <input
                  type="number"
                  min={0}
                  value={rateSpecificMinor}
                  onChange={(e) => setRateSpecificMinor(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                <MazeSelect
                  value={rateMethod}
                  onChange={(e) => setRateMethod(e.target.value as TaxCalculationMethod)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="PERCENTAGE">PERCENTAGE</option>
                  <option value="SPECIFIC_PER_UNIT">SPECIFIC_PER_UNIT</option>
                  <option value="COMPOUND">COMPOUND</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Effective From</label>
                <input
                  type="date"
                  value={rateFrom}
                  onChange={(e) => setRateFrom(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Rule Version</label>
                <input
                  type="text"
                  value={rateVersion}
                  onChange={(e) => setRateVersion(e.target.value)}
                  placeholder="auto-generated"
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Verification</label>
                <MazeSelect
                  value={rateStatus}
                  onChange={(e) => setRateStatus(e.target.value as TaxVerificationStatus)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                  <option value="VERIFIED">VERIFIED</option>
                </MazeSelect>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={rateCompound}
                onChange={(e) => setRateCompound(e.target.checked)}
                disabled={isReadOnlyRole}
              />
              Compound VAT on Excise Duty
            </label>
            <input
              type="text"
              value={rateNote}
              onChange={(e) => setRateNote(e.target.value)}
              placeholder="Statutory reference / note"
              disabled={isReadOnlyRole}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy || isReadOnlyRole}
                className="flex-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white py-2 text-xs font-semibold disabled:opacity-50"
              >
                Save Tax Rate
              </button>
              {rateId && (
                <button
                  type="button"
                  onClick={() => {
                    setRateId('');
                    setRateVersion('');
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Clear
                </button>
              )}
            </div>
          </form></Allow>
        </div>
      )}

      {tab === 'products' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Allow need="ledger.post"><form onSubmit={handleSaveClassification} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Per-Product Tax Classification (SKU)</h4>
            <p className="text-xs text-slate-500">
              Classification is strictly per product SKU (never inferred from product category alone).
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Product SKU</label>
              <MazeSelect
                value={clsSkuId}
                onChange={(e) => setClsSkuId(e.target.value)}
                disabled={isReadOnlyRole}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
              >
                {overview.skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.sku_code})
                  </option>
                ))}
              </MazeSelect>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">VAT Supply Category</label>
                <MazeSelect
                  value={clsCatId}
                  onChange={(e) => setClsCatId(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  {overview.tax_categories
                    .filter((c) => c.tax_family === 'VAT')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Excise Category (Optional)</label>
                <MazeSelect
                  value={clsExciseCatId}
                  onChange={(e) => setClsExciseCatId(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="">None</option>
                  {overview.tax_categories
                    .filter((c) => c.tax_family === 'EXCISE')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </MazeSelect>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">WHT Category</label>
                <MazeSelect
                  value={clsWhtCatId}
                  onChange={(e) => setClsWhtCatId(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="">Default</option>
                  {overview.tax_categories
                    .filter((c) => c.tax_family === 'WHT')
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </MazeSelect>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Effective From</label>
                <input
                  type="date"
                  value={clsFrom}
                  onChange={(e) => setClsFrom(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Verification</label>
                <MazeSelect
                  value={clsStatus}
                  onChange={(e) => setClsStatus(e.target.value as TaxVerificationStatus)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={clsInclusive}
                onChange={(e) => setClsInclusive(e.target.checked)}
                disabled={isReadOnlyRole}
              />
              Catalog pricing is Tax-Inclusive
            </label>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole || overview.skus.length === 0}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white py-2 text-xs font-semibold disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              Save Product Tax Classification
            </button>

            <div className="pt-2 border-t border-slate-200 max-h-52 overflow-y-auto">
              <div className="text-xs font-semibold text-slate-700 mb-1">
                Classified Products ({overview.product_classifications.length})
              </div>
              <div className="space-y-1">
                {overview.product_classifications.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs py-1.5 border-b border-slate-100"
                  >
                    <span className="font-medium text-slate-800 min-w-0 flex-1 break-words">
                      {c.product_name || c.sku_id}
                    </span>
                    <span className="text-slate-500 shrink-0 whitespace-nowrap">
                      {c.tax_inclusive ? 'Inclusive' : 'Exclusive'} · {c.effective_from} · {c.verification_status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </form></Allow>

          <Allow need="ledger.post"><form onSubmit={handleSaveExemption} className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Effective-Dated Tax Exemptions</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Exemption Type</label>
                <MazeSelect
                  value={exType}
                  onChange={(e) => setExType(e.target.value as TaxExemptionType)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="CUSTOMER">CUSTOMER</option>
                  <option value="PRODUCT">PRODUCT</option>
                  <option value="CERTIFICATE">CERTIFICATE</option>
                  <option value="TRANSACTION">TRANSACTION</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Subject ID / SKU / Customer</label>
                <input
                  type="text"
                  value={exSubject}
                  onChange={(e) => setExSubject(e.target.value)}
                  placeholder="Customer ID, SKU ID, or *"
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Certificate Ref (Optional)</label>
                <input
                  type="text"
                  value={exCertRef}
                  onChange={(e) => setExCertRef(e.target.value)}
                  placeholder="KRA Exemption Cert #"
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Override Rate (bps)</label>
                <input
                  type="number"
                  min={0}
                  value={exRateBps}
                  onChange={(e) => setExRateBps(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">From</label>
                <input
                  type="date"
                  value={exFrom}
                  onChange={(e) => setExFrom(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Expiry (Optional)</label>
                <input
                  type="date"
                  value={exTo}
                  onChange={(e) => setExTo(e.target.value)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                <MazeSelect
                  value={exStatus}
                  onChange={(e) => setExStatus(e.target.value as TaxVerificationStatus)}
                  disabled={isReadOnlyRole}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="VERIFIED">VERIFIED</option>
                  <option value="NEEDS_VERIFICATION">NEEDS_VERIFICATION</option>
                </MazeSelect>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy || isReadOnlyRole}
              className="w-full rounded-lg bg-slate-900 hover:bg-slate-800 text-white py-2 text-xs font-semibold disabled:opacity-50"
            >
              Add Tax Exemption
            </button>
            <div className="pt-2 border-t border-slate-200 max-h-52 overflow-y-auto space-y-1">
              {overview.exemptions.map((ex) => (
                <div key={ex.id} className="flex items-center justify-between text-xs py-1 border-b border-slate-100">
                  <span className="font-medium text-slate-800">
                    {ex.exemption_type}: {ex.subject_id} {ex.certificate_ref ? `(${ex.certificate_ref})` : ''}
                  </span>
                  <span className="text-slate-500">
                    {fmtBps(ex.exemption_rate_bps)} · {ex.effective_from} → {ex.effective_to || 'open'}
                  </span>
                </div>
              ))}
            </div>
          </form></Allow>
        </div>
      )}

      {tab === 'returns' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900">VAT Return Preparation ({periodYm})</h4>
              {!isReadOnlyRole && (
                <Allow need="ledger.post"><button
                  type="button"
                  onClick={() => void handlePrepareVatReturn()}
                  disabled={busy}
                  className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-semibold"
                >
                  Prepare Draft Return
                </button></Allow>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-lg bg-slate-50 p-2.5">
                <div className="text-slate-500">Standard Output VAT</div>
                <div className="font-bold text-slate-900">{fmtMinorKes(overview.vat_preview.standard_output_vat_minor)}</div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <div className="text-slate-500">Claimable Input VAT</div>
                <div className="font-bold text-slate-900">{fmtMinorKes(overview.vat_preview.input_vat_claimable_minor)}</div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <div className="text-slate-500">Zero-Rated / Exempt / Non-VAT</div>
                <div className="font-bold text-slate-900">
                  {fmtMinorKes(
                    overview.vat_preview.zero_rated_sales_minor +
                      overview.vat_preview.exempt_sales_minor +
                      overview.vat_preview.non_vat_sales_minor
                  )}
                </div>
              </div>
              <div className="rounded-lg bg-slate-50 p-2.5">
                <div className="text-slate-500">WHVAT Credits / Excise / WHT</div>
                <div className="font-bold text-slate-900">
                  {fmtMinorKes(overview.vat_preview.whvat_credit_minor)} /{' '}
                  {fmtMinorKes(overview.vat_preview.excise_total_minor)} /{' '}
                  {fmtMinorKes(overview.vat_preview.wht_total_minor)}
                </div>
              </div>
              <div className="rounded-lg bg-emerald-50 p-2.5 col-span-2 flex items-center justify-between">
                <span className="font-semibold text-emerald-900">Net VAT Payable / (Credit Carryforward)</span>
                <span className="font-bold text-emerald-900">
                  {overview.vat_preview.net_vat_payable_minor > 0
                    ? fmtMinorKes(overview.vat_preview.net_vat_payable_minor)
                    : `(${fmtMinorKes(overview.vat_preview.net_vat_credit_carryforward_minor)})`}
                </span>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 space-y-2">
              <div className="text-xs font-semibold text-slate-700">Saved VAT Returns</div>
              {overview.vat_returns.map((vr) => (
                <div key={vr.id} className="flex items-center justify-between rounded-lg border border-slate-200 p-2.5 text-xs">
                  <div>
                    <div className="font-semibold text-slate-900">
                      {vr.period_ym} · {vr.status}
                    </div>
                    <div className="text-slate-500">
                      Payable: {fmtMinorKes(vr.net_vat_payable_minor)} · Carryforward: {fmtMinorKes(vr.net_vat_credit_carryforward_minor)}
                    </div>
                  </div>
                  {vr.status !== 'POSTED' && !isReadOnlyRole ? (
                    <Allow need="ledger.post"><button
                      type="button"
                      onClick={() => void handlePostVatReturn(vr.id)}
                      disabled={busy}
                      className="rounded-lg bg-slate-900 text-white px-2.5 py-1 font-semibold"
                    >
                      Post Netting Journal
                    </button></Allow>
                  ) : (
                    <span className="font-mono text-[11px] text-emerald-700">{vr.journal_id || vr.status}</span>
                  )}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Turnover Tax &amp; Corporation Tax Estimates</h4>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setEstFamily('TOT')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  estFamily === 'TOT' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                Turnover Tax (TOT)
              </button>
              <button
                type="button"
                onClick={() => setEstFamily('CORP_TAX')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  estFamily === 'CORP_TAX' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                }`}
              >
                Corporation Tax
              </button>
            </div>
            {estFamily === 'TOT' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Gross Turnover (KES)</label>
                  <input
                    type="number"
                    value={estGrossKes}
                    onChange={(e) => setEstGrossKes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Exempt Turnover (KES)</label>
                  <input
                    type="number"
                    value={estExemptKes}
                    onChange={(e) => setEstExemptKes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Profit (KES)</label>
                  <input
                    type="number"
                    value={estProfitKes}
                    onChange={(e) => setEstProfitKes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Add-backs (KES)</label>
                  <input
                    type="number"
                    value={estAddBackKes}
                    onChange={(e) => setEstAddBackKes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Cap. Allow. (KES)</label>
                  <input
                    type="number"
                    value={estCapAllowKes}
                    onChange={(e) => setEstCapAllowKes(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                </div>
              </div>
            )}
            <div className="flex gap-2">
              <Allow need="reports.view|ledger.post"><button
                type="button"
                onClick={() => void handleRunEstimate(false)}
                disabled={busy}
                className="flex-1 rounded-lg border border-slate-300 py-2 text-xs font-semibold text-slate-800"
              >
                Compute Estimate
              </button></Allow>
              {!isReadOnlyRole && (
                <Allow need="reports.view|ledger.post"><button
                  type="button"
                  onClick={() => void handleRunEstimate(true)}
                  disabled={busy}
                  className="flex-1 rounded-lg bg-emerald-600 text-white py-2 text-xs font-semibold"
                >
                  Post Provision Journal
                </button></Allow>
              )}
            </div>
            {estResult && (
              <pre className="rounded-lg bg-slate-50 p-3 text-[11px] text-slate-700 overflow-x-auto">
                {JSON.stringify(estResult, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      {tab === 'reconciliation' && recon && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h4 className="text-sm font-bold text-slate-900">Ledger vs eTIMS Tax Reconciliation ({periodYm})</h4>
              <p className="text-xs text-slate-500">
                Ledger VAT: {fmtMinorKes(recon.ledger_output_vat_minor)} · eTIMS VAT: {fmtMinorKes(recon.etims_output_vat_minor)} · Variance: {fmtMinorKes(recon.variance_minor)}
              </p>
            </div>
            {!isReadOnlyRole && (
              <Allow need="ledger.post"><button
                type="button"
                onClick={() => void handleSaveRecon()}
                disabled={busy}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 text-xs font-semibold"
              >
                Snapshot Reconciliation Run
              </button></Allow>
            )}
          </div>
          <div className="grid grid-cols-5 gap-2 text-xs">
            <div className="rounded-lg bg-emerald-50 p-2 text-center">
              <div className="text-emerald-700">Matched</div>
              <div className="font-bold text-emerald-900">{recon.matched_count}</div>
            </div>
            <div className="rounded-lg bg-amber-50 p-2 text-center">
              <div className="text-amber-700">Ledger Only</div>
              <div className="font-bold text-amber-900">{recon.ledger_only_count}</div>
            </div>
            <div className="rounded-lg bg-amber-50 p-2 text-center">
              <div className="text-amber-700">eTIMS Only</div>
              <div className="font-bold text-amber-900">{recon.etims_only_count}</div>
            </div>
            <div className="rounded-lg bg-red-50 p-2 text-center">
              <div className="text-red-700">Mismatch</div>
              <div className="font-bold text-red-900">{recon.mismatch_count}</div>
            </div>
            <div className="rounded-lg bg-red-50 p-2 text-center">
              <div className="text-red-700">eTIMS Failed</div>
              <div className="font-bold text-red-900">{recon.failed_etims_count}</div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">Receipt / Source</th>
                  <th className="py-2 pr-2">eTIMS #</th>
                  <th className="py-2 pr-2">Status</th>
                  <th className="py-2 pr-2">Ledger VAT</th>
                  <th className="py-2 pr-2">eTIMS VAT</th>
                  <th className="py-2">Variance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recon.items.map((it) => (
                  <tr key={it.key}>
                    <td className="py-2 pr-2 font-mono text-[11px]">{it.receipt_id || '—'}</td>
                    <td className="py-2 pr-2">{it.etims_invc_no || '—'}</td>
                    <td className="py-2 pr-2 font-semibold">{it.status}</td>
                    <td className="py-2 pr-2">{fmtMinorKes(it.ledger_tax_minor)}</td>
                    <td className="py-2 pr-2">{fmtMinorKes(it.etims_tax_minor)}</td>
                    <td className="py-2">{fmtMinorKes(it.tax_variance_minor)}</td>
                  </tr>
                ))}
                {recon.items.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No output VAT or eTIMS invoices recorded in {periodYm}.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'exceptions' && exceptions && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <h4 className="text-sm font-bold text-slate-900">
            Tax Exception Report ({exceptions.total_count} issue(s) as of {exceptions.as_of_date})
          </h4>
          <div className="space-y-2">
            {exceptions.exceptions.map((ex) => (
              <div key={ex.id} className="rounded-lg border border-slate-200 p-3 flex items-start justify-between gap-3 text-xs">
                <div>
                  <div className="font-bold text-slate-900">
                    [{ex.severity}] {ex.code} — {ex.label}
                  </div>
                  <div className="text-slate-600">{ex.detail}</div>
                </div>
                {ex.amount_minor !== undefined && (
                  <span className="font-semibold text-slate-800 whitespace-nowrap">
                    {fmtMinorKes(ex.amount_minor)}
                  </span>
                )}
              </div>
            ))}
            {exceptions.exceptions.length === 0 && (
              <div className="py-6 text-center text-xs text-emerald-700 font-semibold">
                No tax classification, KRA PIN, eTIMS, or rule verification exceptions detected.
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'transactions' && overview && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Tax Calculator &amp; Adjustment Posting</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Tx Date</label>
                <input
                  type="date"
                  value={txDate}
                  onChange={(e) => setTxDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Direction</label>
                <MazeSelect
                  value={txDir}
                  onChange={(e) => setTxDir(e.target.value as TaxDirection)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="OUTPUT">OUTPUT (Sales)</option>
                  <option value="INPUT">INPUT (Purchase)</option>
                </MazeSelect>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Adjustment</label>
                <MazeSelect
                  value={txAdj}
                  onChange={(e) => setTxAdj(e.target.value as TaxAdjustmentKind)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  <option value="NONE">Standard Doc</option>
                  <option value="CREDIT_NOTE">Credit Note</option>
                  <option value="DEBIT_NOTE">Debit Note</option>
                </MazeSelect>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Product SKU</label>
                <MazeSelect
                  value={txSkuId}
                  onChange={(e) => setTxSkuId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                >
                  {overview.skus.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </MazeSelect>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Qty</label>
                <input
                  type="number"
                  value={txQty}
                  onChange={(e) => setTxQty(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Unit Price (KES)</label>
                <input
                  type="number"
                  value={txPriceKes}
                  onChange={(e) => setTxPriceKes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <input
              type="text"
              value={txRefSourceId}
              onChange={(e) => setTxRefSourceId(e.target.value)}
              placeholder="Original Source ID (pins historical rule)"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="text"
              value={txPin}
              onChange={(e) => setTxPin(e.target.value)}
              placeholder="Counterparty KRA PIN (e.g. P051...)"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <div className="flex flex-wrap gap-3 text-xs text-slate-700">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={txInclusive} onChange={(e) => setTxInclusive(e.target.checked)} />
                Tax-Inclusive
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={txApplyWht} onChange={(e) => setTxApplyWht(e.target.checked)} />
                Apply WHT
              </label>
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={txApplyWhvat} onChange={(e) => setTxApplyWhvat(e.target.checked)} />
                Apply WHVAT
              </label>
            </div>
            <div className="flex gap-2">
              <Allow need="reports.view|ledger.post"><button
                type="button"
                onClick={() => void handleCalculateTx(false, false)}
                disabled={busy}
                className="flex-1 rounded-lg border border-slate-300 py-2 text-xs font-semibold text-slate-800"
              >
                Preview
              </button></Allow>
              {!isReadOnlyRole && (
                <Allow need="reports.view|ledger.post"><button
                  type="button"
                  onClick={() => void handleCalculateTx(true, true)}
                  disabled={busy}
                  className="flex-1 rounded-lg bg-emerald-600 text-white py-2 text-xs font-semibold"
                >
                  Commit &amp; Post
                </button></Allow>
              )}
            </div>
            {calcPreview && (
              <div className="rounded-lg bg-slate-50 p-2.5 text-xs space-y-1">
                <div>Taxable: {fmtMinorKes(calcPreview.taxable_minor)} · VAT: {fmtMinorKes(calcPreview.vat_minor)}</div>
                <div>Excise: {fmtMinorKes(calcPreview.excise_duty_minor)} · WHT: {fmtMinorKes(calcPreview.wht_minor)} · WHVAT: {fmtMinorKes(calcPreview.whvat_minor)}</div>
                <div className="font-bold">Total: {fmtMinorKes(calcPreview.total_minor)}</div>
              </div>
            )}
          </div>

          <div className="lg:col-span-2 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <h4 className="text-sm font-bold text-slate-900">Historical Pinned Tax Transactions</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-2">Date</th>
                    <th className="py-2 pr-2">Doc</th>
                    <th className="py-2 pr-2">Pinned Rule Version</th>
                    <th className="py-2 pr-2">Rate</th>
                    <th className="py-2 pr-2">Taxable</th>
                    <th className="py-2">Tax</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.recent_transactions.map((t) => (
                    <tr key={t.id}>
                      <td className="py-2 pr-2">{t.tx_date}</td>
                      <td className="py-2 pr-2">{t.direction} · {t.doc_type}</td>
                      <td className="py-2 pr-2 font-mono text-[11px]">{t.rule_version}</td>
                      <td className="py-2 pr-2">{fmtBps(t.rate_bps)}</td>
                      <td className="py-2 pr-2">{fmtMinorKes(t.taxable_minor)}</td>
                      <td className="py-2 font-semibold">{fmtMinorKes(t.tax_minor)}</td>
                    </tr>
                  ))}
                  {overview.recent_transactions.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        No committed tax records for {periodYm}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
