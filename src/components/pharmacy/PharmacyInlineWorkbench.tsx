import { MazeSelect } from '../MazeSelect.tsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  FileText,
  Pill,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ThermometerSnowflake,
  Upload,
} from 'lucide-react';
import { pharmacyApi, type DispensePreviewResponse } from '../../lib/pharmacyApi.ts';
import { minorToKesDisplay } from '../../shared/pharmacy/engine.ts';
import type {
  PharmacyBootstrapPayload,
  PharmacyDispensePaymentMethod,
  PharmacyIntakePaymentMethod,
} from '../../shared/pharmacy/types.ts';
import type { VerticalErpModuleId } from '../verticals/VerticalWorkspaceLauncher.tsx';
import type { PharmacySubTab } from './PharmacyConsole.tsx';

interface PharmacyInlineWorkbenchProps {
  sessionToken: string;
  onOpenErpModule: (erpTab: VerticalErpModuleId, subTab?: PharmacySubTab) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const fmtKes = (minor: number): string =>
  `KES ${minorToKesDisplay(minor).toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })}`;

export const PharmacyInlineWorkbench: React.FC<PharmacyInlineWorkbenchProps> = ({
  sessionToken,
  onOpenErpModule,
  onNotify,
}) => {
  const [data, setData] = useState<PharmacyBootstrapPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [quickMode, setQuickMode] = useState<'dispense' | 'receive_batch' | 'cold_chain'>(
    'dispense'
  );

  // Quick FEFO Dispense state
  const [dispMedId, setDispMedId] = useState('');
  const [dispPatientId, setDispPatientId] = useState('');
  const [dispWalkIn, setDispWalkIn] = useState('');
  const [dispQty, setDispQty] = useState('1');
  const [dispMethod, setDispMethod] = useState<PharmacyDispensePaymentMethod>('mpesa');
  const [dispRxId, setDispRxId] = useState('');
  const [dispStaffId, setDispStaffId] = useState('');
  const [preview, setPreview] = useState<DispensePreviewResponse | null>(null);
  const [pharmacistConfirmed, setPharmacistConfirmed] = useState(false);

  // Quick Batch Intake state
  const [inMedId, setInMedId] = useState('');
  const [inBatchNo, setInBatchNo] = useState('');
  const [inExpiry, setInExpiry] = useState('');
  const [inQty, setInQty] = useState('20');
  const [inMethod, setInMethod] = useState<PharmacyIntakePaymentMethod>('mpesa');

  // Quick Cold-Chain Temperature Log
  const [ccUnit, setCcUnit] = useState('Vaccine & Insulin Fridge 1');
  const [ccTempC, setCcTempC] = useState('4.8');

  const loadWorkbench = useCallback(async () => {
    if (!sessionToken) return;
    setLoading(true);
    try {
      const res = await pharmacyApi.bootstrap(sessionToken);
      setData(res);
    } catch {
      // Non-blocking while offline
    } finally {
      setLoading(false);
    }
  }, [sessionToken]);

  useEffect(() => {
    void loadWorkbench();
  }, [loadWorkbench]);

  useEffect(() => {
    if (!data) return;
    if (data.medicines.length > 0 && !dispMedId) setDispMedId(data.medicines[0].id);
    if (data.medicines.length > 0 && !inMedId) setInMedId(data.medicines[0].id);
    if (data.practitioners.length > 0 && !dispStaffId) setDispStaffId(data.practitioners[0].staff_id);
  }, [data, dispMedId, inMedId, dispStaffId]);

  // Live FEFO & Allergy/Interaction warning preview
  useEffect(() => {
    if (!sessionToken || !dispMedId || quickMode !== 'dispense') {
      setPreview(null);
      return;
    }
    const q = Math.max(1, Math.trunc(Number(dispQty || 1)));
    let cancelled = false;
    void pharmacyApi
      .previewDispense(
        {
          patient_id: dispPatientId || null,
          items: [{ medicine_id: dispMedId, qty: q }],
        },
        sessionToken
      )
      .then((res) => {
        if (!cancelled) {
          setPreview(res);
          setPharmacistConfirmed(false);
        }
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [sessionToken, dispMedId, dispPatientId, dispQty, quickMode]);

  const medMap = useMemo(
    () => new Map((data?.medicines || []).map((m) => [m.id, m])),
    [data?.medicines]
  );

  const handleQuickDispense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispMedId) {
      onNotify('Select a medicine first.', 'err');
      return;
    }
    if (preview?.requires_pharmacist_confirmation && !pharmacistConfirmed) {
      onNotify('Pharmacist confirmation is required for clinical warnings.', 'err');
      return;
    }
    setSaving(true);
    try {
      const staff = (data?.practitioners || []).find((p) => p.staff_id === dispStaffId);
      const res = await pharmacyApi.dispense(
        {
          patient_id: dispPatientId || null,
          patient_name: dispWalkIn.trim() || undefined,
          prescription_id: dispRxId || null,
          payment_method: dispMethod,
          dispensed_by_staff_id: dispStaffId || undefined,
          dispensed_by_staff_name: staff?.staff_name || undefined,
          pharmacist_confirmed: pharmacistConfirmed,
          items: [{ medicine_id: dispMedId, qty: Math.max(1, Math.trunc(Number(dispQty || 1))) }],
        },
        sessionToken
      );
      onNotify(
        `Dispensed ${res.dispense.dispense_no} (${fmtKes(res.dispense.total_minor)}) via FEFO.`,
        'ok'
      );
      setDispWalkIn('');
      setPharmacistConfirmed(false);
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Dispense failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickIntake = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inMedId || !inBatchNo.trim() || !inExpiry) {
      onNotify('Select medicine, batch number, and expiry date.', 'err');
      return;
    }
    const med = medMap.get(inMedId);
    setSaving(true);
    try {
      const res = await pharmacyApi.receiveBatch(
        {
          medicine_id: inMedId,
          batch_no: inBatchNo.trim(),
          expiry_date: inExpiry,
          initial_qty: Math.max(1, Math.trunc(Number(inQty || 1))),
          unit_cost_minor: med?.default_cost_minor || 0,
          unit_price_minor: med?.default_price_minor || 0,
          payment_method: inMethod,
        },
        sessionToken
      );
      onNotify(`Received batch ${res.batch.batch_no} (${res.batch.initial_qty} units).`, 'ok');
      setInBatchNo('');
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Batch intake failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickColdChain = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await pharmacyApi.logColdChain(
        {
          storage_unit_name: ccUnit.trim() || 'Vaccine & Insulin Fridge 1',
          temperature_c: Number(ccTempC),
        },
        sessionToken
      );
      onNotify(
        res.alert_summary
          ? `EXCURSION ALERT: ${res.alert_summary}`
          : `Logged ${(res.log.temperature_c_x10 / 10).toFixed(1)}°C within safe range.`,
        res.alert_summary ? 'err' : 'ok'
      );
      await loadWorkbench();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cold-chain log failed.', 'err');
    } finally {
      setSaving(false);
    }
  };

  const summary = data?.summary;
  const alerts = useMemo(() => {
    if (!data) return [];
    const items: Array<{ id: string; label: string; detail: string; target: PharmacySubTab }> = [];
    for (const cc of data.cold_chain_logs
      .filter((l) => l.out_of_range === 1 && l.alert_acknowledged === 0)
      .slice(0, 2)) {
      items.push({
        id: `cc_${cc.id}`,
        label: `Cold-Chain Excursion: ${(cc.temperature_c_x10 / 10).toFixed(1)}°C`,
        detail: `${cc.storage_unit_name} · Recorded ${cc.recorded_at}`,
        target: 'cold_chain_recalls',
      });
    }
    for (const rec of data.recalls.filter((r) => r.status === 'ACTIVE').slice(0, 2)) {
      items.push({
        id: `rec_${rec.id}`,
        label: `Recalled Batch ${rec.batch_no}`,
        detail: `${rec.affected_patients_count} patient(s) traced · ${rec.recall_reason}`,
        target: 'cold_chain_recalls',
      });
    }
    for (const al of (data.credential_licence_alerts || []).slice(0, 2)) {
      items.push({
        id: `al_${al.id}`,
        label: `${al.category} [${al.alert_level}]`,
        detail: `${al.label} · ${al.expiry_date || 'No expiry set'}`,
        target: 'credentials_policies',
      });
    }
    for (const b of data.batches
      .filter((x) => x.status === 'NEAR_EXPIRY' || x.status === 'EXPIRED')
      .slice(0, 2)) {
      const m = medMap.get(b.medicine_id);
      items.push({
        id: `exp_${b.id}`,
        label: `${b.status}: ${b.batch_no}`,
        detail: `${m?.brand_name || 'Medicine'} · Exp ${b.expiry_date} (${b.remaining_qty} left)`,
        target: 'medicines_batches',
      });
    }
    return items.slice(0, 5);
  }, [data, medMap]);

  return (
    <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-medium text-teal-700 uppercase tracking-wide">
            <Pill className="w-3.5 h-3.5" />
            <span>Pharmacy &amp; Chemist Dispensary Workbench</span>
          </div>
          <h3 className="text-base font-semibold text-slate-900 mt-0.5">
            FEFO Dispensing, Allergy Warnings, Cold Chain &amp; Controlled Register
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadWorkbench()}
            disabled={loading}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Sync</span>
          </button>
          <button
            type="button"
            onClick={() => onOpenErpModule('pharmacy', 'dispensary_pos')}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 rounded-md hover:bg-teal-800 whitespace-nowrap"
          >
            <span>Open Full Pharmacy ERP</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Live Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 pt-3 border-t border-slate-200">
        <div>
          <p className="text-[11px] uppercase text-slate-500">Drugs Stock (1210)</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
            {summary ? fmtKes(summary.stock_value_minor) : 'KES 0'}
          </p>
        </div>
        <div>
          <p className="text-[11px] uppercase text-slate-500">FEFO Expiry &amp; Recall Watch</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
            {summary
              ? `${summary.near_expiry_batches_count} near-exp · ${summary.recalled_batches_count} recalled`
              : '0 near-exp'}
          </p>
        </div>
        <div>
          <p className="text-[11px] uppercase text-slate-500">Cold-Chain &amp; Credentials</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
            {summary
              ? `${summary.cold_chain_out_of_range_unack_count} temp · ${summary.credential_or_licence_alerts_count} lic`
              : '0 alerts'}
          </p>
        </div>
        <div>
          <p className="text-[11px] uppercase text-slate-500">Interactions CSV Table</p>
          <p className="text-sm font-semibold font-mono tabular-nums text-slate-900">
            {summary ? `${summary.interactions_count} rules imported` : '0 imported'}
          </p>
        </div>
      </div>

      {/* Quick Modes + Watchlist */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-slate-200">
        <div className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setQuickMode('dispense')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                quickMode === 'dispense'
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Quick FEFO Dispense
            </button>
            <button
              type="button"
              onClick={() => setQuickMode('receive_batch')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                quickMode === 'receive_batch'
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Receive Drug Batch
            </button>
            <button
              type="button"
              onClick={() => setQuickMode('cold_chain')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap ${
                quickMode === 'cold_chain'
                  ? 'bg-teal-700 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              Log Fridge Temp
            </button>
          </div>

          {quickMode === 'dispense' && (
            <form onSubmit={(e) => void handleQuickDispense(e)} className="space-y-2.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <MazeSelect
                  value={dispMedId}
                  onChange={(e) => setDispMedId(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="">-- Select Medicine (FEFO Auto-Pick) --</option>
                  {(data?.medicines || []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.brand_name} ({m.generic_name} {m.strength}) · {m.dispense_schedule}
                    </option>
                  ))}
                </MazeSelect>
                <MazeSelect
                  value={dispPatientId}
                  onChange={(e) => setDispPatientId(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="">Walk-in Patient</option>
                  {(data?.patients || []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name} {p.allergens_csv || p.allergy_notes ? '(Allergy Note)' : ''}
                    </option>
                  ))}
                </MazeSelect>
              </div>

              {preview?.allocations?.[0] && (
                <div className="text-[11px] font-mono text-teal-800 bg-teal-50 border border-teal-200 rounded px-2.5 py-1.5">
                  FEFO Pick: Batch {preview.allocations[0].slices.map((s) => `${s.batch_no} (Exp ${s.expiry_date} · ×${s.qty})`).join(', ')}
                </div>
              )}

              {preview && preview.warnings.length > 0 && (
                <div className="rounded border border-amber-300 bg-amber-50 p-2.5 space-y-1.5">
                  <p className="font-bold text-amber-900 flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                    <span>Advisory Warning — Pharmacist Confirmation Required</span>
                  </p>
                  {preview.warnings.map((w, i) => (
                    <p key={i} className="text-[11px] text-rose-800">
                      • [{w.warning_type}] {w.detail}
                    </p>
                  ))}
                  <label className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-950">
                    <input
                      type="checkbox"
                      checked={pharmacistConfirmed}
                      onChange={(e) => setPharmacistConfirmed(e.target.checked)}
                    />
                    <span>Pharmacist confirmed &amp; counselled patient</span>
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {!dispPatientId ? (
                  <input
                    value={dispWalkIn}
                    onChange={(e) => setDispWalkIn(e.target.value)}
                    placeholder="Patient Name"
                    className="px-2.5 py-1.5 border border-slate-300 rounded"
                  />
                ) : (
                  <MazeSelect
                    value={dispRxId}
                    onChange={(e) => setDispRxId(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                  >
                    <option value="">No Rx</option>
                    {(data?.prescriptions || []).map((rx) => (
                      <option key={rx.id} value={rx.id}>
                        {rx.rx_no}
                      </option>
                    ))}
                  </MazeSelect>
                )}
                <input
                  type="number"
                  min="1"
                  value={dispQty}
                  onChange={(e) => setDispQty(e.target.value)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                />
                <MazeSelect
                  value={dispMethod}
                  onChange={(e) => setDispMethod(e.target.value as PharmacyDispensePaymentMethod)}
                  className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank</option>
                  <option value="credit">Credit</option>
                </MazeSelect>
                <button
                  type="submit"
                  disabled={
                    saving ||
                    !dispMedId ||
                    Boolean(preview?.requires_pharmacist_confirmation && !pharmacistConfirmed)
                  }
                  className="px-3 py-1.5 font-medium text-white bg-teal-700 rounded hover:bg-teal-800 disabled:opacity-50"
                >
                  Dispense
                </button>
              </div>
            </form>
          )}

          {quickMode === 'receive_batch' && (
            <form onSubmit={(e) => void handleQuickIntake(e)} className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <MazeSelect
                value={inMedId}
                onChange={(e) => setInMedId(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white col-span-2 sm:col-span-3"
              >
                <option value="">-- Select Medicine --</option>
                {(data?.medicines || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.brand_name} ({m.generic_name} {m.strength})
                  </option>
                ))}
              </MazeSelect>
              <input
                value={inBatchNo}
                onChange={(e) => setInBatchNo(e.target.value)}
                placeholder="Batch No *"
                className="px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
              <input
                type="date"
                value={inExpiry}
                onChange={(e) => setInExpiry(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
              <input
                type="number"
                min="1"
                value={inQty}
                onChange={(e) => setInQty(e.target.value)}
                placeholder="Qty"
                className="px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
              <MazeSelect
                value={inMethod}
                onChange={(e) => setInMethod(e.target.value as PharmacyIntakePaymentMethod)}
                className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="credit">Supplier Credit</option>
              </MazeSelect>
              <button
                type="submit"
                disabled={saving || !inMedId}
                className="px-3 py-1.5 font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-50 col-span-1 sm:col-span-2"
              >
                Receive Batch Stock
              </button>
            </form>
          )}

          {quickMode === 'cold_chain' && (
            <form onSubmit={(e) => void handleQuickColdChain(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                value={ccUnit}
                onChange={(e) => setCcUnit(e.target.value)}
                placeholder="Fridge / Storage Unit"
                className="px-2.5 py-1.5 border border-slate-300 rounded"
              />
              <input
                type="number"
                step="0.1"
                value={ccTempC}
                onChange={(e) => setCcTempC(e.target.value)}
                placeholder="Temp °C"
                className="px-2.5 py-1.5 border border-slate-300 rounded font-mono"
              />
              <button
                type="submit"
                disabled={saving}
                className="px-3 py-1.5 font-medium text-white bg-teal-700 rounded hover:bg-teal-800 disabled:opacity-50"
              >
                Log Fridge Temp
              </button>
            </form>
          )}
        </div>

        {/* Alerts & Navigation Links */}
        <div className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-slate-200 pt-3 lg:pt-0 lg:pl-4 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
            <span>Dispensary Safety &amp; Compliance Watchlist</span>
            <button
              type="button"
              onClick={() => onOpenErpModule('pharmacy', 'interactions_csv')}
              className="text-[11px] font-medium text-teal-700 hover:underline whitespace-nowrap"
            >
              Interactions CSV
            </button>
          </div>
          {alerts.length === 0 ? (
            <p className="text-xs text-slate-500">
              No cold-chain excursions, recalls, near-expiry batches, or credential alerts.
            </p>
          ) : (
            <div className="space-y-1.5">
              {alerts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => onOpenErpModule('pharmacy', a.target)}
                  className="w-full text-left px-2.5 py-1.5 rounded border border-slate-200 hover:bg-slate-50 flex items-start justify-between gap-2"
                >
                  <div>
                    <div className="text-xs font-medium text-slate-900 flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                      <span>{a.label}</span>
                    </div>
                    <div className="text-[11px] text-slate-500">{a.detail}</div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-3 gap-1.5 pt-2">
            <button
              type="button"
              onClick={() => onOpenErpModule('pharmacy', 'prescriptions_patients')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <FileText className="w-3 h-3" />
              <span>Rx &amp; Allergies</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('pharmacy', 'controlled_register')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <ShieldCheck className="w-3 h-3" />
              <span>Controlled</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('pharmacy', 'cold_chain_recalls')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <ThermometerSnowflake className="w-3 h-3" />
              <span>Cold Chain</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('pharmacy', 'cold_chain_recalls')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <Ban className="w-3 h-3" />
              <span>Recalls</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('pharmacy', 'interactions_csv')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              <span>CSV Rules</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenErpModule('pharmacy', 'credentials_policies')}
              className="inline-flex items-center justify-center gap-1 px-2 py-1.5 text-[11px] text-slate-700 bg-slate-100 rounded hover:bg-slate-200 whitespace-nowrap"
            >
              <span>Licences</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
